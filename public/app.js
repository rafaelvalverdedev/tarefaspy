'use strict';

const $ = (sel, el = document) => el.querySelector(sel);
const DAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const state = { today: null, tasks: [], editing: null, view: 'hoje' };

// ------------------------------------------------------------ utilidades
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(c));
  }
  return el;
}

const CHECK_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

function checkIcon() {
  const span = document.createElement('span');
  span.className = 'box';
  span.innerHTML = CHECK_SVG; // conteúdo fixo, sem dados do usuário
  return span;
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

const token = {
  get: () => localStorage.getItem('token') || '',
  set: (v) => localStorage.setItem('token', v),
  clear: () => localStorage.removeItem('token'),
};

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token.get() },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    showGate('Senha incorreta.');
    throw new Error('Não autorizado');
  }
  if (!res.ok) {
    let msg = 'Erro ' + res.status;
    try {
      const j = await res.json();
      if (typeof j.detail === 'string') msg = j.detail;
      else if (Array.isArray(j.detail) && j.detail[0]?.msg) msg = j.detail[0].msg.replace(/^Value error, /, '');
    } catch (_) {}
    throw new Error(msg);
  }
  return res.json();
}

const hm = (t) => (t ? t.slice(0, 5) : '');

function parseDay(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function daysLabel(days) {
  if (days.length === 7) return 'Todos os dias';
  if (days.join() === '1,2,3,4,5') return 'Segunda a sexta';
  if (days.join() === '0,6') return 'Fim de semana';
  return days.map((d) => DAY_SHORT[d]).join(', ');
}

// ------------------------------------------------------------ navegação
function showGate(msg = '') {
  $('#shell').hidden = true;
  $('#gate').hidden = false;
  $('#gateError').textContent = msg;
  $('#gateToken').value = '';
  $('#gateToken').focus();
}

function showView(name) {
  state.view = name;
  for (const v of ['hoje', 'tarefas', 'notas']) $('#view-' + v).hidden = v !== name;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  window.scrollTo(0, 0);
  if (name === 'hoje') loadToday();
  if (name === 'tarefas') {
    loadTasks();
    renderPushCard();
  }
  if (name === 'notas') loadNotes();
}

// ------------------------------------------------------------ HOJE
async function loadToday() {
  try {
    state.today = await api('/today');
    renderToday();
  } catch (e) {
    if (e.message !== 'Não autorizado') toast('Não foi possível carregar. ' + e.message);
  }
}

function renderToday() {
  const { day, tasks, note } = state.today;
  const dt = parseDay(day);
  $('#dateWeekday').textContent = dt.toLocaleDateString('pt-BR', { weekday: 'long' });
  $('#dateRest').textContent = dt.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' });

  const done = tasks.filter((t) => t.done).length;
  $('#segments').replaceChildren(...tasks.map((t) => h('i', { class: t.done ? 'on' : '' })));
  $('#progressText').textContent = tasks.length
    ? done === tasks.length
      ? 'Tudo feito por hoje.'
      : `${done} de ${tasks.length} feitas`
    : '';

  $('#todayEmpty').hidden = tasks.length > 0;
  $('#todayList').replaceChildren(
    ...tasks.map((t) =>
      h(
        'li',
        {},
        h(
          'button',
          {
            class: 'task' + (t.done ? ' done' : ''),
            type: 'button',
            role: 'checkbox',
            'aria-checked': String(t.done),
            onclick: () => toggleTask(t),
          },
          checkIcon(),
          h('span', { class: 'task-title' }, t.title),
          t.remind_time ? h('span', { class: 'time' }, hm(t.remind_time)) : null
        )
      )
    )
  );

  const ta = $('#noteText');
  if (document.activeElement !== ta) ta.value = note;
}

async function toggleTask(t) {
  t.done = !t.done; // atualiza na hora; desfaz se der erro
  renderToday();
  try {
    const r = await api(`/tasks/${t.id}/toggle`, { method: 'POST' });
    t.done = r.done;
  } catch (e) {
    t.done = !t.done;
    toast('Não foi possível salvar. ' + e.message);
  }
  renderToday();
}

let noteTimer;
function onNoteInput() {
  $('#noteStatus').textContent = 'Salvando…';
  clearTimeout(noteTimer);
  noteTimer = setTimeout(saveNote, 700);
}

async function saveNote() {
  try {
    await api('/today/note', { method: 'PUT', body: { content: $('#noteText').value } });
    $('#noteStatus').textContent = 'Salvo';
  } catch (e) {
    $('#noteStatus').textContent = 'Não foi possível salvar. Tente de novo.';
  }
}

// ------------------------------------------------------------ TAREFAS
async function loadTasks() {
  try {
    state.tasks = await api('/tasks');
    renderTasks();
  } catch (e) {
    if (e.message !== 'Não autorizado') toast('Não foi possível carregar. ' + e.message);
  }
}

function renderTasks() {
  $('#allEmpty').hidden = state.tasks.length > 0;
  $('#allTasks').replaceChildren(
    ...state.tasks.map((t) =>
      h(
        'li',
        {},
        h(
          'button',
          { class: 'task' + (t.active ? '' : ' off'), type: 'button', onclick: () => openDialog(t) },
          h(
            'span',
            { class: 'task-title' },
            t.title,
            h('span', { class: 'task-sub' }, daysLabel(t.days_of_week) + (t.active ? '' : ' · pausada'))
          ),
          t.remind_time ? h('span', { class: 'time' }, hm(t.remind_time)) : null
        )
      )
    )
  );
}

// ---- janela de cadastro
let selectedDays = new Set();

function renderChips() {
  $('#dayChips').replaceChildren(
    ...DAY_SHORT.map((label, i) =>
      h(
        'button',
        {
          class: 'chip',
          type: 'button',
          'aria-pressed': String(selectedDays.has(i)),
          onclick: () => {
            selectedDays.has(i) ? selectedDays.delete(i) : selectedDays.add(i);
            renderChips();
          },
        },
        label
      )
    )
  );
}

function openDialog(task) {
  state.editing = task || null;
  $('#dialogTitle').textContent = task ? 'Editar tarefa' : 'Nova tarefa';
  $('#fTitle').value = task ? task.title : '';
  $('#fTime').value = task ? hm(task.remind_time) : '';
  $('#fActive').checked = task ? task.active : true;
  $('#deleteTask').hidden = !task;
  $('#formError').textContent = '';
  selectedDays = new Set(task ? task.days_of_week : [0, 1, 2, 3, 4, 5, 6]);
  renderChips();
  $('#taskDialog').showModal();
  if (!task) $('#fTitle').focus();
}

async function submitTask(ev) {
  ev.preventDefault();
  if (selectedDays.size === 0) {
    $('#formError').textContent = 'Escolha pelo menos um dia da semana.';
    return;
  }
  const body = {
    title: $('#fTitle').value,
    days_of_week: [...selectedDays].sort(),
    remind_time: $('#fTime').value || null,
    active: $('#fActive').checked,
  };
  try {
    if (state.editing) await api('/tasks/' + state.editing.id, { method: 'PUT', body });
    else await api('/tasks', { method: 'POST', body });
    $('#taskDialog').close();
    toast('Tarefa salva');
    loadTasks();
  } catch (e) {
    $('#formError').textContent = e.message;
  }
}

async function removeTask() {
  if (!state.editing) return;
  if (!confirm(`Excluir "${state.editing.title}"? O histórico dela também some.`)) return;
  try {
    await api('/tasks/' + state.editing.id, { method: 'DELETE' });
    $('#taskDialog').close();
    toast('Tarefa excluída');
    loadTasks();
  } catch (e) {
    $('#formError').textContent = e.message;
  }
}

function applyPreset(name) {
  selectedDays = new Set({ all: [0, 1, 2, 3, 4, 5, 6], week: [1, 2, 3, 4, 5], weekend: [0, 6] }[name]);
  renderChips();
}

// ------------------------------------------------------------ ANOTAÇÕES
async function loadNotes() {
  try {
    const notes = await api('/notes');
    $('#notesEmpty').hidden = notes.length > 0;
    $('#notesList').replaceChildren(
      ...notes.map((n) =>
        h(
          'li',
          {},
          h(
            'h2',
            {},
            parseDay(n.day).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
          ),
          h('p', {}, n.content)
        )
      )
    );
  } catch (e) {
    if (e.message !== 'Não autorizado') toast('Não foi possível carregar. ' + e.message);
  }
}

// ------------------------------------------------------------ LEMBRETES (push)
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function urlB64ToUint8Array(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function currentSubscription() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Permissão negada. Libere as notificações nas configurações do aparelho.');
  const cfg = await (await fetch('/api/config')).json();
  if (!cfg.vapid_public_key) throw new Error('Servidor sem chave VAPID configurada.');
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlB64ToUint8Array(cfg.vapid_public_key),
  });
  await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
}

async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
  await sub.unsubscribe();
}

async function renderPushCard() {
  const card = $('#pushCard');
  const title = h('h2', {}, 'Lembretes neste aparelho');

  if (!pushSupported) {
    const msg =
      isIOS && !isStandalone
        ? 'No iPhone, toque em Compartilhar, depois em “Adicionar à Tela de Início”, e abra o app pelo ícone novo. Só assim dá para ativar os lembretes.'
        : 'Este navegador não aceita lembretes. Tente o Chrome no Android ou instale o app na tela de início.';
    card.replaceChildren(title, h('p', {}, msg));
    return;
  }

  const sub = await currentSubscription();
  const active = Notification.permission === 'granted' && !!sub;

  const buttons = active
    ? [
        h('button', { class: 'btn small', type: 'button', onclick: sendTest }, 'Enviar teste'),
        h('button', { class: 'btn small', type: 'button', onclick: turnOff }, 'Desativar'),
      ]
    : [h('button', { class: 'btn primary small', type: 'button', onclick: turnOn }, 'Ativar lembretes')];

  card.replaceChildren(
    title,
    h('p', {}, active ? 'Ativados. Você recebe o aviso no horário de cada tarefa.' : 'Desativados neste aparelho.'),
    h('div', { class: 'push-actions' }, buttons)
  );
}

async function turnOn() {
  try {
    await enablePush();
    toast('Lembretes ativados');
  } catch (e) {
    toast(e.message);
  }
  renderPushCard();
}

async function turnOff() {
  try {
    await disablePush();
    toast('Lembretes desativados');
  } catch (e) {
    toast(e.message);
  }
  renderPushCard();
}

async function sendTest() {
  try {
    const r = await api('/push/test', { method: 'POST' });
    toast(r.sent ? 'Teste enviado' : 'Não foi possível enviar o teste');
  } catch (e) {
    toast(e.message);
  }
}

// ------------------------------------------------------------ início
async function start() {
  $('#gate').hidden = true;
  $('#shell').hidden = false;
  showView('hoje');
}

function init() {
  $('#gateForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    token.set($('#gateToken').value.trim());
    try {
      await api('/tasks'); // testa a senha
      start();
    } catch (e) {
      if (e.message !== 'Não autorizado') $('#gateError').textContent = e.message;
    }
  });

  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
  $('#newTask').addEventListener('click', () => openDialog(null));
  $('#taskForm').addEventListener('submit', submitTask);
  $('#cancelTask').addEventListener('click', () => $('#taskDialog').close());
  $('#deleteTask').addEventListener('click', removeTask);
  $('#clearTime').addEventListener('click', () => ($('#fTime').value = ''));
  document.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => applyPreset(b.dataset.preset)));
  $('#noteText').addEventListener('input', onNoteInput);
  $('#logout').addEventListener('click', () => {
    token.clear();
    showGate();
  });

  // Ao voltar para o app (ou na virada do dia), recarrega a lista de hoje.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.view === 'hoje' && token.get()) loadToday();
  });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

  if (token.get()) start();
  else showGate();
}

init();
