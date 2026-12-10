import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ensureAdmin, forgetInitialPassword, openRepositories } from '../../src/infrastructure/json-repositories.ts';
import { randomIds, scryptHasher } from '../../src/infrastructure/security.ts';

const directory = () => mkdtempSync(path.join(tmpdir(), 'camapp-store-'));

test('scrypt: salted, verifiable, and safe against junk', () => {
  const hash = scryptHasher.hash('segredo-longo');
  assert.notEqual(hash, scryptHasher.hash('segredo-longo'));
  assert.equal(scryptHasher.verify('segredo-longo', hash), true);
  assert.equal(scryptHasher.verify('outro', hash), false);
  assert.equal(scryptHasher.verify('x', 'not-a-hash'), false);
});

test('first start creates an administrator and keeps data private', () => {
  const data = directory();
  const repositories = openRepositories(data);
  const { initialPasswordFile } = ensureAdmin(data, repositories, scryptHasher, randomIds);
  const { password } = JSON.parse(readFileSync(initialPasswordFile!, 'utf8'));
  const [admin] = openRepositories(data).users.list();
  assert.equal(admin.role, 'admin');
  assert.equal(scryptHasher.verify(password, admin.passwordHash), true);
  assert.equal(statSync(path.join(data, 'users.json')).mode & 0o777, 0o600);
  forgetInitialPassword(data);
  forgetInitialPassword(data);
  assert.equal(existsSync(initialPasswordFile!), false);
  rmSync(data, { recursive: true, force: true });
});

test('an earlier installation keeps its password, and the environment still wins', () => {
  const data = directory();
  writeFileSync(path.join(data, 'access.json'), JSON.stringify({ password: 'senha-antiga' }));
  const repositories = openRepositories(data);
  ensureAdmin(data, repositories, scryptHasher, randomIds);
  assert.equal(scryptHasher.verify('senha-antiga', repositories.users.list()[0].passwordHash), true);
  ensureAdmin(data, repositories, scryptHasher, randomIds, 'do-ambiente');
  assert.equal(repositories.users.list().length, 1);
  assert.equal(scryptHasher.verify('do-ambiente', repositories.users.list()[0].passwordHash), true);
  rmSync(data, { recursive: true, force: true });
});
