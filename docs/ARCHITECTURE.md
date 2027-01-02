# How GeoGames is built

A static site that is complete by itself, and an optional server for online rooms and Street View. Both run the same game engine.
TypeScript everywhere (strict), React 19, Vite, MapLibre GL for the globe, Node with `ws` for the server. No database, no accounts.

```
             shared/   types, engine, rules, geometry (no browser, no Node)
            /       \
      src/ (browser)  server/ (Node)
      React, globe    rooms, WebSocket, Street View lookup
            \       /
          public/data   made by scripts/, never by hand
```

## Folders
| Folder | What is in it |
|---|---|
| `shared/` | **the game itself.** `types.ts` is the contract between all parts; `session.ts` the engine; `games/` the twelve minigames |
| `src/map/` | the globe: drawing, camera, finer outlines while zooming, clicks, the green fan, Street View loading |
| `src/minigames/` | the question card and input of each minigame, on top of the globe |
| `src/screens/` | the pages: Home, Customize (`Setup.tsx`), Learn, Settings, Online, Room, Game, Results, Review |
| `src/ui/` | shared parts: page frame, tiles, energy bar, dialogs, sounds, designs, stored setups |
| `src/net/` | where a game runs: on this device (`local.ts`), in a room (`online.ts`); finding the server; Discord |
| `server/` | HTTP and WebSocket server, rooms, limits |
| `scripts/` | builds the data and some tables; `host.ts` is `npm run host` |
| `public/data/` | regions, countries, cities, outlines, flags ([DATA.md](DATA.md)) |
| `tests/`, `e2e/` | unit tests (Vitest), browser tests (Playwright) |

Most files start with a comment that says what they are for.

## One question from start to end
1. A page starts a game with a `GameConfig`. On this device `createLocalGame` runs a `GameSession` in the browser; in a room the server runs it.
2. `GameSession` picks a minigame, a region and an item, and lets the minigame build the round: question, solution and grading.
3. Everybody gets a `SessionView`. It holds the question but **never the solution** until the round is over.
4. `Game.tsx` shows the frame (energy, time, Skip), `Stage.tsx` the globe and the card of the minigame.
5. The answer goes back through `GameClient.submit`. The engine grades it, adds points and energy and sends a view with the phase `reveal`, now with the solution. Path games also report every step through `GameClient.progress`, so that it pays at once and an unfinished way still counts.
6. After 1.6 to 3.2 seconds the engine goes on by itself.

Phases: `loading → question → reveal → question → … → finished`, or `error`.

`GameClient` is the same surface for local and online games, so no screen has to know where the game runs. The engine has no clock of its own: whoever runs it calls `tick()` about five times a second and passes in `now()`. Randomness comes from a seed. Both make it testable.

## The engine (`shared/`)
| File | Job |
|---|---|
| `types.ts` | all data shapes and network messages. Change it first, then follow the compiler |
| `session.ts` | round flow, energy, boost, climb, choice of the next question, Learn |
| `scoring.ts` | what a score is worth as points, energy and verdict |
| `minigames.ts` | name, level, usual time and time limit of each minigame |
| `games/common.ts` | `GameDef`, what a minigame has to provide |
| `games/names.ts`, `places.ts`, `routes.ts`, `stats.ts` | the rules of the twelve minigames |
| `fame.ts`, `famous.ts` | how well known places are |
| `text.ts` | comparing names: typos, other languages, suggestions |
| `geo.ts`, `path.ts`, `land.ts`, `landmass.ts` | distances, borders, shortest way over land, separate parts of countries |
| `config.ts` | default setups, strict check of foreign input, share links |
| `*.table.ts` | made by scripts, do not edit |

## Server (`server/`)
| Address | What |
|---|---|
| `GET /health` | says that this is a GeoGames server; the site shows online play only after this answers |
| `GET /api/maps` | the Google key for the players' browsers, or `null` |
| `GET`, `POST /api/discord/token` | swaps Discord's login code for a token |
| `/ws` | rooms, messages as in `ClientMsg` and `ServerMsg` |
| everything else | the built site from `dist/` |

Rooms live in memory, so there can only be one instance. Everything that arrives is checked in `protocol.ts` and `validateConfig`. Limits per room and address are in `rooms.ts`, `app.ts` and `protocol.ts`; the values a host should know are in [HOSTING.md](HOSTING.md#limits).

## Rules that must hold
- **No answer in a question.** A test checks it for every minigame.
- **The Google key never gets into the public site** or the repository. Only a running server hands it out.
- **No other hosts.** Fonts, flags, data and the map worker come from the site itself, because Discord blocks the rest. The one exception is Google Street View, which is therefore off inside Discord.
- **Relative addresses only.** The same build runs under `/geogames/`, at a server's root and inside Discord.
- **No foreign text as HTML**, and no foreign setup without `validateConfig`.
- **Stored setups, profiles and share links keep working.** Read old formats, never reuse a letter in `LETTER` (`config.ts`).
- **Colours only from the tokens** in `src/ui/theme.css` ([DESIGN.md](DESIGN.md)).

## Working on it
```sh
npm install
npm run dev         # the site, reloads while you edit
npm run server      # in a second terminal, for online play
```
A single minigame on its own: `http://localhost:5173/src/minigames/dev.html?game=line-city&region=world&players=3&seed=2`

### Tests
| Command | Checks | Takes |
|---|---|---|
| `npm run typecheck` | types | seconds |
| `npm test` | engine, data, server, globe and interface logic | a few minutes |
| `npx vitest run tests/stats.test.ts` | one file | seconds |
| `npm run e2e` | the built site in Chrome: every minigame, online play, layout and number of words | several minutes |

Some tests guard decisions rather than bugs, so a failure may mean "is this really wanted?":
- `engine-data.test.ts` plays Survival with simulated players and checks how long they last and how the difficulty rises.
- `stats.test.ts` checks how likely Match up rounds are to be solved.
- `ui-contrast.test.ts` checks all eight designs, light and dark, for readable contrast.
- `e2e/system.spec.ts` checks that every page lines up and stays below its word limit.

### Publishing
A push to `main` runs all checks on GitHub and then publishes `dist/` to GitHub Pages (`.github/workflows/deploy.yml`). If one check fails, the old version stays online.

## How to …
**Change the balance.** Usual times and levels: `shared/minigames.ts`. Energy: `ENERGY` and `BOOST` in `shared/session.ts`. Points and what counts as close: `shared/scoring.ts`. Then run `npx vitest run tests/engine.test.ts tests/engine-data.test.ts` and update the tables in [GAME.md](GAME.md).

**Change how many statistics Match up shows.** `STATISTICS` in `shared/games/stats.ts`: a number, or `'as needed'`.

**Add a minigame.**
1. `shared/types.ts`: its id in `MINIGAME_IDS`, its `Question`, and if needed new `Answer` and `Solution` types.
2. `shared/minigames.ts`: name, level, seconds, regions and usual time.
3. `shared/games/`: a `GameDef` (see the comments in `common.ts`), listed in `games/index.ts`. If closeness counts, add it to `GRADED` in `scoring.ts`.
4. `shared/config.ts`: the next free letter in `LETTER`.
5. `src/minigames/`: its card, listed in `Stage.tsx`; `src/ui/scenes.tsx`: its picture; `src/ui/setup.ts`: a reason in `whyNot` if it cannot be played everywhere. If it is answered with a name, also `NAME_GAMES` in `src/ui/catalog.ts`.
6. `npm run playable`, then a row in [GAME.md](GAME.md). The compiler and the tests name most of what is missing.

**Add a region.** An area: `scripts/data/config.ts`. The inside of a country: `subconfig.ts` as well. Then `npm run data`, and its name in `src/ui/catalog.ts`.

**Add a design.** Its tokens for light and dark in `src/ui/theme.css`, its material in `designs.css`, its fonts in `design.ts`, a row in [DESIGN.md](DESIGN.md), and its name in `tests/ui-contrast.test.ts`.

**Change the pictures of the minigames.** `src/ui/scenes.tsx`; the map shapes in them come from `npx tsx scripts/build-scenes.ts`.
