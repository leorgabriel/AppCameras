const $ = id => document.getElementById(id);
export const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

/* ---------- feedback ---------- */
let waiting = 0;
const SVG = 'http://www.w3.org/2000/svg';
/** One of the drawings defined at the top of index.html. */
export function icon(name) {
  const node = document.createElementNS(SVG, 'svg');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', `#i-${name}`);
  node.setAttribute('class', 'icon');
  node.setAttribute('aria-hidden', 'true');
  node.append(use);
  return node;
}

export async function api(path, options) {
  // Streams and the joystick have their own feedback: no bar for them.
  const quiet = /\/(video|audio|ptz|talk|preview)(\?|$)/.test(path);
  if (!quiet && ++waiting) $('progress').classList.add('on');
  try {
    const reply = await fetch(path, options);
    if (reply.status === 401 && path !== '/api/login') showLogin();
    return reply;
  } finally {
    if (!quiet && !--waiting) $('progress').classList.remove('on');
  }
}

export function toast(message, failed = false) {
  const node = el('div', { className: failed ? 'toast fail' : 'toast', textContent: message });
  $('toasts').append(node);
  setTimeout(() => node.remove(), 4000);
}

/** The button spins and cannot be pressed again while the action runs. */
export async function busy(button, action) {
  if (button.disabled) return;
  button.disabled = true;
  button.classList.add('busy');
  try {
    return await action();
  } catch (error) {
    toast(error.message === 'Failed to fetch' ? 'Sem resposta do servidor.' : error.message, true);
  } finally {
    button.disabled = false;
    button.classList.remove('busy');
  }
}
const failure = async reply => (await reply.json().catch(() => ({}))).error ?? `erro ${reply.status}`;

/** The line under the picture, and the spinner over it while something is on its way. */
function videoStatus(text, loading = false) {
  if ($('status').textContent !== (loading ? '' : text)) $('status').textContent = loading ? '' : text;
  $('video-loading').hidden = !loading;
  if (loading) $('video-loading-text').textContent = text;
}

/* ---------- dialogs (in place of prompt and confirm) ---------- */
/**
 * A small modal. With `fields` it is a form and resolves to their values;
 * without, it is a question and resolves to true. Cancelling resolves to null.
 * `check` may return an error text to keep the dialog open.
 */
export function dialog({ title, message = '', fields = [], confirm = 'OK', cancel = 'Cancelar', danger = false, check }) {
  return new Promise(resolve => {
    const inputs = fields.map(field =>
      el('input', { name: field.name, type: field.type ?? 'text', required: field.required ?? true, autocomplete: field.autocomplete ?? 'off', minLength: field.minLength ?? 0, placeholder: field.placeholder ?? '' }),
    );
    const error = el('p', { className: 'error', role: 'alert' });
    const ok = el('button', { className: danger ? 'danger' : 'primary', value: 'ok', textContent: confirm });
    const no = el('button', { type: 'button', className: 'ghost', textContent: cancel });
    const form = el(
      'form',
      { method: 'dialog' },
      el('h3', { textContent: title }),
      ...(message ? [el('p', { className: 'muted', textContent: message })] : []),
      ...fields.map((field, i) => el('label', {}, field.label, inputs[i])),
      error,
      el('div', { className: 'modal-actions' }, no, ok),
    );
    const node = el('dialog', { className: 'modal' }, form);
    let result = null;
    form.onsubmit = event => {
      const values = Object.fromEntries(inputs.map(input => [input.name, input.value]));
      const problem = check?.(values);
      if (problem) {
        event.preventDefault();
        error.textContent = problem;
        return;
      }
      result = fields.length ? values : true;
    };
    no.onclick = () => node.close();
    node.onclose = () => {
      node.remove();
      resolve(result);
    };
    document.body.append(node);
    node.showModal();
    // A destructive question starts on "Cancelar", so Enter does not delete.
    (inputs[0] ?? (danger ? no : ok)).focus();
  });
}

/* ---------- "Mais" sheet on narrow screens ---------- */
const sheet = $('more');
$('more-open').onclick = () => sheet.showModal();
// A tap on the dimmed area outside the sheet closes it.
sheet.onclick = event => event.target === sheet && sheet.close();
const closeSheet = () => sheet.open && sheet.close();
matchMedia('(min-width: 901px)').addEventListener('change', closeSheet);

/* ---------- navigation ---------- */
const TITLES = { cameras: 'Câmeras', live: 'Ao vivo', wall: 'Mosaico ao vivo', people: 'Pessoas e grupos', connect: 'Conectar câmera', security: 'Segurança' };
function show(view) {
  closeSheet();
  document.title = `${TITLES[view]} · CamApp`;
  scrollTo(0, 0);
  if (view !== 'live') closeLive();
  if (view !== 'wall') closeWall();
  for (const section of document.querySelectorAll('[data-view]')) section.hidden = section.dataset.view !== view;
  for (const nav of document.querySelectorAll('[data-page]')) nav.classList.toggle('on', nav.dataset.page === (view === 'live' ? 'cameras' : view));
  if (view === 'cameras') loadCameras();
  if (view === 'wall') loadWall();
  dispatchEvent(new CustomEvent('camapp:view', { detail: view }));
}
for (const nav of document.querySelectorAll('[data-page]')) nav.onclick = () => show(nav.dataset.page);

function showLogin() {
  closeSheet();
  closeLive();
  $('app').hidden = true;
  $('new-password').hidden = true;
  $('login').hidden = false;
}
$('login').onsubmit = event => {
  event.preventDefault();
  busy($('login').querySelector('button'), async () => {
    $('login-error').textContent = '';
    const reply = await api('/api/login', { method: 'POST', body: JSON.stringify({ username: $('login-user').value, password: $('login-password').value }) });
    if (!reply.ok) return ($('login-error').textContent = await failure(reply));
    $('login-password').value = '';
    await start();
  });
};

/* ---------- who is signed in ---------- */
let me = null;
async function start() {
  const reply = await api('/api/me');
  if (!reply.ok) return;
  me = await reply.json();
  $('new-password').hidden = !me.mustChangePassword;
  // With a temporary password the server refuses everything else.
  if (me.mustChangePassword) {
    $('login').hidden = $('app').hidden = true;
    return;
  }
  for (const node of document.querySelectorAll('[data-me-name]')) node.textContent = me.username;
  for (const node of document.querySelectorAll('[data-me-initial]')) node.textContent = me.username.slice(0, 1);
  // The server enforces this; here it only keeps the screen honest.
  for (const node of document.querySelectorAll('[data-admin]')) node.hidden = me.role !== 'admin';
  $('login').hidden = true;
  $('app').hidden = false;
  show('cameras');
}
$('logout').onclick = $('more-logout').onclick = async () => {
  await api('/api/logout', { method: 'POST' });
  showLogin();
};
$('new-password').onsubmit = event => {
  event.preventDefault();
  const target = event.target;
  const form = new FormData(target);
  const [current, next, again] = ['current', 'next', 'again'].map(name => form.get(name));
  const fail = text => ($('new-password-error').textContent = text);
  if (next !== again) return fail('As senhas novas não conferem.');
  busy(target.querySelector('.primary'), async () => {
    const reply = await api('/api/password', { method: 'POST', body: JSON.stringify({ current, next }) });
    if (!reply.ok) return fail(await failure(reply));
    target.reset();
    fail('');
    await start();
    toast('Senha definida.');
  });
};
$('new-password-leave').onclick = () => $('logout').onclick();
$('change-password').onclick = $('more-password').onclick = async () => {
  closeSheet();
  const answer = await dialog({
    title: 'Trocar senha',
    confirm: 'Trocar senha',
    fields: [
      { name: 'current', label: 'Senha atual', type: 'password', autocomplete: 'current-password' },
      { name: 'next', label: 'Nova senha', type: 'password', autocomplete: 'new-password', minLength: 8, placeholder: '8 caracteres ou mais' },
      { name: 'again', label: 'Repita a nova senha', type: 'password', autocomplete: 'new-password', minLength: 8 },
    ],
    check: ({ next, again }) => (next !== again ? 'As senhas novas não conferem.' : ''),
  });
  if (!answer) return;
  busy($('change-password'), async () => {
    const reply = await api('/api/password', { method: 'POST', body: JSON.stringify({ current: answer.current, next: answer.next }) });
    toast(reply.ok ? 'Senha trocada.' : await failure(reply), !reply.ok);
  });
};

/* ---------- cameras ---------- */
const hhmm = time => new Date(time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

async function loadCameras(again = false) {
  if (!$('camera-list').childElementCount) $('camera-list').replaceChildren(...[1, 2, 3].map(() => el('div', { className: 'skeleton' })));
  const reply = await api('/api/cameras');
  if (!reply.ok) return toast('Não foi possível listar as câmeras.', true);
  const cameras = await reply.json();
  const cards = cameras.map(camera => cameraCard(camera));
  const add = () =>
    el(
      'button',
      { className: 'card add', onclick: () => show('connect') },
      el('span', { className: 'add-icon' }, icon('plus')),
      el('strong', { textContent: 'Conectar câmera' }),
      el('span', { className: 'muted', textContent: cameras.length ? 'Adicionar outra câmera da rede' : 'Comece por aqui: leva uns 2 minutos' }),
    );
  $('camera-list').replaceChildren(
    ...cards.map(card => card.node),
    ...(me?.role === 'admin'
      ? [add()]
      : cameras.length ? [] : [el('p', { className: 'empty', textContent: 'Nenhuma câmera foi compartilhada com você ainda. Peça ao administrador para incluir você em um grupo.' })]),
  );
  $('cameras-refresh').hidden = $('wall-open').hidden = !cameras.length;
  await Promise.all(cards.map(card => card.look(again)));
}

/** A card with the camera's still picture and whether it answers. */
function cameraCard(camera) {
  const picture = el('canvas', { width: 640, height: 360, className: 'thumb' });
  const note = el('span', { className: 'thumb-note', textContent: 'Buscando imagem…' });
  const dot = el('span', { className: 'dot' });
  const state = el('span', { textContent: 'verificando' });
  const when = el('span', { className: 'muted when', textContent: 'conectando…' });
  const frame = el('div', { className: 'thumb-box loading' }, picture, note, el('span', { className: 'pill' }, dot, state));
  const node = el(
    'button',
    { className: 'card camera', onclick: () => openLive(camera) },
    frame,
    el('div', { className: 'card-info' }, el('strong', { textContent: camera.name }), when),
  );
  const look = async again => {
    frame.classList.add('loading');
    try {
      const stream = await streamCodec(camera);
      const query = new URLSearchParams([...(again ? [['again', '1']] : []), ...(stream?.server ? [['codec', 'h264']] : [])]);
      const reply = await api(`/api/cameras/${camera.id}/preview?${query}`);
      if (!reply.ok) throw new Error();
      const online = reply.headers.get('x-camera-online') === 'true';
      const takenAt = Number(reply.headers.get('x-taken-at'));
      const data = new Uint8Array(await reply.arrayBuffer());
      dot.className = `dot ${online ? 'online' : 'offline'}`;
      state.textContent = online ? 'online' : 'sem resposta';
      const drawn = data.length > 0 && !!stream && (await still(picture, data, stream.wire).catch(() => false));
      note.hidden = drawn;
      note.textContent = data.length && !drawn ? 'Este navegador não mostra a imagem' : 'Sem imagem por enquanto';
      when.textContent = drawn ? `Imagem das ${hhmm(takenAt)} · toque para ver ao vivo` : online ? 'Toque para ver ao vivo' : 'A câmera não respondeu';
    } catch {
      state.textContent = 'sem informação';
      note.textContent = 'Sem imagem por enquanto';
      when.textContent = 'Toque para tentar ao vivo';
    }
    frame.classList.remove('loading');
  };
  return { node, look };
}

/** Draws one keyframe. A stacked picture is two lenses: the card shows the top one. */
async function still(target, data, wire) {
  if (!wire) return false;
  let drawn = false;
  const decoder = new VideoDecoder({
    output: frame => {
      const width = frame.displayWidth, height = frame.displayHeight;
      const shown = height > width ? height / 2 : height;
      Object.assign(target, { width, height: shown });
      target.getContext('2d').drawImage(frame, 0, 0, width, height);
      frame.close();
      drawn = true;
    },
    error: () => {},
  });
  decoder.configure(CODECS[wire]);
  decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: 0, data }));
  await decoder.flush();
  decoder.close();
  return drawn;
}

/* ---------- connect wizard ---------- */
let pending = null;
const RESULT_LABELS = { ok: 'ok', warn: 'atenção', fail: 'falhou', skipped: 'pulado' };

// Each line of a streamed answer, as it arrives.
async function eachLine(reply, handle) {
  const reader = reply.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += value;
    const lines = text.split('\n');
    text = lines.pop();
    for (const line of lines.filter(Boolean)) handle(JSON.parse(line));
  }
}

$('discover').onclick = async () => {
  const button = $('discover'), status = $('discover-status'), list = $('discovered');
  button.disabled = true;
  button.classList.add('busy');
  list.replaceChildren();
  status.textContent = 'Procurando, leva alguns segundos…';
  try {
    const saved = await (await api('/api/cameras')).json();
    const reply = await api('/api/discover', { method: 'POST' });
    if (!reply.ok) throw new Error();
    let count = 0;
    await eachLine(reply, ({ found }) => {
      if (!found) return;
      count++;
      const known = saved.find(camera => camera.host === found.host);
      list.append(
        el('button', {
          type: 'button',
          className: 'chip',
          textContent: known ? `${found.host} · já salva como ${known.name}` : found.host,
          onclick: () => {
            $('connect-form').elements.host.value = found.host;
            $('connect-form').elements.password.focus();
          },
        }),
      );
    });
    status.textContent = count ? 'Toque no endereço para usar.' : 'Nada encontrado. Confira se a câmera está ligada na mesma rede, ou digite o IP.';
  } catch {
    status.textContent = 'A busca falhou. Digite o IP.';
  }
  button.disabled = false;
  button.classList.remove('busy');
};
$('connect-form').onsubmit = event => {
  event.preventDefault();
  const form = new FormData(event.target);
  const camera = { name: form.get('name'), host: form.get('host').trim(), user: form.get('user'), password: form.get('password') };
  busy(event.target.querySelector('button'), async () => {
    pending = null;
    $('save').hidden = true;
    const waiting = el('li', { className: 'waiting' }, el('span', { className: 'spinner' }), el('span', { textContent: 'Testando a câmera, leva cerca de um minuto…' }));
    $('checks').replaceChildren(waiting);
    try {
      const reply = await api('/api/diagnose', { method: 'POST', body: JSON.stringify({ ...camera, move: form.has('move') }) });
      if (!reply.ok) throw new Error(await failure(reply));
      await eachLine(reply, message => {
        if (!message.check) return (pending = { ...camera, capabilities: message.capabilities });
        const { result, title, detail } = message.check;
        const label = RESULT_LABELS[result] ?? result;
        waiting.before(el('li', { className: result }, el('b', { textContent: label }), el('span', { textContent: title }, el('small', { textContent: detail }))));
      });
    } finally {
      waiting.remove();
    }
    $('save').hidden = !pending || !$('checks').querySelector('.ok');
  });
};
$('save').onclick = () =>
  busy($('save'), async () => {
    const reply = await api('/api/cameras', { method: 'POST', body: JSON.stringify(pending) });
    if (!reply.ok) throw new Error(await failure(reply));
    pending = null;
    $('connect-form').reset();
    $('discovered').replaceChildren();
    $('discover-status').textContent = '';
    $('checks').replaceChildren();
    $('save').hidden = true;
    toast('Câmera salva.');
    show('cameras');
  });

/* ---------- what can this browser decode, and what does each camera send? ---------- */
// Cameras send H.265 or H.264. H.264 is passed straight through; H.265 is decoded
// natively where the browser can, otherwise the server converts it to H.264.
const CODECS = {
  hevc: { codec: 'hev1.1.6.L150.B0', optimizeForLatency: true },
  h264: { codec: 'avc1.42E033', optimizeForLatency: true },
};
const supported = config => VideoDecoder.isConfigSupported(config).then(answer => !!answer.supported, () => false);
const decodes = {};
const canDecode = name => (decodes[name] ??= window.VideoDecoder ? supported(CODECS[name]) : Promise.resolve(false));
const cameraCodec = camera => (camera.capabilities.videoCodec === 'h264' ? 'h264' : 'h265');
/** How to receive a camera: which decoder to configure, and whether the server must convert. */
async function streamCodec(camera) {
  if (!window.VideoDecoder) return null;
  if (cameraCodec(camera) === 'h264') return (await canDecode('h264')) ? { wire: 'h264', server: false } : null;
  if (await canDecode('hevc')) return { wire: 'hevc', server: false };
  return (await canDecode('h264')) ? { wire: 'h264', server: true } : null;
}
const asking = server => (server ? '?codec=h264' : '');
const NO_DECODER = window.isSecureContext
  ? 'Este navegador não decodifica o vídeo. Use outro navegador.'
  : 'Abra pelo endereço https para o navegador poder decodificar o vídeo.';

/* ---------- live stream: reading and pacing ---------- */
/** Calls `onRecord(flags, time, data)` for each [u32 length][u8 flags][u32 time][data] of a live stream. */
async function readRecords(response, onRecord) {
  const reader = response.body.getReader();
  const parts = [];
  let size = 0, head = null;
  const take = n => {
    const out = new Uint8Array(n);
    for (let at = 0; at < n; ) {
      const part = parts[0], k = Math.min(part.length, n - at);
      out.set(part.subarray(0, k), at);
      at += k;
      if (k === part.length) parts.shift();
      else parts[0] = part.subarray(k);
    }
    size -= n;
    return out;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    parts.push(value);
    size += value.length;
    for (;;) {
      if (!head) {
        if (size < 9) break;
        head = new DataView(take(9).buffer);
      }
      const length = head.getUint32(0);
      if (size < length) break;
      onRecord(head.getUint8(4), head.getUint32(5), take(length));
      head = null;
    }
  }
}

/*
 * Shows pictures at the pace the camera took them. Over Wi-Fi they come in bursts:
 * a big keyframe can take a second or more, then the pictures behind it arrive at
 * once. Shown on arrival, the image freezes and jumps. Each picture is held just
 * long enough to cover the worst delay of the last few seconds, and the hold
 * shrinks slowly again once the network calms down.
 */
const PACE_WINDOW_MS = 10000; // how far back the worst delay is remembered
const PACE_MAX_MS = 2000; // never hold a picture longer than this
const PACE_MARGIN_MS = 40;
const PACE_EASE_MS = 3; // the hold shrinks by this much per picture
const PACE_QUEUE = 90; // more waiting than this (a hidden tab): show them all now
function pacer(play) {
  const queue = [], seen = [];
  let last = null, media = 0, offset = null, timer = null;
  const restart = () => {
    flush();
    seen.length = 0;
    offset = null;
  };
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    while (queue.length) {
      const item = queue.shift();
      play(item.flags, item.media, item.data);
    }
  };
  const run = () => {
    timer = null;
    const now = performance.now();
    while (queue.length && queue[0].at <= now) {
      const item = queue.shift();
      play(item.flags, item.media, item.data);
    }
    if (queue.length) timer = setTimeout(run, queue[0].at - now);
  };
  return {
    push(flags, time, data) {
      const now = performance.now();
      const step = last === null ? 0 : (time - last) | 0; // RTP time wraps: the signed difference
      last = time;
      if (step < 0 || step > 90000 * 3) restart(); // the camera's clock jumped
      else media += step / 90;
      // Stored pictures sent on arrival: show them at once, pace what follows.
      if (flags & 4) {
        restart();
        return play(flags, media, data);
      }
      const transit = now - media;
      seen.push([now, transit]);
      while (seen[0][0] < now - PACE_WINDOW_MS) seen.shift();
      let low = Infinity, high = -Infinity;
      for (const [, t] of seen) {
        if (t < low) low = t;
        if (t > high) high = t;
      }
      const target = Math.min(high, low + PACE_MAX_MS) + PACE_MARGIN_MS;
      offset = offset === null || target > offset ? target : Math.max(target, offset - PACE_EASE_MS);
      const at = media + offset;
      if (at <= now && !queue.length) return play(flags, media, data);
      queue.push({ at, flags, media, data });
      if (queue.length > PACE_QUEUE) return restart();
      if (!timer) timer = setTimeout(run, Math.max(0, queue[0].at - now));
    },
    stop() {
      clearTimeout(timer);
      queue.length = 0;
    },
  };
}

/* ---------- live view ---------- */
const canvas = $('view'), ctx = canvas.getContext('2d');
let live = null; // { camera, abort }
let lens = 'top';

function closeLive() {
  playing?.abort();
  playing = null;
  exitFullscreen();
  stopRec(true);
  if (!live) return;
  stopSound();
  stopTalk();
  hold(null);
  live.pace?.stop();
  live.abort.abort();
  live.decoder?.state === 'configured' && live.decoder.close();
  live = null;
}

async function openLive(camera, forceCodec) {
  closeLive();
  show('live');
  document.title = `${camera.name} · CamApp`;
  videoStatus('');
  const current = (live = { camera, abort: new AbortController(), decoder: null, waiting: true });
  $('live-name').textContent = camera.name;
  stackedPicture = false;
  lockMovement(camera);
  $('sound').hidden = !camera.capabilities.sound || !camera.permissions.listen;
  $('talk').hidden = !camera.capabilities.talk || !camera.permissions.talk || !navigator.mediaDevices;
  $('lenses').hidden = true;
  $('live-return').hidden = true;
  badge('');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  loadMotion(camera);
  const stream = forceCodec ? { wire: 'h264', server: true } : await streamCodec(camera);
  if (live !== current) return; // another view was opened meanwhile
  // No stream is asked for: it would only occupy the camera.
  if (!stream) return videoStatus(NO_DECODER);
  current.codec = stream.wire;
  videoStatus('Conectando…', true);
  try {
    const response = await api(`/api/cameras/${camera.id}/video${asking(stream.server)}`, { signal: current.abort.signal });
    if (live === current && !current.decoder) videoStatus('Aguardando imagem…', true);
    if (stream.wire === 'hevc' && !forceCodec) {
      setTimeout(() => { if (live === current && !current.drew) { current.abort.abort(); openLive(camera, 'h264'); } }, 5000);
    }
    current.pace = pacer((flags, media, data) => live === current && decode(current, flags, Math.round(media * 1000), data));
    await readRecords(response, current.pace.push);
    if (live === current) videoStatus('O vídeo foi encerrado. Abra a câmera de novo.');
  } catch (error) {
    if (error.name !== 'AbortError') videoStatus(`Falha no vídeo: ${error.message}`);
  }
}

/* ---------- recordings ---------- */
let playing = null; // AbortController of the playback in progress
const pad = n => String(n).padStart(2, '0');
const today = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const clock = time => new Date(time).toLocaleTimeString('pt-BR');
const DAY_MS = 24 * 60 * 60 * 1000;

const wait = (ms, signal) =>
  new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

$('live-return').onclick = () => live && openLive(live.camera);

/* Movement only where the camera supports it: on two-lens cameras one lens is fixed. */
let stackedPicture = false;
function lockMovement(camera = live?.camera) {
  if (!camera) return;
  const reason = !camera.permissions.move
    ? 'Você pode ver esta câmera, mas não movê-la.'
    : !camera.capabilities.ptz
    ? 'Esta câmera não se move: o diagnóstico não encontrou controle PTZ nela.'
    : stackedPicture && lens === 'top'
      ? 'A lente de cima é fixa. Nesta câmera só a de baixo tem motor.'
      : '';
  $('locked').textContent = reason;
  $('locked').hidden = !reason;
  $('ptz').hidden = !!reason;
  if (reason) hold(null);
}

function decode(current, flags, timestamp, data) {
  const key = flags & 1;
  // After a loss, hold the last picture until a clean keyframe.
  if (flags & 2) return (current.waiting = true);
  if (!current.decoder || current.decoder.state === 'closed') {
    current.decoder = new VideoDecoder({ output: draw, error: error => videoStatus(`decodificador: ${error.message}`) });
    current.decoder.configure(CODECS[current.codec]);
    current.waiting = true;
  }
  if (current.waiting && !key) return;
  current.waiting = false;
  current.decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp, data }));
}

function draw(frame) {
  const width = frame.displayWidth, height = frame.displayHeight;
  const stacked = height > width; // two lenses in one frame
  if ($('lenses').hidden === stacked) $('lenses').hidden = !stacked;
  if (stacked !== stackedPicture) {
    stackedPicture = stacked;
    lockMovement();
  }
  const half = stacked && lens !== 'both';
  const target = half ? height / 2 : height;
  if (canvas.width !== width || canvas.height !== target) Object.assign(canvas, { width, height: target });
  // iOS ignores drawImage's source rectangle for a VideoFrame: shift and let it clip.
  ctx.drawImage(frame, 0, half && lens === 'bottom' ? -target : 0, width, height);
  frame.close();
  if (live) live.drew = true;
  if (live && !live.clip && $('live-badge').hidden) badge('AO VIVO');
  videoStatus('');
}
/** The label over the picture: live, or which detection is playing. */
function badge(text, clip = false) {
  $('live-badge').hidden = !text;
  $('live-badge').textContent = text;
  $('live-badge').classList.toggle('clip', clip);
}
for (const chip of document.querySelectorAll('[data-lens]')) {
  chip.onclick = () => {
    lens = chip.dataset.lens;
    for (const other of document.querySelectorAll('[data-lens]')) other.classList.toggle('on', other === chip);
    lockMovement();
  };
}
$('back').onclick = () => show('cameras');

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

/* ---------- mosaico ao vivo ---------- */
let wallCells = [];
function wallCell(camera) {
  const canvas = el('canvas', { className: 'wall-canvas', width: 640, height: 360 });
  const label = el('span', { className: 'wall-label', textContent: camera.name });
  const node = el('button', { className: 'wall-cell', type: 'button', onclick: () => openLive(camera) }, canvas, label);
  const abort = new AbortController();
  const ctx = canvas.getContext('2d');
  let decoder = null, waiting = true;
  const paint = (flags, media, data) => {
    if (abort.signal.aborted) return;
    if (flags & 2) return void (waiting = true);
    if (!decoder || decoder.state === 'closed') {
      decoder = new VideoDecoder({ output: f => { if (canvas.width !== f.displayWidth) { canvas.width = f.displayWidth; canvas.height = f.displayHeight; } ctx.drawImage(f, 0, 0); f.close(); }, error: () => {} });
      decoder.configure(CODECS[stream.wire]); waiting = true;
    }
    const key = flags & 1;
    if (waiting && !key) return;
    waiting = false;
    try { decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: Math.round(media * 1000), data })); } catch {}
  };
  const pace = pacer(paint);
  let stream = null;
  (async () => {
    stream = await streamCodec(camera);
    if (!stream || abort.signal.aborted) { if (!stream) label.textContent = `${camera.name} — navegador não decodifica`; return; }
    try {
      await readRecords(await api(`/api/cameras/${camera.id}/video${asking(stream.server)}`, { signal: abort.signal }), pace.push);
    } catch (error) {
      if (error.name !== 'AbortError') label.textContent = `${camera.name} — sem vídeo`;
    }
  })();
  return { node, stop: () => { abort.abort(); pace.stop(); if (decoder && decoder.state !== 'closed') decoder.close(); } };
}
function closeWall() {
  for (const cell of wallCells) cell.stop();
  wallCells = [];
}
async function loadWall() {
  closeWall();
  const grid = $('wall');
  grid.innerHTML = '';
  try {
    const reply = await api('/api/cameras');
    const list = reply.ok ? await reply.json() : [];
    if (!list.length) return void grid.append(el('p', { className: 'empty', textContent: 'Nenhuma câmera por aqui ainda.' }));
    for (const camera of list) {
      const cell = wallCell(camera);
      wallCells.push(cell);
      grid.append(cell.node);
    }
  } catch {
    grid.append(el('p', { className: 'empty', textContent: 'Não foi possível carregar as câmeras.' }));
  }
}
$('wall-open').onclick = () => show('wall');
$('wall-back').onclick = () => show('cameras');

/* ---------- foto e gravação de trecho ---------- */
const stampName = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
$('snapshot').onclick = () => $('view').toBlob(b => b && saveBlob(b, `${live?.camera.name ?? 'camera'}-${stampName()}.png`), 'image/png');

let recorder = null, recChunks = [], recDiscard = false;
$('rec').hidden = !(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream);
function stopRec(discard) {
  if (!recorder) return;
  recDiscard = !!discard;
  recorder.stop();
}
$('rec').onclick = () => {
  if (recorder) return stopRec(false);
  try {
    // The sound is recorded too, even when nobody listens to it.
    if (!sound && canHear()) startSound(false);
    const stream = $('view').captureStream(15);
    const track = sound?.tap.stream.getAudioTracks()[0];
    if (track) stream.addTrack(track);
    const types = track
      ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
      : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    const type = types.find(t => MediaRecorder.isTypeSupported(t)) || 'video/webm';
    const extension = type.startsWith('video/mp4') ? 'mp4' : 'webm';
    recorder = new MediaRecorder(stream, { mimeType: type });
    recChunks = [];
    recDiscard = false;
    recorder.ondataavailable = e => e.data.size && recChunks.push(e.data);
    recorder.onstop = () => {
      const chunks = recChunks;
      recorder = null;
      recChunks = [];
      $('rec').classList.remove('on');
      $('rec').querySelector('span').textContent = 'Gravar';
      if (sound && !hearing()) stopSound(); // it was there only for the recording
      if (!recDiscard && chunks.length) saveBlob(new Blob(chunks, { type }), `${live?.camera.name ?? 'camera'}-${stampName()}.${extension}`);
    };
    recorder.start();
    $('rec').classList.add('on');
    $('rec').querySelector('span').textContent = 'Parar';
  } catch {
    recorder = null;
  }
};

/* ---------- motion gallery ---------- */
let motionIO = null;
const motionDayKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
function motionDayLabel(ts) {
  const day = new Date(ts); day.setHours(0, 0, 0, 0);
  const base = new Date(); base.setHours(0, 0, 0, 0);
  const diff = Math.round((base - day) / 86400000);
  if (diff === 0) return 'Hoje';
  if (diff === 1) return 'Ontem';
  return new Date(ts).toLocaleDateString('pt-BR');
}
async function loadMotion(camera) {
  const list = $('motion-list'), status = $('motion-status');
  motionIO?.disconnect();
  list.innerHTML = '';
  status.textContent = 'Carregando…';
  try {
    const reply = await api(`/api/cameras/${camera.id}/motion`);
    if (!reply.ok) throw new Error();
    const events = (await reply.json()).sort((a, b) => b.start - a.start);
    status.textContent = events.length ? '' : 'Nenhum movimento detectado ainda.';
    const stream = await streamCodec(camera);
    // A miniatura só é baixada quando o card entra no painel: centenas de
    // eventos não decodificam (nem esticam a tela) de uma vez só.
    motionIO = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) { motionIO.unobserve(entry.target); entry.target._load?.(); }
    }, { root: list, rootMargin: '250px' });
    // Um bloco por dia, do mais recente ao mais antigo; só o dia mais recente começa aberto.
    const groups = [];
    for (const ev of events) {
      const key = motionDayKey(ev.start);
      let group = groups.at(-1);
      if (!group || group.key !== key) groups.push((group = { key, label: motionDayLabel(ev.start), items: [] }));
      group.items.push(ev);
    }
    groups.forEach((group, index) => {
      const grid = el('div', { className: 'motion-grid', hidden: index !== 0 });
      const head = el('button', { className: 'motion-day', type: 'button' },
        el('span', { textContent: group.label }),
        el('span', { className: 'count', textContent: `${group.items.length}` }));
      head.setAttribute('aria-expanded', String(index === 0));
      head.onclick = () => { grid.hidden = !grid.hidden; head.setAttribute('aria-expanded', String(!grid.hidden)); };
      for (const ev of group.items) {
        const canvas = el('canvas', { width: 320, height: 180 });
        const when = el('span', { className: 'when', textContent: new Date(ev.start).toLocaleTimeString('pt-BR') });
        const card = el('button', { className: 'motion-card', type: 'button', onclick: () => playMotion(camera, ev.start) }, canvas, when);
        card._load = async () => {
          try {
            const r = await api(`/api/cameras/${camera.id}/motion/${ev.start}/thumb${stream?.server ? '?codec=h264' : ''}`);
            const data = new Uint8Array(await r.arrayBuffer());
            if (data.length && stream) await still(canvas, data, stream.wire).catch(() => {});
          } catch {}
        };
        motionIO.observe(card);
        grid.append(card);
      }
      list.append(head, grid);
    });
  } catch {
    status.textContent = 'Não foi possível carregar o movimento.';
  }
}

const SOUND_RECORD = 8; // a clip record holding [u16 samples per second][A-law], not a picture
async function playMotion(camera, start) {
  // Made before anything is awaited: phones only let sound start from the tap itself.
  const context = window.AudioContext && camera.permissions.listen ? new AudioContext() : null;
  context?.resume();
  const stream = await streamCodec(camera);
  if (!stream) {
    context?.close();
    return videoStatus(NO_DECODER);
  }
  closeLive();
  const abort = (playing = new AbortController());
  abort.signal.addEventListener('abort', () => context?.close());
  const current = (live = { camera, abort, codec: stream.wire, decoder: null, waiting: true, clip: true });
  $('live-return').hidden = false;
  badge(`DETECÇÃO · ${clock(start)}`, true);
  $('stage').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  videoStatus('Carregando movimento\u2026', true);
  let stamp = 0;
  try {
    const reply = await api(`/api/cameras/${camera.id}/motion/${start}${asking(stream.server)}`, { signal: abort.signal });
    if (!reply.ok) throw new Error('o clipe não está mais disponível');
    const bytes = new Uint8Array(await reply.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const pictures = [], sounds = [];
    for (let at = 0; at + 9 <= bytes.length; ) {
      const length = view.getUint32(at), offset = view.getUint32(at + 5), flags = bytes[at + 4];
      if (at + 9 + length > bytes.length) break;
      (flags & SOUND_RECORD ? sounds : pictures).push({ flags, offset, at: at + 9, length });
      at += 9 + length;
    }
    // The sound is all handed to the audio clock at once, each piece at its time.
    const began = performance.now();
    if (context && sounds.length) {
      const zero = context.currentTime + 0.05;
      const play = soundQueue(context, [context.destination]);
      for (const s of sounds.sort((a, b) => a.offset - b.offset)) {
        const rate = view.getUint16(s.at);
        play(bytes.subarray(s.at + 2, s.at + s.length), rate, zero + s.offset / 1000);
      }
    }
    for (const p of pictures) {
      await wait(began + p.offset - performance.now(), abort.signal);
      if (abort.signal.aborted) return;
      decode(current, p.flags, (stamp += 66000), bytes.slice(p.at, p.at + p.length));
    }
    if (live === current) videoStatus('');
  } catch (error) {
    if (error.name === 'AbortError') return;
    videoStatus(`Falha ao reproduzir: ${error.message}`);
  }
}
$('motion-refresh').onclick = () => live && loadMotion(live.camera);

/* ---------- fullscreen ---------- */
const fsEl = () => $('stage');
const fsActive = () => document.fullscreenElement === fsEl() || fsEl().classList.contains('fs');
function setFsIcon() {
  const on = fsActive();
  $('fullscreen').querySelector('use').setAttribute('href', on ? '#i-compress' : '#i-expand');
  $('fullscreen').setAttribute('aria-label', on ? 'Sair da tela cheia' : 'Tela cheia');
}
function exitFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  fsEl()?.classList.remove('fs');
  document.body.classList.remove('fs-lock');
  setFsIcon();
}
async function toggleFullscreen() {
  const el = fsEl();
  if (document.fullscreenElement) return void document.exitFullscreen().catch(() => {});
  if (el.classList.contains('fs')) { el.classList.remove('fs'); document.body.classList.remove('fs-lock'); return void setFsIcon(); }
  if (el.requestFullscreen) {
    try { await el.requestFullscreen(); return; } catch { /* iOS: canvas/div not allowed, use fallback */ }
  }
  el.classList.add('fs');
  document.body.classList.add('fs-lock');
  setFsIcon();
}
document.addEventListener('fullscreenchange', setFsIcon);
$('fullscreen').onclick = toggleFullscreen;
$('cameras-refresh').onclick = () => busy($('cameras-refresh'), () => loadCameras(true));
$('remove').onclick = async () => {
  if (!live) return;
  const { id, name } = live.camera;
  const sure = await dialog({ title: `Remover ${name}?`, message: 'As gravações e detecções dela também são apagadas. Não dá para desfazer.', confirm: 'Remover', danger: true });
  if (!sure) return;
  busy($('remove'), async () => {
    const reply = await api(`/api/cameras/${id}`, { method: 'DELETE' });
    if (!reply.ok) throw new Error(await failure(reply));
    $('camera-list').replaceChildren();
    toast('Câmera removida.');
    show('cameras');
  });
};

/* ---------- movimento (setas direcionais) ---------- */
let held = null, renew = null, queue = Promise.resolve();
const ptz = (camera, direction) =>
  (queue = queue.then(() => api(`/api/cameras/${camera.id}/ptz?direction=${direction}`, { method: 'POST' })).catch(() => {}));
function hold(direction) {
  if (direction === held) return;
  held = direction;
  clearInterval(renew);
  const camera = live?.camera;
  if (!camera) return;
  ptz(camera, direction ?? 'halt');
  // Renewed while held, so a lost "release" cannot leave the motor running.
  if (direction) renew = setInterval(() => ptz(camera, direction), 500);
}
for (const pad of document.querySelectorAll('#dpad .pad')) {
  const dir = pad.dataset.dir;
  pad.onpointerdown = event => {
    event.preventDefault();
    pad.setPointerCapture(event.pointerId);
    hold(dir);
  };
  pad.onpointerup = pad.onpointercancel = pad.onlostpointercapture = () => hold(null);
}

/* ---------- sound (G.711 A-law, 8 kHz on the cameras measured) ---------- */
const ALAW = Float32Array.from({ length: 256 }, (_, i) => {
  const b = i ^ 0x55, segment = (b & 0x70) >> 4, low = (b & 0x0f) << 4;
  const value = segment ? (low + 0x108) << (segment - 1) : low + 8;
  return (b & 0x80 ? value : -value) / 32768;
});
/*
 * Cheap camera microphones are very quiet: peaks around -55 dBFS, -35 dBFS at
 * best (measured on both cameras). An automatic gain raises them, up to a limit
 * so the hiss of a silent room does not come up to full volume, and a soft
 * limiter keeps sudden loud sounds from clipping.
 */
const SOUND_TARGET = 0.3; // peak level the gain aims for
const SOUND_MAX_GAIN = 40; // +32 dB at most
const SOUND_MIN_RATE = 22050; // older Safari refuses audio buffers slower than this
const SOUND_RATE = 8000; // when the server does not say
function soundShaper() {
  let level = 0, gain = 1, last = 0;
  return (bytes, rate) => {
    const release = Math.exp(-1 / (2 * rate)); // the level falls back over ~2 s
    const follow = 1 - Math.exp(-1 / (0.2 * rate)); // the gain settles within ~0.2 s
    const factor = Math.ceil(SOUND_MIN_RATE / rate);
    const samples = new Float32Array(bytes.length * factor);
    for (let i = 0; i < bytes.length; i++) {
      const x = ALAW[bytes[i]];
      level = Math.max(Math.abs(x), level * release);
      gain += (Math.min(SOUND_MAX_GAIN, SOUND_TARGET / Math.max(level, 1e-4)) - gain) * follow;
      const y = Math.tanh(x * gain);
      for (let k = 1; k <= factor; k++) samples[i * factor + k - 1] = last + ((y - last) * k) / factor;
      last = y;
    }
    return { samples, rate: rate * factor };
  };
}
/** Plays shaped sound chunks one after the other on `context`, into `outputs`. */
function soundQueue(context, outputs) {
  const shape = soundShaper();
  let at = 0;
  return (bytes, rate, when = null) => {
    const { samples, rate: outRate } = shape(bytes, rate);
    const buffer = context.createBuffer(1, samples.length, outRate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    for (const output of outputs) source.connect(output);
    if (when !== null) return source.start(Math.max(when, context.currentTime));
    const lead = at - context.currentTime;
    if (lead > 0.5) return; // skip rather than fall behind
    if (lead < 0) at = context.currentTime + 0.12;
    source.start(at);
    at += buffer.duration;
  };
}

// Live sound goes to the speakers, and to the recording while one runs.
let sound = null; // { context, abort, speakers: GainNode, tap: MediaStreamAudioDestinationNode }
const hearing = () => !!sound && sound.speakers.gain.value > 0;
function stopSound() {
  sound?.abort.abort();
  sound?.context.close();
  sound = null;
  $('sound').classList.remove('on');
}
function setSpeakers(on) {
  sound.speakers.gain.value = on ? 1 : 0;
  $('sound').classList.toggle('on', on);
}
/** Must run inside a tap: phones only let sound start from one. */
function startSound(speakersOn) {
  const context = new AudioContext();
  context.resume();
  const speakers = context.createGain();
  speakers.connect(context.destination);
  const tap = context.createMediaStreamDestination();
  const current = (sound = { context, abort: new AbortController(), speakers, tap });
  setSpeakers(speakersOn);
  (async () => {
    try {
      const reply = await api(`/api/cameras/${live.camera.id}/audio`, { signal: current.abort.signal });
      const rate = Number(reply.headers.get('x-audio-rate')) || SOUND_RATE;
      const play = soundQueue(context, [speakers, tap]);
      const reader = reply.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        play(value, rate);
      }
      if (sound === current) stopSound();
    } catch (error) {
      if (error.name !== 'AbortError') $('status').textContent = `som: ${error.message}`;
    }
  })();
  return current;
}
const canHear = () => !!live && !live.clip && live.camera.capabilities.sound && live.camera.permissions.listen;
$('sound').onclick = () => {
  if (hearing()) return recorder ? setSpeakers(false) : stopSound();
  if (sound) return setSpeakers(true);
  if (canHear()) startSound(true);
};

/* ---------- talk ---------- */
let mic = null, talking = false, uploads = Promise.resolve();
async function startTalk() {
  if (talking || !live) return;
  talking = true;
  $('talk').classList.add('on');
  const camera = live.camera, rate = Number($('rate').value);
  const context = new AudioContext();
  context.resume();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (!talking) {
      stream.getTracks().forEach(track => track.stop());
      return context.close();
    }
    sound?.context.suspend();
    const source = context.createMediaStreamSource(stream), node = context.createScriptProcessor(2048, 1, 1);
    const ratio = context.sampleRate / rate;
    let position = 0;
    node.onaudioprocess = event => {
      const input = event.inputBuffer.getChannelData(0), out = [];
      for (; position < input.length; position += ratio) out.push(Math.round(Math.max(-1, Math.min(1, input[Math.floor(position)])) * 32767));
      position -= input.length;
      const body = new Int16Array(out);
      uploads = uploads.then(() => api(`/api/cameras/${camera.id}/talk?rate=${rate}`, { method: 'POST', body })).catch(() => {});
    };
    source.connect(node);
    node.connect(context.destination);
    mic = { stream, context, node };
  } catch (error) {
    context.close();
    $('status').textContent = `microfone: ${error.message}`;
    stopTalk();
  }
}
function stopTalk() {
  talking = false;
  $('talk').classList.remove('on');
  if (!mic) return;
  mic.node.onaudioprocess = null;
  mic.stream.getTracks().forEach(track => track.stop());
  mic.context.close();
  mic = null;
  sound?.context.resume();
}
$('talk').onpointerdown = event => {
  $('talk').setPointerCapture(event.pointerId);
  startTalk();
};
$('talk').onpointerup = $('talk').onpointercancel = stopTalk;
$('talk').oncontextmenu = event => event.preventDefault();
// Leaving the window must not leave the microphone open or the motor turning.
addEventListener('blur', () => {
  stopTalk();
  hold(null);
});

start();
