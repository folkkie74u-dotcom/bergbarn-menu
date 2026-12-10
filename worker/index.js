// Bergbarn menu: small server part for the "sold out today" switches.
//
// Files (index.html, css, js, data, admin page) are served by Cloudflare as
// static assets first. This code only runs for paths that are not files: /api/*
//
//   GET  /api/menu    public  -> { menu, soldOut, sheet } menu read from the Google Sheet
//   GET  /api/status  public  -> { soldOut: ["fries-homemade", ...], day, updatedAt }
//   POST /api/check   admin   -> checks the PIN
//   POST /api/status  admin   -> { id, soldOut: true|false } or { reset: true }
//
// The admin PIN is a Cloudflare secret named ADMIN_PIN (set in the dashboard,
// never stored in this repo). Without it, admin requests are refused.
// The sold-out list resets by itself every day at 04:00 Bangkok time.
//
// Menu, prices and shop info come from the Google Sheet (SHEET_ID in
// wrangler.jsonc), re-read at most once a minute. If the Sheet has mistakes or
// cannot be read, the last good version is kept; with none, the page falls
// back to data/menu.json.

import { DurableObject } from 'cloudflare:workers';
import { buildMenu, fetchSheetCsv } from './sheet.js';

const DAY_RESET_HOUR = 4; // local hour when a new "day" starts (Asia/Bangkok, UTC+7)
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const MAX_FAILS = 8; // wrong PINs allowed per IP ...
const FAIL_WINDOW_MS = 15 * 60 * 1000; // ... in this many minutes
const ID_PATTERN = /^[a-z0-9-]{1,64}$/;
const SHEET_REFRESH_MS = 60 * 1000; // how often the Google Sheet is read again

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

// "2026-12-09" for the shop day that contains `now` (a day runs 04:00 -> 03:59).
function shopDay(now = Date.now()) {
  return new Date(now + BANGKOK_OFFSET_MS - DAY_RESET_HOUR * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function sameSecret(given, expected) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(given))),
    crypto.subtle.digest('SHA-256', enc.encode(String(expected))),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

async function staticMenu(env, requestUrl) {
  const response = await env.ASSETS.fetch(new Request(new URL('/data/menu.json', requestUrl)));
  if (!response.ok) throw new Error('menu.json not readable');
  return response.json();
}

// Every id that can be switched: menu items and modifier options (sauces),
// from the Sheet and from data/menu.json.
async function knownIds(env, stub, requestUrl) {
  const base = await staticMenu(env, requestUrl);
  const { menu } = await stub.sheetMenu(base);
  const ids = new Set();
  for (const source of [base, menu]) {
    if (!source) continue;
    for (const item of source.items ?? []) if (item?.id) ids.add(item.id);
    for (const group of source.modifierGroups ?? []) for (const option of group.options ?? []) if (option?.id) ids.add(option.id);
  }
  return ids;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const stub = env.STATUS.get(env.STATUS.idFromName('menu'));

    if (url.pathname === '/api/status' && request.method === 'GET') {
      return json(await stub.read());
    }

    if (url.pathname === '/api/menu' && request.method === 'GET') {
      const base = await staticMenu(env, request.url);
      const [{ menu, check }, status] = await Promise.all([stub.sheetMenu(base), stub.read()]);
      return json({ menu, soldOut: status.soldOut, sheet: check });
    }

    if ((url.pathname === '/api/status' || url.pathname === '/api/check') && request.method === 'POST') {
      // Same-site only: the admin page lives on this domain.
      const origin = request.headers.get('Origin');
      if (origin && origin !== url.origin) return json({ error: 'forbidden' }, 403);

      const pin = env.ADMIN_PIN;
      if (typeof pin !== 'string' || pin.trim().length < 6) {
        return json({ error: 'pin-not-set' }, 503);
      }

      const ip = request.headers.get('CF-Connecting-IP') || 'local';
      if (await stub.isLocked(ip)) return json({ error: 'too-many-tries' }, 429);

      const given = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      if (!given || !(await sameSecret(given, pin.trim()))) {
        await stub.recordFail(ip);
        return json({ error: 'wrong-pin' }, 401);
      }
      await stub.clearFails(ip);

      if (url.pathname === '/api/check') return json({ ok: true });

      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: 'bad-request' }, 400);
      }

      if (body?.reset === true) return json(await stub.reset());

      const id = body?.id;
      if (typeof id !== 'string' || !ID_PATTERN.test(id) || typeof body?.soldOut !== 'boolean') {
        return json({ error: 'bad-request' }, 400);
      }
      const ids = await knownIds(env, stub, request.url);
      if (!ids.has(id)) return json({ error: 'unknown-id' }, 400);

      return json(await stub.set(id, body.soldOut));
    }

    if (url.pathname.startsWith('/api/')) return json({ error: 'not-found' }, 404);

    // Anything else that is not a file: let the static assets answer (404 page).
    return env.ASSETS.fetch(request);
  },
};

// One shared object holds the sold-out list, so every phone sees the same state at once.
export class MenuStatus extends DurableObject {
  // ---------- Menu from the Google Sheet ----------

  // Returns { menu, check }. menu: last good menu from the Sheet, or null.
  // check: { ok, checkedAt, lastGoodAt, errors, warnings } for the admin page.
  async sheetMenu(base) {
    if (!this.env.SHEET_ID && !this.env.SHEET_BASE) {
      return { menu: null, check: { ok: false, disabled: true, errors: [], warnings: [] } };
    }
    this.good ??= (await this.ctx.storage.get('sheetGood')) ?? null;
    this.check ??= (await this.ctx.storage.get('sheetCheck')) ?? null;
    const refreshMs = Number(this.env.SHEET_REFRESH_SECONDS) * 1000 || SHEET_REFRESH_MS;
    if (this.check && Date.now() - this.check.checkedAt < refreshMs) {
      return { menu: this.good?.menu ?? null, check: this.check };
    }
    this.loading ??= this.refreshSheet(base).finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  async refreshSheet(base) {
    const now = Date.now();
    let check;
    try {
      const result = buildMenu(await fetchSheetCsv(this.env), base);
      if (result.menu) {
        const sameAsBefore =
          this.good && JSON.stringify({ ...this.good.menu, updatedAt: 0 }) === JSON.stringify({ ...result.menu, updatedAt: 0 });
        if (!sameAsBefore) {
          this.good = { menu: result.menu, savedAt: now };
          await this.ctx.storage.put('sheetGood', this.good);
        }
      }
      check = { ok: Boolean(result.menu), errors: result.errors.slice(0, 20), warnings: result.warnings.slice(0, 20) };
    } catch (error) {
      check = { ok: false, errors: [{ tab: '-', row: 0, message: String(error?.message || error) }], warnings: [] };
    }
    this.check = { ...check, checkedAt: now, lastGoodAt: this.good?.savedAt ?? null };
    await this.ctx.storage.put('sheetCheck', this.check);
    return { menu: this.good?.menu ?? null, check: this.check };
  }

  // ---------- Sold out today ----------

  async current() {
    const saved = (await this.ctx.storage.get('status')) ?? null;
    const today = shopDay();
    if (!saved || saved.day !== today) return { soldOut: [], day: today, updatedAt: saved?.updatedAt ?? null };
    return saved;
  }

  async read() {
    return this.current();
  }

  async set(id, soldOut) {
    const state = await this.current();
    const list = new Set(state.soldOut);
    if (soldOut) list.add(id);
    else list.delete(id);
    const next = { soldOut: [...list].sort(), day: shopDay(), updatedAt: new Date().toISOString() };
    await this.ctx.storage.put('status', next);
    return next;
  }

  async reset() {
    const next = { soldOut: [], day: shopDay(), updatedAt: new Date().toISOString() };
    await this.ctx.storage.put('status', next);
    return next;
  }

  async isLocked(ip) {
    const fails = (await this.ctx.storage.get(`fails:${ip}`)) ?? [];
    const recent = fails.filter((t) => Date.now() - t < FAIL_WINDOW_MS);
    return recent.length >= MAX_FAILS;
  }

  async recordFail(ip) {
    const fails = ((await this.ctx.storage.get(`fails:${ip}`)) ?? []).filter((t) => Date.now() - t < FAIL_WINDOW_MS);
    fails.push(Date.now());
    await this.ctx.storage.put(`fails:${ip}`, fails.slice(-MAX_FAILS));
  }

  async clearFails(ip) {
    await this.ctx.storage.delete(`fails:${ip}`);
  }
}
