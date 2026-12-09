// Validates data/menu.json and data/ui-text.json.
// Usage: node tools/check-menu.mjs
// Messages are in Thai because the shop owner reads them.
// Fields starting with "_" are notes for humans and are ignored.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LANGS = ['th', 'en', 'zh'];
const ID_PATTERN = /^[a-z0-9-]+$/;
const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const IMAGE_TYPES = ['.jpg', '.jpeg', '.png', '.webp'];
const IMAGE_WARN_KB = 300;

// ui-text keys that js/app.js shows on the page.
const REQUIRED_UI_TEXT = [
  'pageTitle', 'payAtCounter', 'orderHint', 'servedWithRice', 'houseSignature', 'soldOut',
  'language', 'currency', 'spice0', 'spice1', 'spice2', 'spice3',
  'hours', 'map', 'phone', 'facebook', 'instagram', 'line',
];

const errors = [];
const warnings = [];
const fail = (where, message) => errors.push(`❌ ${where}: ${message}`);
const warn = (where, message) => warnings.push(`⚠️  ${where}: ${message}`);

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isWholeNumber = (value) => Number.isInteger(value) && value >= 0;

// Returns the character offset of the first JSON syntax error. Node's own error
// message does not always include a position, so we locate it ourselves.
function findSyntaxError(source) {
  let pos = 0;
  const skipSpace = () => {
    while (' \t\r\n'.includes(source[pos] ?? 'x')) pos++;
  };
  const take = (pattern) => {
    pattern.lastIndex = pos;
    const match = pattern.exec(source);
    if (match) pos += match[0].length;
    return Boolean(match);
  };
  const expect = (char) => {
    skipSpace();
    if (source[pos] !== char) throw pos;
    pos++;
  };
  const string = () => {
    skipSpace();
    if (!take(/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y)) throw pos;
  };
  const list = (close, readEntry) => {
    pos++;
    skipSpace();
    if (source[pos] === close) return pos++;
    for (;;) {
      readEntry();
      skipSpace();
      if (source[pos] !== ',') break;
      pos++;
    }
    expect(close);
  };
  const value = () => {
    skipSpace();
    if (source[pos] === '{') {
      list('}', () => {
        string();
        expect(':');
        value();
      });
    } else if (source[pos] === '[') {
      list(']', value);
    } else if (source[pos] === '"') {
      string();
    } else if (!take(/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y)) {
      throw pos;
    }
  };

  try {
    value();
    skipSpace();
  } catch (offset) {
    if (typeof offset !== 'number') throw offset;
    return offset;
  }
  return pos;
}

function readJson(fileName) {
  const where = `ไฟล์ data/${fileName}`;
  let source;
  try {
    source = readFileSync(new URL(`../data/${fileName}`, import.meta.url), 'utf8');
  } catch (error) {
    fail(where, `เปิดไฟล์ไม่ได้ (${error.code ?? error.message})`);
    return null;
  }
  source = source.replace(/^﻿/, ''); // some editors add a byte order mark

  let data;
  try {
    data = JSON.parse(source);
  } catch {
    const before = source.slice(0, findSyntaxError(source)).split('\n');
    const line = before.length;
    const column = before[line - 1].length + 1;
    const text = (source.split('\n')[line - 1] ?? '').trim();
    fail(
      where,
      `รูปแบบ JSON ผิด แถวๆ บรรทัดที่ ${line} ตัวอักษรที่ ${column}` +
        (text ? `\n     บรรทัดนั้นคือ: ${text}` : '') +
        '\n     ลองดูบรรทัดนี้และบรรทัดก่อนหน้า: ลืมจุลภาค (,) หรือมีเกินก่อน } ] หรือเครื่องหมาย " { } [ ] ไม่ครบคู่',
    );
    return null;
  }

  if (!isObject(data)) {
    fail(where, 'เนื้อหาทั้งไฟล์ต้องอยู่ในวงเล็บปีกกา { ... }');
    return null;
  }
  return data;
}

function checkTranslations(where, field, value) {
  if (!isObject(value)) {
    fail(where, `ไม่มี ${field} หรือรูปแบบผิด (ต้องมี th, en, zh)`);
    return;
  }
  for (const lang of LANGS) {
    if (typeof value[lang] !== 'string' || value[lang].trim() === '') {
      fail(where, `${field} ภาษา ${lang} หายไปหรือเป็นค่าว่าง`);
    }
  }
}

// Checks that `list` is an array of objects with valid, unique ids,
// then runs `checkEntry` on each one.
function checkGroup(list, listName, label, checkEntry) {
  const ids = new Set();
  if (!Array.isArray(list)) {
    fail(listName, 'ต้องเป็นรายการในวงเล็บเหลี่ยม [ ... ]');
    return ids;
  }

  list.forEach((entry, index) => {
    const position = `${label}ลำดับที่ ${index + 1}`;
    if (!isObject(entry)) {
      fail(position, 'ต้องเป็นบล็อก { ... }');
      return;
    }

    const { id } = entry;
    const hasId = typeof id === 'string' && id !== '';
    const where = hasId ? `${label} ${id}` : position;

    if (!hasId) {
      fail(where, 'ไม่มี id');
    } else {
      if (!ID_PATTERN.test(id)) {
        fail(where, 'id ใช้ได้เฉพาะอังกฤษตัวพิมพ์เล็ก a-z ตัวเลข 0-9 และขีด - (ห้ามเว้นวรรค)');
      }
      if (ids.has(id)) fail(where, 'id ซ้ำ ต้องตั้ง id ใหม่ไม่ให้ซ้ำกับตัวอื่น');
      ids.add(id);
    }

    checkEntry(entry, where);
  });

  return ids;
}

function checkAvailable(entry, where) {
  if (typeof entry.available !== 'boolean') {
    fail(where, 'available ต้องเป็น true หรือ false (ไม่ใส่เครื่องหมายคำพูด)');
  }
}

function checkSpiceLevel(entry, where) {
  if (![0, 1, 2, 3].includes(entry.spiceLevel)) {
    fail(where, 'spiceLevel (ระดับความเผ็ด) ต้องเป็นเลข 0, 1, 2 หรือ 3');
  }
}

function checkSortOrder(entry, where) {
  if (typeof entry.sortOrder !== 'number' || !Number.isFinite(entry.sortOrder)) {
    fail(where, 'sortOrder (ลำดับการแสดง) ต้องเป็นตัวเลข เช่น 1, 2, 3 (ไม่ใส่เครื่องหมายคำพูด)');
  }
}

// Equal sortOrder values are allowed: those entries keep their order in the file.
function warnSameSortOrder(list, where, label) {
  if (!Array.isArray(list)) return;
  const byOrder = new Map();
  for (const entry of list) {
    if (!isObject(entry) || typeof entry.sortOrder !== 'number') continue;
    const ids = byOrder.get(entry.sortOrder) ?? [];
    ids.push(entry.id ?? '(ไม่มี id)');
    byOrder.set(entry.sortOrder, ids);
  }
  for (const [order, ids] of byOrder) {
    if (ids.length > 1) {
      warn(where, `${label} ${ids.join(', ')} มี sortOrder เท่ากัน (${order}) จะเรียงตามลำดับที่เขียนในไฟล์`);
    }
  }
}

function checkSelectLimits(group, where) {
  const { minSelect, maxSelect } = group;
  const minOk = isWholeNumber(minSelect);
  const maxOk = isWholeNumber(maxSelect);
  if (!minOk) fail(where, 'minSelect (ต้องเลือกอย่างน้อยกี่อย่าง) ต้องเป็นจำนวนเต็ม 0 ขึ้นไป');
  if (!maxOk) fail(where, 'maxSelect (เลือกได้มากสุดกี่อย่าง) ต้องเป็นจำนวนเต็ม 0 ขึ้นไป');
  if (minOk && maxOk && minSelect > maxSelect) {
    fail(where, `minSelect (${minSelect}) ต้องไม่มากกว่า maxSelect (${maxSelect})`);
  }
}

// Finds a project file by its exact name. Windows ignores upper/lower case but the
// live web server does not, so "Pork.webp" and "pork.webp" are different files there.
function findProjectFile(relativePath) {
  let current = PROJECT_ROOT;
  for (const part of relativePath.split('/')) {
    let names;
    try {
      names = readdirSync(current);
    } catch {
      return { missing: true };
    }
    if (!names.includes(part)) {
      const sameIgnoringCase = names.find((name) => name.toLowerCase() === part.toLowerCase());
      return sameIgnoringCase ? { wrongCase: sameIgnoringCase } : { missing: true };
    }
    current = join(current, part);
  }
  const info = statSync(current);
  return info.isFile() ? { size: info.size } : { missing: true };
}

function checkImage(item, where) {
  const { image } = item;
  if (image === null) return;
  const example = 'เช่น "images/hamberg-pork.webp" หรือ null ถ้ายังไม่มีรูป';
  if (typeof image !== 'string' || image.trim() === '') {
    fail(where, `image ต้องเป็นชื่อไฟล์รูปในเครื่องหมายคำพูด ${example}`);
    return;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(image) || image.startsWith('//')) {
    fail(where, `image ต้องเป็นไฟล์ในโปรเจกต์ ไม่ใช่ลิงก์เว็บ ${example}`);
    return;
  }
  if (image.includes('\\')) {
    fail(where, `image ให้ใช้ / คั่นโฟลเดอร์ (ไม่ใช่ \\) ${example}`);
    return;
  }
  const relativePath = image.replace(/^\.?\//, '');
  if (relativePath.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    fail(where, `image "${image}" ชี้ออกนอกโปรเจกต์หรือมี / เกิน ${example}`);
    return;
  }

  const found = findProjectFile(relativePath);
  if (found.missing) {
    fail(where, `ไม่พบไฟล์รูป "${image}" ในโปรเจกต์ ตรวจชื่อไฟล์และโฟลเดอร์ หรือใส่ null ถ้ายังไม่มีรูป`);
    return;
  }
  if (found.wrongCase) {
    fail(where, `ชื่อไฟล์รูป "${image}" ตัวพิมพ์เล็ก/ใหญ่ไม่ตรงกับไฟล์จริง (${found.wrongCase}) บนเว็บจริงต้องตรงกันทุกตัวอักษร`);
    return;
  }
  const type = extname(relativePath).toLowerCase();
  if (!IMAGE_TYPES.includes(type)) {
    fail(where, `ไฟล์รูปชนิด ${type || '(ไม่มีนามสกุล)'} ใช้บนเว็บไม่ได้ ให้แปลงเป็น ${IMAGE_TYPES.join(' ')}`);
    return;
  }
  const kb = Math.round(found.size / 1024);
  if (kb > IMAGE_WARN_KB) {
    warn(where, `รูป "${image}" ใหญ่ ${kb} KB โหลดช้าบนเน็ตมือถือ แนะนำย่อให้ไม่เกิน ${IMAGE_WARN_KB} KB (กว้างประมาณ 800px)`);
  }
}

function checkPrice(entry, field, label, where) {
  if (!isWholeNumber(entry[field])) {
    fail(where, `${label}ต้องเป็นตัวเลขจำนวนเต็ม 0 ขึ้นไป (${field}) ไม่ใส่ ฿ ทศนิยม หรือเครื่องหมายคำพูด`);
  }
}

function checkMenu(menu) {
  const categoryIds = checkGroup(menu.categories, 'categories', 'หมวดหมู่', (category, where) => {
    checkSortOrder(category, where);
    checkTranslations(where, 'name', category.name);
  });
  warnSameSortOrder(menu.categories, 'categories', 'หมวดหมู่');

  const modifierGroupIds = checkGroup(menu.modifierGroups, 'modifierGroups', 'กลุ่มตัวเลือก', (group, where) => {
    checkTranslations(where, 'name', group.name);
    checkSelectLimits(group, where);
    checkGroup(group.options, `${where}: options`, `ตัวเลือก (ในกลุ่ม ${group.id})`, (option, optionWhere) => {
      checkSortOrder(option, optionWhere);
      checkPrice(option, 'priceDelta', 'ราคาบวกเพิ่ม', optionWhere);
      if ('spiceLevel' in option) checkSpiceLevel(option, optionWhere);
      checkAvailable(option, optionWhere);
      checkTranslations(optionWhere, 'name', option.name);
      checkTranslations(optionWhere, 'description', option.description);
    });
    warnSameSortOrder(group.options, where, 'ตัวเลือก');
  });

  checkGroup(menu.items, 'items', 'เมนู', (item, where) => {
    checkSortOrder(item, where);
    checkPrice(item, 'price', 'ราคา', where);
    checkAvailable(item, where);
    if ('priceFrom' in item && typeof item.priceFrom !== 'boolean') {
      fail(where, 'priceFrom ต้องเป็น true หรือ false (ไม่ใส่เครื่องหมายคำพูด)');
    }
    checkImage(item, where);
    if ('spiceLevel' in item) checkSpiceLevel(item, where);
    checkTranslations(where, 'name', item.name);
    checkTranslations(where, 'description', item.description);

    if (!categoryIds.has(item.category)) {
      fail(where, `ไม่มีหมวดหมู่ "${item.category}" ใน categories`);
    }
    if (!Array.isArray(item.modifierGroups)) {
      fail(where, 'modifierGroups ต้องเป็นรายการ [ ... ] (ถ้าไม่มีตัวเลือกให้ใส่ [])');
      return;
    }
    for (const groupId of item.modifierGroups) {
      if (!modifierGroupIds.has(groupId)) {
        fail(where, `อ้างถึงกลุ่มตัวเลือก "${groupId}" ที่ไม่มีอยู่จริง`);
      }
    }
  });

  if (Array.isArray(menu.items) && Array.isArray(menu.categories)) {
    for (const category of menu.categories) {
      if (!isObject(category)) continue;
      const inCategory = menu.items.filter((item) => isObject(item) && item.category === category.id);
      warnSameSortOrder(inCategory, `หมวดหมู่ ${category.id}`, 'เมนู');
    }
  }
}

function checkUiText(ui) {
  if (!isObject(ui.text)) {
    fail('ไฟล์ data/ui-text.json', 'ไม่มีส่วน "text"');
    return;
  }
  for (const [key, value] of Object.entries(ui.text)) {
    if (key.startsWith('_')) continue;
    checkTranslations(`ข้อความหน้าเว็บ ${key}`, 'คำแปล', value);
  }
  for (const key of REQUIRED_UI_TEXT) {
    if (!(key in ui.text)) fail(`ข้อความหน้าเว็บ ${key}`, 'หายไป หน้าเว็บต้องใช้ข้อความนี้');
  }
}

const menu = readJson('menu.json');
if (menu) checkMenu(menu);

const ui = readJson('ui-text.json');
if (ui) checkUiText(ui);

if (errors.length > 0) console.log(errors.join('\n'));
if (warnings.length > 0) console.log(warnings.join('\n'));
if (errors.length + warnings.length > 0) console.log('');

if (errors.length === 0) {
  const note = warnings.length > 0 ? ` (มีคำเตือน ${warnings.length} จุด ไม่บังคับแก้)` : '';
  console.log(`✅ เมนูถูกต้อง พร้อมอัปเดตเว็บ${note}`);
} else {
  console.log(`พบข้อผิดพลาด ${errors.length} จุด กรุณาแก้ก่อนอัปเดตเว็บ`);
  process.exitCode = 1;
}
