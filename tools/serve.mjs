// Local test server for the menu site. Plain Node, no dependencies.
// Usage: node tools/serve.mjs
// Listens on all network interfaces so a phone on the same Wi-Fi can open the page.
// Messages are in Thai because the shop owner reads them.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 8080;
const HOST = '0.0.0.0';
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(body);
}

// Maps a URL path to a file inside the project, or null if it must not be served.
function toFilePath(pathname) {
  if (pathname.includes('\0') || pathname.includes('\\')) return null;
  const parts = pathname.split('/').filter(Boolean);
  // Hidden files and folders (.git, .gitignore, ...) and ".." are never served.
  if (parts.some((part) => part.startsWith('.'))) return null;
  const file = resolve(ROOT, ...parts);
  return file === ROOT || file.startsWith(ROOT + sep) ? file : null;
}

async function handle(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    return;
  }

  const url = new URL(req.url, 'http://localhost');
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    send(res, 400, 'Bad request');
    return;
  }

  let file = toFilePath(pathname);
  let info = file && (await stat(file).catch(() => null));

  if (info?.isDirectory()) {
    if (!pathname.endsWith('/')) {
      send(res, 301, '', { Location: `${url.pathname}/${url.search}` });
      return;
    }
    file = join(file, 'index.html');
    info = await stat(file).catch(() => null);
  }

  if (!info?.isFile()) {
    console.log(`  ไม่พบไฟล์ (404): ${pathname}`);
    send(res, 404, 'Not found');
    return;
  }

  const body = await readFile(file);
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

function lanAddresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((net) => net && (net.family === 'IPv4' || net.family === 4) && !net.internal)
    .map((net) => net.address)
    .filter((address) => !address.startsWith('169.254.')); // self-assigned, not a real network
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error(error);
    if (!res.headersSent) send(res, 500, 'Server error');
    else res.end();
  });
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`❌ พอร์ต ${PORT} ถูกใช้อยู่ อาจเปิดเซิร์ฟเวอร์ค้างไว้อีกหน้าต่าง ให้ปิดตัวเดิมก่อน (กด Ctrl+C ในหน้าต่างนั้น)`);
  } else {
    console.error(`❌ เปิดเซิร์ฟเวอร์ไม่ได้: ${error.message}`);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('✅ เปิดเว็บเมนูในเครื่องแล้ว');
  console.log(`   คอมเครื่องนี้:  http://localhost:${PORT}/`);
  const addresses = lanAddresses();
  if (addresses.length > 0) {
    console.log('   มือถือ (ต่อ Wi-Fi เดียวกับคอม):');
    for (const address of addresses) console.log(`     http://${address}:${PORT}/`);
  } else {
    console.log('   ไม่พบเครือข่าย Wi-Fi/LAN จึงเปิดจากมือถือไม่ได้ (เปิดได้เฉพาะเครื่องนี้)');
  }
  console.log('   ปิดเซิร์ฟเวอร์: กด Ctrl+C');
});
