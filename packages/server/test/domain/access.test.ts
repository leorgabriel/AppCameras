import assert from 'node:assert/strict';
import test from 'node:test';

import { allows, permissionsFor, validPassword, validUsername, type Group, type User } from '../../src/domain/access.ts';
import { isPrivateHost, newCamera } from '../../src/domain/camera.ts';
import { DomainError } from '../../src/domain/errors.ts';

const member: User = { id: 'u', username: 'maria', passwordHash: '', role: 'member', groupIds: ['a', 'b'] };
const groups: Group[] = [
  { id: 'a', name: 'Moradores', cameraIds: ['c1'], permissions: { move: false, listen: true, talk: false } },
  { id: 'b', name: 'Quintal', cameraIds: ['c1', 'c2'], permissions: { move: true, listen: false, talk: false } },
  { id: 'z', name: 'Outro', cameraIds: ['c3'], permissions: { move: true, listen: true, talk: true } },
];

test('a member gets the union of their groups, and nothing else', () => {
  assert.deepEqual(permissionsFor(member, groups, 'c1'), { move: true, listen: true, talk: false });
  assert.deepEqual(permissionsFor(member, groups, 'c2'), { move: true, listen: false, talk: false });
  assert.equal(permissionsFor(member, groups, 'c3'), null);
});

test('an administrator may do everything', () => {
  assert.deepEqual(permissionsFor({ ...member, role: 'admin', groupIds: [] }, [], 'any'), { move: true, listen: true, talk: true });
});

test('seeing is implied by access, the rest must be granted', () => {
  const permissions = permissionsFor(member, groups, 'c2');
  assert.equal(allows(permissions, 'view'), true);
  assert.equal(allows(permissions, 'talk'), false);
  assert.equal(allows(null, 'view'), false);
});

test('names, passwords and camera addresses are validated', () => {
  assert.equal(validUsername('  Maria.Silva '), 'maria.silva');
  assert.throws(() => validUsername('a b'), DomainError);
  assert.throws(() => validPassword('curta'), DomainError);
  for (const host of ['10.0.0.2', '192.168.1.5', '172.20.1.1']) assert.equal(isPrivateHost(host), true);
  for (const host of ['8.8.8.8', '172.40.0.1', 'localhost', '192.168.1.5.evil.example']) assert.equal(isPrivateHost(host), false);
  assert.throws(() => newCamera('1', { host: '8.8.8.8', password: 'x', capabilities: { videoPath: '/onvif2' } }), DomainError);
});
