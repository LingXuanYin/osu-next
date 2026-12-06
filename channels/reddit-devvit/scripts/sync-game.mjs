#!/usr/bin/env node
// Copies the su!webo Devvit build (`npm run build:devvit` at the repo root -> `dist-devvit/`)
// into this Devvit app: `public/assets/` and `public/game.html`. game.html is su!webo's
// index.html plus the Devvit glue module (`game.js`, built from src/client/game.ts).
// Usage: node scripts/sync-game.mjs [dist dir, default ../../dist-devvit]
import {cpSync, existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'

const here = resolve(import.meta.dirname, '..')
const dist = resolve(process.argv[2] ?? join(here, '../../dist-devvit'))
if (!existsSync(join(dist, 'index.html'))) {
  console.error(
    `missing ${join(dist, 'index.html')}; run \`npm run build:devvit\` at the repo root first`,
  )
  process.exit(1)
}
const pub = join(here, 'public')
rmSync(join(pub, 'assets'), {recursive: true, force: true})
cpSync(join(dist, 'assets'), join(pub, 'assets'), {recursive: true})
const html = readFileSync(join(dist, 'index.html'), 'utf8')
if (!html.includes('</body>'))
  throw new Error('unexpected index.html: no </body>')
writeFileSync(
  join(pub, 'game.html'),
  html.replace(
    '</body>',
    '  <script type="module" src="game.js"></script>\n  </body>',
  ),
)
console.log(`synced ${dist} -> public/game.html + public/assets/`)
