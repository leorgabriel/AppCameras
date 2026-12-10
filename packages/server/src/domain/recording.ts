// A recording is a series of short segments. A segment is a run of records:
// [u32 length][u8 flags][u32 milliseconds since the segment began][data].
// Flags 1: a keyframe. Data: Annex B, or with SOUND_RECORD, [u16 samples per second][G.711 A-law].
import { MOTION_CLOCK_JUMP_MS, MOTION_MAX_MS, RTP_MS } from '../constants.ts';

export type Segment = { cameraId: string; start: number; end: number; bytes: number };

/** Flag of a record that holds sound, not a picture. */
export const SOUND_RECORD = 8;

function record(flags: number, offsetMs: number, ...parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(9 + length);
  const head = new DataView(out.buffer);
  head.setUint32(0, length);
  head.setUint8(4, flags);
  head.setUint32(5, offsetMs);
  let at = 9;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function frameRecord(data: Uint8Array, key: boolean, offsetMs: number): Uint8Array {
  return record(key ? 1 : 0, offsetMs, data);
}

export function soundRecord(data: Uint8Array, rate: number, offsetMs: number): Uint8Array {
  const head = new Uint8Array(2);
  new DataView(head.buffer).setUint16(0, rate);
  return record(SOUND_RECORD, offsetMs, head, data);
}

/**
 * Puts a clip's sound on the timeline of its pictures. Each has its own clock
 * and both reach us late by a varying amount; the least delayed item of each
 * says how its clock lines up with ours. Returns null for sound from before
 * the first picture, or before any picture is known.
 */
export function soundSync() {
  let pictures = Infinity; // our time at picture offset 0
  let sound = Infinity; // our time at the first sound sample
  let first: number | null = null;
  return {
    picture(offsetMs: number, arrived: number): void {
      pictures = Math.min(pictures, arrived - offsetMs);
    },
    sound(time: number, rate: number, arrived: number): number | null {
      if (pictures === Infinity) return null;
      first ??= time;
      let ms = (((time - first) >>> 0) / rate) * 1000;
      // A new camera session starts its clock anywhere.
      if (ms > 2 * MOTION_MAX_MS) {
        first = time;
        sound = Infinity;
        ms = 0;
      }
      sound = Math.min(sound, arrived - ms);
      const offset = Math.round(ms + sound - pictures);
      return offset < 0 ? null : offset;
    },
  };
}

/**
 * Milliseconds into a clip, from the camera's RTP clock (90 kHz, wraps at 2^32).
 * A new camera session starts its clock anywhere: then it carries on from the last picture.
 */
export function clipClock(): (time: number) => number {
  let first: number | null = null;
  let last = 0;
  return time => {
    first ??= time;
    let offset = Math.round(((time - first) >>> 0) / RTP_MS);
    if (offset < last || offset > last + MOTION_CLOCK_JUMP_MS) {
      offset = last;
      first = (time - offset * RTP_MS) >>> 0;
    }
    return (last = offset);
  };
}

/** What to delete: segments too old, then the oldest until the rest fits. */
export function expired(segments: Segment[], now: number, maxAgeMs: number, maxBytes: number): Segment[] {
  const oldest = [...segments].sort((a, b) => a.start - b.start);
  let total = oldest.reduce((sum, segment) => sum + segment.bytes, 0);
  return oldest.filter(segment => {
    if (now - segment.end <= maxAgeMs && total <= maxBytes) return false;
    total -= segment.bytes;
    return true;
  });
}
