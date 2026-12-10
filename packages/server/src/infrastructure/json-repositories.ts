// JSON files in a data directory readable only by the server's user.
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Ids, PasswordHasher, Repositories, Repository } from '../application/ports.ts';
import { ADMIN_USERNAME } from '../constants.ts';
import type { Group, User } from '../domain/access.ts';
import type { Camera } from '../domain/camera.ts';

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  }
}

function writeJson(file: string, value: unknown): void {
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

function repository<T extends { id: string }>(file: string): Repository<T> {
  let items = readJson<T[]>(file, []);
  return {
    list: () => items,
    save(item) {
      const index = items.findIndex(i => i.id === item.id);
      items = index < 0 ? [...items, item] : items.map(i => (i.id === item.id ? item : i));
      writeJson(file, items);
    },
    remove(id) {
      items = items.filter(i => i.id !== id);
      writeJson(file, items);
    },
  };
}

export function openRepositories(directory: string): Repositories {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  return {
    cameras: repository<Camera>(path.join(directory, 'cameras.json')),
    users: repository<User>(path.join(directory, 'users.json')),
    groups: repository<Group>(path.join(directory, 'groups.json')),
  };
}

/**
 * Makes sure there is an administrator. The first password comes from the
 * environment, from an earlier version's access.json, or is generated into it.
 */
export function ensureAdmin(directory: string, repositories: Repositories, hasher: PasswordHasher, ids: Ids, environmentPassword?: string) {
  const accessFile = path.join(directory, 'access.json');
  const admin = repositories.users.list().find(u => u.username === ADMIN_USERNAME);
  if (admin) {
    // A password set in the environment keeps winning, as before users existed.
    if (environmentPassword && !hasher.verify(environmentPassword, admin.passwordHash)) {
      repositories.users.save({ ...admin, role: 'admin', passwordHash: hasher.hash(environmentPassword) });
    }
    return { initialPasswordFile: null };
  }
  let password = environmentPassword || readJson<{ password?: string }>(accessFile, {}).password;
  if (!password) {
    password = ids.token().slice(0, 16);
    writeJson(accessFile, { username: ADMIN_USERNAME, password });
  }
  repositories.users.save({ id: ids.id(), username: ADMIN_USERNAME, passwordHash: hasher.hash(password), role: 'admin', groupIds: [] });
  return { initialPasswordFile: environmentPassword ? null : accessFile };
}

/** Once the administrator picks a password, the initial one is no longer worth keeping. */
export function forgetInitialPassword(directory: string): void {
  try {
    unlinkSync(path.join(directory, 'access.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
