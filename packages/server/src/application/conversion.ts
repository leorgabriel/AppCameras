// For browsers that cannot decode H.265: the same pictures as H.264.
import { MAX_CONVERSIONS } from '../constants.ts';
import { DomainError } from '../domain/errors.ts';
import type { Picture } from '../domain/h264.ts';
import { frameRecord, SOUND_RECORD } from '../domain/recording.ts';
import type { Transcoder } from './ports.ts';

export function createConversion(transcoder: Transcoder) {
  let running = 0;

  /** A converter process is not free: only a few at once. */
  const open = (onPicture: (picture: Picture) => void) => {
    if (running >= MAX_CONVERSIONS) throw new DomainError('too-many', 'muitas conversões de vídeo ao mesmo tempo');
    running++;
    const converter = transcoder.start(onPicture);
    void converter.done.catch(() => undefined).finally(() => running--);
    return converter;
  };

  const all = async (inputs: Uint8Array[]): Promise<Picture[]> => {
    const pictures: Picture[] = [];
    const converter = open(picture => pictures.push(picture));
    for (const input of inputs) converter.push(input);
    converter.end();
    await converter.done;
    return pictures;
  };

  return {
    open,

    async keyframe(data: Uint8Array): Promise<Uint8Array | null> {
      return (await all([data]))[0]?.data ?? null;
    },

    /** A recorded segment converted, keeping the time of each picture. Sound passes as it is, after the pictures. */
    async segment(bytes: Uint8Array): Promise<Uint8Array[]> {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const inputs: Uint8Array[] = [];
      const offsets: number[] = [];
      const sounds: Uint8Array[] = [];
      for (let at = 0; at + 9 <= bytes.length; ) {
        const length = view.getUint32(at);
        if (at + 9 + length > bytes.length) break; // still being written
        if (bytes[at + 4] & SOUND_RECORD) sounds.push(bytes.subarray(at, at + 9 + length));
        else {
          offsets.push(view.getUint32(at + 5));
          inputs.push(bytes.subarray(at + 9, at + 9 + length));
        }
        at += 9 + length;
      }
      if (!inputs.length) return [];
      const pictures = await all(inputs);
      const converted = pictures.map((picture, i) => frameRecord(picture.data, picture.key, offsets[Math.min(i, offsets.length - 1)]));
      return [...converted, ...sounds];
    },
  };
}
export type Conversion = ReturnType<typeof createConversion>;
