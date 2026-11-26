// 43m（43m-a 第二段）：选歌页键盘遍历与「点已选中的行开局」（spec 故事 214；DEBTS D106）。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d；规则表见 `.scratch/rebuild/lane-reports-2026-10-01/43m-evidence/phase1-design.md` §1，下面只写本文件用到的行号）：
//   键位          `Input/Bindings/GlobalActionContainer.cs:89-94,204-219`；修饰键精确匹配 `:22`
//   遍历          `Graphics/Carousel/Carousel.cs:602-637`（↑/↓）、`:643-690`（PageUp/PageDown）、`:696-711`（Home/End）、`:727-784`（←/→、Shift+←/→）、`:514-541`（Shift+Enter）
//   激活          `Carousel.cs:147-158`、`BeatmapCarousel.cs:353-395`（点已选中的难度面板 = 开局 `:380-385`）；Enter `Carousel.cs:463-475,591-600`
//   「激活」的条件 `BeatmapCarousel.cs:306-307`：只有「集合成组、目标是难度面板」时 ↑/↓ 落下去才顺带选中
//   每帧合并      `Carousel.cs:477-545`（`Scheduler.AddOnce`，框架 `Scheduler.cs:341-365`）
//   页大小        `Carousel.cs:652,1052-1082`（见 `helpers/songSelect43m.ts` 的 `pageSizeExpected`）
//
// 期望值全部由本文件与 `helpers/songSelect43m.ts` **独立**写出（按官方规则手推的状态表 + 官方几何公式），不 import 产品的 `src/screens/songSelect*.ts`：
//   · 选中读楔形的 `selected-version`；键盘光标读面板上的 `data-keyboard-selected`（唯一探针，必须唯一）；展开读 `aria-expanded`；
//   · 居中读光标面板的中心与居中线（同 43g 的 `official()`），公差 = 布局单位 2/64 px + 滚动取整 0.5；
//   · 每个键之后等遍历在下一帧执行、居中动画停稳再读。
// 不在本文件：TR21（键盘光标的视觉）的截图循环在证据目录里，这里只放它的计算样式探针。
//
// TR18–TR20（43m-b）：滚轮与右键绝对滚动。官方：`Graphics/Carousel/Carousel.ScrollContainer.cs:51`（轮播在整个屏幕接收位置输入）、`:171-231`（`AbsoluteScrollSongList` 键与右键绝对滚动）、
// `Graphics/Containers/OsuScrollContainer.cs:60-66,76-82`（Alt 让给音量；绝对滚动的映射）、`Screens/Select/LeftSideInteractionContainer.cs:27-32`（左列吞纯滚轮与按下）、`Screens/Select/Panel.cs:29`（面板是 `IHasContextMenu`）。
// 另核到：筛选栏（`FilterControl.cs:35`）与页脚（`ScreenFooter.cs:25`）都是 `OverlayContainer`，自己吃滚轮与按下（框架 `OverlayContainer.cs:46-49`），所以这两个区不转发、不开始绝对滚动。
//   · 滚轮读 `listEl.scrollTop` 的变化与窗口冒泡阶段的 `defaultPrevented`（所有处理器跑完之后）；转发是一步到位，位移 = deltaY（像素），公差 = 写入取整 + 读回取整；
//   · 绝对滚动的期望值用本文件独立写的公式（`helpers/songSelect43m.ts` 的 `absoluteScrollExpected`），输入全部来自 DOM（视口 = 列表盒边框盒高 − 边框，内容 = `scrollHeight`），不看产品的内容高模型；公差写成算式（`absoluteScrollTolerance`）。
//   · 拔线：公式漏滚动条半高、留白写成 5/5、去掉面板排除、去掉左列 / 筛选栏 / 页脚排除、去掉欠一次 contextmenu、去掉 userScrolling、键不接线……（逐条见证据目录的 `mutations`）。
//
// 拔线对照都在 `.tmp/43m-a-mN-mut/`（TR01–TR17、TR21）与 `.tmp/43m-b-*-mut/`（TR18–TR20）副本里做，工作树源码不为变异而改；每条变异在哪个用例变红，见证据目录的 `mutations.md`。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { blurToBody } from './helpers/songSelect43l'
import { decodePng } from './helpers/songSelect43d'
import { gotoSongSelect } from './helpers/navigation'
import {
  SETS,
  ZERO_OSZ,
  activeTestId,
  absoluteScrollPrediction,
  cursorId,
  cursorOffsetFromCentre,
  displayOrder,
  dispatchSynthetic,
  elementAt,
  expandedLabels,
  filterDebounced,
  flatOrder,
  frames,
  listGeometry,
  listScroll,
  official,
  officialPositions,
  openLibrary,
  panels,
  panelsSettled,
  pointerPoints,
  press,
  recommended,
  recordContextMenus,
  recordWheels,
  selectedVersion,
  globalSettled,
  setByKey,
  settle,
  takeContextMenus,
  takeWheels,
  CENTRE_TOL,
  pageSizeExpected,
  type PanelKindName,
} from './helpers/songSelect43m'
import { closeKeybindsSubPanel, openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'

const VIEWPORT = { width: 1280, height: 720 }
test.use({ viewport: VIEWPORT })
const O = official(VIEWPORT.width, VIEWPORT.height)

const setTitle = (key: string) => setByKey(key).title
const SET = (key: string) => `set:${setTitle(key)}`
const DIFF = (version: string) => `diff:${version}`

/** 选中、光标、居中三件事一起读。`cursor === null` ⇒ 不读光标。 */
async function expectState(page: Page, what: string, state: { cursor?: string; selected: string; centred?: boolean }): Promise<void> {
  if (state.cursor !== undefined) expect(await cursorId(page), `${what}：键盘光标`).toBe(state.cursor)
  await globalSettled(page)
  await expect(selectedVersion(page), `${what}：选中`).toHaveText(state.selected)
  if (state.centred !== false && state.cursor !== undefined) {
    // 43n 改（新增这一步）：量的是光标面板的绘制位置，要等面板的位置阻尼走完（`panelsSettled`）；只等滚动停下时本机读到 −0.55 px（剩余距离的尾巴叠在滚动取整上）。
    await panelsSettled(page)
    const off = await cursorOffsetFromCentre(page, O)
    expect(Math.abs(off), `${what}：光标面板中心距居中线 ${off.toFixed(2)} px（公差 ${CENTRE_TOL.toFixed(3)}）`).toBeLessThanOrEqual(CENTRE_TOL)
  }
}

async function gameplayStarted(page: Page): Promise<boolean> {
  return page.getByTestId('playfield-stage').isVisible()
}

async function expectGameplay(page: Page, what: string): Promise<void> {
  await expect(page.getByTestId('playfield-stage'), `${what}：进游玩屏`).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('song-select'), '129：选歌页挂起（同一个实例留在栈里，不画、不接输入）').toHaveAttribute('data-suspended', 'true')
}

async function expectStillOnSongSelect(page: Page, what: string): Promise<void> {
  // 开局是异步的（`start()` 里有 await）；等几帧再读，确认「没开局」不是读早了。
  await frames(page, 30)
  await page.waitForTimeout(300)
  expect(await gameplayStarted(page), `${what}：不该开局`).toBe(false)
  await expect(page.getByTestId('song-select'), `${what}：仍在选歌页`).toBeVisible()
}

/** 同步派发一串键盘事件（同一个任务里，一帧内到达多个）。`key` 为 `[key, code, extra]`。 */
async function dispatchKeys(page: Page, keys: ReadonlyArray<readonly [string, string, Record<string, unknown>?]>): Promise<void> {
  await page.evaluate((list) => {
    const target = document.activeElement ?? document.body
    for (const [key, code, extra] of list) {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, composed: true, ...(extra ?? {}) }))
    }
  }, keys.map(([k, c, e]) => [k, c, e ?? {}] as const))
}

// ---- 夹具自检：本文件的期望值建立在这几条之上（它们错了，所有表都要重推）------------------------------------------

test('夹具自检：显示顺序按星级升序（Ash 的文件顺序 ≠ 显示顺序）；推荐难度是显示顺序第一个；单难度集合各一', async () => {
  expect(await displayOrder(setByKey('Ash'))).toEqual(['Ash-E', 'Ash-N', 'Ash-H'])
  expect(await displayOrder(setByKey('Birch'))).toEqual(['Birch-E', 'Birch-H'])
  expect(await recommended(setByKey('Ash'))).toBe('Ash-E')
  expect(await recommended(setByKey('Birch'))).toBe('Birch-E')
  expect(SETS.length).toBe(16)
  // 艺术家首字母决定分组标题：A（Ash、Birch、Kauri…Pine）、B（Cedar…Fir）、C（Gum…Juniper）。
  expect(SETS.filter((s) => s.artist.startsWith('A')).map((s) => s.key)).toEqual(['Ash', 'Birch', 'Kauri', 'Larch', 'Maple', 'Nettle', 'Oak', 'Pine'])
})

// ---- TR01–TR02：↑ / ↓ -------------------------------------------------------------------------------------

test('TR01 ↓ ↑ 逐步经过 [集合面板, 难度, 难度, 难度, 下一个集合面板…]：落在难度面板上（不是选中项）才选中，落在集合面板上只移光标；每一步居中（Carousel.cs:602-637，BeatmapCarousel.cs:306-307）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  // 前提：Ash 展开，选中 Ash-E（推荐难度），光标跟着选中项；Birch 以下的集合都收起。
  await expectState(page, '前提', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })
  expect(await expandedLabels(page, 'set')).toEqual([setTitle('Ash')])

  const steps: Array<{ key: 'ArrowDown' | 'ArrowUp'; cursor: string; selected: string; note: string }> = [
    { key: 'ArrowDown', cursor: DIFF('Ash-N'), selected: 'Ash-N', note: '难度面板且不是选中项 ⇒ 光标移过去并选中' },
    { key: 'ArrowDown', cursor: DIFF('Ash-H'), selected: 'Ash-H', note: '同上' },
    { key: 'ArrowDown', cursor: SET('Birch'), selected: 'Ash-H', note: '落在集合面板上：只移光标，选中不变' },
    { key: 'ArrowDown', cursor: SET('Cedar'), selected: 'Ash-H', note: 'Birch 收起（它的难度不可见）：直接到下一个集合面板，选中仍不变' },
    { key: 'ArrowUp', cursor: SET('Birch'), selected: 'Ash-H', note: '向上回到集合面板' },
    { key: 'ArrowUp', cursor: DIFF('Ash-H'), selected: 'Ash-H', note: '落在难度面板，但它就是选中项 ⇒ 只移光标（不激活）' },
    { key: 'ArrowUp', cursor: DIFF('Ash-N'), selected: 'Ash-N', note: '向上落在不是选中项的难度面板 ⇒ 选中' },
  ]
  for (const [i, s] of steps.entries()) {
    await press(page, s.key)
    await expectState(page, `第 ${i + 1} 步 ${s.key}（${s.note}）`, { cursor: s.cursor, selected: s.selected })
  }
  // 选中变化时，选中项的展开状态跟着变：现在选中的是 Ash-N，Ash 仍展开、Birch 收起。
  expect(await expandedLabels(page, 'set')).toEqual([setTitle('Ash')])
  expect(errors).toEqual([])
})

test('TR02 ↑ 在首项回绕到末项、↓ 在末项回绕到首项；只剩一个可见项时 ↓ 仍把它设为光标并重新居中（Carousel.cs:602-637 的取模与「同一个项也重新设一次」）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await press(page, 'Home')
  await expectState(page, 'Home', { cursor: SET('Ash'), selected: 'Ash-E' })
  await press(page, 'ArrowUp')
  await expectState(page, '↑ 从首项回绕到末项（Pine 集合面板）', { cursor: SET('Pine'), selected: 'Ash-E' })
  await press(page, 'ArrowDown')
  await expectState(page, '↓ 从末项回绕到首项', { cursor: SET('Ash'), selected: 'Ash-E' })

  // 只剩一个可见项：平铺（按难度排序，每个难度单独成行）后筛到 Pine ⇒ 只剩一行 Pine-S。
  // 单个结果会被自动选中（35c ⑤ `attemptSelectSingleFilteredResult`；默认结构里还会把它展开成「集合面板 + 难度面板」两个可见项，所以这里用平铺）。
  await selectOption(page.getByTestId('sort-select'), 'difficulty')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(0)
  await page.getByTestId('search-input').fill('Pine')
  await expect(page.getByTestId('search-match-count')).toHaveText('1 个匹配')
  await globalSettled(page)
  await expect(selectedVersion(page), '单个结果被自动选中').toHaveText('Pine-S')
  await settle(page)
  expect((await panels(page)).map((p) => `${p.kind}:${p.label}`)).toEqual([DIFF('Pine-S')])
  await press(page, 'ArrowDown')
  await expectState(page, '↓：唯一的可见项回绕到它自己', { cursor: DIFF('Pine-S'), selected: 'Pine-S' })
  // 把列表滚走，再按 ↓：同一个项被重新设为光标，重新居中。
  await page.getByTestId('beatmap-sets').evaluate((el) => {
    el.scrollTop = 0
  })
  await frames(page, 3)
  const away = Math.abs(await cursorOffsetFromCentre(page, O))
  expect(away, '前提：手动滚走之后光标面板不在居中线上').toBeGreaterThan(20)
  await press(page, 'ArrowDown')
  await expectState(page, '只剩自己一个可见项，↓ 仍重新居中', { cursor: DIFF('Pine-S'), selected: 'Pine-S' })
  expect(errors).toEqual([])
})

// ---- TR03：平铺模式 ----------------------------------------------------------------------------------------

test('TR03 平铺模式（按难度排序）：↑/↓ 只移光标、不改选中（pinned 源码 BeatmapCarousel.cs:306-307，快照 b11b274d 的行为）；光标不在选中项上时 ←/→ 先把光标那一项选中；Enter 选中、不开局', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await selectOption(page.getByTestId('sort-select'), 'difficulty')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(0)
  await settle(page)
  const order = await flatOrder()
  const k = order.indexOf('Ash-E')
  expect(k, '前提：Ash-E 在难度排序里靠前，往后至少还有 4 个').toBeLessThan(order.length - 4)
  await expectState(page, '前提：平铺后光标跟着选中项', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })

  await press(page, 'ArrowDown')
  await expectState(page, '↓ 第 1 步：光标移到下一个难度，选中不变', { cursor: DIFF(order[k + 1]!), selected: 'Ash-E' })
  await press(page, 'ArrowDown')
  await expectState(page, '↓ 第 2 步', { cursor: DIFF(order[k + 2]!), selected: 'Ash-E' })
  await press(page, 'ArrowRight')
  await expectState(page, '→：光标不在选中项上 ⇒ 先激活光标那一项（不是跳到下一个）', { cursor: DIFF(order[k + 2]!), selected: order[k + 2]! })
  await press(page, 'ArrowRight')
  await expectState(page, '→：平铺模式下 = 下一个难度并选中', { cursor: DIFF(order[k + 3]!), selected: order[k + 3]! })
  await press(page, 'ArrowLeft')
  await expectState(page, '←：上一个难度并选中', { cursor: DIFF(order[k + 2]!), selected: order[k + 3 - 1]! })
  await press(page, 'ArrowDown')
  await expectState(page, '↓：光标前移、选中不变', { cursor: DIFF(order[k + 3]!), selected: order[k + 2]! })
  await press(page, 'Enter')
  await expectState(page, 'Enter：选中光标那一项（它不是选中项）', { cursor: DIFF(order[k + 3]!), selected: order[k + 3]! })
  await expectStillOnSongSelect(page, '平铺模式 Enter 选中未选中的难度')
  expect(errors).toEqual([])
})

// ---- TR04：← / → ------------------------------------------------------------------------------------------

test('TR04 ←/→：光标在选中项上 ⇒ 上/下一个集合的推荐难度；光标在集合面板上 ⇒ 先激活该集合面板，不跳集合（Carousel.cs:727-784）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const birchRec = await recommended(setByKey('Birch'))
  await expectState(page, '前提', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })

  await press(page, 'ArrowRight')
  await expectState(page, '→ 第 1 步：Ash 的难度不是集合，下一个未展开的集合是 Birch ⇒ 选它的推荐难度', { cursor: DIFF(birchRec), selected: birchRec })
  expect(await expandedLabels(page, 'set'), 'Birch 展开、Ash 收起').toEqual([setTitle('Birch')])
  await press(page, 'ArrowRight')
  await expectState(page, '→ 第 2 步：Birch 之后是 Cedar（单难度）', { cursor: DIFF('Cedar-S'), selected: 'Cedar-S' })
  await press(page, 'ArrowLeft')
  await expectState(page, '← ：回到上一个集合（选它的推荐难度，不是上次选的）', { cursor: DIFF(birchRec), selected: birchRec })

  // 光标在集合面板上：↑ 到 Birch 集合面板（选中仍是 Birch-E）。
  await press(page, 'ArrowUp')
  await expectState(page, '前提：光标在集合面板上', { cursor: SET('Birch'), selected: birchRec })
  await press(page, 'ArrowRight')
  await expectState(page, '→：光标不在选中项上 ⇒ 先激活它（选推荐难度），不跳到 Cedar', { cursor: DIFF(birchRec), selected: birchRec })
  await press(page, 'ArrowUp')
  await expectState(page, '前提：光标又回到集合面板上', { cursor: SET('Birch'), selected: birchRec })
  await press(page, 'ArrowLeft')
  await expectState(page, '←：同样先激活光标那一项，不跳到 Ash', { cursor: DIFF(birchRec), selected: birchRec })
  expect(errors).toEqual([])
})

// ---- TR05–TR06：分组 ---------------------------------------------------------------------------------------

async function groupByArtist(page: Page): Promise<void> {
  await selectOption(page.getByTestId('group-select'), 'artist')
  await expect(page.getByTestId('group-header').first()).toBeVisible()
  await settle(page)
}

test('TR05 分组折叠下 ←/→ 跨组：不看可见性，激活相邻折叠分组里的集合，该分组展开、旧分组收起（Carousel.cs:769-783）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await groupByArtist(page)
  // 前提：选中 Ash-E 所在的 A 组展开；B、C 组收起。
  expect(await expandedLabels(page, 'group')).toEqual(['A'])
  await expectState(page, '前提', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })

  await press(page, 'ArrowLeft')
  // 向前走到头回绕：模型末尾是 C 组（收起）里的 Juniper——不可见，但 ←/→ 不看可见性 ⇒ 激活它，C 组展开、A 组收起。
  await expectState(page, '← 从 A 组首个集合回绕进收起的 C 组', { cursor: DIFF('Juniper-S'), selected: 'Juniper-S' })
  expect(await expandedLabels(page, 'group'), 'C 组展开、A 组收起').toEqual(['C'])
  expect(await expandedLabels(page, 'set')).toEqual([setTitle('Juniper')])
  await press(page, 'ArrowRight')
  await expectState(page, '→ 从 C 组最后一个集合回绕进收起的 A 组', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })
  expect(await expandedLabels(page, 'group')).toEqual(['A'])
  expect(errors).toEqual([])
})

test('TR06 Shift+←/→ 在分组标题间跳（展开它、收起旧的）、Shift+Enter 切换最近的分组；展开后选中项可见时把光标拉回选中项（Carousel.cs:514-541,719，BeatmapCarousel.cs:359-374）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await groupByArtist(page)
  expect(await expandedLabels(page, 'group')).toEqual(['A'])

  await press(page, 'Shift+ArrowRight')
  await expectState(page, 'Shift+→：展开 B 组、A 组收起；选中项 Ash-E 此刻不可见 ⇒ 光标落在标题上', { cursor: 'group:B', selected: 'Ash-E' })
  expect(await expandedLabels(page, 'group')).toEqual(['B'])
  await press(page, 'Shift+Enter')
  await expectState(page, 'Shift+Enter 在标题上：收起它', { cursor: 'group:B', selected: 'Ash-E' })
  expect(await expandedLabels(page, 'group')).toEqual([])
  await press(page, 'Shift+Enter')
  await expectState(page, 'Shift+Enter 再按：展开它', { cursor: 'group:B', selected: 'Ash-E' })
  expect(await expandedLabels(page, 'group')).toEqual(['B'])
  await press(page, 'Shift+ArrowLeft')
  await expectState(page, 'Shift+←：回到 A 组并展开；选中项 Ash-E 展开后可见 ⇒ 光标被拉回选中项', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })
  expect(await expandedLabels(page, 'group')).toEqual(['A'])
  await press(page, 'Shift+Enter')
  await expectState(page, 'Shift+Enter 在难度面板上：向上找最近的分组标题（A）并切换 ⇒ 收起，光标落在标题上', { cursor: 'group:A', selected: 'Ash-E' })
  expect(await expandedLabels(page, 'group')).toEqual([])

  // 没有分组时 Shift+Enter 什么都不做（吞键，不开局）。
  await selectOption(page.getByTestId('group-select'), 'none')
  await filterDebounced(page) // 137：分组走 250 ms 防抖，先等标题真的撤掉
  const before = await cursorId(page)
  await press(page, 'Shift+Enter')
  expect(await cursorId(page), '没有分组标题 ⇒ Shift+Enter 不动光标').toBe(before)
  await expectStillOnSongSelect(page, '没有分组时的 Shift+Enter')
  expect(errors).toEqual([])
})

// ---- TR07：翻页与首尾 --------------------------------------------------------------------------------------

/** 默认结构（按标题、不分组）下，选中 Ash-E 时的全部项（含不可见）。diff 的集合归属用来算可见性；集合面板带展开态（43n 的面板间距要看它）。 */
async function defaultItems(expandedSet: string): Promise<Array<{ id: string; kind: PanelKindName; visible: boolean; expanded?: boolean }>> {
  const out: Array<{ id: string; kind: PanelKindName; visible: boolean; expanded?: boolean }> = []
  for (const set of SETS) {
    out.push({ id: `set:${set.title}`, kind: 'set', visible: true, expanded: set.key === expandedSet })
    for (const version of await displayOrder(set)) out.push({ id: `diff:${version}`, kind: 'beatmap', visible: set.key === expandedSet })
  }
  return out
}

test('TR07 PageUp/PageDown 走「窗口里可见面板数的一半」，不够一页落到首/末；Home/End 到首/末可见项；都只移光标、不选中（Carousel.cs:643-711；页大小 :652,1052-1082）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const items = await defaultItems('Ash')
  const visibleIds = items.filter((i) => i.visible).map((i) => i.id)
  expect(visibleIds.length).toBe(19)

  // 真实 DOM 上核对「layout.tops 不含首部留白」这一前提：挂载的面板的内容坐标 = 列表首部留白 + 前面可见面板的高度与面板间距之和。
  // 43n 改（原值：前缀和只累加面板高；新值：再加相邻可见面板之间的官方间距）。理由：43n 照官方接上了 `GetSpacingBetweenPanels`（`BeatmapCarousel.cs:66-93`，
  // `Carousel.cs:438-441` 把间距加进 `CarouselYPosition`）——Ash-E 在展开的集合面板下方，前面多了 SPACING = 3 单位。间距的独立写法在 `helpers/songSelect43m.ts` 的 `officialPositions`。
  {
    await panelsSettled(page)
    const g = await listGeometry(page)
    const mounted = await panels(page)
    expect(mounted.length).toBeGreaterThan(3)
    const positions = officialPositions(items, O)
    const prefix = items.flatMap((item, i) => (item.visible ? [positions[i]!] : []))
    for (const p of mounted) {
      const index = visibleIds.indexOf(`${p.kind}:${p.label}`)
      expect(index, `${p.kind}:${p.label} 在可见列表里`).toBeGreaterThanOrEqual(0)
      const contentY = p.top - g.top + g.scrollTop
      expect(Math.abs(contentY - (g.head + prefix[index]!)), `${p.kind}:${p.label} 的内容坐标 ${contentY.toFixed(3)} 应 = 首部留白 ${g.head.toFixed(3)} + 前缀和 ${prefix[index]!.toFixed(3)}`).toBeLessThanOrEqual(2 / 64 + 1e-6)
    }
  }

  const pageStep = async (key: 'PageDown' | 'PageUp', from: string): Promise<string> => {
    const g = await listGeometry(page)
    const size = pageSizeExpected(items, O, g.scrollTop)
    expect(size, `页大小（scrollTop=${g.scrollTop.toFixed(2)}）要大于 3，否则这条用例分辨不出「不除 2」或「数了不可见项」`).toBeGreaterThan(3)
    const dir = key === 'PageDown' ? 1 : -1
    const start = visibleIds.indexOf(from)
    let target = start + dir * size
    // 官方：数不满一页就落到最后 / 第一个可见项（与当前不同才动）。
    if (target > visibleIds.length - 1) target = visibleIds.length - 1
    if (target < 0) target = 0
    await press(page, key)
    test.info().annotations.push({ type: 'TR07-page', description: `${key} 从 ${from}（scrollTop ${g.scrollTop.toFixed(2)}，页大小 ${size}）→ 期望 ${visibleIds[target]}` })
    expect(await cursorId(page), `${key} 从 ${from}，页大小 ${size}`).toBe(visibleIds[target])
    await expectState(page, `${key} 之后`, { cursor: visibleIds[target]!, selected: 'Ash-E' })
    return visibleIds[target]!
  }

  let at = DIFF('Ash-E')
  at = await pageStep('PageDown', at)
  at = await pageStep('PageDown', at)
  at = await pageStep('PageDown', at)
  at = await pageStep('PageDown', at) // 这一步已经数不满一页：落到末项
  expect(at).toBe(visibleIds[visibleIds.length - 1])
  at = await pageStep('PageDown', at) // 已在末项：不动
  at = await pageStep('PageUp', at)
  at = await pageStep('PageUp', at)
  await press(page, 'Home')
  await expectState(page, 'Home：首个可见项', { cursor: visibleIds[0]!, selected: 'Ash-E' })
  await press(page, 'End')
  await expectState(page, 'End：末个可见项', { cursor: visibleIds[visibleIds.length - 1]!, selected: 'Ash-E' })
  await expectStillOnSongSelect(page, '翻页与首尾')
  expect(errors).toEqual([])
})

// ---- TR08–TR09：每帧合并与按住 -----------------------------------------------------------------------------

test('TR08 同一帧里连发的遍历只执行最后一个（官方 Scheduler.AddOnce，Carousel.cs:477-545）：连发两个 ↓ 只走一步；↓ 再 ↑ 只执行 ↑', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await expectState(page, '前提', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })

  await dispatchKeys(page, [
    ['ArrowDown', 'ArrowDown'],
    ['ArrowDown', 'ArrowDown'],
  ])
  await frames(page, 3)
  await settle(page)
  await expectState(page, '同一个任务里连发两个 ↓', { cursor: DIFF('Ash-N'), selected: 'Ash-N' })

  await dispatchKeys(page, [
    ['ArrowDown', 'ArrowDown'],
    ['ArrowUp', 'ArrowUp'],
  ])
  await frames(page, 3)
  await settle(page)
  await expectState(page, '同一个任务里 ↓ 再 ↑：只执行 ↑', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })

  // 不同种类的请求共用一条队列：↓ 再 PageDown 只执行 PageDown（官方所有遍历共用同一个 traverseFromKey 任务）。
  await dispatchKeys(page, [
    ['ArrowDown', 'ArrowDown'],
    ['End', 'End'],
  ])
  await frames(page, 3)
  await settle(page)
  await expectState(page, '↓ 再 End：只执行 End', { cursor: SET('Pine'), selected: 'Ash-E' })
  expect(errors).toEqual([])
})

test('TR09 按住 ↓：自动重复的 keydown 每一次都遍历，不过滤 repeat（Carousel.cs:477-545 没有 Repeat 判断；leader 裁定第 3 条）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.keyboard.down('ArrowDown')
  await frames(page, 3)
  await expectState(page, '按下', { selected: 'Ash-N', cursor: DIFF('Ash-N'), centred: false })
  // Playwright：同一个键没松开再 down，keydown 带 repeat: true。
  await page.keyboard.down('ArrowDown')
  await frames(page, 3)
  await expectState(page, '重复 1', { selected: 'Ash-H', cursor: DIFF('Ash-H'), centred: false })
  await page.keyboard.down('ArrowDown')
  await frames(page, 3)
  await expectState(page, '重复 2', { selected: 'Ash-H', cursor: SET('Birch'), centred: false })
  await page.keyboard.up('ArrowDown')
  await settle(page)
  await expectState(page, '松开之后', { selected: 'Ash-H', cursor: SET('Birch') })
  expect(errors).toEqual([])
})

// ---- TR10–TR12：Enter 与开局 -------------------------------------------------------------------------------

test('TR10a Enter：光标在已选中的难度面板上 ⇒ 开局（SongSelect 的单入口 activate：present）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await expectState(page, '前提', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })
  await page.keyboard.press('Enter')
  await expectGameplay(page, 'Enter')
  expect(errors).toEqual([])
})

test('TR10b Enter：光标在集合面板上 ⇒ 选中它的推荐难度并展开，不开局；再按一次（光标已落到该难度）才开局', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const birchRec = await recommended(setByKey('Birch'))
  for (const [i, want] of [DIFF('Ash-N'), DIFF('Ash-H'), SET('Birch')].entries()) {
    await press(page, 'ArrowDown')
    expect(await cursorId(page), `前提第 ${i + 1} 步`).toBe(want)
  }
  await press(page, 'Enter')
  await expectState(page, 'Enter 在集合面板上', { cursor: DIFF(birchRec), selected: birchRec })
  expect(await expandedLabels(page, 'set')).toEqual([setTitle('Birch')])
  await expectStillOnSongSelect(page, 'Enter 在集合面板上')
  await page.keyboard.press('Enter')
  await expectGameplay(page, '第二次 Enter')
  expect(errors).toEqual([])
})

test('TR10c Enter：分组标题上 ⇒ 切换展开，不开局', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await groupByArtist(page)
  await press(page, 'Shift+ArrowRight')
  await expectState(page, '前提：光标在 B 组标题上', { cursor: 'group:B', selected: 'Ash-E' })
  expect(await expandedLabels(page, 'group')).toEqual(['B'])
  await press(page, 'Enter')
  expect(await expandedLabels(page, 'group'), 'Enter 在展开着的标题上 ⇒ 收起').toEqual([])
  await expectState(page, 'Enter 在分组标题上', { cursor: 'group:B', selected: 'Ash-E' })
  await expectStillOnSongSelect(page, 'Enter 在分组标题上')
  expect(errors).toEqual([])
})

test('TR10d Ctrl+Enter 与 Enter 同一条路径：光标在已选中的难度面板上 ⇒ 开局（官方写死的 Enter 特判，Carousel.cs:463-475）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.keyboard.press('Control+Enter')
  await expectGameplay(page, 'Ctrl+Enter')
  expect(errors).toEqual([])
})

test('TR10e 小键盘 Enter 与 Enter 同一个动作（GlobalActionContainer.cs:94）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.keyboard.press('NumpadEnter')
  await expectGameplay(page, '小键盘 Enter')
  expect(errors).toEqual([])
})

// ---- TR11：点已选中的行 -------------------------------------------------------------------------------------

/** 手动把列表滚到离光标面板居中线远一点的位置，返回滚动之后光标面板离居中线的距离。 */
async function scrollAwayBy(page: Page, delta: number): Promise<void> {
  await page.getByTestId('beatmap-sets').evaluate((el, dy) => {
    el.scrollTop = el.scrollTop + dy
  }, delta)
  await frames(page, 3)
}

test('TR11a 点已选中的集合面板：不开局、重新居中（官方 Activate 先重新居中；集合面板 BeatmapCarousel.cs:376-378 只是重选推荐难度）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await expectState(page, '前提', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })
  expect(await expandedLabels(page, 'set')).toEqual([setTitle('Ash')])
  // 滚走一点（Ash 集合面板仍在视口里），再点它。
  await scrollAwayBy(page, 90)
  const g = await listGeometry(page)
  const off = Math.abs(await cursorOffsetFromCentre(page, O))
  expect(off, '前提：选中的难度行已被滚离居中线').toBeGreaterThan(40)
  expect(g.scrollTop).toBeGreaterThan(0)
  await page.getByTestId('beatmap-set').filter({ hasText: setTitle('Ash') }).locator('.ss-set-title').click()
  await frames(page, 3)
  await settle(page)
  await expectState(page, '点已选中的集合面板之后', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })
  await expectStillOnSongSelect(page, '点已选中的集合面板')
  expect(errors).toEqual([])
})

test('TR11b 点已选中的难度行：开局（BeatmapCarousel.cs:380-385 RequestPresentBeatmap）；点没选中的难度行只选中、不开局（对照）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  // 对照：点没选中的 Ash-N ⇒ 选中，不开局。
  await page.getByTestId('beatmap-row').filter({ hasText: 'Ash-N' }).locator('.ss-row-title').click()
  await frames(page, 3)
  await settle(page)
  await expectState(page, '点没选中的难度行', { cursor: DIFF('Ash-N'), selected: 'Ash-N' })
  await expectStillOnSongSelect(page, '点没选中的难度行')
  // 点已选中的 Ash-N ⇒ 开局。
  await page.getByTestId('beatmap-row').filter({ hasText: 'Ash-N' }).locator('.ss-row-title').click()
  await expectGameplay(page, '点已选中的难度行')
  expect(errors).toEqual([])
})

test('TR11c 开局被拒时（零物件夹具：start() 设 startError 后返回，页面不卸载），同一次点击既读到开局被调用、又读到选中行仍被重新居中', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page, [ZERO_OSZ], 1)
  await expectState(page, '前提', { cursor: DIFF('Zero-S'), selected: 'Zero-S' })
  await expect(page.getByTestId('start-error')).toHaveCount(0)
  await scrollAwayBy(page, -(await listGeometry(page)).scrollTop) // 回到顶部
  const off = Math.abs(await cursorOffsetFromCentre(page, O))
  expect(off, '前提：选中行已被滚离居中线').toBeGreaterThan(40)
  await page.getByTestId('beatmap-row').filter({ hasText: 'Zero-S' }).locator('.ss-row-title').click()
  await expect(page.getByTestId('start-error'), '开局被调用过（零物件被 start() 拒绝）').toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('start-error')).toContainText('没有任何可判定物件')
  await settle(page)
  await expectState(page, '同一次点击之后选中行仍被重新居中', { cursor: DIFF('Zero-S'), selected: 'Zero-S' })
  await expect(page.getByTestId('song-select')).toBeVisible()
  expect(errors).toEqual([])
})

// ---- TR12：没有键盘选中项 ----------------------------------------------------------------------------------

test('TR12a 筛到 0 条之后：Enter 仍用当前全局选中开局（SongSelect.cs:1038-1045 的 Select）；Ctrl+Enter 没有键盘选中项 ⇒ 什么都不做（第二段审查第 1 条）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.getByTestId('search-input').fill('zzzzzz-no-such-title')
  await expect(page.getByTestId('search-match-count')).toHaveText('0 个匹配')
  await expect(page.getByTestId('no-search-results')).toBeVisible()
  await globalSettled(page)
  await expect(selectedVersion(page)).toHaveText('Ash-E')
  await page.keyboard.press('Control+Enter')
  await expectStillOnSongSelect(page, '没有键盘选中项时的 Ctrl+Enter')
  await page.keyboard.press('Enter')
  await expectGameplay(page, '筛到 0 条之后的 Enter')
  expect(errors).toEqual([])
})

test('TR12b 空库：Enter 什么都不发生（没有选中项，没有错误）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Control+Enter')
  await expectStillOnSongSelect(page, '空库的 Enter / ↓')
  await expect(page.getByTestId('empty-library')).toBeVisible()
  expect(errors).toEqual([])
})

// ---- TR13：焦点与目标 --------------------------------------------------------------------------------------

test('TR13a 搜索框有焦点：↑↓←→、Home/End、PageUp/PageDown、Enter、Shift+←→ 照样遍历，且搜索框的文字与光标不被改；字母与空格进搜索框（SearchTextBox.cs:21-64，FilterControl.cs:390,400-411）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const input = page.getByTestId('search-input')
  await input.focus()
  await page.keyboard.type('43m')
  await expect(input).toHaveValue('43m')
  await settle(page)
  const caretAtEnd = () => input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd, el.value.length] as const)
  expect(await caretAtEnd()).toEqual([3, 3, 3])
  await expectState(page, '前提', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })

  await press(page, 'ArrowDown')
  await expectState(page, '↓', { cursor: DIFF('Ash-N'), selected: 'Ash-N' })
  await press(page, 'Home')
  await expectState(page, 'Home（原生会把文本光标移到 0）', { cursor: SET('Ash'), selected: 'Ash-N' })
  expect(await caretAtEnd(), 'Home 不动搜索框的光标').toEqual([3, 3, 3])
  await press(page, 'End')
  await expectState(page, 'End', { cursor: SET('Pine'), selected: 'Ash-N' })
  await press(page, 'PageUp')
  expect(await cursorId(page), 'PageUp 移动了光标（离开末项）').not.toBe(SET('Pine'))
  await press(page, 'ArrowLeft')
  expect(await caretAtEnd(), '← 不移动搜索框的光标（原生会左移一格）').toEqual([3, 3, 3])
  await press(page, 'Shift+ArrowLeft')
  expect(await caretAtEnd(), 'Shift+← 不在搜索框里选中文字（原生会选中一个字符）').toEqual([3, 3, 3])
  await expect(input).toHaveValue('43m')

  // Enter：光标在已选中的难度面板上 ⇒ 开局（放在最后）；空格与字母是文字。
  await press(page, 'Home')
  await page.keyboard.type(' ')
  await expect(input, '空格进搜索框（官方里常驻焦点的搜索框把它当文字吃掉，所以 Space 到不了轮播）').toHaveValue('43m ')
  await page.keyboard.type('x')
  await expect(input).toHaveValue('43m x')
  await expectStillOnSongSelect(page, '空格与字母')
  expect(errors).toEqual([])
})

test('TR13b 焦点在下拉框 / 复选框上：方向键、Enter 归原生控件，不遍历；F 键穿过（textBoxKeys 的 widget 分支）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await expectState(page, '前提', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })
  const sort = page.getByTestId('sort-select')
  await sort.focus()
  const before = await sort.getAttribute('data-value')
  await page.keyboard.press('ArrowDown')
  await frames(page, 3)
  expect(await sort.getAttribute('data-value'), '下拉框收到了 ↓（收起时 ↓ 直接换到下一项，官方 Dropdown.cs:287-315）').not.toBe(before)
  // 排序换了，光标跟着选中；这里只证明遍历没有发生：选中没有因为 ↓ 而移到别的难度。
  await globalSettled(page)
  await expect(selectedVersion(page)).toHaveText('Ash-E')
  await page.keyboard.press('ArrowRight')
  await frames(page, 3)
  await globalSettled(page)
  await expect(selectedVersion(page), '→ 没有跳集合').toHaveText('Ash-E')
  // F3 穿过下拉框：Options 打开。
  await page.keyboard.press('F3')
  await expect(page.getByTestId('options-panel')).toBeVisible()
  expect(errors).toEqual([])
})

test('TR13c 焦点在按钮 / 面板上：Enter 让给原生激活，不额外开局；Shift+Enter 仍是切换分组', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  // 页脚按钮：键盘 Enter 触发原生 click 打开 Options；若窗口入口也处理了 Enter，会同时对光标项（已选中的难度）开局。
  await page.getByTestId('footer-options').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('options-panel')).toBeVisible()
  await expectStillOnSongSelect(page, '页脚按钮上的 Enter')
  await page.getByTestId('footer-options-close').click()
  await expect(page.getByTestId('options-panel')).toHaveCount(0)

  // 面板：Tab 能到达的集合面板上 Enter ⇒ 面板自己的激活（选它的推荐难度），不是对光标项（已选中的 Ash-E）开局。
  const birch = page.getByTestId('beatmap-set').filter({ hasText: setTitle('Birch') })
  await birch.focus()
  await page.keyboard.press('Enter')
  const birchRec = await recommended(setByKey('Birch'))
  await globalSettled(page)
  await expect(selectedVersion(page)).toHaveText(birchRec)
  await expectStillOnSongSelect(page, '集合面板上的 Enter')
  expect(errors).toEqual([])
})

// ---- TR14：浮层 --------------------------------------------------------------------------------------------

test('TR14a Mods 浮层开着：遍历键与 Enter 不处理（OverlayContainer.BlockNonPositionalInput）；F1 关闭，F3 无效', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.keyboard.press('F1')
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('PageDown')
  await frames(page, 4)
  await globalSettled(page)
  await expect(selectedVersion(page), 'Mods 开着时 ↓ 不改选中').toHaveText('Ash-E')
  await page.keyboard.press('F3')
  await frames(page, 3)
  await expect(page.getByTestId('options-panel'), 'Mods 开着时 F3 无效（官方 Options 按钮被藏起）').toHaveCount(0)
  await page.keyboard.press('F1')
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  // 43u 改（原值：Enter 在 F3 之前按，之后 Mods 仍开着；新值：Enter 单独放在最后，读「不开局」且 Mods 浮层关上）。理由：43u 照官方接上了浮层自己的 Select——
  // 没有搜索词时 Enter 关掉 Mods 浮层（`ModSelectOverlay.cs:612-620`），所以 Enter 之后浮层已经关了，原来排在它后面的「F3 无效」读到的是浮层关掉之后的 F3。
  await page.keyboard.press('F1')
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await page.keyboard.press('Enter')
  await expectStillOnSongSelect(page, 'Mods 开着时的 Enter')
  await expect(page.getByTestId('mods-overlay'), 'Mods 开着、没有搜索词时 Enter 关掉浮层').toHaveCount(0)
  expect(errors).toEqual([])
})

test('TR14b Options 开着：遍历照常生效，选中一变面板就收起（FooterButtonOptions.cs:59-62）；F3 再按关闭', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.keyboard.press('F3')
  await expect(page.getByTestId('options-panel')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await globalSettled(page)
  await expect(selectedVersion(page)).toHaveText('Ash-N')
  await expect(page.getByTestId('options-panel'), '选中一变 Options 面板收起').toHaveCount(0)
  await page.keyboard.press('F3')
  await expect(page.getByTestId('options-panel')).toBeVisible()
  await page.keyboard.press('F3')
  await expect(page.getByTestId('options-panel')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('TR14d 确认对话框开着：遍历键、F1 不处理（DialogOverlay.BlockNonPositionalInput）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.keyboard.press('Shift+Delete')
  await expect(page.locator('[role="alertdialog"]')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('F1')
  await frames(page, 4)
  await globalSettled(page)
  await expect(selectedVersion(page)).toHaveText('Ash-E')
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('[role="alertdialog"]')).toHaveCount(0)
  expect(errors).toEqual([])
})

// ---- TR15：输入法 ------------------------------------------------------------------------------------------

test('TR15 输入法组合中（isComposing / keyCode 229 / key Process）：不遍历、不开局；同一个合成事件去掉输入法标记 ⇒ 照常遍历（对照）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  // 前提：合成的 keyCode 真能带 229（Chromium 的 KeyboardEventInit 支持 keyCode）。
  expect(await page.evaluate(() => new KeyboardEvent('keydown', { key: 'Process', code: 'ArrowDown', keyCode: 229 }).keyCode)).toBe(229)
  await expectState(page, '前提', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })
  await dispatchKeys(page, [['ArrowDown', 'ArrowDown', { isComposing: true }]])
  await frames(page, 4)
  await expectState(page, 'isComposing 的 ↓', { cursor: DIFF('Ash-E'), selected: 'Ash-E', centred: false })
  await dispatchKeys(page, [['Process', 'ArrowDown', { keyCode: 229 }]])
  await frames(page, 4)
  await expectState(page, 'keyCode 229 的 ↓', { cursor: DIFF('Ash-E'), selected: 'Ash-E', centred: false })
  await dispatchKeys(page, [['Enter', 'Enter', { isComposing: true }]])
  await expectStillOnSongSelect(page, 'isComposing 的 Enter')
  // 焦点在 body（不是文本控件）：这时挡住输入法键的只剩 gate 自己的那一条——`textBoxKeys` 的组合守卫只对文本控件生效，上面三条在搜索框有焦点时被它先挡掉了。
  await blurToBody(page)
  await dispatchKeys(page, [['ArrowDown', 'ArrowDown', { isComposing: true }]])
  await frames(page, 4)
  await expectState(page, '焦点在 body：isComposing 的 ↓', { cursor: DIFF('Ash-E'), selected: 'Ash-E', centred: false })
  await dispatchKeys(page, [['Process', 'ArrowDown', { keyCode: 229 }]])
  await frames(page, 4)
  await expectState(page, '焦点在 body：keyCode 229 的 ↓', { cursor: DIFF('Ash-E'), selected: 'Ash-E', centred: false })
  await dispatchKeys(page, [['Enter', 'Enter', { isComposing: true }]])
  await expectStillOnSongSelect(page, '焦点在 body：isComposing 的 Enter')
  await dispatchKeys(page, [['ArrowDown', 'ArrowDown']])
  await frames(page, 3)
  await settle(page)
  await expectState(page, '对照：同样的 ↓ 没有输入法标记', { cursor: DIFF('Ash-N'), selected: 'Ash-N' })
  expect(errors).toEqual([])
})

// ---- TR16：F1 / F3 ----------------------------------------------------------------------------------------

test('TR16a F1 / F3（搜索框有焦点）：F1 打开 Mods 且焦点进 Mods 搜索框、打字能筛选；再按 F1 关闭、焦点回搜索框；F3 同理；Mods 开着时 F3 无效', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  expect(await activeTestId(page), '前提：焦点在搜索框').toBe('search-input')

  await page.keyboard.press('F1')
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await expect.poll(() => activeTestId(page), { message: 'F1 打开后焦点进 Mods 搜索框（D180）' }).toBe('mod-panel-search')
  await page.keyboard.type('hard')
  await expect(page.getByTestId('mod-panel-search')).toHaveValue('hard')
  await expect(page.getByTestId('mod-chip-hr'), '输入 hard 之后 Hard Rock 还在').toHaveCount(1)
  await expect(page.getByTestId('mod-chip-ez'), 'Easy 被筛掉').toHaveCount(0)
  await page.keyboard.press('F3')
  await frames(page, 3)
  await expect(page.getByTestId('options-panel')).toHaveCount(0)
  await page.keyboard.press('F1')
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  await expect.poll(() => activeTestId(page), { message: 'F1 关闭后焦点回搜索框（热键打开属于「其他」打开方式）' }).toBe('search-input')

  await page.keyboard.press('F3')
  await expect(page.getByTestId('options-panel')).toBeVisible()
  await page.keyboard.press('F3')
  await expect(page.getByTestId('options-panel')).toHaveCount(0)
  await expect.poll(() => activeTestId(page), { message: 'F3 关闭后焦点回搜索框' }).toBe('search-input')
  expect(errors).toEqual([])
})

test('TR16b 按住 F1：自动重复吃掉、不重复触发（ScreenFooterButton.cs:225-231）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.keyboard.down('F1')
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await page.keyboard.down('F1') // repeat: true
  await frames(page, 4)
  await expect(page.getByTestId('mods-overlay'), '重复键不再切换').toBeVisible()
  await page.keyboard.up('F1')
  expect(errors).toEqual([])
})

// ---- TR17：改键 --------------------------------------------------------------------------------------------

async function rebind(page: Page, category: string, action: string, key: string): Promise<void> {
  // 子面板已经开着（同一条用例里第二次改键）时「配置」按钮在 inert 的主面板里，点不到，所以只在还没开时才开（32d 修复）。
  if (!(await page.getByTestId('keybinds-panel').isVisible())) await openKeybindsSubPanel(page)
  await page.getByTestId('keybinds-tab-global').click()
  await selectOption(page.getByTestId('keybinds-global-category-select'), category)
  const slot = page.locator(`[data-testid="keybinds-slot"][data-action="${action}"][data-slot-index="0"]`)
  await slot.click()
  await page.keyboard.press(key)
  await expect(slot).toHaveText(key)
}

// 一条用例里连续改两个键（TR17）：32e（5f5c822）修掉 `KeybindsPanel` 的 `DataCloneError` 之后，同一次会话里改第二次键能正常落盘（设置页把改键数组按 `$state.raw` 存，不再把 Svelte 的代理写进 IndexedDB）。
// 拔线：`KeybindsPanel.svelte` 三处 `$state.raw` 换回 `$state` ⇒ 第二次改键抛 `DataCloneError`，`collectPageErrors` 收到页面错误，本条红（拔线副本见报告）。
test('TR17 改键：一条会话里连续改两个键——selectNext 改到 F8、toggleModSelection 改到 F9；旧键 ↓ / F1 不再生效，新键 F8 / F9 生效——走的是改键表，不是写死的键', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await rebind(page, 'general', 'selectNext', 'F8')
  await rebind(page, 'songSelect', 'toggleModSelection', 'F9')
  expect(errors, '两次改键都不报页面错误（32e 之后 DataCloneError 不再出现）').toEqual([])
  // 原值 → 新值（32d 修复）：子面板开着时主面板的「关闭」是 inert 的，点不到；先用返回钮收回子面板再关抽屉。
  await closeKeybindsSubPanel(page)
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await page.getByTestId('search-input').focus()

  await expectState(page, '前提', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })
  await press(page, 'ArrowDown')
  await expectState(page, '旧键 ↓ 不再遍历', { cursor: DIFF('Ash-E'), selected: 'Ash-E', centred: false })
  await press(page, 'F8')
  await expectState(page, '新键 F8 遍历', { cursor: DIFF('Ash-N'), selected: 'Ash-N' })

  await page.keyboard.press('F1')
  await frames(page, 3)
  await expect(page.getByTestId('mods-overlay'), '旧键 F1 不再打开 Mods').toHaveCount(0)
  await page.keyboard.press('F9')
  await expect(page.getByTestId('mods-overlay'), '新键 F9 打开 Mods').toBeVisible()
  expect(errors).toEqual([])
})

// ---- TR18–TR20（43m-b）：滚轮与右键绝对滚动 -----------------------------------------------------------------

type Point = { x: number; y: number }

/** 写入 `scrollTop` 取整一次、读回取整一次：转发的滚轮一步到位，`scrollTop += deltaY` 的实测位移与 deltaY 最多差这么多。 */
const ROUND_TOL = 0.5 + 0.5

/** 轮播盒本地坐标 y = 0 的视口 y 与轮播盒高（小数 px）：右键绝对滚动在轮播盒高的 1/4、3/4 处按下 / 拖到。
 *  136：列表带出血、上下伸进筛选栏与页脚下面，官方的滚动容器是出血之前的轮播盒（占位盒 `beatmap-sets-box`），按它取点。 */
async function listBox(page: Page): Promise<{ top: number; viewport: number }> {
  return page.getByTestId('beatmap-sets-box').evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { top: r.top, viewport: r.height }
  })
}

/** 鼠标移到 `at`，（可选）按住修饰键，真实滚轮滚 `deltaY` 像素，松开修饰键，等几帧。 */
async function wheelAt(page: Page, at: Point, deltaY: number, modifiers: readonly ('Alt' | 'Control' | 'Shift' | 'Meta')[] = []): Promise<void> {
  await page.mouse.move(at.x, at.y)
  for (const m of modifiers) await page.keyboard.down(m)
  await page.mouse.wheel(0, deltaY)
  for (const m of [...modifiers].reverse()) await page.keyboard.up(m)
  await frames(page, 3)
}

async function scrollTopOf(page: Page): Promise<number> {
  return (await listScroll(page)).scrollTop
}

/** 滚动位置没变（动画与取整留 0.5）。 */
async function expectScrollUnchanged(page: Page, before: number, what: string): Promise<void> {
  await settle(page)
  const now = await scrollTopOf(page)
  expect(Math.abs(now - before), `${what}：列表不该动（${before} → ${now}）`).toBeLessThanOrEqual(0.5)
}

test('TR18a 滚轮：中列与右列边距里的纯滚轮转发到列表（一步到位，位移 = deltaY，向下为正），窗口里读到它被 preventDefault（Carousel.ScrollContainer.cs:51）', async ({ page }) => {
  // 拔线：`<main>` 上的 wheel 监听不接线 / `routeWheel` 对 open 区不转发 → 列表不动，红。
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const pts = await pointerPoints(page, O.u)
  expect(await elementAt(page, pts.middle, 'ss-body'), '夹具自检：中列的点落在 .ss-body 的空轨道上').toBe(true)
  expect(await elementAt(page, pts.rightEdge, 'ss-col-right'), '夹具自检：右列边距的点落在 .ss-col-right 上').toBe(true)
  await recordWheels(page)
  await settle(page)
  const s0 = await listScroll(page)
  expect(s0.max - s0.scrollTop, '夹具自检：下面至少还有 300 px 可滚').toBeGreaterThan(300)

  await wheelAt(page, pts.middle, 120)
  const down = (await listScroll(page)).scrollTop
  expect(Math.abs(down - s0.scrollTop - 120), `中列向下 120：${s0.scrollTop} → ${down}`).toBeLessThanOrEqual(ROUND_TOL)
  await wheelAt(page, pts.middle, -120)
  const back = (await listScroll(page)).scrollTop
  expect(Math.abs(back - s0.scrollTop), `中列向上 120 回到原位：${down} → ${back}`).toBeLessThanOrEqual(ROUND_TOL)
  await wheelAt(page, pts.rightEdge, 120)
  const edge = (await listScroll(page)).scrollTop
  expect(Math.abs(edge - s0.scrollTop - 120), `右列边距向下 120：${back} → ${edge}`).toBeLessThanOrEqual(ROUND_TOL)

  const wheels = await takeWheels(page)
  expect(wheels.map((w) => w.deltaY), '三次滚轮的 deltaY').toEqual([120, -120, 120])
  expect(wheels.map((w) => w.defaultPrevented), '三次都被 preventDefault（转发了，不能再让浏览器原生处理一遍）').toEqual([true, true, true])
  expect(errors).toEqual([])
})

test('TR18b 滚轮：左列纯滚轮——列表不动、不拦（官方左列吞纯滚轮，LeftSideInteractionContainer.cs:27-30）；列表盒内的纯滚轮——原生滚、不拦、不会被转发再叠一次；页脚——列表不动、不拦', async ({ page }) => {
  // 拔线：去掉左列判定（`inLeftSideArea` 恒假）→ 左列的滚轮被转发，红；去掉列表内的「原生滚」判定（list 区也转发）→ 位移翻倍、且被 preventDefault，红；
  //       去掉页脚排除（`closest('.ss-body')` 恒真）→ 页脚的滚轮被转发，红。
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const pts = await pointerPoints(page, O.u)
  expect(await elementAt(page, pts.left, 'left'), '夹具自检：左列的点落在 .ss-col-left 里').toBe(true)
  expect(await elementAt(page, pts.list, 'panel'), '夹具自检：列表的点落在面板上').toBe(true)
  expect(await elementAt(page, pts.footer, 'footer'), '夹具自检：页脚的点落在 .ss-footer 里').toBe(true)
  await recordWheels(page)
  await settle(page)

  const s0 = await scrollTopOf(page)
  await wheelAt(page, pts.left, 120)
  await expectScrollUnchanged(page, s0, '左列纯滚轮')
  await wheelAt(page, pts.footer, 120)
  await expectScrollUnchanged(page, s0, '页脚纯滚轮')
  const blocked = await takeWheels(page)
  expect(blocked.map((w) => w.defaultPrevented), '左列、页脚的滚轮都没被拦（左列自己的原生滚动保留）').toEqual([false, false])

  await wheelAt(page, pts.list, 120)
  await settle(page)
  const native = (await scrollTopOf(page)) - s0
  const listWheels = await takeWheels(page)
  expect(listWheels.map((w) => w.defaultPrevented), '列表盒内的纯滚轮不拦（原生滚）').toEqual([false])
  // 原生滚了，而且只滚了一次：若转发再叠一次，位移是原生的两倍（转发的步长 = deltaY = 120）。
  expect(native, '原生滚动向下').toBeGreaterThan(0)
  expect(native, '位移不超过一次原生滚动（120 px）').toBeLessThanOrEqual(120 + ROUND_TOL)
  expect(errors).toEqual([])
})

test('TR18c 滚轮修饰键：Alt+滚轮在列表 / 左列 / 中列都被 preventDefault 且不滚（官方 Alt 让给音量，OsuScrollContainer.cs:60-66）；Ctrl / Shift / Meta+滚轮不拦、不转发', async ({ page }) => {
  // 拔线：去掉 Alt 判定 → Alt+滚轮在中列被转发（列表动）、在列表里没被拦（原生滚），红；去掉 Ctrl / Shift / Meta 判定 → 中列的 Ctrl+滚轮被转发，红。
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const pts = await pointerPoints(page, O.u)
  await recordWheels(page)
  await settle(page)
  const s0 = await scrollTopOf(page)

  // 真实滚轮 + 真实 Alt（列表盒内：不 preventDefault 的话浏览器会原生滚）。
  await wheelAt(page, pts.list, 120, ['Alt'])
  await expectScrollUnchanged(page, s0, '列表内 Alt+滚轮')
  expect((await takeWheels(page)).map((w) => [w.altKey, w.defaultPrevented]), '列表内 Alt+滚轮被拦').toEqual([[true, true]])

  // 合成事件（没有原生默认动作，只看产品处理器）：三个区的 Alt。
  for (const [name, at] of [['左列', pts.left], ['中列', pts.middle], ['列表', pts.list]] as const) {
    const r = await dispatchSynthetic(page, at, { type: 'wheel', deltaY: 120, altKey: true })
    expect(r.prevented, `${name} Alt+滚轮被拦`).toBe(true)
    await expectScrollUnchanged(page, s0, `${name} Alt+滚轮`)
  }
  // 38f 改（新增这一步）：上面的 Alt+滚轮调了音量，音量浮层在屏幕左侧竖直居中出现、1000 ms 后才收起（`VolumeOverlay.cs:193`），左列的取样点正被音量条盖着；
  // 音量条自己收任何滚轮（`VolumeMeter.cs:388-392`，不看修饰键），那是对的，但不是这条用例要量的左列。等它收起、左列的点重新落在左列上再量。
  await expect(page.getByTestId('volume-overlay')).toBeHidden()
  expect(await elementAt(page, pts.left, 'left'), '夹具自检：左列的点落在 .ss-col-left 里').toBe(true)
  // 修饰键 Ctrl / Shift / Meta：不拦（浏览器缩放、横向滚动）、不转发；中列最能暴露「被转发」。
  for (const mod of ['ctrlKey', 'shiftKey', 'metaKey'] as const) {
    for (const [name, at] of [['中列', pts.middle], ['左列', pts.left], ['列表', pts.list]] as const) {
      const r = await dispatchSynthetic(page, at, { type: 'wheel', deltaY: 120, [mod]: true })
      expect(r.prevented, `${name} ${mod}+滚轮不拦`).toBe(false)
      await expectScrollUnchanged(page, s0, `${name} ${mod}+滚轮`)
    }
  }
  expect(errors).toEqual([])
})

test('TR18d 滚轮 deltaMode：行模式 × 40 px、页模式 × 列表视口高（本仓约定；官方没有 deltaMode）', async ({ page }) => {
  // 拔线：去掉 deltaMode 换算 → 3 行只滚 3 px、1 页只滚 1 px，红。
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const pts = await pointerPoints(page, O.u)
  await settle(page)
  const s0 = await listScroll(page)
  expect(s0.max - s0.scrollTop, '夹具自检：下面至少还有 120 + 视口高 px 可滚').toBeGreaterThan(120 + s0.clientHeight)

  await dispatchSynthetic(page, pts.middle, { type: 'wheel', deltaY: 3, deltaMode: 1 })
  const afterLines = await scrollTopOf(page)
  expect(Math.abs(afterLines - s0.scrollTop - 3 * 40), `3 行 = 120 px：${s0.scrollTop} → ${afterLines}`).toBeLessThanOrEqual(ROUND_TOL)
  await dispatchSynthetic(page, pts.middle, { type: 'wheel', deltaY: -2, deltaMode: 1 })
  const afterBack = await scrollTopOf(page)
  expect(Math.abs(afterBack - afterLines + 2 * 40), `−2 行 = −80 px：${afterLines} → ${afterBack}`).toBeLessThanOrEqual(ROUND_TOL)
  await dispatchSynthetic(page, pts.middle, { type: 'wheel', deltaY: 1, deltaMode: 2 })
  const afterPage = await scrollTopOf(page)
  expect(Math.abs(afterPage - afterBack - s0.clientHeight), `1 页 = 视口高 ${s0.clientHeight} px：${afterBack} → ${afterPage}`).toBeLessThanOrEqual(ROUND_TOL)
  expect(errors).toEqual([])
})

test('TR18e 滚轮不转发的场合：筛选栏里、Mods 浮层开着；关掉浮层之后同一个点又能转发（对照）', async ({ page }) => {
  // 拔线：去掉筛选栏排除 → 筛选栏的滚轮被转发，红。Mods 浮层开着时点到的是遮罩（在 `.ss-body` 之外），「判成 outside」与「浮层闸 `overlayOpen`」是两道独立的挡法，单拔任何一道都仍绿，
  //       所以这一条用成对的拔线：outside 不再挡 + 浮层闸恒开 → Mods 开着时滚轮被转发，红（拔线补丁里 W14）。
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const pts = await pointerPoints(page, O.u)
  await settle(page)
  const s0 = await scrollTopOf(page)
  const controls = await dispatchSynthetic(page, pts.controls, { type: 'wheel', deltaY: 120 }, '[data-testid="song-select-controls"]')
  expect(controls.prevented, '筛选栏的滚轮不拦').toBe(false)
  await expectScrollUnchanged(page, s0, '筛选栏纯滚轮')

  await page.keyboard.press('F1')
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await recordWheels(page)
  await wheelAt(page, pts.middle, 120)
  await expectScrollUnchanged(page, s0, 'Mods 浮层开着时中列的纯滚轮')
  expect((await takeWheels(page)).map((w) => w.defaultPrevented), 'Mods 浮层开着：滚轮不拦').toEqual([false])

  await page.keyboard.press('F1')
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  await settle(page)
  const beforeLast = await scrollTopOf(page)
  await wheelAt(page, pts.middle, 120)
  const after = await scrollTopOf(page)
  expect(Math.abs(after - beforeLast - 120), `浮层关掉之后同一个点转发 120：${beforeLast} → ${after}`).toBeLessThanOrEqual(ROUND_TOL)
  expect(errors).toEqual([])
})

// 绝对滚动：右键在中列空白处（`.ss-body` 的空轨道）按下，指针在列表盒本地坐标 y = 视口高的 1/4、3/4 处。
// 期望值 = `absoluteScrollExpected`（本文件独立写的官方公式，输入全部来自 DOM），公差 = `absoluteScrollTolerance`（写入取整 + 读回取整 + 内容高取整的影响）。
async function expectAbsoluteScroll(page: Page, clientY: number, what: string): Promise<number> {
  await frames(page, 3)
  await settle(page)
  const { expected, tolerance } = await absoluteScrollPrediction(page, O.u, clientY)
  const actual = await scrollTopOf(page)
  expect(Math.abs(actual - expected), `${what}：scrollTop ${actual}，公式预测 ${expected.toFixed(2)}，公差 ${tolerance.toFixed(2)}`).toBeLessThanOrEqual(tolerance)
  return expected
}

test('TR19a 右键绝对滚动：空白处按下、拖到视口高 1/4 与 3/4、松开——scrollTop 落到公式预测值；按下到松开之间浏览器发的原生 contextmenu 恰好一条、被吞（不论平台顺序）；松开后的合成 contextmenu 不被吞、指针再动不再跟（Carousel.ScrollContainer.cs:193-231，OsuScrollContainer.cs:76-82）', async ({ page }) => {
  // 拔线：公式漏掉滚动条半高（`F(bar)·0.5`）→ 两处读数都偏几百 px，红；留白写成 5/5 → 红；去掉滚动条最小高 → 用例里内容高下不影响，由单测兜；
  //       去掉「进行中吞 contextmenu」→ 手势二里按住期间的合成 contextmenu 没被拦，红；去掉「松开后欠一次」→ 手势一里松开后的原生 contextmenu 没被拦，红；
  //       去掉松开结束（`pointerup` 不收）→ 松开后立即派发的合成 contextmenu 仍被当「进行中」吞掉，「没有残留」那条红；`pointerup` 与 `pointermove` 里 `buttons` 的检查同时去掉 → 松开后指针移动仍在滚，红
  //       （只去其一是双保险下仍绿，见拔线补丁里 R2）。
  // 两个手势分开（47p）：手势一只数浏览器原生发出的 contextmenu——Linux 在按下时来、Windows 在松开之后来，计数一样；手势二在按住期间派发合成的 contextmenu。
  // 同一手势里先注入合成事件，Linux 顺序下会把欠的那一次消费掉，所以不放在一起。
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const pts = await pointerPoints(page, O.u)
  expect(await elementAt(page, pts.middle, 'ss-body'), '夹具自检：按下的点是中列空白').toBe(true)
  const box = await listBox(page)
  const y1 = box.top + box.viewport / 4
  const y2 = box.top + (3 * box.viewport) / 4
  await recordContextMenus(page)
  await settle(page)

  await page.mouse.move(pts.middle.x, y1)
  await page.mouse.down({ button: 'right' })
  const at1 = await expectAbsoluteScroll(page, y1, '按下在 1/4 处')
  await page.mouse.move(pts.middle.x, y2, { steps: 6 })
  const at2 = await expectAbsoluteScroll(page, y2, '按住拖到 3/4 处')
  expect(at2 - at1, '夹具自检：两个位置的预测值相差足够远，判别才有意义').toBeGreaterThan(100)
  const held = await scrollTopOf(page)
  await page.mouse.up({ button: 'right' })
  await frames(page, 3)
  // 只数原生的（trusted）：Linux 的那一条在按下时已经记下，Windows 的在这里（松开之后）。合成事件本段没有派发。
  const natives = (await takeContextMenus(page)).filter((m) => m.trusted)
  expect(natives.map((m) => m.defaultPrevented), '按下到松开之间浏览器发的原生 contextmenu：恰好一条，被吞').toEqual([true])
  const residue = await dispatchSynthetic(page, pts.middle, { type: 'contextmenu' })
  expect(residue.prevented, '没有残留：松开之后的合成 contextmenu 不被吞').toBe(false)

  await page.mouse.move(pts.middle.x, y1, { steps: 4 })
  await expectScrollUnchanged(page, held, '松开之后指针移回 1/4 处')

  // 手势二（独立的一次按住）：按住期间到来的 contextmenu 被吞。Linux / macOS 的原生顺序就是这样（pointerdown → contextmenu → pointerup）；
  // Windows 上原生的 contextmenu 在松开之后，走不到这一支，所以用合成事件直接测。
  await page.mouse.move(pts.middle.x, y1)
  await page.mouse.down({ button: 'right' })
  const during = await dispatchSynthetic(page, pts.middle, { type: 'contextmenu' })
  expect(during.prevented, '按住期间到来的 contextmenu 被吞').toBe(true)
  await page.mouse.up({ button: 'right' })
  await frames(page, 3)
  await takeContextMenus(page) // 清掉手势二的记录（它的松开后原生 contextmenu 不在这里计数）
  expect(errors).toEqual([])
})

test('TR19b 右键不开始绝对滚动：面板上、左列、筛选栏、页脚——按住拖动时列表不动，原生菜单不被吞（官方 Panel 是 IHasContextMenu：Panel.cs:29；左列 OnMouseDown => true：LeftSideInteractionContainer.cs:32）', async ({ page }) => {
  // 拔线：去掉面板排除 → 面板上按下就开始滚，红；去掉左列排除 → 左列按下就开始滚，红；去掉筛选栏排除 / 页脚排除 → 各自红；去掉「只有右键」的判断 → 中列空白处的左键按下也开始滚，红。
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const pts = await pointerPoints(page, O.u)
  const box = await listBox(page)
  await recordContextMenus(page)
  await settle(page)
  const cases: Array<[string, Point]> = [
    ['面板上', pts.list],
    ['左列', pts.left],
    ['筛选栏', pts.controls],
    ['页脚', pts.footer],
  ]
  for (const [name, at] of cases) {
    const before = await scrollTopOf(page)
    await page.mouse.move(at.x, at.y)
    await page.mouse.down({ button: 'right' })
    // 按住期间把指针拖到列表盒 3/4 高度：若开始了绝对滚动，列表会跟过去。
    await page.mouse.move(pts.middle.x, box.top + (3 * box.viewport) / 4, { steps: 5 })
    await frames(page, 3)
    await expectScrollUnchanged(page, before, `${name}按下右键并拖动`)
    await page.mouse.up({ button: 'right' })
    await frames(page, 3)
    // 浏览器发 contextmenu 的时机随系统：Windows 在松开时（目标是松开处的中列空白），Linux / macOS 在按下时（目标是按下处）。所以不按「哪一格」写死期望，
    // 只认：恰好一次；目标不在菜单宿主里 ⇒ 没被吞（原生菜单照常）；目标在面板上 ⇒ 被面板自己的菜单接管（43v，官方 `Panel` 是 `IHasContextMenu`，`Panel.cs:29`）。
    // 右键拖动的绝对滚动不得吞掉它们（官方在 `IHasContextMenu` 上根本不开始滚：`Carousel.ScrollContainer.cs:193-205`）。
    const menus = await takeContextMenus(page)
    expect(menus, `${name}：恰好一次 contextmenu`).toHaveLength(1)
    expect(menus[0]!.defaultPrevented, `${name}：contextmenu 只被菜单宿主（面板）接管，别处的原生菜单照常（目标在面板上：${menus[0]!.onMenuHost}）`).toBe(menus[0]!.onMenuHost)
  }
  // 对照：中列空白处是会开始的地方，但只认右键——左键按下并拖动，列表不动。
  const beforeLeft = await scrollTopOf(page)
  await page.mouse.move(pts.middle.x, pts.middle.y)
  await page.mouse.down({ button: 'left' })
  await page.mouse.move(pts.middle.x, box.top + (3 * box.viewport) / 4, { steps: 5 })
  await frames(page, 3)
  await expectScrollUnchanged(page, beforeLeft, '中列空白处按下左键并拖动')
  await page.mouse.up({ button: 'left' })
  expect(errors).toEqual([])
})

test('TR19c 绝对滚动把 userScrolling 置真：绝对滚到远处之后筛选变了，列表不立即居中回选中项（UserTrackingScrollContainer.cs:50-54，Carousel.cs:417-418）', async ({ page }) => {
  // 拔线：去掉 `userScrolling = true` → 筛选完成时立即居中，scrollTop 被拉回选中项，红。
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const pts = await pointerPoints(page, O.u)
  const box = await listBox(page)
  await settle(page)
  const centred = await listScroll(page)

  await page.mouse.move(pts.middle.x, box.top + (3 * box.viewport) / 4)
  await page.mouse.down({ button: 'right' })
  await frames(page, 3)
  await settle(page)
  await page.mouse.up({ button: 'right' })
  await frames(page, 3)
  const far = await listScroll(page)
  expect(far.scrollTop - centred.scrollTop, '夹具自检：绝对滚到了离选中项很远的地方').toBeGreaterThan(150)

  // 筛选成「Aa Artist」那 8 个集合（Ash 在内，选中项仍可见）：显示项变了，官方在没有 UserScrolling 时立即居中（`Carousel.cs:414-418`）。
  await page.getByTestId('search-input').fill('Aa Artist')
  await expect.poll(async () => (await listScroll(page)).max, { message: '筛选之后列表变短' }).toBeLessThan(far.max - 100)
  await frames(page, 3)
  await settle(page)
  const after = await listScroll(page)
  expect(Math.abs(after.scrollTop - Math.min(far.scrollTop, after.max)), `没被拉回居中：绝对滚到 ${far.scrollTop}，筛选后可滚范围 ${after.max}，现在 ${after.scrollTop}`).toBeLessThanOrEqual(ROUND_TOL)
  expect(Math.abs(after.scrollTop - centred.scrollTop), '确实不在选中项居中的位置').toBeGreaterThan(100)
  expect(errors).toEqual([])
})

test('TR19d 右键绝对滚动的结束：按住期间左键点一下不结束会话；pointercancel、窗口失焦才结束，结束之后指针再动不再跟', async ({ page }) => {
  // 拔线：松开处理器不看是哪个键（左键松开也结束）→ 左键点一下之后拖动不再跟，红；pointercancel 处理器不收 → 取消之后右键仍按着、移动仍在滚，红；
  //       失焦处理器里不结束绝对滚动 → 失焦之后移动仍在滚，红。
  const errors = collectPageErrors(page)
  await openLibrary(page)
  const pts = await pointerPoints(page, O.u)
  expect(await elementAt(page, pts.middle, 'ss-body'), '夹具自检：按下的点是中列空白').toBe(true)
  const box = await listBox(page)
  const y1 = box.top + box.viewport / 4
  const y2 = box.top + (3 * box.viewport) / 4
  await settle(page)

  await page.mouse.move(pts.middle.x, y1)
  await page.mouse.down({ button: 'right' })
  const at1 = await expectAbsoluteScroll(page, y1, '按下在 1/4 处')
  // 按住右键期间左键点一下（官方 `OnMouseUp` 只认右键，`Carousel.ScrollContainer.cs:207-212`）。
  // Chromium 的按键并发规则：已有一个键按着时，另一个键的按下、松开只产生 pointermove（`buttons` 变化），不产生 pointerdown / pointerup；所以产品里 `button === 2` 的判断在鼠标上没有可观察的差别
  // （拔线补丁里 L1 是等价变异体）。这里把事件记下来写进 annotations，前提若变了（有 pointerup 了）读数里看得到。
  await page.evaluate(() => {
    const g = globalThis as { __ow43mbPtr?: string[] }
    g.__ow43mbPtr = []
    for (const type of ['pointerdown', 'pointerup'] as const) window.addEventListener(type, (e) => g.__ow43mbPtr!.push(`${type}:${e.button}`), true)
  })
  await page.mouse.down({ button: 'left' })
  await page.mouse.up({ button: 'left' })
  test.info().annotations.push({ type: 'chorded-left-click-events', description: JSON.stringify(await page.evaluate(() => (globalThis as { __ow43mbPtr?: string[] }).__ow43mbPtr)) })
  await page.mouse.move(pts.middle.x, y2, { steps: 6 })
  const at2 = await expectAbsoluteScroll(page, y2, '左键点一下之后右键仍在拖，滚到 3/4 处')
  expect(at2 - at1, '夹具自检：两个位置的预测值相差足够远').toBeGreaterThan(100)

  // pointercancel（触摸被系统接管、拖拽开始等）：会话结束；右键物理上仍按着，移动不再跟。
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })))
  const afterCancel = await scrollTopOf(page)
  await page.mouse.move(pts.middle.x, y1, { steps: 4 })
  await expectScrollUnchanged(page, afterCancel, 'pointercancel 之后指针移回 1/4 处')
  await page.mouse.up({ button: 'right' })

  // 窗口失焦（浏览器切走时不补发 pointerup）：重新按下开始，失焦后移动不再跟。
  await page.mouse.move(pts.middle.x, y1)
  await page.mouse.down({ button: 'right' })
  await expectAbsoluteScroll(page, y1, '重新按下在 1/4 处')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  const afterBlur = await scrollTopOf(page)
  await page.mouse.move(pts.middle.x, y2, { steps: 6 })
  await expectScrollUnchanged(page, afterBlur, '窗口失焦之后指针移到 3/4 处')
  await page.mouse.up({ button: 'right' })
  expect(errors).toEqual([])
})

test('TR20 absoluteScrollSongList：改键表里把它绑到 F8，按住 F8 就在最近一次指针位置开始，按住期间移动指针持续滚，松开 F8 后不再跟（Carousel.ScrollContainer.cs:171-191）', async ({ page }) => {
  // 拔线：按下不开始（动作表命中后不调 `startAbsoluteScrollFromKey`）→ 按住 F8 列表不动，红；动作表不认这个动作（`ACTION_PRIORITY` 里去掉）→ 同，红；松开不结束（`handleSongSelectKeyup` 不收）→ 松开后指针移动仍在滚，红；
  //       开始时不取最近一次指针位置 → 指针停在 1/4 处按下，滚到的不是 1/4 处的预测值，红。
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await rebind(page, 'songSelect', 'absoluteScrollSongList', 'F8')
  await closeKeybindsSubPanel(page) // 子面板开着时主面板的「关闭」是 inert 的，先收回子面板（32d 修复）
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await page.getByTestId('search-input').focus()

  const pts = await pointerPoints(page, O.u)
  const box = await listBox(page)
  const y1 = box.top + box.viewport / 4
  const y2 = box.top + (3 * box.viewport) / 4
  await settle(page)
  const s0 = await scrollTopOf(page)

  // 指针先停在 1/4 处，再按住 F8：不需要再动指针，开始时就滚到那里。
  await page.mouse.move(pts.middle.x, y1)
  await settle(page)
  expect(Math.abs((await scrollTopOf(page)) - s0), '前提：只移动指针（没按 F8）列表不动').toBeLessThanOrEqual(0.5)
  await page.keyboard.down('F8')
  const at1 = await expectAbsoluteScroll(page, y1, '按下 F8（指针停在 1/4 处）')
  await page.mouse.move(pts.middle.x, y2, { steps: 6 })
  const at2 = await expectAbsoluteScroll(page, y2, '按住 F8 把指针拖到 3/4 处')
  expect(at2 - at1, '夹具自检：两个位置的预测值相差足够远').toBeGreaterThan(100)
  const held = await scrollTopOf(page)

  await page.keyboard.up('F8')
  await frames(page, 2)
  await page.mouse.move(pts.middle.x, y1, { steps: 4 })
  await expectScrollUnchanged(page, held, '松开 F8 之后指针移回 1/4 处')
  expect(errors).toEqual([])
})

test('TR20b absoluteScrollSongList 的失焦与自动重复：按住 F8 时窗口失焦——会话结束、之后移动不再跟；键仍按着（回来时浏览器发自动重复）不重新开始（官方按住的键只触发一次 OnPressed）', async ({ page }) => {
  // 拔线：失焦处理器不结束绝对滚动 → 失焦之后移动仍在滚，红；自动重复不被「吃掉」（`REPEAT_CONSUMED` 里去掉）→ 重复键在失焦后的指针位置重新开始，滚到 3/4 处的预测值，红。
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await rebind(page, 'songSelect', 'absoluteScrollSongList', 'F8')
  await closeKeybindsSubPanel(page) // 子面板开着时主面板的「关闭」是 inert 的，先收回子面板（32d 修复）
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await page.getByTestId('search-input').focus()

  const pts = await pointerPoints(page, O.u)
  const box = await listBox(page)
  const y1 = box.top + box.viewport / 4
  const y2 = box.top + (3 * box.viewport) / 4
  await settle(page)

  await page.mouse.move(pts.middle.x, y1)
  await page.keyboard.down('F8')
  const at1 = await expectAbsoluteScroll(page, y1, '按下 F8（指针停在 1/4 处）')
  // 「没动」比的是实测的停点，不是预测值（`at1`）：预测值是小数，实测的 scrollTop 取过整（远端 Linux 存整数），两者本身就差到 0.5，再叠「没动」的 0.5 公差就会擦线
  // （136 远端 c-bleed-green-1：预测 238.426、实测 239，差 0.574）。同一文件其余「没动」的判据（`held`、`afterBlur`）都是读实测值。
  const held = await scrollTopOf(page)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.move(pts.middle.x, y2, { steps: 6 })
  await expectScrollUnchanged(page, held, '失焦之后指针移到 3/4 处')
  const expectedAt2 = (await absoluteScrollPrediction(page, O.u, y2)).expected
  expect(Math.abs(expectedAt2 - at1), '夹具自检：重新开始会滚到别处（两个位置的预测值相差足够远）').toBeGreaterThan(100)
  await page.keyboard.down('F8') // 键仍按着 ⇒ Playwright 发 repeat: true
  await frames(page, 3)
  await expectScrollUnchanged(page, held, '失焦后到来的自动重复键不重新开始')
  await page.keyboard.up('F8')
  expect(errors).toEqual([])
})

// ---- TR21：键盘光标的可见状态（计算样式探针；截图循环见证据目录）------------------------------------------------

test('TR21 键盘光标面板的稳态高亮层：横向渐变 Highlight1 0.1 → 0.4（× 加色层强度系数）、加色混合（plus-lighter）、铺满面板、透明度 0.5（Panel.cs:152-158,229-231）；其余面板没有这一层', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await press(page, 'ArrowDown')
  await press(page, 'ArrowDown')
  await press(page, 'ArrowDown')
  await expectState(page, '前提：光标在集合面板 Birch 上', { cursor: SET('Birch'), selected: 'Ash-H' })
  // 43n（D204）改动：光标层淡入 80 ms 到 1 再用 2000 ms 降到 0.5（`PanelLayers.svelte` 驱动），稳态要等 2080 ms 走完才读。
  await page.waitForTimeout(2300)
  const probe = await page.evaluate(() => {
    const read = (el: Element | null) => {
      if (!el) return null
      const style = getComputedStyle(el, '::after')
      const r = el.getBoundingClientRect()
      const layer = { content: style.content, mixBlendMode: style.mixBlendMode, opacity: style.opacity, backgroundImage: style.backgroundImage, width: parseFloat(style.width), height: parseFloat(style.height), position: style.position, pointerEvents: style.pointerEvents }
      return { layer, panel: { width: r.width, height: r.height } }
    }
    return {
      cursor: read(document.querySelector('[data-keyboard-selected="true"]')),
      other: read(document.querySelector('[data-panel-kind]:not([data-keyboard-selected])')),
      count: document.querySelectorAll('[data-keyboard-selected="true"]').length,
    }
  })
  expect(probe.count).toBe(1)
  expect(probe.cursor!.layer.mixBlendMode).toBe('plus-lighter')
  expect(Number(probe.cursor!.layer.opacity)).toBeCloseTo(0.5, 5)
  expect(probe.cursor!.layer.position).toBe('absolute')
  expect(probe.cursor!.layer.pointerEvents, '高亮层不吃指针事件（面板照常可点）').toBe('none')
  expect(Math.abs(probe.cursor!.layer.width - probe.cursor!.panel.width), '铺满面板（宽）').toBeLessThanOrEqual(1)
  expect(Math.abs(probe.cursor!.layer.height - probe.cursor!.panel.height), '铺满面板（高）').toBeLessThanOrEqual(1)
  // 43n（D204）改动：层始终存在（淡出要有载体），没有光标的面板上它是全透明的。原断言是 `content === 'none'`（43n 之前没有淡出，层只在选中时生成）。
  expect(Number(probe.other!.layer.opacity), '没有光标的面板上这一层全透明').toBe(0)

  // Highlight1 = hsl(色相 100% 70%)（OverlayColourProvider.cs `Highlight1 => getColour(1, 0.7)`）；选歌页的色相是 176（app.css 的 data-theme='song-select'）。
  const hue = Number(await page.evaluate(() => getComputedStyle(document.querySelector('[data-keyboard-selected="true"]')!).getPropertyValue('--ov-hue')))
  expect(hue).toBe(176)
  const [r, g, b] = hslToRgb(hue, 1, 0.7)
  const bg = probe.cursor!.layer.backgroundImage
  expect(bg, '横向渐变').toContain('linear-gradient')
  expect(bg, '方向：从左到右').toContain('to right')
  // 计算后的两个色标：Chromium 把 color-mix 的结果序列化成 color(srgb r g b / a)（分量 0..1），旧版是 rgba(r, g, b, a)（分量 0..255）；两种都认。
  const stops = [...bg.matchAll(/color[(]srgb ([0-9.e-]+) ([0-9.e-]+) ([0-9.e-]+)(?: [/] ([0-9.e-]+))?[)]|rgba?[(]([0-9.]+), ([0-9.]+), ([0-9.]+)(?:, ([0-9.]+))?[)]/g)].map((m) =>
    m[1] !== undefined
      ? { rgb: [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255], alpha: m[4] === undefined ? 1 : Number(m[4]) }
      : { rgb: [Number(m[5]), Number(m[6]), Number(m[7])], alpha: m[8] === undefined ? 1 : Number(m[8]) },
  )
  expect(stops.length, `两个色标，读到的渐变：${bg}`).toBe(2)
  for (const [i, stop] of stops.entries()) {
    expect(Math.abs(stop.rgb[0]! - r), `色标 ${i} 的红分量（Highlight1 = hsl(176 100% 70%)）`).toBeLessThanOrEqual(2)
    expect(Math.abs(stop.rgb[1]! - g), `色标 ${i} 的绿分量`).toBeLessThanOrEqual(2)
    expect(Math.abs(stop.rgb[2]! - b), `色标 ${i} 的蓝分量`).toBeLessThanOrEqual(2)
  }
  // 102：两端 alpha = 官方 0.1 / 0.4 × 本仓的加色层强度系数（`app.css` 的 `--panel-layer-gain`）。
  const gain = Number.parseFloat(await page.evaluate(() => getComputedStyle(document.querySelector('[data-keyboard-selected="true"]')!).getPropertyValue('--panel-layer-gain')))
  expect(gain > 0 && gain <= 1, `--panel-layer-gain 应在 (0, 1]：${gain}`).toBe(true)
  expect(stops[0]!.alpha, `左端 alpha 0.1 × ${gain}`).toBeCloseTo(0.1 * gain, 2)
  expect(stops[1]!.alpha, `右端 alpha 0.4 × ${gain}`).toBeCloseTo(0.4 * gain, 2)
  expect(errors).toEqual([])
})

test('TR21b 高亮层压在选中行上时，文字对**真实像素**的对比度仍 ≥ 4.5:1（1280×720）——TR21 读的是计算样式，加色层它看不见', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page)
  await expectState(page, '前提：光标与选中都在 Ash-E 上（高亮层开着）', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })
  await page.mouse.move(VIEWPORT.width - 2, VIEWPORT.height - 2)
  await page.waitForTimeout(600)
  // 像素法：A = 文字可见的截图；B = 把文字元素设成 visibility:hidden 之后的截图（同区域，只剩行底 + 高亮层）。
  // 字形像素 = |A − B| 最大的那一批（≥ 最大差的 80%），逐点算 WCAG 相对亮度比，取最差的一点。
  const worstOf = async (selector: string): Promise<{ ratio: number; where: string; glyphs: number }> => {
    const rect = await page.evaluate((sel) => {
      const el = document.querySelector(sel)!
      const range = document.createRange()
      range.selectNodeContents(el)
      const r = range.getBoundingClientRect()
      return { x: r.left, y: r.top, width: r.width, height: r.height }
    }, selector)
    const clip = { x: Math.floor(rect.x), y: Math.floor(rect.y), width: Math.ceil(rect.width) + 1, height: Math.ceil(rect.height) + 1 }
    const withText = await decodePng(await page.screenshot({ clip }))
    await page.evaluate((sel) => ((document.querySelector(sel) as HTMLElement).style.visibility = 'hidden'), selector)
    const withoutText = await decodePng(await page.screenshot({ clip }))
    await page.evaluate((sel) => ((document.querySelector(sel) as HTMLElement).style.visibility = ''), selector)
    const n = withText.width * withText.height
    const diff: number[] = []
    for (let p = 0; p < n; p++) {
      const o = p * withText.channels
      diff.push(Math.abs(withText.pixels[o]! - withoutText.pixels[o]!) + Math.abs(withText.pixels[o + 1]! - withoutText.pixels[o + 1]!) + Math.abs(withText.pixels[o + 2]! - withoutText.pixels[o + 2]!))
    }
    const maxDiff = Math.max(...diff)
    let ratio = Infinity
    let where = ''
    let glyphs = 0
    const lin = (v: number) => {
      const s = v / 255
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    const lum = (o: number, px: typeof withText.pixels) => 0.2126 * lin(px[o]!) + 0.7152 * lin(px[o + 1]!) + 0.0722 * lin(px[o + 2]!)
    for (let p = 0; p < n; p++) {
      if (diff[p]! < maxDiff * 0.8) continue
      const o = p * withText.channels
      glyphs++
      const a = lum(o, withText.pixels)
      const b = lum(o, withoutText.pixels)
      const r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      if (r < ratio) {
        ratio = r
        where = 'text=(' + withText.pixels[o] + ',' + withText.pixels[o + 1] + ',' + withText.pixels[o + 2] + ') bg=(' + withoutText.pixels[o] + ',' + withoutText.pixels[o + 1] + ',' + withoutText.pixels[o + 2] + ')'
      }
    }
    return { ratio, where, glyphs }
  }
  const version = await worstOf('.ss-row.active [data-testid="row-version"]')
  const mapper = await worstOf('.ss-row.active [data-testid="row-mapper"]')
  test.info().annotations.push({ type: 'TR21b pixels', description: JSON.stringify({ version, mapper }) })
  expect(version.glyphs, '难度名的字形像素要占到量').toBeGreaterThan(50)
  expect(version.ratio, '难度名对真实像素的对比度（最差点 ' + version.where + '）').toBeGreaterThanOrEqual(4.5)
  expect(mapper.ratio, '谱师名对真实像素的对比度（最差点 ' + mapper.where + '）').toBeGreaterThanOrEqual(4.5)
  expect(errors).toEqual([])
})

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [Math.round(255 * f(0)), Math.round(255 * f(8)), Math.round(255 * f(4))]
}

