// H.265 to H.264 through ffmpeg, pipe in and pipe out, tuned for little delay.
import { spawn } from 'node:child_process';

import type { Transcoder } from '../application/ports.ts';
import { CONVERSION_BACKLOG, FFMPEG } from '../constants.ts';
import { splitPictures } from '../domain/h264.ts';

const ARGUMENTS = [
  '-hide_banner', '-loglevel', 'error',
  // one decoding thread: frame threading would hold pictures back
  // not `-fflags nobuffer`: it drops what was read while probing, and nothing comes out
  '-flags', 'low_delay', '-threads', '1', '-probesize', '32', '-analyzeduration', '0', '-f', 'hevc', '-i', 'pipe:0',
  '-an', '-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency',
  '-profile:v', 'baseline', '-pix_fmt', 'yuv420p', '-g', '30', '-x264-params', 'aud=1:repeat-headers=1',
  '-f', 'h264', '-flush_packets', '1', 'pipe:1',
];

export const ffmpegTranscoder = (log: (line: string) => void = console.log, command = FFMPEG): Transcoder => ({
  start(onPicture) {
    const child = spawn(command, ARGUMENTS, { stdio: ['pipe', 'pipe', 'pipe'] });
    let waiting: Uint8Array = new Uint8Array(0);
    const emit = (last: boolean) => {
      const { pictures, rest } = splitPictures(waiting, last);
      waiting = rest;
      pictures.forEach(onPicture);
    };
    child.stdout.on('data', (chunk: Buffer) => {
      waiting = Buffer.concat([waiting, chunk]);
      emit(false);
    });
    child.stderr.on('data', (chunk: Buffer) => log(`ffmpeg: ${chunk.toString().trim().slice(0, 300)}`));
    // A converter that died takes no more input; writing to it must not crash us.
    child.stdin.on('error', () => undefined);
    const done = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', () => {
        emit(true);
        resolve();
      });
    });
    return {
      done,
      push(data) {
        if (!child.stdin.writableEnded) child.stdin.write(data);
      },
      behind: () => child.stdin.writableLength > CONVERSION_BACKLOG,
      end: () => void child.stdin.end(),
      stop: () => void child.kill('SIGKILL'),
    };
  },
});
