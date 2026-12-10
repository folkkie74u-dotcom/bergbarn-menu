// Bergbarn admin: switch menu items and sauces between "มี" (available) and "หมด" (sold out today).
// The PIN is checked by the server (worker/index.js). It is remembered on this phone only.

const PIN_KEY = 'bergbarn-admin-pin';
const REFRESH_MS = 20000;

const $ = (id) => document.getElementById(id);
const state = { pin: null, menu: null, sheet: null, soldOut: new Set(), busy: new Set() };
const SHEET_LINK = 'https://docs.google.com/spreadsheets/d/1eYKS3bCKsiLtueGmbxGxVr7TM6X7v7duPoHRgAcl2j4/edit';

// ---------- storage (may be blocked in private mode) ----------
const store = {
  get: () => {
    try { return localStorage.getItem(PIN_KEY); } catch { return null; }
  },
  set: (v) => {
    try { localStorage.setItem(PIN_KEY, v); } catch { /* remembered for this visit only */ }
  },
  clear: () => {
    try { localStorage.removeItem(PIN_KEY); } catch { /* nothing to clear */ }
  },
};

// ---------- helpers ----------
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

let toastTimer;
function toast(text, bad = false) {
  const box = $('toast');
  box.textContent = text;
  box.classList.toggle('bad', bad);
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 2600);
}

const ERRORS = {
  'wrong-pin': 'PIN ไม่ถูกต้อง',
  'too-many-tries': 'ใส่ PIN ผิดหลายครั้ง รอ 15 นาทีแล้วลองใหม่',
  'pin-not-set': 'ยังไม่ได้ตั้ง PIN ใน Cloudflare (ดูขั้นตอนในแชท)',
  'unknown-id': 'ไม่พบเมนูนี้ ลองรีเฟรชหน้า',
};
const errorText = (code) => ERRORS[code] || 'เชื่อมต่อไม่สำเร็จ ลองใหม่อีกครั้ง';

async function api(path, { method = 'GET', body, pin } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (pin) headers.Authorization = `Bearer ${pin}`;
  const response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  let data = {};
  try { data = await response.json(); } catch { /* not JSON */ }
  if (!response.ok) throw Object.assign(new Error(data.error || `HTTP ${response.status}`), { code: data.error });
  return data;
}

const bySort = (list) => [...(list ?? [])].sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
const nameOf = (entry) => entry?.name?.th || entry?.name?.en || entry?.id;

// ---------- screens ----------
function showLogin(message = '') {
  $('loading').hidden = true;
  $('panel').hidden = true;
  $('login').hidden = false;
  $('login-msg').textContent = message;
  $('pin').value = '';
  $('pin').focus();
}

function showPanel() {
  $('loading').hidden = true;
  $('login').hidden = true;
  $('panel').hidden = false;
  render();
}

function applyStatus(status) {
  state.soldOut = new Set(status.soldOut ?? []);
  $('updated').textContent = status.updatedAt
    ? `อัปเดตล่าสุด ${new Date(status.updatedAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`
    : '';
}

function row(entry) {
  const off = entry.available === false; // set to หมด in the Google Sheet (or menu.json)
  const soldOut = off || state.soldOut.has(entry.id);
  const busy = state.busy.has(entry.id);
  return el(
    'li',
    { class: soldOut ? 'row is-out' : 'row' },
    el('div', { class: 'row-name' },
      el('span', null, nameOf(entry)),
      off && el('small', null, 'ตั้งเป็น หมด ไว้ใน Google Sheet'),
    ),
    el(
      'button',
      {
        type: 'button',
        class: soldOut ? 'switch out' : 'switch in',
        'aria-pressed': String(soldOut),
        disabled: off || busy ? 'disabled' : null,
        onclick: () => toggle(entry, !soldOut),
      },
      busy ? '…' : soldOut ? 'หมด' : 'มี',
    ),
  );
}

const timeText = (ms) => new Date(ms).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });

// Tells the owner whether the Google Sheet was read, and what to fix if not.
function renderSheet() {
  const box = $('sheet');
  box.textContent = '';
  const sheet = state.sheet;
  if (!sheet || sheet.disabled) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.className = sheet.ok ? 'card sheet ok' : 'card sheet bad';
  const issues = sheet.ok ? sheet.warnings ?? [] : sheet.errors ?? [];
  box.append(
    el('h2', null, sheet.ok ? 'Google Sheet: ใช้งานได้' : 'Google Sheet: มีจุดที่ต้องแก้'),
    el('p', { class: 'muted' },
      sheet.ok
        ? `อ่านล่าสุด ${timeText(sheet.checkedAt)} น. แก้ราคาใน Sheet แล้วรอประมาณ 1–2 นาที`
        : sheet.lastGoodAt
          ? `หน้าเมนูยังใช้ข้อมูลชุดที่ถูกต้องล่าสุด (${timeText(sheet.lastGoodAt)} น.) จนกว่าจะแก้`
          : 'หน้าเมนูใช้ข้อมูลสำรองจากไฟล์ menu.json จนกว่าจะแก้'),
    issues.length > 0 &&
      el('ul', { class: 'issues' }, issues.map((i) => el('li', null, i.row ? `แท็บ ${i.tab} แถว ${i.row}: ${i.message}` : i.message))),
    el('a', { class: 'sheet-link', href: SHEET_LINK, target: '_blank', rel: 'noopener' }, 'เปิด Google Sheet ↗'),
  );
}

function render() {
  renderSheet();
  const { menu } = state;
  const sections = [
    {
      title: 'เมนู',
      // Same order as the menu page: by category, then by sortOrder inside it.
      entries: bySort(menu.categories).flatMap((c) => bySort((menu.items ?? []).filter((i) => i.category === c.id))),
    },
    ...(menu.modifierGroups ?? []).map((g) => ({ title: g.name?.th || g.id, entries: bySort(g.options) })),
  ];
  const box = $('groups');
  box.textContent = '';
  for (const section of sections) {
    if (section.entries.length === 0) continue;
    box.append(el('section', { class: 'card' }, el('h2', null, section.title), el('ul', { class: 'rows' }, section.entries.map(row))));
  }
}

// ---------- actions ----------
async function toggle(entry, soldOut) {
  state.busy.add(entry.id);
  render();
  try {
    applyStatus(await api('/api/status', { method: 'POST', pin: state.pin, body: { id: entry.id, soldOut } }));
    toast(soldOut ? `${nameOf(entry)} → หมด` : `${nameOf(entry)} → มี`);
  } catch (error) {
    if (error.code === 'wrong-pin') { store.clear(); state.pin = null; showLogin(errorText(error.code)); return; }
    toast(errorText(error.code), true);
  } finally {
    state.busy.delete(entry.id);
    if (state.pin) render();
  }
}

async function resetAll() {
  if (!confirm('ตั้งทุกเมนูและซอสเป็น "มี" ใช่ไหม')) return;
  try {
    applyStatus(await api('/api/status', { method: 'POST', pin: state.pin, body: { reset: true } }));
    render();
    toast('ทุกอย่างเป็น "มี" แล้ว');
  } catch (error) {
    toast(errorText(error.code), true);
  }
}

// Menu from the Google Sheet (through /api/menu); data/menu.json if that fails.
async function loadMenu() {
  try {
    const data = await api('/api/menu');
    state.sheet = data.sheet ?? null;
    if (data.menu?.items) {
      state.menu = data.menu;
      return;
    }
  } catch { /* fall back to the file */ }
  const response = await fetch('/data/menu.json', { cache: 'no-cache' });
  state.menu = await response.json();
}

async function refresh() {
  if (!state.pin || document.hidden || state.busy.size > 0) return;
  try {
    await loadMenu();
    applyStatus(await api('/api/status'));
    render();
  } catch { /* try again next round */ }
}

async function login(pin) {
  $('login-btn').disabled = true;
  try {
    await api('/api/check', { method: 'POST', pin });
    state.pin = pin;
    store.set(pin);
    applyStatus(await api('/api/status'));
  } catch (error) {
    if (error.code !== 'too-many-tries') store.clear();
    showLogin(errorText(error.code));
    return;
  } finally {
    $('login-btn').disabled = false;
  }
  showPanel();
}

async function start() {
  try {
    await loadMenu();
  } catch {
    $('loading').textContent = 'โหลดเมนูไม่สำเร็จ ลองรีเฟรชหน้า';
    return;
  }
  const saved = store.get();
  if (saved) await login(saved);
  else showLogin();
}

$('login').addEventListener('submit', (event) => {
  event.preventDefault();
  const pin = $('pin').value.trim();
  if (pin) login(pin);
});
$('logout').addEventListener('click', () => { store.clear(); state.pin = null; showLogin(); });
$('reset').addEventListener('click', resetAll);
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, REFRESH_MS);
start();
