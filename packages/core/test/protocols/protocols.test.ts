import assert from 'node:assert/strict';
import test from 'node:test';

import { nodePlatform } from '../../src/adapters/node.ts';
import type { VideoFrame } from '../../src/domain/rtp.ts';
import { framePacket, openIntercom } from '../../src/protocols/intercom.ts';
import { onvifMove, profiles } from '../../src/protocols/onvif.ts';
import { RtspError, RtspSession } from '../../src/protocols/rtsp.ts';
import { fakeCamera } from '../fake-camera.ts';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test('RTSP: authenticates, receives a frame and tears down', async () => {
  const camera = await fakeCamera();
  const frames: VideoFrame[] = [];
  const session = new RtspSession(nodePlatform, { host: '127.0.0.1', port: camera.port, password: 'secret', path: '/onvif2', onVideo: f => frames.push(f) });
  await session.start();
  await wait(100);
  await session.stop();
  assert.equal(frames.length, 1);
  assert.equal(frames[0].key, true);
  assert.ok(camera.seen.some(request => request.startsWith('TEARDOWN')));
  assert.ok(!camera.seen.some(request => request.includes('secret')), 'the password never travels in clear');
  await camera.close();
});

test('RTSP: a wrong password is reported as such', async () => {
  const camera = await fakeCamera();
  const session = new RtspSession(nodePlatform, { host: '127.0.0.1', port: camera.port, password: 'nope', path: '/onvif1' });
  await assert.rejects(session.start(), (error: RtspError) => error.status === 401 && /wrong user or camera password/.test(error.message));
  await session.stop();
  await camera.close();
});

test('ONVIF: lists profiles and sends one move', async () => {
  const camera = await fakeCamera();
  const target = { host: '127.0.0.1', port: camera.port };
  assert.deepEqual(await profiles(nodePlatform, target), ['P0']);
  await onvifMove(nodePlatform, target, 'P0')([-1, 0]);
  assert.match(camera.seen.at(-1)!, /ContinuousMove.*x="-1" y="0"/s);
  await camera.close();
});

test('talk: opens the channel and frames the audio', async () => {
  const camera = await fakeCamera();
  const channel = await openIntercom(nodePlatform, '127.0.0.1', camera.port);
  assert.match(channel.status, / 200 /);
  await channel.close();
  assert.match(camera.seen[0], /AudioCtlCmd:OPEN/);
  const packet = framePacket(new Uint8Array(320).fill(7));
  assert.deepEqual([...packet.subarray(0, 4)], [0x24, 0x02, 332 & 0xff, 332 >> 8]);
  await camera.close();
});
