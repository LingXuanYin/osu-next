// 34d 第一阶段：选歌页搜索语法从真实入口出发——`keys`（mania 键数）、`Artist - Title [难度名]`（方括号难度名）、
// `star>2 star<4`（同一键两次写入合成区间，D200）。
//
// 第二阶段（本文件后半）：星级范围滑块（拖端点、键盘方向键）、排序方式与分组方式记住（D330）。
// 真实入口：首页 → 选歌页（gotoSongSelect），搜索框 `search-input` 里打字，读计数 `search-match-count` 与列表里的难度行。
// 计数与难度行都是页面上读到的结果，不读筛选的内部状态。
//
// 每条用例末尾的「拔线」写明：拔掉哪一处接线、哪条断言会红。2026-11-10 起端到端不另建变异副本、不另起拔线的浏览器运行（CLAUDE.md「计划与流程」）：
// 「先红」在单测接缝上取（第一阶段的 `mut-*-red.txt` 在 .scratch/rebuild/lane-reports-2026-10-01/34d-evidence/seg1/；第二阶段的 `red-*.txt` 在 seg2/），
// 这些行只是接线的拔线说明，没有运行过。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { openLibrary, fixtureStars, setOfVersion, selectedVersion, DIFF_TOTAL } from './helpers/songSelect43m'
import { expandSet, difficultyRow } from './helpers/songSelect43o'
import { buildOsz34d, starsOf34d, type Set34d } from './helpers/search34d'
import { playFromMainMenu } from './helpers/navigation'

async function search(page: Page, query: string): Promise<void> {
  await page.getByTestId('search-input').fill(query)
}

test('keys=4 只留 4 键的 mania 难度；7 键的那份被筛掉（官方 ManiaFilterCriteria.cs:40-63）', async ({ page }) => {
  const set = buildOsz34d({
    key: '34dkeys',
    setId: 876401,
    title: '34d Keys Title',
    artist: '34d Keys Artist',
    creator: 'Cr-34d',
    diffs: [
      { version: '34d-4K', mode: 'mania', keys: 4 },
      { version: '34d-7K', mode: 'mania', keys: 7 },
    ],
  })
  await openLibrary(page, [set], 2)

  await search(page, 'keys=4')
  // 唯一的集合会自动展开（43o 注释），所以这里不再调用 expandSet（它是点击，会把已展开的收起）。
  await expect(page.getByTestId('search-match-count')).toHaveText('1 个匹配')
  await expect(difficultyRow(page, '34d-4K')).toBeVisible()
  await expect(difficultyRow(page, '34d-7K')).toHaveCount(0)

  // 拔线 A：`src/screens/songSelectFilter.ts` 的 `matchesCriteria` 里 `if (criteria.keys && …) return false` 那一行删掉
  //   ⇒ 7K 也留下，计数变成 2，第一条断言红。
  // 拔线 B：`parseSearchQuery` 的 `mapped === 'keys'` 分支整段删掉
  //   ⇒ `keys=4` 变成自由词，计数为 0，第一条断言红。
})

test('Artist - Title [难度名] 读出难度名并把它作为难度筛选；难度名不含 Insane 的那份不显示（官方 FilterCriteria.cs:84-92）', async ({ page }) => {
  // 标题含 " - "：官方自由词按空白切开，每个词都要在某个字段里命中（AND across terms），所以 "-" 得在标题或艺术家里找得到。
  const set = buildOsz34d({
    key: '34dtitle',
    setId: 876402,
    title: '34d Title - Remix',
    artist: '34d Artist',
    creator: 'Cr-34d',
    diffs: [
      { version: '34d Insane', mode: 'osu' },
      { version: '34d Normal', mode: 'osu' },
    ],
  })
  await openLibrary(page, [set], 2)

  await search(page, '34d Artist - 34d Title [34d Insane]')
  await expect(page.getByTestId('search-match-count')).toHaveText('1 个匹配')
  await expect(difficultyRow(page, '34d Insane')).toBeVisible()
  await expect(difficultyRow(page, '34d Normal')).toHaveCount(0)

  // 拔线：`parseSearchQuery` 里 `for (const bracket of remainder.matchAll(DIFFICULTY_BRACKET))` 整个循环删掉
  //   ⇒ `[34d Insane]` 留在自由词里，没有字段含 "[" ，计数为 0，第一条断言红。
})

test('star>2 star<4：两个条件合成区间 (2, 4)，两端都开；区间外的难度不显示（D200；官方 FilterQueryParser.cs:301-369）', async ({ page }) => {
  // 星级由同一个官方难度计算器算出（songSelect43m 的 fixtureStars），用它定期望，而不是写死数字。
  const stars = await fixtureStars()
  const expected = [...stars].filter(([, star]) => star > 2 && star < 4).map(([version]) => version)
  // 前提：至少一份在区间内、至少一份在区间外，否则用例不能区分拔线。
  expect(expected.length).toBeGreaterThan(0)
  expect(expected.length).toBeLessThan(stars.size)

  await openLibrary(page)
  await search(page, 'star>2 star<4')
  await expect(page.getByTestId('search-match-count')).toHaveText(`${expected.length} 个匹配`)

  // 多个集合时不自动展开：逐个集合点开、当场读它里面留下的难度（同一时刻只有一个集合展开，官方 `ExpandedBeatmapSet` 只有一个，
  // 点开下一个就收起上一个）。每个集合里没留下的难度读不到：
  // 难度行只有「展开的集合」里才有，读到某个版本为 0 行说明它被筛掉了。
  const titles = [...new Set(expected.map((version) => setOfVersion(version).title))]
  for (const title of titles) {
    await expandSet(page, title)
    const here = setOfVersion(expected.find((version) => setOfVersion(version).title === title)!)
    for (const { version } of here.diffs) {
      await expect(difficultyRow(page, version), `${version} 在区间 (2, 4) ${expected.includes(version) ? '之内应显示' : '之外应不显示'}`).toHaveCount(expected.includes(version) ? 1 : 0)
    }
  }

  // 拔线：D200 合成改回「后一个覆盖前一个」（`updateNumericRange` 的调用处每次新建区间，即单测的 u2）
  //   ⇒ 只剩 `star<4`，2 星以下的难度也留下，计数变大，第一条断言红。
})

// ---- 第二阶段：星级范围滑块、排序方式与分组方式的记忆（DEBTS D330）------------------------------------------------------------------------
// 真实入口：首页 → 选歌页，用鼠标拖滑块的端点、用键盘在端点上按方向键、用下拉框选排序与分组；读的是列表里真的剩下哪些难度（数量与内容），不读筛选的内部状态。
// 「离开选歌页再回来」= 点工具栏「主菜单」、再点「开始游玩」（选歌页组件整个卸载重挂；49x 之后返回的主菜单已经展开，不用再点 logo）。

/** 四个难度的星级拉得开：两份在 4 星以下，一份在 4 与 10.1 之间，一份在 10.1 以上（官方上界 10.1 就是「不限」，所以它必须留得住）。 */
const STAR_SET: Set34d = {
  key: '34dstars',
  setId: 876403,
  title: '34d Stars Title',
  artist: '34d Stars Artist',
  creator: 'Cr-34d',
  diffs: [
    { version: '34d-E', mode: 'osu', spacing: 600, objects: 20 },
    { version: '34d-N', mode: 'osu', spacing: 300, objects: 40 },
    { version: '34d-H', mode: 'osu', spacing: 150, objects: 120, jump: true },
    { version: '34d-X', mode: 'osu', spacing: 100, objects: 150, jump: true },
  ],
}

function nubOf(page: Page, bound: 'lower' | 'upper') {
  return page.locator(`.ss-star-range-nub[data-bound="${bound}"]`)
}

/** 端点移动有 250 ms 的缓动（官方 `ShearedSliderBar.cs:202`）：量位置之前等页面上的动画走完。 */
async function animationsDone(page: Page): Promise<void> {
  await page.getByTestId('star-range').evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined))))
}

/**
 * 导入完成的通知卡停在右上角、工具栏下方；49u 之后托盘宽 320·s1（官方 `NotificationOverlay.cs:38`，原来 300），卡片盖住了星级滑块上界端点所在的右端，
 * 按在端点上的指针落到卡上，端点不动。官方的通知同样盖住它下面的控件，所以改的是用例：真实指针拖端点之前，先把卡一张张点掉。
 */
async function dismissNotifications(page: Page): Promise<void> {
  const cards = page.getByTestId('notification-item')
  for (let left = await cards.count(); left > 0; left = await cards.count()) {
    // 卡自己到点收走的瞬间点不到按钮：忽略这次点击，下一轮重新数。
    await page.getByTestId('notification-dismiss').first().click({ timeout: 3000 }).catch(() => undefined)
    await expect.poll(() => cards.count()).toBeLessThan(left)
  }
}

/** 真实指针：按在端点中心、拖到「该端点行程的 `fraction`」处再松开（行程 = 轨道宽 − 一个端点宽，与官方 `RangePadding` 同一口径；超出 0–1 的部分指针还在继续动，值被夹住）。 */
async function dragNub(page: Page, bound: 'lower' | 'upper', fraction: number): Promise<void> {
  await dismissNotifications(page)
  await animationsDone(page)
  const track = await page.getByTestId('star-range-track').boundingBox()
  const nub = await nubOf(page, bound).boundingBox()
  if (!track || !nub) throw new Error('找不到星级滑块')
  const y = nub.y + nub.height / 2
  await page.mouse.move(nub.x + nub.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(track.x + nub.width / 2 + (track.width - nub.width) * fraction, y, { steps: 12 })
  await page.mouse.up()
}

async function leaveAndReturn(page: Page): Promise<void> {
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect(page.getByTestId('song-select')).toHaveCount(0)
  // 49x：从选歌页返回的主菜单直接是 TopLevel，再点 logo 就是触发「开始游玩」；按 data-stage 决定要不要点 logo。
  await playFromMainMenu(page)
}

/** 列表里应当剩下的版本名：星级在 [lower, upper] 之内（滑块区间两端闭，官方 `FilterCriteria.cs:40-44`；上界 10.1 是不限）。 */
function expectedVersions(stars: ReadonlyMap<string, number>, lower: number, upper: number): string[] {
  return [...stars].filter(([, star]) => star >= lower && (upper >= 10.1 || star <= upper)).map(([version]) => version)
}

async function expectListShows(page: Page, stars: ReadonlyMap<string, number>, shown: readonly string[]): Promise<void> {
  await expect(page.getByTestId('search-match-count')).toHaveText(`${shown.length} 个匹配`)
  for (const version of stars.keys()) {
    await expect(difficultyRow(page, version), version).toHaveCount(shown.includes(version) ? 1 : 0)
  }
}

test('星级滑块：拖上界到约 4，列表里没有 4 星以上的难度；拖回顶（10.1 = 不限）那份 10.1 星以上的回来；离开选歌页再回来，上界还在（官方 FilterControl.cs:313-317、OsuConfigManager.cs:50）', async ({ page }) => {
  const set = buildOsz34d(STAR_SET)
  const stars = await starsOf34d(STAR_SET)
  // 前提：两份在 4 星以下、一份在 4 与 10 之间、一份在 10.1 以上，否则这条用例分不出拔线。
  expect(stars.get('34d-N')!).toBeLessThan(3.9)
  expect(stars.get('34d-H')!).toBeGreaterThan(4.1)
  expect(stars.get('34d-H')!).toBeLessThan(10)
  expect(stars.get('34d-X')!).toBeGreaterThan(10.1)

  await openLibrary(page, [set], 4)
  const upper = page.getByTestId('star-range-upper')
  // 默认：上界在 10.1，端点上写「∞」，四份都在（包括 10.1 星以上的那份）。
  await expect(upper).toHaveValue('10.1')
  await expect(nubOf(page, 'upper')).toContainText('∞')
  await expectListShows(page, stars, expectedVersions(stars, 0, 10.1))

  await dragNub(page, 'upper', 4 / 10.1)
  const dragged = Number(await upper.inputValue())
  expect(Math.abs(dragged - 4), `拖到约 4 星，读到的上界是 ${dragged}`).toBeLessThanOrEqual(0.2)
  await expect(nubOf(page, 'upper')).toContainText(dragged.toFixed(1))
  await expectListShows(page, stars, expectedVersions(stars, 0, dragged))
  expect(expectedVersions(stars, 0, dragged)).toEqual(['34d-E', '34d-N'])

  // 离开再回来：上界还在，列表仍是筛过的。
  await leaveAndReturn(page)
  await expect(upper).toHaveValue(String(dragged))
  await expectListShows(page, stars, ['34d-E', '34d-N'])

  // 拖回顶：10.1 星以上的那份回来。
  await dragNub(page, 'upper', 1.4)
  await expect(upper).toHaveValue('10.1')
  await expect(nubOf(page, 'upper')).toContainText('∞')
  await expectListShows(page, stars, expectedVersions(stars, 0, 10.1))

  // 拔线 A：`SongSelect.svelte` 的 `filteredRows` 里 `criteria.userStar = starRangeFilter(appliedStarRange)` 删掉
  //   ⇒ 拖到 4 之后四份都在，`expectListShows` 读到「4 个匹配」，红。
  // 拔线 B：`songSelectStarRange.ts` 的 `starRangeFilter` 里两端都当「不是默认值」写进条件（`lowerSet` / `upperSet` 恒为 true）
  //   ⇒ 默认值也筛，上界 10.1 照样把 10.1 星以上的那份筛掉，开头的默认状态就只剩 3 份，红。
  // 拔线 C：`SongSelect.svelte` 的 `changeStarRange` 里两个 `setSetting` 删掉
  //   ⇒ 离开再回来上界回到 10.1，`toHaveValue(String(dragged))` 红。
})

test('星级滑块的键盘：聚焦端点，方向键一格 0.1；下界与上界各自筛掉区间之外的难度；方向键不同时去翻轮播（官方 KeyboardStep 0.1，ShearedRangeSlider.cs:140、:148）', async ({ page }) => {
  const set = buildOsz34d(STAR_SET)
  const stars = await starsOf34d(STAR_SET)
  await openLibrary(page, [set], 4)
  const upper = page.getByTestId('star-range-upper')
  const lower = page.getByTestId('star-range-lower')

  // 读屏：两个端点各有名称与当前值；上界在默认值时当前值说「无上限」。
  await expect(upper).toHaveAttribute('aria-label', '星级上限')
  await expect(upper).toHaveAttribute('aria-valuetext', '无上限')
  await expect(lower).toHaveAttribute('aria-label', '星级下限')
  await expect(lower).toHaveAttribute('aria-valuetext', '0 星')

  // 上界：左方向键一格 ⇒ 10.0，10.1 星以上的那份被筛掉。选中的难度没有因为方向键被翻走。
  const selectedBefore = await selectedVersion(page).textContent()
  await upper.focus()
  await expect(upper).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(upper).toHaveValue('10')
  await expect(upper).toHaveAttribute('aria-valuetext', '10 星')
  await expect(nubOf(page, 'upper')).toContainText('10.0')
  await expectListShows(page, stars, expectedVersions(stars, 0, 10))
  await expect(selectedVersion(page)).toHaveText(selectedBefore ?? '')

  // 下界：右方向键 30 下 ⇒ 3.0（官方一格 0.1），两份低星级的被筛掉。
  await lower.focus()
  for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight')
  await expect(lower).toHaveValue('3')
  await expect(lower).toHaveAttribute('aria-valuetext', '3 星')
  await expect(nubOf(page, 'lower')).toContainText('3.0')
  await expectListShows(page, stars, expectedVersions(stars, 3, 10))

  // 拔线：`StarRangeSlider.svelte` 的原生 range 上 `oninput={…}` 删掉
  //   ⇒ 方向键只改原生值、不进筛选，四份都在，`expectListShows` 读到「4 个匹配」，红。
})

test('排序方式与分组方式记住：选「按来源」排序、「按艺术家」分组，离开选歌页再回来两项都还在，分组标题也还在（DEBTS D330，官方 OsuConfigManager.cs:52-53、FilterControl.cs:227、:430）', async ({ page }) => {
  await openLibrary(page)
  // 默认值照官方：排序 Title、分组 None。
  await expect(page.getByTestId('sort-select')).toHaveAttribute('data-value', 'title')
  await expect(page.getByTestId('group-select')).toHaveAttribute('data-value', 'none')
  await expect(page.getByTestId('group-header')).toHaveCount(0)

  await selectOption(page.getByTestId('sort-select'), 'source')
  await selectOption(page.getByTestId('group-select'), 'artist')
  await expect(page.getByTestId('sort-select')).toHaveAttribute('data-value', 'source')
  // 137：排序 / 分组与搜索共用 250 ms 防抖，分组标题在去抖到点之后才出现，所以先等它出现再读个数。
  await expect(page.getByTestId('group-header').first()).toBeVisible()
  const groups = await page.getByTestId('group-header').count()
  expect(groups).toBeGreaterThan(0)

  await leaveAndReturn(page)
  await expect(page.getByTestId('search-match-count')).toHaveText(`${DIFF_TOTAL} 个匹配`, { timeout: 60_000 })
  await expect(page.getByTestId('sort-select')).toHaveAttribute('data-value', 'source')
  await expect(page.getByTestId('group-select')).toHaveAttribute('data-value', 'artist')
  await expect(page.getByTestId('group-header')).toHaveCount(groups)

  // 拔线 A：`SongSelect.svelte` 的 `chooseSortMode` 里 `setSetting(…songSelectSortMode…)` 删掉
  //   ⇒ 回来排序回到「按标题」，第一条 `toHaveValue('source')` 红。
  // 拔线 B：`chooseGroupMode` 里 `setSetting(…songSelectGroupMode…)` 删掉
  //   ⇒ 回来分组回到「不分组」，`toHaveValue('artist')` 红。
})
