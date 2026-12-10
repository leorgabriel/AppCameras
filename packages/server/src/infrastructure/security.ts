import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';

import type { Ids, PasswordHasher } from '../application/ports.ts';

const KEY_BYTES = 32;

export const scryptHasher: PasswordHasher = {
  hash(password) {
    const salt = randomBytes(16);
    return `scrypt$${salt.toString('base64')}$${scryptSync(password, salt, KEY_BYTES).toString('base64')}`;
  },
  verify(password, hash) {
    const [kind, salt, key] = hash.split('$');
    if (kind !== 'scrypt' || !salt || !key) return false;
    return timingSafeEqual(scryptSync(password, Buffer.from(salt, 'base64'), KEY_BYTES), Buffer.from(key, 'base64'));
  },
};

export const randomIds: Ids = {
  id: () => randomUUID(),
  token: () => randomBytes(24).toString('base64url'),
};
