// People and groups, for administrators.
import { api, busy, dialog, el, icon, toast } from './app.js';

const $ = id => document.getElementById(id);
const PERMISSIONS = { listen: 'ouvir', move: 'mover', talk: 'falar' };
let cameras = [], groups = [], users = [];
let editingGroup = null, editingUser = null;

async function call(path, method = 'GET', body) {
  const reply = await api(path, { method, body: body && JSON.stringify(body) });
  const data = reply.status === 204 ? null : await reply.json().catch(() => null);
  if (!reply.ok) throw new Error(data?.error ?? `erro ${reply.status}`);
  return data;
}

async function attempt(action, done) {
  $('people-error').textContent = '';
  try {
    await action();
    await load();
    if (done) toast(done);
  } catch (error) {
    $('people-error').textContent = error.message;
    toast(error.message, true);
  }
}

async function load() {
  [cameras, groups, users] = await Promise.all([call('/api/cameras'), call('/api/groups'), call('/api/users')]);
  render();
}

const checks = (fieldset, items, chosen) => {
  const legend = fieldset.querySelector('legend');
  fieldset.replaceChildren(
    legend,
    ...items.map(item => el('label', { className: 'check' }, el('input', { type: 'checkbox', value: item.id, checked: chosen.includes(item.id) }), ` ${item.name}`)),
    ...(items.length ? [] : [el('span', { className: 'muted', textContent: 'nenhum ainda' })]),
  );
};
const chosen = fieldset => [...fieldset.querySelectorAll('input:checked')].map(input => input.value);

const tag = (text, accent = false) => el('span', { className: accent ? 'tag accent' : 'tag', textContent: text });
const empty = text => el('p', { className: 'muted', textContent: text });

const row = ({ title, initial, detail, tags = [], onEdit, onRemove }) =>
  el(
    'div',
    { className: 'item' },
    ...(initial ? [el('span', { className: 'avatar', textContent: initial })] : []),
    el(
      'div',
      {},
      el('strong', { textContent: title }),
      ...(detail ? [el('span', { className: 'detail', textContent: detail })] : []),
      ...(tags.length ? [el('span', { className: 'tags' }, ...tags)] : []),
    ),
    el(
      'span',
      { className: 'actions' },
      el('button', { type: 'button', className: 'ghost', title: 'Editar', ariaLabel: `Editar ${title}`, onclick: onEdit }, icon('pencil')),
      el('button', { type: 'button', className: 'ghost danger', title: 'Apagar', ariaLabel: `Apagar ${title}`, onclick: onRemove }, icon('trash')),
    ),
  );

const sure = (title, message) => dialog({ title, message, confirm: 'Apagar', danger: true });

function render() {
  const nameOf = (list, id) => list.find(i => i.id === id)?.name ?? '?';
  $('groups').replaceChildren(
    ...groups.map(group =>
      row({
        title: group.name,
        detail: group.cameraIds.map(id => nameOf(cameras, id)).join(', ') || 'sem câmeras',
        tags: [tag('ver', true), ...Object.entries(PERMISSIONS).filter(([key]) => group.permissions[key]).map(([, label]) => tag(label, true))],
        onEdit: () => editGroup(group),
        onRemove: async () =>
          (await sure(`Apagar o grupo ${group.name}?`, 'As pessoas dele deixam de ver as câmeras do grupo.')) &&
          attempt(() => call(`/api/groups/${group.id}`, 'DELETE'), 'Grupo apagado.'),
      }),
    ),
    ...(groups.length ? [] : [empty('Nenhum grupo ainda. Crie o primeiro abaixo.')]),
  );
  $('users').replaceChildren(
    ...users.map(user =>
      row({
        title: user.username,
        initial: user.username.slice(0, 1),
        tags:
          user.role === 'admin'
            ? [tag('administrador', true)]
            : user.groupIds.length
              ? user.groupIds.map(id => tag(nameOf(groups, id)))
              : [tag('sem grupo: não vê nada')],
        onEdit: () => editUser(user),
        onRemove: async () =>
          (await sure(`Apagar o acesso de ${user.username}?`, 'A pessoa não consegue mais entrar.')) &&
          attempt(() => call(`/api/users/${user.id}`, 'DELETE'), 'Acesso apagado.'),
      }),
    ),
  );
  editGroup(editingGroup && groups.find(g => g.id === editingGroup.id));
  editUser(editingUser && users.find(u => u.id === editingUser.id));
}

function editGroup(group) {
  editingGroup = group ?? null;
  const form = $('group-form');
  form.elements.name.value = group?.name ?? '';
  for (const key of Object.keys(PERMISSIONS)) form.elements[key].checked = group ? group.permissions[key] : key === 'listen';
  checks($('group-cameras'), cameras, group?.cameraIds ?? []);
  $('group-save').textContent = group ? 'Salvar grupo' : 'Criar grupo';
  $('group-cancel').hidden = !group;
}

function editUser(user) {
  editingUser = user ?? null;
  const form = $('user-form');
  form.elements.username.value = user?.username ?? '';
  form.elements.username.disabled = !!user;
  form.elements.password.value = '';
  form.elements.password.placeholder = user ? 'vazio mantém a senha atual' : '8 caracteres ou mais';
  form.elements.admin.checked = user?.role === 'admin';
  checks($('user-groups'), groups, user?.groupIds ?? []);
  $('user-save').textContent = user ? 'Salvar pessoa' : 'Adicionar pessoa';
  $('user-cancel').hidden = !user;
}

$('group-form').onsubmit = event => {
  event.preventDefault();
  const form = event.target;
  const body = {
    name: form.elements.name.value,
    cameraIds: chosen($('group-cameras')),
    permissions: Object.fromEntries(Object.keys(PERMISSIONS).map(key => [key, form.elements[key].checked])),
  };
  const id = editingGroup?.id;
  editingGroup = null;
  busy($('group-save'), () => attempt(() => (id ? call(`/api/groups/${id}`, 'PUT', body) : call('/api/groups', 'POST', body)), 'Grupo salvo.'));
};
$('user-form').onsubmit = event => {
  event.preventDefault();
  const form = event.target;
  const body = {
    username: form.elements.username.value,
    password: form.elements.password.value || undefined,
    role: form.elements.admin.checked ? 'admin' : 'member',
    groupIds: chosen($('user-groups')),
  };
  const id = editingUser?.id;
  editingUser = null;
  busy($('user-save'), () => attempt(() => (id ? call(`/api/users/${id}`, 'PATCH', body) : call('/api/users', 'POST', body)), 'Pessoa salva.'));
};
$('group-cancel').onclick = () => editGroup(null);
$('user-cancel').onclick = () => editUser(null);
addEventListener('camapp:view', event => event.detail === 'people' && attempt(async () => {}));
