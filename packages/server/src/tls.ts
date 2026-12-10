// A self-signed certificate: browsers need https for video decoding and the microphone.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export function certificate(directory: string, host: string) {
  const key = path.join(directory, `key-${host}.pem`);
  const cert = path.join(directory, `cert-${host}.pem`);
  if (!existsSync(cert)) {
    execFileSync(
      'openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '397', '-subj', '/CN=camapp', '-addext', `subjectAltName=IP:${host}`, '-keyout', key, '-out', cert],
      { stdio: 'ignore' },
    );
  }
  return { key: readFileSync(key), cert: readFileSync(cert) };
}
