# Bergbarn menu site

Customers scan a QR code and view the menu and prices on their phone.
No ordering and no payment. Will be deployed to Cloudflare via GitHub.

## Stack
- Static site: vanilla HTML/CSS/JS
- No framework, no build step, no npm runtime dependencies
- Mobile-first; must work on slow mobile data

## Data
- `data/menu.json` is the single source of truth for the menu
- `data/ui-text.json` holds UI strings
- Never hardcode menu text in HTML/JS
- Keys starting with `_` are notes for humans; code must ignore them
- The owner edits `menu.json` by hand: keep it readable, 2-space indent

## Schema (POS-compatible)
- Keep the `menu.json` schema stable; it will later feed a POS system
- Ids are permanent: never rename an existing id
- Prices (`price`, `priceDelta`) are integer THB
- Sauces are stored as a modifier group

## Languages
- th / en / zh-Hans (data key and language code: `zh`)
- On the zh page, sauce names stay in English with the Chinese description below

## Theme
- Theme colors and fonts live only as CSS variables in `css/theme.css` 

## Checks
- Run `node tools/check-menu.mjs` after editing data

## Deploy
- Live URL: https://bergbarn-menu.jpstudio.workers.dev (printed QR codes in `qr/` point here: never change the worker name)
- Hosted on Cloudflare Workers static assets (`wrangler.jsonc`), connected to the GitHub repo via Workers Builds (branch `main`, deploy command `npx wrangler deploy`)
- `.assetsignore` lists files that are not published (tools, CLAUDE.md, update.cmd...)
- Every push to `main` redeploys; the QR code points at the permanent URL and never changes
- `update.cmd`: owner double-clicks it to check the menu, commit and push
- `_headers`: Cloudflare cache/security headers (JSON is always revalidated)

## Communication
- The owner reads explanations in Thai: reply summaries in Thai

## Live sold-out switches (/admin)
- `worker/index.js` answers `/api/*` only; everything else is static assets (assets are served first)
- State lives in one Durable Object (`MenuStatus`, SQLite-backed, free plan); list resets daily at 04:00 Asia/Bangkok
- `GET /api/status` public; `POST /api/check`, `POST /api/status` need `Authorization: Bearer <ADMIN_PIN>`
- `ADMIN_PIN` is a Cloudflare secret (dashboard → Settings → Variables and Secrets, type Secret). Never commit it; local dev uses `.dev.vars` (gitignored)
- Wrong PIN: 8 tries per IP per 15 min, then 429
- The menu page treats an entry as sold out if `available: false` in menu.json OR its id is in `/api/status`; it re-checks every 30 s
- Admin page: `admin/` (Thai UI, PIN remembered in localStorage on that phone)
