// Cameras and the access password, in a data directory readable only by this user.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Capabilities } from '@camapp/core';

export type Camera = { id: string; name: string; host: string; user: string; password: string; capabilities: Capabilities };
export type PublicCamera = Omit<Camera, 'password'>;

export function openStore(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = (name: string) => path.join(directory, name);
  const read = <T>(name: string, fallback: T): T => {
    try {
      return JSON.parse(readFileSync(file(name), 'utf8')) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
      throw error;
    }
  };
  const write = (name: string, value: unknown) => {
    writeFileSync(file(`${name}.tmp`), JSON.stringify(value, null, 2), { mode: 0o600 });
    renameSync(file(`${name}.tmp`), file(name));
  };
  let cameras = read<Camera[]>('cameras.json', []);
  let access = read<{ password: string } | null>('access.json', null);
  if (!access) {
    access = { password: randomBytes(9).toString('base64url') };
    write('access.json', access);
  }

  return {
    password: process.env.CAMAPP_PASSWORD || access.password,
    list: (): PublicCamera[] => cameras.map(({ password: _hidden, ...camera }) => camera),
    get: (id: string) => cameras.find(camera => camera.id === id),
    add(camera: Omit<Camera, 'id'>): PublicCamera {
      const saved = { ...camera, id: randomUUID() };
      cameras = [...cameras, saved];
      write('cameras.json', cameras);
      const { password: _hidden, ...visible } = saved;
      return visible;
    },
    remove(id: string) {
      cameras = cameras.filter(camera => camera.id !== id);
      write('cameras.json', cameras);
    },
  };
}
