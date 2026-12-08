// osu!next 改名（对外显示名 su!webo -> osu!next）不得动任何持久化与协议名：改一个字，老玩家本地的谱面、皮肤、成绩、设置就读不到，
// 已部署的宿主页也对不上。这里读源码，把每个名字钉成改名前的原样：IndexedDB 库名与 store 名、sessionStorage 键、BroadcastChannel 名、
// Service Worker 的缓存名前缀、宿主桥的全局名。要改其中任何一个，先写迁移，再同步改本表。
// 仓里没有 localStorage 用法（设置落在 IndexedDB 的 `settings` / `kv`），所以表里没有 localStorage 键前缀；有人新加时在这里补一行并加上一条「源码里没有别的写法」的断言。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const root = new URL('../../', import.meta.url)
const source = (path: string): string => readFileSync(new URL(path, root), 'utf8')

/** 源码里必须逐字出现的带引号名字：库名、store 名、键、通道名。 */
const PINNED: ReadonlyArray<readonly [file: string, names: readonly string[]]> = [
  ['src/storage/library.ts', ['osu-web-library', 'beatmapsets', 'osu-web-library-meta', 'meta']],
  ['src/storage/libraryFlags.ts', ['osu-web-library-hidden', 'hidden', 'osu-web-library-lastplayed', 'lastplayed']],
  ['src/scores/scoreStore.ts', ['osu-web-scores', 'records', 'osu-web-scores-replays', 'replays']],
  ['src/arcade/scores/arcadeScoreStore.ts', ['osu-web-arcade-scores', 'records', 'osu-web-arcade-replays', 'replays']],
  ['src/skin/currentSkin.ts', ['osu-web-skin', 'imported', 'osu-web-skin-library', 'skins', 'osu-web-skin-library-meta', 'meta', 'current']],
  ['src/mods/modPresets.ts', ['osu-web-mod-presets', 'presets']],
  ['src/screens/songSelectFavorites.ts', ['osu-web-favorites', 'favorites']],
  ['src/online/appAccount.ts', ['osu-web-account', 'auth']],
  ['src/online/appOsuApi.ts', ['osu-web-online-cache', 'scores']],
  ['src/online/osuAccount.ts', ['osu-oauth-state', 'token', 'me']],
  ['src/online/oauthPopup.ts', ['osu-oauth-relay']],
  ['src/roam/appRoam.ts', ['osu-web-roam-history', 'history', 'osu-web-roam-session', 'session']],
  ['src/roam/appRoamCache.ts', ['osu-web-roam-cache', 'osu-web-roam-cache-meta', 'osu-web-roam-cache-lru', 'osu-web-roam-cache-profile', 'beatmapsets', 'meta', 'lru', 'tombstones']],
  ['src/roam/session.ts', ['current']],
  ['src/main.ts', ['settings', 'kv']],
  ['src/boot/bootPrecompile.ts', ['boot', 'kv', 'precompiledBuild']],
  ['src/modes/catch/argonAtlasWorker.ts', ['ow-argon-atlas', 'atlas']],
  // Neta Studio / Cohub 渠道的 Agent 写谱任务表（只在 Cohub App 里写）。
  ['src/channel/netaAgentRuntime.ts', ['osu-web-neta-agent-jobs', 'jobs', 'list']],
  // Service Worker 的缓存名：改前缀会让旧缓存清不掉（`startsWith('suwebo-')` 那一行）、新旧两套并存。
  ['public/sw.js', ['suwebo-assets-', 'suwebo-pages-', 'suwebo-']],
]

for (const [file, names] of PINNED) {
  test(`${file}：存储与协议名保持改名前的原样`, () => {
    const text = source(file)
    for (const name of names) {
      assert.ok(
        text.includes(`'${name}'`) || text.includes(`\`${name}`),
        `${file} 里找不到 '${name}'：持久化名被改了？老玩家的数据会读不到`,
      )
    }
  })
}

test('Service Worker 缓存名仍是 suwebo-assets-${VERSION} 与 suwebo-pages-${VERSION}', () => {
  const sw = source('public/sw.js')
  assert.ok(sw.includes('`suwebo-assets-${VERSION}`'), 'ASSET_CACHE 的名字变了')
  assert.ok(sw.includes('`suwebo-pages-${VERSION}`'), 'PAGE_CACHE 的名字变了')
})

test('宿主桥的全局名仍是 window.suweboHost（已部署的宿主页按这个名字注入）', () => {
  const bridge = source('src/platform/hostBridge.ts')
  assert.ok(bridge.includes('{ suweboHost?: unknown }'), '读 window.suweboHost 的那一处变了')
  assert.ok(bridge.includes('export interface SuweboHost'), '宿主接口名变了')
})

test('源码里没有 localStorage 用法：设置在 IndexedDB 的 settings / kv，不在 localStorage', () => {
  for (const file of ['src/main.ts', 'src/settings/store.ts', 'src/online/appAccount.ts']) {
    assert.ok(!source(file).includes('localStorage.'), `${file} 用了 localStorage：把它的键前缀钉进本表`)
  }
})
