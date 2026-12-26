# GeoGames: design and build plan

Twelve geography minigames on one 3D globe, sampled from whatever regions and games the player allows.
Runs on GitHub Pages alone; online play appears only when a game server answers. Also runs as a Discord Activity.

`shared/types.ts` is the contract. This file explains behaviour. If they disagree, the types win.

## Modes
| Mode | Clock | Ends | Together |
|---|---|---|---|
| survival | one energy bar | energy reaches 0 | team shares energy; the first right answer moves on |
| casual | none | when the player finishes it | same |
| versus | per-question timer (or none) | after `rounds` | everyone answers the same question, highest total wins |
| learn | none | never by failure: every item is asked, misses come back until mastered | same |

Solo versus is allowed (a scored run of N rounds). "Quick duel" = versus, 10 rounds, one minigame.

**The climb.** Everything goes from easy to hard: how well known the places are (`shared/fame.ts`; cities by a hand-made list of 324 world-famous ones first, `shared/famous.ts`), the variant asked (`extra`: distinctive outlines, short routes and simple figures first), and how close an answer has to be (`strictness`). One number 0..1 stands for all of it (`heat()` in `shared/session.ts`): in survival and casual (`climb`) 0 at the first question, 0.35 at question 20, 0.6 at 40 and 1 at 80, difficulty 2 and 3 starting at 1/3 and 2/3 of that way; in versus over the rounds and in Learn over the deck 0 → 0.55, 0.15 → 0.8 or 0.35 → 1 by difficulty. Some easier ones always stay in the mix. Before question 40 come only places most people have at least heard of (Bolivia, Laos, Tbilisi, Riga); dependent territories, capitals of tiny states and cities known to few follow after that. Where figures mislead about how well known a country is, `KNOWN_LIKE` in `shared/fame.ts` corrects it by hand. Border hop has 2 to 3 countries between at first, up to 4 later and 5 at the very hardest, Short trip never more than 4.

**Levels** (`level` in `shared/minigames.ts`) only decide when a minigame is asked in survival: level 1 (Find it, Name it, Flags) alone for 5 questions and later one in five; level 2 (Capitals, Pin the city, Outline) from question 6; level 3 (On the line, Border hop, Short trip, Figures, Match up, Where am I?) from question 13, up to 40 %. Difficulty 2 and 3 start this 6 and 12 questions further on. A level nobody chose is replaced by the next easier one, or else by the easiest there is. Versus runs through the mix of 20 questions in however many rounds it has.

**Usual time and what is at stake** (`usualSeconds` in `shared/minigames.ts`, estimated from the steps an answer takes; `shared/scoring.ts`, `ENERGY`). Values of the first question; "plus" is a right answer in the usual time without a boost.

| Minigame | Usual time | Drain per s | Cost in that time | Plus | Idle, over after | Versus, perfect |
|---|---|---|---|---|---|---|
| Flags, Name it (choice) | 3.5 s | 5.7 | 20 | +19 | 10 s | 200 |
| Outline, Capitals (choice) | 4 s | 5.3 | 21 | +20 | 11 s | 300 |
| Find it | 5 s | 4.6 | 23 | +22 | 13 s | 400 |
| Flags, Name it (typed) | 5.5 s | 4.4 | 24 | +23 | 14 s | 400 |
| Outline, Capitals (typed), Pin the city | 6 s | 4.1 | 25 | +24 | 14 s | 400 |
| Figures | 9 s | 3.2 | 29 | +29 | 18 s | 600 |
| On the line | 14 s | 2.5 | 35 | +36 | 24 s | 1,000 |
| Match up, 3 places | 16 s | 2.3 | 37 | +39 | 26 s | 1,100 |
| Border hop, 2 between | 18 s | 2.1 | 39 | +41 | 28 s | 1,300 |
| Match up, 4 places | 21 s | 2.0 | 41 | +44 | 31 s | 1,500 |
| Where am I? | 25 s | 1.8 | 44 | +48 | 34 s | 1,800 |
| Short trip, 3 between | 26.5 s | 1.7 | 45 | +49 | 35 s | 1,900 |
| Border hop, 4 between | 28 s | 1.6 | 46 | +50 | 37 s | 2,000 |

**What a score earns.** In graded games (Where am I?, Pin the city, On the line, Border hop, Short trip, Figures, Match up) everything is smooth, with a last jump for near-perfect answers (`curve`). Points follow it directly. Energy uses it from a score of 0.15 up; 0.08 to 0.15 earns nothing, and only below that (a wild guess), or for a skip or no answer, it costs. Where hardly anybody is exact (Where am I?, Pin the city, On the line, Figures) a perfect answer wins 1.4 times the usual plus, a good one about the usual. Shown as perfect from 0.9, good from 0.5, fair from 0.08, else miss. The other games are right or wrong.

**Survival.** See "Survival, new rules" below. The numbers are `ENERGY`, `BOOSTS` and `levelMix` in `shared/session.ts`. T is the usual time, `pace` = 1 + (usual time of all questions so far / 5.5 s) / 31:
- the run starts at 60 of 100
- the drain takes `24 * (T / 5.5)^(0.4 / √pace) * pace * level` in the time T: idle, the first question ends the run after 12 to 14 s (longer in slow minigames), later in half of that
- `level` = 0.45 + 0.55 * bar / 60, by the bar as it was when the question came: a full bar runs out fast, a nearly empty one leaves a chance
- a miss or skip costs 7 on top; from half a bar a single one is not the end within the first 30 questions
- an answer wins `1 - exp(-0.75 * (T / 5.5)^0.4 * boost * share)` of what is missing up to 80, `share` being what its score earns: low bars recover fast, and nobody gets far above the start
- boosts: 1.1, 1.2, 1.3 from 3, 5, 8 in a row

Medians of 75 simulated runs with the default setup and, in brackets, with all minigames (tests/engine-data.test.ts; pace as a share of the usual time, reveals not counted). Newcomer (pace 1.15, right 85 % at first, 35 % half way up the climb): 41 s (45). Average (pace 1, 95 → 60 % at the top): 91 s (90). Good (0.72, 100 → 75 %): 2:12 (2:11). Never wrong and quick (0.57): 3:51 (3:22). Guessing one of four blindly: 12 s (15). Average and good players are between 35 and 65 for 70 to 80 % of the time and practically never above 70. One minigame alone carries the average player 85 to 130 s.

**The solution** is shown after every question in every mode, whatever ended it, and moves on by itself (`REVEAL_MS`): 1 s when right in survival and Learn, else 2 s; 3 s for routes, Match up and versus with several players (2 s when right in survival and Learn); half a second more when the energy is gone. `next()` goes on earlier, not in the first 300 ms, online once everybody connected has called it. In Learn the client can `hold(true)` it until `next()`. Stopping during a question shows its solution as well.

**No quick returns.** In survival, versus and casual no territory, nor a city or capital in it, comes back within 15 questions in any minigame if the pool allows; in small pools it rests as long as possible (`REST` in `shared/session.ts`).

**Round flow.** loading → question → reveal → question … → finished. Reveal starts when all connected players answered, or time runs out, or (team modes) someone scores >= 0.95 (survival: 0.5). Skip counts as an answer with score 0. After the reveal the next question comes by itself (see "The solution").

**Sampling.** Each round draws a level, then one of the allowed (region, minigame) pairs of that level that are playable with the data, then an item as well known as the climb asks for, avoiding recent repeats and cities next to recent ones. Everything uses the injected seeded RNG.

## Regions and pools
Region kind world/area → countries with that region id and `tier <= config.tier`. Kind country → its subdivisions.
Tier 1 is about 90-110 well-known countries, tier 2 adds every other sovereign state (UN members, Vatican, Palestine, Kosovo, Taiwan), tier 3 adds dependent territories.

Areas: world, europe, north-america, central-america, caribbean, south-america, asia, east-asia, southeast-asia, south-asia, central-asia, middle-east, africa, north-africa, west-africa, central-africa, east-africa, southern-africa, oceania (label "Oceania & Pacific"), pacific-islands.
Countries: DEU USA FRA ESP CAN MEX GBR ITA BRA ARG AUS IND CHN JPN CHE AUT NLD POL TUR RUS ZAF IDN COL SWE NOR KOR.
France = 18 regions, Spain = 17 autonomous communities + 2 cities, Italy = 20 regions, UK = 4 countries or ITL1 regions (whichever the source geometry gives cleanly), others first-level.

## Minigames
| id | What happens | Score (0..1) |
|---|---|---|
| streetview | a Google Street View scene to look around in; place a pin on the globe | `exp(-km/s)`, s = 1950 → 750 with strictness on the world, scaled by region size |
| flag-name | flag → name (type, 4 choices, or click on the map) | 1 / 0 |
| territory-name | highlighted shape → name | 1 / 0 |
| outline-name | the bare outline of a place, nothing around it → name | 1 / 0 |
| capital-name | marked capital → city name | 1 / 0 |
| city-locate | city name → click; only names that say which city is meant (London, not Birmingham) | `exp(-km/s)`, s = 910 → 350 with strictness on the world, scaled by region size |
| line-city | city + a direction, a quarter of the way round the earth; type any city in that direction, at least 500 km away | `(1 - angle / halfAngle)^2`, `halfAngle` 45 → 25 degrees with strictness |
| territory-click | name → click it, with or without borders | 1; a miss gives 0 and says what was clicked |
| country-path | connect two countries by naming countries; nothing but named countries is drawn | `optimal/used`; 0 if not connected |
| city-path | connect two cities with the shortest route through countries | `clamp(1 - 2.5*(len/best - 1) - 0.1*unneeded)`, where `unneeded` counts named countries the route does not use; 0 if not connected |
| stat-guess | guess the figure | ratio error r = max/min: `clamp(1 - ln(r)/ln(4))`; bounded stats (%, years) use absolute error over the pool's spread |
| stat-match | table of stats, match rows to countries | share of rows correct |

**country-path colours.** Start and end have two colours (yellow, blue). A named country connected (through named countries) to the start or end takes that colour; one connected to neither is grey. Separate parts of a country (Kaliningrad) count each by itself, see "Fourth pass", point 24. When both ends join, the puzzle is solved and submits. No coastline or other borders are ever drawn.

**line-city sector.** The angle is seen from the origin city; `sectorScore` in `shared/geo.ts` gives angle and score, and the colour of the fan. Only directions that run mostly over inhabited land with several known cities within 8 degrees are asked.

**city-path length.** The exact shortest way from city to city on the land of the countries named and of both ends (`shortestRoute` in `shared/land.ts`, on `land.json`): great circles that bend only at corners of coasts and closed borders, so it goes round bays, lakes drawn as water and countries that are not on the list. Water up to about 3 km across (Bosphorus, Suez, river mouths) counts as land; the outlines are simplified by 2 km, so a line may lie a few kilometres off the drawn shore. A country that would save less than 1 km is left out. Separate parts (Kaliningrad, Cabinda, Alaska) hang on only over land, see "Fourth pass", point 24. No way over land (Palermo, Copenhagen): such pairs are not asked.

## Modules and ownership
Only edit files you own. Need a contract change? Report it instead of editing `shared/types.ts`.

| Owner | Files |
|---|---|
| data | `scripts/build-data.ts`, `scripts/data/**`, `public/data/**`, `tests/data*.test.ts`, `docs/DATA.md` |
| engine | `shared/**` except types.ts, `tests/engine*.test.ts`, `tests/shared*.test.ts` |
| server | `server/**`, `src/net/**`, `scripts/host.ts`, `Dockerfile`, `docs/HOSTING.md`, `docs/DISCORD.md`, `tests/server*.test.ts` |
| globe | `src/map/**`, `src/minigames/**`, `tests/map*.test.ts*` |
| shell | `index.html`, `src/main.tsx`, `src/App.tsx`, `src/screens/**`, `src/ui/**`, `tests/ui*.test.ts*` |

### Exports others rely on
```ts
// shared/data.ts (engine)
export type LoadJson = (path: string) => Promise<unknown>;      // path relative to public/data
export class GameData {                                         // caches everything
  constructor(load: LoadJson);
  world(): Promise<WorldData>; sub(alpha3: string): Promise<SubdivisionData>;
  cities(): Promise<City[]>; land(): Promise<LandFile>;             // land.json only for Short trip
  geo(which: 'world' | string /* alpha3 */): Promise<GeoJSON.FeatureCollection>; // topojson decoded, feature.id = Territory.id
}
// shared/text.ts:   normalize(s), matchesName(input, names: string[]): boolean (typo tolerant), search<T>(query, items, getNames, limit): T[]
// shared/geo.ts:    distanceKm, bearing, destination, greatCircle(a, b, n): LngLat[], offLineKm(origin, bearing, lengthKm, p)
// shared/minigames.ts: MINIGAMES: Record<MinigameId, MinigameMeta>
// shared/config.ts: DEFAULT_CONFIG, validateConfig(unknown): GameConfig | null (strict, used by the server on untrusted input),
//                   encodeConfig(c): string (URL safe), decodeConfig(s): GameConfig | null, quickDuel(game, regionId): GameConfig
// shared/path.ts:   connection(ids, from, to, neighborsOf) → { colorOf(part): 'from'|'to'|'none', connected }, fewestSteps, hopsFrom; all over parts of countries
// shared/landmass.ts: landmassOf(id, at) → part such as "RUS/1", partsOf(id), countryOf(part), mainPart(id) (null: no clear one), partNeighbors(part, neighborsOf)
// shared/land.ts:   shortestRoute(from, to, land, allowed?) → { ids, lengthKm, line } | null
// shared/session.ts:
export interface SessionDeps { data: GameData; now(): number; seed: number; resolvePano?(near: LngLat): Promise<{ pano: string; at: LngLat } | null> }
export class GameSession {
  constructor(config: GameConfig, players: PlayerInfo[], deps: SessionDeps);
  onChange: (() => void) | null;
  start(): Promise<void>;
  submit(playerId: string, answer: Answer): void;
  next(playerId: string): void; finish(): void;
  addPlayer(p: PlayerInfo): void; setConnected(playerId: string, on: boolean): void;
  tick(): void;                      // call about 5x per second; handles timeouts and energy using deps.now()
  view(): SessionView;
  questionId(): string | null;
}
// src/net/local.ts  (server owner): createLocalGame(config, names: string[], data, resolvePano?): GameClient
// src/net/online.ts (server owner): probeServer(url): Promise<HealthResponse | null>; class RoomConnection { connect, room, client: GameClient, setConfig, start, … }
// src/net/serverUrl.ts: resolveServerUrl(): string | null   order: ?server= → saved → server.json → same origin
// src/net/discord.ts: isDiscord(), initDiscord(): Promise<{ instanceId, name, avatar? } | null>
// src/map/index.ts  (globe): MinigameStage: React component, see below; mapsKey get/set; googlePanoResolver()
export interface StageProps {
  view: SessionView; meId: string; data: GameData;
  onSubmit(a: Answer): void;
}
// <MinigameStage> fills its parent (position: absolute; inset: 0). It draws the globe, the prompt card and the answer controls
// for the current question, and the solution during 'reveal'. It does NOT draw timer, energy, scores, Next or Skip: the shell does.
// The shell keeps the top 64 px and the bottom-right corner (220 x 64 px) free of stage controls for its HUD.
```

## Constraints everyone keeps
- All asset and data URLs are relative (`import.meta.env.BASE_URL` is './'). The page may live at /geogames/, at a server root, or in Discord's sandbox.
- Discord's CSP blocks third-party hosts. Fonts, flags, data and the MapLibre worker are same-origin files. The only external hosts are Google Maps (never in Discord) and Esri World Imagery (through the `/esri` URL mapping in Discord).
- Never put the answer in a `Question`. Never render remote strings as HTML.
- Usable from 360 px wide up; keyboard first for typing games; visible focus; reduced motion respected.
- Colours, type and shape come from the tokens in `docs/DESIGN.md`: four designs, each light and dark.
- Attribution for each data and imagery source is visible in the app.

## Delivery
CI typechecks, runs unit tests, builds and deploys `dist` to GitHub Pages. E2E runs against the built site in Chrome.

## Second pass (after the playtest)
- `shared/playable.ts` (engine): `itemCount(regionId, game, tier): number`, synchronous, from a table generated by `npm run playable`; 0 = cannot be offered. A test fails when the table no longer fits the data.
- Learn can be continued: `SessionDeps.mastered?: string[]` skips known items, `GameSession.masteredKeys(): string[]` lists them (stable across sessions with the same data). `createLocalGame(config, names, data, resolvePano?, mastered?)` passes both through.
- Local games: `client.setPaused(on)` stops the clock (menu, tab hidden).
- When time is about to run out, the stage submits its current draft: a placed pin, a number, typed text, a connected route, a filled table.
- Survival's headline result is correct answers, not rounds survived.

## Third pass: simpler start (user feedback; replaces what earlier sections say about Home, Setup, Quick duel and Just for fun)
Principle: far less text everywhere. Controls carry a short label and an icon; no blurbs, no explanatory sentences, no summaries in prose. Something that truly needs explaining goes behind a small "?".

**Home.** Two very large buttons, *Survival* and *Versus*. Each starts at once with its own last setup. Under each a smaller *Customize* button. Below them one *Learn* button. Header: logo, design button, settings. Nothing else: no "Your game" headline, no descriptions, no Quick duel, no Just for fun, no Profiles entry.
- Versus: with a server it first asks *This device* or *Online* (two big buttons); without one it goes straight to pass and play.
- A short line appears only when there is something to act on: an open room, an invite, a learn session to continue.

**Customize** (`#/customize/survival`, `#/customize/versus`). The two modes keep separate setups. Order: profiles as a row of chips (built-in and own, plus Save), places, minigames, then *More options* folded away (which countries, difficulty, answers, borders, cities, rounds, time, players, different games per place). Start always reachable. A profile applies to the mode being customized. One minigame and ten rounds, the former quick duel, is simply a versus setup.

**Settings** also lists the profiles, to rename, duplicate, share, import and delete.

**Learn** (`#/learn`). Never a random mix. Choose a place, then see one tile per minigame with its progress ("12 / 44"); a tap starts exactly that one. One place and one minigame per session, no clock, stop at any time, progress kept per place, minigame and country set, with a way to start that one over. This replaces Just for fun: `casual` stays in the engine and for old links, but the app no longer offers it.

## Survival, new rules (user feedback; replaces all earlier rules for survival)
Fast and without a break. One energy bar is the only clock.
- **Energy** 0..100, always the same bar with the same maximum. It drains visibly fast from the first question and faster and faster. No timer per question (`msLeft` is null, `timeLimit` is ignored). A right answer refills part of it, a wrong answer or skip costs some.
- **No pauses.** Submitting shows the solution for a moment (see "Fourth pass", point 6), then the next question comes by itself. The next question is prepared while the current one runs, so nothing is waited for. The menu does not stop the drain, and neither does a hidden tab.
- **Harder and harder**, continuously and in every respect: from famous and large to obscure and small places, from easy to hard variants, up to the chosen limits.
- **Feedback** is a brief flash (`view.last`), never something to read or dismiss.
- **The end** comes the moment energy is empty. Then the result, and a review of all questions (`view.history`): right or wrong at a glance, each can be opened on the globe with the correct solution.
- **Teams** share the bar. The first right answer from anyone moves everyone on; otherwise once all have answered.
- Looks: no battery icon and no number needed; a big, prominent bar at the top that is impossible to miss, changes as it runs low, and jumps when energy is won or lost. Hardly any text.
- The default survival setup uses the quick games; the long puzzles can be added in Customize and drain in proportion to their length.
- **Boost.** Right answers in a row raise a boost level (at 3, 5 and 8 in a row) that multiplies the energy won; a miss or a skip takes energy away and drops the boost to zero, a fair answer leaves it as it is. In teams the row belongs to the team.
- **Animation.** The bar is the star and must feel satisfying: a win shoots up with a slight overshoot and a glow running along it; a loss knocks a chunk out that lingers in another colour and then drains away, with a short shake; each boost level visibly charges the bar up; the last quarter pulses, faster as it empties. Only transform and opacity, 60 fps, never delaying input. Reduced motion gets plain colour changes. No sound unless switched on in Settings.

## Where am I? is Street View only (user feedback; replaces the satellite fallback everywhere)
The player stands in a real Google Street View scene, can look around 360 degrees, zoom and move, then places a pin on the globe. Never an image from above.
- Without a working key, inside Discord, or online when the server cannot look up places, the game is not offered at all; Customize and Learn show it as unavailable ("needs a Google key", linking to Settings). A mix that contains it simply plays the other games.
- The engine never emits a streetview question without `pano`. It retries other places; if none is found it picks another game, and if there is no other game it reports an error in plain words.
- If a scene fails to load for a player, the round does not count against them.
- Satellite tiles, the Esri attribution and the `/esri` Discord mapping are removed.

### Where the Google key comes from (user decision)
The public site never contains a key. The game server hands one to the clients that use it: `GET /api/maps` → `{ "key": string | null }`, from `GOOGLE_MAPS_BROWSER_KEY`, else `GOOGLE_MAPS_API_KEY`. The client asks once a server has been found, keeps the key in memory only (`setSessionMapsKey(key | null)` in src/map, never stored or logged), and offers Street View in online and local games while that server is reachable. A key the player entered in Settings still works and comes first. `/health` never contains the key.

## Map detail grows with zoom (user feedback)
`geo/world.topo.json` stays small for a quick start. Finer shapes load on demand when the player zooms in and replace the coarse ones without flicker, gaps between neighbours, or a change of colours, hover or hit results. At every zoom a player can reach, coasts and borders look smooth, small countries included. Same for the subdivision maps.

## Fourth pass: user feedback after playing (overrides everything above)
1. **Energy bar.** One plain, thick bar and nothing inside or beneath it: the three small boost bars are gone, no marks, no black end cap. The boost is a badge (×1.1, ×1.2, ×1.3) at the end of the bar that appears only while there is one, and the bar itself glows with it.
2. **Every minigame has a known difficulty.** "Outline" (shape alone) is much harder than "Name it" (marked on the map). `MINIGAMES[id].level` (1 easy and quick … 3 hard or slow) drives both when a game is asked in survival and what it is worth.
3. **Easy at the start, then harder.** Survival begins with level 1 games about the best-known places. Level 2 comes in after a few questions, level 3 later; places become less known at the same time. If only hard games were chosen, they start with the best-known places.
4. **Reward follows effort.** Energy won = what the level is worth × how good the answer was × boost. Easy, quick games give clearly less than hard or slow ones. Versus points follow the same levels.
5. **Closer is better.** In games that measure distance (Pin the city, Where am I?, On the line, Figures) the reward grows smoothly up to a clearly bigger one for a near-perfect answer; only a really poor answer costs energy.
6. **The solution is always shown briefly before the next question,** in survival too: about 1 s after a right answer, about 2 s after a wrong one. It moves on by itself; Enter, click or tap moves on at once. Energy stands still meanwhile (`drainPerSec` 0) while the gain or loss runs on the bar. This is no pause a player can ask for. Survival uses the normal `reveal` phase for it.
7. **Random start position.** "Find it", "Pin the city" and flags answered on the map start at a random position of the world, unrelated to the answer. The `view` hint is gone; the client picks the position from the question id, so everybody online gets the same one. Regions that fit the screen still start centred.
8. **Cities are not only capitals.** "Pin the city" and every other game with cities mixes famous cities of all kinds from the start (New York, Barcelona, Sydney, Rio, Munich beside Paris and Tokyo). Capitals only is a choice in Customize, not the default. How well a city is known decides when it comes, not whether it is a capital: a capital hardly anyone knows is a late question.
9. **Easy first, then harder, everywhere.** The rule of point 3 holds for all content (countries, flags, outlines, cities, lines, routes, figures) and all modes: survival without end, versus from the first to the last round (everyone gets the same questions), Learn from the best known to the least known. The chosen difficulty sets where the climb starts and how high it goes.
10. **On the line** is a direction from a city, not a corridor (user's reference picture). The area is a sector that opens from the city, `halfAngle` (45, down to 25 when harder) degrees to both sides, a quarter of the way round the earth long. The score depends on the angle off the direction seen from the city: `(1 - angle / halfAngle)^2`, 0 outside the sector or nearer than `minKmFromOrigin`. One function in `shared/` gives the score and the strength of the colour, so that the picture never lies. The answer says how many degrees off it was, with the kilometres to the line as the smaller figure.
11. **Match up ("Which is which?") is rebuilt.**
   - **Simple statistics.** Start with population and area, then income per person (GDP per person) and life expectancy. City share, internet users and forest come only late. Birth rate, CO₂, density and total GDP are not used here. How many places and statistics: see point 22. Inside a country with only population and area, two statistics always.
   - **Clearly different numbers.** The places of one round are chosen so that the figures tell them apart: far from each other in every column, and in different orders from column to column. This is judged automatically by how likely a player with rough knowledge is to solve it (simulated guesses with noise): about 90 % at the start, falling to about 55 % late. Well-known places first. Rounds vary.
   - **Readable numbers.** Two meaningful digits, whole and in words: "84 million", "360,000 km²", "$61,000", "81 years", "33%". One scale and one unit per column where it reads better, no decimals unless a difference would vanish. The same formatting everywhere figures appear (Figures, review, results).
   - **Drag and drop.** Place cards (flag or shape, and name) are dragged onto the figures they belong to. They follow the finger or mouse, targets react, cards snap in, a card dropped on an occupied slot swaps, one dropped outside flies back. **Clicking the places in order works just as well:** the next free slot is marked, a click on a card flies it there and the following slot is marked; a click on a placed card takes it back. Keys 1-4 do the same.
12. **Close is not wrong.** In games answered by closeness (Figures above all, also Pin the city, Where am I?, On the line) and in Match up with some rows right, there is no line below which an answer simply counts as a miss. The better the answer, the more energy; a mediocre one still gains a little, a weak one gains nothing, only a wild guess or a skip costs energy.
    - **Stricter with time:** early in a run a rough idea is enough (for a population, being off by a factor of 2 still gains well), later one has to be closer for the same reward (a factor of 1.3), step by step along the same climb as the difficulty. Versus and Learn use the strictness of their chosen difficulty and round in the same way.
    - The streak for the boost grows with good answers, holds with mediocre ones and ends only with a loss.
    - The feedback says how close it was, not "wrong": gold for near-perfect, green for good, a neutral tone for mediocre; red and the cross only when energy was lost.
13. **Short trip shows only what is known,** exactly like Border hop: the globe is empty apart from the start and the end country with their two marked cities. No other borders, no coastlines, no land or sea to tell apart. Each country the player names appears where it is. **When it is finished, the shortest way is drawn:** the countries it crosses appear one after another with their names, and the line runs from the first city to the second along the true shortest way, with its length. The player's own way stays visible beside it in their colour, so that the difference can be seen. In survival this must be readable within the brief reveal.
14. **Naming countries feels good (Border hop and Short trip).**
   - Every named country appears on the globe the moment it is entered: it pops up at its place, filled and with its name, joined to its neighbours. Connected to the start it takes the start's colour, connected to the end the end's, otherwise grey until a link reaches it; then the colour flows into it. The globe moves gently so that everything named stays in view. The input is empty and ready at once.
   - A name that does not count says why on the globe, not in a sentence: already there, it jumps once; unknown, the field shakes.
   - **The last link is the moment:** the two colours run towards each other through the chain, meet, the whole chain lights up as one from start to end, the cities or countries at both ends pulse, with the sound for success. Then it is finished by itself in both games, without a button, and the shortest way is drawn (point 13). The better the result, the stronger the effect: gold for the best possible way.
   - It never delays: the answer counts at the moment of the last link, the animation runs during the reveal.
15. **The way in Short trip stays on land and inside its countries.** The line is the shortest way that never leaves the land of the countries it goes through: round bays and gulfs, not across them, and never through a country that is not on the list. This holds for the best way, the player's way, the length shown and the score alike; the older approximation (straight lines inside a country) is replaced.
    - Tolerance only where the map itself is coarse: up to about 5 km of water, so that the Bosphorus or a river mouth is no obstacle. Large lakes the map shows as water count as water.
    - Cities that cannot be reached over land from the other one (Palermo, Copenhagen, Palma) are never asked. Islands with a land border on them (Ireland, Hispaniola, Borneo, New Guinea, Tierra del Fuego, Timor) work within themselves.
16. **The correct answer is always shown,** in every minigame and every mode, whatever happened: right, wrong, close, skipped, time over, and also after the last question before the results, including the one that used up the energy in survival. It stands in the headline and on the globe at the same time. No saving of text or time may remove it. (Only a Street View scene that failed to load has none.)
17. **Survival is stressful from the first second to the last** (overrides the gentle start in point 3 for the clock; the questions still start easy). Only right answers keep the player above water; there is never a comfortable cushion.
    - Doing nothing on the first question ends the run in about 12-14 s; later in about 6. The run starts with the bar at about 60 %, not full.
    - Every question costs a noticeable part of the bar, about a quarter to a third at a normal pace, whatever the minigame: the drain is scaled by how long that minigame normally takes, so slow ones are just as tense and no more unfair.
    - A right answer at a normal pace gives back about what the question cost, a quick one more, a slow one less. So a player who is right and quick climbs a little, one who hesitates sinks, one mistake hurts and two in a row bring the run to the edge.
    - Target, by simulation: an average player spends most of the time between 25 and 60 %, is above 80 % in less than a tenth of it, and drops below 25 % at least once in every 5 questions. A boost gives relief for a moment, never safety.
    - The bar moves so fast that one sees it run; from 30 % downwards everything tightens: colour, pulse, a heartbeat that speeds up, a dark edge round the picture. Reduced motion and mute respected.

18. **Reward in proportion to the time a minigame takes** (replaces the fixed worth per level in point 4). One table holds the usual time of each minigame and answer mode; the plus for a right answer grows with it. Match up, Border hop, Short trip and Where am I? give a lot more than a flag or a click: as a guide +15 for something that takes 4 s, +30 for 10 s, +50 for 25 s and more. The drain is slower in the long ones, so that they can be played at all, but they still cost more of the bar than a quick one: more at stake, more to win. Versus points follow the same table without the limit of the bar (for example 400 for a flag, 2,000 for Match up, in round numbers). Partly right answers get their share.
19. **Feedback after every question, then on by itself, in all modes.** There is no "Next" button any more, neither in survival nor versus, Learn or online. After every answer the player sees at one glance:
    1. **how good it was:** the verdict's tone and the plus or minus, with one figure where closeness counts ("412 km", "4°", "2 of 3");
    2. **what would have been better:** the right country, city or figure, the best city on the line, the shortest way, the right places in Match up, shown on the globe beside the own answer.
    Then the next question comes by itself: about 1 s after a right answer in survival and Learn, about 2 s after anything else, up to 3 s where there is more to see (routes, Match up, several players in versus). Enter, click or tap moves on earlier (not in the first 300 ms). Online everybody moves on together: when all have tapped or the time is over. Pass and play goes on to the next player's "Ready" by itself.
    In Learn only, turning or zooming the globe during the feedback holds it until the next tap, for those who want to look around.
    The review at the end of a survival run stays.
20. **Typing and Enter is the answer, at once.** In every game with a text field one Enter, or one click or tap on a suggestion, submits. No second step to confirm, in "On the line" above all, where choosing the city and confirming it used to be two. Enter takes the marked suggestion (the best match, always the first one unless the arrow keys moved it); text that matches nothing shakes the field and costs nothing, the same for a city too close to the start. The "Answer" button remains only as the tap target beside the field for phones. In Border hop and Short trip Enter adds the country in the same way.
21. **Figures are entered in their natural scale.** The unit stands ready beside the field and already contains the size: "[ 84 ] million", "[ 357 ] thousand km²", "$ [ 61 ] thousand", "[ 81 ] years", "[ 33 ] %". The player types one to three digits, never zeros. The scale is chosen so that the right answer lies between 1 and 999 in it (Germany million, Iceland thousand); that this gives the rough size away is intended. A decimal is allowed ("1.4"), nobody needs one. Whoever types a whole number anyway ("84000000", "84m", "84 million") is understood. Phones show the number pad. The reveal uses the same scale.

22. **Match up, first version to test** (replaces the numbers in point 11): **always three statistics, and three places at the start, four when it gets harder.** Never fewer than three or more than four places. It also gets harder through closer figures and less known places.
    - The three statistics are the simple ones of point 11, chosen so that together they tell the places apart as clearly as the stage wants (simulated player). Inside countries that have fewer usable statistics, as many as there are.
    - The number of statistics is one setting in one place. A later version may vary it (start with one, add more only where two places are too similar), so the choice of a round must not assume three.
    - The reward grows with the usual time, so four places give more than three.
23. **Statistics differ in how much they help** (Match up and Figures). Every statistic has a known helpfulness: how well an ordinary player can place countries by it. As a start: high for population, area, GDP per person, life expectancy; middle for total GDP, internet users, city share; low for forest, population density, birth rate, CO₂.
    - The simulated player's knowledge is noisier for the less helpful ones, so that the choice of rounds takes it into account by itself.
    - Match up uses the helpful ones; at least two of the three are always of the high group. One of the middle group may come in harder rounds. The low group is not used there.
    - Figures starts with the high group, the middle follows later, the low group only at the very end, and there a rough answer is good enough for longer.
24. **Separate parts of a country count separately (Border hop and Short trip).** A country may have parts that hang together with the rest only across water or foreign land: Kaliningrad, Alaska, Cabinda, Nakhchivan, Ceuta, Northern Ireland, Malaysian Borneo.
    - Naming the country shows all its parts, but each part is linked only by itself. "Russia" after "Poland" links Kaliningrad; the rest of Russia stays grey until something that is linked touches it (Belarus, Ukraine, Latvia …), and the other way round. The colour flows into a part at the moment it is really reached.
    - A chain counts as complete only over parts that touch each other. Poland, Russia, Kazakhstan is no way; Poland, Belarus, Russia, Kazakhstan is. The same for the fewest possible countries, the shortest way, the score and the solution shown.
    - Start and end mean the main part (marked and named as such); their separate parts are grey as well until linked. Countries without a clear main part (Malaysia, Indonesia) are not used as start or end.
    - A country counts once, however many of its parts the way uses.
    - Islands that border nobody (Sicily, Hokkaido, Zealand) cannot be linked by anything and cannot help: they take the colour of the part of their country they lie beside: Sicily that of the main part, Kodiak and the Aleutians that of Alaska.
    - The same inside countries (Bremen and Bremerhaven, enclaves of regions).
