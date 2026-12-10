import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFeeds } from '../../src/application/feeds.ts';
import type { SourceFrame, SourceSound } from '../../src/application/ports.ts';
import { FEED_LINGER_MS, STALL_MS } from '../../src/constants.ts';
import type { Camera } from '../../src/domain/camera.ts';

const camera = (id = 'c1', password = 'x') => ({ id, host: '192.168.1.9', password, capabilities: { videoPath: '/onvif1' } }) as Camera;
const frame = (byte: number, key = false, damaged = false): SourceFrame => ({ data: Uint8Array.of(byte), key, damaged, time: byte * 7500 });

function setup(warm: Camera[] = []) {
  const world = { time: 0, opened: 0, stopped: 0, push: (_: SourceFrame) => {}, sound: (_: SourceSound) => {} };
  const feeds = createFeeds(
    {
      open(_camera, onFrame, onSound) {
        world.opened++;
        world.push = onFrame;
        world.sound = onSound ?? (() => {});
        return { stop: async () => void world.stopped++ };
      },
    },
    { now: () => world.time, warm: () => warm },
  );
  return { world, feeds };
}

const bytes = (frames: [SourceFrame, boolean][]) => frames.map(([f, replay]) => [f.data[0], replay]);

test('viewers share one session, and a newcomer starts from the last keyframe', () => {
  const { world, feeds } = setup();
  const first: [SourceFrame, boolean][] = [];
  feeds.watch(camera(), (f, replay) => first.push([f, replay]));
  [frame(1), frame(2, true), frame(3)].forEach(world.push);
  const second: [SourceFrame, boolean][] = [];
  feeds.watch(camera(), (f, replay) => second.push([f, replay]));
  world.push(frame(4));
  assert.equal(world.opened, 1);
  assert.deepEqual(bytes(first), [[1, false], [2, false], [3, false], [4, false]]);
  assert.deepEqual(bytes(second), [[2, true], [3, true], [4, false]]);
});

test('after a loss a newcomer waits for the next keyframe', () => {
  const { world, feeds } = setup();
  feeds.watch(camera(), () => {});
  [frame(1, true), frame(2, false, true)].forEach(world.push);
  const late: [SourceFrame, boolean][] = [];
  feeds.watch(camera(), (f, replay) => late.push([f, replay]));
  assert.deepEqual(late, []);
});

test('the session stays open a while after the last viewer, then closes', async () => {
  const { world, feeds } = setup();
  const viewer = feeds.watch(camera(), () => {});
  world.push(frame(1, true));
  await viewer.stop();
  world.time += FEED_LINGER_MS - 1;
  feeds.tick();
  assert.equal(world.stopped, 0);
  feeds.watch(camera(), () => {});
  assert.equal(world.opened, 1, 'coming back reuses the open session');
});

test('an idle feed closes after the linger time, unless the camera is kept warm', () => {
  const idle = setup();
  idle.feeds.watch(camera(), () => {}).stop();
  idle.world.time += FEED_LINGER_MS;
  idle.feeds.tick();
  assert.equal(idle.world.stopped, 1);

  const warm = setup([camera()]);
  warm.feeds.tick();
  assert.equal(warm.world.opened, 1, 'a warm camera opens with nobody watching');
  warm.world.time += FEED_LINGER_MS;
  warm.world.push(frame(1, true));
  warm.feeds.tick();
  assert.equal(warm.world.stopped, 0);
});

test('a silent session is opened again', () => {
  const { world, feeds } = setup();
  feeds.watch(camera(), () => {});
  world.time += STALL_MS;
  feeds.tick();
  assert.deepEqual([world.opened, world.stopped], [2, 1]);
});

test('a changed password opens a new session for the same viewers', () => {
  const { world, feeds } = setup();
  const seen: number[] = [];
  feeds.watch(camera(), f => seen.push(f.data[0]));
  feeds.watch(camera('c1', 'new'), () => {});
  world.push(frame(7, true));
  assert.deepEqual([world.opened, world.stopped, seen], [2, 1, [7]]);
});

test('a preview takes the stored keyframe, or waits for the next one', async () => {
  const { world, feeds } = setup();
  const waiting = feeds.keyframe(camera(), 1000);
  world.push(frame(1));
  world.push(frame(2, true));
  assert.deepEqual([...(await waiting)!], [2]);
  assert.deepEqual([...(await feeds.keyframe(camera()))!], [2]);
  assert.equal(world.opened, 1);
});

const sound = (byte: number): SourceSound => ({ data: Uint8Array.of(byte), time: byte * 320, rate: 8000 });

test('sound comes in the same session, and a newcomer may get the last seconds of it', () => {
  const { world, feeds } = setup();
  feeds.watch(camera(), () => {});
  const live: number[] = [];
  feeds.hear(camera(), s => live.push(s.data[0]));
  world.sound(sound(1));
  world.time += 7000; // older than what is kept
  world.sound(sound(2));
  world.sound(sound(3));
  const late: [number, boolean][] = [];
  feeds.hear(camera(), (s, replay) => late.push([s.data[0], replay]), true);
  world.sound(sound(4));
  assert.equal(world.opened, 1);
  assert.deepEqual(live, [1, 2, 3, 4]);
  assert.deepEqual(late, [[2, true], [3, true], [4, false]]);
  assert.equal(feeds.soundRate('c1'), 8000);
});

test('someone listening keeps the session open', async () => {
  const { world, feeds } = setup();
  const listener = feeds.hear(camera(), () => {});
  world.time += FEED_LINGER_MS;
  world.push(frame(1, true));
  feeds.tick();
  assert.equal(world.stopped, 0);
  await listener.stop();
  world.time += FEED_LINGER_MS;
  feeds.tick();
  assert.equal(world.stopped, 1);
});