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
- **The tunnel address is public.** The build it serves contains `VITE_GOOGLE_MAPS_KEY` if you have set it (for example in `.env.local`), so anyone who can open the address can read that key. Restrict it to your own sites in the Google Cloud console and set a quota, or build without it.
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
| `GOOGLE_MAPS_API_KEY` | Optional. Finds Street View places for online games |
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

**Street View.** The server key only looks up which panorama to use (Street View Static API, metadata requests are free of charge). It is never sent to players. Enable "Street View Static API" for it and restrict it to that API. To *see* a panorama a player's browser needs its own Maps JavaScript key, entered in the game's settings. Players without one get the satellite view of the same place, so a room can mix both; for a fair game everybody should have the same.

## Where the client looks for a server
1. `?server=` in the address (saved only once you have joined a room there)
2. the saved one, from such a link or typed in the settings
3. `public/server.json`
4. the address the site itself came from

Inside Discord: the `/backend` URL mapping, then the activity's own address.

## Limits
16 players per room, at most 8 of them from one address (Discord activities excepted), 200 rooms. A round waits 8 seconds for a lost connection; its seat stays for 2 minutes, a room without anybody for 5. If the host is gone for 10 seconds, the next player becomes host.
`GET /health` returns `{"ok":true,"app":"geogames","v":1,"streetview":false}`.
