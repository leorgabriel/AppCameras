import type { Capabilities } from '@camapp/core';

import { MAX_NAME_LENGTH } from '../constants.ts';
import { DomainError } from './errors.ts';

export type Camera = { id: string; name: string; host: string; user: string; password: string; capabilities: Capabilities; record?: boolean };

/** Only private network addresses may be diagnosed or added. */
export const isPrivateHost = (host: string): boolean =>
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3})$/.test(host);

export function newCamera(id: string, input: Record<string, unknown>): Camera {
  const host = String(input.host ?? '');
  const password = String(input.password ?? '');
  const capabilities = input.capabilities as Capabilities | undefined;
  if (!isPrivateHost(host) || !password || !capabilities?.videoPath) throw new DomainError('invalid', 'dados incompletos');
  const name = String(input.name || 'Câmera').slice(0, MAX_NAME_LENGTH);
  return { id, name, host, user: String(input.user || 'admin'), password, capabilities };
}
