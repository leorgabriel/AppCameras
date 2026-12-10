import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createPreviews } from '../../src/application/previews.ts';
import { PREVIEW_FRESH_MS } from '../../src/constants.ts';
import type { Camera } from '../../src/domain/camera.ts';

const camera = (id: string) => ({ id }) as Camera;

function setup() {
  const world = { time: 1000, online: true, captures: 0, running: 0, overlapped: false };
  const previews = createPreviews(
    {
      reachable: async () => world.online,
      async keyframe() {
        if (world.running++) world.overlapped = true;
        await new Promise(resolve => setTimeout(resolve, 5));
        world.running--;
        return Uint8Array.of(++world.captures);
      },
    },
    () => world.time,
  );
  return { world, previews };
}

test('reuses a recent picture and takes another when old or asked', async () => {
  const { world, previews } = setup();
  assert.deepEqual([...(await previews.state(camera('a'))).preview!.data], [1]);
  await previews.state(camera('a'));
  assert.equal(world.captures, 1);
  await previews.state(camera('a'), true);
  assert.equal(world.captures, 2);
  world.time += PREVIEW_FRESH_MS;
  assert.equal((await previews.state(camera('a'))).preview!.takenAt, world.time);
  assert.equal(world.captures, 3);
});

test('keeps the last picture of a camera that stopped answering', async () => {
  const { world, previews } = setup();
  await previews.state(camera('a'));
  world.online = false;
  world.time += PREVIEW_FRESH_MS;
  const state = await previews.state(camera('a'));
  assert.equal(state.online, false);
  assert.equal(state.preview!.takenAt, 1000);
  previews.forget('a');
  assert.equal((await previews.state(camera('a'))).preview, null);
});

test('looks once for simultaneous requests and never captures two at a time', async () => {
  const { world, previews } = setup();
  await Promise.all([previews.state(camera('a')), previews.state(camera('a')), previews.state(camera('b'))]);
  assert.equal(world.captures, 2);
  assert.equal(world.overlapped, false);
});
