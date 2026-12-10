import { createHash } from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';

import type { Platform, TcpConnection, UdpPair } from '../application/ports.ts';

function connect(host: string, port: number, timeoutMs: number): Promise<TcpConnection> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    socket.setNoDelay(true);
    let failure: Error | undefined;
    const timer = setTimeout(() => socket.destroy(new Error('connection timed out')), timeoutMs);
    socket.once('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    socket.on('error', error => (failure = error));
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve({
        write: data => void socket.write(data),
        onData: handler => void socket.on('data', handler),
        onClose: handler => void socket.on('close', () => handler(failure)),
        close: () => void socket.destroy(),
      });
    });
  });
}

async function openUdpPair(): Promise<UdpPair> {
  const bind = (socket: dgram.Socket, port: number) =>
    new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(port, () => resolve());
    });
  for (let attempt = 0; attempt < 20; attempt++) {
    const port = 50000 + 2 * Math.floor(Math.random() * 5000);
    const rtp = dgram.createSocket('udp4');
    const rtcp = dgram.createSocket('udp4');
    try {
      await bind(rtp, port);
      await bind(rtcp, port + 1);
    } catch {
      rtp.close();
      rtcp.close();
      continue;
    }
    rtp.setRecvBufferSize(4 * 1024 * 1024);
    return {
      port,
      onRtp: handler => void rtp.on('message', (data, from) => handler(data, from.address)),
      send: (data, to, host) => rtp.send(data, to, host),
      close: () => {
        rtp.close();
        rtcp.close();
      },
    };
  }
  throw new Error('no free UDP port pair');
}

export const nodePlatform: Platform = {
  connect,
  openUdpPair,
  md5: text => createHash('md5').update(text).digest('hex'),
};
