# Discord Activity

Checked against Discord's documentation in December 2026.

## 1. Create the application
1. In Discord: User Settings → Advanced → turn on **Developer Mode**.
2. Open <https://discord.com/developers/applications> → **New Application**, name it GeoGames.
3. **OAuth2** → Redirects: add `https://127.0.0.1` and save. It is only a placeholder, but Discord requires one.
4. **OAuth2**: copy the **Client ID**. If you want Discord names and avatars, also create a **Client Secret**. The secret belongs only in the server's environment.
5. **Installation**: allow both User Install and Guild Install, then open the install link to add the app to yourself or your server.

## 2. URL mappings
**Activities → URL Mappings**. Targets have no `https://`. Keep `/` last: Discord uses the first prefix that matches.

### Option A: site from GitHub Pages, server mapped
The activity opens even when nobody is hosting; online play appears when the server is up.

| Prefix | Target |
|---|---|
| `/esri` | `server.arcgisonline.com` |
| `/backend` | your server, e.g. `some-words.trycloudflare.com` |
| `/` | `tonyborchert.github.io/geogames` |

With `npm run host` the address changes at every start, so `/backend` has to be updated each time. With a permanent server it is set once.

### Option B: everything from the server
Fewer parts, but the activity does not open without the server.

| Prefix | Target |
|---|---|
| `/esri` | `server.arcgisonline.com` |
| `/` | your server |

`/esri` carries the satellite imagery. Everything else (fonts, flags, map data) comes from the site itself, because Discord blocks all other hosts. Google Street View cannot run inside Discord, so that game uses satellite images there.

## 3. Turn it on
**Activities → Settings → Enable Activities**, and tick the platforms you want. Discord creates a "Launch" command by itself.

## 4. Client id and login
| Setting | Where | Needed for |
|---|---|---|
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | server environment or `.env` | names and avatars |
| `discordClientId` in `public/server.json`, or `VITE_DISCORD_CLIENT_ID` when building | site | optional: inside Discord the id is also read from the address (`<client id>.discordsays.com`) |

Without the server settings nobody has to log in; players type a name instead. With them Discord asks once for permission to read the name and avatar (scope `identify`). The server swaps the login code for a token at `POST /api/discord/token`; the secret never leaves it.

## 5. Play
Join a voice channel (or open a chat) → App Launcher → GeoGames → Launch. While the app is unverified, only you and the people you add under **App Testers** can start it, in servers with fewer than 25 members.

Everybody in the same activity lands in the same room; no code is needed.

## If something is wrong
- **Blank page:** the `/` target must be exactly as above, without `https://` and without a file name.
- **No online play:** open `https://<your server>/health`. If it answers, check `/backend` and that it stands above `/`.
- **No satellite images:** the `/esri` mapping is missing or below `/`.
- **"Invalid OAuth2 redirect_uri":** step 1.3 is missing.
