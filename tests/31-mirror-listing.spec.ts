// #31 谱面列表：从第三方镜像站浏览、搜索、下载谱面，下载的 `.osz` 直接进现有导入。
//
// 全部走 `tests/helpers/fakeMirror31.ts` 的假镜像（`page.route`），**没有任何真实网络**：兜底路由会中止并记下一切不属于本站、也不属于假镜像的外部请求，
// 每条用例末尾断言它为空。夹具谱面是现造的合成 `.osz`。
// 覆盖：搜索出卡片、下载进库（含「下载中」状态）、库里已有、搜索与下载的镜像回退、所有镜像都失败、SayoBot 最小搜索兜底、锁定镜像、请求头与 Referer 的守卫、
// 启动期零外部请求。选镜像的策略与响应映射的细节在 `src/mirror/*.test.mts`。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { enterRoamFromMainMenu, enterSoloFromMainMenu, gotoMainMenuInitial, gotoSongSelect, revealToolbar } from './helpers/navigation'
import { clickStart, clickStartButton, goToMenu, importSets, openJukeboxPopover, rowOf, type TestSet } from './helpers/jukeboxFlow'
import { collectPageErrors } from './helpers/pageErrors'
import { readLibrary } from './helpers/dragDrop34c'
import { selectOption } from './helpers/dropdown'
import { BROWSER_DEFAULT_HEADERS, DEFAULT_FAKE_SETS, ROAM_AUTO_OBJECT_TIMES, ROAM_AUTO_OSU_NEXT, ROAM_AUTO_SETS, ROAM_FAKE_SETS, ROAM_RESUME_OBJECT_TIMES, ROAM_RESUME_SET, fakeOsz, installFakeMirror, officialApiSet, type FakeMirror, type FakeSet } from './helpers/fakeMirror31'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { importSkinFileInSettings } from './helpers/skinImport'
import { buildLegacyHudOsk, exerciseWatchControls, expectLegacyHudInViewport } from './helpers/watch27'
import { buildMenuTestOsu, buildSolidColorPng, toneWav } from './helpers/menu05b'
import { zipSync } from 'fflate'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { firstRunDismissedStorage, type SeededStorageState } from './helpers/firstRunStorage41'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { DEFAULT_ROAM_FILTERS } from '../src/roam/types.ts'
import zhListing from '../src/i18n/locales/zh/listing.ts'

const LABEL: Record<string, string> = { 'catboy.best': 'Mino', 'osu.direct': 'osu.direct', 'api.sayobot.cn': 'SayoBot', 'dl.sayobot.cn': 'SayoBot' }

async function setup(page: Page, baseURL: string | undefined): Promise<FakeMirror> {
  const fake = await installFakeMirror(page, DEFAULT_FAKE_SETS, new URL(baseURL!).origin)
  await gotoSongSelect(page)
  return fake
}

async function openListing(page: Page): Promise<void> {
  await revealToolbar(page)
  await page.getByTestId('toolbar-listing-toggle').click()
  await expect(page.getByTestId('beatmap-listing')).toHaveAttribute('data-open', 'true')
}

/** 73a：下载导入完成、队列空、不在游玩时，背后切去选歌页并选中新谱面，谱面列表保持开着（用户接着翻、接着下），所以这里只确认它还开着；要看的卡片状态由调用方的断言轮询。 */
async function reopenListing(page: Page): Promise<void> {
  await expect(page.getByTestId('beatmap-listing')).toHaveAttribute('data-open', 'true')
}

/** 搜索请求地址里的状态参数（Mino 是重复参数，osu.direct 是逗号分隔）。 */
function statusesOf(url: string): number[] {
  const p = new URL(url).searchParams
  return p
    .getAll('status')
    .flatMap((v) => v.split(','))
    .map(Number)
}
const offsetOf = (url: string): number => Number(new URL(url).searchParams.get('offset') ?? 0)
const isSearch = (url: string): boolean => /\/api\/v2\/search/.test(url)

const card = (page: Page, setId: number) => page.locator(`[data-testid="listing-card"][data-set-id="${setId}"]`)

/** 下载请求里的集合号（按顺序；Mino `/d/<id>[n]`、osu.direct `/api/d/<id>`）。 */
const downloadedSets = (fake: FakeMirror): number[] =>
  fake.mirrorRequests.flatMap((r) => {
    const m = /\/(?:api\/)?d\/(\d+)n?$/.exec(new URL(r.url).pathname)
    return m ? [Number(m[1])] : []
  })

/** #87：本地成绩库里的成绩（按标题）。 */
/** #87 D5：「最近游玩」记录（`osu-web-library-lastplayed`）里有哪些 md5。库还没建时是空（读的时候不建库：建出一个空库，产品自己的建表就不会再跑）。 */
function lastPlayedKeys(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const req = indexedDB.open('osu-web-library-lastplayed')
        req.onupgradeneeded = () => req.transaction?.abort()
        req.onerror = () => resolve([])
        req.onsuccess = () => {
          const db = req.result
          if (!db.objectStoreNames.contains('lastplayed')) {
            db.close()
            resolve([])
            return
          }
          const keys = db.transaction('lastplayed', 'readonly').objectStore('lastplayed').getAllKeys()
          keys.onsuccess = () => {
            db.close()
            resolve(keys.result.map(String))
          }
        }
      }),
  )
}

function storedScoreTitles(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const req = indexedDB.open('osu-web-scores')
        req.onsuccess = () => {
          const db = req.result
          if (!db.objectStoreNames.contains('records')) return resolve([])
          db.transaction('records', 'readonly').objectStore('records').getAll().onsuccess = (e) => resolve(((e.target as IDBRequest).result as { title: string }[]).map((r) => r.title))
        }
        req.onerror = () => resolve(['<open failed>'])
      }),
  )
}

/** #134：此刻窗口有没有焦点、页面是不是隐藏（产品读的就是这两样）。 */
function focusProbe(page: Page): Promise<{ focused: boolean; hidden: boolean }> {
  return page.evaluate(() => ({ focused: document.hasFocus(), hidden: document.hidden }))
}

/**
 * #134：让页面真的失焦、但仍可见（玩家在另一个窗口做事）。Playwright 给每一页开着焦点模拟（`hasFocus()` 恒真），先用 CDP
 * `Emulation.setFocusEmulationEnabled` 关掉，再把同一上下文里新开的一页提到前面。实测只在 `--gpu` 用的新 headless（`chromium` channel）里
 * 真的失焦，旧 headless shell 里 `hasFocus()` 仍是 true，所以用它的用例标 `@gpu`。返回新开的那一页：关掉它、再 `bringToFront` 原页即回到焦点。
 */
async function moveFocusAway(page: Page): Promise<Page> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false })
  const other = await page.context().newPage()
  await other.bringToFront()
  await expect.poll(() => focusProbe(page), { message: '探针：页面失焦且仍可见' }).toEqual({ focused: false, hidden: false })
  return other
}

test.describe('谱面列表（#31）', () => {
  test('启动、选歌页上没有任何外部请求（联网只发生在打开列表之后）', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    await page.waitForTimeout(1500)
    expect(fake.mirrorRequests).toEqual([])
    expect(fake.strayRequests).toEqual([])
  })

  test('搜索出卡片：缺省是 Leaderboard，筛选与输入各自重新搜索，提示条点名正在用的镜像', async ({ page, baseURL }) => {
    const errors = collectPageErrors(page)
    const fake = await setup(page, baseURL)
    await openListing(page)

    // 默认状态筛选 = Has Leaderboard：ranked 与 loved 在，graveyard 不在。
    await expect(page.getByTestId('listing-card')).toHaveCount(2)
    await expect(card(page, 900001)).toContainText('Listing Fixture Alpha')
    await expect(card(page, 900001).getByTestId('listing-status')).toBeVisible()
    await expect(card(page, 900002)).toContainText('Listing Fixture Bravo')
    await expect(card(page, 900003)).toHaveCount(0)
    await expect(page.getByTestId('listing-status-leaderboard')).toHaveAttribute('aria-checked', 'true')
    // 第一次搜索的请求里，状态参数就是官方 Leaderboard 对应的 ranked / approved / qualified / loved（1、2、3、4）。
    const firstSearch = fake.mirrorRequests.find((r) => isSearch(r.url))!
    expect(statusesOf(firstSearch.url)).toEqual([1, 2, 3, 4])

    // 提示条常驻，点名搜索实际用的镜像。
    const first = fake.hostsOf('search')[0]!
    await expect(page.getByTestId('listing-notice')).toContainText(LABEL[first]!)

    // 难度谱：Alpha 有 osu 与 mania 两个模式。
    await expect(card(page, 900001).locator('.spectrum-group')).toHaveCount(2)

    // 换状态：Graveyard 里只有 Charlie。
    await page.getByTestId('listing-status-graveyard').click()
    await expect(page.getByTestId('listing-card')).toHaveCount(1)
    await expect(card(page, 900003)).toBeVisible()

    // 换回 Any + 输入关键词（500 ms 防抖后搜索）。
    await page.getByTestId('listing-status-any').click()
    await expect(page.getByTestId('listing-card')).toHaveCount(3)
    await page.getByTestId('listing-search').fill('bravo')
    await expect(page.getByTestId('listing-card')).toHaveCount(1)
    await expect(card(page, 900002)).toBeVisible()

    // 模式筛选：catch 里只有 Charlie（Any 状态下），关键词清掉。
    await page.getByTestId('listing-search').fill('')
    await page.getByTestId('listing-mode-catch').click()
    await expect(page.getByTestId('listing-card')).toHaveCount(1)
    await expect(card(page, 900003)).toBeVisible()

    // 没有结果。
    await page.getByTestId('listing-search').fill('zzz-no-such-beatmap')
    await expect(page.getByTestId('listing-empty')).toBeVisible()

    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test('下载：下载中状态 → 导入 → 库里已有；文件进了谱面库，选歌页显示它', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    await openListing(page)
    await expect(card(page, 900001)).toBeVisible()
    expect(await readLibrary(page)).toEqual([])

    const hold = fake.holdDownloads()
    await card(page, 900001).getByTestId('listing-download').click()
    await expect(card(page, 900001)).toHaveAttribute('data-state', 'downloading')
    await expect(card(page, 900001).getByTestId('listing-progress')).toBeVisible()
    await expect(card(page, 900001).getByTestId('listing-download')).toBeDisabled()
    hold.release()

    await reopenListing(page)
    await expect(card(page, 900001)).toHaveAttribute('data-state', 'local')
    await expect(card(page, 900001).getByTestId('listing-in-library')).toBeVisible()
    await expect(card(page, 900001).getByTestId('listing-download')).toHaveCount(0)
    expect((await readLibrary(page)).map((e) => e.filename)).toEqual(['900001 Fixture Artist - Listing Fixture Alpha.osz'])
    // 其它卡片不受影响。
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'idle')

    // 关掉浮层，选歌页上能看到它。
    await page.getByTestId('listing-close').click()
    await expect(page.getByTestId('beatmap-listing')).toHaveCount(0)
    await expect(page.getByTestId('song-select').getByText('Listing Fixture Alpha').first()).toBeVisible()
    expect(fake.strayRequests).toEqual([])
  })

  test('下完自动跳转（#73）：队列空、不在游玩时谱面列表保持开着，背后选歌页选中新下的那一集、点唱机换成它的音乐；库里已有的卡片点一下收起浮层并跳过去', async ({ page, baseURL }) => {
    const errors = collectPageErrors(page)
    const fake = await setup(page, baseURL)
    // 库里先放一张 Alpha 并选中它，这样「选中了新下的 Bravo」不会是空库回落的巧合。
    await page.getByTestId('osz-file-input').first().setInputFiles({ name: 'alpha.osz', mimeType: 'application/octet-stream', buffer: fakeOsz(DEFAULT_FAKE_SETS[0]!) })
    await expect.poll(async () => (await readLibrary(page)).length).toBe(1)
    await expect(page.getByTestId('selected-title')).toHaveText('Listing Fixture Alpha')

    await openListing(page)
    await expect(card(page, 900002)).toBeVisible()
    const hold = fake.holdDownloads()
    await card(page, 900002).getByTestId('listing-download').click()
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'downloading')
    await expect(page.getByTestId('beatmap-listing')).toHaveAttribute('data-open', 'true') // 下载中不动
    hold.release()
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'local')
    // 列表保持开着；背后的选歌页选中了新下的 Bravo。
    await expect(page.getByTestId('selected-title')).toHaveText('Listing Fixture Bravo')
    await expect(page.getByTestId('beatmap-listing')).toHaveAttribute('data-open', 'true')
    // 键盘焦点没有掉出列表（下载钮被禁用、被「已入库」钮换掉、背后换屏之后，焦点退到列表的搜索框）。
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-testid="beatmap-listing"]'))).toBe(true)
    // 点唱机的当前曲目是它（点唱机浮层要点工具栏的按钮才挂内容，点开它会收起列表，所以放在「列表仍开着」之后读）。
    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(page.getByTestId('jukebox-current-title')).toHaveText('Listing Fixture Bravo')
    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(page.getByTestId('jukebox-popover')).toBeHidden()

    // 库里已有的卡片：点它的「去谱面」按钮（键盘也能到的那个入口），回到 Alpha。
    await openListing(page)
    await expect(card(page, 900001)).toHaveAttribute('data-state', 'local')
    await card(page, 900001).getByRole('button', { name: '前往谱面' }).click()
    await expect(page.getByTestId('beatmap-listing')).toHaveCount(0)
    await expect(page.getByTestId('selected-title')).toHaveText('Listing Fixture Alpha')
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).not.toBe('toolbar-listing-toggle')
    expect(errors).toEqual([])
    expect(fake.strayRequests).toEqual([])
  })

  test('有视频的集合默认下无视频版：Mino 的 /d/<id>n；Mino 失败后换 osu.direct 并在卡片上说明含视频', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    await openListing(page)
    await expect(card(page, 900002)).toBeVisible()

    fake.fail('catboy.best', 'http500')
    const hold = fake.holdDownloads()
    await card(page, 900002).getByTestId('listing-download').click()
    await expect(card(page, 900002).getByTestId('listing-card-message')).toContainText('osu.direct')
    hold.release()
    await reopenListing(page)
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'local')

    const downloads = fake.mirrorRequests.filter((r) => /\/(d\/|api\/d\/)/.test(r.url))
    expect(downloads.map((r) => r.url)).toEqual(['https://catboy.best/d/900002n', 'https://osu.direct/api/d/900002'])
  })

  test('库里已有的集合：卡片直接是「已在库里」，没有下载按钮', async ({ page, baseURL }) => {
    await setup(page, baseURL)
    await page.getByTestId('osz-file-input').first().setInputFiles({ name: 'alpha.osz', mimeType: 'application/octet-stream', buffer: fakeOsz(DEFAULT_FAKE_SETS[0]!) })
    await expect.poll(async () => (await readLibrary(page)).length).toBe(1)
    await openListing(page)
    await expect(card(page, 900001)).toHaveAttribute('data-state', 'local')
    await expect(card(page, 900001).getByTestId('listing-download')).toHaveCount(0)
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'idle')
  })

  for (const how of ['http500', 'abort'] as const) {
    test(`搜索失败自动换另一个镜像并明说（${how === 'http500' ? 'HTTP 500' : '连接中止'}）`, async ({ page, baseURL }) => {
      const fake = await setup(page, baseURL)
      fake.failFirstContacted(how)
      await openListing(page)
      await expect(page.getByTestId('listing-card')).toHaveCount(2)
      const [failed, used] = fake.hostsOf('search')
      expect([failed, used].sort()).toEqual(['catboy.best', 'osu.direct'])
      const switched = page.getByTestId('listing-switched')
      await expect(switched).toBeVisible()
      await expect(switched).toContainText(LABEL[failed!]!)
      await expect(switched).toContainText(LABEL[used!]!)
      // 提示条点名的是实际给出结果的那个；之后的搜索直接问它，不再先试失败的那家。
      await expect(page.getByTestId('listing-notice')).toContainText(LABEL[used!]!)
      await page.getByTestId('listing-status-any').click()
      await expect(page.getByTestId('listing-card')).toHaveCount(3)
      expect(fake.hostsOf('search').slice(2)).toEqual([used])
      expect(fake.strayRequests).toEqual([])
    })
  }

  test('两个镜像都失败退到 SayoBot 的最小搜索：能下，没有难度谱，并明说', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    fake.fail('catboy.best', 'http500')
    fake.fail('osu.direct', 'abort')
    await openListing(page)
    await expect(page.getByTestId('listing-card')).toHaveCount(2)
    await expect(page.getByTestId('listing-minimal')).toBeVisible()
    await expect(page.getByTestId('listing-notice')).toContainText('SayoBot')
    await expect(card(page, 900001).locator('.spectrum-group')).toHaveCount(0)
    expect(fake.hostsOf('search').filter((h) => h === 'api.sayobot.cn').length).toBe(1)
  })

  test('所有镜像都不可用：说明哪些没响应、本地游玩不受影响，修好之后点重试', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    for (const host of ['catboy.best', 'osu.direct', 'api.sayobot.cn']) fake.fail(host, 'http500')
    await openListing(page)
    const failure = page.getByTestId('listing-failure')
    await expect(failure).toBeVisible()
    await expect(failure).toContainText('Mino')
    await expect(failure).toContainText('SayoBot')
    await expect(page.getByTestId('listing-card')).toHaveCount(0)
    for (const host of ['catboy.best', 'osu.direct', 'api.sayobot.cn']) fake.fail(host, null)
    await page.getByTestId('listing-retry').click()
    await expect(page.getByTestId('listing-card')).toHaveCount(2)
    await expect(failure).toHaveCount(0)
  })

  test('下载失败换另一个镜像；两个都失败时卡片留下说明，可以重试', async ({ page, baseURL }) => {
    test.setTimeout(90_000) // 三家都失败（5xx、断开都是瞬时失败）要先走完三轮自动重试：退避 2 s + 5 s + 10 s，才出失败说明（#199）
    const fake = await setup(page, baseURL)
    await openListing(page)
    await expect(card(page, 900001)).toBeVisible()

    fake.failFirstContacted('http500')
    await card(page, 900001).getByTestId('listing-download').click()
    await reopenListing(page)
    await expect(card(page, 900001)).toHaveAttribute('data-state', 'local')
    const hosts = fake.hostsOf('download')
    expect(hosts.length).toBe(2)
    expect(new Set(hosts)).toEqual(new Set(['catboy.best', 'osu.direct']))

    // 有视频的集合 + 无视频：Mino → osu.direct → SayoBot 三家都失败。
    fake.failFirstContacted(null)
    fake.fail('catboy.best', 'http500')
    fake.fail('osu.direct', 'abort')
    fake.fail('dl.sayobot.cn', 'http500')
    await card(page, 900002).getByTestId('listing-download').click()
    const message = card(page, 900002).getByTestId('listing-card-message')
    await expect(message).toBeVisible()
    // #199：瞬时失败先自动重试。等待期间卡片仍是「下载中」，说明里写着正在重试；不出失败说明、不弹错误通知。
    await expect(message).toContainText(/Retrying|重试/)
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'downloading')
    // 三轮都失败之后才是失败说明（点一下可重试）。
    await expect(message).toContainText('Mino', { timeout: 40_000 })
    await expect(message).toContainText('osu.direct')
    await expect(message).toContainText('SayoBot')
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'idle')
    fake.fail('catboy.best', null)
    await card(page, 900002).getByTestId('listing-download').click()
    await reopenListing(page)
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'local')
  })

  test('锁定镜像：只问它，不换；锁 osu.direct 又要无视频时说明它没有无视频版', async ({ page, baseURL }) => {
    test.setTimeout(90_000) // 锁定的镜像 5xx：三轮自动重试的退避共 17 s（#199）
    const fake = await setup(page, baseURL)
    await openListing(page)
    await expect(card(page, 900002)).toBeVisible()
    await selectOption(page.getByTestId('listing-mirror-select'), 'osudirect')
    // #122：浏览源锁定不连带下载源；「没有无视频版」的说明跟着下载源走。
    await expect(page.getByTestId('listing-locked-note')).toHaveCount(0)
    await selectOption(page.getByTestId('listing-download-mirror-select'), 'osudirect')
    await expect(page.getByTestId('listing-locked-note')).toBeVisible()
    await expect.poll(() => fake.hostsOf('search').at(-1)).toBe('osu.direct')
    await expect(page.getByTestId('listing-notice')).toContainText('osu.direct')

    await card(page, 900002).getByTestId('listing-download').click()
    await reopenListing(page)
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'local')
    expect(fake.hostsOf('download')).toEqual(['osu.direct'])

    // 锁定的镜像失败：不去别处。5xx 是瞬时失败，先自动重试三轮（#199，一轮只问它），三轮都失败才说失败。
    fake.fail('osu.direct', 'http500')
    await card(page, 900001).getByTestId('listing-download').click()
    await expect(card(page, 900001).getByTestId('listing-card-message')).toContainText('osu.direct', { timeout: 40_000 })
    await expect(card(page, 900001).getByTestId('listing-card-message')).not.toContainText(/Retrying|重试/)
    expect(fake.hostsOf('download')).toEqual(['osu.direct', 'osu.direct', 'osu.direct', 'osu.direct', 'osu.direct'])
  })

  test('#122 浏览源与下载源分开锁：搜索只打浏览源，下载只打下载源，失败不换', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    await openListing(page)
    await expect(card(page, 900001)).toBeVisible()

    await selectOption(page.getByTestId('listing-mirror-select'), 'mino')
    await selectOption(page.getByTestId('listing-download-mirror-select'), 'osudirect')
    await expect.poll(() => fake.hostsOf('search').at(-1)).toBe('catboy.best')
    await expect(page.getByTestId('listing-notice')).toContainText(/(Downloads: |下载：|ダウンロード：|다운로드: )osu\.direct/)
    await card(page, 900001).getByTestId('listing-download').click()
    await reopenListing(page)
    await expect(card(page, 900001)).toHaveAttribute('data-state', 'local')
    expect(fake.hostsOf('download')).toEqual(['osu.direct'])

    // 反过来：浏览 osu.direct、下载 Mino（有视频的集合 + 无视频 = Mino 的 /d/<id>n）；Mino 失败不去别处。
    const searchesBefore = fake.hostsOf('search').length
    await selectOption(page.getByTestId('listing-mirror-select'), 'osudirect')
    await selectOption(page.getByTestId('listing-download-mirror-select'), 'mino')
    await expect.poll(() => fake.hostsOf('search').length).toBeGreaterThan(searchesBefore)
    expect(fake.hostsOf('search').slice(searchesBefore).every((h) => h === 'osu.direct')).toBe(true)
    fake.failOnce('catboy.best', 'http503')
    await card(page, 900002).getByTestId('listing-download').click()
    // 503 是瞬时失败：不去别处，卡片写着正在重试，退避 2 s 之后再问同一个镜像（#199），这一次成功。
    await expect(card(page, 900002).getByTestId('listing-card-message')).toContainText(/Retrying|重试/)
    await expect.poll(() => fake.hostsOf('download')).toEqual(['osu.direct', 'catboy.best', 'catboy.best'])
    await reopenListing(page)
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'local')
    expect(fake.mirrorRequests.filter((r) => /\/(d\/|api\/d\/)/.test(r.url)).map((r) => r.url)).toEqual(['https://osu.direct/api/d/900001', 'https://catboy.best/d/900002n', 'https://catboy.best/d/900002n'])
    expect(fake.strayRequests).toEqual([])
  })

  for (const how of ['http503', 'http429'] as const) {
    test(`#122 自动下主源 ${how === 'http503' ? '503' : '429'}（读得到状态码）：下载换下一个镜像`, async ({ page, baseURL }) => {
      const fake = await setup(page, baseURL)
      await openListing(page)
      await expect(card(page, 900001)).toBeVisible()
      fake.failFirstContacted(how)
      await card(page, 900001).getByTestId('listing-download').click()
      await reopenListing(page)
      await expect(card(page, 900001)).toHaveAttribute('data-state', 'local')
      const hosts = fake.hostsOf('download')
      expect(hosts.length).toBe(2)
      expect(new Set(hosts)).toEqual(new Set(['catboy.best', 'osu.direct']))
    })
  }

  test('#122 封面：官方 404 换回退地址，载入后卡片与封面框一个像素都不挪；每张两次请求', async ({ page, baseURL }) => {
    const errors = collectPageErrors(page)
    const fake = await setup(page, baseURL)
    fake.failOfficialCovers(true)
    const hold = fake.holdFallbackCovers()
    await openListing(page)
    const target = card(page, 900001)
    await expect(target).toBeVisible()
    const cover = target.getByTestId('listing-cover')
    await expect(cover).toHaveAttribute('src', 'https://osu.direct/api/media/background/set/900001')
    // 量的是相对浮层面板的位置（面板自己的滑入动画不算位移）；先等它静止。
    const geometry = () =>
      target.evaluate((el) => {
        const panel = el.closest('.listing-panel')!.getBoundingClientRect()
        const r = (e: Element | null) => {
          const b = e!.getBoundingClientRect()
          return [b.x - panel.x, b.y - panel.y, b.width, b.height]
        }
        return { card: r(el), thumb: r(el.querySelector('.thumb')), title: r(el.querySelector('.card-title')) }
      })
    let settled = JSON.stringify(await geometry())
    await expect
      .poll(async () => {
        const now = JSON.stringify(await geometry())
        const same = now === settled
        settled = now
        return same
      })
      .toBe(true)
    const before = await geometry()
    hold.release()
    await expect.poll(() => cover.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
    const after = await geometry()
    // 逐项比差值：面板的变换在 CI 上会留下 1e-5 px 量级的浮点抖动（三个元素同步），不是布局位移；真正的跳动至少 1 px。
    const shift = (Object.keys(before) as (keyof typeof before)[]).flatMap((k) => before[k].map((v, i) => Math.abs(after[k][i]! - v)))
    expect(Math.max(...shift)).toBeLessThan(0.5)
    const requestsFor = (id: number) => [...fake.ppyRequests, ...fake.fallbackCoverRequests].filter((u) => u.includes(`/${id}/`) || u.endsWith(`/${id}`))
    expect(requestsFor(900001)).toEqual(['https://assets.ppy.sh/beatmaps/900001/covers/card.jpg', 'https://osu.direct/api/media/background/set/900001'])
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test('#122 封面：回退地址也 404 时只剩封面框的底色，总共两次请求、不再重试', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    fake.failOfficialCovers(true)
    fake.failFallbackCovers(true)
    await openListing(page)
    const target = card(page, 900001)
    await expect(target).toBeVisible()
    await expect.poll(() => fake.fallbackCoverRequests.filter((u) => u.endsWith('/900001')).length).toBe(1)
    await expect(target.getByTestId('listing-cover')).toHaveCount(0)
    await expect(target.locator('.thumb')).toBeVisible()
    await page.waitForTimeout(1500) // 不定时重试：等一会儿再数
    const requestsFor = (id: number) => [...fake.ppyRequests, ...fake.fallbackCoverRequests].filter((u) => u.includes(`/${id}/`) || u.endsWith(`/${id}`))
    expect(requestsFor(900001)).toEqual(['https://assets.ppy.sh/beatmaps/900001/covers/card.jpg', 'https://osu.direct/api/media/background/set/900001'])
    expect(fake.strayRequests).toEqual([])
  })

  test('请求不带任何自定义头，Referer 是默认的（页面没有设 no-referrer）', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    await openListing(page)
    await expect(card(page, 900001)).toBeVisible()
    await card(page, 900001).getByTestId('listing-download').click()
    await reopenListing(page)
    await expect(card(page, 900001)).toHaveAttribute('data-state', 'local')

    expect(fake.mirrorRequests.length).toBeGreaterThanOrEqual(2) // 至少一次搜索、一次下载
    const origin = new URL(baseURL!).origin
    for (const r of fake.mirrorRequests) {
      const custom = r.headerNames.filter((h) => !BROWSER_DEFAULT_HEADERS.has(h))
      expect(custom, `${r.url} 带了自定义头`).toEqual([])
      expect(r.method).toBe('GET')
      // 镜像站（Mino 的下载）靠 Referer 认出站点；`strict-origin-when-cross-origin` 跨源时只发源。
      expect(r.referer, `${r.url} 没有 Referer`).toBe(`${origin}/`)
    }
    expect(await page.locator('meta[name="referrer" i]').count()).toBe(0)
  })

  /**
   * 记下页面里所有被 play() 过的 audio 元素，直接读它们的 src 与 paused；并每 5 ms 采样一次「试听与点唱机同时在响」，次数记进 `__overlap`
   * （单次读数抓不到 `resume()` 经 `audioManager.resume().then(play)` 才真的出声的那一段，所以要在整个操作过程里持续采样）。
   * 试听的元素认地址（官方预览地址 `b.ppy.sh`），其余被播过的都是点唱机的。
   */
  async function installAudioProbe(page: Page): Promise<{ audios: () => Promise<{ src: string; paused: boolean }[]>; previewsPlaying: () => Promise<string[]>; jukeboxPlaying: () => Promise<boolean>; overlaps: () => Promise<number> }> {
    await page.addInitScript(() => {
      const seen = new Set<HTMLMediaElement>()
      const w = window as unknown as { __audios: Set<HTMLMediaElement>; __overlap: number }
      w.__audios = seen
      w.__overlap = 0
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
        seen.add(this)
        return play.call(this)
      }
      setInterval(() => {
        const live = [...seen].filter((a) => !a.paused)
        if (live.some((a) => a.src.startsWith('https://b.ppy.sh/')) && live.some((a) => !a.src.startsWith('https://b.ppy.sh/'))) w.__overlap++
      }, 5)
    })
    const audios = () => page.evaluate(() => [...(window as unknown as { __audios: Set<HTMLMediaElement> }).__audios].map((a) => ({ src: a.src, paused: a.paused })))
    return {
      audios,
      previewsPlaying: async () => (await audios()).filter((x) => x.src.startsWith('https://b.ppy.sh/') && !x.paused).map((x) => x.src),
      jukeboxPlaying: async () => (await audios()).some((x) => !x.src.startsWith('https://b.ppy.sh/') && !x.paused),
      overlaps: () => page.evaluate(() => (window as unknown as { __overlap: number }).__overlap),
    }
  }

  test('从主菜单开着列表下载（不试听 / 先试听再下）：列表不关，后台选中新谱，点唱机当前曲目 = 新谱且在响；列表开着期间选歌页标志为假（不从预览点循环），整首从 0:00 起', async ({ page, baseURL }) => {
    const errors = collectPageErrors(page)
    const { previewsPlaying, jukeboxPlaying } = await installAudioProbe(page)
    type ProbeState = { currentTitle: string | null; playing: boolean; songSelectActive: boolean; startMs: number | null; queueLength: number }
    const state = () => page.evaluate(() => (window as unknown as { __owJukeboxProbe: { state: () => ProbeState } }).__owJukeboxProbe.state())
    const fake = await installFakeMirror(page, DEFAULT_FAKE_SETS, new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await openListing(page)
    await expect(card(page, 900001)).toBeVisible()

    // 不试听直接下：下完在背后切到选歌页，列表仍开着，点唱机换成新谱并在响。
    await card(page, 900001).getByTestId('listing-download').click()
    await expect(card(page, 900001)).toHaveAttribute('data-state', 'local')
    await expect(page.getByTestId('selected-title')).toHaveText('Listing Fixture Alpha')
    await expect(page.getByTestId('beatmap-listing')).toHaveAttribute('data-open', 'true')
    await expect.poll(async () => (await state()).currentTitle, { message: '点唱机的当前曲目是新下的谱面' }).toBe('Listing Fixture Alpha')
    await expect.poll(async () => (await state()).playing, { message: '新谱面在响，不是停在那里' }).toBe(true)
    await expect.poll(jukeboxPlaying).toBe(true)
    let now = await state()
    expect(now.songSelectActive, '谱面列表开着：选歌页的预览循环标志为假').toBe(false)
    expect(now.startMs, '列表开着时整首从 0:00 起，不从预览点').toBe(0)
    expect(now.queueLength).toBe(1)

    // 选歌页上的搜索筛掉新谱（新下的 Bravo 不在筛选结果里）：队列仍是整座库、选中它时即使队列还没轮到它也先入队再起播（旧实现在这里静默丢，点唱机留在 Alpha 上）。
    await page.getByTestId('listing-close').click()
    await expect(page.getByTestId('beatmap-listing')).toHaveCount(0)
    await page.getByTestId('search-input').fill('Alpha')
    await expect(page.getByTestId('search-input')).toHaveValue('Alpha')
    await openListing(page)
    await expect(card(page, 900002)).toBeVisible()
    // 先试听再下：试听占着音频，下完时试听停掉、点唱机放新谱。
    const b = card(page, 900002).getByTestId('listing-preview')
    await b.click()
    await expect(b).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(jukeboxPlaying, { message: '试听占着音频，点唱机让位' }).toBe(false)
    await card(page, 900002).getByTestId('listing-download').click()
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'local')
    await expect(page.getByTestId('beatmap-listing')).toHaveAttribute('data-open', 'true')
    await expect.poll(async () => (await state()).currentTitle).toBe('Listing Fixture Bravo')
    await expect.poll(async () => (await state()).playing, { message: '先试听再下：新谱面在响' }).toBe(true)
    await expect.poll(previewsPlaying, { message: '下完时试听已停' }).toEqual([])
    await expect(page.getByTestId('beatmap-set'), '前提：搜索把新下的 Bravo 筛掉了，列表里只有 Alpha').toHaveCount(1)
    now = await state()
    expect(now.songSelectActive).toBe(false)
    expect(now.startMs).toBe(0)
    expect(now.queueLength, '库里两张，队列是全库（搜索只剩 Alpha 也不裁小）').toBe(2)

    // 关掉列表之后标志转真：选歌页前台，之后的轮播选行才回预览点。
    await page.getByTestId('listing-close').click()
    await expect(page.getByTestId('beatmap-listing')).toHaveCount(0)
    await expect.poll(async () => (await state()).songSelectActive).toBe(true)
    expect(errors).toEqual([])
    expect(fake.strayRequests).toEqual([])
  })

  test('试听：点一下播放（点唱机让位），再点停止；同一时刻只响一个；停止与关掉浮层之后点唱机接着播', async ({ page, baseURL }) => {
    const { previewsPlaying, jukeboxPlaying, overlaps } = await installAudioProbe(page)
    const fake = await setup(page, baseURL)
    // 先让点唱机响起来：下载一个谱面入库，选歌页会放它的预览。
    await openListing(page)
    await expect(card(page, 900001)).toBeVisible()
    await card(page, 900001).getByTestId('listing-download').click()
    await reopenListing(page)
    await expect(card(page, 900001)).toHaveAttribute('data-state', 'local')
    await expect.poll(jukeboxPlaying, { message: '点唱机在放选中谱面的预览' }).toBe(true)

    const a = card(page, 900001).getByTestId('listing-preview')
    const b = card(page, 900002).getByTestId('listing-preview')
    await a.click()
    await expect(a).toHaveAttribute('aria-pressed', 'true')
    // 点唱机已让位，试听的地址是官方的预览地址。
    expect(await jukeboxPlaying()).toBe(false)
    expect(await previewsPlaying()).toEqual(['https://b.ppy.sh/preview/900001.mp3'])
    // 名称固定，播放状态只由 aria-pressed 表达。
    await expect(a).toHaveAttribute('aria-label', '试听')

    await b.click()
    await expect(b).toHaveAttribute('aria-pressed', 'true')
    await expect(a).toHaveAttribute('aria-pressed', 'false')
    expect(await previewsPlaying()).toEqual(['https://b.ppy.sh/preview/900002.mp3'])
    expect(await jukeboxPlaying(), '换卡片时点唱机仍让着').toBe(false)
    await b.click()
    await expect(b).toHaveAttribute('aria-pressed', 'false')
    expect(await previewsPlaying()).toEqual([])
    // 试听停下之后点唱机按先前状态（在播）接着播。
    await expect.poll(jukeboxPlaying, { message: '停止试听之后点唱机接着播' }).toBe(true)

    // 再播一个，然后关掉浮层：试听停止，点唱机接着播。
    await b.click()
    await expect(b).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(jukeboxPlaying).toBe(false)
    await page.getByTestId('listing-close').click()
    await expect(page.getByTestId('beatmap-listing')).toHaveCount(0)
    expect(await previewsPlaying()).toEqual([])
    await expect.poll(jukeboxPlaying, { message: '关掉浮层之后点唱机接着播' }).toBe(true)
    expect(await overlaps(), '整个过程里试听与点唱机从未同时在响').toBe(0)
    expect(fake.ppyRequests).toContain('https://b.ppy.sh/preview/900002.mp3')
  })

  test('试听：换到主菜单时试听停止、点唱机接着播；主菜单上试听期间点击（自动开播重试）叫不起点唱机', async ({ page, baseURL }) => {
    const { previewsPlaying, jukeboxPlaying, overlaps } = await installAudioProbe(page)
    await setup(page, baseURL)
    await openListing(page)
    await card(page, 900001).getByTestId('listing-download').click()
    await reopenListing(page)
    await expect(card(page, 900001)).toHaveAttribute('data-state', 'local')
    await expect.poll(jukeboxPlaying, { message: '点唱机在放选中谱面的预览' }).toBe(true)
    const a = card(page, 900001).getByTestId('listing-preview')
    const b = card(page, 900002).getByTestId('listing-preview')

    // 在选歌页上试听时点「首页」：换到主菜单，试听整条停掉，点唱机接着响。
    await a.click()
    await expect(a).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(jukeboxPlaying).toBe(false)
    await page.getByTestId('toolbar-home').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await expect.poll(previewsPlaying, { message: '换屏之后试听停止' }).toEqual([])
    await expect.poll(jukeboxPlaying, { message: '换屏之后点唱机接着播' }).toBe(true)

    // 主菜单上：试听期间每一次点击都会触发主菜单的自动开播重试，点唱机不能被它叫起来。浮层换屏时不收起（官方浮层在屏幕栈之外），仍开着。
    await expect(page.getByTestId('beatmap-listing')).toHaveAttribute('data-open', 'true')
    await b.click()
    await expect(b).toHaveAttribute('aria-pressed', 'true')
    await a.click()
    await b.click()
    await expect(b).toHaveAttribute('aria-pressed', 'true')
    await page.waitForTimeout(1200) // 让 `resume()` 的异步段（`audioManager.resume().then(play)`）有时间走完
    expect(await jukeboxPlaying(), '试听期间点唱机保持让位').toBe(false)
    expect(await previewsPlaying()).toEqual(['https://b.ppy.sh/preview/900002.mp3'])
    await b.click()
    await expect.poll(jukeboxPlaying, { message: '试听结束，点唱机接着播' }).toBe(true)
    expect(await overlaps(), '整个过程里试听与点唱机从未同时在响').toBe(0)
  })

  const PREVIEW_SET: TestSet = { setId: 730001, title: '73 甲', audioSeconds: 60, lastObjectMs: 30_000 }

  /** 起点：选歌页导入一份谱面并选中，点唱机在响；再打开谱面列表、开始第一张卡片的试听（点唱机让位）。 */
  async function previewOverMusic(page: Page, baseURL: string | undefined, probe: Awaited<ReturnType<typeof installAudioProbe>>) {
    await setup(page, baseURL)
    const rows = await importSets(page, [PREVIEW_SET])
    await rowOf(rows, PREVIEW_SET).click()
    await expect.poll(probe.jukeboxPlaying, { message: '前置：点唱机在响' }).toBe(true)
    await openListing(page)
    const a = card(page, 900001).getByTestId('listing-preview')
    await a.click()
    await expect(a).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(probe.jukeboxPlaying, { message: '试听开始，点唱机让位' }).toBe(false)
    expect(await probe.previewsPlaying()).toEqual(['https://b.ppy.sh/preview/900001.mp3'])
    return { rows, a }
  }

  test('试听期间打开偏移向导：试听先停，音乐让位给向导（不会被试听结束时的放回叫起来），关向导后接着播', async ({ page, baseURL }) => {
    const probe = await installAudioProbe(page)
    const { a } = await previewOverMusic(page, baseURL, probe)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    // 谱面列表盖在设置抽屉之上，真实指针点不到向导按钮（只剩键盘 / 辅助技术能到）：直接派发点击，走的仍是产品里的 `onOpenOffsetWizard`。
    await page.getByTestId('settings-audio-offset-wizard').dispatchEvent('click')
    await expect(page.getByTestId('offset-wizard')).toBeVisible()
    await expect(a).toHaveAttribute('aria-pressed', 'false')
    expect(await probe.previewsPlaying(), '向导开着：试听已停').toEqual([])
    await page.waitForTimeout(1200) // 放回的异步段走完之后点唱机也必须仍是静音
    expect(await probe.jukeboxPlaying(), '向导开着：点唱机让位给节拍器').toBe(false)
    await page.getByTestId('offset-wizard-cancel').dispatchEvent('click')
    await expect(page.getByTestId('offset-wizard')).toBeHidden()
    await expect.poll(probe.jukeboxPlaying, { message: '关向导之后点唱机接着播' }).toBe(true)
    expect(await probe.overlaps(), '整个过程里试听与点唱机从未同时在响').toBe(0)
  })

  test('试听期间进入游玩：试听停止（过渡屏期间点唱机照常响，游玩开始时让位）', async ({ page, baseURL }) => {
    const probe = await installAudioProbe(page)
    const { rows, a } = await previewOverMusic(page, baseURL, probe)
    // 谱面列表是模态的，真实点击到不了「开始」；直接派发点击，走的仍是产品里「开始」的处理函数（`handleStart` → `enterPlayLease`）。
    await page.getByTestId('beatmap-row').getByTestId('start-difficulty').dispatchEvent('click')
    await expect(page.getByTestId('gameplay')).toBeAttached({ timeout: 15_000 })
    await expect.poll(probe.previewsPlaying, { message: '进入游玩：试听停止' }).toEqual([])
    await expect(a).toHaveAttribute('aria-pressed', 'false')
    expect(await probe.overlaps(), '整个过程里试听与点唱机从未同时在响').toBe(0)
    void rows
  })

  test('Esc 与关闭按钮收起浮层，焦点回到工具栏按钮', async ({ page, baseURL }) => {
    await setup(page, baseURL)
    await openListing(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('beatmap-listing')).toHaveCount(0)
    await expect(page.getByTestId('toolbar-listing-toggle')).toBeFocused()
  })
  test('关掉「无视频」之后，有视频的集合下载的是带视频的完整版', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    await openListing(page)
    await expect(card(page, 900002)).toBeVisible()
    const noVideo = page.getByTestId('listing-no-video')
    await expect(noVideo).toBeChecked()
    await noVideo.uncheck()
    await expect(noVideo).not.toBeChecked()
    await card(page, 900002).getByTestId('listing-download').click()
    await reopenListing(page)
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'local')
    const downloads = fake.mirrorRequests.filter((r) => /\/(d\/|api\/d\/)/.test(r.url))
    expect(downloads).toHaveLength(1)
    // 随机落在 Mino 或 osu.direct，但都是完整包：Mino 的地址没有末尾的 n。
    expect(['https://catboy.best/d/900002', 'https://osu.direct/api/d/900002']).toContain(downloads[0]!.url)
  })

  test('输入之后 500 ms 内关掉浮层，排着的搜索被撤掉，不会在浮层关着时发请求', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    await openListing(page)
    await expect(card(page, 900001)).toBeVisible()
    const before = fake.hostsOf('search').length
    await page.getByTestId('listing-search').fill('bravo')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('beatmap-listing')).toHaveCount(0)
    await page.waitForTimeout(1200) // 超过 500 ms 防抖
    expect(fake.hostsOf('search').length).toBe(before)
    expect(fake.mirrorRequests.filter((r) => isSearch(r.url) && r.url.includes('bravo'))).toEqual([])
    // 再打开：按输入框里保留的词重新搜。
    await openListing(page)
    await expect(page.getByTestId('listing-card')).toHaveCount(1)
    await expect(card(page, 900002)).toBeVisible()
  })

  test('防抖还在等的时候滚到底不翻页：新查询不会接在旧列表后面', async ({ page, baseURL }) => {
    const many: FakeSet[] = Array.from({ length: 45 }, (_, i) => ({
      id: 910000 + i,
      title: `Page Fixture ${String(i).padStart(2, '0')}`,
      artist: 'Page Artist',
      creator: 'pager',
      ranked: 1,
      video: false,
      difficulties: [{ version: 'Hard', mode: 0, stars: 3 }],
    }))
    const fake = await installFakeMirror(page, many, new URL(baseURL!).origin)
    await gotoSongSelect(page)
    await openListing(page)
    await expect(page.getByTestId('listing-card')).toHaveCount(30)
    await page.waitForTimeout(700) // 离上次显示结果超过 500 ms，翻页才不被时间间隔挡住

    // 输入后（防抖计时器在等）立刻滚到底。
    await page.getByTestId('listing-search').fill('page')
    await page.getByTestId('listing-scroll').evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await page.waitForTimeout(250)
    expect(fake.mirrorRequests.filter((r) => isSearch(r.url) && offsetOf(r.url) > 0)).toEqual([])

    // 计时器到点：新查询从头搜（偏移 0），不是接在旧列表后面。
    await expect.poll(() => fake.mirrorRequests.filter((r) => isSearch(r.url) && /[?&](q|query)=page/.test(r.url)).length).toBeGreaterThan(0)
    expect(fake.mirrorRequests.filter((r) => isSearch(r.url) && /[?&](q|query)=page/.test(r.url)).every((r) => offsetOf(r.url) === 0)).toBe(true)
    await expect(page.getByTestId('listing-card')).toHaveCount(30)

    // 稳定之后照常翻页，翻的是新查询的下一页（不必等冷却过去：落在冷却里的滚动由到期重判补上）。
    await page.getByTestId('listing-scroll').evaluate((el) => {
      el.scrollTop = 0 // 先离开底部：已经在底部时再写 scrollTop 不会触发滚动事件
    })
    await page.waitForTimeout(100)
    await page.getByTestId('listing-scroll').evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await expect(page.getByTestId('listing-card')).toHaveCount(45)
    expect(fake.mirrorRequests.some((r) => isSearch(r.url) && offsetOf(r.url) === 30 && /[?&](q|query)=page/.test(r.url))).toBe(true)
  })

  test('卡片照官方难度谱（#73c）：按星级上色的点、悬停展开难度列表带星级；下完的卡片明说「已入库」', async ({ page, baseURL }) => {
    const errors = collectPageErrors(page)
    const fake = await setup(page, baseURL)
    await openListing(page)
    const alpha = card(page, 900001)
    await expect(alpha).toBeVisible()

    // 官方 `DifficultySpectrumDisplay`：每个难度一个点，颜色是 `ForStarDifficulty(星级)`；1.6 星与 4.1 星的点颜色不同。
    const dots = alpha.getByTestId('listing-spectrum').locator('[data-stars]')
    await expect(dots).toHaveCount(3)
    const colours = await dots.evaluateAll((els) => els.map((el) => ({ stars: el.getAttribute('data-stars'), colour: getComputedStyle(el).backgroundColor })))
    expect(new Set(colours.map((c) => c.colour)).size).toBe(3)
    expect(colours.every((c) => c.colour !== 'rgba(0, 0, 0, 0)')).toBe(true)

    // 官方 `BeatmapCardExtraInfoRow.OnHover → ExpandAfterDelay`：悬停在底行上，延迟后展开难度列表（`BeatmapCardDifficultyList`）：一个游玩模式一组、组内星级升序，带星级胶囊。
    await expect(alpha.getByTestId('listing-difficulty-list')).toBeHidden()
    // 延迟 100 ms（`BeatmapCardContent.cs:119`）：悬停后 50 ms 还没展开，之后展开。用页面内的合成 pointerenter 计时，不受 Playwright 动作耗时影响。
    const timing = await alpha.locator('.meta-row').evaluate(async (row) => {
      const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
      const open = () => row.closest('li')!.querySelector('[data-testid="listing-difficulty-list"]') !== null
      row.dispatchEvent(new PointerEvent('pointerenter'))
      await wait(50)
      const at50 = open()
      await wait(200)
      return { at50, at250: open() }
    })
    expect(timing).toEqual({ at50: false, at250: true })
    alpha.locator('.card-content').dispatchEvent('pointerleave')
    await expect(alpha.getByTestId('listing-difficulty-list')).toBeHidden()

    // 键盘：焦点落在难度谱按钮上立刻展开（aria-controls 此时才设）；Tab 到卡片里的下载钮仍展开，再 Tab 出卡片就收起。
    const spectrum = alpha.getByTestId('listing-spectrum')
    await expect(spectrum).not.toHaveAttribute('aria-controls')
    await spectrum.focus()
    await expect(alpha.getByTestId('listing-difficulty-list')).toBeVisible()
    await expect(spectrum).toHaveAttribute('aria-expanded', 'true')
    await expect(spectrum).toHaveAttribute('aria-controls', /listing-diffs-900001/)
    await page.keyboard.press('Tab')
    await expect(alpha.getByTestId('listing-download')).toBeFocused()
    await expect(alpha.getByTestId('listing-difficulty-list')).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(alpha.getByTestId('listing-difficulty-list')).toBeHidden()

    await spectrum.hover()
    const list = alpha.getByTestId('listing-difficulty-list')
    await expect(list).toBeVisible()
    await expect(list.getByTestId('listing-difficulty-row')).toHaveText([/Easy/, /Hard/, /4K/])
    await expect(list.getByTestId('listing-difficulty-stars')).toHaveText(['1.60', '4.09', '3.30']) // 官方 `FormatStarRating` 向下取整到两位：4.1 在双精度里是 4.0999…，显示 4.09（`songSelectStarRating.ts` 同）
    await page.getByTestId('listing-search').hover()
    await expect(list).toBeHidden()

    // 下载完成之后：卡片明说「已入库」，并有去谱面的按钮。
    await alpha.getByTestId('listing-download').click()
    await reopenListing(page)
    await expect(alpha).toHaveAttribute('data-state', 'local')
    await expect(alpha.getByTestId('listing-in-library-label')).toBeVisible()
    await expect(alpha.getByTestId('listing-in-library')).toBeVisible()
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test('列表往下滚时，头部与关闭钮仍在浮层顶上（#73c）', async ({ page, baseURL }) => {
    const many: FakeSet[] = Array.from({ length: 45 }, (_, i) => ({
      id: 910000 + i,
      title: `Page Fixture ${String(i).padStart(2, '0')}`,
      artist: 'Page Artist',
      creator: 'pager',
      ranked: 1,
      video: false,
      difficulties: [{ version: 'Hard', mode: 0, stars: 3 }],
    }))
    await installFakeMirror(page, many, new URL(baseURL!).origin)
    await gotoSongSelect(page)
    await openListing(page)
    await expect(page.getByTestId('listing-card')).toHaveCount(30)
    const scroll = page.getByTestId('listing-scroll')
    await scroll.evaluate((el) => {
      el.scrollTop = 400
    })
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(300)
    // 两个矩形在同一次读取里取（浮层滑入动画可能还在走，分两次读会差一截）。
    const { box, close } = await page.evaluate(() => {
      const r = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect()
      const a = r('listing-scroll')
      const b = r('listing-close')
      return { box: { y: a.y }, close: { y: b.y, height: b.height } }
    })
    expect(close.y).toBeGreaterThanOrEqual(box.y - 1)
    expect(close.y + close.height).toBeLessThanOrEqual(box.y + 120)
    // 点得到：关闭钮上方没有别的东西压着。
    await page.getByTestId('listing-close').click()
    await expect(page.getByTestId('beatmap-listing')).toHaveCount(0)
  })

  test('没有 Content-Length 时进度条是不定进度，不停在 0%', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    await openListing(page)
    await expect(card(page, 900001)).toBeVisible()
    fake.withoutContentLength(true)
    const hold = fake.holdDownloads()
    await card(page, 900001).getByTestId('listing-download').click()
    const bar = card(page, 900001).getByTestId('listing-progress')
    await expect(bar).toHaveAttribute('data-indeterminate', 'true')
    expect(await bar.getAttribute('aria-valuenow')).toBeNull()
    expect(await bar.locator('.progress-fill').evaluate((el) => (el as HTMLElement).style.width)).toBe('')
    hold.release()
    await reopenListing(page)
    await expect(card(page, 900001)).toHaveAttribute('data-state', 'local')
  })

  /**
   * #153：漫游台左下常驻的上游引用（LICENSE 第 2 节）：可见文字含地址原文与「(MIT)」，链接 href 与可见文字逐字相同；不透明、有下划线、
   * 整行在视口里，不与「保存到曲库」、开始 / 换一首、返回钮、页脚按钮、打开着的抽屉相交。地址字面量写在这里，不 import 产品常量。
   */
  async function expectRoamUpstreamCredit(page: Page, where: string): Promise<void> {
    const url = 'https://github.com/lEttEr93/OsuRoam'
    const credit = page.getByTestId('roam-upstream-credit')
    await expect(credit, `${where}：上游引用可见`).toBeVisible()
    await expect(credit).toContainText(url)
    await expect(credit).toContainText('(MIT)')
    const link = page.getByTestId('roam-upstream-link')
    await expect(link).toHaveAttribute('href', url)
    await expect(link).toHaveText(url)
    // 等抽屉的滑入走完再量（引用与抽屉的矩形连续两次相同）。
    let prev = ''
    await expect
      .poll(async () => {
        const key = JSON.stringify(await page.evaluate(() => ['[data-testid="roam-upstream-credit"]', '.rs-drawer'].map((sel) => document.querySelector(sel)?.getBoundingClientRect().toJSON() ?? null)))
        const same = key === prev
        prev = key
        return same
      }, { message: `${where}：抽屉滑入走完`, timeout: 10_000, intervals: [250] })
      .toBe(true)
    const r = await page.evaluate(() => {
      const box = (el: Element | null): { x: number; y: number; r: number; b: number } | null => {
        if (!el) return null
        const b = el.getBoundingClientRect()
        return b.width > 0 && b.height > 0 ? { x: b.x, y: b.y, r: b.right, b: b.bottom } : null
      }
      const a = document.querySelector('[data-testid="roam-upstream-link"]')!
      let opacity = 1
      for (let e: Element | null = a; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity)
      return {
        credit: box(document.querySelector('[data-testid="roam-upstream-credit"]')),
        opacity,
        underline: getComputedStyle(a).textDecorationLine,
        viewport: { w: innerWidth, h: innerHeight },
        others: {
          save: box(document.querySelector('[data-testid="roam-save-row"]')),
          start: box(document.querySelector('[data-testid="roam-start"]')),
          another: box(document.querySelector('[data-testid="roam-another"]')),
          back: box(document.querySelector('[data-testid="roam-back"]')),
          mods: box(document.querySelector('[data-testid="roam-footer-mods"]')),
          tuning: box(document.querySelector('[data-testid="roam-footer-tuning"]')),
          history: box(document.querySelector('[data-testid="roam-footer-history"]')),
          drawer: box(document.querySelector('.rs-drawer')),
        },
      }
    })
    const c = r.credit!
    expect(r.opacity, `${where}：引用不透明`).toBe(1)
    expect(r.underline).toContain('underline')
    expect(c.x >= 0 && c.y >= 0 && c.r <= r.viewport.w && c.b <= r.viewport.h, `${where}：引用整行在视口里 ${JSON.stringify(c)}`).toBe(true)
    for (const [name, o] of Object.entries(r.others)) {
      if (o) expect(c.x < o.r && o.x < c.r && c.y < o.b && o.y < c.b, `${where}：引用 ${JSON.stringify(c)} 与 ${name} ${JSON.stringify(o)} 相交`).toBe(false)
    }
  }

  // #170 漫游台全屏封面：`fullsize.jpg` → `cover@2x.jpg` → 回退地址（osu.direct 集合背景图），每个地址每个集合最多请求一次（`roamStageModel.ts` 的 `stageCoverCandidates`）。
  test('#170 漫游台封面：先要 fullsize，失败换 cover@2x；官方都失败落到回退地址；每个地址只请求一次', async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
    fake.failOfficialCovers(/\/covers\/fullsize\.jpg$/)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const first = Number(await current.getAttribute('data-set-id'))
    const cover = page.getByTestId('roam-cover')
    const stageRequests = (id: number) => fake.ppyRequests.filter((u) => u.includes(`/beatmaps/${id}/covers/`) && !/\/covers\/card(@2x)?\.jpg/.test(u)).map((u) => new URL(u).pathname)
    await expect(cover).toHaveAttribute('src', new RegExp(`/beatmaps/${first}/covers/cover@2x\\.jpg`), { timeout: 10_000 })
    await expect.poll(() => cover.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
    expect(stageRequests(first)).toEqual([`/beatmaps/${first}/covers/fullsize.jpg`, `/beatmaps/${first}/covers/cover@2x.jpg`])

    // 官方两张都失败：换一首，落到回退地址。
    fake.failOfficialCovers(true)
    await page.getByTestId('roam-next').click()
    await expect.poll(async () => Number(await current.getAttribute('data-set-id')), { timeout: 20_000 }).not.toBe(first)
    const second = Number(await current.getAttribute('data-set-id'))
    await expect(cover).toHaveAttribute('src', `https://osu.direct/api/media/background/set/${second}`, { timeout: 10_000 })
    await page.waitForTimeout(1000) // 不定时重试：等一会儿再数
    expect(stageRequests(second)).toEqual([`/beatmaps/${second}/covers/fullsize.jpg`, `/beatmaps/${second}/covers/cover@2x.jpg`])
    expect(fake.fallbackCoverRequests.filter((u) => u.endsWith(`/${second}`))).toHaveLength(1)
    expect(stageRequests(first), '第一张没有被重试').toHaveLength(2)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
    // 拔线：`stageCoverCandidates` 回到只给 `cover@2x` ⇒ 第一条 src 断言仍绿但请求列表少了 fullsize，红；`onerror` 不记失败 ⇒ 停在 fullsize，src 断言红。
  })

  // #87 PR-C 漫游台的主路径（同一个假镜像，另一组合成候选 `ROAM_FAKE_SETS`）：主菜单 Play → Roam 进漫游台（选歌页的同级屏）→ 换一首 → 开始游玩：
  // 下载进库后直接进过渡屏（**不经选歌页**）→ 一个圆没打、局终进结算页 → 开局时预下载的下一张已进库，结算页 Next 直接开它 → 结算页返回回到漫游台。
  // 守着：跳过的那张不下载、漫游下载不触发谱面列表的「下完自动跳转」、Next 不再多下载、没有真实网络。
  // #87 流游标与漫游缓存：结算页 Next 按三次（一共四局），每次开的都是上一局开局时预下载的那张、不回头（旧实现第三局回到第一张）；
  // 跳过加四局结算一共推进五次，回到漫游台时在播的是第四局开局时预下载的那张、条上写「第 6 首」。五次下载超过缓存上限 3，在播的那张不被淘汰。
  // 漫游下载的谱面不进曲库（选歌页上没有），在台上点「保存到曲库」才进，按钮随即变「已在曲库」。
  test('#87 漫游台主路径：Play → Roam → 换一首 → 开始游玩（不经选歌页）→ 结算 → Next → 返回回到漫游台', async ({ page, baseURL }) => {
    test.setTimeout(240_000) // 四局（各自下载、导入、过渡屏、一个圆的局）加结算页，再加保存与选歌页
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    expect(fake.mirrorRequests).toEqual([])
    // 整局里选歌页一次都没出现过（开局不经选歌页）：DOM 里一出现就记下。
    await page.evaluate(() => {
      const w = window as unknown as { __sawSongSelect?: boolean }
      w.__sawSongSelect = false
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="song-select"]')) w.__sawSongSelect = true
      }).observe(document.body, { childList: true, subtree: true })
    })

    const menu = page.getByTestId('main-menu')
    // 同 `enterSoloFromMainMenu`：等到 TopLevel 再点 Play（展开途中点，按钮一直在动，点不上，闲置 6 秒后菜单收回 Initial）。
    await page.getByTestId('menu-logo').click()
    await expect(menu).toHaveAttribute('data-stage', 'topLevel')
    await page.getByTestId('menu-button-play').click()
    await expect(menu).toHaveAttribute('data-stage', 'play')
    await page.getByTestId('menu-button-roam').click()
    const stage = page.getByTestId('roam-stage')
    await expect(stage).toBeVisible()
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('roam-next')).toBeVisible()
    const skippedSet = Number(await current.getAttribute('data-set-id'))
    expect(ROAM_FAKE_SETS.map((r) => r.id)).toContain(skippedSet)
    await expectRoamUpstreamCredit(page, '漫游台主视图')
    // 抽屉开着时引用仍在左下、不被抽屉盖住（抽屉在右侧）。
    await page.getByTestId('roam-footer-tuning').click()
    await expect(stage).toHaveAttribute('data-drawer', 'tuning')
    await expectRoamUpstreamCredit(page, '调谐抽屉开着')
    await page.getByTestId('roam-footer-tuning').click()
    await expect(stage).toHaveAttribute('data-drawer', 'none')
    // #87 预下载窗口（Q2）：上台就下在播的那张。
    await expect.poll(() => downloadedSets(fake), { timeout: 10_000 }).toContain(skippedSet)
    /** 每个集合最多下一次（预下载过的，开始游玩与 Next 都不另下）。 */
    const expectNoDuplicateDownloads = (): void => {
      const d = downloadedSets(fake)
      expect(new Set(d).size, `每个集合只下一次：${d.join(', ')}`).toBe(d.length)
    }

    // 换一首：当前卡换成下一张。
    await page.getByTestId('roam-another').click()
    await expect(current).not.toHaveAttribute('data-set-id', String(skippedSet))
    const firstSet = Number(await current.getAttribute('data-set-id'))
    expect(ROAM_FAKE_SETS.map((r) => r.id)).toContain(firstSet)

    // 开始游玩：下载（或接上已经在下的那次）、导入，直接进过渡屏开局（当前没有 mods）。
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    await expect(stage).toHaveCount(0)
    // #87 D5：漫游的一局开局时不写「最近游玩」（结算时只给真人打完的一局写）。
    expect(await lastPlayedKeys(page), '开局时不写最近游玩').toEqual([])
    const title = (id: number): string => ROAM_FAKE_SETS.find((r) => r.id === id)!.title
    /** 结算页上是哪一集（按标题认）。 */
    const resultsSet = async (): Promise<number> => {
      const text = (await page.getByTestId('results').textContent()) ?? ''
      const hit = ROAM_FAKE_SETS.filter((r) => text.includes(r.title))
      expect(hit, `结算页上恰好一个漫游集合的标题：${text.slice(0, 200)}`).toHaveLength(1)
      return hit[0]!.id
    }

    // 一个圆没打，局终进结算页；开局时窗口扩到 3 张，下一张已经在下（漫游会话存活），导入等到结算页。
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results')).toContainText(title(firstSet))
    // #87 D5：真人打完的漫游一局，结算时写「最近游玩」。
    await expect.poll(() => lastPlayedKeys(page), { timeout: 5_000 }).toHaveLength(1)
    // #87 对照（电台自动的用例断言「不进成绩库」）：真人的漫游一局照常进成绩库。
    await expect.poll(() => storedScoreTitles(page), { timeout: 10_000 }).toContain(title(firstSet))
    const next = page.getByTestId('results-next-roam')
    await expect(next).toHaveAttribute('data-phase', 'ready', { timeout: 20_000 })
    await expect(page.getByTestId('results-next-roam-mods')).toHaveCount(0)
    // 预下载进库不跳到它：结算页还在，谱面列表的自动跳转没有发生。
    await expect(page.getByTestId('results')).toBeVisible()
    expect(downloadedSets(fake)).toContain(firstSet)
    expectNoDuplicateDownloads()

    // #87：按三次 Next。每次开的都是 Next 之前已经下好的那张（不另下、不回到玩过的、不回到跳过的）。
    const played = [firstSet]
    for (let round = 0; round < 3; round++) {
      await expect(next).toHaveAttribute('data-phase', 'ready', { timeout: 20_000 })
      const before = downloadedSets(fake)
      await next.click()
      await parkPointerOffLoaderColumn(page)
      await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
      await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
      const nextSet = await resultsSet()
      expect([skippedSet, ...played]).not.toContain(nextSet)
      expect(before, 'Next 开的那张在点 Next 之前就下过了').toContain(nextSet)
      played.push(nextSet)
      expectNoDuplicateDownloads()
    }

    // 结算页返回：回到漫游台（不是选歌页），本趟记了四首。
    await page.getByTestId('results-back').click()
    await expect(stage).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('roam-trip')).toContainText('4')
    expect(await page.evaluate(() => (window as unknown as { __sawSongSelect?: boolean }).__sawSongSelect)).toBe(false)
    await expect(page.getByTestId('song-select')).toHaveCount(0)

    // #87 流游标：推进了五次（跳过、四局结算），在播的不是玩过的、也不是跳过的；它在第四局时已经预下载过。
    const onAir = Number(await current.getAttribute('data-set-id'))
    expect([skippedSet, ...played]).not.toContain(onAir)
    expect(downloadedSets(fake)).toContain(onAir)
    await expect(page.getByTestId('roam-position')).toHaveAttribute('data-position', '6')
    await expect(page.getByTestId('roam-position')).toContainText('6')

    // #87 漫游缓存：下载的都不在曲库里；在播的那张在缓存里（超过上限 3 也没被淘汰），可以保存。
    expect(await readLibrary(page)).toEqual([])
    const save = page.getByTestId('roam-save')
    await expect(save).toHaveAttribute('data-state', 'save')
    await save.click()
    // 保存不重新下载：直接把缓存里的字节导入曲库。
    await expect.poll(async () => (await readLibrary(page)).map((e) => e.filename)).toEqual([expect.stringContaining(String(onAir))])
    await expect(save).toHaveAttribute('data-state', 'already')
    expectNoDuplicateDownloads()

    // 选歌页：只有保存过的那张，玩过的四张（最近的还在缓存里）都不在。
    await page.getByTestId('roam-back').click()
    await enterSoloFromMainMenu(page)
    const select = page.getByTestId('song-select')
    await expect(select).toBeVisible()
    await expect(select).toContainText(title(onAir))
    for (const id of played) await expect(select).not.toContainText(title(id))
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })
  type RadioProbe = { queueLength: number; currentId: string | null; currentTitle: string | null; playing: boolean; timeMs: number; lengthMs: number }
  const radioProbe = (page: Page): Promise<RadioProbe> =>
    page.evaluate(() => (window as unknown as { __owJukeboxProbe: { state: () => RadioProbe } }).__owJukeboxProbe.state())
  const seekProbeNearEnd = (page: Page): Promise<void> =>
    page.evaluate(() => {
      const probe = (window as unknown as { __owJukeboxProbe: { state: () => { lengthMs: number }; seekToMs: (ms: number) => void } }).__owJukeboxProbe
      probe.seekToMs(probe.state().lengthMs - 400)
    })

  test('#87 漫游电台：缓冲中试听顶着（缓冲中 x%）；下好后点唱机放整首（漫游标题、完整长度），暂停两边同步；放完台上换下一张；离开回主菜单那首放完接库里的；之后非漫游的游玩零镜像请求', async ({ page, baseURL }) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
    await gotoSongSelect(page)
    const LIB: TestSet[] = [
      { setId: 930001, title: 'Library Radio Alpha', audioSeconds: 20, lastObjectMs: 1500 },
      { setId: 930002, title: 'Library Radio Bravo', audioSeconds: 21, lastObjectMs: 1500 },
    ]
    const rows = await importSets(page, LIB)
    await expect.poll(async () => (await radioProbe(page)).queueLength).toBe(2)
    await goToMenu(page)
    // #199：主菜单上库里那首在响时进漫游，缓冲中不用试听顶（它接着响，见下一条用例）。这一条测试听顶着的那条路：进漫游前先把点唱机暂停。
    await expect.poll(async () => (await radioProbe(page)).playing).toBe(true)
    await (await openJukeboxPopover(page)).getByTestId('jukebox-play-pause').click()
    await expect.poll(async () => (await radioProbe(page)).playing).toBe(false)
    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)

    // 在播的那张的下载先压着：漫游台显示缓冲进度，试听顶着；点唱机浮层同样标缓冲。
    const held = fake.holdDownloads()
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const onAir = Number(await current.getAttribute('data-set-id'))
    const roamTitle = (id: number): string => ROAM_FAKE_SETS.find((r) => r.id === id)!.title
    const air = page.getByTestId('roam-air')
    await expect(air).toHaveAttribute('data-kind', 'buffering', { timeout: 10_000 })
    await expect(air).toContainText('缓冲中')
    await expect.poll(() => fake.ppyRequests.some((u) => u.includes(`/preview/${onAir}`)), { message: '试听顶着' }).toBe(true)
    const popover = await openJukeboxPopover(page)
    await expect(popover.getByTestId('jukebox-radio')).toContainText('缓冲中')
    await expect(popover.getByTestId('jukebox-current-title')).toHaveText(roamTitle(onAir))
    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(popover).toHaveCount(0)

    // 下好：点唱机放整首（漫游标题、长度是整首 90 s，不是 30 s 的试听）。
    held.release()
    await expect(air).toHaveAttribute('data-kind', 'playing', { timeout: 20_000 })
    await expect.poll(async () => (await radioProbe(page)).currentId).toBe(`roam:${onAir}`)
    await expect.poll(async () => (await radioProbe(page)).lengthMs, { message: '长度是整首（元数据到了之后读元素）' }).toBeGreaterThan(80_000)
    const playing = await radioProbe(page)
    expect(playing.currentTitle).toBe(roamTitle(onAir))
    expect(playing.playing).toBe(true)
    await expect(air).toContainText('1:30')
    await openJukeboxPopover(page)
    await expect(popover.getByTestId('jukebox-radio')).toHaveText('漫游电台')
    await expect(popover.getByTestId('jukebox-current-title')).toHaveText(roamTitle(onAir))
    await expect(popover.getByTestId('jukebox-shuffle')).toHaveCount(0)
    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(popover).toHaveCount(0) // 收起动画走完，下面再开时不会拿到正在收起的那个

    // 暂停：台上的暂停钮与点唱机是同一个。
    await page.getByTestId('roam-air-toggle').click()
    await expect.poll(async () => (await radioProbe(page)).playing).toBe(false)
    await expect(air).toHaveAttribute('data-kind', 'paused')
    await page.getByTestId('roam-air-toggle').click()
    await expect.poll(async () => (await radioProbe(page)).playing).toBe(true)

    // 点唱机浮层的「下一首」= 跳过在播的卡：台上跟着换。
    await openJukeboxPopover(page)
    await expect(popover).toHaveAttribute('data-open', 'true')
    await popover.getByTestId('jukebox-next').click()
    await expect(current).not.toHaveAttribute('data-set-id', String(onAir), { timeout: 10_000 })
    const afterNext = Number(await current.getAttribute('data-set-id'))
    await expect(popover.getByTestId('jukebox-current-title')).toHaveText(roamTitle(afterNext))
    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(popover).toHaveCount(0)
    await expect.poll(async () => (await radioProbe(page)).currentId, { timeout: 20_000 }).toBe(`roam:${afterNext}`)
    await expect.poll(async () => (await radioProbe(page)).lengthMs).toBeGreaterThan(80_000)

    // 放完 = 听过：台上换到下一张，流前进一格，电台接着放下一张。
    const position = Number(await page.getByTestId('roam-position').getAttribute('data-position'))
    await seekProbeNearEnd(page)
    await expect(current).not.toHaveAttribute('data-set-id', String(afterNext), { timeout: 10_000 })
    await expect(page.getByTestId('roam-position')).toHaveAttribute('data-position', String(position + 1))
    const second = Number(await current.getAttribute('data-set-id'))
    await expect.poll(async () => (await radioProbe(page)).currentId, { timeout: 20_000 }).toBe(`roam:${second}`)

    // 离开回主菜单（Q6）：在响的那首放完，接库里的下一首；库队列原样（两首），漫游曲目没进去。
    await page.getByTestId('roam-back').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    const requestsAtLeave = fake.mirrorRequests.length
    expect((await radioProbe(page)).currentId).toBe(`roam:${second}`)
    await seekProbeNearEnd(page)
    await expect.poll(async () => (await radioProbe(page)).currentId, { timeout: 10_000 }).toMatch(/^(?!roam:)/)
    await expect.poll(async () => (await radioProbe(page)).queueLength).toBe(2)
    expect(LIB.map((x) => x.title)).toContain((await radioProbe(page)).currentTitle)

    // 离开之后（主菜单上那首放完、换回库、选歌页开一局、结算）：一个镜像请求都没有。
    await enterSoloFromMainMenu(page)
    await expect(page.getByTestId('song-select')).toBeVisible()
    await clickStart(page, rows, LIB[0]!)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 }) // 一个圆没打，局终进结算页：整局加结算
    await expect(page.getByTestId('results-next-roam')).toHaveCount(0)
    expect(fake.mirrorRequests.slice(requestsAtLeave).map((r) => r.url)).toEqual([])
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // ---- #199 跨屏音频连续：读点唱机的音轨本身（`__owJukeboxLanes`：曲目、位置、真实增益），不读界面文案 --------------------------------------------
  type Lane = { role: 'current' | 'retiring'; trackId: string | null; timeMs: number; volume: number; paused: boolean }
  const lanes = (page: Page): Promise<Lane[]> => page.evaluate(() => (window as unknown as { __owJukeboxLanes: () => Lane[] }).__owJukeboxLanes())
  /** 页面里每 20 ms 记一次音轨读数（交叉淡化只有 280 ms，往返 evaluate 赶不上）。 */
  const startLaneSampler = (page: Page): Promise<void> =>
    page.evaluate(() => {
      const w = window as unknown as { __owJukeboxLanes: () => Lane[]; __ow199Samples: { t: number; lanes: Lane[] }[]; __ow199Stop: boolean }
      w.__ow199Samples = []
      w.__ow199Stop = false
      const tick = (): void => {
        w.__ow199Samples.push({ t: performance.now(), lanes: w.__owJukeboxLanes() })
        if (!w.__ow199Stop && w.__ow199Samples.length < 3000) setTimeout(tick, 20)
      }
      tick()
    })
  const stopLaneSampler = (page: Page): Promise<{ t: number; lanes: Lane[] }[]> =>
    page.evaluate(() => {
      const w = window as unknown as { __ow199Samples: { t: number; lanes: Lane[] }[]; __ow199Stop: boolean }
      w.__ow199Stop = true
      return w.__ow199Samples
    })

  test('#199 跨屏连续：主菜单库里那首在响时进漫游，缓冲中它接着响（不起试听）；整曲就绪交叉淡化（两条音轨 1→0 / 0→1）；回主菜单电台那首接着放；再进漫游同一张卡从原进度接续', async ({ page, baseURL }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, ROAM_FAKE_SETS, new URL(baseURL!).origin)
    await gotoSongSelect(page)
    await importSets(page, [
      { setId: 931001, title: 'Library Carry Alpha', audioSeconds: 60, lastObjectMs: 1500 },
      { setId: 931002, title: 'Library Carry Bravo', audioSeconds: 61, lastObjectMs: 1500 },
    ])
    await goToMenu(page)
    await expect.poll(async () => (await lanes(page)).find((l) => l.role === 'current' && !l.paused)?.trackId ?? null, { message: '主菜单上库里那首在响' }).not.toBeNull()
    const library = (await lanes(page)).find((l) => l.role === 'current')!.trackId!
    expect(library).not.toMatch(/^roam:/)

    // 缓冲中：库里那首接着响（同一首、位置往前走、满音量），没有试听请求。
    const held = fake.holdDownloads()
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const onAir = Number(await current.getAttribute('data-set-id'))
    await expect(page.getByTestId('roam-air')).toHaveAttribute('data-kind', 'buffering', { timeout: 10_000 })
    const before = await lanes(page)
    await page.waitForTimeout(600)
    const during = await lanes(page)
    test.info().annotations.push({ type: 'buffering-lanes', description: JSON.stringify({ before, during }) })
    expect(before.map((l) => [l.role, l.trackId, l.paused])).toEqual([['current', library, false]])
    expect(during.map((l) => [l.role, l.trackId, l.paused, l.volume])).toEqual([['current', library, false, 1]])
    expect(during[0]!.timeMs, '缓冲期间库里那首往前走，没被停').toBeGreaterThan(before[0]!.timeMs)
    expect(fake.ppyRequests.filter((u) => u.includes(`/preview/${onAir}`)), '没起试听').toEqual([])

    // 整曲就绪：两条音轨交叉淡化（库里那首 1→0、电台这首 0→1），走完只剩电台这首、满音量。
    await startLaneSampler(page)
    held.release()
    await expect.poll(async () => (await radioProbe(page)).currentId, { timeout: 20_000 }).toBe(`roam:${onAir}`)
    // 等到只剩电台这一条（电台的曲目号在载入前就换上了，只看「一条音轨」会在淡化开始之前就满足）。
    await expect.poll(async () => (await lanes(page)).map((l) => [l.role, l.trackId]), { timeout: 10_000 }).toEqual([['current', `roam:${onAir}`]])
    await page.waitForTimeout(300)
    const samples = await stopLaneSampler(page)
    // `AudioParam.value` 读的是音频线程渲染过的值：排下斜坡的那一拍里，新的那条还可能读到排之前的 1（两条都满，此刻新的还没 `play()`）。
    // 这样的开头几次读数不算进斜坡（真在淡化时两条不可能同时是满的）。
    const twoLane = samples.filter((s) => s.lanes.length === 2)
    const firstRendered = twoLane.findIndex((s) => !(s.lanes[0]!.volume > 0.99 && s.lanes[1]!.volume > 0.99))
    const both = firstRendered < 0 ? [] : twoLane.slice(firstRendered)
    test.info().annotations.push({ type: 'crossfade', description: JSON.stringify(both.map((s) => ({ t: Math.round(s.t), lanes: s.lanes.map((l) => [l.role, l.trackId, Math.round(l.volume * 1000) / 1000, Math.round(l.timeMs)]) }))) })
    expect(both.length, '采到了两条音轨同时在的时刻').toBeGreaterThanOrEqual(2)
    for (const s of both) expect(s.lanes.map((l) => [l.role, l.trackId])).toEqual([['retiring', library], ['current', `roam:${onAir}`]])
    const out = both.map((s) => s.lanes[0]!.volume)
    const inn = both.map((s) => s.lanes[1]!.volume)
    for (let i = 1; i < both.length; i++) {
      expect(out[i]!, '淡出那条不升').toBeLessThanOrEqual(out[i - 1]! + 0.02)
      expect(inn[i]!, '淡入那条不降').toBeGreaterThanOrEqual(inn[i - 1]! - 0.02)
    }
    expect(out[0]! - out.at(-1)!, '淡出那条真的在降').toBeGreaterThan(0.2)
    expect(inn.at(-1)! - inn[0]!, '淡入那条真的在升').toBeGreaterThan(0.2)
    expect(both.at(-1)!.t - both[0]!.t, '交叉淡化不拖（280 ms 的斜坡，留出采样与调度的余量）').toBeLessThan(900)
    const lastSingle = samples.filter((s) => s.lanes.length === 1 && s.lanes[0]!.trackId === library).at(-1)!
    expect(both[0]!.lanes[0]!.timeMs, '淡出的那条接着自己的位置，没有重头').toBeGreaterThanOrEqual(lastSingle.lanes[0]!.timeMs)
    const after = samples.at(-1)!.lanes
    expect(after.map((l) => [l.role, l.trackId])).toEqual([['current', `roam:${onAir}`]])
    expect(after[0]!.volume).toBeGreaterThan(0.99)

    // 回主菜单：电台那首接着放，同一个元素（起播位置不变）、位置往前走。
    await page.evaluate(() => (window as unknown as { __owJukeboxProbe: { seekToMs: (ms: number) => void } }).__owJukeboxProbe.seekToMs(12_000))
    const startMs = await page.evaluate(() => (window as unknown as { __owJukeboxStartMs: () => number | null }).__owJukeboxStartMs())
    await page.getByTestId('roam-back').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    const onMenu = await lanes(page)
    expect(onMenu.map((l) => [l.role, l.trackId, l.paused])).toEqual([['current', `roam:${onAir}`, false]])
    expect(onMenu[0]!.timeMs, '没有重头').toBeGreaterThanOrEqual(12_000)
    expect(await page.evaluate(() => (window as unknown as { __owJukeboxStartMs: () => number | null }).__owJukeboxStartMs())).toBe(startMs)

    // 再进漫游：台上还是这一张，电台接过同一个元素，从原进度接着放（不从 0 重放）。
    await enterRoamFromMainMenu(page)
    await expect(current).toHaveAttribute('data-set-id', String(onAir), { timeout: 20_000 })
    await expect(page.getByTestId('roam-air')).toHaveAttribute('data-kind', 'playing', { timeout: 10_000 })
    const back = await lanes(page)
    test.info().annotations.push({ type: 're-enter', description: JSON.stringify({ onMenu, back }) })
    expect(back.map((l) => [l.role, l.trackId, l.paused])).toEqual([['current', `roam:${onAir}`, false]])
    expect(back[0]!.timeMs, '从离开时的进度接着放').toBeGreaterThanOrEqual(onMenu[0]!.timeMs)
    expect(await page.evaluate(() => (window as unknown as { __owJukeboxStartMs: () => number | null }).__owJukeboxStartMs()), '同一个元素，没有重新起播').toBe(startMs)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  for (const pick of ['other', 'selected'] as const) test(`#199 跨屏连续：漫游里在放的那首不在曲库里，回主菜单进选歌页，它接着放到玩家自己选谱面为止（选歌页只选中一行看详情，不切歌）；玩家点${pick === 'other' ? '另一行' : '兜底选中的那一行'}才切，且交叉淡化`, async ({ page, baseURL }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, ROAM_FAKE_SETS, new URL(baseURL!).origin)
    await gotoSongSelect(page)
    await importSets(page, [
      { setId: 933001, title: 'Carry Missing Alpha', audioSeconds: 60, lastObjectMs: 1500 },
      { setId: 933002, title: 'Carry Missing Bravo', audioSeconds: 61, lastObjectMs: 1500 },
    ])
    await goToMenu(page)
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const onAir = Number(await current.getAttribute('data-set-id'))
    await expect.poll(async () => (await radioProbe(page)).currentId, { timeout: 20_000 }).toBe(`roam:${onAir}`)
    await expect.poll(async () => (await lanes(page)).map((l) => [l.role, l.trackId, l.paused]), { message: '库里那首淡出走完，只剩电台这首在响', timeout: 10_000 }).toEqual([['current', `roam:${onAir}`, false]])
    expect(await readLibrary(page), '漫游下载的不进曲库').toHaveLength(2)

    // 回主菜单、进选歌页：开头就起采样，3 秒里任何一刻出现第二条音轨、换了曲目、暂停，都算被切走。
    await page.getByTestId('roam-back').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await expect.poll(async () => (await lanes(page)).map((l) => [l.role, l.trackId, l.paused])).toEqual([['current', `roam:${onAir}`, false]])
    await startLaneSampler(page)
    await enterSoloFromMainMenu(page)
    await expect(page.getByTestId('song-select')).toBeVisible()
    await expect(page.locator('[data-testid="beatmap-set"][aria-expanded="true"]'), '选歌页照常选中了一行（看详情、背景）').toHaveCount(1)
    await page.waitForTimeout(3000)
    const held = await stopLaneSampler(page)
    const heldSamples = held.filter((s) => s.lanes.length > 0)
    test.info().annotations.push({ type: 'carry-3s', description: JSON.stringify({ n: held.length, first: held[0], last: held.at(-1) }) })
    expect(heldSamples.length, '采到了读数').toBeGreaterThan(20)
    for (const s of heldSamples) expect(s.lanes.map((l) => [l.role, l.trackId, l.paused]), '3 秒里一直是电台那首，没换、没停、没有第二条音轨').toEqual([['current', `roam:${onAir}`, false]])
    for (let i = 1; i < heldSamples.length; i++) expect(heldSamples[i]!.lanes[0]!.timeMs, '位置连续往前走').toBeGreaterThanOrEqual(heldSamples[i - 1]!.lanes[0]!.timeMs)
    expect(heldSamples.at(-1)!.lanes[0]!.timeMs, '位置真的在走').toBeGreaterThan(heldSamples[0]!.lanes[0]!.timeMs + 2000)

    // 玩家点另一行：照常切歌，交叉淡化（电台那首淡出、库里那首淡入）。
    // `other`：点没被选中的那一行；`selected`：点兜底选中的那一行（选中本来就是它，也算玩家自己选了这张谱面）。
    const other = page.locator(pick === 'other' ? '[data-testid="beatmap-set"]:not([aria-expanded="true"])' : '[data-testid="beatmap-set"][aria-expanded="true"]').first()
    const otherTitle = ((await other.textContent()) ?? '').includes('Alpha') ? 'Carry Missing Alpha' : 'Carry Missing Bravo'
    await startLaneSampler(page)
    await other.click()
    await expect.poll(async () => (await radioProbe(page)).currentTitle, { timeout: 10_000 }).toBe(otherTitle)
    await expect.poll(async () => (await lanes(page)).map((l) => [l.role, l.paused]), { timeout: 10_000 }).toEqual([['current', false]])
    const switched = await stopLaneSampler(page)
    const crossfade = switched.filter((s) => s.lanes.length === 2)
    test.info().annotations.push({ type: 'switch', description: JSON.stringify({ n: switched.length, crossfade: crossfade.length }) })
    expect(crossfade.length, '切歌时有交叉淡化（两条音轨同时在）').toBeGreaterThanOrEqual(1)
    for (const s of crossfade) expect(s.lanes.map((l) => [l.role, l.trackId]).at(0)).toEqual(['retiring', `roam:${onAir}`])
    expect((await lanes(page))[0]!.trackId, '现在放的是库里的').not.toMatch(/^roam:/)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test('#87 结算页 Enter：结算页一出现就按 Enter，开下一张漫游谱面', async ({ page, baseURL }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const first = Number(await current.getAttribute('data-set-id'))
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    // 结算页挂上的那一刻就按（不等分数滚动、评级揭晓、下一张准备好）。
    await page.waitForSelector('[data-testid="results-next-roam"]', { state: 'attached', timeout: 30_000 })
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('results')).toHaveCount(0, { timeout: 30_000 })
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
    const text = (await page.getByTestId('results').textContent()) ?? ''
    expect(text).not.toContain(ROAM_FAKE_SETS.find((r) => r.id === first)!.title)
    expect(ROAM_FAKE_SETS.some((r) => text.includes(r.title))).toBe(true)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // #87 焦点回归：鼠标点过的台上按钮不留焦点。点「换一首」之后焦点曾留在它上面，→ 换了卡，Enter 却被浏览器当成再点一次「换一首」，开不了局。
  test('#87 漫游台：鼠标点过「换一首」，再按 → 换卡、Enter 开的是此刻在播的那张（不再换一首）', async ({ page, baseURL }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const first = await current.getAttribute('data-set-id')
    await page.getByTestId('roam-another').click()
    await expect(current).not.toHaveAttribute('data-set-id', first!)
    const second = await current.getAttribute('data-set-id')
    await page.keyboard.press('ArrowRight')
    await expect(current).not.toHaveAttribute('data-set-id', second!)
    const third = Number(await current.getAttribute('data-set-id'))
    await page.keyboard.press('Enter')
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results')).toContainText(ROAM_FAKE_SETS.find((r) => r.id === third)!.title)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test('#87 结算页：鼠标点过「保存到曲库」之后，Enter 仍是下一张漫游谱面', async ({ page, baseURL }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const first = Number(await current.getAttribute('data-set-id'))
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
    const save = page.getByTestId('results-roam-save')
    await expect(save).toHaveAttribute('data-state', 'save')
    await save.click()
    await expect(save).toHaveAttribute('data-state', 'already', { timeout: 15_000 })
    await expect(page.getByTestId('results-next-roam')).toHaveAttribute('data-phase', 'ready', { timeout: 20_000 })
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('results')).toHaveCount(0, { timeout: 30_000 })
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
    expect((await page.getByTestId('results').textContent()) ?? '').not.toContain(ROAM_FAKE_SETS.find((r) => r.id === first)!.title)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // #87 隐藏的标签页（D3、Q12）：开局后标签页隐藏（`document.hidden` + `visibilitychange`；同时停掉 rAF，
  // 只留游玩屏的每秒定时器推进——headless 下伪造的隐藏不会真的停 rAF）。自动按各自的时刻打完全部物件（偏移全是 0），
  // 到点进结算页；结算页接手的音轨放完之后，电台放下一张卡（整首）。
  test('#87 电台自动：隐藏标签页里自动打完、按时进结算页，音轨放完后电台放下一首', { tag: '@gpu' }, async ({ page, baseURL }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const sets = [ROAM_AUTO_SETS[0]!, ROAM_AUTO_OSU_NEXT]
    const fake = await installFakeMirror(page, sets, new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const first = Number(await current.getAttribute('data-set-id'))
    const next = sets.find((x) => x.id !== first)!.id
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    const hiddenAt = await page.evaluate(() => {
      const w = window as unknown as { __realRaf?: typeof requestAnimationFrame; __owGameplayTrackTimeMs: () => number }
      w.__realRaf = window.requestAnimationFrame
      window.requestAnimationFrame = () => 0
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
      document.dispatchEvent(new Event('visibilitychange'))
      return { trackMs: w.__owGameplayTrackTimeMs(), wallMs: Date.now() }
    })
    expect(hiddenAt.trackMs).toBeLessThan(ROAM_AUTO_OBJECT_TIMES[0]! - 200)
    await expect(page.getByTestId('pause-menu')).toHaveCount(0)
    await page.waitForSelector('[data-testid="results"]', { state: 'attached', timeout: 30_000 })
    const reachedWallMs = await page.evaluate(() => Date.now())
    // 按时：最后一个物件之后，定时器至多晚 1 s 发现打完，再加结算延迟与音轨交接的余量。
    const lastObject = ROAM_AUTO_OBJECT_TIMES.at(-1)!
    expect(reachedWallMs - hiddenAt.wallMs, '隐藏期间按谱面时刻到结算页').toBeLessThan(lastObject - hiddenAt.trackMs + 4000)
    const events = await page.evaluate(() => (window as unknown as { __owLastHitEvents: { timeOffsetMs: number; result: number }[] }).__owLastHitEvents)
    expect(events.map((e) => e.timeOffsetMs)).toEqual(ROAM_AUTO_OBJECT_TIMES.map(() => 0))
    expect(events.every((e) => e.result !== 1)).toBe(true)
    // Q12：结算页的音轨（12 s）放完之后，电台放下一张卡。
    await expect.poll(async () => (await radioProbe(page)).currentId, { timeout: 25_000 }).toBe(`roam:${next}`)
    await expect.poll(async () => (await radioProbe(page)).playing, { timeout: 10_000 }).toBe(true)
    expect(await page.getByTestId('results').count()).toBe(1)
    await page.evaluate(() => {
      const w = window as unknown as { __realRaf: typeof requestAnimationFrame }
      window.requestAnimationFrame = w.__realRaf
      delete (document as unknown as { hidden?: boolean }).hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // #87 不支持电台自动的 mod（RX；AP / AS / CN 同一条判断，见 `radioAuto.test.mts`）：开关不可用、F8 不切、失焦照旧暂停。
  test('#87 电台自动：RX 下开关不可用、F8 不切，失焦照旧暂停', { tag: '@gpu' }, async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const set = ROAM_AUTO_SETS[0]!
    const fake = await installFakeMirror(page, [set], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    await expect(page.getByTestId('roam-card')).toHaveAttribute('data-set-id', String(set.id), { timeout: 20_000 })
    await page.getByTestId('roam-footer-mods').click()
    await page.getByTestId('roam-mod-rx').click()
    await page.getByTestId('roam-footer-mods').click()
    await expect(page.getByTestId('roam-footer-mods-summary')).toContainText('RX')
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    const gameplay = page.getByTestId('gameplay')
    await expect(gameplay).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    await page.keyboard.press('F8')
    await page.waitForTimeout(300)
    await expect(page.getByTestId('radio-auto-hint')).toHaveCount(0)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    const row = page.getByTestId('pause-radio-auto')
    await expect(row).toHaveAttribute('data-state', 'blocked')
    await expect(row).toBeDisabled()
    await expect(row).toContainText('当前 mod 不支持电台自动')
    await expect(page.getByTestId('radio-auto-hint')).toHaveCount(0)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // #87 电台自动（漫游的实况局里 Autoplay ↔ 真人）：每个模式一张零输入就会失败的谱面（HP 10，`ROAM_AUTO_SETS`）。
  // 开局后窗口失焦 → 交给自动，不出暂停菜单；零输入打一段，没有失败；按一下击打键接手，这一下由真人判定（自动的偏移恒为 0，真人的不是）；
  // F8（吞掉浏览器默认行为）切回自动、零输入打完 → 结算页；这一局不进成绩库。
  // `@gpu`：按键时机要卡在物件前几十毫秒，软件渲染下一次 `evaluate` 往返就要几百毫秒（实测），时机全错。
  const RADIO_AUTO_CASES = [
    { mode: 'osu', ctrl: null, key: 'z' },
    { mode: 'taiko', ctrl: 'Control+2', key: 'f' },
    { mode: 'catch', ctrl: 'Control+3', key: 'ArrowLeft' },
    { mode: 'mania', ctrl: 'Control+4', key: 'd' },
  ] as const
  for (const [index, c] of RADIO_AUTO_CASES.entries()) {
    test(`#87 电台自动（${c.mode}）：失焦交给自动不暂停 → 零输入不失败 → 击打键接手、这一下真人判定 → F8 切回自动打完 → 不进成绩库`, { tag: '@gpu' }, async ({ page, baseURL }) => {
      test.setTimeout(150_000)
      const errors = collectPageErrors(page)
      const set = ROAM_AUTO_SETS[index]!
      const fake = await installFakeMirror(page, ROAM_AUTO_SETS, new URL(baseURL!).origin)
      await gotoMainMenuInitial(page)
      if (c.ctrl !== null) {
        await revealToolbar(page)
        await page.keyboard.press(c.ctrl)
        await expect(page.locator('[data-testid^="toolbar-ruleset-"][aria-pressed="true"]')).toHaveAttribute('data-mode', c.mode)
      }
      await enterRoamFromMainMenu(page)
      const current = page.getByTestId('roam-card')
      await expect(current).toHaveAttribute('data-set-id', String(set.id), { timeout: 20_000 })
      await page.getByTestId('roam-start').click()
      await parkPointerOffLoaderColumn(page)
      const gameplay = page.getByTestId('gameplay')
      await expect(gameplay).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
      // 整局里出没出现过暂停菜单、失败菜单：DOM 里一出现就记下。
      await page.evaluate(() => {
        const w = window as unknown as { __sawMenu?: string[] }
        w.__sawMenu = []
        new MutationObserver(() => {
          for (const id of ['pause-menu', 'fail-menu']) if (document.querySelector(`[data-testid="${id}"]`) && !w.__sawMenu!.includes(id)) w.__sawMenu!.push(id)
        }).observe(document.body, { childList: true, subtree: true })
      })
      const trackTime = (): Promise<number> => page.evaluate(() => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs())
      const score = () =>
        page.evaluate(() => {
          const s = (window as unknown as { __owGameplayRuleset: () => { getScoreState(): { judgedCount: number; hasFailed: boolean; hitEvents: readonly { timeOffsetMs: number; result: number }[]; scoreResultCounts: ReadonlyMap<number, number> } } }).__owGameplayRuleset().getScoreState()
          return { judged: s.judgedCount, failed: s.hasFailed, offsets: s.hitEvents.map((e) => e.timeOffsetMs), misses: s.scoreResultCounts.get(1) ?? 0 }
        })
      const hint = page.getByTestId('radio-auto-hint')
      await expect(hint).toHaveCount(0)

      // 失焦（第一个物件之前）：交给自动，不暂停。
      expect(await trackTime()).toBeLessThan(ROAM_AUTO_OBJECT_TIMES[0]! - 200)
      await page.evaluate(() => window.dispatchEvent(new Event('blur')))
      await expect(hint).toBeVisible()
      await expect(hint).toContainText('AUTO')
      // 零输入打过前四个物件（HP 10：真人零输入两三个 Miss 就失败）。
      const takeoverAt = ROAM_AUTO_OBJECT_TIMES[4]!
      await page.waitForFunction((t) => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs() >= t, takeoverAt - 300, { polling: 'raf', timeout: 20_000 })
      const before = await score()
      test.info().annotations.push({ type: 'before', description: JSON.stringify({ at: await trackTime(), ...before }) })
      expect(before.failed).toBe(false)
      expect(before.misses).toBe(0)
      expect(before.judged).toBe(4)
      expect(await gameplay.getAttribute('data-play-state')).toBe('playing')

      // 接手：第五个物件之前约 60 ms 按下击打键（OD 2：osu! meh ±180、taiko ok ±104、mania meh ±145 都宽于这个提前量）。
      await page.waitForFunction((t) => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs() >= t, takeoverAt - 80, { polling: 'raf', timeout: 10_000 })
      const pressedAt = await trackTime()
      await page.keyboard.down(c.key)
      await page.waitForTimeout(20)
      await page.keyboard.up(c.key)
      const releasedAt = await trackTime()
      test.info().annotations.push({ type: 'takeover', description: `pressed ~${pressedAt.toFixed(0)}..${releasedAt.toFixed(0)} ms, object ${takeoverAt} ms` })
      await expect(hint).toHaveCount(0)
      await page.waitForFunction((t) => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs() >= t, takeoverAt + 200, { polling: 'raf', timeout: 10_000 })
      const after = await score()
      test.info().annotations.push({ type: 'after', description: JSON.stringify({ at: await trackTime(), ...after }) })
      expect(after.judged, '第五个物件判定了').toBe(5)
      expect(after.misses, '接手的这一下打中了').toBe(0)
      // catch 没有时间判定窗（命中事件恒为空），只看接住了；其余三个模式：第五个是真人打的（偏移不是自动的 0）。
      if (c.mode !== 'catch') {
        expect(after.offsets.slice(0, 4)).toEqual([0, 0, 0, 0])
        expect(after.offsets[4], `接手的这一下偏移 ${after.offsets[4]}`).not.toBe(0)
      }

      // osu!：真人再空过第六个物件（一下 Miss，HP 10 撑得住），手打段里有一个 Miss，手打段的准确率与整局的分得开（D5）。
      if (c.mode === 'osu') {
        await page.waitForFunction((t) => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs() >= t, ROAM_AUTO_OBJECT_TIMES[5]! + 250, { polling: 'raf', timeout: 10_000 })
      }
      const handBack = await score()
      test.info().annotations.push({ type: 'handBack', description: JSON.stringify({ at: await trackTime(), ...handBack }) })
      expect(handBack.failed).toBe(false)
      if (c.mode === 'osu') expect(handBack.misses, '第六个物件是真人空过的').toBe(1)
      /** 手打的物件：接手的那一下（osu! 再加空过的那一个）。 */
      const humanObjects = handBack.judged - before.judged

      // F8：切回自动，吞掉浏览器默认行为。
      await page.evaluate(() => {
        const w = window as unknown as { __f8Prevented?: boolean[] }
        w.__f8Prevented = []
        window.addEventListener('keydown', (e) => {
          if (e.code === 'F8') w.__f8Prevented!.push(e.defaultPrevented)
        })
      })
      await page.keyboard.press('F8')
      await expect(hint).toBeVisible()
      expect(await page.evaluate(() => (window as unknown as { __f8Prevented: boolean[] }).__f8Prevented)).toEqual([true])

      // 零输入打完：结算页，整局没有暂停菜单、失败菜单。
      await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
      expect(await page.evaluate(() => (window as unknown as { __sawMenu: string[] }).__sawMenu)).toEqual([])
      // D4：结束时自动在手，「下一张」走倒数；在页面上点一下取消，留在结算页。
      await expect(page.getByTestId('results-next-roam-countdown')).toBeVisible()
      await page.getByTestId('results-title').click()
      await expect(page.getByTestId('results-next-roam-countdown')).toHaveCount(0)
      // D5：混合局：页头写手打 X / 总 13；统计只算手打段（判定格的计数加起来就是手打的物件数），评级灰牌。
      await expect(page.getByTestId('results-radio-run')).toHaveText(`手打 ${humanObjects} / 总 ${ROAM_AUTO_OBJECT_TIMES.length} 物件（仅计手打段）`)
      await expect(page.getByTestId('results-hero-plate')).toHaveAttribute('data-unranked', 'true')
      const breakdown = await page.evaluate(() =>
        [...document.querySelectorAll('[data-testid^="results-breakdown-row-"]')].map((row) => ({
          id: row.getAttribute('data-testid'),
          count: Number(row.querySelector('[data-count]')?.getAttribute('data-count') ?? NaN),
        })),
      )
      test.info().annotations.push({ type: 'breakdown', description: JSON.stringify(breakdown) })
      const basic = breakdown.filter((r) => /-(perfect|great|good|ok|meh|miss)$/.test(r.id ?? ''))
      expect(basic.reduce((sum, r) => sum + r.count, 0), '判定格只数手打的物件').toBe(humanObjects)
      if (c.mode === 'osu') {
        expect(basic.find((r) => r.id?.endsWith('-miss'))?.count).toBe(1)
        // 手打段：一下打中、一下 Miss，准确率至多 50%；整局（十一个自动的 300）至少 11/13。
        const accuracy = Number.parseFloat((await page.getByTestId('results-accuracy').getAttribute('aria-label')) ?? 'NaN')
        expect(accuracy, `手打段的准确率 ${accuracy}`).toBeLessThanOrEqual(50)
      }
      // 倒数取消之后不会自己离开。
      await page.waitForTimeout(3000)
      await expect(page.getByTestId('results')).toBeVisible()
      // 不进成绩库：成绩库里没有这一集（写库在进结算页的同一刻发起，等它一会儿）。
      await page.waitForTimeout(1500)
      const stored = await storedScoreTitles(page)
      expect(stored).not.toContain(set.title)
      // osu!：结算页「回放」再看一遍，看完的结算页照旧是手打段的标签与灰牌（重看没有裁决，摘要随录下的回放带过去），不倒数。
      if (c.mode === 'osu') {
        await page.getByTestId('results-replay').click()
        await expect(page.getByTestId('gameplay')).toBeVisible({ timeout: 30_000 })
        await expect(page.getByTestId('results')).toBeVisible({ timeout: 45_000 })
        await expect(page.getByTestId('results-radio-run')).toHaveText(`手打 ${humanObjects} / 总 ${ROAM_AUTO_OBJECT_TIMES.length} 物件（仅计手打段）`)
        await expect(page.getByTestId('results-hero-plate')).toHaveAttribute('data-unranked', 'true')
        await expect(page.getByTestId('results-next-roam-countdown')).toHaveCount(0)
      }
      // #120（取代 #116 的「打完的每一局都算」）：这一局最后是 F8 交回自动打完的，不算人亲手打完：本趟不计数（角标 0、状态条没有「本趟」），巡航记录不列。
      await page.getByTestId('results-back').click()
      await expect(page.getByTestId('roam-stage')).toBeVisible({ timeout: 10_000 })
      await expect(page.getByTestId('roam-footer-history')).toHaveText(/^\s*巡航记录\s*0\s*$/)
      await expect(page.getByTestId('roam-trip')).toHaveCount(0)
      await page.getByTestId('roam-footer-history').click()
      await expect(page.getByTestId('roam-history')).toBeVisible()
      await expect(page.getByTestId('roam-history-row')).toHaveCount(0)
      expect(fake.strayRequests).toEqual([])
      expect(errors).toEqual([])
    })
  }

  // ---- #121：电台自动在手时 seek（方向键、进度条），Backspace 回退 10 秒（游玩中、失败演出中、失败层上） ----
  // 谱面同 #87（`ROAM_AUTO_SETS`：HP 10，零输入两三个 Miss 就失败）。`@gpu`：接手要卡在物件前几十毫秒，同上。

  /** 开一局指定模式的漫游实况局，等到 `playing`；返回读数小工具。 */
  async function startRoamRun(page: Page, baseURL: string, index: number, ctrl: string | null) {
    const set = ROAM_AUTO_SETS[index]!
    const fake = await installFakeMirror(page, ROAM_AUTO_SETS, new URL(baseURL).origin)
    await gotoMainMenuInitial(page)
    if (ctrl !== null) {
      await revealToolbar(page)
      await page.keyboard.press(ctrl)
    }
    await enterRoamFromMainMenu(page)
    await expect(page.getByTestId('roam-card')).toHaveAttribute('data-set-id', String(set.id), { timeout: 20_000 })
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    const gameplay = page.getByTestId('gameplay')
    await expect(gameplay).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    const trackTime = (): Promise<number> => page.evaluate(() => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs())
    const waitTrack = (t: number, timeout = 20_000) =>
      page.waitForFunction((at) => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs() >= at, t, { polling: 'raf', timeout })
    const score = () =>
      page.evaluate(() => {
        const s = (
          window as unknown as {
            __owGameplayRuleset: () => { getScoreState(): { judgedCount: number; hasFailed: boolean; health: number; hitEvents: readonly { timeOffsetMs: number }[]; scoreResultCounts: ReadonlyMap<number, number> } }
          }
        )
          .__owGameplayRuleset()
          .getScoreState()
        return { judged: s.judgedCount, failed: s.hasFailed, health: s.health, offsets: s.hitEvents.map((e) => e.timeOffsetMs), misses: s.scoreResultCounts.get(1) ?? 0 }
      })
    return { set, fake, gameplay, trackTime, waitTrack, score }
  }

  test('#121 osu!：电台自动在手时 ←/→ 与进度条 seek：仍是自动、落点之前的物件撤销又由自动重打、没有 Miss；击打键照常接手；这一局不进成绩库', { tag: '@gpu' }, async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const { set, fake, trackTime, waitTrack, score } = await startRoamRun(page, baseURL!, 0, null)
    const hint = page.getByTestId('radio-auto-hint')
    const hudRoot = page.getByTestId('hud-root').first()
    // 真人在手：进度条不可点（HUD 根不接指针）。
    await expect(hudRoot).toHaveAttribute('data-hit-inert', '')
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect(hint).toBeVisible()
    await expect(hudRoot, '自动在手：进度条可拖').not.toHaveAttribute('data-hit-inert', '')
    await waitTrack(ROAM_AUTO_OBJECT_TIMES[5]! + 200)
    const before = await score()
    expect(before.judged).toBe(6)

    // ←：往回 5 秒（钳到 0）。判定撤到落点，仍是自动。
    await page.keyboard.press('ArrowLeft')
    const backAt = await trackTime()
    const back = await score()
    test.info().annotations.push({ type: 'back', description: JSON.stringify({ at: backAt, ...back }) })
    expect(backAt).toBeLessThan(ROAM_AUTO_OBJECT_TIMES[2]!)
    expect(back.judged).toBeLessThan(before.judged)
    await expect(hint).toBeVisible()
    // →：往前 5 秒，中间的物件由自动按各自的时刻判定（追帧），没有 Miss。
    await waitTrack(backAt + 300)
    await page.keyboard.press('ArrowRight')
    await waitTrack(ROAM_AUTO_OBJECT_TIMES[6]! + 100)
    // 前跳只跳音轨，playfield 由帧循环按帧追上来（每帧有预算）：等追上再读。
    await expect.poll(async () => (await score()).judged, { timeout: 5000 }).toBeGreaterThanOrEqual(7)
    const fwd = await score()
    test.info().annotations.push({ type: 'forward', description: JSON.stringify({ at: await trackTime(), ...fwd }) })
    expect(fwd.failed).toBe(false)
    expect(fwd.misses, '前跳跨过的物件由自动判定').toBe(0)
    expect(fwd.judged).toBeGreaterThanOrEqual(7)
    expect(fwd.offsets.every((o) => o === 0)).toBe(true)
    await expect(hint).toBeVisible()

    // 进度条：点最左边一段，往回跳；仍是自动。
    const bar = page.getByTestId('watch-progress').first()
    const box = (await bar.boundingBox())!
    const beforeClick = await trackTime()
    await page.mouse.click(box.x + box.width * 0.02, box.y + box.height / 2)
    // 进度条的 seek 排在下一帧（`WatchProgress` 的 `requestSeekAt`）：等它落下。
    await expect.poll(trackTime, { timeout: 5000 }).toBeLessThan(beforeClick - 1000)
    const clickedAt = await trackTime()
    test.info().annotations.push({ type: 'bar', description: `${beforeClick.toFixed(0)} → ${clickedAt.toFixed(0)}` })
    await expect(hint).toBeVisible()
    expect((await score()).failed).toBe(false)

    // 接手：某个物件之前约 60 ms 按 Z，这一下是真人判定（偏移不是 0）。
    const nextObject = ROAM_AUTO_OBJECT_TIMES.find((t) => t > clickedAt + 600)!
    await waitTrack(nextObject - 70, 10_000)
    await page.keyboard.down('z')
    await page.waitForTimeout(20)
    await page.keyboard.up('z')
    await expect(hint).toHaveCount(0)
    await waitTrack(nextObject + 200, 10_000)
    const taken = await score()
    test.info().annotations.push({ type: 'takeover', description: JSON.stringify({ object: nextObject, ...taken }) })
    expect(taken.misses).toBe(0)
    expect(taken.offsets.at(-1), '接手的这一下是真人打的').not.toBe(0)

    // F8 交回自动打完：结算页标「电台」，不进成绩库。
    await page.keyboard.press('F8')
    await expect(hint).toBeVisible()
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results-radio-run')).toBeVisible()
    await expect(page.getByTestId('results-hero-plate')).toHaveAttribute('data-unranked', 'true')
    await page.waitForTimeout(1500)
    expect(await storedScoreTitles(page)).not.toContain(set.title)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // #170 验收矩阵：漫游电台自动 × 内置 / 旧版皮肤 × 进度条点拖、倍速滑块、← / →、Shift，都走观看局的实现（`watch27.ts` 的 `exerciseWatchControls`）。
  // 谱面用 `ROAM_RESUME_SET`（物件到 52 s、HP 2），给这一串操作留够时间；旧版皮肤用合成的最小 `.osk`（SD 数字），进漫游台之前在设置页导入（导入即切换）。
  for (const skin of ['builtin', 'legacy'] as const) {
    test(`#170 电台自动 × ${skin === 'builtin' ? '内置' : '旧版'}皮肤：进度条点、拖都 seek，← / → 跳，按住 Shift 两倍速，倍速滑块改时钟；仍是自动`, { tag: '@gpu' }, async ({ page, baseURL }) => {
      test.setTimeout(150_000)
      const errors = collectPageErrors(page)
      const fake = await installFakeMirror(page, [ROAM_RESUME_SET], new URL(baseURL!).origin)
      await gotoMainMenuInitial(page)
      if (skin === 'legacy') {
        await revealToolbar(page)
        await page.getByTestId('toolbar-settings').click()
        await expect(page.getByTestId('settings-screen')).toBeVisible()
        await importSkinFileInSettings(page, buildLegacyHudOsk('t170 legacy sd', 'sd'))
        const close = page.getByTestId('settings-close')
        if (await close.count()) await close.click()
        else await page.keyboard.press('Escape')
        await expect(page.getByTestId('settings-screen')).toBeHidden()
      }
      await enterRoamFromMainMenu(page)
      await expect(page.getByTestId('roam-card')).toHaveAttribute('data-set-id', String(ROAM_RESUME_SET.id), { timeout: 20_000 })
      await page.getByTestId('roam-start').click()
      await parkPointerOffLoaderColumn(page)
      await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
      const hint = page.getByTestId('radio-auto-hint')
      await page.evaluate(() => window.dispatchEvent(new Event('blur')))
      await expect(hint).toBeVisible()
      await expect(page.getByTestId('radio-watch-overlay'), '电台自动在手：回放面板（seek 与倍速）在').toHaveCount(1)
      await expect(page.getByTestId('hud-root').first()).toHaveAttribute('data-layout', skin === 'legacy' ? 'legacy' : 'argon')
      if (skin === 'legacy') await expect(page.getByTestId('hud-legacy-watch-progress')).toHaveCount(1)
      await exerciseWatchControls(page, `电台自动 ${skin}`)
      await expect(hint, '这一串操作之后仍是自动').toBeVisible()
      if (skin === 'legacy') await expectLegacyHudInViewport(page, '电台自动 旧版 SD', false)
      expect(fake.strayRequests).toEqual([])
      expect(errors).toEqual([])
      // 拔线：`handleRadioSeekKeydown` 回到只认 ← / →（`radioWatchKeyAction` 不给 `fastForwardReplay`）⇒ Shift 那条红；
      // 去掉 `radio-watch-overlay` ⇒ 倍速滑块那条红；旧版那格另见 36 的 #170 旧版用例。
    })
  }

  test('#121 mania：零输入失败 → 失败演出中按 Backspace → 回到游玩、血量是落点那一刻的值；打完的结算页标「回退过 · 不计成绩」，不进成绩库，巡航记录列出这一局', { tag: '@gpu' }, async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const { set, fake, gameplay, trackTime, waitTrack, score } = await startRoamRun(page, baseURL!, 3, 'Control+4')
    const rewindHint = page.getByTestId('rewind-hint')
    await expect(rewindHint).toHaveCount(0)
    // 游玩中没有常驻提示；零输入打到失败。
    await expect(gameplay).toHaveAttribute('data-play-state', 'failing', { timeout: 20_000 })
    await expect(rewindHint).toBeVisible()
    await expect(rewindHint).toContainText('Backspace')
    await expect(rewindHint).toContainText('回退 10 秒继续')
    const failed = await score()
    test.info().annotations.push({ type: 'failed', description: JSON.stringify({ at: await trackTime(), ...failed }) })
    expect(failed.failed).toBe(true)

    // Backspace 吃掉默认行为、不动焦点。
    const focusedBefore = await page.evaluate(() => document.activeElement?.tagName ?? null)
    await page.keyboard.press('Backspace')
    await expect(gameplay).toHaveAttribute('data-play-state', 'playing')
    await expect(rewindHint).toHaveCount(0)
    await expect(page.getByTestId('fail-menu')).toHaveCount(0)
    expect(await page.evaluate(() => document.activeElement?.tagName ?? null)).toBe(focusedBefore)
    const rewound = await score()
    const rewoundAt = await trackTime()
    test.info().annotations.push({ type: 'rewound', description: JSON.stringify({ at: rewoundAt, ...rewound }) })
    // 此刻不到 10 秒，落点是下限（跳过前奏的落点，第一个物件之前）：一个判定都没有，血量满。
    expect(rewound.failed).toBe(false)
    expect(rewound.judged).toBe(0)
    expect(rewound.health).toBe(1)
    expect(rewoundAt).toBeLessThan(ROAM_AUTO_OBJECT_TIMES[0]!)
    // 时钟在走（音轨恢复、失败减速撤掉）。
    await waitTrack(rewoundAt + 500, 5000)

    // 交给自动，最后一个物件真人接手打完（这一局由人打完）。
    await page.keyboard.press('F8')
    await expect(page.getByTestId('radio-auto-hint')).toBeVisible()
    const last = ROAM_AUTO_OBJECT_TIMES.at(-1)!
    await waitTrack(last - 70, 20_000)
    await page.keyboard.down('d')
    await page.waitForTimeout(20)
    await page.keyboard.up('d')
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results-rewound')).toHaveText('回退过 · 不计成绩')
    await expect(page.getByTestId('results-hero-plate')).toHaveAttribute('data-unranked', 'true')
    await page.waitForTimeout(1500)
    expect(await storedScoreTitles(page)).not.toContain(set.title)
    // 由人打完：本趟算一首、巡航记录列出（不进平均）。
    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('roam-stage')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('roam-footer-history')).toHaveText(/^\s*巡航记录\s*1\s*$/)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test('#121 osu!：失败层上显示回退提示，按 Backspace 撤掉失败层回到游玩；文字框有焦点时不响应', { tag: '@gpu' }, async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const { fake, gameplay, trackTime, waitTrack, score } = await startRoamRun(page, baseURL!, 0, null)
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 25_000 })
    await expect(gameplay).toHaveAttribute('data-play-state', 'failed')
    const rewindHint = page.getByTestId('rewind-hint')
    await expect(rewindHint).toBeVisible()
    // 文字框有焦点：不回退（临时塞一个输入框进来）。
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.id = 'iv-probe-input'
      document.body.append(input)
      input.focus()
    })
    await page.keyboard.press('Backspace')
    await expect(gameplay).toHaveAttribute('data-play-state', 'failed')
    await page.evaluate(() => document.getElementById('iv-probe-input')?.remove())
    const failedAt = await trackTime()
    await page.keyboard.press('Backspace')
    await expect(gameplay).toHaveAttribute('data-play-state', 'playing')
    await expect(page.getByTestId('fail-menu')).toHaveCount(0)
    await expect(rewindHint).toHaveCount(0)
    const back = await score()
    const backAt = await trackTime()
    test.info().annotations.push({ type: 'rewound', description: JSON.stringify({ failedAt, at: backAt, ...back }) })
    expect(back.failed).toBe(false)
    expect(backAt).toBeLessThan(failedAt)
    // 时钟恢复（失败层上时钟是停的）。
    await waitTrack(backAt + 500, 5000)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // #87 D4：电台自动在手时结束的一局：结算页「下一张」走 2.5 s 倒数，走完自动开下一张，下一局电台自动开着；纯自动的一局标「电台 · 自动」。
  test('#87 电台自动打完：结算页倒数后自动开下一张，下一局电台自动开着', { tag: '@gpu' }, async ({ page, baseURL }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const sets = [ROAM_AUTO_SETS[0]!, ROAM_AUTO_OSU_NEXT]
    const fake = await installFakeMirror(page, sets, new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const first = Number(await current.getAttribute('data-set-id'))
    const second = sets.find((x) => x.id !== first)!
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    expect(await page.evaluate(() => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs())).toBeLessThan(ROAM_AUTO_OBJECT_TIMES[0]! - 200)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect(page.getByTestId('radio-auto-hint')).toBeVisible()
    const results = page.getByTestId('results')
    await expect(results).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results-radio-run')).toHaveText('电台 · 自动')
    const countdown = page.getByTestId('results-next-roam-countdown')
    await expect(countdown).toBeVisible()
    const shownAt = Date.now()
    // 走完自动开：结算页离开，下一张开局，电台自动开着（提示条在，零输入不失败）。
    await expect(results).toHaveCount(0, { timeout: 15_000 })
    expect(Date.now() - shownAt, '倒数走了约 2.5 s 才离开').toBeGreaterThan(1500)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    await expect(page.getByTestId('radio-auto-hint')).toBeVisible({ timeout: 10_000 })
    await expect(results).toBeVisible({ timeout: 30_000 })
    await expect(results).toContainText(second.title)
    await expect(page.getByTestId('results-radio-run')).toHaveText('电台 · 自动')
    // 两局都不进成绩库，也不写「最近游玩」（自动打完的不算玩过，D5）。
    await page.getByTestId('results-title').click()
    await page.waitForTimeout(1500)
    expect(await storedScoreTitles(page)).toEqual([])
    expect(await lastPlayedKeys(page)).toEqual([])
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // #134：窗口失焦（页面仍可见：玩家在另一个窗口、另一块屏幕上做事）时电台自动照样连播。倒数开的下一局开局输入归电台自动，
  // 过渡屏不等窗口焦点（同官方回放入口，`ReplayPlayerLoader.cs:21`），真的进到游玩、自动打完；对照见下一条（手打局照旧停在「加载已暂停」）。
  test('#134 电台自动打完、窗口失焦：倒数开的下一局不停在「加载已暂停」，进到游玩', { tag: '@gpu' }, async ({ page, baseURL }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const sets = [ROAM_AUTO_SETS[0]!, ROAM_AUTO_OSU_NEXT]
    const fake = await installFakeMirror(page, sets, new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const first = Number(await current.getAttribute('data-set-id'))
    const second = sets.find((x) => x.id !== first)!
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    // 真的失焦（不是只发一个 blur 事件）：电台自动由真实的 blur 接手。
    await moveFocusAway(page)
    await expect(page.getByTestId('radio-auto-hint')).toBeVisible()
    const results = page.getByTestId('results')
    await expect(results).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results-next-roam-countdown')).toBeVisible()
    await expect(results).toHaveCount(0, { timeout: 15_000 })
    expect(await focusProbe(page), '倒数走完开下一局时窗口仍然失焦').toEqual({ focused: false, hidden: false })
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    await expect(page.getByTestId('radio-auto-hint')).toBeVisible({ timeout: 10_000 })
    await expect(results).toBeVisible({ timeout: 30_000 })
    await expect(results).toContainText(second.title)
    await expect(page.getByTestId('results-radio-run')).toHaveText('电台 · 自动')
    expect(await focusProbe(page)).toEqual({ focused: false, hidden: false })
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // #134 对照：同样失焦时，手打开的漫游一局（输入归玩家）过渡屏照旧等焦点（官方 `PlayerLoader.cs:95`、`:137`），停在「加载已暂停」；回到焦点就放行。
  test('#134 窗口失焦时手打开局：过渡屏停在「加载已暂停」，回到焦点才放行', { tag: '@gpu' }, async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const set = ROAM_AUTO_SETS[0]!
    const fake = await installFakeMirror(page, [set], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    await expect(page.getByTestId('roam-card')).toHaveAttribute('data-set-id', String(set.id), { timeout: 20_000 })
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    const other = await moveFocusAway(page)
    const loader = page.getByTestId('player-loader')
    await expect(loader).toHaveAttribute('data-loader-assembled', 'true', { timeout: 30_000 })
    await expect(loader).toHaveAttribute('data-blocked', 'true', { timeout: 10_000 })
    // 停留时长（1800 ms + 卡片）与去抖早已走完，仍在等。
    await page.waitForTimeout(4000)
    await expect(loader).toHaveAttribute('data-loader-phase', 'waiting')
    await expect(loader).toHaveAttribute('data-blocked', 'true')
    expect(await focusProbe(page)).toEqual({ focused: false, hidden: false })
    await other.close()
    await page.bringToFront()
    await expect.poll(() => focusProbe(page)).toEqual({ focused: true, hidden: false })
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 15_000 })
    await expect(page.getByTestId('radio-auto-hint'), '手打局电台自动关着').toHaveCount(0)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // 窗口失焦才交给电台自动：页面里的元素失焦（捕获阶段在 window 上也收得到）不算。按钮有焦点时点舞台，焦点从按钮挪走、窗口仍有焦点：
  // 仍是真人（提示条不出现）；随后窗口真的失焦，照旧交给自动。
  test('#87 电台自动：页面内元素失焦不切自动，窗口真的失焦才切', { tag: '@gpu' }, async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const set = ROAM_AUTO_SETS[0]!
    const fake = await installFakeMirror(page, [set], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    await expect(page.getByTestId('roam-card')).toHaveAttribute('data-set-id', String(set.id), { timeout: 20_000 })
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    const gameplay = page.getByTestId('gameplay')
    await expect(gameplay).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    const hint = page.getByTestId('radio-auto-hint')
    await expect(hint, '手打局电台自动关着').toHaveCount(0)
    // 页面里一个有焦点的按钮（哪个按钮都一样：它失焦时 window 的捕获阶段都收得到）。
    expect(
      await page.evaluate(() => {
        const button = document.createElement('button')
        button.textContent = 'focus probe'
        button.style.cssText = 'position:fixed;left:0;top:0;opacity:0.01'
        document.body.appendChild(button)
        button.focus()
        return document.activeElement === button
      }),
    ).toBe(true)
    const box = (await gameplay.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    expect(await page.evaluate(() => document.activeElement?.nodeName), '焦点离开了按钮').not.toBe('BUTTON')
    await page.waitForTimeout(500)
    expect(await focusProbe(page), '窗口一直有焦点').toEqual({ focused: true, hidden: false })
    expect(await hint.count(), '元素失焦不切电台自动').toBe(0)
    await expect(gameplay).toHaveAttribute('data-play-state', 'playing')
    // 窗口真的失焦：交给自动。
    await moveFocusAway(page)
    await expect(hint).toBeVisible()
    await expect(gameplay).toHaveAttribute('data-play-state', 'playing')
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // #87 D4：倒数（或 Enter）开的下一张还在下载时离开结算页、自己在漫游台上开局：这一局是真人局，不沿用「下一局电台自动开着」。
  test('#87 电台自动打完、下一张还在下载时返回漫游台自己开局：开的是真人局', { tag: '@gpu' }, async ({ page, baseURL }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    const sets = [ROAM_AUTO_SETS[0]!, ROAM_AUTO_OSU_NEXT]
    const fake = await installFakeMirror(page, sets, new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    // 在播的这张上台就预下载：先停住所有下载，等它的请求到了只放它一个，紧接着再停住（下一张要等在播的这张下好才开始下，Q2），下一张就等在「准备中」。
    const firstHold = fake.holdDownloads()
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const firstId = Number(await current.getAttribute('data-set-id'))
    const second = sets.find((x) => x.id !== firstId)!
    await expect.poll(() => fake.pendingDownloads(), { timeout: 10_000 }).toBe(1)
    firstHold.release()
    const held = fake.holdDownloads()
    await expect(page.getByTestId('roam-start')).toBeEnabled({ timeout: 20_000 })
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect(page.getByTestId('radio-auto-hint')).toBeVisible()
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results-next-roam-countdown')).toBeVisible()
    // Enter：倒数在走，立即开下一张（电台自动开着）；下一张还没下好，等着。
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('results-next-roam')).toHaveAttribute('data-phase', 'waiting')
    // 不等了：返回漫游台，自己在台上按「开始游玩」（还是那张在下的；结算页的那一次 Next 还挂着）。
    // #120：刚打完的那一局是自动打完的，巡航记录不再列它，这里改从漫游台开局：判据相同（开局时屏幕不在结算页）。
    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('roam-stage')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('roam-card')).toHaveAttribute('data-set-id', String(second.id))
    await page.getByTestId('roam-start').click()
    held.release()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    await page.waitForTimeout(800)
    await expect(page.getByTestId('radio-auto-hint'), '从漫游台开的一局电台自动关着').toHaveCount(0)
    expect(errors).toEqual([])
  })

  // #87 Q10：调谐抽屉的「手打结算后自动下一首」打开：真人打完的一局，结算页也倒数；谱面末尾还在按的游玩键既不开也不停，倒数走完开下一张，下一局是真人局（电台自动关着）。
  test('#87 手打结算后自动下一首：游玩键不跳过结算页，倒数走完开下一张、电台自动关着', async ({ page, baseURL }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    await expect(page.getByTestId('roam-card')).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('roam-footer-tuning').click()
    const toggle = page.getByTestId('roam-auto-next-after-human')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('roam-footer-tuning').click()
    const firstTitle = (await page.getByTestId('roam-card').textContent()) ?? ''
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    // 一个圆没打（真人局），局终进结算页：倒数在走。
    const results = page.getByTestId('results')
    await expect(results).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('results-radio-run')).toHaveCount(0)
    const countdown = page.getByTestId('results-next-roam-countdown')
    await expect(countdown).toBeVisible()
    const shownAt = Date.now()
    // 还在连打：osu! 的游玩键 Z / X 不开下一张，也不停倒数。
    for (const key of ['z', 'x', 'z', 'x']) {
      await page.keyboard.press(key)
      await page.waitForTimeout(60)
    }
    await expect(results).toBeVisible()
    await expect(countdown).toBeVisible()
    // 倒数走完：开下一张，下一局电台自动关着。
    await expect(results).toHaveCount(0, { timeout: 15_000 })
    expect(Date.now() - shownAt, '倒数走了约 2.5 s 才离开').toBeGreaterThan(1500)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(800)
    await expect(page.getByTestId('radio-auto-hint'), '下一局电台自动关着').toHaveCount(0)
    expect(firstTitle.length).toBeGreaterThan(0)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // ---- #135：漫游台整曲播放中开始游玩，从电台当前位置接续 --------------------------------------------------------------------------
  // 谱面 `ROAM_RESUME_SET`：前段到 22 s 每 500 ms 一个圆，后段 30 / 40 / 52 s 三个。电台放整首（70 s），把点唱机拨到第 N 秒再按开始游玩。
  // 接续点 = 放行那一刻点唱机的时刻（过渡屏期间点唱机照常在放）；产品经测试钩子 `__owRoamResume` 报出接续点与放行、起播的时刻。
  type RoamResumeProbe = { atMs: number | null; releasedAtPerfMs: number | null; jukeboxAtReleaseMs: number | null; startedAtPerfMs: number }
  const roamResumeProbe = (page: Page): Promise<RoamResumeProbe | null> =>
    page.evaluate(() => (window as unknown as { __owRoamResume?: RoamResumeProbe }).__owRoamResume ?? null)

  /** 进漫游台，等电台放上 `ROAM_RESUME_SET` 的整首，把点唱机拨到 `seekMs`；返回拨到的时刻与拨的那一刻（`Date.now()`）。 */
  async function roamResumeStage(page: Page, seekMs: number): Promise<{ seekedAt: number }> {
    await enterRoamFromMainMenu(page)
    await expect(page.getByTestId('roam-card')).toHaveAttribute('data-set-id', String(ROAM_RESUME_SET.id), { timeout: 20_000 })
    // 等电台转正放整首（缓冲中点唱机显示的占位曲目也叫 `roam:<集合号>`、长度也是卡上的 70 s，要看台上的状态）。
    await expect(page.getByTestId('roam-air')).toHaveAttribute('data-kind', 'playing', { timeout: 20_000 })
    await expect.poll(async () => (await radioProbe(page)).currentId, { timeout: 20_000 }).toBe(`roam:${ROAM_RESUME_SET.id}`)
    await expect.poll(async () => (await radioProbe(page)).playing).toBe(true)
    await expect.poll(async () => (await radioProbe(page)).timeMs, { message: '整首在走' }).toBeGreaterThan(300)
    await page.evaluate((ms) => (window as unknown as { __owJukeboxProbe: { seekToMs: (ms: number) => void } }).__owJukeboxProbe.seekToMs(ms), seekMs)
    const seekedAt = Date.now()
    await expect.poll(async () => (await radioProbe(page)).timeMs).toBeGreaterThanOrEqual(seekMs)
    return { seekedAt }
  }

  /** 开局前装：在 gameplay 的 `data-play-state` 变成 `playing` 的那个同步回调里读游戏音轨时刻（MutationObserver 回调紧跟 DOM 变更，
   *  不隔 Playwright 往返；CI 软件渲染下一趟 `page.evaluate` 要 1–2 s，晚读会把「进游玩时的谱面时刻」读成进游玩之后的时刻）。 */
  const armPlayingCapture = (page: Page): Promise<void> =>
    page.evaluate(() => {
      const w = window as unknown as { __owGameplayTrackTimeMs?: () => number; __owPlayingCapture?: { trackMs: number | null } }
      const rec: { trackMs: number | null } = { trackMs: null }
      w.__owPlayingCapture = rec
      const check = (): void => {
        if (rec.trackMs !== null) return
        if (!document.querySelector('[data-testid="gameplay"][data-play-state="playing"]')) return
        rec.trackMs = w.__owGameplayTrackTimeMs ? w.__owGameplayTrackTimeMs() : -1
        obs.disconnect()
      }
      const obs = new MutationObserver(check)
      obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-play-state'] })
      check()
    })
  /** 取回 `armPlayingCapture` 在 `playing` 那一刻记下的音轨时刻。 */
  const resumeTrackTime = (page: Page): Promise<number> =>
    page.evaluate(() => {
      const rec = (window as unknown as { __owPlayingCapture?: { trackMs: number | null } }).__owPlayingCapture
      if (!rec || rec.trackMs === null) throw new Error('armPlayingCapture 没装，或 data-play-state 还没到 playing')
      return rec.trackMs
    })
  const resumeScore = (page: Page) =>
    page.evaluate(() => {
      const s = (window as unknown as { __owGameplayRuleset: () => { getScoreState(): { judgedCount: number; hasFailed: boolean; health: number; scoreResultCounts: ReadonlyMap<number, number> } } }).__owGameplayRuleset().getScoreState()
      return { judged: s.judgedCount, failed: s.hasFailed, health: s.health, misses: s.scoreResultCounts.get(1) ?? 0 }
    })
  type ScoreSample = { judged: number; failed: boolean; health: number; misses: number; trackMs: number }
  /** 开局前装：页面里每帧（rAF 回调，同步）读一次分数状态，`judgedCount` 或 Miss 数一变就记一条。追帧判完是哪一帧，就有哪一帧的血量，
   *  不用等测试这边隔着 Playwright 往返去读（那一趟在 CI 上 1–2 s，被动掉血已经又走了一截）。 */
  const armScoreSampler = (page: Page): Promise<void> =>
    page.evaluate(() => {
      type Hook = () => { getScoreState(): { judgedCount: number; hasFailed: boolean; health: number; scoreResultCounts: ReadonlyMap<number, number> } } | null
      const w = window as unknown as { __owGameplayRuleset?: Hook; __owGameplayTrackTimeMs?: () => number; __owScoreSamples?: ScoreSample[] }
      const samples: ScoreSample[] = []
      w.__owScoreSamples = samples
      let lastJudged = -1
      let lastMisses = -1
      const tick = (): void => {
        const s = w.__owGameplayRuleset?.()?.getScoreState()
        if (s) {
          const misses = s.scoreResultCounts.get(1) ?? 0
          if (s.judgedCount !== lastJudged || misses !== lastMisses) {
            lastJudged = s.judgedCount
            lastMisses = misses
            samples.push({ judged: s.judgedCount, failed: s.hasFailed, health: s.health, misses, trackMs: w.__owGameplayTrackTimeMs?.() ?? -1 })
          }
        }
        if (samples.length < 5000) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
  /** 取 `armScoreSampler` 记下的、`judgedCount` 第一次到 `minJudged` 那一帧的分数状态。 */
  async function resumeScoreWhenJudged(page: Page, minJudged: number, timeout: number): Promise<ScoreSample> {
    const handle = await page.waitForFunction(
      (min) => (window as unknown as { __owScoreSamples?: ScoreSample[] }).__owScoreSamples?.find((x) => x.judged >= min) ?? null,
      minJudged,
      { polling: 'raf', timeout },
    )
    const sample = await handle.jsonValue()
    if (!sample) throw new Error('追帧采样里没有 judgedCount 到 ' + minJudged + ' 的记录')
    return sample
  }

  /** 开局、等到 `playing`，读接续探针；谱面时刻取 `playing` 那一刻（见 `armPlayingCapture`）。 */
  async function startResumeRun(page: Page): Promise<{ probe: RoamResumeProbe; trackAtPlaying: number; startedWall: number }> {
    await armPlayingCapture(page)
    await armScoreSampler(page)
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    const trackAtPlaying = await resumeTrackTime(page)
    const startedWall = Date.now()
    const probe = await roamResumeProbe(page)
    expect(probe, '开局报了接续探针').not.toBeNull()
    return { probe: probe!, trackAtPlaying, startedWall }
  }

  test('#135 整曲放到第 N 秒开始游玩：从 N 接续、输入归自动、没有 Miss；按游玩键接手打完：结算页标「中段接续 · 不计成绩」，不进成绩库，巡航记录列出这一局', async ({ page, baseURL }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [ROAM_RESUME_SET], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    const SEEK_MS = 15_000
    const { seekedAt } = await roamResumeStage(page, SEEK_MS)
    // 开关缺省开。
    await page.getByTestId('roam-footer-tuning').click()
    await expect(page.getByTestId('roam-resume-from-radio')).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('roam-footer-tuning').click()
    const { probe, trackAtPlaying, startedWall } = await startResumeRun(page)
    test.info().annotations.push({ type: 'resume', description: JSON.stringify({ seekMs: SEEK_MS, wallSinceSeek: startedWall - seekedAt, trackAtPlaying, ...probe }) })
    // 接续点 = 放行那一刻点唱机的时刻：过渡屏期间点唱机照常放，所以落在 [拨到的时刻, 拨到的时刻 + 拨完到进游玩的墙钟时间]，再给 500 ms 读数往返的余量。
    expect(probe.atMs).not.toBeNull()
    expect(probe.atMs!).toBe(probe.jukeboxAtReleaseMs)
    expect(probe.atMs!).toBeGreaterThanOrEqual(SEEK_MS)
    expect(probe.atMs!).toBeLessThanOrEqual(SEEK_MS + (startedWall - seekedAt) + 500)
    // 进游玩后时钟在 N 附近：不早于 N，晚出的部分不超过放行到这次读数的墙钟时间（`startedAtPerfMs` 起）加 500 ms。
    expect(trackAtPlaying).toBeGreaterThanOrEqual(probe.atMs! - 50)
    expect(trackAtPlaying).toBeLessThanOrEqual(probe.atMs! + 1500)
    // 点唱机让出音轨：放行之后不再响（同一时刻只有游玩音轨在响）。
    expect((await radioProbe(page)).playing).toBe(false)
    // 输入归自动；接续点之前的物件由自动判定（追帧），没有 Miss、没掉血。
    const hint = page.getByTestId('radio-auto-hint')
    await expect(hint).toBeVisible()
    const before = ROAM_RESUME_OBJECT_TIMES.filter((t) => t <= probe.atMs!).length
    const caught = await resumeScoreWhenJudged(page, before, 5000)
    test.info().annotations.push({ type: 'caught-up', description: JSON.stringify({ before, ...caught }) })
    expect(caught.misses).toBe(0)
    expect(caught.failed).toBe(false)
    // 没掉血：只有 osu! 随时间的被动掉血（实测约 1e-4），没有 Miss 扣的那一截（HP 2 的一下 Miss 远大于 1%）。
    expect(caught.health).toBeGreaterThan(0.99)

    // 前段打完之后按游玩键接手（后段三个物件真人空过，HP 2 撑得住），这一局由人打完。
    await page.waitForFunction((t) => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs() >= t, 22_400, { polling: 'raf', timeout: 20_000 })
    expect((await resumeScore(page)).misses, '前段全由自动打中').toBe(0)
    await page.keyboard.press('z')
    await expect(hint).toHaveCount(0)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('results-resumed')).toHaveText('中段接续 · 不计成绩')
    await expect(page.getByTestId('results-radio-run')).toBeVisible()
    await expect(page.getByTestId('results-hero-plate')).toHaveAttribute('data-unranked', 'true')
    await page.waitForTimeout(1500)
    expect(await storedScoreTitles(page)).toEqual([])
    // 由人打完：本趟算一首、巡航记录列出。
    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('roam-stage')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('roam-footer-history')).toHaveText(/^\s*巡航记录\s*1\s*$/)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test('#135 开关关：整曲放到第 N 秒开始游玩照常从头开', async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [ROAM_RESUME_SET], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await roamResumeStage(page, 15_000)
    await page.getByTestId('roam-footer-tuning').click()
    const toggle = page.getByTestId('roam-resume-from-radio')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await page.getByTestId('roam-footer-tuning').click()
    const { probe, trackAtPlaying } = await startResumeRun(page)
    expect(probe.atMs).toBeNull()
    expect(trackAtPlaying).toBeLessThan(ROAM_RESUME_OBJECT_TIMES[0]!)
    await expect(page.getByTestId('radio-auto-hint')).toHaveCount(0)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test('#135 离最后一个物件不足 30 s：照常从头开', async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [ROAM_RESUME_SET], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await roamResumeStage(page, 23_000)
    const { probe, trackAtPlaying } = await startResumeRun(page)
    test.info().annotations.push({ type: 'near-end', description: JSON.stringify({ trackAtPlaying, ...probe }) })
    expect(probe.jukeboxAtReleaseMs!).toBeGreaterThan(ROAM_RESUME_OBJECT_TIMES.at(-1)! - 30_000)
    expect(probe.atMs).toBeNull()
    expect(trackAtPlaying).toBeLessThan(ROAM_RESUME_OBJECT_TIMES[0]!)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test('#135 试听态（还在缓冲，官方试听顶着）按开始游玩：下好之后照常从头开', async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [ROAM_RESUME_SET], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    const held = fake.holdDownloads()
    await enterRoamFromMainMenu(page)
    await expect(page.getByTestId('roam-card')).toHaveAttribute('data-set-id', String(ROAM_RESUME_SET.id), { timeout: 20_000 })
    const air = page.getByTestId('roam-air')
    await expect(air).toHaveAttribute('data-kind', 'buffering', { timeout: 10_000 })
    await expect.poll(() => fake.ppyRequests.some((u) => u.includes(`/preview/${ROAM_RESUME_SET.id}`)), { message: '试听顶着' }).toBe(true)
    await page.waitForTimeout(2500) // 试听放过第一个物件的时刻
    await armPlayingCapture(page)
    await page.getByTestId('roam-start').click()
    held.release()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
    const trackAtPlaying = await resumeTrackTime(page)
    const probe = await roamResumeProbe(page)
    test.info().annotations.push({ type: 'preview', description: JSON.stringify({ trackAtPlaying, ...probe }) })
    expect(probe?.atMs ?? null).toBeNull()
    expect(trackAtPlaying).toBeLessThan(ROAM_RESUME_OBJECT_TIMES[0]!)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  // ---- #120：漫游台不跳版、巡航记录只列亲手打完的局、推荐跟着口味走、跨会话去重 --------------------------------------------------------------

  /** 设了 `OW_120_SHOT_DIR` 时存一张整页截图（视觉验证的终图），平时不截。 */
  async function shot120(page: Page, name: string): Promise<void> {
    const dir = process.env.OW_120_SHOT_DIR
    if (!dir) return
    mkdirSync(dir, { recursive: true })
    await page.screenshot({ path: join(dir, `${name}.png`) })
  }

  /** 台上信息块各元素的竖向位置与高度（像素）。 */
  const stageGeometry = (page: Page): Promise<Record<string, { y: number; h: number }>> =>
    page.evaluate(() => {
      const out: Record<string, { y: number; h: number }> = {}
      for (const id of ['roam-reason', 'roam-title', 'roam-stars', 'roam-metrics', 'roam-air-progress', 'roam-start', 'roam-another', 'roam-save-row']) {
        const el = document.querySelector(`[data-testid="${id}"]`)
        if (el === null) continue
        const r = el.getBoundingClientRect()
        out[id] = { y: r.top, h: r.height }
      }
      return out
    })

  test('#120 漫游台：在播的那张从缓冲到进缓存，标题、数值、按钮一个像素都不挪；缓冲时「保存到曲库」一行看不见、点不到、读屏跳过', async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, ROAM_FAKE_SETS, new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    const held = fake.holdDownloads()
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('roam-air')).toHaveAttribute('data-kind', 'buffering', { timeout: 10_000 })
    const row = page.getByTestId('roam-save-row')
    await expect(row).toHaveAttribute('data-state', 'none')
    await expect(row).toHaveAttribute('aria-hidden', 'true')
    await expect(row).toHaveCSS('visibility', 'hidden')
    await expect(page.getByTestId('roam-save')).toHaveCount(0)
    await page.waitForTimeout(500) // 换卡的淡入（400 ms）走完再量
    const buffering = await stageGeometry(page)
    await shot120(page, 'stage-buffering')

    held.release()
    await expect(page.getByTestId('roam-save')).toHaveAttribute('data-state', 'save', { timeout: 20_000 })
    await expect(row).not.toHaveAttribute('aria-hidden', 'true')
    const cached = await stageGeometry(page)
    await shot120(page, 'stage-cached')
    test.info().annotations.push({ type: 'geometry', description: JSON.stringify({ buffering, cached }) })
    expect(Object.keys(buffering).sort()).toEqual(Object.keys(cached).sort())
    expect(Object.keys(buffering)).toContain('roam-title')
    expect(cached, '缓冲 → 进缓存：每一块的 y 与高度都不变（0 px）').toEqual(buffering)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test('#120 巡航记录只列亲手打完的局：跳过的、Autoplay 自动打完的不列也不计数；人打完的一局列出、本趟记 1 首', async ({ page, baseURL }) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    const fake = await installFakeMirror(page, [...DEFAULT_FAKE_SETS, ...ROAM_FAKE_SETS], new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await enterRoamFromMainMenu(page)
    const stage = page.getByTestId('roam-stage')
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    const titleOf = (id: number): string => ROAM_FAKE_SETS.find((r) => r.id === id)!.title

    // 跳过一张。
    const skipped = Number(await current.getAttribute('data-set-id'))
    await page.getByTestId('roam-another').click()
    await expect(current).not.toHaveAttribute('data-set-id', String(skipped))

    // 人打完一局（一个圆没打，局终进结算页）。
    const handPlayed = Number(await current.getAttribute('data-set-id'))
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 45_000 })
    await page.getByTestId('results-back').click()
    await expect(stage).toBeVisible({ timeout: 10_000 })

    // Autoplay 开一局（漫游里 AT = 电台自动开着的实况局，结束时自动在手）：结算页倒数，点一下取消，返回。
    await page.getByTestId('roam-footer-mods').click()
    await page.getByTestId('roam-mod-at').click()
    await page.getByTestId('roam-footer-mods').click()
    await expect(page.getByTestId('roam-footer-mods-summary')).toContainText('AT')
    const autoPlayed = Number(await current.getAttribute('data-set-id'))
    expect([skipped, handPlayed]).not.toContain(autoPlayed)
    await page.getByTestId('roam-start').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 45_000 })
    await expect(page.getByTestId('results')).toContainText(titleOf(autoPlayed))
    await expect(page.getByTestId('results-next-roam-countdown')).toBeVisible()
    await page.getByTestId('results-title').click()
    await expect(page.getByTestId('results-next-roam-countdown')).toHaveCount(0)
    await page.getByTestId('results-back').click()
    await expect(stage).toBeVisible({ timeout: 10_000 })

    // 角标、状态条都只数人打完的那一局；巡航记录只列它。
    await expect(page.getByTestId('roam-footer-history')).toHaveText(/^\s*巡航记录\s*1\s*$/)
    await expect(page.getByTestId('roam-trip')).toContainText('本趟 1 首')
    await page.getByTestId('roam-footer-mods').click()
    await page.getByTestId('roam-mods-clear').click()
    await page.getByTestId('roam-footer-mods').click()
    await page.getByTestId('roam-footer-history').click()
    const rows = page.getByTestId('roam-history-row')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toHaveAttribute('data-outcome', 'played')
    await expect(rows.first()).toContainText(titleOf(handPlayed))
    await page.waitForTimeout(400) // 抽屉滑入走完
    await shot120(page, 'history-mixed-session')
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test.describe('#199 漫游只用本地谱面库（谱面来源：仅本地）', () => {
    test.use({
      storageState: async ({ baseURL }, use) => {
        if (!baseURL) throw new Error('需要配置里的 use.baseURL')
        const filters = { ...DEFAULT_ROAM_FILTERS, source: 'local' as const, stars: [0, null] as const, autoStars: false }
        await use(firstRunDismissedStorage(new URL(baseURL).origin, { [SETTINGS_SCHEMA.roamFilters.key]: filters }))
      },
    })

    /** 库里的两集：有在线集合号与难度号（漫游按它们认），带一张背景图（舞台封面用本地背景，不联网）。 */
    const LOCAL_SETS = [
      { setId: 932001, beatmapId: 9320011, title: 'Local Roam Alpha', audioSeconds: 40 },
      { setId: 932002, beatmapId: 9320021, title: 'Local Roam Bravo', audioSeconds: 41 },
    ] as const
    const localOsz = (s: (typeof LOCAL_SETS)[number]): Buffer => {
      const osu = buildMenuTestOsu({ setId: s.setId, beatmapId: s.beatmapId, title: s.title, version: 'Normal', previewTimeMs: 0, lastObjectTimeMs: 1500 }).replace('[TimingPoints]', '[Events]\n0,0,"bg.png",0,0\n\n[TimingPoints]')
      return Buffer.from(zipSync({ 'audio.wav': toneWav(s.audioSeconds), 'local.osu': new TextEncoder().encode(osu), 'bg.png': buildSolidColorPng(32, 18, [40, 90, 140]) }))
    }

    test('#199 @core 仅本地：卡片来自谱面库、不下载直接放整曲，换下一张也是库里的；进漫游之后一个网络请求都没有（含台上封面）；回主菜单再进选歌页，那首接着放、选中的就是它', async ({ page, baseURL }) => {
      test.setTimeout(120_000)
      const errors = collectPageErrors(page)
      const origin = new URL(baseURL!).origin
      const fake = await installFakeMirror(page, ROAM_FAKE_SETS, origin)
      await gotoSongSelect(page)
      await page.getByTestId('osz-file-input').setInputFiles(LOCAL_SETS.map((s) => ({ name: `local-roam-${s.setId}.osz`, mimeType: 'application/octet-stream', buffer: localOsz(s) })))
      await expect(page.getByTestId('beatmap-set')).toHaveCount(LOCAL_SETS.length, { timeout: 15_000 })
      await goToMenu(page)

      // 从进漫游起记下一切不是本站的请求（镜像、官方封面与试听、封面回退、中转都算）。
      const external: string[] = []
      page.on('request', (r) => {
        const url = r.url()
        if (!url.startsWith(origin) && !url.startsWith('data:') && !url.startsWith('blob:')) external.push(url)
      })
      const counts = () => ({ mirror: fake.mirrorRequests.length, ppy: fake.ppyRequests.length, fallbackCover: fake.fallbackCoverRequests.length, stray: fake.strayRequests.length })
      const before = counts()

      await enterRoamFromMainMenu(page)
      const current = page.getByTestId('roam-card')
      await expect(current).toBeVisible({ timeout: 20_000 })
      const ids: readonly number[] = LOCAL_SETS.map((s) => s.setId)
      const first = Number(await current.getAttribute('data-set-id'))
      expect(ids, '台上是库里的一集').toContain(first)
      await expect(page.getByTestId('roam-air')).not.toHaveAttribute('data-kind', 'buffering')
      await expect.poll(async () => (await radioProbe(page)).currentId, { message: '不下载，直接放整曲', timeout: 15_000 }).toBe(`roam:${first}`)
      await expect.poll(async () => (await radioProbe(page)).playing).toBe(true)
      expect((await radioProbe(page)).lengthMs, '整曲（不是试听片段）').toBeGreaterThan(35_000)

      await page.getByTestId('roam-footer-tuning').click()
      await expect(page.getByTestId('roam-source-local')).toHaveAttribute('aria-checked', 'true')
      await expect(page.getByTestId('roam-source-online')).toHaveAttribute('aria-checked', 'false')
      await page.getByTestId('roam-footer-tuning').click()

      await page.keyboard.press('ArrowRight')
      await expect(current).not.toHaveAttribute('data-set-id', String(first))
      const second = Number(await current.getAttribute('data-set-id'))
      expect(ids, '下一张也是库里的').toContain(second)
      await expect.poll(async () => (await radioProbe(page)).currentId, { timeout: 15_000 }).toBe(`roam:${second}`)

      // 回主菜单再进选歌页：那首接着放（同一条音轨、位置往前走、没有第二条音轨淡入），选歌页选中的就是它。
      await page.getByTestId('roam-back').click()
      await expect(page.getByTestId('main-menu')).toBeVisible()
      await expect.poll(async () => (await lanes(page)).map((l) => [l.role, l.paused]), { message: '换下一张的交叉淡化走完，只剩一条音轨在响' }).toEqual([['current', false]])
      const atMenu = await lanes(page)
      await startLaneSampler(page)
      await enterSoloFromMainMenu(page)
      await expect(page.getByTestId('song-select')).toBeVisible()
      const secondTitle = LOCAL_SETS.find((s) => s.setId === second)!.title
      await expect(page.locator('[data-testid="beatmap-set"][aria-expanded="true"]'), '选歌页选中的是在放的那集').toContainText(secondTitle)
      await page.waitForTimeout(800)
      const samples = await stopLaneSampler(page)
      test.info().annotations.push({ type: 'menu-to-select', description: JSON.stringify({ atMenu, last: samples.at(-1) }) })
      for (const s of samples) expect(s.lanes.map((l) => [l.role, l.trackId, l.paused]), '一直是同一条音轨在响，没换、没停').toEqual([['current', atMenu[0]!.trackId, false]])
      expect(samples.at(-1)!.lanes[0]!.timeMs, '位置接着往前走，没有重头').toBeGreaterThan(atMenu[0]!.timeMs)

      // 本地来源的卡，台上封面只用本地背景（`roamStageModel.ts` 的 `stageCoverCandidates`），镜像搜索、下载、官方封面与试听、中转、封面回退一个都不许有。
      expect(external, '仅本地：进漫游之后一个网络请求都没有').toEqual([])
      expect({ ...counts(), fallbackCover: before.fallbackCover }).toEqual(before)
      expect(fake.strayRequests).toEqual([])
      expect(errors).toEqual([])
    })
  })

  test.describe('#120 推荐跟着本会话与历史走（探索度 0：排序只看分数）', () => {
    test.use({
      storageState: async ({ baseURL }, use) => {
        if (!baseURL) throw new Error('需要配置里的 use.baseURL')
        const state: SeededStorageState = firstRunDismissedStorage(new URL(baseURL).origin, { [SETTINGS_SCHEMA.roamFilters.key]: { ...DEFAULT_ROAM_FILTERS, exploration: 0 } })
        await use(state)
      },
    })

    /** 两位谱师各四张，星级都是 4（缺省 3–5 星的正中，分数全并列，按池里的顺序排）。 */
    const TASTE_SETS: readonly FakeSet[] = Array.from({ length: 8 }, (_, i) => {
      const mapper = i < 4 ? 'taste_alpha' : 'taste_bravo'
      return {
        id: 950001 + i,
        title: `Taste Fixture ${mapper.slice(6)} ${(i % 4) + 1}`,
        artist: 'Taste Artist',
        creator: mapper,
        ranked: 1,
        video: false,
        difficulties: [{ version: `Taste ${i + 1}`, mode: 0, stars: 4 }],
        roam: { lengthSec: 90, year: 2020, stats: { ar: 8, accuracy: 7, drain: 5 } },
      }
    })
    const mapperOf = (id: number): string => TASTE_SETS.find((x) => x.id === id)?.creator ?? `<unknown ${id}>`

    test('#120 连跳同一位谱师的两张：台上换到另一位谱师（不学的话还是同一位），「下一首」也是另一位', async ({ page, baseURL }) => {
      test.setTimeout(90_000)
      const errors = collectPageErrors(page)
      const fake = await installFakeMirror(page, TASTE_SETS, new URL(baseURL!).origin)
      await gotoMainMenuInitial(page)
      await enterRoamFromMainMenu(page)
      const current = page.getByTestId('roam-card')
      await expect(current).toBeVisible({ timeout: 20_000 })
      const seen: number[] = [Number(await current.getAttribute('data-set-id'))]
      // 分数并列时按池里的顺序：同一位谱师的四张挨在一起，先上台的那位（记作 M）占满列表前四张。
      const first = mapperOf(seen[0]!)
      const other = first === 'taste_alpha' ? 'taste_bravo' : 'taste_alpha'
      // 连跳两张 M（第二张在跳第一张时已经是下一张、在预下载，钉住不换）。
      for (let i = 0; i < 2; i++) {
        await page.keyboard.press('ArrowRight')
        await expect(current).not.toHaveAttribute('data-set-id', String(seen.at(-1)))
        seen.push(Number(await current.getAttribute('data-set-id')))
      }
      test.info().annotations.push({ type: 'on-air', description: seen.map((id) => `${id}:${mapperOf(id)}`).join(' ') })
      expect(mapperOf(seen[1]!), '跳第一张时的下一张（已钉住）照旧上台').toBe(first)
      expect(mapperOf(seen[2]!), '跳过两张 M 之后，台上换成另一位（不学时是第三张 M）').toBe(other)
      await expect(page.getByTestId('roam-next')).toContainText(other.slice(6))
      expect(fake.strayRequests).toEqual([])
      expect(errors).toEqual([])
    })

    test('#120 跨会话去重：跳过的两张在刷新、会话快照丢失之后再开漫游，排在没给过的之后', async ({ page, baseURL }) => {
      test.setTimeout(90_000)
      const errors = collectPageErrors(page)
      const fake = await installFakeMirror(page, ROAM_FAKE_SETS, new URL(baseURL!).origin)
      await gotoMainMenuInitial(page)
      await enterRoamFromMainMenu(page)
      const current = page.getByTestId('roam-card')
      await expect(current).toBeVisible({ timeout: 20_000 })
      const skipped: number[] = []
      for (let i = 0; i < 2; i++) {
        const id = Number(await current.getAttribute('data-set-id'))
        skipped.push(id)
        await page.getByTestId('roam-another').click()
        await expect(current).not.toHaveAttribute('data-set-id', String(id))
      }
      // 历史已经落盘（跳过时写），再离开。
      await page.getByTestId('roam-back').click()
      await expect(page.getByTestId('main-menu')).toBeVisible()
      // 新的会话：刷新页面，再把会话快照整库删掉（快照只是方便，丢了也该靠历史去重）。
      await page.reload()
      await page.evaluate(
        () =>
          new Promise<void>((resolve, reject) => {
            const req = indexedDB.deleteDatabase('osu-web-roam-session')
            req.onsuccess = () => resolve()
            req.onerror = () => reject(req.error)
            req.onblocked = () => resolve()
          }),
      )
      await gotoMainMenuInitial(page)
      await enterRoamFromMainMenu(page)
      await expect(current).toBeVisible({ timeout: 20_000 })
      const after: number[] = []
      for (let i = 0; i < 4; i++) {
        const id = Number(await current.getAttribute('data-set-id'))
        after.push(id)
        if (i === 3) break
        await page.getByTestId('roam-another').click()
        await expect(current).not.toHaveAttribute('data-set-id', String(id))
      }
      test.info().annotations.push({ type: 'sequence', description: JSON.stringify({ skipped, after }) })
      for (const id of after) expect(skipped, `新会话的前四张（${after.join(', ')}）都不是上一会话跳过的（${skipped.join(', ')}）`).not.toContain(id)
      expect(fake.strayRequests).toEqual([])
      expect(errors).toEqual([])
    })
  })
})

// ---- #133：登录 osu! 账号时搜索走官方 `beatmapsets/search`。全部用路由桩：`/api/osu/*`（同源中转）与假镜像，不碰真实的 osu!。----

/** 官方搜索第一页的 30 个合成集合（不在镜像的缺省结果里：镜像里它们是 graveyard，有排行榜的筛选搜不到），第二页 3 个。下载仍由假镜像按集合号供。 */
const OFFICIAL_SETS: readonly FakeSet[] = Array.from({ length: 33 }, (_, i) => ({
  id: 960001 + i,
  title: `Official Fixture ${String(i + 1).padStart(2, '0')}`,
  artist: 'Official Artist',
  creator: 'official_mapper',
  ranked: -2,
  video: false,
  difficulties: [{ version: 'Normal', mode: 0, stars: 2 + (i % 5) * 0.5 }],
}))
const OFFICIAL_CURSOR = { approved_date: 1700000000000, id: 960030 }

interface RelayStub {
  /** 收到的 `beatmapsets/search` 请求（路径 + 查询原文）。 */
  readonly searches: URL[]
  /** 其余发往中转的请求路径。 */
  readonly other: string[]
  /** 搜索请求带的 Authorization。 */
  readonly auth: (string | null)[]
}

/** 同源中转的路由桩：状态「已启用」，`me` 给合成玩家；搜索按游标分两页回 `OFFICIAL_SETS`（字段照 `SearchBeatmapSetsResponse.cs`），`searchStatus` 不是 200 时整个失败。 */
async function installRelayStub(page: Page, opts: { searchStatus?: number; body?: (url: URL) => unknown } = {}): Promise<RelayStub> {
  const stub: RelayStub = { searches: [], other: [], auth: [] }
  await page.route('**/api/osu/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/osu/status') return route.fulfill({ json: { enabled: true, clientId: '4242' } })
    if (url.pathname === '/api/osu/v2/me') return route.fulfill({ json: { id: 7, username: 'StubPlayer', avatar_url: null, statistics: { global_rank: 1234 }, is_supporter: false } })
    if (url.pathname === '/api/osu/v2/beatmapsets/search') {
      stub.searches.push(url)
      stub.auth.push(route.request().headers()['authorization'] ?? null)
      if (opts.searchStatus !== undefined && opts.searchStatus !== 200) return route.fulfill({ status: opts.searchStatus, json: { error: 'busy' } })
      if (opts.body) return route.fulfill({ json: opts.body(url) })
      const second = url.searchParams.get('cursor[id]') === String(OFFICIAL_CURSOR.id)
      const page1 = OFFICIAL_SETS.slice(0, 30)
      const page2 = OFFICIAL_SETS.slice(30)
      return route.fulfill({ json: { beatmapsets: (second ? page2 : page1).map((set) => ({ ...officialApiSet(set), status: 'ranked' })), cursor: second ? null : OFFICIAL_CURSOR, total: OFFICIAL_SETS.length } })
    }
    stub.other.push(url.pathname)
    // 漫游画像会拉官方 Best（#50 D2）：给空列表，画像照旧只用本地成绩。
    if (url.pathname === '/api/osu/v2/users/7/scores/best') return route.fulfill({ json: [] })
    return route.fulfill({ status: 404, json: { error: 'not_found' } })
  })
  return stub
}

/** 往账号库写一份已登录的会话（令牌与资料，同 `osuAccount.ts` 的存储形状）。要先打开过本站页面。 */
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

/** 进选歌页、等账号状态定下来（工具栏用户按钮的 `data-phase`）。`signedIn` 时先写会话再刷新。 */
async function setupAccount(page: Page, baseURL: string | undefined, sets: readonly FakeSet[], phase: 'signedIn' | 'signedOut'): Promise<FakeMirror> {
  const fake = await installFakeMirror(page, sets, new URL(baseURL!).origin)
  await gotoSongSelect(page)
  if (phase === 'signedIn') {
    await seedSignedIn(page)
    await gotoSongSelect(page)
  }
  await revealToolbar(page)
  await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', phase)
  return fake
}

const mirrorSearches = (fake: FakeMirror) => fake.mirrorRequests.filter((r) => isSearch(r.url) || r.host === 'api.sayobot.cn')

test.describe('#133 官方搜索（路由桩）', () => {
  test('已登录自动：搜索打到中转的 beatmapsets/search、列表显示官方结果、提示条写官方；翻页带游标；下拉框有官方、下载源没有；下载仍打镜像', async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const relay = await installRelayStub(page)
    const fake = await setupAccount(page, baseURL, [...DEFAULT_FAKE_SETS, ...OFFICIAL_SETS], 'signedIn')
    await openListing(page)

    await expect(page.getByTestId('listing-card')).toHaveCount(30)
    // 出现 30 张后立刻拉到底（落在 500 ms 冷却里）：之后不会再有 scroll 事件，翻页要靠冷却到期时的重判。
    // 翻页：第二个请求带上响应里的游标（`cursor[<键>]`），不带偏移；第二页 3 张接在后面，游标为 null 之后不再翻。
    const scroller = page.getByTestId('listing-scroll')
    await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight))
    await expect(page.getByTestId('listing-card')).toHaveCount(33)
    await expect(card(page, 960001)).toContainText('Official Fixture 01')
    await expect(card(page, 960001).getByTestId('listing-status')).toHaveText(zhListing['listing.status.ranked'])
    expect(mirrorSearches(fake)).toEqual([])
    expect(relay.searches).toHaveLength(2)
    const first = relay.searches[0]!.searchParams
    expect([...first.entries()]).toEqual([
      ['q', ''],
      ['s', 'leaderboard'],
      ['sort', 'ranked_desc'],
      ['nsfw', 'false'],
    ])
    expect(relay.auth[0]).toBe('Bearer acc-e2e')
    await expect(page.getByTestId('listing-notice')).toContainText(zhListing['listing.search_official_auto'])

    const second = relay.searches[1]!.searchParams
    expect(second.get('cursor[approved_date]')).toBe('1700000000000')
    expect(second.get('cursor[id]')).toBe('960030')
    expect(second.has('offset')).toBe(false)
    await page.waitForTimeout(700)
    await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight))
    await page.waitForTimeout(700)
    expect(relay.searches).toHaveLength(2)

    // 下拉框：浏览源多一个「osu!（官方）」，下载源没有。
    const browse = page.getByTestId('listing-mirror-select')
    await browse.click()
    await expect(page.getByTestId('listing-mirror-select-option-official')).toBeVisible()
    await page.keyboard.press('Escape')
    const download = page.getByTestId('listing-download-mirror-select')
    await download.click()
    await expect(page.getByTestId('listing-download-mirror-select-option-mino')).toBeVisible()
    await expect(page.getByTestId('listing-download-mirror-select-option-official')).toHaveCount(0)
    await page.keyboard.press('Escape')

    // 在官方结果上点下载：请求打到镜像，不打到中转。
    await scroller.evaluate((el) => (el.scrollTop = 0))
    await card(page, 960001).getByTestId('listing-download').click()
    await reopenListing(page)
    await expect(card(page, 960001)).toHaveAttribute('data-state', 'local', { timeout: 20_000 })
    expect(downloadedSets(fake)).toEqual([960001])
    expect(relay.other.filter((p) => p.includes('download'))).toEqual([])
    expect(relay.searches.every((u) => u.pathname === '/api/osu/v2/beatmapsets/search')).toBe(true)
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })

  test('已登录自动：官方 503 → 回退镜像并显示镜像结果，明说官方没响应', async ({ page, baseURL }) => {
    const errors = collectPageErrors(page)
    const relay = await installRelayStub(page, { searchStatus: 503 })
    const fake = await setupAccount(page, baseURL, [...DEFAULT_FAKE_SETS, ...OFFICIAL_SETS], 'signedIn')
    await openListing(page)
    await expect(page.getByTestId('listing-card')).toHaveCount(2)
    await expect(card(page, 900001)).toBeVisible()
    await expect(card(page, 960001)).toHaveCount(0)
    expect(relay.searches).toHaveLength(1)
    expect(mirrorSearches(fake)).toHaveLength(1)
    await expect(page.getByTestId('listing-switched')).toContainText('osu!')
    // 提示条照实写此刻在用的镜像（官方失败之后）。
    await expect(page.getByTestId('listing-notice')).toContainText(LABEL[fake.hostsOf('search')[0]!]!)
    expect(fake.strayRequests).toEqual([])
    expect(errors.filter((e) => !/503/.test(e))).toEqual([])
  })

  test('未登录自动（中转启用）：不发官方请求，直接镜像链', async ({ page, baseURL }) => {
    const errors = collectPageErrors(page)
    const relay = await installRelayStub(page)
    const fake = await setupAccount(page, baseURL, DEFAULT_FAKE_SETS, 'signedOut')
    await openListing(page)
    await expect(page.getByTestId('listing-card')).toHaveCount(2)
    expect(relay.searches).toEqual([])
    expect(mirrorSearches(fake)).toHaveLength(1)
    await expect(page.getByTestId('listing-notice')).toContainText(LABEL[fake.hostsOf('search')[0]!]!)
    expect(errors).toEqual([])
  })

  test('锁定官方、未登录：结果区是登录占位，不发镜像请求也不发官方请求；点它打开登录浮层', async ({ page, baseURL }) => {
    const errors = collectPageErrors(page)
    const relay = await installRelayStub(page)
    const fake = await setupAccount(page, baseURL, DEFAULT_FAKE_SETS, 'signedOut')
    await openListing(page)
    await expect(page.getByTestId('listing-card')).toHaveCount(2)
    const before = mirrorSearches(fake).length
    await selectOption(page.getByTestId('listing-mirror-select'), 'official')
    await expect(page.getByTestId('listing-sign-in')).toBeVisible()
    await expect(page.getByTestId('listing-sign-in')).toContainText(zhListing['listing.sign_in_required'])
    await expect(page.getByTestId('listing-card')).toHaveCount(0)
    await expect(page.getByTestId('listing-empty')).toHaveCount(0)
    await expect(page.getByTestId('listing-notice')).toContainText(zhListing['listing.search_official_only'])
    await page.waitForTimeout(500)
    expect(mirrorSearches(fake)).toHaveLength(before)
    expect(relay.searches).toEqual([])
    // 换筛选也一样：不偷偷走镜像。
    await page.getByTestId('listing-status-any').click()
    await page.waitForTimeout(400)
    expect(mirrorSearches(fake)).toHaveLength(before)
    await page.getByTestId('listing-sign-in').click()
    await expect(page.getByTestId('login-overlay')).toBeVisible()
    expect(relay.searches).toEqual([])
    expect(errors).toEqual([])
  })

  test('中转未启用（纯静态托管）：浏览源下拉框没有官方选项', async ({ page, baseURL }) => {
    const errors = collectPageErrors(page)
    // 不拦 `/api/osu/*`：探测拿到构建里的静态 `{"enabled":false}`。
    await installFakeMirror(page, DEFAULT_FAKE_SETS, new URL(baseURL!).origin)
    await gotoSongSelect(page)
    await openListing(page)
    await expect(page.getByTestId('listing-card')).toHaveCount(2)
    await page.getByTestId('listing-mirror-select').click()
    await expect(page.getByTestId('listing-mirror-select-option-mino')).toBeVisible()
    await expect(page.getByTestId('listing-mirror-select-option-official')).toHaveCount(0)
    await page.keyboard.press('Escape')
    expect(errors).toEqual([])
  })

  test('漫游：已登录时从官方源拿候选（q 里是官方过滤语法），不发镜像搜索；下载仍打镜像', async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    const relay = await installRelayStub(page, { body: () => ({ beatmapsets: ROAM_FAKE_SETS.map(officialApiSet), cursor: null, total: ROAM_FAKE_SETS.length }) })
    const fake = await installFakeMirror(page, ROAM_FAKE_SETS, new URL(baseURL!).origin)
    await gotoMainMenuInitial(page)
    await seedSignedIn(page)
    await gotoMainMenuInitial(page)
    await revealToolbar(page)
    await expect(page.getByTestId('toolbar-user')).toHaveAttribute('data-phase', 'signedIn')
    await enterRoamFromMainMenu(page)
    const current = page.getByTestId('roam-card')
    await expect(current).toBeVisible({ timeout: 20_000 })
    expect(ROAM_FAKE_SETS.map((r) => r.id)).toContain(Number(await current.getAttribute('data-set-id')))
    expect(relay.searches.length).toBeGreaterThan(0)
    const q = relay.searches[0]!.searchParams
    // 缺省过滤：3–5 星、时长不限（下限 0 不写）。
    expect(q.get('q')).toBe('stars>=3 stars<=5')
    expect(q.get('m')).toBe('0')
    expect(q.get('s')).toBe(DEFAULT_ROAM_FILTERS.category)
    expect(mirrorSearches(fake)).toEqual([])
    // 上台的那张由镜像预下载（下载不经中转）。
    await expect.poll(() => downloadedSets(fake).length, { timeout: 10_000 }).toBeGreaterThan(0)
    expect(relay.other.filter((p) => p.includes('download'))).toEqual([])
    // 调谐抽屉底部的说明写官方搜索。
    await page.getByTestId('roam-footer-tuning').click()
    await expect(page.getByTestId('roam-stage')).toContainText(zhListing['listing.search_official_auto'])
    expect(fake.strayRequests).toEqual([])
    expect(errors).toEqual([])
  })
})

test.describe('#122 旧设置迁移：只存过一个镜像设置（拆分之前）', () => {
  test.use({
    storageState: async ({ baseURL }, use) => {
      if (!baseURL) throw new Error('需要配置里的 use.baseURL')
      const state: SeededStorageState = firstRunDismissedStorage(new URL(baseURL).origin, { [SETTINGS_SCHEMA.listingMirror.key]: 'mino' })
      await use(state)
    },
  })

  test('锁了 Mino 的老用户：浏览、下载都仍锁 Mino；之后改浏览源不连带下载源', async ({ page, baseURL }) => {
    const fake = await setup(page, baseURL)
    await openListing(page)
    await expect(card(page, 900001)).toBeVisible()
    expect(fake.hostsOf('search')).toEqual(['catboy.best'])
    await expect(page.getByTestId('listing-mirror-select')).toContainText('Mino')
    await expect(page.getByTestId('listing-download-mirror-select')).toContainText('Mino')

    // 锁定的下载源失败不换。503 是瞬时失败：卡片写着正在重试，退避 2 s 之后再问同一个镜像（#199），这一次成功。
    fake.failOnce('catboy.best', 'http503')
    await card(page, 900001).getByTestId('listing-download').click()
    await expect(card(page, 900001).getByTestId('listing-card-message')).toContainText(/Retrying|重试/)
    await expect.poll(() => fake.hostsOf('download')).toEqual(['catboy.best', 'catboy.best'])

    await selectOption(page.getByTestId('listing-mirror-select'), 'osudirect')
    await expect.poll(() => fake.hostsOf('search').at(-1)).toBe('osu.direct')
    await expect(page.getByTestId('listing-download-mirror-select')).toContainText('Mino')
    await card(page, 900002).getByTestId('listing-download').click()
    await reopenListing(page)
    await expect(card(page, 900002)).toHaveAttribute('data-state', 'local')
    expect(fake.hostsOf('download')).toEqual(['catboy.best', 'catboy.best', 'catboy.best'])
    expect(fake.strayRequests).toEqual([])
  })
})
