// #216：登录 osu! 账号之后，漫游台立刻按线上成绩（官方 Best）推荐。全部用路由桩：`/api/osu/*`（同源中转）、`osu.ppy.sh`（授权页）、镜像站（`installFakeMirror`），不碰真实的 osu!。
//
// 读数：漫游会话的快照（IndexedDB `osu-web-roam-session` / `session` / `current`，会话每次变动都写它）给出台上整张列表，
// 调谐抽屉给出自动星级与官方说明。同一时刻的几样读数在一次 `page.evaluate` 里读完。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { enterRoamFromMainMenu, gotoMainMenuInitial, revealToolbar } from './helpers/navigation'
import { ROAM_FAKE_SETS, installFakeMirror, officialApiSet, type FakeSet } from './helpers/fakeMirror31'
import { collectPageErrors } from './helpers/pageErrors'
import zhRoam from '../src/i18n/locales/zh/roam.ts'

/** 登录后才合适的候选：6.4–6.9★（落在下面 Best 算出的自动星级 6.11–7.01 里）。游客的缺省星级 3–5 选不到它们。 */
const ONLINE_SETS: readonly FakeSet[] = [1, 2, 3, 4, 5, 6].map((i) => ({
  id: 920000 + i,
  title: `Online Fixture ${String.fromCharCode(64 + i)}`,
  artist: 'Online Artist',
  creator: `online_mapper_${i}`,
  ranked: 1,
  video: false,
  difficulties: [{ version: `Online ${i}`, mode: 0, stars: 6.3 + i * 0.1 }],
  roam: { lengthSec: 90, year: 2020 },
}))
const GUEST_IDS = new Set(ROAM_FAKE_SETS.map((s) => s.id))
const ONLINE_IDS = new Set(ONLINE_SETS.map((s) => s.id))

/**
 * 10 条官方 Best（osu!，星级 6.0 … 6.9），形状照 `SoloScoreInfo.cs`：`users/{id}/scores/best` 的条目不带嵌套的 `user`（`APIUser? User` 可空）。
 * 全部进画像：62 分位 = 6.5 + 0.58 × 0.1 = 6.558，自动星级 6.108–7.008，取两位小数 6.11–7.01。
 */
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
    beatmapset: { id: 90_000 + i, creator: 'BestMapper', title: 'Best', artist: 'Best' },
  }))
}
const AUTO_STARS_TEXT = '★ 6.11 — 7.01'
const OFFICIAL_NOTE = zhRoam['roam.stage.official_note'].replace('{count}', '10')

const STUB_USER = { id: 7, username: 'StubPlayer', avatar_url: 'https://a.ppy.sh/7?1.png', statistics: { global_rank: 1234 } }
const STUB_AVATAR_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#6a8"/></svg>'

/** 启用态的假中转：换令牌、`me`、Best、官方搜索（漫游登录后走它，#133）。在 `installFakeMirror` 之后装（后登记的路由先匹配）。 */
async function installRelay(page: Page): Promise<{ best: string[] }> {
  const log = { best: [] as string[] }
  await page.route('**/api/osu/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/osu/status') return route.fulfill({ json: { enabled: true, clientId: '4242' } })
    if (url.pathname === '/api/osu/token') return route.fulfill({ json: { token_type: 'Bearer', expires_in: 86400, access_token: 'acc-1', refresh_token: 'ref-1' } })
    if (url.pathname === '/api/osu/v2/me') return route.fulfill({ json: STUB_USER })
    if (url.pathname === '/api/osu/v2/users/7/scores/best') {
      log.best.push(`${url.pathname}${url.search}`)
      return route.fulfill({ json: bestScores() })
    }
    if (url.pathname === '/api/osu/v2/beatmapsets/search') {
      const sets = [...ROAM_FAKE_SETS, ...ONLINE_SETS].map((set) => ({ ...officialApiSet(set), status: 'ranked' }))
      return route.fulfill({ json: { beatmapsets: sets, cursor: null, total: sets.length } })
    }
    return route.fulfill({ status: 404, json: { error: 'not_found' } })
  })
  await page.route('https://a.ppy.sh/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: STUB_AVATAR_SVG }))
  return log
}

interface RoamReading {
  /** 快照里台上的整张列表（`list[0]` 是在播的）。 */
  readonly cards: readonly { readonly setId: number; readonly stars: number }[]
  /** 舞台上显示的那张。 */
  readonly onStage: number | null
  /** 调谐抽屉里的自动星级（`★ lo — hi`）。 */
  readonly stars: string | null
  readonly note: string | null
}

/** 一次读完：快照里的列表、舞台上的卡、调谐抽屉的星级与官方说明。库还没建时不建它（升级事务直接中止）。 */
function readRoam(page: Page): Promise<RoamReading> {
  return page.evaluate(async () => {
    const snapshot = await new Promise<{ list?: { set: { setId: number }; diff: { stars: number } }[] } | null>((resolve, reject) => {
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
    const text = (id: string): string | null => document.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() ?? null
    const onStage = document.querySelector('[data-testid="roam-card"]')?.getAttribute('data-set-id')
    return {
      cards: (snapshot?.list ?? []).map((c) => ({ setId: c.set.setId, stars: c.diff.stars })),
      onStage: onStage === undefined || onStage === null ? null : Number(onStage),
      stars: document.querySelector('[data-testid="roam-stars-locked"] .rt-stars-value')?.textContent?.trim() ?? null,
      note: text('roam-official-note'),
    }
  })
}

/** 台上的卡按游客画像挑好了：5 张都是游客那一组（3–5★）。返回读数。 */
async function waitGuestStage(page: Page): Promise<RoamReading> {
  await expect(page.getByTestId('roam-card')).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await readRoam(page)).cards.length, { timeout: 30_000, message: '游客的列表补满 5 张' }).toBe(5)
  const guest = await readRoam(page)
  expect(guest.cards.every((c) => GUEST_IDS.has(c.setId)), JSON.stringify(guest.cards)).toBe(true)
  return guest
}

/** 登录之后的判据：自动星级与官方说明换成按 Best 算的；在播的那张（`list[0]`）不动，其余全换成合新星级的卡、补满 5 张。 */
function onlineVerdict(r: RoamReading, onAir: number): Record<string, unknown> {
  const rest = r.cards.slice(1)
  return {
    stars: r.stars,
    note: r.note,
    onAir: r.cards[0]?.setId ?? null,
    onStage: r.onStage,
    count: r.cards.length,
    restOnline: rest.length > 0 && rest.every((c) => ONLINE_IDS.has(c.setId) && c.stars >= 6.11 && c.stars <= 7.01),
  }
}
const ONLINE_EXPECTED = (onAir: number) => ({ stars: AUTO_STARS_TEXT, note: OFFICIAL_NOTE, onAir, onStage: onAir, count: 5, restOnline: true })

/** #217：刷新页面后摆回的旧快照：在播的那首没在响，`list[0]` 也按新画像换掉——整张列表都是合新星级的卡。 */
function allOnlineVerdict(r: RoamReading): Record<string, unknown> {
  return {
    stars: r.stars,
    note: r.note,
    onStageIsListHead: r.onStage !== null && r.onStage === (r.cards[0]?.setId ?? null),
    count: r.cards.length,
    allOnline: r.cards.length > 0 && r.cards.every((c) => ONLINE_IDS.has(c.setId) && c.stars >= 6.11 && c.stars <= 7.01),
  }
}
const ALL_ONLINE_EXPECTED = { stars: AUTO_STARS_TEXT, note: OFFICIAL_NOTE, onStageIsListHead: true, count: 5, allOnline: true }

/** #199 点唱机的音轨读数（`__owJukeboxLanes`）与当前元素的起播位置（`__owJukeboxStartMs`：同一个元素就不变），一次读完。 */
type Lane = { role: 'current' | 'retiring'; trackId: string | null; timeMs: number; volume: number; paused: boolean }
function readJukebox(page: Page): Promise<{ lanes: Lane[]; startMs: number | null }> {
  return page.evaluate(() => {
    const w = window as unknown as { __owJukeboxLanes: () => Lane[]; __owJukeboxStartMs: () => number | null }
    return { lanes: w.__owJukeboxLanes(), startMs: w.__owJukeboxStartMs() }
  })
}

/** 弹窗是另一个 Page：授权页的桩挂在 context 上，弹窗才拦得到。 */
async function installAuthorizeStub(page: Page): Promise<void> {
  await page.context().route('https://osu.ppy.sh/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>authorize stub</title>' }))
}

/** 工具栏的用户按钮 → 登录浮层 → 弹窗授权 → 弹窗带着授权结果回到站点、交回主窗口；登好之后收起浮层。 */
async function signInViaPopup(page: Page): Promise<void> {
  await revealToolbar(page)
  await page.getByTestId('toolbar-user').click()
  await expect(page.getByTestId('login-overlay')).toHaveAttribute('data-open', 'true')
  const opened = page.waitForEvent('popup')
  await page.getByTestId('login-sign-in').click()
  const popup = await opened
  await popup.waitForURL(/osu\.ppy\.sh\/oauth\/authorize/)
  const state = new URL(popup.url()).searchParams.get('state') ?? ''
  const closed = popup.waitForEvent('close')
  await popup.evaluate((url) => location.assign(url), `${new URL(page.url()).origin}/#osu_code=code-1&osu_state=${state}`)
  await closed
  await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedIn')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('login-overlay')).not.toHaveAttribute('data-open', 'true')
}

/** 往账号库写一份已登录的会话（同 `osuAccount.ts` 的存储形状）。 */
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

/** 把漫游快照改成修复前的样子（去掉 `profileOwner`）；返回改完之后快照的键。 */
function stripSnapshotOwner(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('osu-web-roam-session')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('session', 'readwrite')
          const store = tx.objectStore('session')
          const req = store.get('current')
          let keys: string[] = []
          req.onsuccess = () => {
            const snap = { ...(req.result as Record<string, unknown>) }
            delete snap.profileOwner
            keys = Object.keys(snap).sort()
            store.put(snap, 'current')
          }
          tx.oncomplete = () => {
            db.close()
            resolve(keys)
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
  )
}

/** 打开调谐抽屉（自动星级那一行与官方说明在里面）。 */
async function openTuning(page: Page): Promise<void> {
  await page.getByTestId('roam-footer-tuning').click()
  await expect(page.getByTestId('roam-stars-locked')).toBeVisible()
}

test.describe('#216 登录之后漫游按线上成绩推荐（路由桩）', () => {
  test('@core 在漫游台上弹窗登录：自动星级、官方说明立刻换成按 Best 算的，登录前挑的旧卡（在播的那张除外）换成合新画像的', async ({ page, baseURL }) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    await installFakeMirror(page, [...ROAM_FAKE_SETS, ...ONLINE_SETS], new URL(baseURL!).origin)
    const relay = await installRelay(page)
    await installAuthorizeStub(page)

    await gotoMainMenuInitial(page)
    await revealToolbar(page)
    await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedOut')
    await enterRoamFromMainMenu(page)
    const guest = await waitGuestStage(page)
    await openTuning(page)
    expect((await readRoam(page)).note).toBeNull()
    expect(relay.best).toEqual([])

    // 在漫游台上登录（弹窗）：在播的那首正在响，留着；其余换成按新画像挑的。
    await signInViaPopup(page)
    if ((await page.getByTestId('roam-stars-locked').count()) === 0) await openTuning(page)

    const onAir = guest.cards[0]!.setId
    await expect.poll(async () => onlineVerdict(await readRoam(page), onAir), { timeout: 60_000, message: '登录之后台上换成按线上画像挑的卡' }).toEqual(ONLINE_EXPECTED(onAir))
    expect(relay.best).toEqual(['/api/osu/v2/users/7/scores/best?mode=osu&limit=100'])
    expect(errors).toEqual([])
  })

  for (const legacy of [false, true]) {
    test(`${legacy ? '' : '@core '}刷新页面后带着游客快照（${legacy ? '修复前、没有 profileOwner 的' : '记着 offline 的'}）进漫游台：整张列表（含在播的 list[0]）立刻换成按线上画像挑的`, async ({ page, baseURL }) => {
      test.setTimeout(180_000)
      const errors = collectPageErrors(page)
      await installFakeMirror(page, [...ROAM_FAKE_SETS, ...ONLINE_SETS], new URL(baseURL!).origin)
      await installRelay(page)

      // 游客逛一趟漫游：台上 5 张游客的卡，写进快照。
      await gotoMainMenuInitial(page)
      await revealToolbar(page)
      await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedOut')
      await enterRoamFromMainMenu(page)
      const guest = await waitGuestStage(page)

      // 登录（写一份会话），重新打开站点：启动时恢复登录，停在主菜单。刷新之后没有在响的漫游曲目。
      await seedSignedIn(page)
      await gotoMainMenuInitial(page)
      if (legacy) expect(await stripSnapshotOwner(page)).not.toContain('profileOwner')
      await revealToolbar(page)
      await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedIn')

      // 进漫游台：快照摆回来，随即连 list[0] 一起按线上画像换掉（那首没在响，不算「正在放」）。
      await enterRoamFromMainMenu(page)
      await expect(page.getByTestId('roam-card')).toBeVisible({ timeout: 30_000 })
      await openTuning(page)
      await expect.poll(async () => allOnlineVerdict(await readRoam(page)), { timeout: 60_000, message: '游客快照（含在播的那张）按线上画像刷新' }).toEqual(ALL_ONLINE_EXPECTED)
      expect(guest.cards.map((c) => c.setId)).not.toContain((await readRoam(page)).cards[0]!.setId)
      expect(errors).toEqual([])
    })
  }

  test('#217 游客在漫游里听着一首，回主菜单（它接着放）登录再回来：同一首不断、进度连续，其余的卡换成按线上画像挑的', async ({ page, baseURL }) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    await installFakeMirror(page, [...ROAM_FAKE_SETS, ...ONLINE_SETS], new URL(baseURL!).origin)
    await installRelay(page)
    await installAuthorizeStub(page)

    await gotoMainMenuInitial(page)
    await revealToolbar(page)
    await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedOut')
    await enterRoamFromMainMenu(page)
    const guest = await waitGuestStage(page)
    const onAir = guest.cards[0]!.setId
    const track = `roam:${onAir}`
    // 在播的那张下好、整曲在响。
    await expect.poll(async () => (await readJukebox(page)).lanes.map((l) => [l.role, l.trackId, l.paused]), { timeout: 30_000, message: '在播的那张整曲在响' }).toEqual([['current', track, false]])
    const startMs = (await readJukebox(page)).startMs

    // 回主菜单：#199 那首接着放。在主菜单弹窗登录。
    await page.getByTestId('roam-back').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await signInViaPopup(page)
    const onMenu = await readJukebox(page)
    expect(onMenu.lanes.map((l) => [l.role, l.trackId, l.paused]), '登录之后主菜单上还是那首在响').toEqual([['current', track, false]])

    // 再进漫游台：在播的还是那首（同一个元素、从原进度接着放），其余的换成按线上画像挑的。
    await enterRoamFromMainMenu(page)
    await expect(page.getByTestId('roam-card')).toBeVisible({ timeout: 30_000 })
    await openTuning(page)
    await expect.poll(async () => onlineVerdict(await readRoam(page), onAir), { timeout: 60_000, message: '其余的卡按线上画像刷新' }).toEqual(ONLINE_EXPECTED(onAir))
    const back = await readJukebox(page)
    expect(back.lanes.map((l) => [l.role, l.trackId, l.paused]), '同一首没断').toEqual([['current', track, false]])
    expect(back.lanes[0]!.timeMs, '从主菜单上的进度接着放').toBeGreaterThanOrEqual(onMenu.lanes[0]!.timeMs)
    expect(back.startMs, '同一个元素，没有重新起播').toBe(startMs)
    expect(errors).toEqual([])
  })
})
