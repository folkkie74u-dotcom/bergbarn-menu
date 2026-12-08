// Validates data/menu.json and data/ui-text.json.
// Usage: node tools/check-menu.mjs
// Messages are in Thai because the shop owner reads them.
// Fields starting with "_" are notes for humans and are ignored.

import { readFileSync } from 'node:fs';

const LANGS = ['th', 'en', 'zh'];
const ID_PATTERN = /^[a-z0-9-]+$/;

const errors = [];
const fail = (where, message) => errors.push(`❌ ${where}: ${message}`);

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

function checkPrice(entry, field, label, where) {
  if (!isWholeNumber(entry[field])) {
    fail(where, `${label}ต้องเป็นตัวเลขจำนวนเต็ม 0 ขึ้นไป (${field}) ไม่ใส่ ฿ ทศนิยม หรือเครื่องหมายคำพูด`);
  }
}

function checkMenu(menu) {
  const categoryIds = checkGroup(menu.categories, 'categories', 'หมวดหมู่', (category, where) => {
    checkTranslations(where, 'name', category.name);
  });

  const modifierGroupIds = checkGroup(menu.modifierGroups, 'modifierGroups', 'กลุ่มตัวเลือก', (group, where) => {
    checkTranslations(where, 'name', group.name);
    checkGroup(group.options, `${where}: options`, `ตัวเลือก (ในกลุ่ม ${group.id})`, (option, optionWhere) => {
      checkPrice(option, 'priceDelta', 'ราคาบวกเพิ่ม', optionWhere);
      checkSpiceLevel(option, optionWhere);
      checkAvailable(option, optionWhere);
      checkTranslations(optionWhere, 'name', option.name);
      checkTranslations(optionWhere, 'description', option.description);
    });
  });

  checkGroup(menu.items, 'items', 'เมนู', (item, where) => {
    checkPrice(item, 'price', 'ราคา', where);
    checkAvailable(item, where);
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
}

const menu = readJson('menu.json');
if (menu) checkMenu(menu);

const ui = readJson('ui-text.json');
if (ui) checkUiText(ui);

if (errors.length === 0) {
  console.log('✅ เมนูถูกต้อง พร้อมอัปเดตเว็บ');
} else {
  console.log(errors.join('\n'));
  console.log(`\nพบข้อผิดพลาด ${errors.length} จุด กรุณาแก้ก่อนอัปเดตเว็บ`);
  process.exitCode = 1;
}
