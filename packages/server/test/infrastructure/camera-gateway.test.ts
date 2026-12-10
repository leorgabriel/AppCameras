import assert from 'node:assert/strict';
import type { NetworkInterfaceInfo } from 'node:os';
import test from 'node:test';

import { createFeeds } from '../../src/application/feeds.ts';
import type { SourceFrame } from '../../src/application/ports.ts';
import { MAX_VIDEO_BACKLOG } from '../../src/constants.ts';
import type { Camera } from '../../src/domain/camera.ts';
import { createCameraGateway, ownAddresses } from '../../src/infrastructure/camera-gateway.ts';

const frame = (byte: number, key = false): SourceFrame => ({ data: Uint8Array.of(byte), key, damaged: false, time: 0xfffffff0 + byte });
/** [flags, time, first byte] of each message sent to the viewer. */
const messages = (chunks: Uint8Array[]) =>
  chunks.map(chunk => {
    const view = Buffer.from(chunk);
    assert.equal(view.readUInt32BE(0), chunk.length - 9);
    return [view[4], view.readUInt32BE(5), view[9]];
  });

function relaying() {
  let push = (_: SourceFrame) => {};
  const feeds = createFeeds({ open: (_camera, onFrame) => ((push = onFrame), { stop: async () => {} }) });
  const gateway = createCameraGateway(() => {}, undefined, feeds);
  const sent: Uint8Array[] = [];
  const sink = { backlog: () => 0, write: (chunk: Uint8Array) => void sent.push(chunk), end: () => {} };
  const camera = { id: 'c1', host: '192.168.1.9', password: 'x', capabilities: { videoPath: '/onvif1', videoCodec: 'h264' } } as Camera;
  return { push: (f: SourceFrame) => push(f), gateway, sink, sent, camera };
}

test('video goes out with its camera time, stored pictures marked as catch-up', async () => {
  const { push, gateway, sink, sent, camera } = relaying();
  await gateway.relay(camera, 'video', 'u1', { ...sink, write: () => {} });
  push(frame(1, true));
  push(frame(2));
  await gateway.relay(camera, 'video', 'u1', sink);
  push(frame(3));
  assert.deepEqual(messages(sent), [
    [1 | 4, 0xfffffff1, 1],
    [4, 0xfffffff2, 2],
    [0, 0xfffffff3, 3],
  ]);
});

test('a viewer that falls behind skips to the next keyframe', async () => {
  const { push, gateway, sink, sent, camera } = relaying();
  let backlog = 0;
  await gateway.relay(camera, 'video', 'u1', { ...sink, backlog: () => backlog });
  push(frame(1, true));
  backlog = MAX_VIDEO_BACKLOG + 1;
  push(frame(2));
  backlog = 0;
  push(frame(3)); // would decode as garbage without picture 2
  push(frame(4, true));
  push(frame(5));
  assert.deepEqual(messages(sent).map(m => m[2]), [1, 4, 5]);
});

const ip = (address: string, internal = false, family = 'IPv4') => ({ address, internal, family }) as NetworkInterfaceInfo;

test('a search starts from real networks only', () => {
  const interfaces = {
    lo: [ip('127.0.0.1', true)],
    eth0: [ip('192.168.1.10'), ip('fe80::1', false, 'IPv6')],
    docker0: [ip('172.17.0.1')],
    'br-1a2b': [ip('172.18.0.1')],
    utun3: [ip('10.8.0.2')],
  };
  assert.deepEqual(ownAddresses(interfaces), ['192.168.1.10']);
});
