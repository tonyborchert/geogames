# GeoGames

Twelve geography minigames on one 3D globe. Pick regions, pick games, play alone, together or against each other.

**Play: <https://tonyborchert.github.io/geogames/>**

## What you can play
Street View, flags, name the shape, name the outline, capitals, pin the city, on the line, find it on the map, border hop, shortest trip, guess the figure, match the stats.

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

## More
[Hosting](docs/HOSTING.md) · [Discord Activity](docs/DISCORD.md) · [Data sources and licences](docs/DATA.md) · [Game rules and architecture](docs/PLAN.md) · [Design system](docs/DESIGN.md)
