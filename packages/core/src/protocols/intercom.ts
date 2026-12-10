// Talk-back through a vendor RTSP extension seen on Yoosee-family cameras (no
// session, no password). Wire format as described by
// github.com/realldz/yoosee-intercom (MIT). A camera accepting it does not prove
// its speaker plays it.
import { ascii, concat, latin1 } from '../domain/bytes.ts';
import { INTERCOM_TIMEOUT_MS, RTSP_PORT } from '../constants.ts';
import { sleep, type Platform, type TcpConnection } from '../application/ports.ts';

export { INTERCOM_FRAME } from '../constants.ts';

const command = (host: string, action: 'OPEN' | 'CLOSE', cseq: number) =>
  ascii(
    `USER_CMD_SET rtsp://${host}/onvif1 RTSP/1.0\r\nCSeq: ${cseq}\r\nContent-length: strlen(Content-type)\r\nContent-type: AudioCtlCmd:${action}\r\n\r\n`,
  );

export function framePacket(pcm: Uint8Array): Uint8Array {
  const length = 12 + pcm.length;
  const head = new Uint8Array(16); // "$", channel 2, little-endian length, 12 zero bytes
  head.set([0x24, 0x02, length & 0xff, length >> 8]);
  return concat([head, pcm]);
}

/** Opens the channel and resolves with the camera's status line. */
export async function openIntercom(
  platform: Platform,
  host: string,
  port = RTSP_PORT,
  timeoutMs = INTERCOM_TIMEOUT_MS,
): Promise<{ status: string; send(pcm: Uint8Array): void; close(): Promise<void> }> {
  const connection: TcpConnection = await platform.connect(host, port, timeoutMs);
  const status = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('intercom: no reply')), timeoutMs);
    connection.onData(data => {
      clearTimeout(timer);
      resolve(latin1(data).split('\r\n')[0]);
    });
    connection.onClose(() => {
      clearTimeout(timer);
      reject(new Error('intercom: camera closed the connection'));
    });
    connection.write(command(host, 'OPEN', 8));
  }).catch(error => {
    connection.close();
    throw error;
  });
  return {
    status,
    send: pcm => connection.write(framePacket(pcm)),
    async close() {
      connection.write(command(host, 'CLOSE', 10));
      await sleep(100);
      connection.close();
    },
  };
}
