// RTP reordering and HEVC/H.264 depacketizing.
import { concat } from './bytes.ts';

/** One picture. `time` is its RTP timestamp (90 kHz clock, wraps at 2^32). */
export type VideoFrame = { key: boolean; damaged: boolean; data: Uint8Array; time: number };

export const rtpTime = (packet: Uint8Array): number => ((packet[4] << 24) | (packet[5] << 16) | (packet[6] << 8) | packet[7]) >>> 0;

const START = Uint8Array.of(0, 0, 0, 1);

export function payloadOf(packet: Uint8Array): { start: number; end: number } {
  let start = 12 + 4 * (packet[0] & 0x0f);
  if (packet[0] & 0x10) start += 4 + 4 * ((packet[start + 2] << 8) | packet[start + 3]);
  const end = packet.length - (packet[0] & 0x20 ? packet[packet.length - 1] : 0);
  return { start, end };
}

/** The camera sends datagrams out of order: hold them until the gap fills. */
export class Reorder {
  lost = 0;
  private held = new Map<number, Uint8Array>();
  private next: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private waitingFor = -1;

  private waitMs: number;
  private deliver: (packet: Uint8Array) => void;
  private gap: () => void;

  constructor(waitMs: number, deliver: (packet: Uint8Array) => void, gap: () => void) {
    this.waitMs = waitMs;
    this.deliver = deliver;
    this.gap = gap;
  }

  push(packet: Uint8Array): void {
    if (packet.length < 14 || packet[0] >> 6 !== 2) return;
    const seq = (packet[2] << 8) | packet[3];
    this.next ??= seq;
    if (((seq - this.next) & 0xffff) >= 0x8000) return; // too late, or duplicate
    this.held.set(seq, packet);
    this.drain();
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.held.clear();
  }

  private drain(): void {
    let packet: Uint8Array | undefined;
    while ((packet = this.held.get(this.next!))) {
      this.held.delete(this.next!);
      this.next = (this.next! + 1) & 0xffff;
      this.deliver(packet);
    }
    if (!this.held.size) return this.close();
    if (this.timer && this.waitingFor === this.next) return;
    if (this.timer) clearTimeout(this.timer);
    this.waitingFor = this.next!;
    this.timer = setTimeout(() => {
      this.timer = null;
      const skip = Math.min(...[...this.held.keys()].map(k => (k - this.next!) & 0xffff));
      this.lost += skip;
      this.next = (this.next! + skip) & 0xffff;
      this.gap();
      this.drain();
    }, this.waitMs);
  }
}

export class HevcDepacketizer {
  private params = new Map<number, Uint8Array>();
  private unit: Uint8Array[] = [];
  private fragments: Uint8Array[] | null = null;
  private damaged = false;
  private time = 0;

  private emit: (frame: VideoFrame) => void;

  constructor(emit: (frame: VideoFrame) => void) {
    this.emit = emit;
  }

  gap(): void {
    this.damaged = true;
    this.fragments = null;
  }

  push(packet: Uint8Array): void {
    const { start, end } = payloadOf(packet);
    const p = packet.subarray(start, end);
    if (p.length < 3) return;
    this.time = rtpTime(packet);
    const type = (p[0] >> 1) & 0x3f;
    if (type === 48) {
      for (let i = 2; i + 2 <= p.length; ) {
        const size = (p[i] << 8) | p[i + 1];
        this.nal(p.subarray(i + 2, i + 2 + size));
        i += 2 + size;
      }
    } else if (type === 49) {
      const header = p[2];
      if (header & 0x80) this.fragments = [Uint8Array.of((p[0] & 0x81) | ((header & 0x3f) << 1), p[1])];
      if (!this.fragments) this.damaged = true;
      else {
        this.fragments.push(p.slice(3));
        if (header & 0x40) {
          this.nal(concat(this.fragments));
          this.fragments = null;
        }
      }
    } else this.nal(p);
    if (packet[1] & 0x80) this.flush();
  }

  private nal(data: Uint8Array): void {
    const type = (data[0] >> 1) & 0x3f;
    if (type >= 32 && type <= 34) this.params.set(type, data.slice());
    else this.unit.push(data.slice());
  }

  private flush(): void {
    const nals = this.unit;
    this.unit = [];
    if (!nals.length) return;
    const key = nals.some(n => {
      const type = (n[0] >> 1) & 0x3f;
      return type >= 16 && type <= 23;
    });
    const sets = key ? [32, 33, 34].map(t => this.params.get(t)).filter((n): n is Uint8Array => !!n) : [];
    this.emit({ key, damaged: this.damaged, data: concat([...sets, ...nals].flatMap(n => [START, n])), time: this.time });
    this.damaged = false;
  }
}


export class H264Depacketizer {
  private params = new Map<number, Uint8Array>();
  private unit: Uint8Array[] = [];
  private fragments: Uint8Array[] | null = null;
  private damaged = false;
  private time = 0;

  private emit: (frame: VideoFrame) => void;

  constructor(emit: (frame: VideoFrame) => void) {
    this.emit = emit;
  }

  gap(): void {
    this.damaged = true;
    this.fragments = null;
  }

  push(packet: Uint8Array): void {
    const { start, end } = payloadOf(packet);
    const p = packet.subarray(start, end);
    if (p.length < 1) return;
    this.time = rtpTime(packet);
    const type = p[0] & 0x1f;
    if (type === 24) {
      // STAP-A: one byte header, then [u16 size][NAL] repeated.
      for (let i = 1; i + 2 <= p.length; ) {
        const size = (p[i] << 8) | p[i + 1];
        this.nal(p.subarray(i + 2, i + 2 + size));
        i += 2 + size;
      }
    } else if (type === 28) {
      // FU-A fragmentation.
      if (p.length < 2) return;
      const fu = p[1];
      if (fu & 0x80) this.fragments = [Uint8Array.of((p[0] & 0xe0) | (fu & 0x1f))];
      if (!this.fragments) this.damaged = true;
      else {
        this.fragments.push(p.slice(2));
        if (fu & 0x40) {
          this.nal(concat(this.fragments));
          this.fragments = null;
        }
      }
    } else this.nal(p);
    if (packet[1] & 0x80) this.flush();
  }

  private nal(data: Uint8Array): void {
    if (!data.length) return;
    const type = data[0] & 0x1f;
    if (type === 7 || type === 8) this.params.set(type, data.slice());
    else this.unit.push(data.slice());
  }

  private flush(): void {
    const nals = this.unit;
    this.unit = [];
    if (!nals.length) return;
    const key = nals.some(n => (n[0] & 0x1f) === 5);
    const sets = key ? [7, 8].map(t => this.params.get(t)).filter((n): n is Uint8Array => !!n) : [];
    this.emit({ key, damaged: this.damaged, data: concat([...sets, ...nals].flatMap(n => [START, n])), time: this.time });
    this.damaged = false;
  }
}
