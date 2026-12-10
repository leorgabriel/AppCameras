// A still picture per camera for the home page, and whether it answers. Kept in
// memory only. The server cannot decode video: it hands out one keyframe.
import { PREVIEW_FRESH_MS } from '../constants.ts';
import type { Camera } from '../domain/camera.ts';
import type { CameraProbe, Clock } from './ports.ts';

export type Preview = { data: Uint8Array; takenAt: number };
export type CameraState = { online: boolean; preview: Preview | null };

export function createPreviews(probe: CameraProbe, now: Clock = Date.now) {
  const cache = new Map<string, Preview>();
  const asking = new Map<string, Promise<CameraState>>();
  // Cheap cameras stall on overlapping handshakes: captures run one at a time.
  let queue: Promise<unknown> = Promise.resolve();

  const capture = (camera: Camera): Promise<void> => {
    const run = async () => {
      const data = await probe.keyframe(camera).catch(() => null);
      if (data) cache.set(camera.id, { data, takenAt: now() });
    };
    const result = queue.then(run, run);
    queue = result;
    return result;
  };

  const look = async (camera: Camera, again: boolean): Promise<CameraState> => {
    const online = await probe.reachable(camera);
    const stored = cache.get(camera.id);
    if (online && (again || !stored || now() - stored.takenAt >= PREVIEW_FRESH_MS)) await capture(camera);
    return { online, preview: cache.get(camera.id) ?? null };
  };

  return {
    /** `again` asks for a new picture even if the stored one is recent. */
    state(camera: Camera, again = false): Promise<CameraState> {
      // Several viewers at once share one look at the camera.
      const pending = asking.get(camera.id);
      if (pending) return pending;
      const result = look(camera, again).finally(() => asking.delete(camera.id));
      asking.set(camera.id, result);
      return result;
    },
    forget(cameraId: string): void {
      cache.delete(cameraId);
    },
  };
}
export type Previews = ReturnType<typeof createPreviews>;
