# GeoGames

Twelve geography minigames on one 3D globe. Pick regions, pick games, play alone, together or against each other.

**Play: <https://tonyborchert.github.io/geogames/>**

## What you can play
Street view drop, flags, name the shape, name the outline, capitals, pin the city, on the line, find it on the map, border hop, shortest trip, guess the figure, match the stats.

- **Where:** the world (well-known countries, all 197, or territories too), 19 areas from Europe to the Pacific islands, and the subdivisions of 26 countries (German Bundesländer, US states and so on).
- **How:** Survival (keep your energy up, it gets harder), Just for fun (no clock), Versus (most points after a set number of rounds) and Learn (every item until you know it).
- **Your mix:** the same games everywhere or different ones per region. Save setups as profiles and share them as links.
- **Four designs:** Meridian, Signpost, Expedition and Orbit, each light and dark.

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
Without a Google Maps key that game shows satellite images. With one it shows real Street View:
1. In Google Cloud, enable the **Maps JavaScript API** (and the **Street View Static API** if you host online games).
2. Enter the key in the app's Settings, or put `VITE_GOOGLE_MAPS_KEY=…` in `.env.local` before building. Online games look up places with `GOOGLE_MAPS_API_KEY=…` in `.env`.

A key in a published page is visible to everyone. Restrict it to your site's address and set a daily quota.

## More
[Hosting](docs/HOSTING.md) · [Discord Activity](docs/DISCORD.md) · [Data sources and licences](docs/DATA.md) · [Game rules and architecture](docs/PLAN.md) · [Design system](docs/DESIGN.md)
