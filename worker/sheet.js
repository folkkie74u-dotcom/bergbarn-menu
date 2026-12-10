// Reads the menu from the owner's Google Sheet ("Bergbarn Menu") and turns it
// into the same shape as data/menu.json (POS-compatible).
//
// The Sheet is shared as "anyone with the link can view", so each tab can be
// read as CSV without a password. Columns are found by their header text, so
// the owner may reorder columns, but must not rename the headers.

export const TABS = {
  items: { gid: 0, name: 'เมนู' },
  options: { gid: 101, name: 'ซอส' },
  categories: { gid: 102, name: 'หมวด' },
  shop: { gid: 103, name: 'ข้อมูลร้าน' },
};

const STATUS = { ขาย: 'on', หมด: 'out', ไม่แสดง: 'hidden' };
const SPICE = { ไม่เผ็ด: 0, เผ็ดน้อย: 1, เผ็ดกลาง: 2, เผ็ดมาก: 3, '-': null, '': null };
const ID_PATTERN = /^[a-z0-9-]{1,64}$/;
const IMAGE_PATTERN = /^[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$/i;
const SAUCE_GROUP = 'sauce';

// ---------- CSV ----------

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function sheetUrl(sheetId, gid, base) {
  if (base) return `${base.replace(/\/$/, '')}/${gid}.csv`;
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:csv&headers=1&gid=${gid}`;
}

// ---------- helpers ----------

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

function slug(text) {
  return clean(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function toInt(value) {
  const text = clean(value).replace(/[,฿\s]/g, '').replace(/บาท$/, '');
  if (!/^\d+(\.0+)?$/.test(text)) return null;
  return Number.parseInt(text, 10);
}

const toBool = (value) => clean(value).toUpperCase() === 'TRUE';

function toOrder(value, fallback) {
  const n = Number(clean(value));
  return clean(value) !== '' && Number.isFinite(n) ? n : fallback;
}

// Rows as objects keyed by header text. Reports missing headers.
function table(rows, tab, required, problems) {
  const [header = [], ...body] = rows;
  const names = header.map(clean);
  for (const name of required) {
    if (!names.includes(name)) {
      problems.errors.push({ tab: tab.name, row: 1, message: `ไม่พบหัวคอลัมน์ "${name}" (อย่าแก้หรือลบหัวตาราง)` });
    }
  }
  return body.map((cells, index) => {
    const record = { _row: index + 2 };
    names.forEach((name, i) => {
      if (name) record[name] = clean(cells[i]);
    });
    return record;
  });
}

// ---------- build ----------

// csv: { items, options, categories, shop } as CSV text. base: data/menu.json.
// Returns { menu, errors, warnings }. menu is null when there are errors.
export function buildMenu(csv, base) {
  const problems = { errors: [], warnings: [] };
  const error = (tab, row, message) => problems.errors.push({ tab: tab.name, row, message });
  const warn = (tab, row, message) => problems.warnings.push({ tab: tab.name, row, message });

  // Categories
  const categoryRows = table(parseCsv(csv.categories), TABS.categories, ['ชื่อ (ไทย)', 'ชื่อ (English)', 'ชื่อ (中文)', 'ลำดับ', 'id (ห้ามแก้)'], problems);
  const categories = [];
  const categoryByThai = new Map();
  for (const r of categoryRows) {
    const th = r['ชื่อ (ไทย)'];
    if (!th) continue;
    const en = r['ชื่อ (English)'] || th;
    const id = r['id (ห้ามแก้)'] || slug(en);
    if (!ID_PATTERN.test(id)) {
      error(TABS.categories, r._row, `id "${id}" ใช้ได้เฉพาะ a-z 0-9 และ -`);
      continue;
    }
    const category = { id, sortOrder: toOrder(r['ลำดับ'], r._row), name: { th, en, zh: r['ชื่อ (中文)'] || en } };
    categories.push(category);
    categoryByThai.set(th, category);
  }

  // Options (sauces)
  const optionRows = table(
    parseCsv(csv.options),
    TABS.options,
    ['ชื่อ (ไทย)', 'บวกเพิ่ม (บาท)', 'สถานะ', 'เผ็ด', 'สูตรร้าน', 'ชื่อ (English)', 'ชื่อ (中文)', 'คำอธิบาย (ไทย)', 'คำอธิบาย (English)', 'คำอธิบาย (中文)', 'ลำดับ', 'id (ห้ามแก้)'],
    problems,
  );
  const options = [];
  const seenOptions = new Set();
  for (const r of optionRows) {
    const th = r['ชื่อ (ไทย)'];
    if (!th) continue;
    const status = STATUS[r['สถานะ'] || 'ขาย'];
    if (!status) {
      error(TABS.options, r._row, `สถานะ "${r['สถานะ']}" ต้องเป็น ขาย / หมด / ไม่แสดง`);
      continue;
    }
    if (status === 'hidden') continue;
    const priceDelta = toInt(r['บวกเพิ่ม (บาท)']);
    if (priceDelta === null) {
      error(TABS.options, r._row, `${th}: บวกเพิ่ม ต้องเป็นตัวเลขจำนวนเต็ม (ไม่บวกใส่ 0)`);
      continue;
    }
    const en = r['ชื่อ (English)'] || th;
    if (!r['ชื่อ (English)']) warn(TABS.options, r._row, `${th}: ยังไม่มีชื่อภาษาอังกฤษ (ใช้ชื่อไทยแทน)`);
    const id = r['id (ห้ามแก้)'] || slug(en);
    if (!ID_PATTERN.test(id) || seenOptions.has(id)) {
      error(TABS.options, r._row, `${th}: id "${id || '(ว่าง)'}" ซ้ำหรือใช้ตัวอักษรไม่ได้ (a-z 0-9 -)`);
      continue;
    }
    seenOptions.add(id);
    if (!(r['เผ็ด'] in SPICE)) {
      error(TABS.options, r._row, `${th}: เผ็ด ต้องเลือกจากรายการ`);
      continue;
    }
    const option = {
      id,
      sortOrder: toOrder(r['ลำดับ'], r._row),
      available: status === 'on',
      priceDelta,
      signature: toBool(r['สูตรร้าน']),
      allergens: [],
      name: { th, en, zh: r['ชื่อ (中文)'] || en },
      description: { th: r['คำอธิบาย (ไทย)'], en: r['คำอธิบาย (English)'], zh: r['คำอธิบาย (中文)'] },
    };
    const spice = SPICE[r['เผ็ด']];
    if (spice !== null) option.spiceLevel = spice;
    options.push(option);
  }

  // Items
  const itemRows = table(
    parseCsv(csv.items),
    TABS.items,
    ['ชื่อ (ไทย)', 'ราคา (บาท)', 'สถานะ', 'หมวด', 'ป้าย "เริ่ม"', 'เลือกซอสได้', 'ชื่อ (English)', 'ชื่อ (中文)', 'ชื่อรอง (中文)', 'คำอธิบาย (ไทย)', 'คำอธิบาย (English)', 'คำอธิบาย (中文)', 'ลำดับ', 'id (ห้ามแก้)', 'รูป (ชื่อไฟล์)'],
    problems,
  );
  const items = [];
  const seenItems = new Set();
  for (const r of itemRows) {
    const th = r['ชื่อ (ไทย)'];
    if (!th) continue;
    const status = STATUS[r['สถานะ'] || 'ขาย'];
    if (!status) {
      error(TABS.items, r._row, `${th}: สถานะ "${r['สถานะ']}" ต้องเป็น ขาย / หมด / ไม่แสดง`);
      continue;
    }
    if (status === 'hidden') continue;
    const price = toInt(r['ราคา (บาท)']);
    if (price === null) {
      error(TABS.items, r._row, `${th}: ราคา ต้องเป็นตัวเลขจำนวนเต็ม เช่น 89`);
      continue;
    }
    const category = categoryByThai.get(r['หมวด']);
    if (!category) {
      error(TABS.items, r._row, `${th}: หมวด "${r['หมวด'] || '(ว่าง)'}" ไม่มีในแท็บ หมวด`);
      continue;
    }
    const en = r['ชื่อ (English)'] || th;
    if (!r['ชื่อ (English)']) warn(TABS.items, r._row, `${th}: ยังไม่มีชื่อภาษาอังกฤษ (ใช้ชื่อไทยแทน)`);
    const id = r['id (ห้ามแก้)'] || slug(en);
    if (!ID_PATTERN.test(id) || seenItems.has(id)) {
      error(TABS.items, r._row, `${th}: id "${id || '(ว่าง)'}" ซ้ำหรือใช้ตัวอักษรไม่ได้ (a-z 0-9 -)`);
      continue;
    }
    seenItems.add(id);
    let image = null;
    const file = r['รูป (ชื่อไฟล์)'];
    if (file) {
      if (IMAGE_PATTERN.test(file)) image = `images/${file}`;
      else warn(TABS.items, r._row, `${th}: ชื่อไฟล์รูป "${file}" ใช้ไม่ได้ (ต้องเป็น .jpg .png .webp ไม่มีเว้นวรรค)`);
    }
    items.push({
      id,
      category: category.id,
      sortOrder: toOrder(r['ลำดับ'], r._row),
      available: status === 'on',
      price,
      priceFrom: toBool(r['ป้าย "เริ่ม"']),
      image,
      allergens: [],
      name: { th, en, zh: r['ชื่อ (中文)'] || en },
      subtitle: { th: '', en: '', zh: r['ชื่อรอง (中文)'] },
      description: { th: r['คำอธิบาย (ไทย)'], en: r['คำอธิบาย (English)'], zh: r['คำอธิบาย (中文)'] },
      modifierGroups: toBool(r['เลือกซอสได้']) ? [SAUCE_GROUP] : [],
    });
  }

  // Shop info
  const shopRows = table(parseCsv(csv.shop), TABS.shop, ['หัวข้อ (ห้ามแก้)', 'ค่า'], problems);
  const shopValue = new Map(shopRows.map((r) => [r['หัวข้อ (ห้ามแก้)'], r['ค่า']]));
  const link = (label) => {
    const value = shopValue.get(label) || '';
    if (!value) return null;
    if (/^https?:\/\//i.test(value)) return value;
    warn(TABS.shop, 1, `${label}: ต้องเป็นลิงก์เต็มที่ขึ้นต้นด้วย https:// (ตอนนี้ไม่แสดง)`);
    return null;
  };
  const baseShop = base?.shop ?? {};
  const shop = {
    name: shopValue.get('ชื่อร้าน') || baseShop.name || 'Bergbarn',
    tagline: {
      th: shopValue.get('คำโปรย (ไทย)') ?? baseShop.tagline?.th ?? '',
      en: shopValue.get('คำโปรย (English)') ?? baseShop.tagline?.en ?? '',
      zh: shopValue.get('คำโปรย (中文)') ?? baseShop.tagline?.zh ?? '',
    },
    hours: shopValue.get('เวลาเปิด-ปิด') || null,
    mapUrl: link('Google Maps'),
    facebook: link('Facebook'),
    instagram: link('Instagram'),
    line: link('LINE'),
    phone: shopValue.get('เบอร์โทร') || null,
  };

  if (items.length === 0 && problems.errors.length === 0) {
    problems.errors.push({ tab: TABS.items.name, row: 2, message: 'ไม่พบเมนูที่ขายเลยสักรายการ' });
  }
  if (problems.errors.length > 0) return { menu: null, ...problems };

  const baseGroup = (base?.modifierGroups ?? []).find((g) => g.id === SAUCE_GROUP) ?? {};
  const menu = {
    schemaVersion: base?.schemaVersion ?? 1,
    currency: base?.currency ?? 'THB',
    updatedAt: new Date().toISOString(),
    source: 'google-sheet',
    shop,
    categories,
    items,
    modifierGroups: [
      {
        id: SAUCE_GROUP,
        name: baseGroup.name ?? { th: 'เลือกซอส', en: 'Choose your sauce', zh: '选择酱汁' },
        minSelect: baseGroup.minSelect ?? 1,
        maxSelect: baseGroup.maxSelect ?? 1,
        options,
      },
    ],
  };
  return { menu, ...problems };
}

// Fetches all tabs. Throws if any tab cannot be read.
export async function fetchSheetCsv(env) {
  const entries = await Promise.all(
    Object.entries(TABS).map(async ([key, tab]) => {
      const response = await fetch(sheetUrl(env.SHEET_ID, tab.gid, env.SHEET_BASE), {
        signal: AbortSignal.timeout(8000),
        headers: { Accept: 'text/csv' },
      });
      const type = response.headers.get('content-type') || '';
      if (!response.ok || !type.includes('csv')) {
        throw new Error(`แท็บ ${tab.name}: อ่านไม่ได้ (HTTP ${response.status}) ตรวจว่า Sheet ยังแชร์แบบ "ทุกคนที่มีลิงก์" อยู่`);
      }
      return [key, await response.text()];
    }),
  );
  return Object.fromEntries(entries);
}
