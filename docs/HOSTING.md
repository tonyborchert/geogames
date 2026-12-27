# Hosting

The site on GitHub Pages is complete without a server. Online play appears only when a game server answers.

## From your own computer
```sh
brew install cloudflared   # once; free, no account needed
npm run host
```
This starts the server and a Cloudflare quick tunnel, and prints an invite link:
`https://tonyborchert.github.io/geogames/?server=https%3A%2F%2Fsome-words.trycloudflare.com`

- The site is rebuilt at every start. `HOST_SKIP_BUILD=1 npm run host` reuses the existing build.
- Whoever opens the link and joins a room plays on your server, and their browser remembers it. The address changes at every start, so send a new link each time.
- Without cloudflared, people in the same network can open `http://<your-ip>:8787` directly. That address does not work as `?server=` on GitHub Pages: an https page may only talk to https servers.
- **The tunnel address is public.** With a Google key set, anybody who can open the address can read that key while you are hosting. See [Street View](#street-view) for how to limit what that can cost.
- Quick tunnels do not work while `~/.cloudflared/config.yaml` exists. Rename it for the time being.
- Quick tunnels are meant for testing: at most 200 requests in flight and no uptime promise. That is plenty for a game with friends.

## Permanently
Any host that runs Node or Docker and forwards WebSockets works (Fly.io, Render, Railway, a VPS behind Caddy). Rooms live in memory, so run exactly one instance; a restart ends running games.
```sh
docker build -t geogames .
docker run -p 8787:8787 --env-file .env geogames
```
Without Docker: `npm ci && npm run build && npm run server`.

The server also serves the site, so its own address is playable. To make GitHub Pages use it for everybody, set the address in `public/server.json` and deploy:
```json
{ "server": "https://games.example.com", "discordClientId": null }
```

## Settings
Environment variables, or `.env` and `.env.local` in the project folder (never commit them). Real variables win over `.env.local`, which wins over `.env`.

| Variable | Meaning |
|---|---|
| `PORT`, `HOST` | Default 8787, on all interfaces |
| `GOOGLE_MAPS_API_KEY` | Optional. Turns on Street View: finds the places, and shows them unless the next one is set |
| `GOOGLE_MAPS_BROWSER_KEY` | Optional. A separate key for the players' browsers |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Optional. Names and avatars from Discord, see [DISCORD.md](DISCORD.md) |
| `SITE_URL` | Site used in the link that `npm run host` prints |
| `TRUST_PROXY` | Name of the header in which your reverse proxy passes on the player's address, see below |

**Behind a reverse proxy.** The limits per address need to know who is asking. By default the server believes only the connection itself, so behind a proxy all players look like one address and share its limits: 8 players per room, 100 connections, and one budget for joining and starting. Name the header your proxy sets:

| Proxy | `TRUST_PROXY` |
|---|---|
| Caddy, nginx, Traefik, Render, Railway | `x-forwarded-for` (the last entry counts) |
| Fly.io | `fly-client-ip` |
| Cloudflare Tunnel run by yourself | `cf-connecting-ip` |

Set it only when the port cannot be reached around the proxy, because anyone who gets there directly could invent the header. With nginx, make sure it sets the header itself (`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`). `npm run host` does this by itself for cloudflared, and ignores `TRUST_PROXY`.

### Street View
Put `GOOGLE_MAPS_API_KEY=…` in `.env`, and enable the **Maps JavaScript API** and the **Street View Static API** for its Google Cloud project. `npm run host` says at the start whether it works. The site itself never contains a key: the server lends it to the players' browsers (`GET /api/maps`) for as long as it runs, for online and local games.

Google's script needs the key in the browser, so **everybody who can open your server's address can read it**. Two things keep that harmless:
- **Set a daily quota.** In the Cloud console under **Google Maps Platform → Quotas**, choose the Maps JavaScript API, tick the per-day limits (map loads and Street View panoramas) and lower them. With a single key, do the same for the Street View Static API. Beyond the limit Street View stops working instead of costing more. A budget alert alone only sends a mail.
- **Use two keys**, each limited to its one job:

| Variable | API restriction | Application restriction |
|---|---|---|
| `GOOGLE_MAPS_API_KEY`, stays on the server | Street View Static API | none, or your server's IP address |
| `GOOGLE_MAPS_BROWSER_KEY`, goes to the players | Maps JavaScript API | Websites: `https://tonyborchert.github.io/*`, `https://*.trycloudflare.com/*`, and your own server's address |

One key cannot have the website restriction and do both, because the server's lookups do not come from a website. If a key has got around, create a new one and delete the old one.

`npm run host` builds the site without a key. `HOST_SKIP_BUILD=1` serves whatever is in `dist/`, including a `VITE_GOOGLE_MAPS_KEY` from an earlier `npm run build`.

## Where the client looks for a server
1. `?server=` in the address (saved only once you have joined a room there)
2. the saved one, from such a link or typed in the settings
3. `public/server.json`
4. the address the site itself came from

Inside Discord: the `/backend` URL mapping, then the activity's own address.

## Limits
16 players per room, at most 8 of them from one address (Discord activities excepted), 200 rooms. A round waits 8 seconds for a lost connection; its seat stays for 2 minutes, a room without anybody for 5, and a room where nobody does anything is closed after 2 hours. If the host is gone for 10 seconds, the next player becomes host.
`GET /health` returns `{"ok":true,"app":"geogames","v":1,"streetview":false}`; `streetview` says whether online games can use Street View.
