// Watches each camera's ONVIF motion events and, when one fires, saves a short
// clip and a thumbnail. Only cameras that expose ONVIF (so they have a detector)
// are watched; detection runs on the camera, so idle cost is just a long poll.
import { MOTION_LINGER_MS, MOTION_MAX_AGE_MS, MOTION_MAX_EVENTS, MOTION_MAX_MS } from '../constants.ts';
import type { Camera } from '../domain/camera.ts';
import { clipClock, expired, frameRecord, soundRecord, soundSync, type Segment } from '../domain/recording.ts';
import type { Clock, SegmentWriter, VideoSource } from './ports.ts';
import { watchMotion, type MotionWatch } from '../infrastructure/motion-events.ts';
import type { MotionStore } from '../infrastructure/motion-store.ts';

export type MotionOptions = {
  cameras: () => Camera[];
  source: VideoSource;
  store: MotionStore;
  now?: Clock;
  log?: (line: string) => void;
  maxAgeMs?: number;
  maxEvents?: number;
};

type Capture = {
  start: number;
  writer: SegmentWriter | null;
  stream: { stop(): Promise<void> } | null;
  waitingKey: boolean;
  gotThumb: boolean;
  endAt: number; // stop once motion has been quiet until here
  hardStop: ReturnType<typeof setTimeout>;
  /**
   * The source hands over the pictures since the last keyframe at once (a few
   * seconds from before the motion): the camera's clock says when each was taken.
   */
  clock: (time: number) => number;
  /** Lines the sound up with the pictures. */
  sync: ReturnType<typeof soundSync>;
};

export function createMotion(options: MotionOptions) {
  const { cameras, source, store, now = Date.now, log = () => {} } = options;
  const maxAgeMs = options.maxAgeMs ?? MOTION_MAX_AGE_MS;
  const maxEvents = options.maxEvents ?? MOTION_MAX_EVENTS;
  const watches = new Map<string, MotionWatch>();
  const captures = new Map<string, Capture>();
  const quiet = new Map<string, ReturnType<typeof setTimeout>>();

  /** Keep only the newest events, and none past the age limit. */
  const prune = (cameraId: string) => {
    const open = captures.has(cameraId) ? captures.get(cameraId)!.start : -1;
    const events = store.list(cameraId).filter(e => e.start !== open);
    const byAge = expired(events, now(), maxAgeMs, Number.MAX_SAFE_INTEGER);
    const extra = [...events].sort((a, b) => b.start - a.start).slice(maxEvents);
    for (const e of [...byAge, ...extra]) store.remove(e.cameraId, e.start);
  };

  const finish = (cameraId: string) => {
    const capture = captures.get(cameraId);
    if (!capture) return;
    captures.delete(cameraId);
    clearTimeout(capture.hardStop);
    void capture.stream?.stop();
    if (capture.writer) {
      capture.writer.close();
      prune(cameraId);
    } else {
      // Never saw a keyframe: nothing worth keeping.
      store.remove(cameraId, capture.start);
    }
  };

  const begin = (camera: Camera) => {
    if (captures.has(camera.id)) return;
    const start = now();
    const capture: Capture = {
      start,
      writer: null,
      stream: null,
      waitingKey: true,
      gotThumb: false,
      endAt: start + MOTION_LINGER_MS,
      hardStop: setTimeout(() => finish(camera.id), MOTION_MAX_MS),
      clock: clipClock(),
      sync: soundSync(),
    };
    captures.set(camera.id, capture);
    const fail = (error: unknown) => {
      log(`motion clip of camera ${camera.id}: ${(error as Error).message}`);
      finish(camera.id);
    };
    const sound = (data: Uint8Array, time: number, rate: number, arrived = now()) => {
      if (captures.get(camera.id) !== capture || !capture.writer) return;
      const offset = capture.sync.sound(time, rate, arrived);
      if (offset === null) return;
      try {
        capture.writer.write(soundRecord(data, rate, offset));
      } catch (error) {
        fail(error);
      }
    };
    capture.stream = source.open(camera, frame => {
      if (captures.get(camera.id) !== capture) return;
      if (frame.damaged) return void (capture.waitingKey = true);
      if (capture.waitingKey && !frame.key) return;
      capture.waitingKey = false;
      try {
        if (!capture.writer) {
          if (!frame.key) return;
          capture.writer = store.create(camera.id, start);
        }
        if (frame.key && !capture.gotThumb) {
          store.saveThumb(camera.id, start, frame.data);
          capture.gotThumb = true;
        }
        const offset = frame.time === undefined ? now() - start : capture.clock(frame.time);
        capture.sync.picture(offset, frame.arrived ?? now());
        capture.writer.write(frameRecord(frame.data, frame.key, offset));
      } catch (error) {
        fail(error);
      }
    }, s => sound(s.data, s.time, s.rate, s.arrived));
  };

  const onMotion = (camera: Camera, active: boolean) => {
    const pending = quiet.get(camera.id);
    if (pending) {
      clearTimeout(pending);
      quiet.delete(camera.id);
    }
    if (active) {
      begin(camera);
    } else if (captures.has(camera.id)) {
      // Let the clip run a little past the end of movement, then close it.
      quiet.set(
        camera.id,
        setTimeout(() => {
          quiet.delete(camera.id);
          finish(camera.id);
        }, MOTION_LINGER_MS),
      );
    }
  };

  return {
    /** Starts watchers for cameras that have ONVIF, stops watchers for the rest. */
    sync() {
      const current = new Map(cameras().filter(c => c.capabilities.ptz).map(c => [c.id, c] as const));
      for (const [id, watch] of watches) {
        if (!current.has(id)) {
          void watch.stop();
          watches.delete(id);
          finish(id);
        }
      }
      for (const [id, camera] of current) {
        if (watches.has(id)) continue;
        watches.set(
          id,
          watchMotion(
            { host: camera.host, port: camera.capabilities.ptz!.port, user: camera.user, password: camera.password },
            active => onMotion(camera, active),
            log,
          ),
        );
      }
    },
    list: (cameraId: string): Segment[] => store.list(cameraId).sort((a, b) => b.start - a.start),
    forget(cameraId: string) {
      watches.get(cameraId)?.stop();
      watches.delete(cameraId);
      finish(cameraId);
      store.purge(cameraId);
    },
    close: () => Promise.all([...watches.values()].map(w => w.stop())).then(() => captures.forEach((_, id) => finish(id))),
  };
}
export type Motion = ReturnType<typeof createMotion>;
