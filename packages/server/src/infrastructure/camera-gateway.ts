// The only place that talks to cameras, through @camapp/core.
import os from 'node:os';

import {
  capabilitiesFrom,
  diagnose,
  discoverCameras,
  neighbours,
  onvifMove,
  VECTOR,
  RTSP_PORT,
  RtspSession,
  Talker,
  VIDEO_REORDER_MS,
  type Capabilities,
  type Check,
  type Direction,
  type Found,
  type Vector,
} from '@camapp/core';
import { nodePlatform } from '@camapp/core/node';

import {
  DEFAULT_SOUND_RATE,
  DIAGNOSIS_SECONDS,
  MAX_AUDIO_BACKLOG,
  MAX_PENDING_TIMES,
  MAX_VIDEO_BACKLOG,
  REACH_MS,
  RTP_FRAME_GUESS,
  VIRTUAL_INTERFACES,
} from '../constants.ts';
import { createFeeds, type Feeds } from '../application/feeds.ts';
import type { Conversion } from '../application/conversion.ts';
import type { CameraProbe, Converter, VideoSource } from '../application/ports.ts';
import type { Camera } from '../domain/camera.ts';

/** Where relayed media goes. */
export type MediaSink = { backlog(): number; write(chunk: Uint8Array): void; end(): void };

/** This machine's IPv4 addresses on real networks, not on containers or tunnels. */
export const ownAddresses = (interfaces = os.networkInterfaces()): string[] =>
  Object.entries(interfaces)
    .filter(([name]) => !VIRTUAL_INTERFACES.test(name))
    .flatMap(([, list]) => list ?? [])
    .filter(entry => entry.family === 'IPv4' && !entry.internal)
    .map(entry => entry.address);

/** A video session for the recorder, on the same stream the viewers get. */
export const cameraVideoSource = (log: (line: string) => void = console.log): VideoSource => ({
  open(camera, onFrame, onSound) {
    const session: RtspSession = new RtspSession(nodePlatform, {
      host: camera.host,
      user: camera.user,
      password: camera.password,
      path: camera.capabilities.videoPath,
      reorderMs: VIDEO_REORDER_MS,
      // Sound rides in the same session: these cameras refuse a third one.
      withAudio: !!onSound && camera.capabilities.sound,
      onVideo: onFrame,
      onAudio: (data, time) => onSound?.({ data, time, rate: session.audioRate }),
    });
    const started = session.start().catch(error => log(`video of camera ${camera.id}: ${(error as Error).message}`));
    // Stopping during the handshake would leave the camera streaming.
    return { stop: () => started.then(() => session.stop()) };
  },
});

/** Whether a camera answers; its picture comes from the shared feed. */
export const cameraProbe = (feeds: Feeds): CameraProbe => ({
  async reachable(camera) {
    try {
      (await nodePlatform.connect(camera.host, RTSP_PORT, REACH_MS)).close();
      return true;
    } catch {
      return false;
    }
  },
  keyframe: camera => feeds.keyframe(camera),
});

export function createCameraGateway(
  log: (line: string) => void = console.log,
  conversion?: Conversion,
  feeds: Feeds = createFeeds(cameraVideoSource(log)),
) {
  const viewers = new Map<MediaSink, { userId: string; session: { stop(): Promise<void> }; converter: Converter | null }>();
  const panners = new Map<string, (direction: Direction | null | 'halt') => void>();
  const talkers = new Map<string, Talker>();

  const stop = async (sink: MediaSink) => {
    const viewer = viewers.get(sink);
    viewers.delete(sink);
    viewer?.converter?.stop();
    await viewer?.session.stop();
  };

  /**
   * Video messages are [u32 length][u8 flags][u32 RTP time, 90 kHz][Annex B].
   * Flags: 1 key, 2 damaged, 4 catch-up (stored pictures sent at once on arrival).
   */
  const relayVideo = (camera: Camera, userId: string, sink: MediaSink, h264: boolean): void => {
    // Once behind, skip to the next keyframe: pictures after a gap would decode as garbage.
    let lagging = false;
    const picture = (data: Uint8Array, flags: number, time: number) => {
      if (lagging && !(flags & 1)) return;
      lagging = sink.backlog() > MAX_VIDEO_BACKLOG;
      if (lagging) return;
      const head = Buffer.alloc(9);
      head.writeUInt32BE(data.length, 0);
      head.writeUInt8(flags, 4);
      head.writeUInt32BE(time >>> 0, 5);
      sink.write(Buffer.concat([head, data]));
    };
    let converter: Converter | null = null;
    // The converter gives one picture per picture in, in order: their times wait here.
    const times: { time: number; replay: boolean }[] = [];
    let stamp = { time: 0, replay: false };
    if (h264) {
      try {
        converter = conversion!.open(({ data, key }) => {
          stamp = times.shift() ?? { time: stamp.time + RTP_FRAME_GUESS, replay: false };
          picture(data, (key ? 1 : 0) | (stamp.replay ? 4 : 0), stamp.time);
        });
      } catch (error) {
        log(`video of camera ${camera.id}: ${(error as Error).message}`);
        return sink.end();
      }
      // Without a working converter the viewer must not wait for ever.
      converter.done.catch(error => {
        log(`video conversion: ${(error as Error).message}`);
        void stop(sink);
        sink.end();
      });
    }
    // A converter needs a clean start, and again after a loss.
    let waitingKey = true;
    const session = feeds.watch(camera, (frame, replay) => {
      const time = frame.time ?? 0;
      if (!converter) return picture(frame.data, (frame.key ? 1 : 0) | (frame.damaged ? 2 : 0) | (replay ? 4 : 0), time);
      if (frame.damaged || converter.behind()) return void (waitingKey = true);
      if (waitingKey && !frame.key) return;
      waitingKey = false;
      times.push({ time, replay });
      if (times.length > MAX_PENDING_TIMES) times.shift();
      converter.push(frame.data);
    });
    viewers.set(sink, { userId, session, converter });
  };

  return {
    /** Video: see relayVideo. Audio is raw A-law. */
    async relay(camera: Camera, media: 'video' | 'audio', userId: string, sink: MediaSink, h264 = false): Promise<void> {
      if (media === 'video') return relayVideo(camera, userId, sink, h264);
      // Raw A-law from the shared session, at the rate `soundRate` tells.
      const session = feeds.hear(camera, sound => {
        if (sink.backlog() < MAX_AUDIO_BACKLOG) sink.write(sound.data);
      });
      viewers.set(sink, { userId, session, converter: null });
    },
    stop,

    /** Samples per second of a camera's sound; the usual G.711 8000 until some arrives. */
    soundRate: (camera: Camera): number => feeds.soundRate(camera.id) || DEFAULT_SOUND_RATE,

    move(camera: Camera, direction: Direction | null | 'halt'): boolean {
      if (!camera.capabilities.ptz) return false;
      let pan = panners.get(camera.id);
      if (!pan) {
        const { port, profile } = camera.capabilities.ptz;
        const wanted = Number(process.env.CAMAPP_PTZ_SPEED);
        const speed = wanted > 0 && wanted <= 1 ? wanted : undefined;
        const mover = onvifMove(nodePlatform, { host: camera.host, port }, profile, speed);
        // One command at a time: hold sends a move, release sends a real stop.
        let queue: Promise<unknown> = Promise.resolve();
        pan = next => {
          const v: Vector = next === 'halt' || next === null ? [0, 0] : VECTOR[next];
          queue = queue.then(() => mover(v)).catch(error => log(`ptz ${camera.id}: ${(error as Error).message}`));
        };
        panners.set(camera.id, pan);
      }
      pan(direction);
      return true;
    },

    talk(camera: Camera, pcm: Uint8Array, rate: number): void {
      let talker = talkers.get(camera.id);
      if (!talker) {
        talker = new Talker(nodePlatform, camera.host, log);
        talkers.set(camera.id, talker);
      }
      talker.speak(pcm, rate);
    },

    async diagnose(host: string, user: string, password: string, move: boolean, onCheck: (check: Check) => void): Promise<Capabilities> {
      const checks = await diagnose(nodePlatform, { host, user, password, seconds: DIAGNOSIS_SECONDS, move, onCheck });
      return capabilitiesFrom(checks);
    },

    /** Looks for cameras on the networks this machine is on. */
    async discover(onFound: (found: Found) => void, signal: { cancelled: boolean }): Promise<void> {
      await discoverCameras(nodePlatform, { hosts: neighbours(ownAddresses()), onFound, signal });
    },

    forget(cameraId: string): void {
      panners.get(cameraId)?.('halt');
      panners.delete(cameraId);
      talkers.delete(cameraId);
    },

    /** Ends streams whose owner may have lost access. */
    disconnect(keep: (userId: string) => boolean): void {
      for (const [sink, viewer] of viewers) {
        if (keep(viewer.userId)) continue;
        void stop(sink);
        sink.end();
      }
    },

    close: () => Promise.all([...viewers.keys()].map(stop)),
  };
}
export type CameraGateway = ReturnType<typeof createCameraGateway>;
