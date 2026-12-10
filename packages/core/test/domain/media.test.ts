import assert from 'node:assert/strict';
import test from 'node:test';

import { alawToPcm, concat, fromBase64, toBase64 } from '../../src/domain/bytes.ts';
import { H264Depacketizer, HevcDepacketizer, Reorder, type VideoFrame } from '../../src/domain/rtp.ts';
import { bounded, MAX_ZOOM, NO_ZOOM, pinch } from '../../src/domain/zoom.ts';
import { pcmaRate } from '../../src/protocols/rtsp.ts';

const rtp = (seq: number, marker: boolean, payload: number[]) =>
  Uint8Array.from([0x80, marker ? 0xe0 : 0x60, seq >> 8, seq & 0xff, 0, 0, 0, 1, 0, 0, 0, 2, ...payload]);
const fragment = (header: number, byte: number) => [49 << 1, 1, header, byte];

function pipeline() {
  const frames: VideoFrame[] = [];
  const video = new HevcDepacketizer(frame => frames.push(frame));
  const reorder = new Reorder(20, p => video.push(p), () => video.gap());
  return { frames, reorder };
}

test('base64, concat and A-law', () => {
  assert.equal(toBase64(Uint8Array.of(0, 1, 2, 250, 255)), 'AAEC+v8=');
  assert.deepEqual([...fromBase64('AAEC+v8=')], [0, 1, 2, 250, 255]);
  assert.deepEqual([...concat([Uint8Array.of(1), Uint8Array.of(2, 3)])], [1, 2, 3]);
  assert.equal(alawToPcm(Uint8Array.of(0xd5))[0], 8);
});

test('rebuilds a fragmented keyframe that arrives out of order', () => {
  const { frames, reorder } = pipeline();
  reorder.push(rtp(10, false, fragment(0x80 | 19, 0xaa)));
  reorder.push(rtp(12, true, fragment(0x40 | 19, 0xcc)));
  reorder.push(rtp(11, false, fragment(19, 0xbb)));
  reorder.close();
  assert.equal(frames.length, 1);
  assert.equal(frames[0].key, true);
  assert.deepEqual([...frames[0].data], [0, 0, 0, 1, 19 << 1, 1, 0xaa, 0xbb, 0xcc]);
});

test('puts parameter sets in front of a keyframe', () => {
  const { frames, reorder } = pipeline();
  [32, 33, 34].forEach((type, i) => reorder.push(rtp(i, false, [type << 1, 1, type])));
  reorder.push(rtp(3, true, [19 << 1, 1, 9]));
  assert.deepEqual([...frames[0].data].filter((_, i) => i % 7 === 4), [32 << 1, 33 << 1, 34 << 1, 19 << 1]);
});

test('gives up on a lost packet, counts it and marks the frame', async () => {
  const { frames, reorder } = pipeline();
  reorder.push(rtp(1, true, [2, 1, 1]));
  reorder.push(rtp(3, true, [2, 1, 3]));
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(reorder.lost, 1);
  assert.deepEqual(frames.map(f => f.damaged), [false, true]);
});

test('each frame carries its RTP timestamp, read as unsigned', () => {
  const at = (seq: number, time: number, payload: number[]) => {
    const packet = rtp(seq, true, payload);
    new DataView(packet.buffer).setUint32(4, time);
    return packet;
  };
  const hevc: VideoFrame[] = [];
  const h265 = new HevcDepacketizer(frame => hevc.push(frame));
  h265.push(at(1, 7500, [19 << 1, 1, 9]));
  h265.push(at(2, 0xfffffff0, [1 << 1, 1, 9]));
  assert.deepEqual(hevc.map(f => f.time), [7500, 0xfffffff0]);
  const avc: VideoFrame[] = [];
  const h264 = new H264Depacketizer(frame => avc.push(frame));
  h264.push(at(1, 90000, [0x65, 9]));
  assert.deepEqual(avc.map(f => [f.key, f.time]), [[true, 90000]]);
});

test('sound is taken only as G.711 A-law, at the rate the camera states', () => {
  // as both cameras describe it (measured)
  assert.equal(pcmaRate('audio 0 RTP/AVP 8\r\na=rtpmap:8 PCMA/8000\r\na=control:trackID=4\r\n'), 8000);
  assert.equal(pcmaRate('audio 0 RTP/AVP 97\r\na=rtpmap:97 PCMA/16000\r\n'), 16000);
  assert.equal(pcmaRate('audio 0 RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\n'), 0);
  assert.equal(pcmaRate('audio 0 RTP/AVP 97\r\na=rtpmap:97 MPEG4-GENERIC/16000\r\n'), 0);
});

test('zoom keeps the point under the fingers and stays inside the picture', () => {
  const zoom = pinch(NO_ZOOM, { x: 60, y: -30 }, { x: 60, y: -30 }, 2, 400, 200);
  assert.equal(zoom.scale * 60 + zoom.x, 60);
  assert.deepEqual(bounded({ scale: 2, x: 999, y: -999 }, 400, 200), { scale: 2, x: 200, y: -100 });
  assert.equal(pinch(NO_ZOOM, { x: 0, y: 0 }, { x: 0, y: 0 }, 99, 400, 200).scale, MAX_ZOOM);
});
