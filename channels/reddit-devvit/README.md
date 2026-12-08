# osu!next on Reddit (Devvit Web)

A Devvit Web app that puts osu!next, a browser rhythm game with four modes (circles, drums, catch,
keys), into a Reddit post.

- **Launch screen** (`public/splash.html`): Play button and the LICENSE attribution block.
- **Expanded view** (`game.html`): the Devvit channel build of osu!next (`npm run build:devvit` at
  the repo root, see `tools/channels/README.md`) plus a small glue module (`src/client/game.ts`)
  that opens links to other sites through Devvit's `navigateTo`.

## What the server does

The app is osu!next as published on its website, with only the changes needed to run inside a
Reddit post; it adds no Reddit-specific gameplay features.

- **Beatmap mirror proxy** (`GET /api/proxy?u=<url>`). The webview may only call its own `/api/`
  endpoints, so the in-game beatmap listing (search, `.osz` download, covers, audio previews) goes
  through the server, which fetches only from the hosts listed under "Fetch Domains". Responses over
  10 MB (Devvit's fetch limit) are refused with 413; the game then reports the download as failed.
  The game asks for the no-video `.osz` first.
- **Saved data** (`GET/PUT /api/kv/<key>`). Settings, local scores, favourites and mod presets are
  stored in Redis, one hash per Reddit user, so they survive app updates (the webview's
  localStorage and IndexedDB do not). Logged-out viewers keep them in localStorage.
- **Posts**: the subreddit menu item "Create an osu!next post" and the app install trigger.

Local `.osz` / skin import (file picker), IndexedDB for imported beatmaps and replays, and Web
Workers work in the webview as on the website. Not available here: osu! account login and Roam
(they need the website's OAuth relay).

## Fetch Domains

The following domains are requested for this app:

- `catboy.best` - Mino beatmap mirror: public search API (`/api/v2/search`) and beatmap set
  downloads (`/d/<id>`), for the in-game beatmap listing.
- `osu.direct` - osu.direct beatmap mirror: public search API (`/api/v2/search`), downloads
  (`/api/d/<id>`) and set background images (fallback covers).
- `api.sayobot.cn` - SayoBot beatmap mirror search API (fallback when the two above fail).
- `dl.sayobot.cn` - SayoBot beatmap set downloads (fallback).
- `assets.ppy.sh` - official osu! beatmap cover images shown on listing cards.
- `b.ppy.sh` - official osu! beatmap audio previews (short MP3 clips) on listing cards.

All requests are GET, made only when a player opens the beatmap listing and searches, previews or
downloads; nothing is sent to these hosts besides the request URL.

## Build and upload

```
# repo root
npm run build:devvit
# this folder
npm ci
npm run test          # typecheck, lint, sync the osu!next build into public/, bundle
npx devvit upload     # or the release tooling's deploy script; needs `devvit login`
```

`public/game.html`, `public/assets/` and the bundled `public/*.js` are generated and not committed.
Never commit `.devvit/` or tokens.
