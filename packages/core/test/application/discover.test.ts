import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';

import { nodePlatform } from '../../src/adapters/node.ts';
import { discoverCameras } from '../../src/application/discover.ts';
import { neighbours } from '../../src/domain/network.ts';
import { fakeCamera } from '../fake-camera.ts';

test('neighbours: the rest of each private /24, never a public one', () => {
  const hosts = neighbours(['192.168.1.20', '192.168.1.21', '8.8.8.8']);
  assert.equal(hosts.length, 252);
  assert.ok(hosts.includes('192.168.1.1') && hosts.includes('192.168.1.254'));
  assert.ok(!hosts.includes('192.168.1.20') && !hosts.includes('192.168.1.255'));
  assert.deepEqual(neighbours(['8.8.8.8', '100.64.0.1']), []);
});

test('discovery: finds what answers RTSP, without sending a password', async () => {
  const camera = await fakeCamera();
  const progress: number[] = [];
  const found = await discoverCameras(nodePlatform, { hosts: ['127.0.0.1'], port: camera.port, onProgress: done => progress.push(done) });
  assert.deepEqual(found, [{ host: '127.0.0.1', server: '' }]);
  assert.deepEqual(progress, [1]);
  assert.equal(camera.seen.length, 1);
  assert.match(camera.seen[0], /^OPTIONS /);
  assert.doesNotMatch(camera.seen[0], /Authorization/);
  await camera.close();
});

test('discovery: ignores other services and closed ports, and can be cancelled', async () => {
  const web = net.createServer(socket => socket.on('data', () => socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')));
  await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
  const { port } = web.address() as net.AddressInfo;
  assert.deepEqual(await discoverCameras(nodePlatform, { hosts: ['127.0.0.1'], port }), []);
  await new Promise<void>(resolve => web.close(() => resolve()));
  assert.deepEqual(await discoverCameras(nodePlatform, { hosts: ['127.0.0.1'], port }), []);
  assert.deepEqual(await discoverCameras(nodePlatform, { hosts: ['127.0.0.1'], port, signal: { cancelled: true } }), []);
});
