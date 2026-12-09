// #218：漫游调谐的「贴合口味 / 换换口味」来回切换立即生效。已登录（路由桩：`/api/osu/*` 同源中转、镜像站 `installFakeMirror`），画像里有一位常打的谱师：
//   1. 探索度 0%：「下一首」是常打谱师的谱面（按谱师捞候选的官方搜索真的发了）；
//   2. 拉到 100%：接下来的几张换成「换换口味」；
//   3. 预下载窗口把接下来的两张下进漫游缓存，再连跳几首；
//   4. 拉回 0%：「下一首」立刻回到常打谱师的谱面，台上不再有「换换口味」（缓存里的那几张不再钉在原位）。
//
// 读数：漫游会话的快照（IndexedDB `osu-web-roam-session` / `session` / `current`，会话每次变动都写它）给出台上整张列表与每张卡的理由；
// 同一时刻的几样读数在一次 `page.evaluate` 里读完。设了 `OW_218_SHOT_DIR` 时在第 1、2、4 步各截一张电台图（视觉验证用，不入库）。
import { expect, type Page } from '@playwright/test'
import { join } from 'node:path'
import { test } from './helpers/seededTest'
import { enterRoamFromMainMenu, gotoMainMenuInitial, revealToolbar } from './helpers/navigation'
import { installFakeMirror, officialApiSet, type FakeMirror, type FakeSet } from './helpers/fakeMirror31'
import { collectPageErrors } from './helpers/pageErrors'
import { firstRunDismissedStorage } from './helpers/firstRunStorage41'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { DEFAULT_ROAM_FILTERS } from '../src/roam/types.ts'
import zhRoam from '../src/i18n/locales/zh/roam.ts'

const FAV = 'FavMapper'
/** 常打谱师的三集（落在下面 Best 算出的自动星级 6.11–7.01 里，时长 120 s = 偏好曲长）。只有按谱师的官方搜索搜得到。 */
const FAV_SETS: readonly FakeSet[] = [1, 2, 3].map((i) => ({
  id: 960000 + i,
  title: `Fav Fixture ${i}`,
  artist: 'Tune Artist',
  creator: FAV,
  ranked: 1,
  video: false,
  difficulties: [{ version: `Fav ${i}`, mode: 0, stars: 6.4 + i * 0.1 }],
  roam: { lengthSec: 120, year: 2020 },
}))
/** 40 位陌生谱师各一集（同一星级段）：常规搜索给的就是它们。前 5 集 118 s（合偏好曲长），其余 90 s。 */
const OTHER_SETS: readonly FakeSet[] = Array.from({ length: 40 }, (_, i) => ({
  id: 961000 + i,
  title: `Other Fixture ${i + 1}`,
  artist: 'Tune Artist',
  creator: `other_mapper_${i + 1}`,
  ranked: 1,
  video: false,
  difficulties: [{ version: `Other ${i + 1}`, mode: 0, stars: 6.2 + (i % 8) * 0.1 }],
  roam: { lengthSec: i < 5 ? 118 : 90, year: 2020 },
}))
const FAV_IDS = new Set(FAV_SETS.map((s) => s.id))

/** 10 条官方 Best（osu!，6.0–6.9★，120 s），全是同一位谱师：自动星级 6.11–7.01，偏好曲长 120 s，常打谱师 = FavMapper（10 次）。形状同 216。 */
function bestScores(): Record<string, unknown>[] {
  return Array.from({ length: 10 }, (_, i) => ({
    id: 7000 + i,
    user_id: 7,
    beatmap_id: 80_000 + i,
    ruleset_id: 0,
    passed: true,
    total_score: 900_000,
    accuracy: 0.97,
    max_combo: 500,
    rank: 'A',
    mods: [],
    statistics: { great: 480 },
    ended_at: '2026-11-01T00:00:00Z',
    beatmap: { id: 80_000 + i, beatmapset_id: 90_000 + i, checksum: `best-md5-${i}`, mode_int: 0, difficulty_rating: 6 + i / 10, total_length: 120, cs: 4, version: 'Insane' },
    beatmapset: { id: 90_000 + i, creator: FAV, title: 'Best', artist: 'Best' },
  }))
}

/** 启用态的假中转：`me`、Best、官方搜索。`q` 里带 `creator="favmapper"`（不分大小写）的只给常打谱师的三集，其余搜索只给陌生谱师的。记下每次搜索的 `q`。 */
async function installRelay(page: Page): Promise<{ queries: string[] }> {
  const log = { queries: [] as string[] }
  await page.route('**/api/osu/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/osu/status') return route.fulfill({ json: { enabled: true, clientId: '4242' } })
    if (url.pathname === '/api/osu/v2/me') return route.fulfill({ json: { id: 7, username: 'StubPlayer', avatar_url: null, statistics: { global_rank: 1234 } } })
    if (url.pathname === '/api/osu/v2/users/7/scores/best') return route.fulfill({ json: bestScores() })
    if (url.pathname === '/api/osu/v2/beatmapsets/search') {
      const q = url.searchParams.get('q') ?? ''
      log.queries.push(q)
      const sets = /creator="favmapper"/i.test(q) ? FAV_SETS : OTHER_SETS
      const json = sets.map((set) => ({ ...officialApiSet(set), status: 'ranked' }))
      return route.fulfill({ json: { beatmapsets: json, cursor: null, total: json.length } })
    }
    return route.fulfill({ status: 404, json: { error: 'not_found' } })
  })
  return log
}

/** 往账号库写一份已登录的会话（同 `osuAccount.ts` 的存储形状；216 同款）。 */
async function seedSignedIn(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('osu-web-account', 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('auth')) req.result.createObjectStore('auth')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const put = (key: string, value: unknown): Promise<void> =>
      new Promise((resolve, reject) => {
        const tx = db.transaction('auth', 'readwrite')
        tx.objectStore('auth').put(value, key)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
    await put('token', { accessToken: 'acc-e2e', refreshToken: 'ref-e2e', expiresAt: Date.now() + 86_400_000 })
    await put('me', { user: { id: 7, username: 'StubPlayer', avatarUrl: null, globalRank: 1234, isSupporter: false }, fetchedAt: Date.now() })
    db.close()
  })
}

interface Card {
  readonly setId: number
  readonly creator: string
  readonly reason: string
}
interface Reading {
  /** 快照里台上的整张列表（`list[0]` 是在播的）。 */
  readonly cards: readonly Card[]
  /** 舞台上的卡、它的理由文字，「下一首」按钮上的标题。 */
  readonly onStage: number | null
  readonly onStageReason: string | null
  readonly upNext: string | null
}

/** 一次读完：快照里的列表（含理由）、舞台上的卡与理由、「下一首」。 */
function readRoam(page: Page): Promise<Reading> {
  return page.evaluate(async () => {
    const snapshot = await new Promise<{ list?: { set: { setId: number; creator: string }; reason: string }[] } | null>((resolve, reject) => {
      const open = indexedDB.open('osu-web-roam-session')
      open.onupgradeneeded = () => open.transaction?.abort()
      open.onerror = () => resolve(null)
      open.onsuccess = () => {
        const db = open.result
        if (!db.objectStoreNames.contains('session')) {
          db.close()
          resolve(null)
          return
        }
        const req = db.transaction('session', 'readonly').objectStore('session').get('current')
        req.onsuccess = () => {
          db.close()
          resolve(req.result ?? null)
        }
        req.onerror = () => reject(req.error)
      }
    })
    const stage = document.querySelector('[data-testid="roam-card"]')
    const id = stage?.getAttribute('data-set-id')
    return {
      cards: (snapshot?.list ?? []).map((c) => ({ setId: c.set.setId, creator: c.set.creator, reason: c.reason })),
      onStage: id === undefined || id === null ? null : Number(id),
      onStageReason: document.querySelector('[data-testid="roam-reason"]')?.textContent?.trim() ?? null,
      upNext: document.querySelector('[data-testid="roam-next"] .rs-next-title')?.textContent?.trim() ?? null,
    }
  })
}

/** 镜像收到过下载请求的集合号（预下载窗口与开局的下载都经它）。 */
function downloadedIds(fake: FakeMirror): Set<number> {
  const ids = new Set<number>()
  for (const r of fake.mirrorRequests) {
    // Mino `/d/<id>`、`/d/<id>n`，osu.direct `/api/d/<id>`（`fakeMirror31.ts` 的下载路由）。
    const m = /\/d\/(\d+)n?$/.exec(new URL(r.url).pathname)
    if (m) ids.add(Number(m[1]))
  }
  return ids
}

/** 调谐抽屉里的探索度滑块（`roam-exploration`）：像拖完松手一样写值、发 input 与 change；再收起抽屉。 */
async function setExploration(page: Page, value: number): Promise<void> {
  await page.getByTestId('roam-footer-tuning').click()
  const slider = page.getByTestId('roam-exploration')
  await expect(slider).toBeVisible()
  await slider.evaluate((el, v) => {
    const input = el as HTMLInputElement
    input.value = String(v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
  await expect(slider).toHaveValue(String(value))
  await page.getByTestId('roam-footer-tuning').click()
  await expect(slider).toBeHidden()
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.OW_218_SHOT_DIR
  if (dir === undefined || dir === '') return
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(dir, `${name}.png`) })
}

const isFav = (c: Card | undefined): boolean => c !== undefined && FAV_IDS.has(c.setId) && c.creator === FAV

test.describe('#218 漫游调谐：贴合口味 / 换换口味来回切换立即生效（已登录，路由桩）', () => {
  test.use({
    storageState: async ({ baseURL }, use) => {
      if (!baseURL) throw new Error('需要配置里的 use.baseURL')
      await use(firstRunDismissedStorage(new URL(baseURL).origin, { [SETTINGS_SCHEMA.roamFilters.key]: { ...DEFAULT_ROAM_FILTERS, exploration: 0 } }))
    },
  })

  test('@core 0% 是常打谱师 → 100% 换换口味 → 预下载进缓存、连跳几首 → 拉回 0%，「下一首」立刻回到常打谱师，台上没有「换换口味」', async ({ page, baseURL }) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [...FAV_SETS, ...OTHER_SETS], new URL(baseURL!).origin)
    const relay = await installRelay(page)

    await gotoMainMenuInitial(page)
    await seedSignedIn(page)
    await gotoMainMenuInitial(page)
    await revealToolbar(page)
    await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedIn')

    // 1. 探索度 0%：按谱师的官方搜索发了，「下一首」是常打谱师的谱面，在播的那张也是。
    await enterRoamFromMainMenu(page)
    await expect(page.getByTestId('roam-card')).toBeVisible({ timeout: 30_000 })
    await expect.poll(async () => (await readRoam(page)).cards.length, { timeout: 60_000, message: '列表补满 5 张' }).toBe(5)
    const first = await readRoam(page)
    test.info().annotations.push({ type: 'step1', description: JSON.stringify(first) })
    expect(relay.queries.some((q) => q.startsWith('creator="favmapper"')), relay.queries.join(' | ')).toBe(true)
    expect({ onAirFav: isFav(first.cards[0]), nextFav: isFav(first.cards[1]), nextReason: first.cards[1]?.reason, stageReason: first.onStageReason, upNext: first.upNext?.startsWith('Fav Fixture') ?? false }).toEqual({
      onAirFav: true,
      nextFav: true,
      nextReason: 'mapper',
      stageReason: zhRoam['roam.reason.mapper'],
      upNext: true,
    })
    expect(first.cards.slice(1).filter((c) => c.reason === 'explore')).toEqual([])
    await shot(page, '1-taste-0')

    // 2. 拉到 100%：在播的那张不动，接下来的几张换成「换换口味」。
    const onAir = first.cards[0]!.setId
    await setExploration(page, 1)
    await expect
      .poll(async () => {
        const r = await readRoam(page)
        return { onAir: r.cards[0]?.setId, explore: r.cards.slice(1).filter((c) => c.reason === 'explore').length >= 3 }
      }, { timeout: 15_000, message: '100% 时接下来的几张换成换换口味' })
      .toEqual({ onAir, explore: true })
    await shot(page, '2-explore-100')

    // 3. 预下载窗口把第 2、3 张下进漫游缓存（在播满 3 s / 10 s）；再连跳三首，等新的第 2 张也下好。
    const far = await readRoam(page)
    const window2 = far.cards.slice(1, 3).map((c) => c.setId)
    await expect.poll(() => window2.every((id) => downloadedIds(fake).has(id)), { timeout: 60_000, message: '第 2、3 张下进了缓存' }).toBe(true)
    await expect.poll(() => fake.pendingDownloads(), { timeout: 30_000 }).toBe(0)
    const card = page.getByTestId('roam-card')
    for (let i = 0; i < 3; i++) {
      const id = (await readRoam(page)).onStage
      await page.getByTestId('roam-another').click()
      await expect(card).not.toHaveAttribute('data-set-id', String(id), { timeout: 30_000 })
    }
    await expect.poll(async () => {
      const r = await readRoam(page)
      const ids = downloadedIds(fake)
      return r.cards.length === 5 && r.cards.slice(1, 3).every((c) => ids.has(c.setId))
    }, { timeout: 60_000, message: '连跳之后新的第 2、3 张也下进了缓存' }).toBe(true)
    await expect.poll(() => fake.pendingDownloads(), { timeout: 30_000 }).toBe(0)
    const before = await readRoam(page)
    const cachedExplore = before.cards.slice(1).filter((c) => c.reason === 'explore' && downloadedIds(fake).has(c.setId)).map((c) => c.setId)
    test.info().annotations.push({ type: 'before-return', description: JSON.stringify({ before, cachedExplore }) })
    expect(cachedExplore.length, '拉回之前：接下来的几张里有已经下进缓存的「换换口味」').toBeGreaterThan(0)

    // 4. 拉回 0%：「下一首」立刻回到常打谱师的谱面；接下来的几张没有一张标「换换口味」，缓存里的那几张让位；在播的那张不动。
    await setExploration(page, 0)
    await expect
      .poll(async () => {
        const r = await readRoam(page)
        return {
          onAir: r.cards[0]?.setId,
          nextFav: isFav(r.cards[1]),
          nextReason: r.cards[1]?.reason,
          upNextFav: r.upNext?.startsWith('Fav Fixture') ?? false,
          exploreAfter: r.cards.slice(1).filter((c) => c.reason === 'explore').map((c) => c.setId),
          count: r.cards.length,
        }
      }, { timeout: 10_000, message: '拉回 0% 之后立即回到贴合口味' })
      .toEqual({ onAir: before.cards[0]!.setId, nextFav: true, nextReason: 'mapper', upNextFav: true, exploreAfter: [], count: 5 })
    await shot(page, '3-taste-back-0')
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })
})
