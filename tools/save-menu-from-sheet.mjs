// Saves the menu that the website currently reads from the Google Sheet into
// data/menu.json (backup, and the format a POS system can import later).
// Run:  node tools/save-menu-from-sheet.mjs   then double-click update.cmd
import { readFile, writeFile } from 'node:fs/promises';

const SITE = 'https://bergbarn-menu.jpstudio.workers.dev';
const FILE = new URL('../data/menu.json', import.meta.url);

const response = await fetch(`${SITE}/api/menu`, { cache: 'no-store' });
if (!response.ok) throw new Error(`อ่านเมนูจากเว็บไม่ได้ (HTTP ${response.status})`);
const { menu, sheet } = await response.json();
if (!menu) {
  console.error('❌ ยังไม่มีเมนูจาก Google Sheet ที่ถูกต้อง', sheet?.errors ?? '');
  process.exit(1);
}
const current = JSON.parse(await readFile(FILE, 'utf8'));
const { source, ...rest } = menu;
const next = { _วิธีแก้: current._วิธีแก้, ...rest, updatedAt: new Date().toISOString().slice(0, 10) };
await writeFile(FILE, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
console.log(`✅ บันทึกเมนูจาก Google Sheet ลง data/menu.json แล้ว (${menu.items.length} เมนู)`);
