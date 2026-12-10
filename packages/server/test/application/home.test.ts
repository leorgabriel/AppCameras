import assert from 'node:assert/strict';
import test from 'node:test';

import { createAuth } from '../../src/application/auth.ts';
import { createHome } from '../../src/application/home.ts';
import type { Ids, PasswordHasher, Repository } from '../../src/application/ports.ts';
import { LOGIN_ATTEMPTS, LOGIN_WINDOW_MS, SESSION_SECONDS } from '../../src/constants.ts';
import type { Group, User } from '../../src/domain/access.ts';
import type { Camera } from '../../src/domain/camera.ts';
import { DomainError, type ErrorKind } from '../../src/domain/errors.ts';

const memory = <T extends { id: string }>(items: T[] = []): Repository<T> => ({
  list: () => items,
  save: item => void (items = [...items.filter(i => i.id !== item.id), item]),
  remove: id => void (items = items.filter(i => i.id !== id)),
});
const hasher: PasswordHasher = { hash: p => `#${p}`, verify: (p, h) => h === `#${p}` };
const kind = (wanted: ErrorKind) => (error: unknown) => error instanceof DomainError && error.kind === wanted;
const capabilities = { videoPath: '/onvif2' as const, sound: true, ptz: null, talk: true };

function world() {
  let counter = 0;
  const ids: Ids = { id: () => `id${++counter}`, token: () => `token${++counter}` };
  const clock = { now: 1_000 };
  const admin: User = { id: 'admin', username: 'admin', passwordHash: '#admin-password', role: 'admin', groupIds: [] };
  const repositories = { cameras: memory<Camera>(), users: memory<User>([admin]), groups: memory<Group>() };
  const auth = createAuth(repositories, hasher, ids, () => clock.now);
  let changes = 0;
  const home = createHome(repositories, auth, hasher, ids, () => changes++);
  const camera = home.addCamera(admin, { name: 'Fundos', host: '192.168.1.5', password: 'cam', capabilities });
  return { repositories, auth, home, admin, clock, camera: camera.id, changes: () => changes };
}

test('login: right and wrong credentials, then the attempt limit', () => {
  const { auth, clock } = world();
  assert.equal(auth.userOf(auth.login(undefined, 'admin-password')).username, 'admin');
  assert.throws(() => auth.login('ghost', 'admin-password'), kind('unauthenticated'));
  for (let i = 1; i < LOGIN_ATTEMPTS; i++) assert.throws(() => auth.login('admin', 'no'), kind('unauthenticated'));
  assert.throws(() => auth.login('admin', 'admin-password'), kind('too-many'));
  clock.now += LOGIN_WINDOW_MS + 1;
  assert.ok(auth.login('admin', 'admin-password'));
});

test('sessions expire and can be ended', () => {
  const { auth, clock } = world();
  const token = auth.login('admin', 'admin-password');
  auth.logout(token);
  assert.throws(() => auth.userOf(token), kind('unauthenticated'));
  const other = auth.login('admin', 'admin-password');
  clock.now += SESSION_SECONDS * 1000 + 1;
  assert.throws(() => auth.userOf(other), kind('unauthenticated'));
});

test('a member sees only their cameras, without addresses or passwords', () => {
  const { home, admin, camera, repositories } = world();
  const group = home.saveGroup(admin, { name: 'Moradores', cameraIds: [camera, 'unknown'], permissions: { listen: true } });
  assert.deepEqual(group.cameraIds, [camera]);
  const created = home.addUser(admin, { username: 'maria', password: 'senha-da-maria', groupIds: [group.id] });
  assert.ok(!('passwordHash' in created));
  const maria = repositories.users.list().find(u => u.id === created.id)!;
  const [seen] = home.listCameras(maria);
  assert.equal(seen.name, 'Fundos');
  assert.equal(seen.host, undefined);
  assert.ok(!JSON.stringify(seen).includes('cam"'));
  assert.equal(home.cameraFor(maria, camera, 'listen').id, camera);
  assert.throws(() => home.cameraFor(maria, camera, 'move'), kind('forbidden'));
  assert.throws(() => home.cameraFor(maria, 'unknown', 'view'), kind('not-found'));
  for (const attempt of [
    () => home.listUsers(maria),
    () => home.addCamera(maria, {}),
    () => home.removeCamera(maria, camera),
    () => home.saveGroup(maria, { name: 'x' }),
  ]) {
    assert.throws(attempt, kind('forbidden'));
  }
});

test('removing a person ends their session and announces the change', () => {
  const { home, auth, admin, changes } = world();
  const maria = home.addUser(admin, { username: 'maria', password: 'senha-da-maria' });
  const token = auth.login('maria', 'senha-da-maria');
  const before = changes();
  home.removeUser(admin, maria.id);
  assert.throws(() => auth.userOf(token), kind('unauthenticated'));
  assert.equal(changes(), before + 1);
});

test('the administrator cannot lock everyone out', () => {
  const { home, admin } = world();
  assert.throws(() => home.removeUser(admin, admin.id), kind('conflict'));
  assert.throws(() => home.updateUser(admin, admin.id, { role: 'member' }), kind('conflict'));
});

test('duplicates are refused and removed things are forgotten', () => {
  const { home, admin, camera, repositories } = world();
  const group = home.saveGroup(admin, { name: 'Casa', cameraIds: [camera] });
  assert.throws(() => home.saveGroup(admin, { name: 'casa' }), kind('conflict'));
  const user = home.addUser(admin, { username: 'joao', password: 'senha-do-joao', groupIds: [group.id] });
  assert.throws(() => home.addUser(admin, { username: 'JOAO', password: 'outra-senha' }), kind('conflict'));
  home.removeCamera(admin, camera);
  assert.deepEqual(repositories.groups.list()[0].cameraIds, []);
  home.removeGroup(admin, group.id);
  assert.deepEqual(repositories.users.list().find(u => u.id === user.id)!.groupIds, []);
});

test('changing your own password needs the current one', () => {
  const { home, auth, admin, repositories } = world();
  assert.throws(() => home.changeOwnPassword(admin, 'wrong', 'nova-senha-longa'), kind('forbidden'));
  home.changeOwnPassword(admin, 'admin-password', 'nova-senha-longa');
  assert.ok(auth.login('admin', 'nova-senha-longa'));
  assert.equal(repositories.users.list()[0].role, 'admin');
});
