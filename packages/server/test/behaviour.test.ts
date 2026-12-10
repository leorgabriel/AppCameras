// Characterisation of the running server: spawned as in production, driven over HTTP.
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../src/server.ts', import.meta.url));
const data = mkdtempSync(path.join(tmpdir(), 'camapp-test-'));
let server: ChildProcess;
let base = '';
let port = 0;

const freePort = () =>
  new Promise<number>(resolve => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port: chosen } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(chosen));
    });
  });

before(async () => {
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [entry], {
    env: { ...process.env, CAMAPP_DATA: data, CAMAPP_PORT: String(port), CAMAPP_PASSWORD: '', CAMAPP_HOST: '' },
  });
  await new Promise<void>((resolve, reject) => {
    server.stdout!.once('data', () => resolve());
    server.once('exit', code => reject(new Error(`server exited ${code}`)));
  });
});

after(() => {
  server.kill();
  rmSync(data, { recursive: true, force: true });
});

const password = () => JSON.parse(readFileSync(path.join(data, 'access.json'), 'utf8')).password as string;
const login = async (secret: string) => {
  const reply = await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ password: secret }) });
  return { status: reply.status, cookie: reply.headers.get('set-cookie')?.split(';')[0] ?? '' };
};
const capabilities = { videoPath: '/onvif2', sound: true, ptz: { port: 5000, profile: 'P' }, talk: true };

test('serves the page and protects the API', async () => {
  assert.match(await (await fetch(base)).text(), /CamApp/);
  assert.equal((await fetch(`${base}/api/cameras`)).status, 401);
  assert.equal((await login('wrong')).status, 401);
});

test('adds, lists without the password, and removes a camera', async () => {
  const { status, cookie } = await login(password());
  assert.equal(status, 204);
  const headers = { cookie };
  const added = await fetch(`${base}/api/cameras`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'Fundos', host: '192.168.0.10', password: 'camera-secret', capabilities }),
  });
  assert.equal(added.status, 201);
  const { id } = (await added.json()) as { id: string };
  const list = await (await fetch(`${base}/api/cameras`, { headers })).text();
  assert.ok(list.includes('Fundos') && !list.includes('camera-secret'));
  assert.equal((await fetch(`${base}/api/cameras/${id}`, { method: 'DELETE', headers })).status, 204);
  assert.equal(await (await fetch(`${base}/api/cameras`, { headers })).text(), '[]');
});

test('refuses public addresses, foreign hosts and foreign origins', async () => {
  const { cookie } = await login(password());
  const diagnose = await fetch(`${base}/api/diagnose`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ host: '8.8.8.8', password: 'x' }) });
  assert.equal(diagnose.status, 400);
  assert.equal((await fetch(`${base}/api/cameras`, { headers: { cookie, origin: 'https://evil.example' } })).status, 403);
  const rebound = await new Promise<number>(resolve =>
    request({ host: '127.0.0.1', port, path: '/', headers: { host: 'evil.example' } }, reply => resolve(reply.statusCode!)).end(),
  );
  assert.equal(rebound, 403);
});

test('a household member gets only what their group allows', async () => {
  const admin = { cookie: (await login(password())).cookie };
  const call = (route: string, method: string, headers: Record<string, string>, body?: unknown) =>
    fetch(`${base}${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const camera = ((await (await call('/api/cameras', 'POST', admin, { name: 'Sala', host: '192.168.0.11', password: 'camera-secret', capabilities })).json()) as { id: string }).id;
  const group = (await (await call('/api/groups', 'POST', admin, { name: 'Moradores', cameraIds: [camera], permissions: { listen: true } })).json()) as { id: string };
  const created = await call('/api/users', 'POST', admin, { username: 'maria', password: 'senha-da-maria', groupIds: [group.id] });
  assert.equal(created.status, 201);
  assert.ok(!(await created.text()).includes('scrypt'));

  const signedIn = await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ username: 'maria', password: 'senha-da-maria' }) });
  const maria = { cookie: signedIn.headers.get('set-cookie')!.split(';')[0] };
  const list = await (await call('/api/cameras', 'GET', maria)).text();
  assert.ok(list.includes('Sala') && !list.includes('192.168.0.11') && !list.includes('camera-secret'));
  assert.equal((await call(`/api/cameras/${camera}/ptz?direction=up`, 'POST', maria)).status, 403);
  assert.equal((await call(`/api/cameras/${camera}/talk?rate=8000`, 'POST', maria, {})).status, 403);
  assert.equal((await call(`/api/cameras/${camera}`, 'DELETE', maria)).status, 403);
  for (const route of ['/api/users', '/api/groups']) assert.equal((await call(route, 'GET', maria)).status, 403);
  assert.equal((await call('/api/diagnose', 'POST', maria, { host: '192.168.0.11', password: 'x' })).status, 403);
  assert.equal((await call('/api/discover', 'POST', maria)).status, 403);
  assert.equal((await call('/api/discover', 'POST', {})).status, 401);

  await call(`/api/groups/${group.id}`, 'DELETE', admin);
  assert.equal(await (await call('/api/cameras', 'GET', maria)).text(), '[]');
  assert.equal((await call(`/api/cameras/${camera}/video`, 'GET', maria)).status, 404);
});

test('recordings are turned on and seen by an administrator only', async () => {
  const admin = { cookie: (await login(password())).cookie };
  const call = (route: string, method: string, headers: Record<string, string>, body?: unknown) =>
    fetch(`${base}${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const camera = ((await (await call('/api/cameras', 'POST', admin, { name: 'Garagem', host: '10.255.255.1', password: 'camera-secret', capabilities })).json()) as { id: string }).id;
  const group = (await (await call('/api/groups', 'POST', admin, { name: 'Vigias', cameraIds: [camera], permissions: {} })).json()) as { id: string };
  await call('/api/users', 'POST', admin, { username: 'joana', password: 'senha-da-joana', groupIds: [group.id] });
  const member = await fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ username: 'joana', password: 'senha-da-joana' }) });
  const joana = { cookie: member.headers.get('set-cookie')!.split(';')[0] };

  assert.equal((await call(`/api/cameras/${camera}`, 'PATCH', joana, { record: true })).status, 403);
  assert.equal((await call(`/api/cameras/${camera}/recordings`, 'GET', joana)).status, 403);
  assert.equal((await call(`/api/cameras/${camera}/recordings/1`, 'GET', joana)).status, 403);
  assert.equal((await call(`/api/cameras/${camera}/recordings`, 'GET', {})).status, 401);

  assert.equal((await call(`/api/cameras/${camera}`, 'PATCH', admin, { record: 'yes' })).status, 400);
  assert.equal((await call(`/api/cameras/${camera}`, 'PATCH', admin, { record: true })).status, 204);
  assert.ok((await (await call('/api/cameras', 'GET', admin)).text()).includes('"record":true'));
  assert.deepEqual(await (await call(`/api/cameras/${camera}/recordings`, 'GET', admin)).json(), []);
  assert.equal((await call(`/api/cameras/${camera}/recordings/1`, 'GET', admin)).status, 404);
  assert.equal((await call(`/api/cameras/${camera}/preview`, 'GET', {})).status, 401);
  // A member of the camera's group may see its preview; nothing answers at this address.
  const preview = await call(`/api/cameras/${camera}/preview`, 'GET', joana);
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('x-camera-online'), 'false');
  assert.equal((await preview.arrayBuffer()).byteLength, 0);
  assert.equal((await call('/api/cameras/unknown/preview', 'GET', joana)).status, 404);
  assert.equal((await call(`/api/cameras/${camera}`, 'DELETE', admin)).status, 204);
});

test('a temporary password only allows choosing a new one', async () => {
  const reset = fileURLToPath(new URL('../src/reset-password.ts', import.meta.url));
  const output = execFileSync(process.execPath, [reset, 'visita'], { env: { ...process.env, CAMAPP_DATA: data } }).toString();
  const temporary = /senha temporária: (\S+)/.exec(output)![1];
  // The running server keeps users in memory: start another on the same data.
  const second = await freePort();
  const other = spawn(process.execPath, [entry], { env: { ...process.env, CAMAPP_DATA: data, CAMAPP_PORT: String(second), CAMAPP_PASSWORD: '', CAMAPP_HOST: '' } });
  try {
    await new Promise(resolve => other.stdout!.once('data', resolve));
    const call = (route: string, method: string, cookie: string, body?: unknown) =>
      fetch(`http://127.0.0.1:${second}${route}`, { method, headers: { cookie }, body: body ? JSON.stringify(body) : undefined });
    const signed = await call('/api/login', 'POST', '', { username: 'visita', password: temporary });
    const cookie = signed.headers.get('set-cookie')!.split(';')[0];

    assert.equal(((await (await call('/api/me', 'GET', cookie)).json()) as { mustChangePassword: boolean }).mustChangePassword, true);
    for (const [route, method] of [['/api/cameras', 'GET'], ['/api/users', 'GET'], ['/api/discover', 'POST'], ['/api/cameras/x/video', 'GET']]) {
      assert.equal((await call(route, method, cookie)).status, 403, route);
    }
    assert.equal((await call('/api/password', 'POST', cookie, { current: temporary, next: temporary })).status, 400);
    assert.equal((await call('/api/cameras', 'GET', cookie)).status, 403);
    assert.equal((await call('/api/password', 'POST', cookie, { current: temporary, next: 'senha-so-minha' })).status, 204);
    assert.equal((await call('/api/cameras', 'GET', cookie)).status, 200);
  } finally {
    other.kill();
  }
});
