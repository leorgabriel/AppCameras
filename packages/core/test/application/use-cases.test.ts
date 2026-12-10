import assert from 'node:assert/strict';
import test from 'node:test';

import { nodePlatform } from '../../src/adapters/node.ts';
import { diagnose } from '../../src/application/diagnose.ts';
import type { Platform, TcpConnection } from '../../src/application/ports.ts';
import { Ptz } from '../../src/application/ptz.ts';
import { Talker } from '../../src/application/talker.ts';
import type { Vector } from '../../src/domain/motion.ts';
import { fakeCamera } from '../fake-camera.ts';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test('movement: one command in flight, each new direction moves at least once', async () => {
  const sent: Vector[] = [];
  let running = 0;
  const ptz = new Ptz(async vector => {
    assert.equal(++running, 1);
    await wait(5);
    sent.push(vector);
    running--;
  });
  ptz.set('right', 3);
  ptz.set(null);
  await wait(60);
  assert.equal(sent.length, 3);
  ptz.set('up');
  ptz.set(null);
  await wait(30);
  assert.deepEqual(sent.at(-1), [0, 1]);
});

test('movement: halt drops what is queued', async () => {
  let count = 0;
  const ptz = new Ptz(async () => {
    count++;
    await wait(10);
  });
  ptz.set('left', 10);
  ptz.set(null);
  ptz.halt();
  await wait(60);
  assert.equal(count, 1);
});

test('talk: audio goes out in whole packets and the channel closes after silence', async () => {
  const written: Uint8Array[] = [];
  let closed = false;
  const connection: TcpConnection = {
    write: data => {
      written.push(data);
      if (written.length === 1) queueMicrotask(() => onData(new TextEncoder().encode('RTSP/1.0 200 OK\r\n\r\n')));
    },
    onData: handler => (onData = handler),
    onClose: () => {},
    close: () => (closed = true),
  };
  let onData: (data: Uint8Array) => void = () => {};
  const platform = { connect: async () => connection } as unknown as Platform;
  new Talker(platform, 'camera').speak(new Uint8Array(700), 8000);
  await wait(2200);
  assert.equal(written.filter(w => w[0] === 0x24).length, 2);
  assert.equal(closed, true);
});

test('diagnosis stops at an unreachable camera and leaks nothing', async () => {
  const checks = await diagnose(nodePlatform, { host: '127.0.0.1', password: 'secret-value', rtspPort: 1 });
  assert.deepEqual(checks.map(c => [c.id, c.result]), [['rtsp-port', 'fail']]);
  assert.ok(!JSON.stringify(checks).includes('secret-value'));
});

test('diagnosis stops at a wrong password', async () => {
  const camera = await fakeCamera();
  const checks = await diagnose(nodePlatform, { host: '127.0.0.1', password: 'wrong', rtspPort: camera.port });
  assert.deepEqual(checks.map(c => [c.id, c.result]), [['rtsp-port', 'ok'], ['video-onvif1', 'fail']]);
  assert.equal(checks[1].detail, 'wrong user or camera password');
  await camera.close();
});
