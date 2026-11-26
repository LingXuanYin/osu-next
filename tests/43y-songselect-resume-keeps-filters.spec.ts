// 43y（DEBTS D347）：从游玩、结算回到选歌页时，搜索与筛选照官方保留。
//
// 官方（`pinned-b11b274d`）：
//   - `SongSelect.cs:691-698` `OnSuspending`、`:671-689` `OnResuming`：游玩时选歌页只是被盖住，回来时同一个实例恢复、不碰筛选控件，搜索文字与筛选原样还在；
//     从主菜单进来每次都是新实例（`MainMenu.cs:486`），搜索文字从空开始；
//   - `OsuConfigManager.cs:48-53`：排序与分组存在设置里（本站 34d 已做），进入与恢复两种到达方式都从设置读；
//   - `SongSelect.cs:908-927`：没有结果占位只在隐藏变显示时压低音乐；回来时实例没重建，占位还显示着，不会再压一次。
//
// 走真实用户流程：搜索框打字、下拉选择、右键菜单里收藏、点选中的难度面板（= 开始）进游玩、Esc → 退出；回到选歌页之后读 DOM（控件的值、列表里集合的顺序与个数、分组标题个数）。
// 不加通往游玩屏的测试专用捷径。读音乐压低用产品已有的只读钩子 `__owMusicDuckState`（`tests/helpers/musicDuck28b.ts`）。
//
// 拔线：这份 spec 是单测之外唯一能证明接线的地方（组件卸载时记下、挂载时读回、占位初值用离开前的）。
// 先红：本票实现方在这一层没有另起浏览器跑「去掉恢复」的副本（leader 2026-11-10 规矩：拔线由先红后绿满足，单测接缝上取先红证据，不另起拔线的浏览器运行），
// 所以这份 spec 的「先红」证据只有单测那两份（`songSelectSession.test.mts`、`songSelectNoResultsDuck.test.mts`）；各用例末尾的「拔线」注释写它盯住的接线与会红的断言。

import { selectOption } from './helpers/dropdown'
import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { enterSongSelectFromMenu, goToMenu, leaveGameplay } from './helpers/jukeboxFlow'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { duckSamples, installDuckSampler, isPlaceholderDuck, readDuckNow, resetDuckSamples, waitCtxPast, waitDuckSettled } from './helpers/musicDuck28b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { rowMenuIds, toggleFavouriteViaMenu } from './helpers/panelMenu293'

test.setTimeout(120_000)

interface Fixture {
  readonly setId: number
  readonly title: string
  readonly artist: string
  /** 难度名各不相同：`selectDifficulty` / `difficultyRow` 按难度名找面板，三份都叫 `Normal` 会点到当前已展开的那个集合里去。 */
  readonly version: string
}

/** 标题顺序 Alpha < Bravo < Charlie，艺术家顺序 Xia < Yan < Zed 与之错开：标题升序 A B C、标题降序 C B A、艺术家升序 C A B、艺术家降序 B A C，四种互不相同。 */
const ALPHA: Fixture = { setId: 843001, title: '43y Alpha', artist: 'Yan', version: 'DiffA' }
const BRAVO: Fixture = { setId: 843002, title: '43y Bravo', artist: 'Zed', version: 'DiffB' }
const CHARLIE: Fixture = { setId: 843003, title: '43y Charlie', artist: 'Xia', version: 'DiffC' }
const ALL = [ALPHA, BRAVO, CHARLIE] as const

function oszOf(f: Fixture) {
  const osu = buildMenuTestOsu({ setId: f.setId, title: f.title, version: f.version, previewTimeMs: 0, lastObjectTimeMs: 30_000 }).replace(
    'Artist:05b-agent\nArtistUnicode:05b-agent',
    `Artist:${f.artist}\nArtistUnicode:${f.artist}`,
  )
  return { name: `43y-${f.setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(40)) }
}

/** 进选歌页并导入三份谱面（每份单难度）。返回时三个集合面板都在、控件可用。 */
async function openLibrary(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(ALL.map(oszOf))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3, { timeout: 15_000 })
  await expect(page.getByTestId('search-input')).toBeEnabled()
}

/** 选歌页上当前列出的集合，按显示顺序，以标题里的名字（Alpha / Bravo / Charlie）表示。 */
async function listedOrder(page: Page): Promise<string[]> {
  const texts = await page.getByTestId('beatmap-set').evaluateAll((els) => els.map((el) => el.textContent ?? ''))
  return texts.map((t) => ['Alpha', 'Bravo', 'Charlie'].find((name) => t.includes(`43y ${name}`)) ?? `?${t}`)
}

interface Controls {
  readonly search: string
  readonly sort: string
  readonly direction: string
  readonly group: string
  readonly order: string[]
  readonly headers: number
  readonly matchCount: string
}

async function readControls(page: Page): Promise<Controls> {
  return {
    search: await page.getByTestId('search-input').inputValue(),
    sort: (await page.getByTestId('sort-select').getAttribute('data-value')) ?? '',
    direction: ((await page.getByTestId('sort-direction').textContent()) ?? '').trim(),
    group: (await page.getByTestId('group-select').getAttribute('data-value')) ?? '',
    order: await listedOrder(page),
    headers: await page.getByTestId('group-header').count(),
    matchCount: ((await page.getByTestId('search-match-count').textContent()) ?? '').trim(),
  }
}

/** 点已选中、已展开的那个集合里 `fixture` 难度面板（选中的面板再点 = 开始，钩子 `start-difficulty` 在它的文字区上），等游玩屏真的起拍，再 Esc → 暂停菜单 → 退出，回到选歌页。 */
async function playSelectedAndQuit(page: Page, fixture: Fixture): Promise<void> {
  await difficultyRow(page, fixture.version).getByTestId('start-difficulty').click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('gameplay')).toBeAttached({ timeout: 15_000 })
  await waitForGameplayPlaying(page)
  await leaveGameplay(page)
}

/** 页面里所有 IndexedDB（每个库、每个 store 的键与值，递归进对象 / Map / Set，跳过二进制）与 localStorage / sessionStorage 里有没有含 `needle` 的字符串。 */
async function storageContains(page: Page, needle: string): Promise<boolean> {
  return page.evaluate(async (needleText) => {
    const seen = new Set<unknown>()
    const has = (value: unknown, depth: number): boolean => {
      if (typeof value === 'string') return value.includes(needleText)
      if (value === null || typeof value !== 'object' || depth > 8 || seen.has(value)) return false
      if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Blob) return false
      seen.add(value)
      if (value instanceof Map) return [...value.entries()].some(([k, v]) => has(k, depth + 1) || has(v, depth + 1))
      if (value instanceof Set) return [...value.values()].some((v) => has(v, depth + 1))
      return Object.entries(value).some(([k, v]) => k.includes(needleText) || has(v, depth + 1))
    }
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i)!
        if (key.includes(needleText) || (store.getItem(key) ?? '').includes(needleText)) return true
      }
    }
    for (const info of await indexedDB.databases()) {
      if (!info.name) continue
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(info.name!)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      try {
        for (const storeName of Array.from(db.objectStoreNames)) {
          const tx = db.transaction(storeName, 'readonly')
          const store = tx.objectStore(storeName)
          const [keys, values] = await Promise.all([
            new Promise<unknown[]>((resolve, reject) => {
              const r = store.getAllKeys()
              r.onsuccess = () => resolve(r.result)
              r.onerror = () => reject(r.error)
            }),
            new Promise<unknown[]>((resolve, reject) => {
              const r = store.getAll()
              r.onsuccess = () => resolve(r.result)
              r.onerror = () => reject(r.error)
            }),
          ])
          if (has(keys, 0) || has(values, 0)) return true
        }
      } finally {
        db.close()
      }
    }
    return false
  }, needle)
}

test.describe('43y 回到选歌页时搜索与筛选照官方保留', () => {
  test('搜索文字与筛选结果：搜一个词、开局、退出，回来框里的文字与列表和离开前一样；从主菜单再进是空的；搜索文字没写进任何存储', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)

    // 搜索词含键值筛选，字面不出现在任何谱面元数据里，所以存储扫描里找到它只可能是产品把它存了。
    const query = 'bravo bpm>1'
    await page.getByTestId('search-input').fill(query)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
    await selectDifficulty(page, { set: BRAVO.title, version: BRAVO.version })
    const before = await readControls(page)
    expect(before.search).toBe(query)
    expect(before.order).toEqual(['Bravo'])

    await playSelectedAndQuit(page, BRAVO)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
    const after = await readControls(page)
    expect(after, '回来之后搜索框的文字与列表的筛选结果和离开前一样').toEqual(before)

    expect(await storageContains(page, BRAVO.title), '对照：存储扫描找得到库里的谱面标题（扫描本身能用）').toBe(true)
    expect(await storageContains(page, query), '搜索文字只在内存里，没写进 IndexedDB / localStorage').toBe(false)

    // 从主菜单再进：官方每次都是新实例，搜索文字从空开始，列表是全部。
    await goToMenu(page)
    await enterSongSelectFromMenu(page)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
    expect((await readControls(page)).search, '从主菜单进来：搜索框是空的').toBe('')
    expect(errors).toEqual([])
    // 拔线：`SongSelect.svelte` 的 `rememberSongSelectSession` 不调、或 `searchQuery` 的初值不取 `restored.searchQuery` → 回来后搜索框是空的、列表三个，`toEqual(before)` 红；
    //   `loadSongSelectSession` 不看 `arrival`（进入也读记下的）→ 末尾「从主菜单进来：搜索框是空的」红；
    //   把搜索文字存进设置 / IndexedDB → 「没写进任何存储」红。
  })

  test('排序、排序方向、收藏分组：回来与离开前一样；从主菜单再进：排序与分组来自设置，方向回到初值', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)

    // 收藏 Bravo 与 Charlie（真实右键难度面板、点菜单里的「收藏」，293）。
    for (const fixture of [BRAVO, CHARLIE]) {
      await selectDifficulty(page, { set: fixture.title, version: fixture.version })
      // 上一个集合收起有动画：等它的难度面板撤掉，只剩这一个集合的，再右键（否则点到正在收起的那一行）。
      await expect(page.getByTestId('beatmap-row')).toHaveCount(1)
      expect(await toggleFavouriteViaMenu(page, fixture.version)).toBe('favourite')
      expect(await rowMenuIds(page, fixture.version)).toContain('unfavourite')
    }
    await selectOption(page.getByTestId('sort-select'), 'artist')
    await page.getByTestId('sort-direction').click()
    // 「收藏」分组照官方只列收藏的（`BeatmapCarouselFilterGrouping.cs:477-482`）：只剩 Bravo、Charlie，一个分组标题。
    await selectOption(page.getByTestId('group-select'), 'favourites')
    await expect(page.getByTestId('group-header')).toHaveCount(1)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(2)

    const before = await readControls(page)
    expect(before.sort).toBe('artist')
    expect(before.direction, '艺术家排序官方是升序，点一下反转成降序').toBe('降序')
    expect(before.group).toBe('favourites')
    expect(before.order, '收藏分组只列收藏的（Bravo、Charlie），艺术家降序（Zed > Xia）').toEqual(['Bravo', 'Charlie'])

    await selectDifficulty(page, { set: CHARLIE.title, version: CHARLIE.version })
    await playSelectedAndQuit(page, CHARLIE)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
    const after = await readControls(page)
    expect(after.sort, '排序方式').toBe(before.sort)
    expect(after.direction, '排序方向').toBe(before.direction)
    expect(after.group, '分组方式').toBe('favourites')
    expect(after.order, '列表的分组结果与顺序').toEqual(before.order)

    // 从主菜单再进：排序方式与分组方式来自设置（34d），排序方向是新实例的初值。
    await goToMenu(page)
    await enterSongSelectFromMenu(page)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(2)
    const entered = await readControls(page)
    expect(entered.sort, '排序方式来自设置，进入时仍在').toBe('artist')
    expect(entered.group, '分组方式来自设置，进入时仍在').toBe('favourites')
    expect(entered.direction, '排序方向回到初值（官方顺序）').toBe('升序')
    expect(entered.order, '艺术家升序：Xia < Zed').toEqual(['Charlie', 'Bravo'])
    expect(errors).toEqual([])
    // 拔线：`sortReversed` 的初值不取 `restored`（或离开时没记）→ 回来后方向是「升序」、顺序反过来，对应两条 `expect(after…)` 红；
    //   `loadSongSelectSession('enter')` 读记下的 → 「方向回到初值」红。
  })

  test('分组：回来与离开前一样；进入、刷新页面之后仍在（来自设置）；排序方式同理', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)

    await selectOption(page.getByTestId('sort-select'), 'artist')
    await selectOption(page.getByTestId('group-select'), 'artist')
    await expect(page.getByTestId('group-header')).toHaveCount(3)
    // 分组下只有展开的那一组里有集合面板：点 Bravo 那一组的标题展开它（已经展开就不点，点了会收起）。艺术家分组按艺术家名的首字母分桶（官方 `defineGroupAlphabetically`，`BeatmapCarouselFilterGrouping.cs:274-285`），标题是 Z / Y / X。
    const bravoGroup = page.getByTestId('group-header').filter({ hasText: BRAVO.artist.charAt(0) })
    if ((await bravoGroup.getAttribute('aria-expanded')) !== 'true') await bravoGroup.click()
    await expect(bravoGroup).toHaveAttribute('aria-expanded', 'true')
    await selectDifficulty(page, { set: BRAVO.title, version: BRAVO.version })
    const before = await readControls(page)
    expect(before.group).toBe('artist')
    expect(before.headers, '三个艺术家（首字母 X、Y、Z），三个分组标题').toBe(3)

    await playSelectedAndQuit(page, BRAVO)
    await expect(page.getByTestId('group-header')).toHaveCount(3)
    const after = await readControls(page)
    expect(after.group, '分组方式').toBe('artist')
    expect(after.sort, '排序方式').toBe('artist')
    expect(after.headers, '分组标题个数').toBe(3)

    await goToMenu(page)
    await enterSongSelectFromMenu(page)
    await expect(page.getByTestId('group-header')).toHaveCount(3)
    expect((await readControls(page)).group, '从主菜单进来：分组来自设置').toBe('artist')

    // 刷新页面：新页面会话，设置还在；搜索文字等会话内状态没了。
    await reloadToSongSelect(page)
    await expect(page.getByTestId('group-header')).toHaveCount(3)
    const reloaded = await readControls(page)
    expect(reloaded.group, '刷新之后分组仍是所选值').toBe('artist')
    expect(reloaded.sort, '刷新之后排序仍是所选值').toBe('artist')
    expect(errors).toEqual([])
    // 拔线：`chooseGroupMode` 不写设置 → 「刷新之后分组仍是所选值」红（34d 的接线，这里只是不让它被本票的恢复盖掉）；
    //   `groupMode` 的初值改成不读设置、改读 `restored` → 「从主菜单进来：分组来自设置」红。
  })

  test('详情区的标签与成绩排序：回来与离开前一样（官方控件随实例保留）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)

    await selectDifficulty(page, { set: BRAVO.title, version: BRAVO.version })
    await page.getByTestId('ranking-tab').click()
    await expect(page.getByTestId('ranking-tab')).toHaveAttribute('aria-selected', 'true')
    await selectOption(page.getByTestId('score-sort'), 'date')
    await expect(page.getByTestId('score-sort')).toHaveAttribute('data-value', 'date')

    await playSelectedAndQuit(page, BRAVO)
    await expect(page.getByTestId('ranking-tab'), '回来之后仍停在排行榜标签').toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('score-sort'), '成绩排序仍是「日期」').toHaveAttribute('data-value', 'date')
    expect(errors).toEqual([])
    // 拔线：`detailsTab` / `scoreSortMode` 的初值不取 `restored` → 回来后落在「详情」标签，`ranking-tab` 的 `aria-selected` 红。
  })

  test('回来时搜索仍无结果：占位还显示着，不再压低音色（D344 的恢复语义）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.addInitScript(installDuckSampler)
    await openLibrary(page)
    await waitDuckSettled(page)

    // 选中一个难度，再搜一个没有结果的词：占位第一次出现，压低一次（对照：钩子读得到这种压低）。
    await selectDifficulty(page, { set: BRAVO.title, version: BRAVO.version })
    await resetDuckSamples(page)
    await page.getByTestId('search-input').fill('zzzqqq')
    await expect(page.getByTestId('no-search-results')).toBeVisible()
    await expect.poll(async () => (await duckSamples(page)).some(isPlaceholderDuck), { message: '对照：占位第一次出现时压低了音色', timeout: 5_000 }).toBe(true)
    await waitDuckSettled(page)

    // 选中项还在（官方筛选之后选中项不被清掉），用页脚正中的 logo 开局；开局、游玩、退出。
    await page.getByTestId('menu-logo').click()
    await expect(page.getByTestId('gameplay')).toBeAttached({ timeout: 15_000 })
    await waitForGameplayPlaying(page)
    await waitDuckSettled(page)
    await resetDuckSamples(page)
    await leaveGameplay(page)
    await expect(page.getByTestId('search-input')).toHaveValue('zzzqqq')
    await expect(page.getByTestId('no-search-results')).toBeVisible()

    // 观察占位压低完整的一轮（250 ms 压下去 + 400 ms + 2000 ms 恢复）之后还要宽裕一点。
    const from = (await readDuckNow(page))!.ctxSec
    await waitCtxPast(page, from + 3.2)
    const samples = await duckSamples(page)
    // 窗口从退出游玩之前起、到回来之后 3.2 s：至少盖住占位压低完整的一轮（250 + 400 + 2000 ms），读数也够密（压在底部的 650 ms 里要落几条）。否则这次观察没有意义。
    expect(samples[samples.length - 1]!.at - samples[0]!.at, '观察窗口盖住占位压低完整的一轮').toBeGreaterThan(3_000)
    expect(samples.length, '观察窗口里读到足够多的读数').toBeGreaterThan(60)
    expect(samples.some(isPlaceholderDuck), '回来时仍无结果：占位已经显示着，不再压一次').toBe(false)
    expect(errors).toEqual([])
    // 拔线：`placeholderShown` 的初值不取 `restored.noResultsPlaceholderShown`（或离开时没记）→ 回来后占位又从「隐藏」变「显示」，压低一次，`some(isPlaceholderDuck)` 为真，红；
    //   `stepNoResultsPlaceholder` 去掉 `if (loading)` 那一行 → 加载中把状态盖成假，读完又算一次出现，同样红。
  })
})
