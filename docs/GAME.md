# Game rules

How GeoGames plays today. The numbers live in the code named beside them; if this page and the code disagree, the code is right and this page needs a fix.
Why things are this way: [DECISIONS.md](DECISIONS.md). How the code is built: [ARCHITECTURE.md](ARCHITECTURE.md).

## Modes
| Mode | Clock | Ends | With several players |
|---|---|---|---|
| **Survival** | one energy bar that keeps draining | when the bar is empty | the team shares the bar; the first right answer moves everybody on |
| **Versus** | time per question, or none | after the chosen number of rounds | everybody gets the same questions, most points win |
| **Learn** | none | when every item is known; misses come back | one shared answer |

A fourth mode, `casual` (endless, no clock), still exists in the engine for old links. The app does not offer it.

Several people on one device play Versus in turns ("pass and play", up to 8) or share a team in Survival. Online rooms hold up to 16.

## Minigames
| Name | id | What happens | Score 0..1 |
|---|---|---|---|
| Where am I? | `streetview` | look around in a real Street View scene, then place a pin | `exp(-km / s)`, s from 1950 down to 750 km on the world, less in smaller regions |
| Flags | `flag-name` | a flag; type the name, pick one of four, or click the globe | right or wrong |
| Name it | `territory-name` | a place lights up on the globe; name it | right or wrong |
| Outline | `outline-name` | only the bare shape, nothing around it; name it | right or wrong |
| Capitals | `capital-name` | a marked capital; name the city | right or wrong |
| Pin the city | `city-locate` | a city's name; place a pin | `exp(-km / s)`, s from 910 down to 350 km on the world |
| On the line | `line-city` | a direction from a city; name any city that way, 500 to 10,000 km off | `(1 - angle / halfAngle)²`, half angle from 45° down to 25° |
| Find it | `territory-click` | a name; click the place, with or without borders drawn | right or wrong |
| Border hop | `country-path` | link two countries by naming those between; as few as possible | fewest possible / used, at least 0.5 once linked; before that by how close it is |
| Short trip | `city-path` | link two cities over land by naming countries; as short as possible | `1 - 2 × (length / shortest - 1) - 0.1 × countries not needed`, at least 0.5 once linked; before that by how close it is |
| Figures | `stat-guess` | guess a figure, such as "[84] M" people | falls smoothly with the distance, see below |
| Match up | `stat-match` | cards with three figures each; find the place for each card | share of cards that are right |

"From … down to" means: generous at the start, stricter as the game climbs. On the line and Short trip are not offered inside a single country (`regionKinds` in `shared/minigames.ts`).

**How to answer.** One Enter, or one click on a suggestion, is the answer; there is no confirming. Only the two pin games need the "Answer" button, so that the pin can be moved first; on phones text fields have one too. Text that matches nothing shakes the field and costs nothing. Small typos and names in other languages count (`shared/text.ts`). When time is nearly up, whatever has been entered is sent.

### Border hop and Short trip
- Only the start and the end country are drawn, nothing else: no borders, no coasts. Each country appears the moment it is named.
- Countries linked to the start take its colour, those linked to the end the other one; everything else is grey until a link reaches it.
- **Every step closer counts.** An unfinished way scores 0.49 × the share of the missing countries that have been found, shown as "2 of 3". In Survival each step pays its energy at once. Each name that leads nowhere takes 0.04 off. Once something is named, the button says Done instead of Skip, and the time running out counts what is there.
- The last link completes the game by itself. Then the best way is shown, in Short trip as a line with its length.
- Every country of the world may be named. Puzzles are only picked if the best way needs nothing more obscure than a sovereign state.
- **Separate parts count separately.** Naming Russia after Poland links only Kaliningrad; the rest of Russia waits for a neighbour of its own. Alaska, Cabinda, Nakhchivan and Ceuta work the same way. Countries without a clear main part (Malaysia, Indonesia) are never a start or an end. Islands without a land border take the colour of the part they lie beside. (`shared/landmass.ts`)
- **The line stays on land** and inside the named countries, round bays and lakes. Water up to about 3 km across counts as land (Bosphorus, Suez, river mouths). Cities that cannot be reached over land are never asked. (`shared/land.ts`)
- Countries between the ends: 2 to 3 in easy puzzles, 2 to 4 in medium ones, 3 to 5 in hard ones; Short trip never more than 4.

### Figures
- The unit beside the field already holds the size, so that one to three digits are enough ("M", "K km²"). "84000000" and "84m" are understood too.
- For sizes the ratio counts: a factor of 2 off is still good at the start (0.52), later only a factor of 1.3. A wild guess is 5 times off at the start, 3 times later. Percentages and years are judged by difference, compared with the spread in the region.
- Statistics that hardly anybody knows are judged more gently.

### Match up
- Three statistics each, three places at the start, four when it gets harder. Fewer statistics only inside countries that do not have three.
- Cards are dragged onto the figures, or clicked in order; the keys 1 to 4 work as well.
- **Every round is tested before it is asked.** 96 simulated players with rough knowledge try to solve it. About 90 % should succeed at the start and about 55 % at the hardest; a round below 40 % is never asked. (`solveChance`, `wanted` in `shared/games/stats.ts`)
- The number of statistics is one setting: `STATISTICS` in `shared/games/stats.ts`. `'as needed'` is built too: one statistic, and more only while two places are too much alike.

### Which statistics help
| Help | Statistics | Used in |
|---|---|---|
| high | population, area, GDP per person, life expectancy | Figures and Match up from the start |
| middle | total GDP, internet users, city share | Figures from medium on; in Match up at most one, in harder rounds |
| low | forest, density, birth rate, CO₂ | Figures at the hardest, never in Match up |

The table is `KNOWN` in `shared/games/stats.ts`.

## From easy to hard
One number, `heat`, rises from 0 to 1 and decides three things: how well known the places are, which variant is asked, and how close an answer has to be (`heat()` in `shared/session.ts`).

| Chosen difficulty | Survival, over 80 questions | Versus over its rounds, Learn over its items |
|---|---|---|
| Easy | 0 → 1 | 0 → 0.55 |
| Medium | 0.33 → 1 | 0.15 → 0.8 |
| Hard | 0.67 → 1 | 0.35 → 1 |
| Extreme | 1 from the start | 0.8 → 1 |

In Survival the climb is quicker at first: 35 % of the way at question 20, 60 % at question 40. Extreme also starts Survival as fast as it otherwise gets after 15 quick questions. The content itself has three grades: easy, medium from a heat of 1/3, hard from 2/3. Survival reaches all three, Versus never goes above the chosen one. On this page "easy", "medium" and "hard" mean these grades.

**How well known** something is comes from `shared/fame.ts`: people, land and wealth, corrected by hand where they mislead (`KNOWN_LIKE`). Cities start with a hand-made list of 324 famous ones (`shared/famous.ts`), capitals or not. Before question 40 nothing appears that most people have never heard of. Some easy ones always stay in the mix.

**Which minigame when** (Survival; `level` in `shared/minigames.ts`, `levelMix` in `shared/session.ts`):

| Level | Minigames | Appears |
|---|---|---|
| 1 | Flags, Name it, Find it | alone for 2 questions, later one in five |
| 2 | Outline, Capitals, Pin the city | from question 3 |
| 3 | On the line, Border hop, Short trip, Figures, Match up, Where am I? | from question 6, up to 45 % |

Medium, hard and extreme start 6, 12 and 18 questions further on in this table. A level nobody chose is replaced by the next easier one, or else by the easiest there is. Versus runs through the mix of 20 questions, however many rounds it has.

**No quick returns.** A place, and every city in it, stays away for 15 questions in all minigames, or as long as possible in small regions.

**Random start.** On the world map, Find it, Pin the city and flags answered on the globe start at a random position (never the open Pacific), so the view gives nothing away. Online everybody gets the same one. Smaller regions start centred.

## What an answer is worth
Everything follows from the **usual time** of a minigame (`usualSeconds` in `shared/minigames.ts`): how long somebody who knows the answer takes. The longer a game takes, the slower the bar drains, the more is at stake, and the more there is to win.

Values for the first question of a run. "Plus" is a right answer in the usual time, without what quickness and a boost add.

| Minigame | Usual time | Drain per s | Cost in that time | Plus | Doing nothing, over after | Versus, perfect but slow |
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

The usual times are estimates; they have never been measured with real players.

**Quick is worth more** (`speedOf`, `SPEED_BONUS` in `shared/scoring.ts`). Quickness is measured by the usual time of the question, so a quick Match up counts like a quick flag: up to half the usual time it is 1, in the usual time 0.5, from one and a half times on 0. A right answer wins up to 50 % more for it, in points and energy. It counts only where there is a clock: in Survival and in Versus with a time limit.

**Close is not wrong** (`shared/scoring.ts`). In the graded games (Where am I?, Pin the city, On the line, Border hop, Short trip, Figures, Match up) the reward grows smoothly with the score, with a last jump for near-perfect answers.

| Score | Shown as | Energy | Boost |
|---|---|---|---|
| 0.9 and more | perfect, gold | most; 1.4 times the usual plus where hardly anybody is exact | rises |
| 0.5 to 0.9 | good, green | plus | rises |
| 0.15 to 0.5 | fair, neutral | a little | stays |
| 0.08 to 0.15 | fair, neutral | nothing | stays |
| below 0.08, skipped, no answer | miss, red | minus | ends |

The other games only know good and miss. In Border hop and Short trip every score from 0.08 on wins its even share.

## Survival
It has to be stressful from the first second to the last: only right answers keep you above water.

- The bar holds 100 and starts at 60. The numbers are `ENERGY` in `shared/session.ts`.
- **Drain:** with T the usual time, a question costs `24 × (T / 5.5)^(0.4 / √pace) × pace × level` in the time T. `pace` = 1 + (usual time of all questions so far / 5.5 s) / 26, so it gets faster and faster. `level` = 0.45 + 0.55 × bar / 60: a full bar runs out fast, a nearly empty one leaves a chance.
- **Doing nothing** ends the first question after 12 to 14 seconds (longer in slow minigames), later in half of that.
- **A right answer** wins `1 - exp(-0.6 × (T / 5.5)^0.4 × boost × share)` of what is missing up to 80, where `share` is what its score and its quickness earn. Low bars recover fast, and nobody gets far above the start.
- **A miss or a skip** costs 7 on top.
- **Boost:** a factor from ×1.00 to ×2.00 on energy and points that never stands still (`BOOST` in `shared/session.ts`). A right answer adds 0.04, a quick one up to 0.12 more. While a question is open it cools by a quarter in the usual time. A miss or a skip ends it.
- **The score** is the sum of the points, as in Versus, times the boost. It is what the results and the best runs go by.
- There is no pause, not even by the menu or a hidden tab. The bar only stands still while the solution is shown.
- At the end every question can be looked at again on the globe.

The default setup uses every minigame that can be played, and all places.

**Simulated runs** (medians of 75, `tests/engine-data.test.ts`; time for solutions not counted):

| Player | Default setup | Only the six quick minigames |
|---|---|---|
| guesses one of four blindly | 19 s | 12 s |
| newcomer (right 85 % at first, 35 % half way) | 45 s | 42 s |
| average (95 % falling to 60 %) | 85 s | 86 s |
| good (100 % falling to 75 %, quick) | 2:21 | 2:08 |
| never wrong and very quick | 3:19 | 3:40 |

## After every question
The solution is always shown, in every mode and whatever happened, also for the question that ended the run. It says how good the answer was and what would have been better, on the globe and in the headline. Then the next question comes by itself (`REVEAL_MS` in `shared/session.ts`):

| | Quick games | Border hop, Short trip, Match up |
|---|---|---|
| right, in Survival and Learn | 1.6 s | 2.2 s |
| everything else | 2.2 s | 3.2 s |

Versus with several players always takes 3.2 s; the end of a Survival run half a second more. Enter, a click or a tap goes on earlier, but not in the first 0.3 s. Online that takes everybody. In Learn, turning the globe holds the solution until the next tap.

## Places
- **World and 19 areas,** from Europe to the Pacific islands. "Countries" sets who counts: well known (114), all 197 states, or 48 territories as well.
- **Inside 26 countries:** Germany, USA, France, Spain, Canada, Mexico, United Kingdom, Italy, Brazil, Argentina, Australia, India, China, Japan, Switzerland, Austria, Netherlands, Poland, Turkey, Russia, South Africa, Indonesia, Colombia, Sweden, Norway and South Korea.
- Which game works where is a table made from the data (`shared/playable.table.ts`). The app greys out what cannot be played and says why in two or three words.

Who counts as a country, disputed borders and other choices: [DATA.md](DATA.md#decisions).

## Where am I?
A Google Street View scene to look around, walk and zoom in, never a picture from above. The server looks for streets around a city first, because the centre itself is often a museum or a shop (`shared/streets.ts`).

It needs a Google key and therefore a running game server ([HOSTING.md](HOSTING.md#street-view)) or a key of the player's own. Without one, and always inside Discord, it is greyed out and left out of every mix. If a scene does not load, the question does not count.

## Menu
- **Home:** Survival, Versus and Learn, each one press away from the first question. Survival and Versus each remember their own setup.
- **Customize:** profiles, difficulty, minigames, places; under *Options* also countries, way of answering, borders, cities, rounds, time, players and different games per place.
- **Learn:** choose a place, then one minigame. Progress is kept per place, minigame and set of countries.
- **Settings:** design, profiles (rename, copy, share as a link, import, delete), name, own Google key, server, sources.

Everything is stored in the browser (`localStorage`, names starting with `geogames.`). There are no accounts.
