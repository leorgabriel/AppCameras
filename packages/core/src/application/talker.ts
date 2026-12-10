// Paces microphone audio into the intercom channel.
import { INTERCOM_FRAME, INTERCOM_IDLE_MS, TALK_BUFFER_SECONDS } from '../constants.ts';
import { concat } from '../domain/bytes.ts';
import { openIntercom } from '../protocols/intercom.ts';
import { sleep, type Platform } from './ports.ts';

/**
 * Queues microphone audio and paces it into the intercom channel, which is opened
 * on demand and closed after a short silence.
 */
export class Talker {
  private platform: Platform;
  private host: string;
  private log: (line: string) => void;
  private pending: Uint8Array = new Uint8Array(0);
  private running = false;

  constructor(platform: Platform, host: string, log: (line: string) => void = () => {}) {
    this.platform = platform;
    this.host = host;
    this.log = log;
  }

  /** `pcm`: signed 16-bit mono at `rate`. */
  speak(pcm: Uint8Array, rate: number): void {
    if (this.pending.length < rate * 2 * TALK_BUFFER_SECONDS) this.pending = concat([this.pending, pcm]);
    if (!this.running) void this.run(rate);
  }

  private async run(rate: number): Promise<void> {
    this.running = true;
    let channel: Awaited<ReturnType<typeof openIntercom>> | null = null;
    try {
      channel = await openIntercom(this.platform, this.host);
      const frameMs = (INTERCOM_FRAME / 2 / rate) * 1000;
      let due = Date.now();
      let idle = 0;
      let sent = 0;
      while (idle < INTERCOM_IDLE_MS) {
        if (this.pending.length >= INTERCOM_FRAME) {
          channel.send(this.pending.slice(0, INTERCOM_FRAME));
          this.pending = this.pending.slice(INTERCOM_FRAME);
          sent++;
          idle = 0;
          due = Math.max(due + frameMs, Date.now() - 200);
          if (due > Date.now()) await sleep(due - Date.now());
        } else {
          await sleep(20);
          idle += 20;
          due = Date.now();
        }
      }
      this.log(`talk: ${((sent * frameMs) / 1000).toFixed(1)} s sent`);
    } catch (error) {
      this.log(`talk failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await channel?.close();
      this.pending = new Uint8Array(0);
      this.running = false;
    }
  }
}
