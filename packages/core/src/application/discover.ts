// Finds what may be a camera: every address that answers RTSP.
import { DISCOVERY_PARALLEL, RTSP_PORT } from '../constants.ts';
import { probeRtsp } from '../protocols/rtsp.ts';
import type { Platform } from './ports.ts';

export type Found = { host: string; server: string };

export type DiscoverOptions = {
  /** Addresses to try, usually `neighbours()` of this machine's own. */
  hosts: string[];
  port?: number;
  onFound?: (found: Found) => void;
  onProgress?: (done: number, total: number) => void;
  /** Set `cancelled` to give up; addresses already being tried finish. */
  signal?: { cancelled: boolean };
};

const numeric = (host: string) => host.split('.').reduce((n, part) => n * 256 + Number(part), 0);

export async function discoverCameras(platform: Platform, options: DiscoverOptions): Promise<Found[]> {
  const { hosts, port = RTSP_PORT, signal } = options;
  const found: Found[] = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < hosts.length && !signal?.cancelled) {
      const host = hosts[next++];
      const answer = await probeRtsp(platform, host, port);
      if (signal?.cancelled) return;
      if (answer) {
        const camera = { host, server: answer.server };
        found.push(camera);
        options.onFound?.(camera);
      }
      options.onProgress?.(++done, hosts.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(DISCOVERY_PARALLEL, hosts.length) }, worker));
  return found.sort((a, b) => numeric(a.host) - numeric(b.host));
}
