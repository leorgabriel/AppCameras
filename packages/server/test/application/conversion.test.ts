import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { createConversion } from '../../src/application/conversion.ts';
import { MAX_CONVERSIONS } from '../../src/constants.ts';
import { splitPictures } from '../../src/domain/h264.ts';
import { frameRecord, SOUND_RECORD, soundRecord } from '../../src/domain/recording.ts';
import { ffmpegTranscoder } from '../../src/infrastructure/ffmpeg.ts';

const nal = (type: number, ...body: number[]) => [0, 0, 0, 1, type, ...body];

test('splits at the delimiters and marks keyframes', () => {
  const first = [...nal(9, 0x10), ...nal(7, 1), ...nal(5, 2)];
  const second = [...nal(9, 0x30), ...nal(1, 3)];
  const open = splitPictures(Uint8Array.from([...first, ...second]));
  assert.deepEqual(open.pictures.map(p => [[...p.data], p.key]), [[first, true]]);
  assert.deepEqual([...open.rest], second);
  const closed = splitPictures(open.rest, true);
  assert.deepEqual(closed.pictures.map(p => p.key), [false]);
  assert.equal(closed.rest.length, 0);
});

test('runs only a few converters at once, and frees them', async () => {
  const finish: (() => void)[] = [];
  const conversion = createConversion({
    start: () => ({ done: new Promise<void>(resolve => finish.push(resolve)), push() {}, behind: () => false, end() {}, stop() {} }),
  });
  for (let i = 0; i < MAX_CONVERSIONS; i++) conversion.open(() => {});
  assert.throws(() => conversion.open(() => {}), /muitas conversões/);
  finish[0]();
  await new Promise(resolve => setImmediate(resolve));
  conversion.open(() => {});
});

test('a clip keeps its sound: only the pictures go through the converter', async () => {
  const pushed: number[] = [];
  const conversion = createConversion({
    start(onPicture) {
      let finish = () => {};
      const done = new Promise<void>(resolve => (finish = resolve));
      return {
        done,
        push: data => (pushed.push(data[0]), onPicture({ data: Uint8Array.of(data[0] + 100), key: data[0] === 1 })),
        behind: () => false,
        end: () => finish(),
        stop() {},
      };
    },
  });
  const sound = soundRecord(Uint8Array.of(0xd5, 0x55), 8000, 40);
  const converted = await conversion.segment(Buffer.concat([frameRecord(Uint8Array.of(1), true, 0), sound, frameRecord(Uint8Array.of(2), false, 83)]));
  assert.deepEqual(pushed, [1, 2], 'no sound reaches the converter');
  assert.deepEqual(converted.map(r => [r[4], r[9]]), [[1, 101], [0, 102], [SOUND_RECORD, 8000 >> 8]]);
  assert.deepEqual([...converted[2]], [...sound]);
});

const has = (...needed: string[]) => {
  const listed = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' });
  return !listed.error && needed.every(name => listed.stdout.includes(name));
};

test('converts a real H.265 segment, one picture each, keeping the times', { skip: !has('libx264', 'libx265') && 'ffmpeg with x264 and x265 not installed' }, async () => {
  const hevc = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=192x108:rate=15', '-frames:v', '10', '-c:v', 'libx265', '-pix_fmt', 'yuv420p',
    '-x265-params', 'bframes=0:keyint=5:aud=1:repeat-headers=1:log-level=error', '-f', 'hevc', 'pipe:1']);
  // The camera side hands over one access unit at a time: cut at the HEVC delimiters (type 35).
  const starts: number[] = [];
  for (let i = 0; i + 3 < hevc.length; i++) if (!hevc[i] && !hevc[i + 1] && hevc[i + 2] === 1 && ((hevc[i + 3] >> 1) & 0x3f) === 35) starts.push(hevc[i - 1] === 0 && i ? i - 1 : i);
  const records = starts.map((at, i) => frameRecord(hevc.subarray(at, starts[i + 1] ?? hevc.length), i % 5 === 0, i * 66));
  const converted = await createConversion(ffmpegTranscoder(() => {})).segment(Buffer.concat(records));
  assert.equal(converted.length, 10);
  assert.equal(converted[0][4], 1, 'starts with a keyframe');
  assert.equal(new DataView(converted[9].buffer).getUint32(5), 9 * 66);
});
