import assert from 'node:assert/strict';
import type { NetworkInterfaceInfo } from 'node:os';
import test from 'node:test';

import { ownAddresses } from '../../src/infrastructure/camera-gateway.ts';

const ip = (address: string, internal = false, family = 'IPv4') => ({ address, internal, family }) as NetworkInterfaceInfo;

test('a search starts from real networks only', () => {
  const interfaces = {
    lo: [ip('127.0.0.1', true)],
    eth0: [ip('192.168.1.10'), ip('fe80::1', false, 'IPv6')],
    docker0: [ip('172.17.0.1')],
    'br-1a2b': [ip('172.18.0.1')],
    utun3: [ip('10.8.0.2')],
  };
  assert.deepEqual(ownAddresses(interfaces), ['192.168.1.10']);
});
