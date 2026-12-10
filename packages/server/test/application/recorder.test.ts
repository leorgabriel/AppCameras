import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { createRecorder } from '../../src/application/recorder.ts';
import { SEGMENT_MS, STALL_MS } from '../../src/constants.ts';
import type { Camera } from '../../src/domain/camera.ts';
import { clipClock, expired } from '../../src/domain/recording.ts';
import { createRecordingStore } from '../../src/infrastructure/recording-store.ts';

type Frame = { data: Uint8Array; key: boolean; damaged: boolean };
const frame = (byte: number, key = false, damaged = false): Frame => ({ data: Uint8Array.of(byte), key, damaged });
const camera = (record: boolean) => ({ id: 'c1', name: 'Fundos', record }) as Camera;

function setup(limits = { maxAgeMs: 1e12, maxBytes: 1e12 }) {
  const directory = mkdtempSync(path.join(tmpdir(), 'camapp-rec-'));
  const store = createRecordingStore(directory);
  const world = { cameras: [camera(true)], time: Date.now(), opened: 0, stopped: 0, push: (_: Frame) => {} };
  const recorder = createRecorder({
    ...limits,
    store,
    cameras: () => world.cameras,
    now: () => world.time,
    source: {
      open(_camera, onFrame) {
        world.opened++;
        world.push = onFrame;
        return { stop: async () => void world.stopped++ };
      },
    },
  });
  const bytes = async (start: number) => {
    const parts: Uint8Array[] = [];
    for await (const part of store.read('c1', start)!) parts.push(part);
    return Buffer.concat(parts);
  };
  return { world, recorder, store, bytes, done: () => rmSync(directory, { recursive: true, force: true }) };
}

test('writes from a keyframe on and skips a damaged stretch', async () => {
  const { world, recorder, bytes, done } = setup();
  recorder.sync();
  const start = world.time;
  world.push(frame(1)); // before any keyframe
  world.push(frame(2, true));
  world.time += 40;
  world.push(frame(3));
  world.push(frame(4, false, true));
  world.push(frame(5)); // still waiting for a clean keyframe
  world.time += 40;
  world.push(frame(6, true));
  await recorder.close();
  // [length 4][flags 1][offset 4][data]
  assert.deepEqual([...(await bytes(start))], [0, 0, 0, 1, 1, 0, 0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0, 40, 3, 0, 0, 0, 1, 1, 0, 0, 0, 80, 6]);
  done();
});

test('starts a new segment at the first keyframe after the segment length', () => {
  const { world, recorder, done } = setup();
  recorder.sync();
  const first = world.time;
  world.push(frame(1, true));
  world.time += SEGMENT_MS;
  world.push(frame(2)); // not a keyframe: stays in the first
  world.push(frame(3, true));
  assert.deepEqual(recorder.list('c1').map(s => s.start), [first, first + SEGMENT_MS]);
  done();
});

test('reopens a silent session and stops one no longer wanted', () => {
  const { world, recorder, done } = setup();
  recorder.sync();
  recorder.sync();
  assert.equal(world.opened, 1);
  world.time += STALL_MS;
  recorder.tick();
  assert.deepEqual([world.opened, world.stopped], [2, 1]);
  world.cameras = [camera(false)];
  recorder.sync();
  assert.equal(world.stopped, 2);
  world.push(frame(1, true)); // a late frame from the stopped session
  assert.deepEqual(recorder.list('c1'), []);
  done();
});

test('forgetting a camera deletes its recordings', () => {
  const { world, recorder, done } = setup();
  recorder.sync();
  world.push(frame(1, true));
  recorder.forget('c1');
  assert.deepEqual(recorder.list('c1'), []);
  done();
});

test('deletes what is too old, then the oldest that does not fit', () => {
  const segment = (start: number, bytes: number) => ({ cameraId: 'c1', start, end: start + 10, bytes });
  const all = [segment(300, 5), segment(100, 5), segment(200, 5)];
  assert.deepEqual(expired(all, 400, 1000, 10).map(s => s.start), [100]);
  assert.deepEqual(expired(all, 400, 150, 100).map(s => s.start), [100, 200]);
  assert.deepEqual(expired(all, 400, 1000, 100), []);
});

test('a clip keeps the timing of the camera clock, across a wrap and a new session', () => {
  const clock = clipClock();
  const start = 0xffffffff - 90 * 100; // the RTP clock wraps 100 ms in
  // pictures stored before the motion arrive together, but keep their spacing
  assert.deepEqual([0, 83, 167].map(ms => clock((start + ms * 90) >>> 0)), [0, 83, 167]);
  // a new session starts its clock anywhere: carry on, never jump back
  assert.equal(clock(0x40000000), 167);
  assert.equal(clock(0x40000000 + 83 * 90), 250);
});