// Segments as files: <directory>/<camera>/<start in ms>.rec, for the server's user only.
import { closeSync, createReadStream, mkdirSync, openSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';

import type { RecordingStore } from '../application/ports.ts';
import type { Segment } from '../domain/recording.ts';

const SEGMENT_FILE = /^(\d+)\.rec$/;

const entries = (directory: string): string[] => {
  try {
    return readdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
};

export function createRecordingStore(directory: string): RecordingStore {
  const file = (cameraId: string, start: number) => path.join(directory, cameraId, `${start}.rec`);
  return {
    create(cameraId, start) {
      mkdirSync(path.join(directory, cameraId), { recursive: true, mode: 0o700 });
      let handle: number | null = openSync(file(cameraId, start), 'w', 0o600);
      return {
        write: chunk => void (handle !== null && writeSync(handle, chunk)),
        close() {
          if (handle !== null) closeSync(handle);
          handle = null;
        },
      };
    },
    list(): Segment[] {
      return entries(directory).flatMap(cameraId =>
        entries(path.join(directory, cameraId)).flatMap(name => {
          const start = Number(SEGMENT_FILE.exec(name)?.[1]);
          if (!start) return [];
          const info = statSync(path.join(directory, cameraId, name));
          return [{ cameraId, start, end: Math.max(start, Math.round(info.mtimeMs)), bytes: info.size }];
        }),
      );
    },
    read(cameraId, start) {
      const target = file(cameraId, start);
      try {
        statSync(target);
      } catch {
        return null;
      }
      return createReadStream(target);
    },
    remove: segment => rmSync(file(segment.cameraId, segment.start), { force: true }),
    purge: cameraId => rmSync(path.join(directory, cameraId), { recursive: true, force: true }),
  };
}
