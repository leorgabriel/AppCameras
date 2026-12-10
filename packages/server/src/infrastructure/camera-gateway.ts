// The only place that talks to cameras, through @camapp/core.
import os from 'node:os';

import {
  AUDIO_REORDER_MS,
  AUDIO_STREAM,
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

import { DIAGNOSIS_SECONDS, MAX_AUDIO_BACKLOG, MAX_VIDEO_BACKLOG, PREVIEW_WAIT_MS, REACH_MS, VIRTUAL_INTERFACES } from '../constants.ts';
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
  open(camera, onFrame) {
    const session = new RtspSession(nodePlatform, {
      host: camera.host,
      user: camera.user,
      password: camera.password,
      path: camera.capabilities.videoPath,
      reorderMs: VIDEO_REORDER_MS,
      onVideo: onFrame,
    });
    const started = session.start().catch(error => log(`recording of camera ${camera.id}: ${(error as Error).message}`));
    // Stopping during the handshake would leave the camera streaming.
    return { stop: () => started.then(() => session.stop()) };
  },
});

export const cameraProbe: CameraProbe = {
  async reachable(camera) {
    try {
      (await nodePlatform.connect(camera.host, RTSP_PORT, REACH_MS)).close();
      return true;
    } catch {
      return false;
    }
  },
  /** Opens the stream just long enough for one clean keyframe. */
  async keyframe(camera) {
    let found: (data: Uint8Array | null) => void = () => {};
    const first = new Promise<Uint8Array | null>(resolve => (found = resolve));
    const session = new RtspSession(nodePlatform, {
      host: camera.host,
      user: camera.user,
      password: camera.password,
      path: camera.capabilities.videoPath,
      onVideo: frame => {
        if (frame.key && !frame.damaged) found(frame.data);
      },
    });
    const timer = setTimeout(() => found(null), PREVIEW_WAIT_MS);
    try {
      await session.start();
      return await first;
    } finally {
      clearTimeout(timer);
      await session.stop();
    }
  },
};

export function createCameraGateway(log: (line: string) => void = console.log, conversion?: Conversion) {
  const viewers = new Map<MediaSink, { userId: string; session: RtspSession; converter: Converter | null }>();
  const panners = new Map<string, (direction: Direction | null | 'halt') => void>();
  const talkers = new Map<string, Talker>();

  const stop = async (sink: MediaSink) => {
    const viewer = viewers.get(sink);
    viewers.delete(sink);
    viewer?.converter?.stop();
    await viewer?.session.stop();
  };

  return {
    /** Video messages are [u32 length][u8 flags: 1 key, 2 damaged][Annex B]; audio is raw A-law. */
    async relay(camera: Camera, media: 'video' | 'audio', userId: string, sink: MediaSink, h264 = false): Promise<void> {
      const picture = (data: Uint8Array, flags: number) => {
        const head = Buffer.alloc(5);
        head.writeUInt32BE(data.length, 0);
        head.writeUInt8(flags, 4);
        sink.write(Buffer.concat([head, data]));
      };
      let converter: Converter | null = null;
      if (h264 && media === 'video') {
        try {
          converter = conversion!.open(({ data, key }) => {
            if (sink.backlog() <= MAX_VIDEO_BACKLOG) picture(data, key ? 1 : 0);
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
      const session = new RtspSession(nodePlatform, {
        host: camera.host,
        user: camera.user,
        password: camera.password,
        path: media === 'video' ? camera.capabilities.videoPath : AUDIO_STREAM,
        media,
        reorderMs: media === 'video' ? VIDEO_REORDER_MS : AUDIO_REORDER_MS,
        onVideo: frame => {
          if (!converter) {
            if (sink.backlog() <= MAX_VIDEO_BACKLOG) picture(frame.data, (frame.key ? 1 : 0) | (frame.damaged ? 2 : 0));
            return;
          }
          if (frame.damaged || converter.behind()) return void (waitingKey = true);
          if (waitingKey && !frame.key) return;
          waitingKey = false;
          converter.push(frame.data);
        },
        onAudio: payload => {
          if (sink.backlog() < MAX_AUDIO_BACKLOG) sink.write(payload);
        },
      });
      viewers.set(sink, { userId, session, converter });
      try {
        await session.start();
      } catch (error) {
        log(`${media} of camera ${camera.id}: ${(error as Error).message}`);
        await stop(sink);
        sink.end();
      }
    },
    stop,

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
