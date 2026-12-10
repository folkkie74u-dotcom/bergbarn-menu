// Bergbarn menu page.
// Renders data/menu.json and data/ui-text.json. Every visible string comes from
// those two files; the only fixed text (the load-error message) lives in index.html.
// Keys starting with "_" are notes for humans: they are never read here.

const DATA_FILES = ['data/menu.json', 'data/ui-text.json'];
const HTML_LANG = { th: 'th', en: 'en', zh: 'zh-Hans' }; // data key -> <html lang>
const STORAGE_KEY = 'bergbarn-lang';
const SAUCE_GROUP = 'sauce'; // items with this modifier group are served with rice
const SHOP_FIELDS = ['hours', 'mapUrl', 'facebook', 'instagram', 'line', 'phone'];
const CURRENCY_SIGN = '฿';
const SVG_NS = 'http://www.w3.org/2000/svg';

const state = { menu: null, staticMenu: null, ui: null, lang: null, groups: new Map(), liveSoldOut: new Set(), liveKey: '' };
// Live data: menu from the Google Sheet + "sold out today" switches from /admin.
// If it cannot be read (offline, local preview), data/menu.json is used.
const LIVE_URL = '/api/menu';
const LIVE_REFRESH_MS = 30000;
const NO_SAUCE_ID = 'no-sauce';

const $ = (id) => document.getElementById(id);

// Sold out = switched off for good in menu.json, or marked sold out today on /admin.
const isOut = (entry) => entry.available === false || state.liveSoldOut.has(entry.id);

// ---------- Small DOM helpers (text is always set as text, never parsed as HTML) ----------

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value);
  }
  el.append(...children.flat(Infinity).filter((child) => child != null && child !== false && child !== ''));
  return el;
}

function icon(name, className = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `icon ${className}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function fill(el, ...children) {
  el.textContent = '';
  el.append(...children.flat(Infinity).filter(Boolean));
}

// ---------- Text lookup ----------

// A translated field such as { th, en, zh }. Falls back to the fallback language
// so a missing translation never leaves a hole on the page.
function tr(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  return value[state.lang] || value[state.ui.fallbackLanguage] || '';
}

// Like tr() but without fallback: for optional fields that are empty on purpose.
function own(value) {
  return value && typeof value === 'object' ? String(value[state.lang] ?? '').trim() : '';
}

const t = (key) => tr(state.ui.text?.[key]);

// Thai has no spaces between words, so browsers may break a line in the middle
// of a phrase (e.g. "ข้าว|ซอย"). In Thai, a space marks a phrase break: keep each
// phrase together and wrap only at spaces. Other languages wrap normally.
function phrases(text) {
  if (state.lang !== 'th' || !/\s/.test(text.trim())) return text;
  return text
    .trim()
    .split(/\s+/)
    .flatMap((part, index) => [index > 0 && ' ', h('span', { class: 'phrase' }, part)]);
}

const formatAmount = (amount) => Number(amount).toLocaleString('en-US');

const bySortOrder = (list) =>
  [...(list ?? [])].sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));

// ---------- Language choice ----------

const languageCodes = () => (state.ui.languages ?? []).map((lang) => lang.code);

function matchLanguage(tag) {
  if (typeof tag !== 'string' || !tag) return null;
  const base = tag.trim().toLowerCase().split(/[-_]/)[0];
  return languageCodes().find((code) => code.toLowerCase() === base) ?? null;
}

function readSavedLanguage() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage blocked (private mode, in-app browsers)
  }
}

function saveLanguage(lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Not saved; the choice still applies to this visit.
  }
}

// Order: ?lang= in the URL, then the visitor's earlier choice, then a fixed
// defaultLanguage if the owner set one ("auto" skips it), then the browser's
// languages, then fallbackLanguage.
function chooseLanguage() {
  const browser = navigator.languages?.length ? navigator.languages : [navigator.language];
  const candidates = [
    new URLSearchParams(location.search).get('lang'),
    readSavedLanguage(),
    state.ui.defaultLanguage,
    ...browser,
    state.ui.fallbackLanguage,
  ];
  for (const candidate of candidates) {
    const match = matchLanguage(candidate);
    if (match) return match;
  }
  return languageCodes()[0] ?? 'en';
}

function setLanguage(lang) {
  if (lang === state.lang) return;
  const anchor = captureScrollAnchor();
  state.lang = lang;
  saveLanguage(lang);

  // A ?lang= in the address wins on reload, so keep it in step with the choice.
  const url = new URL(location.href);
  if (url.searchParams.has('lang')) {
    url.searchParams.set('lang', lang);
    history.replaceState(history.state, '', url);
  }

  render();
  restoreScrollAnchor(anchor);
}

// Text length changes between languages; keep the block the visitor was
// looking at in the same place on screen.
function captureScrollAnchor() {
  if (window.scrollY < 1) return null;
  const barBottom = $('lang-bar').getBoundingClientRect().bottom;
  for (const el of document.querySelectorAll('[data-anchor]')) {
    const { top, bottom } = el.getBoundingClientRect();
    if (bottom > barBottom) return { id: el.dataset.anchor, top };
  }
  return null;
}

function restoreScrollAnchor(anchor) {
  if (!anchor) return;
  for (const el of document.querySelectorAll('[data-anchor]')) {
    if (el.dataset.anchor === anchor.id) {
      window.scrollBy(0, el.getBoundingClientRect().top - anchor.top);
      return;
    }
  }
}

// ---------- Rendering ----------

function renderLanguageBar() {
  fill(
    $('lang-switch'),
    (state.ui.languages ?? []).map(({ code, label }) =>
      h(
        'button',
        {
          type: 'button',
          class: 'lang-btn',
          lang: HTML_LANG[code] ?? code,
          'data-lang': code,
          'aria-pressed': 'false',
          onclick: () => setLanguage(code),
        },
        label,
      ),
    ),
  );
  $('lang-bar').hidden = false;
}

function updateLanguageBar() {
  const bar = $('lang-switch');
  bar.setAttribute('aria-label', t('language'));
  for (const button of bar.children) {
    button.setAttribute('aria-pressed', String(button.dataset.lang === state.lang));
  }
}

function priceTag(amount, className, prefix = '', from = false) {
  const shown = `${prefix}${formatAmount(amount)}${CURRENCY_SIGN}`;
  const label = from ? t('priceFrom') : '';
  return h(
    'span',
    { class: label ? `${className} has-from` : className },
    icon('burst', 'burst'),
    h('span', { class: 'sr-only' }, `${label ? `${label} ` : ''}${prefix}${formatAmount(amount)} ${t('currency')}`),
    h(
      'span',
      { class: 'price-text', 'aria-hidden': 'true', 'data-len': String(shown.length) },
      label && h('span', { class: 'price-from' }, label),
      shown,
    ),
  );
}

function renderHero() {
  const { shop } = state.menu;
  const parts = tr(shop.tagline)
    .split('·')
    .map((part) => part.trim())
    .filter(Boolean);
  // Each part is a small pill: wraps neatly on narrow phones, no dangling separators.
  const tagline = parts.map((part) => h('li', { class: 'tagline-part' }, part));
  return h(
    'header',
    { class: 'hero', 'data-anchor': 'hero' },
    h('h1', { class: 'hero-name' }, shop.name),
    tagline.length > 0 && h('ul', { class: 'hero-tagline' }, tagline),
  );
}

function renderPayNotice() {
  return h(
    'div',
    { class: 'pay', role: 'note', 'data-anchor': 'pay' },
    h('span', { class: 'pay-icon' }, icon('counter')),
    h(
      'div',
      { class: 'pay-text' },
      h('p', { class: 'pay-title' }, t('payAtCounter')),
      h('p', { class: 'pay-hint' }, phrases(t('orderHint'))),
    ),
  );
}

// Lists everything marked sold out, right under the pay notice, so customers
// see it before they scroll. Hidden when nothing is sold out.
function renderSoldOutNotice() {
  const items = bySortOrder(state.menu.items).filter(isOut);
  const options = [...state.groups.values()].flatMap((group) =>
    bySortOrder(group.options).filter(isOut),
  );
  const names = [...items, ...options].map((entry) => tr(entry.name)).filter(Boolean);
  if (names.length === 0) return null;
  return h(
    'div',
    { class: 'soldout-notice', role: 'status', 'data-anchor': 'soldout' },
    h('p', { class: 'soldout-title' }, t('soldOutToday')),
    h('ul', { class: 'soldout-list' }, names.map((name) => h('li', null, name))),
  );
}

// True when every sauce except "no sauce" is sold out or switched off.
function allSaucesOut() {
  const options = state.groups.get(SAUCE_GROUP)?.options ?? [];
  const sauces = options.filter((option) => option.id !== NO_SAUCE_ID);
  return sauces.length > 0 && sauces.every(isOut);
}

function renderItem(item) {
  const name = tr(item.name);
  const subtitle = own(item.subtitle);
  const description = tr(item.description);
  const soldOut = isOut(item);
  const groupIds = (item.modifierGroups ?? []).filter((id) => state.groups.has(id));

  const body = h(
    'div',
    { class: 'item-body' },
    h('h3', { class: 'item-name' }, name, soldOut && h('span', { class: 'sr-only' }, ` (${t('soldOut')})`)),
    subtitle && h('p', { class: 'item-subtitle' }, subtitle),
    description && h('p', { class: 'item-desc' }, phrases(description)),
    groupIds.includes(SAUCE_GROUP) && h('p', { class: 'item-rice' }, icon('bowl'), t('servedWithRice')),
    !soldOut && groupIds.includes(SAUCE_GROUP) && allSaucesOut() && h('p', { class: 'item-warn' }, phrases(t('saucesSoldOut'))),
    groupIds.map((id) =>
      h('a', { class: 'item-link', href: `#group-${id}` }, icon('down'), tr(state.groups.get(id).name)),
    ),
  );

  const picture = item.image
    ? h('img', { src: item.image, alt: name, loading: 'lazy', decoding: 'async', width: '272', height: '272' })
    : icon('plate', 'plate');

  const media = h(
    'div',
    { class: 'item-media' },
    h('div', { class: 'frame' }, picture),
    soldOut && h('span', { class: 'stamp', 'aria-hidden': 'true' }, t('soldOut')),
    priceTag(item.price, 'price', '', item.priceFrom === true),
  );

  return h(
    'li',
    { class: soldOut ? 'item is-soldout' : 'item', id: `item-${item.id}`, 'data-anchor': `item-${item.id}` },
    body,
    media,
  );
}

function renderCategories() {
  const items = state.menu.items ?? [];
  return bySortOrder(state.menu.categories).map((category) => {
    const categoryItems = bySortOrder(items.filter((item) => item.category === category.id));
    if (categoryItems.length === 0) return null;
    const titleId = `category-${category.id}`;
    return h(
      'section',
      { class: 'section', 'aria-labelledby': titleId },
      h('h2', { class: 'section-title', id: titleId, 'data-anchor': titleId }, tr(category.name)),
      h('ul', { class: 'items' }, categoryItems.map(renderItem)),
    );
  });
}

function renderOption(option) {
  const soldOut = isOut(option);
  const level = Math.min(3, Math.max(0, Math.trunc(Number(option.spiceLevel)) || 0));
  const hasSpice = typeof option.spiceLevel === 'number';

  const body = h(
    'div',
    { class: 'option-body' },
    h(
      'div',
      { class: 'option-head' },
      h('h3', { class: 'option-name' }, tr(option.name)),
      option.signature === true &&
        h('span', { class: 'badge badge-signature' }, icon('star'), t('houseSignature')),
      soldOut && h('span', { class: 'badge badge-soldout' }, t('soldOut')),
    ),
    h('p', { class: 'option-desc' }, phrases(tr(option.description))),
    hasSpice &&
      h(
        'p',
        { class: 'spice' },
        level > 0 && h('span', { class: 'chilis', 'aria-hidden': 'true' }, Array.from({ length: level }, () => icon('chili'))),
        h('span', null, t(`spice${level}`)),
      ),
  );

  return h(
    'li',
    { class: soldOut ? 'option is-soldout' : 'option', 'data-anchor': `option-${option.id}` },
    body,
    option.priceDelta > 0 && priceTag(option.priceDelta, 'option-price', '+'),
  );
}

function renderModifierGroups() {
  const used = new Set((state.menu.items ?? []).flatMap((item) => item.modifierGroups ?? []));
  return [...state.groups.values()]
    .filter((group) => used.has(group.id))
    .map((group) => {
      const options = bySortOrder(group.options);
      if (options.length === 0) return null;
      const id = `group-${group.id}`;
      return h(
        'section',
        { class: 'panel', id, 'aria-labelledby': `${id}-title`, 'data-anchor': id },
        h('h2', { class: 'panel-title', id: `${id}-title` }, tr(group.name)),
        h('ul', { class: 'options' }, options.map(renderOption)),
      );
    });
}

// Only http(s) links are used, so a typo can never become a script link.
function webUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

const handle = (value) => encodeURIComponent(value.replace(/^@/, ''));

function shopLink(field, value) {
  switch (field) {
    case 'mapUrl':
      return webUrl(value);
    case 'facebook':
      return webUrl(value) ?? `https://www.facebook.com/${handle(value)}`;
    case 'instagram':
      return webUrl(value) ?? `https://www.instagram.com/${handle(value)}/`;
    case 'line':
      return (
        webUrl(value) ??
        (value.startsWith('@')
          ? `https://line.me/R/ti/p/${encodeURIComponent(value)}`
          : `https://line.me/ti/p/~${encodeURIComponent(value)}`)
      );
    case 'phone': {
      const digits = value.replace(/[^\d+]/g, '');
      return digits ? `tel:${digits}` : null;
    }
    default:
      return null;
  }
}

const SHOP_ICONS = { hours: 'clock', mapUrl: 'pin', facebook: 'facebook', instagram: 'instagram', line: 'line', phone: 'phone' };
const SHOP_LABELS = { hours: 'hours', mapUrl: 'map', facebook: 'facebook', instagram: 'instagram', line: 'line', phone: 'phone' };

function renderShopEntry(field) {
  const raw = state.menu.shop[field];
  const value = (typeof raw === 'string' ? raw : tr(raw)).trim();
  if (!value) return null;

  const label = t(SHOP_LABELS[field]);
  if (field === 'hours') {
    return h('span', { class: 'footer-entry' }, icon(SHOP_ICONS[field]), h('span', { class: 'footer-label' }, label), value);
  }

  const href = shopLink(field, value);
  if (!href) return null;
  const text = field === 'phone' ? [label, ' ', value] : label;
  const external = !href.startsWith('tel:');
  return h(
    'a',
    {
      class: 'footer-entry',
      href,
      target: external ? '_blank' : null,
      rel: external ? 'noopener noreferrer' : null,
    },
    icon(SHOP_ICONS[field]),
    text,
  );
}

function renderFooter() {
  const entries = SHOP_FIELDS.map(renderShopEntry).filter(Boolean);
  return [
    h('p', { class: 'footer-name' }, state.menu.shop.name),
    entries.length > 0 && h('ul', { class: 'footer-links' }, entries.map((entry) => h('li', null, entry))),
    h('p', { class: 'footer-pay' }, t('payAtCounter')),
  ];
}

// Redraws everything that depends on the language.
function render() {
  const { shop } = state.menu;
  document.documentElement.lang = HTML_LANG[state.lang] ?? state.lang;
  document.title = t('pageTitle').split('{shop}').join(shop.name) || shop.name;
  updateLanguageBar();
  fill($('page'), renderHero(), renderPayNotice(), renderSoldOutNotice(), renderCategories(), renderModifierGroups());
  fill($('footer'), renderFooter());
}

// ---------- Theme extras ----------

// Fonts and the phone's address-bar color are set in css/theme.css, so the
// owner changes the theme in one file.
function applyTheme() {
  const style = getComputedStyle(document.documentElement);
  const fontSource = style.getPropertyValue('--font-source').trim().replace(/^(["'])(.*)\1$/, '$2');
  if (fontSource.startsWith('https://')) {
    document.head.append(h('link', { rel: 'stylesheet', href: fontSource }));
  }
  const barColor = style.getPropertyValue('--color-primary').trim();
  if (barColor) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', barColor);
}

// ---------- Live data ----------

// Optional: if it cannot be read, the menu still works from data/menu.json.
async function loadLive() {
  try {
    const response = await fetch(LIVE_URL, { cache: 'no-store' });
    if (!response.ok) return null;
    const data = await response.json();
    const menu = data?.menu?.shop && Array.isArray(data.menu.items) ? data.menu : null;
    const soldOut = Array.isArray(data?.soldOut) ? data.soldOut.filter((id) => typeof id === 'string') : [];
    return { menu, soldOut };
  } catch {
    return null;
  }
}

// Puts a menu (from the Sheet or the file) and the sold-out list in place.
// Returns false when nothing changed.
function applyData(menu, soldOut) {
  const key = JSON.stringify([menu, [...soldOut].sort()]);
  if (key === state.liveKey) return false;
  state.liveKey = key;
  state.menu = menu;
  state.groups = new Map((menu.modifierGroups ?? []).map((group) => [group.id, group]));
  state.liveSoldOut = new Set(soldOut);
  return true;
}

// Customers who keep the menu open see changes without reloading.
async function refreshLive() {
  if (!state.menu || document.hidden) return;
  const live = await loadLive();
  if (!live) return;
  const anchor = captureScrollAnchor();
  if (!applyData(live.menu ?? state.staticMenu, live.soldOut)) return;
  render();
  restoreScrollAnchor(anchor);
}

// ---------- Start ----------

async function loadJson(path) {
  // no-cache: always ask the server, so a price change shows up right away.
  const response = await fetch(path, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

async function start() {
  $('load-error').hidden = true;
  $('loading').hidden = false;
  try {
    const livePromise = loadLive();
    const [fileMenu, ui] = await Promise.all(DATA_FILES.map(loadJson));
    const live = await livePromise;
    if (!fileMenu?.shop || !Array.isArray(fileMenu.items) || !ui?.text) throw new Error('Unexpected data format');
    state.staticMenu = fileMenu;
    state.ui = ui;
    state.liveKey = '';
    applyData(live?.menu ?? fileMenu, live?.soldOut ?? []);
    state.lang = chooseLanguage();

    renderLanguageBar();
    render();
    $('loading').hidden = true;
    $('page').hidden = false;
    $('footer').hidden = false;
  } catch (error) {
    console.error('Bergbarn menu could not load:', error);
    $('loading').hidden = true;
    $('load-error').hidden = false;
  }
}

$('retry').addEventListener('click', start);
document.addEventListener('visibilitychange', refreshLive);
setInterval(refreshLive, LIVE_REFRESH_MS);
applyTheme();
start();
