// Motion events on disk: <directory>/<camera>/<start>.ev is the clip (same record
// format as a recording), <start>.key is the first keyframe, for the thumbnail.
import { closeSync, createReadStream, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';

import type { Segment } from '../domain/recording.ts';

const CLIP_FILE = /^(\d+)\.ev$/;

const entries = (directory: string): string[] => {
  try {
    return readdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
};

export function createMotionStore(directory: string) {
  const clip = (cameraId: string, start: number) => path.join(directory, cameraId, `${start}.ev`);
  const thumb = (cameraId: string, start: number) => path.join(directory, cameraId, `${start}.key`);
  return {
    create(cameraId: string, start: number) {
      mkdirSync(path.join(directory, cameraId), { recursive: true, mode: 0o700 });
      let handle: number | null = openSync(clip(cameraId, start), 'w', 0o600);
      return {
        write: (chunk: Uint8Array) => void (handle !== null && writeSync(handle, chunk)),
        close() {
          if (handle !== null) closeSync(handle);
          handle = null;
        },
      };
    },
    saveThumb(cameraId: string, start: number, data: Uint8Array) {
      mkdirSync(path.join(directory, cameraId), { recursive: true, mode: 0o700 });
      writeFileSync(thumb(cameraId, start), data, { mode: 0o600 });
    },
    list(cameraId?: string): Segment[] {
      const cameras = cameraId ? [cameraId] : entries(directory);
      return cameras.flatMap(id =>
        entries(path.join(directory, id)).flatMap(name => {
          const start = Number(CLIP_FILE.exec(name)?.[1]);
          if (!start) return [];
          const info = statSync(path.join(directory, id, name));
          return [{ cameraId: id, start, end: Math.max(start, Math.round(info.mtimeMs)), bytes: info.size }];
        }),
      );
    },
    readClip(cameraId: string, start: number) {
      try {
        statSync(clip(cameraId, start));
      } catch {
        return null;
      }
      return createReadStream(clip(cameraId, start));
    },
    readThumb(cameraId: string, start: number): Uint8Array | null {
      try {
        return readFileSync(thumb(cameraId, start));
      } catch {
        return null;
      }
    },
    remove(cameraId: string, start: number) {
      rmSync(clip(cameraId, start), { force: true });
      rmSync(thumb(cameraId, start), { force: true });
    },
    purge: (cameraId: string) => rmSync(path.join(directory, cameraId), { recursive: true, force: true }),
  };
}
export type MotionStore = ReturnType<typeof createMotionStore>;
