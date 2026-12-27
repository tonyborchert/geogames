# Working on GeoGames

Geography minigames on a 3D globe. Live at https://tonyborchert.github.io/geogames/, published from `main`.

## Read first
| For | File |
|---|---|
| how it plays, with all numbers | `docs/GAME.md` |
| how the code is built, how to add things | `docs/ARCHITECTURE.md` |
| how it looks, limits for text | `docs/DESIGN.md` |
| why it is this way, what is open | `docs/DECISIONS.md` |
| data, hosting, Discord | `docs/DATA.md`, `docs/HOSTING.md`, `docs/DISCORD.md` |

## Commands
`npm run dev`, `npm run server`, `npm run host`, `npm run typecheck`, `npm test`, `npm run e2e`.
Single test file: `npx vitest run tests/<file>`. Try one minigame: `/src/minigames/dev.html?game=<id>` on the dev server.

## Rules
- `shared/types.ts` is the contract. Change it first.
- Never edit `public/data/**` or `shared/*.table.ts` by hand; scripts make them (`docs/DATA.md`). After changing rules in `shared/games/`, run `npm run playable`.
- A `Question` never holds its answer.
- The Google key stays in `.env` and `.env.local`, both ignored by git. Never print or commit it, never add it to the Pages build.
- Colours only from the tokens in `src/ui/theme.css`. No dashed or dotted lines.
- Little text: `e2e/system.spec.ts` counts the words on every page.
- Old setups, profiles and share links have to keep working.
- A change in behaviour also changes the page in `docs/` that describes it. Describe the present state, not the history.

## Before publishing
1. `npm run typecheck`, `npm test` and `npm run e2e` pass.
2. Build without a key and look for one, also in the commits: `VITE_GOOGLE_MAPS_KEY= npx vite build && ! grep -rlE 'AIza[0-9A-Za-z_-]{30}' dist`
3. Push to `main`, wait until all checks on GitHub are green, then look at the live page at desktop and phone size.
