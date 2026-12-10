#!/usr/bin/env node
// CAMERA_PASSWORD=... node cli.ts <camera-ip> [--move] [--json]
import { diagnose } from './application/diagnose.ts';
import { nodePlatform } from './adapters/node.ts';

const args = process.argv.slice(2);
const host = args.find(argument => !argument.startsWith('--'));
const password = process.env.CAMERA_PASSWORD;
if (!host || !password) {
  console.error('usage: CAMERA_PASSWORD=<camera password> npm run diagnose -- <camera-ip> [--move] [--json]');
  process.exit(2);
}
const json = args.includes('--json');
const checks = await diagnose(nodePlatform, {
  host,
  password,
  user: process.env.CAMERA_USER,
  move: args.includes('--move'),
  onCheck: json ? undefined : check => console.log(`${check.result.toUpperCase().padEnd(7)} ${check.title.padEnd(22)} ${check.detail}`),
});
if (json) console.log(JSON.stringify(checks, null, 2));
process.exit(checks.some(check => check.result === 'fail') ? 1 : 0);
