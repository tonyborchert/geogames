# Decisions

What was decided on purpose, mostly after playing, and why. Read this before changing something that looks odd.
The rules themselves are in [GAME.md](GAME.md) and [DESIGN.md](DESIGN.md).

## Play
| Decision | Why |
|---|---|
| Survival has no pause and starts at 60 % | It has to be stressful from the first second; only right answers keep you alive |
| Easy at first, then harder, in everything | Difficulty that jumps around feels unfair; places, variants and strictness climb together |
| Longer minigames win and cost more | Otherwise the quick ones are always the best choice |
| Close is not wrong, also on an unfinished route | A rough idea of a population deserves something, and so does a way that is half found |
| Quick answers win more, measured by what the minigame usually takes | It is exciting, and thinking about a hard question is no disadvantage against a flag |
| The boost changes all the time | Fixed steps felt dead; now every second and every answer can be seen in it |
| Every minigame is in from the start | One should meet them all without opening Customize |
| Four difficulties, in sight at the top of Customize | Hidden under Options nobody found them |
| The solution always shows, then the game goes on by itself | One learns from every question without pressing Next |
| One Enter is the answer | Choosing a city and confirming it were two steps for one thought |
| Pin the city and Where am I? still have "Answer" | A pin is easily misplaced, above all on a phone |
| The globe starts at a random place | Starting at the country gave the answer away |
| Famous cities of all kinds, not only capitals | Barcelona is better known than many capitals |
| "Outline" and "Name it" are two minigames | A lone shape is much harder than a place marked on the map |
| Match up always has three statistics | First version to test. One is often enough, so fewer "as needed" is built and can be switched on |
| No CO₂, density, birth rate or forest in Match up | Hardly anybody can place countries by them |
| Separate parts of a country link separately | Poland, Russia, Kazakhstan is no way over land, because Kaliningrad ends there |
| Short trip draws a line that stays on land | An earlier version cut across bays and foreign countries |
| "Where am I?" is Street View or nothing | A picture from above is a different game |
| Learn is one place and one minigame at a time | A random mix teaches little |
| No "Quick duel" or "Just for fun" | Versus and Learn cover them; fewer choices at the start |

## Look
| Decision | Why |
|---|---|
| Hardly any text, with a tested limit | It is a game, not a manual |
| Pictures of the game instead of icons | One sees what a minigame is without reading |
| One plain energy bar | Three small bars and a battery icon were confusing |
| The plus takes its time to run in | A bar that stood still during the solution felt frozen |
| No check mark for right answers | The plus, the light and the sparks say it better |
| No + and − buttons on the globe | Wheel, fingers and double click do it; the buttons were only in the way |
| Match up names each row once | The same word on every card and long rows of zeros made it hard to read |
| No circles or dots for small countries | The camera zooms in instead |
| No dashed or dotted lines | The dotted frame round the first atlas design did not look good |
| The Home button is the same everywhere | One place to go back from anywhere |

## Technology
| Decision | Why |
|---|---|
| The site works without a server | GitHub Pages is free and always on; online play is an extra |
| The Google key is handed out by the running server | A key in a public page is there for ever; this way only players of a running server can see it |
| The same engine in browser and server | One set of rules; online the answer never reaches a player's browser before the solution is shown |
| Scripts build all data | Sources change; hand-edited files could not be rebuilt |
| One build for GitHub Pages, the server and Discord | Relative addresses and no other hosts make it fit everywhere |

Borders, names and who counts as a country: [DATA.md](DATA.md#decisions).

## Open
- Does Survival feel right with real players? So far it is balanced with simulated ones, and the usual times are estimates.
- Match up: stay with three statistics, or as few as needed?
- Capitals: a harder version without the marked city?
- Pin the city: should the first click count?
- Which design should be the default?
- Flags that show their own name (such as California's) are left out. Include them?
- The Discord application has not been created yet ([DISCORD.md](DISCORD.md)).

## Not tested yet
Inside Discord, on real phones, in Safari and Firefox, the Docker image, and the sounds by ear. Everything else was tested in Chrome on a Mac, at desktop and phone size.

## Known and accepted
- `cities.json` is 3.2 MB before compression.
- Whoever reloads an online game for more than 8 seconds counts as away for that round.
- Match up is not offered with "well-known" countries in small regions that have too few of them.
- Street View now and then lands inside a building.
