// Checks what a camera on your own network offers. The report carries no password,
// address or media, so it can be shared to grow the compatibility list.
import { AUDIO_STREAM, MAIN_STREAM, ONVIF_PORTS, RTSP_PORT, SUB_STREAM, TELNET_PORT } from '../constants.ts';
import type { Check } from '../domain/capabilities.ts';
import { openIntercom } from '../protocols/intercom.ts';
import { onvifMove, profiles } from '../protocols/onvif.ts';
import { RtspError, RtspSession } from '../protocols/rtsp.ts';
import { sleep, type Platform } from './ports.ts';

export type DiagnoseOptions = {
  host: string;
  password: string;
  user?: string;
  rtspPort?: number;
  onvifPorts?: number[];
  /** Seconds of video to measure per stream. */
  seconds?: number;
  /** Moves the lens one step right and back. Off unless the owner asks. */
  move?: boolean;
  onCheck?: (check: Check) => void;
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function isOpen(platform: Platform, host: string, port: number): Promise<boolean> {
  try {
    (await platform.connect(host, port, 4000)).close();
    return true;
  } catch {
    return false;
  }
}

export async function diagnose(platform: Platform, options: DiagnoseOptions): Promise<Check[]> {
  const { host, password, user, rtspPort = RTSP_PORT, onvifPorts = ONVIF_PORTS, seconds = 10 } = options;
  const checks: Check[] = [];
  const add = (id: string, title: string, result: Check['result'], detail: string, data?: Check['data']) => {
    const check: Check = data ? { id, title, result, detail, data } : { id, title, result, detail };
    checks.push(check);
    options.onCheck?.(check);
  };

  if (!(await isOpen(platform, host, rtspPort))) {
    add('rtsp-port', 'RTSP port', 'fail', `port ${rtspPort} does not answer; check the address and that the camera is on`);
    return checks;
  }
  add('rtsp-port', 'RTSP port', 'ok', `port ${rtspPort} open`);

  for (const [path, media] of [[MAIN_STREAM, 'video'], [SUB_STREAM, 'video'], [AUDIO_STREAM, 'audio']] as const) {
    const id = `${media}-${path.slice(1)}`;
    const title = media === 'video' ? `Video ${path}` : `Sound ${path}`;
    // Several cameras stall when a session is opened right after another closes.
    for (let attempt = 1; attempt <= 3; attempt++) {
      let frames = 0;
      let keyframes = 0;
      const session = new RtspSession(platform, {
        host,
        password,
        user,
        port: rtspPort,
        path,
        media,
        onVideo: frame => {
          frames++;
          if (frame.key && !frame.damaged) keyframes++;
        },
      });
      const started = Date.now();
      try {
        await session.start();
        const setup = Date.now() - started;
        await sleep(seconds * 1000);
        const codec = new RegExp(`m=${media}[\\s\\S]*?a=rtpmap:\\d+ (\\S+)`).exec(session.sdp)?.[1] ?? 'unknown codec';
        const flow = media === 'video' ? `${(frames / seconds).toFixed(1)} fps, ${keyframes} whole keyframes` : `${session.packets} packets`;
        const healthy = media === 'video' ? keyframes > 0 : session.packets > 0;
        const videoCodec = media === 'video' ? (codec.startsWith('H264') ? 'h264' : codec.startsWith('H265') ? 'h265' : 'unknown') : undefined;
        add(id, title, healthy ? 'ok' : 'warn', `${codec}, opened in ${setup} ms, ${flow}, ${session.lost} packets lost`, videoCodec ? { codec: videoCodec } : undefined);
        await session.stop();
        await sleep(3000);
        break;
      } catch (error) {
        await session.stop();
        if (error instanceof RtspError && error.status === 401) {
          add(id, title, 'fail', 'wrong user or camera password');
          return checks;
        }
        if (attempt === 3) add(id, title, 'fail', `${message(error)} (3 attempts)`);
        await sleep(6000);
      }
    }
  }

  let onvifPort: number | undefined;
  let profile: string | undefined;
  for (const port of onvifPorts) {
    if (!(await isOpen(platform, host, port))) continue;
    try {
      profile = (await profiles(platform, { host, port }))[0];
      if (profile) {
        onvifPort = port;
        break;
      }
    } catch {
      // something else listens here
    }
  }
  if (!profile || !onvifPort) {
    add('onvif', 'ONVIF', 'fail', `no ONVIF media service on ports ${onvifPorts.join(', ')}; PTZ is not available`);
  } else {
    add('onvif', 'ONVIF', 'ok', `port ${onvifPort}, profile ${profile}`, { port: onvifPort, profile });
    if (!options.move) add('ptz', 'PTZ movement', 'skipped', 'not tried; run again allowing movement');
    else {
      try {
        const move = onvifMove(platform, { host, port: onvifPort }, profile);
        await move([1, 0]);
        await sleep(1200);
        await move([-1, 0]);
        add('ptz', 'PTZ movement', 'warn', 'camera accepted one step right and one left; confirm you saw it move');
        add('ptz-auth', 'PTZ without password', 'warn', 'moves were sent without any password: anyone on this network can move the camera');
      } catch (error) {
        add('ptz', 'PTZ movement', 'fail', message(error));
      }
    }
  }

  try {
    const channel = await openIntercom(platform, host, rtspPort, 8000);
    await channel.close();
    if (channel.status.includes(' 200')) {
      add('talk', 'Talk channel', 'warn', 'opens without a password; that the speaker plays sound still needs to be heard');
    } else add('talk', 'Talk channel', 'fail', channel.status);
  } catch (error) {
    add('talk', 'Talk channel', 'fail', message(error));
  }

  if (await isOpen(platform, host, TELNET_PORT)) {
    add('telnet', 'Telnet', 'warn', 'port 23 is open: keep this camera on an isolated network with no access from the internet');
  } else add('telnet', 'Telnet', 'ok', 'port 23 closed');

  return checks;
}
