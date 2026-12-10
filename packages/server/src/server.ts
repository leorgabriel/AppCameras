// CamApp self-hosted server: wiring only. The browser cannot speak RTSP or UDP,
// so the server does, and relays to the page.
//
//   npm start                          this machine only: http://127.0.0.1:8080
//   CAMAPP_HOST=<lan ip> npm start    your network, over https
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

import { createAuth } from './application/auth.ts';
import { createConversion } from './application/conversion.ts';
import { createFeeds } from './application/feeds.ts';
import { createHome } from './application/home.ts';
import { createPreviews } from './application/previews.ts';
import { createRecorder } from './application/recorder.ts';
import { ADMIN_USERNAME, DEFAULT_PORT, DEFAULT_RECORD_DAYS, DEFAULT_RECORD_GB, LOOPBACK, RECORDER_TICK_MS } from './constants.ts';
import { cameraProbe, cameraVideoSource, createCameraGateway } from './infrastructure/camera-gateway.ts';
import { createMotion } from './application/motion.ts';
import { createMotionStore } from './infrastructure/motion-store.ts';
import { ensureAdmin, forgetInitialPassword, openRepositories } from './infrastructure/json-repositories.ts';
import { ffmpegTranscoder } from './infrastructure/ffmpeg.ts';
import { createRecordingStore } from './infrastructure/recording-store.ts';
import { randomIds, scryptHasher } from './infrastructure/security.ts';
import { certificate } from './tls.ts';
import { createHandler } from './presentation/http.ts';

const host = process.env.CAMAPP_HOST || LOOPBACK;
const bind = process.env.CAMAPP_BIND || host;
const port = Number(process.env.CAMAPP_PORT || DEFAULT_PORT);
// Extra `host:port` values to answer to, e.g. a Tailscale address for remote access.
const extraHosts = (process.env.CAMAPP_ALLOWED_HOSTS ?? '').split(',').map(h => h.trim()).filter(Boolean);
const data = path.resolve(process.env.CAMAPP_DATA || 'data');
const localOnly = host === LOOPBACK;

const repositories = openRepositories(data);
const { initialPasswordFile } = ensureAdmin(data, repositories, scryptHasher, randomIds, process.env.CAMAPP_PASSWORD);
const conversion = createConversion(ffmpegTranscoder());
// One session per camera, shared by everyone. Kept open even with nobody watching
// (unless CAMAPP_WARM=0), so a camera opens at once and motion clips start a bit before the motion.
const warm = process.env.CAMAPP_WARM !== '0';
const feeds = createFeeds(cameraVideoSource(), { warm: () => (warm ? repositories.cameras.list() : []), log: console.log });
const gateway = createCameraGateway(console.log, conversion, feeds);
const auth = createAuth(repositories, scryptHasher, randomIds);
const recordings = createRecordingStore(path.join(data, 'recordings'));
const recorder = createRecorder({
  cameras: repositories.cameras.list,
  source: feeds.source(false),
  store: recordings,
  maxAgeMs: Number(process.env.CAMAPP_RECORD_DAYS || DEFAULT_RECORD_DAYS) * 24 * 60 * 60 * 1000,
  maxBytes: Number(process.env.CAMAPP_RECORD_GB || DEFAULT_RECORD_GB) * 1e9,
  log: console.log,
});
const motionStore = createMotionStore(process.env.CAMAPP_MOTION_DIR || path.join(data, 'motion'));
const motion = createMotion({ cameras: repositories.cameras.list, source: feeds.source(true), store: motionStore, log: console.log });
// After any change of access, members reconnect and are checked again.
const home = createHome(
  repositories,
  auth,
  scryptHasher,
  randomIds,
  () => gateway.disconnect(userId => repositories.users.list().some(u => u.id === userId && u.role === 'admin')),
  removed => {
    if (removed) {
      void feeds.forget(removed);
      recorder.forget(removed);
      motion.forget(removed);
    }
    recorder.sync();
    motion.sync();
  },
);

const handler = createHandler({
  allowedHosts: [`${host}:${port}`, ...(localOnly ? [`localhost:${port}`] : []), ...extraHosts],
  secureCookies: !localOnly,
  auth,
  home,
  gateway,
  recorder,
  recordings,
  previews: createPreviews(cameraProbe(feeds)),
  conversion,
  motion,
  motionStore,
  onOwnPasswordChange: user => user.username === ADMIN_USERNAME && forgetInitialPassword(data),
});

const server = localOnly ? http.createServer(handler) : https.createServer(certificate(data, host), handler);
server.listen(port, bind, () => {
  console.log(`CamApp: ${localOnly ? 'http' : 'https'}://${host}:${port}${bind !== host ? ` (ouvindo em ${bind})` : ''}`);
  if (extraHosts.length) console.log(`also answering: ${extraHosts.join(', ')}`);
  if (initialPasswordFile) console.log(`first access: user "${ADMIN_USERNAME}", password in ${initialPasswordFile}`);
  recorder.sync();
  motion.sync();
  feeds.tick();
  setInterval(() => {
    feeds.tick();
    recorder.tick();
  }, RECORDER_TICK_MS);
});
// Always close camera sessions, so cameras stop streaming to us.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void Promise.all([gateway.close(), recorder.close(), motion.close()]).then(() => feeds.close()).finally(() => process.exit(0)));
}
