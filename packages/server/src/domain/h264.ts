// Cuts an Annex B H.264 byte stream into pictures. The encoder is asked to put an
// access unit delimiter (NAL type 9) before each one, so a picture ends where the
// next delimiter begins.
export type Picture = { data: Uint8Array; key: boolean };

type Nal = { at: number; type: number };

function nals(bytes: Uint8Array): Nal[] {
  const found: Nal[] = [];
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] || bytes[i + 1] || bytes[i + 2] !== 1) continue;
    found.push({ at: i && !bytes[i - 1] ? i - 1 : i, type: bytes[i + 3] & 0x1f });
    i += 2;
  }
  return found;
}

/** Whole pictures found, and the bytes still waiting for their end. `last` takes them too. */
export function splitPictures(bytes: Uint8Array, last = false): { pictures: Picture[]; rest: Uint8Array } {
  const all = nals(bytes);
  const starts = all.filter(nal => nal.type === 9).map(nal => nal.at);
  const ends = last && starts.length ? [...starts, bytes.length] : starts;
  const pictures: Picture[] = [];
  for (let i = 0; i + 1 < ends.length; i++) {
    const [from, to] = [ends[i], ends[i + 1]];
    pictures.push({ data: bytes.subarray(from, to), key: all.some(nal => nal.type === 5 && nal.at >= from && nal.at < to) });
  }
  return { pictures, rest: last ? new Uint8Array(0) : bytes.subarray(ends.at(-1) ?? 0) };
}
