// One RTSP session carrying one track over RTP/UDP.
import { ascii, concat, latin1 } from '../domain/bytes.ts';
import { H264Depacketizer, HevcDepacketizer, Reorder, payloadOf, rtpTime, type VideoFrame } from '../domain/rtp.ts';
import { AUDIO_REORDER_MS, DEFAULT_USER, DISCOVERY_CONNECT_MS, DISCOVERY_REPLY_MS, RTSP_KEEPALIVE_MS, RTSP_PORT, RTSP_TIMEOUT_MS, TEARDOWN_WAIT_MS, VIDEO_REORDER_MS } from '../constants.ts';
import { sleep, type Platform, type TcpConnection, type UdpPair } from '../application/ports.ts';

export type Reply = { status: number; headers: Record<string, string>; body: string };

export type RtspOptions = {
  host: string;
  port?: number;
  user?: string;
  password: string;
  path: string;
  media?: 'video' | 'audio';
  /** With video: also the audio track, in the same session, when it is G.711 A-law. */
  withAudio?: boolean;
  reorderMs?: number;
  timeoutMs?: number;
  log?: (line: string) => void;
  onVideo?: (frame: VideoFrame) => void;
  /** A-law samples, with the packet's RTP timestamp (clock: `audioRate`). */
  onAudio?: (payload: Uint8Array, time: number) => void;
};

/** Samples per second of a G.711 A-law track (`a=rtpmap:8 PCMA/8000`), 0 if it is something else. */
export const pcmaRate = (section: string): number => Number(/a=rtpmap:\d+\s+PCMA\/(\d+)/i.exec(section)?.[1] ?? 0);

export class RtspError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/**
 * Whether something speaks RTSP there. One OPTIONS, no password: it opens no
 * stream. Resolves with the `Server` header (may be empty), or null.
 */
export async function probeRtsp(
  platform: Platform,
  host: string,
  port = RTSP_PORT,
  connectMs = DISCOVERY_CONNECT_MS,
  replyMs = DISCOVERY_REPLY_MS,
): Promise<{ server: string } | null> {
  let connection: TcpConnection;
  try {
    connection = await platform.connect(host, port, connectMs);
  } catch {
    return null;
  }
  return new Promise(resolve => {
    let reply = '';
    const finish = () => {
      clearTimeout(timer);
      connection.close();
      resolve(reply.startsWith('RTSP/') ? { server: /\r\nServer:[ \t]*([^\r\n]*)/i.exec(reply)?.[1] ?? '' } : null);
    };
    const timer = setTimeout(finish, replyMs);
    connection.onData(data => {
      reply += latin1(data);
      if (reply.includes('\r\n\r\n')) finish();
    });
    connection.onClose(finish);
    connection.write(ascii(`OPTIONS rtsp://${host}:${port} RTSP/1.0\r\nCSeq: 1\r\n\r\n`));
  });
}

export class RtspSession {
  packets = 0;
  /** Filled by start(): the SDP the camera described. */
  sdp = '';
  /** Filled by start(): the video codec the camera streams. */
  videoCodec: 'h264' | 'h265' = 'h265';
  /** Filled by start(): samples per second of the A-law audio, 0 without audio. */
  audioRate = 0;
  private audioUdp: UdpPair | null = null;
  private audioReorder: Reorder;
  private video: { push(p: Uint8Array): void; gap(): void } | null = null;
  private platform: Platform;
  private options: RtspOptions;
  private tcp: TcpConnection | null = null;
  private udp: UdpPair | null = null;
  private rx: Uint8Array = new Uint8Array(0);
  private cseq = 0;
  private session = '';
  private auth: { realm: string; nonce: string } | null = null;
  private waiting: { cseq: number; done: (reply: Reply) => void; fail: (error: Error) => void } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private keepalive: ReturnType<typeof setInterval> | null = null;
  private reorder: Reorder;
  private url: string;
  private closed = false;

  constructor(platform: Platform, options: RtspOptions) {
    this.platform = platform;
    this.options = options;
    this.url = `rtsp://${options.host}:${options.port ?? RTSP_PORT}${options.path}`;
    this.reorder = new Reorder(
      options.reorderMs ?? VIDEO_REORDER_MS,
      packet => {
        if ((options.media ?? 'video') === 'video') this.video?.push(packet);
        else this.sound(packet);
      },
      () => this.video?.gap(),
    );
    this.audioReorder = new Reorder(AUDIO_REORDER_MS, packet => this.sound(packet), () => undefined);
  }

  private sound(packet: Uint8Array): void {
    const { start, end } = payloadOf(packet);
    this.options.onAudio?.(packet.slice(start, end), rtpTime(packet));
  }

  get lost(): number {
    return this.reorder.lost;
  }

  async start(): Promise<void> {
    const media = this.options.media ?? 'video';
    const timeoutMs = this.options.timeoutMs ?? RTSP_TIMEOUT_MS;
    this.udp = await this.platform.openUdpPair();
    this.udp.onRtp((data, from) => {
      if (from !== this.options.host) return;
      this.packets++;
      this.reorder.push(data);
    });
    this.tcp = await this.platform.connect(this.options.host, this.options.port ?? RTSP_PORT, timeoutMs);
    this.tcp.onData(data => this.receive(data));
    this.tcp.onClose(error => this.waiting?.fail(error ?? new Error('camera closed the connection')));

    await this.request('OPTIONS', this.url);
    const describe = await this.request('DESCRIBE', this.url, { Accept: 'application/sdp' });
    this.sdp = describe.body;
    const section = describe.body.split(/^m=/m).find(s => s.startsWith(media));
    if (!section) throw new Error(`camera offers no ${media} track`);
    if (media === 'video') {
      const codec = /a=rtpmap:\d+\s+(H26[45])/i.exec(section)?.[1]?.toUpperCase();
      this.videoCodec = codec === 'H264' ? 'h264' : 'h265';
      this.video =
        this.videoCodec === 'h264'
          ? new H264Depacketizer(frame => this.options.onVideo?.(frame))
          : new HevcDepacketizer(frame => this.options.onVideo?.(frame));
    }
    const control = /a=control:(\S+)/.exec(section)?.[1] ?? '';
    const track = control.startsWith('rtsp://') ? control : `${this.url}/${control}`;
    const setup = await this.request('SETUP', track, {
      Transport: `RTP/AVP;unicast;client_port=${this.udp.port}-${this.udp.port + 1}`,
    });
    this.session = (setup.headers.session ?? '').split(';')[0].trim();
    const server = /server_port=(\d+)/.exec(setup.headers.transport ?? '');
    if (server) this.udp.send(new Uint8Array(4), Number(server[1]), this.options.host);
    if (media === 'video' && this.options.withAudio) await this.setupAudio(describe.body);
    else if (media === 'audio') this.audioRate = pcmaRate(section);
    // Some cameras refuse PLAY on a URL with a trailing slash.
    await this.request('PLAY', this.url, { Range: 'npt=0.000-' });
    this.options.log?.(`${media}: playing ${this.options.path}`);
    this.keepalive = setInterval(() => this.request('OPTIONS', this.url).catch(() => undefined), RTSP_KEEPALIVE_MS);
  }

  /** Always TEARDOWN, so the camera stops sending. Safe to call twice. */
  async stop(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.keepalive) clearInterval(this.keepalive);
    if (this.session && this.tcp) {
      // Some cameras close the connection instead of answering; do not wait long.
      await Promise.race([this.request('TEARDOWN', this.url).catch(() => undefined), sleep(TEARDOWN_WAIT_MS)]);
    }
    this.reorder.close();
    this.audioReorder.close();
    this.tcp?.close();
    this.udp?.close();
    this.audioUdp?.close();
  }

  /**
   * Sound in the video's session: cheap cameras refuse a third session (seen
   * answering PLAY with 250), so a separate one for sound is best avoided.
   */
  private async setupAudio(sdp: string): Promise<void> {
    const section = sdp.split(/^m=/m).find(s => s.startsWith('audio'));
    const rate = section ? pcmaRate(section) : 0;
    if (!section || !rate) return;
    const udp = (this.audioUdp = await this.platform.openUdpPair());
    udp.onRtp((data, from) => {
      if (from === this.options.host) this.audioReorder.push(data);
    });
    const control = /a=control:(\S+)/.exec(section)?.[1] ?? '';
    try {
      const setup = await this.request('SETUP', control.startsWith('rtsp://') ? control : `${this.url}/${control}`, {
        Transport: `RTP/AVP;unicast;client_port=${udp.port}-${udp.port + 1}`,
      });
      const server = /server_port=(\d+)/.exec(setup.headers.transport ?? '');
      if (server) udp.send(new Uint8Array(4), Number(server[1]), this.options.host);
      this.audioRate = rate;
    } catch (error) {
      // The picture matters more: carry on without sound.
      this.options.log?.(`audio: ${(error as Error).message}`);
      udp.close();
      this.audioUdp = null;
    }
  }

  private receive(data: Uint8Array): void {
    this.rx = concat([this.rx, data]);
    const text = latin1(this.rx);
    const end = text.indexOf('\r\n\r\n');
    if (end < 0) return;
    const [statusLine, ...lines] = text.slice(0, end).split('\r\n');
    const headers: Record<string, string> = {};
    for (const line of lines) {
      const colon = line.indexOf(':');
      const key = line.slice(0, colon).toLowerCase();
      // Keep the Digest challenge if several are offered.
      if (key !== 'www-authenticate' || !headers[key]?.startsWith('Digest')) headers[key] = line.slice(colon + 1).trim();
    }
    const length = Number(headers['content-length'] ?? 0);
    if (this.rx.length < end + 4 + length) return;
    const body = text.slice(end + 4, end + 4 + length);
    this.rx = this.rx.slice(end + 4 + length);
    // A late answer to an abandoned request must not satisfy the current one.
    if (headers.cseq && Number(headers.cseq) !== this.waiting?.cseq) return;
    this.waiting?.done({ status: Number(statusLine.split(' ')[1]), headers, body });
  }

  private send(method: string, uri: string, extra: Record<string, string>): Promise<Reply> {
    const cseq = ++this.cseq;
    const headers: Record<string, string | number> = { CSeq: cseq, ...extra };
    if (this.session) headers.Session = this.session;
    if (this.auth) {
      const { realm, nonce } = this.auth;
      const user = this.options.user ?? DEFAULT_USER;
      const md5 = this.platform.md5;
      const response = md5(`${md5(`${user}:${realm}:${this.options.password}`)}:${nonce}:${md5(`${method}:${uri}`)}`);
      headers.Authorization = `Digest username="${user}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}"`;
    }
    return new Promise((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer);
        this.waiting = null;
      };
      const timer = setTimeout(() => {
        finish();
        reject(new Error(`${method}: no answer`));
      }, this.options.timeoutMs ?? RTSP_TIMEOUT_MS);
      this.waiting = {
        cseq,
        done: reply => {
          finish();
          resolve(reply);
        },
        fail: error => {
          finish();
          reject(error);
        },
      };
      const lines = Object.entries(headers).map(([key, value]) => `${key}: ${value}\r\n`);
      this.tcp!.write(ascii(`${method} ${uri} RTSP/1.0\r\n${lines.join('')}\r\n`));
    });
  }

  /** One request at a time; a keepalive must not collide with TEARDOWN. */
  private request(method: string, uri: string, extra: Record<string, string> = {}): Promise<Reply> {
    const run = async () => {
      let reply = await this.send(method, uri, extra);
      if (reply.status === 401) {
        const challenge = reply.headers['www-authenticate'] ?? '';
        this.auth = {
          realm: /realm="([^"]*)"/.exec(challenge)?.[1] ?? '',
          nonce: /nonce="([^"]*)"/.exec(challenge)?.[1] ?? '',
        };
        reply = await this.send(method, uri, extra);
        // Seen on a real camera: wrong credentials get 400, not 401.
        if (reply.status === 400 || reply.status === 401 || reply.status === 403) {
          throw new RtspError('wrong user or camera password', 401);
        }
      }
      if (reply.status !== 200) throw new RtspError(`${method}: camera answered ${reply.status}`, reply.status);
      return reply;
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }
}
