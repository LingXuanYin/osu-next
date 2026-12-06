# su!webo on Reddit (Devvit Web)

A Devvit Web app that puts su!webo into a Reddit post. The launch screen (`public/splash.html`)
shows the LICENSE attribution block and a Play button; Play opens the expanded view
(`game.html`), which is the offline channel build of su!webo (`npm run build:devvit` at the repo
root, see `tools/channels/README.md`) plus a small glue module (`src/client/game.ts`) that opens
links to other sites through Devvit's `navigateTo`.

The server only creates posts (subreddit menu item and app install trigger). Everything else runs
in the client: one bundled song, settings and scores in localStorage (cleared when a new app
version is uploaded).

## Build and upload

```
# repo root
npm run build:devvit
# this folder
npm ci
npm run test          # typecheck, lint, sync the su!webo build into public/, bundle
npx devvit upload     # or the release tooling's deploy script; needs `devvit login`
```

`public/game.html`, `public/assets/` and the bundled `public/*.js` are generated and not committed.
Never commit `.devvit/` or tokens.
