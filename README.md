# GeoGames

Twelve geography minigames on one 3D globe. Pick regions, pick games, play alone, together or against each other.

**Play: <https://tonyborchert.github.io/geogames/>**

## What you can play
| | |
|---|---|
| **Where am I?** | look around in Street View, then pin the place |
| **Flags** | name the flag |
| **Name it** | name the country that lights up |
| **Outline** | name a country by its bare shape |
| **Capitals** | name the marked capital |
| **Pin the city** | find a city on the globe |
| **On the line** | name a city in the direction shown |
| **Find it** | click the country |
| **Border hop** | link two countries through as few others as possible |
| **Short trip** | link two cities by the shortest way over land |
| **Figures** | guess the population, area, income and more |
| **Match up** | find out which figures belong to which country |

- **Where:** the world (well-known countries, all 197, or territories too), 19 areas from Europe to the Pacific islands, and the subdivisions of 26 countries (German Bundesländer, US states and so on).
- **How:** Survival (your energy runs down, only right answers keep you going), Versus (most points after a set number of rounds) and Learn (one place and one game at a time, until you know it all). Everything starts with the well known and gets harder.
- **Fast:** Enter answers, the solution shows briefly, and the next question comes by itself. Closer is better, and slower games win more.
- **Your mix:** the same games everywhere or different ones per region. Save setups as profiles and share them as links.
- **Eight designs:** Meridian, Orbit, Signpost, Autobahn, Trailhead, Expedition, Survey and Nautical, each light and dark.

Several people can share one device. Online rooms appear when a game server is running.

## Run it
Needs Node 24 or newer.
```sh
npm install
npm run dev      # the site
npm run server   # optional: online play on port 8787, found by the dev site automatically
```

| Command | Does |
|---|---|
| `npm run host` | Hosts online games from your computer and prints an invite link (`brew install cloudflared` first) |
| `npm run build` | Builds the static site into `dist/` |
| `npm test`, `npm run typecheck`, `npm run e2e` | Unit tests, types, browser tests (needs Chrome) |
| `npm run data` | Rebuilds the geography data from its sources |

## Street View
"Where am I?" drops you into a Google Street View scene. It needs a Google Maps key, which is never part of the public site: the game server hands it to its players while somebody hosts.
1. In Google Cloud, enable the **Maps JavaScript API** and the **Street View Static API**, and set a daily quota.
2. Put `GOOGLE_MAPS_API_KEY=…` in `.env`, then run `npm run host`.

Without a server the game is marked unavailable; everything else works. Players can also enter a key of their own in Settings. More in [Hosting](docs/HOSTING.md).

## Documentation
| | |
|---|---|
| [Game rules](docs/GAME.md) | how everything plays, with all numbers |
| [Architecture](docs/ARCHITECTURE.md) | how the code is built, tests, how to add a minigame, region or design |
| [Design](docs/DESIGN.md) | the eight designs, shared parts, rules for text and motion |
| [Decisions](docs/DECISIONS.md) | why it is this way, what is open, what was never tested |
| [Data](docs/DATA.md) | sources, licences, borders, rebuilding |
| [Hosting](docs/HOSTING.md) | playing online, settings, Google key |
| [Discord](docs/DISCORD.md) | setting up the Discord Activity |
