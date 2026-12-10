// Stands in for a camera on loopback: RTSP with Digest, RTP over UDP, and ONVIF.
import { createHash } from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';

const md5 = (text: string) => createHash('md5').update(text).digest('hex');

export async function fakeCamera(password = 'secret') {
  const seen: string[] = [];
  const server = net.createServer(socket => {
    let clientPort = 0;
    socket.on('error', () => {});
    socket.on('data', data => {
      const text = data.toString('latin1');
      seen.push(text);
      const [method, url] = text.split(' ');
      const cseq = /CSeq: (\d+)/.exec(text)?.[1];
      const reply = (status: string, headers = '', body = '') =>
        socket.write(`RTSP/1.0 ${status}\r\nCSeq: ${cseq}\r\n${headers}Content-Length: ${body.length}\r\n\r\n${body}`);
      if (text.startsWith('POST ')) {
        const xml = text.includes('GetProfiles') ? '<Envelope><Profiles token="P0"/></Envelope>' : '<Envelope>ok</Envelope>';
        return void socket.write(`HTTP/1.1 200 OK\r\nContent-Length: ${xml.length}\r\n\r\n${xml}`);
      }
      if (method === 'USER_CMD_SET') return void reply('200 OK');
      if (method === 'OPTIONS') return void reply('200 OK');
      const given = /response="([^"]*)"/.exec(text)?.[1];
      const expected = md5(`${md5(`admin:r:${password}`)}:n:${md5(`${method}:${url}`)}`);
      if (!given) return void reply('401 Unauthorized', 'WWW-Authenticate: Digest realm="r", nonce="n"\r\n');
      // like the real camera: wrong credentials get 400
      if (given !== expected) return void reply('400 Bad Request');
      if (method === 'DESCRIBE') return void reply('200 OK', '', 'm=video 0 RTP/AVP 96\r\na=rtpmap:96 H265/90000\r\na=control:track1\r\n');
      if (method === 'SETUP') {
        clientPort = Number(/client_port=(\d+)/.exec(text)![1]);
        return void reply('200 OK', 'Session: abc;timeout=60\r\nTransport: RTP/AVP;server_port=9-10\r\n');
      }
      if (method === 'PLAY') {
        reply('200 OK');
        const udp = dgram.createSocket('udp4');
        const packet = Buffer.from([0x80, 0xe0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 2, 19 << 1, 1, 42]);
        udp.send(packet, clientPort, '127.0.0.1', () => udp.close());
        return;
      }
      reply('200 OK');
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  return { port, seen, close: () => new Promise<void>(resolve => (server.close(), resolve())) };
}
