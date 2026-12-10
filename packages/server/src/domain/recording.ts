// A recording is a series of short segments. A segment is a run of records:
// [u32 length][u8 flags: 1 key][u32 milliseconds since the segment began][Annex B].
import { MOTION_CLOCK_JUMP_MS, RTP_MS } from '../constants.ts';

export type Segment ={ cameraId: string; start: number; end: number; bytes: number };

export function frameRecord(data: Uint8Array, key: boolean, offsetMs: number): Uint8Array {
  const record = new Uint8Array(9 + data.length);
  const head = new DataView(record.buffer);
  head.setUint32(0, data.length);
  head.setUint8(4, key ? 1 : 0);
  head.setUint32(5, offsetMs);
  record.set(data, 9);
  return record;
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
