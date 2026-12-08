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
- Theme colors and fonts live only as CSS variables in `css/theme.css` (planned for Part 2)

## Checks
- Run `node tools/check-menu.mjs` after editing data

## Communication
- The owner reads explanations in Thai: reply summaries in Thai
