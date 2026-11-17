// 49m：回到选歌页时恢复「刚打的难度」，目标被当前筛选筛掉也照样落定。
//
// 官方（`pinned-b11b274d`）：
//   - `SongSelect.cs:671-689` `OnResuming` → `:588-640` `ensureGlobalBeatmapValid`：有效性判据（`:642-657`）只看隐藏 / 删除，**不看筛选**，被筛掉的选中仍是有效选中，不随机换；
//   - `BeatmapCarousel.cs:344-349,407-411,502`：选中变化记下 `ExpandedBeatmapSet`，筛选完成后套回新模型；`Carousel.cs:414-418` 筛选完成后选中项可见就重新定位；
//   - 单结果补位见 `BeatmapCarousel.attemptSelectSingleFilteredResult`（`:519-565`）。
//
// 两种到达方式、两种「刚打的难度被筛掉」：
//   A. `played=false`（回来 = resume，搜索文字恢复）：打过就不再匹配。**这一组改动前后都是绿的**——实测（远端 4 条全过，`c-ss3-49m-red`）：`refresh()` 先写 `sets`、再 `await` 读已游玩记录，
//      中间那一帧 `lastPlayedMap` 还是空的，目标仍匹配，旧的恢复 effect 恰好在那一帧里找到它。所以 A 组不能证明修复，只作为「目标被筛掉」分支（修复之后恒走它，因为现在等库读完才判）的回归。
//   B. 星级范围（从主菜单再进 = enter）：星级范围存在设置里，挂载时同步读到；`App.svelte` 的 `lastSelection` 跨挂载保留，所以再进选歌页时目标一开始就被筛掉，没有那一帧的巧合。
//      B 组是先红的那一组。
//
// 走真实用户流程：搜索框输入、拖星级滑块端点、点难度面板上的「开始」进游玩、Esc → 退出、工具栏主菜单 → logo → 开始游玩，读 DOM 与 `<main>` 上的全局选中探针（`data-global-diff-key`）。
// 不加通往游玩屏的测试专用捷径。

import { expect, test, type Locator, type Page } from '@playwright/test'
import { parseBeatmap } from '../src/beatmap/parser.ts'
import { getDifficultyCalculator } from '../src/difficulty/registry.ts'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, settleSongSelectEntrance } from './helpers/navigation'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { frames, globalProbe, globalSettled } from './helpers/songSelect43m'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { enterSongSelectFromMenu, goToMenu, leaveGameplay } from './helpers/jukeboxFlow'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildImportOsz, cardBodyPoint } from './helpers/toast38b'
import { dismissNotifications } from './helpers/songSelect43v'
import { zipSync } from 'fflate'

test.setTimeout(180_000)

const search = (page: Page): Locator => page.getByTestId('search-input')
const activePanels = (page: Page): Locator => page.locator('[data-testid="beatmap-sets"] [data-panel-kind].active')
const setPanelOf = (page: Page, title: string): Locator => page.getByTestId('beatmap-set').filter({ hasText: title })

async function selectPlayAndQuit(page: Page, set: string, version: string): Promise<string> {
  await selectDifficulty(page, { set, version })
  await globalSettled(page)
  const key = (await globalProbe(page)).diffKey
  expect(key, '前提：开局前全局选中是这个难度').not.toBe('')
  await difficultyRow(page, version).getByTestId('start-difficulty').click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('gameplay')).toBeAttached({ timeout: 15_000 })
  await waitForGameplayPlaying(page)
  await leaveGameplay(page)
  return key
}

// ---- A. played=false（resume） ----------------------------------------------------------------------------------------------------------

interface Plain {
  readonly setId: number
  readonly title: string
  readonly version: string
}
const ALPHA: Plain = { setId: 849101, title: '49m Alpha', version: 'DiffA' }
const BRAVO: Plain = { setId: 849102, title: '49m Bravo', version: 'DiffB' }
const CHARLIE: Plain = { setId: 849103, title: '49m Charlie', version: 'DiffC' }
const PLAIN = [ALPHA, BRAVO, CHARLIE] as const

function plainOsz(f: Plain) {
  const osu = buildMenuTestOsu({ setId: f.setId, title: f.title, version: f.version, previewTimeMs: 0, lastObjectTimeMs: 30_000 })
  return { name: `49m-${f.setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(40)) }
}

/** 进选歌页并导入三份谱面（每份单难度），然后输入 `played=false`：此刻三份都没打过，全部匹配。 */
async function openPlayedFalse(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(PLAIN.map(plainOsz))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3, { timeout: 15_000 })
  await expect(search(page)).toBeEnabled()
  await search(page).fill('played=false')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
}

/** 回来之后：恢复的筛选还在，刚打的难度已被它筛掉（打过了），所以列表里没有它。 */
async function expectPlayedOut(page: Page, f: Plain, visibleSets: number): Promise<void> {
  await expect(search(page)).toHaveValue('played=false')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(visibleSets)
  await expect(setPanelOf(page, f.title), '前提：它被筛掉了，轮播里没有它的面板').toHaveCount(0)
}

test.describe('49m-A 回来（resume）时 played=false 把刚打的难度筛掉：改动前后都绿，覆盖「目标被筛掉」分支', () => {
  test('全局选中与详情是刚打的难度，轮播没有高亮；筛选一放开它被高亮、集合展开（Carousel.cs:414-418）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openPlayedFalse(page)
    const bravoKey = await selectPlayAndQuit(page, BRAVO.title, BRAVO.version)
    await expectPlayedOut(page, BRAVO, 2)

    await expect.poll(async () => (await globalProbe(page)).diffKey, { message: '全局选中是刚打的难度' }).toBe(bravoKey)
    await expect(page.getByTestId('selected-title')).toHaveText(BRAVO.title)
    await expect(page.getByTestId('selected-version')).toHaveText(BRAVO.version)
    await frames(page, 4)
    await expect(activePanels(page), '可见行里没有选中高亮（它被筛掉了）').toHaveCount(0)
    expect((await globalProbe(page)).diffKey, '等几帧之后选中没被别的路径改走').toBe(bravoKey)

    await search(page).fill('')
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
    await expect(difficultyRow(page, BRAVO.version).first()).toHaveClass(/\bactive\b/)
    await expect(setPanelOf(page, BRAVO.title)).toHaveAttribute('aria-expanded', 'true')
    expect((await globalProbe(page)).diffKey).toBe(bravoKey)
    expect(errors).toEqual([])
  })

  test('回来之后手动点选另一行，再清空筛选：选中仍是手动选的那一行，不被改回', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openPlayedFalse(page)
    const bravoKey = await selectPlayAndQuit(page, BRAVO.title, BRAVO.version)
    await expectPlayedOut(page, BRAVO, 2)
    await expect.poll(async () => (await globalProbe(page)).diffKey).toBe(bravoKey)

    await selectDifficulty(page, { set: CHARLIE.title, version: CHARLIE.version })
    await globalSettled(page)
    const charlieKey = (await globalProbe(page)).diffKey
    expect(charlieKey).not.toBe(bravoKey)

    await search(page).fill('')
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
    await frames(page, 6)
    await globalSettled(page)
    expect((await globalProbe(page)).diffKey, '清空筛选之后选中仍是手动选的 Charlie').toBe(charlieKey)
    await expect(page.getByTestId('selected-title')).toHaveText(CHARLIE.title)
    await expect(difficultyRow(page, CHARLIE.version).first()).toHaveClass(/\bactive\b/)
    await expect(setPanelOf(page, BRAVO.title), 'Bravo 回到列表里，但没被选中').not.toHaveAttribute('aria-expanded', 'true')
    expect(errors).toEqual([])
  })

  test('筛选结果只剩一个集合：补位选中该集合（先打 Alpha、再打 Bravo，回来只剩 Charlie）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openPlayedFalse(page)
    await selectPlayAndQuit(page, ALPHA.title, ALPHA.version)
    await expectPlayedOut(page, ALPHA, 2)
    await selectPlayAndQuit(page, BRAVO.title, BRAVO.version)
    await expectPlayedOut(page, BRAVO, 1)

    await expect(page.getByTestId('selected-title'), '只剩一个集合 ⇒ 选中它（官方单结果规则）').toHaveText(CHARLIE.title, { timeout: 8_000 })
    await globalSettled(page)
    await expect(difficultyRow(page, CHARLIE.version).first()).toHaveClass(/\bactive\b/)
    expect(errors).toEqual([])
  })

  test('回来之后点开导入完成通知：导入的集合被选中', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openPlayedFalse(page)
    await selectPlayAndQuit(page, BRAVO.title, BRAVO.version)
    await expectPlayedOut(page, BRAVO, 2)

    // 先清掉首次导入留下的「导入完成」卡：鼠标悬停会让卡片的自动消失暂停，它可能还在，数卡片时会把它当成这一次的、之后又多出一张（远端一遍读到两张）。
    await dismissNotifications(page)
    await expect(page.getByTestId('notification-item')).toHaveCount(0)
    await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(849_201, '49m Present P')])
    const done = page.locator('[data-testid="notification-item"][data-kind="progress"]').filter({ hasText: '导入完成' })
    await expect(done).toHaveCount(1, { timeout: 20_000 })
    const p = await restingCardPoint(page, done)
    await page.mouse.click(p.x, p.y)
    await expect(page.getByTestId('selected-title'), '点开完成通知：选中导入的集合').toHaveText('49m Present P', { timeout: 8_000 })
    expect(errors).toEqual([])
  })
})

// ---- B. 星级范围（enter） ---------------------------------------------------------------------------------------------------------------

interface Diff {
  readonly version: string
  /** 物件间隔（毫秒）：越小星级越高。 */
  readonly spacing: number
  readonly objects: number
  readonly jump: boolean
}
interface StarSet {
  readonly setId: number
  readonly title: string
  readonly diffs: readonly Diff[]
}

const LOW = (version: string): Diff => ({ version, spacing: 600, objects: 20, jump: false })
const HIGH = (version: string): Diff => ({ version, spacing: 150, objects: 120, jump: true })

function osuText(set: StarSet, diff: Diff): string {
  const lines: string[] = []
  for (let i = 0; i < diff.objects; i++) {
    const time = 1000 + i * diff.spacing
    lines.push(diff.jump ? `${i % 2 === 0 ? 64 : 448},${100 + (i % 3) * 80},${time},1,0,0:0:0:0:` : `${100 + (i % 5) * 40},192,${time},1,0,0:0:0:0:`)
  }
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${set.title}
TitleUnicode:${set.title}
Artist:49m
ArtistUnicode:49m
Creator:49m
Version:${diff.version}
Tags:
BeatmapID:0
BeatmapSetID:${set.setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`
}

function starOsz(set: StarSet) {
  const files: Record<string, Uint8Array> = { 'audio.wav': toneWav(40) }
  set.diffs.forEach((diff, i) => {
    files[`${String(i + 1).padStart(2, '0')}-${diff.version}.osu`] = new TextEncoder().encode(osuText(set, diff))
  })
  return { name: `49m-star-${set.setId}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

/** 用产品同一个难度计算器自己重算星级（版本名 → 星级），不读页面：滑块要拖到哪里由它定。 */
async function starsOf(sets: readonly StarSet[]): Promise<Map<string, number>> {
  const calc = getDifficultyCalculator('osu')
  if (!calc) throw new Error('没有 osu 的难度计算器')
  const out = new Map<string, number>()
  for (const set of sets) for (const diff of set.diffs) out.set(diff.version, (await calc.calculate(parseBeatmap(osuText(set, diff)))).starRating)
  return out
}

const STAR_A: StarSet = { setId: 849301, title: '49m Star Alpha', diffs: [LOW('SA-low'), HIGH('SA-high')] }
const STAR_B: StarSet = { setId: 849302, title: '49m Star Bravo', diffs: [LOW('SB-low'), HIGH('SB-high')] }
const STAR_C: StarSet = { setId: 849303, title: '49m Star Charlie', diffs: [LOW('SC-low')] }
/** 单结果夹具：只有 A 有低星难度，B、C 只有高星难度。 */
const ONE_A: StarSet = { setId: 849311, title: '49m One Alpha', diffs: [LOW('OA-low'), HIGH('OA-high')] }
const ONE_B: StarSet = { setId: 849312, title: '49m One Bravo', diffs: [HIGH('OB-high')] }
const ONE_C: StarSet = { setId: 849313, title: '49m One Charlie', diffs: [HIGH('OC-high')] }

function nubOf(page: Page, bound: 'lower' | 'upper'): Locator {
  return page.locator(`.ss-star-range-nub[data-bound="${bound}"]`)
}

/** 端点移动有 250 ms 的缓动：量位置之前等页面上的动画走完。 */
async function animationsDone(page: Page): Promise<void> {
  await page.getByTestId('star-range').evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined))))
}

/**
 * 工具栏滑入走完：屏幕舞台恢复恒等（`App.svelte` 的 `applyToolbarOffset`：工具栏全显时撤掉 `.screen-fit` 的 `scale` / `translate`）。
 * 从游玩回来时工具栏是收起的，选歌页一露面它才开始 500 ms OutQuint 滑入，舞台每帧跟着它缩放平移（官方 `OsuGame.cs:183`、`:1722-1723` 屏幕层跟着工具栏位移，`ScalingContainer.cs:86`）：
 * 滑入没走完时端点在屏上的位置还在变（远端实测同一个端点在 y = 61 → 94、宽 32.6 → 30.9 之间走，宽度比 = 工具栏高度带来的缩放 0.948）。
 * 慢时段里滑入的起步会被长帧推迟，用例读完端点位置之后它才开始走，按下的点落在搜索框上而不是端点上，上界读回 10.1（49m-B 偶发红）。所以读位置之前等舞台恒等。
 */
async function toolbarSlideDone(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const fit = document.querySelector('[data-testid="screen-fit"]')
    return fit !== null && getComputedStyle(fit).scale === 'none' && getComputedStyle(fit).translate === 'none'
  })
}

/** 真实指针：按在上界端点中心、拖到「行程的 `fraction`」处再松开（同 34d 的 `dragNub`）。 */
async function dragUpper(page: Page, fraction: number): Promise<void> {
  // 导入留下的完成卡盖在右上角，会拦住按在端点上的鼠标（57 之后进游玩不再收走它，只有进判定才收；远端一遍读到上界没动、仍是 10.1）：先清掉。
  await dismissNotifications(page)
  await expect(page.getByTestId('notification-item')).toHaveCount(0)
  // 120 / B-03：从游玩回来选歌页重新进场，筛选栏 600 ms 从右滑入（官方 `FilterControl.cs:365-375`）；读端点位置之前让进场走到终点，否则按下的点落在滑动前的位置上（远端上界一直读到 10.1）。
  await toolbarSlideDone(page)
  await settleSongSelectEntrance(page)
  await animationsDone(page)
  const track = await page.getByTestId('star-range-track').boundingBox()
  const nub = await nubOf(page, 'upper').boundingBox()
  if (!track || !nub) throw new Error('找不到星级滑块')
  const y = nub.y + nub.height / 2
  await page.mouse.move(nub.x + nub.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(track.x + nub.width / 2 + (track.width - nub.width) * fraction, y, { steps: 12 })
  await page.mouse.up()
}

/**
 * 完成卡停稳之后的卡身一点。卡片出现时从视口右缘外滑入，`toHaveCount(1)` 一成立就读包围盒，读到的是滑入起点（本机 x = 1261，卡身点落在视口外，点空），
 * 慢机器上轮询晚一拍才碰巧落在卡上。先等它的横坐标连续两次读数不变。
 */
async function restingCardPoint(page: Page, card: Locator): Promise<{ x: number; y: number }> {
  await expect
    .poll(async () => {
      const a = (await card.boundingBox())?.x
      await page.waitForTimeout(100)
      return a !== undefined && a === (await card.boundingBox())?.x
    })
    .toBe(true)
  return cardBodyPoint(card)
}

/** 把上界拖到「低星难度之上、高星难度之下」。返回拖到的值。 */
async function limitUpperBetween(page: Page, low: number, high: number): Promise<number> {
  const mid = (low + high) / 2
  await dragUpper(page, mid / 10.1)
  const upper = page.getByTestId('star-range-upper')
  const value = Number(await upper.inputValue())
  expect(value, `上界 ${value} 要落在低星 ${low.toFixed(2)} 与高星 ${high.toFixed(2)} 之间`).toBeGreaterThan(low)
  expect(value).toBeLessThan(high)
  return value
}

async function importStarSets(page: Page, sets: readonly StarSet[]): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(sets.map(starOsz))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(sets.length, { timeout: 20_000 })
  await expect(page.getByTestId('star-range-upper')).toBeEnabled()
}

/** 点工具栏「主菜单」、再点 logo → 开始游玩：选歌页整个卸载重挂，`arrival = 'enter'`，搜索文字回到空，星级范围从设置读回。 */
async function leaveAndEnter(page: Page): Promise<void> {
  await goToMenu(page)
  await expect(page.getByTestId('song-select')).toHaveCount(0)
  await enterSongSelectFromMenu(page)
}

/** 星级范围设置里存的两端值（挂载时同步读到）：用页面上两个原生 range 的值核对「再进来时筛选已经在了」。 */
async function expectRangeLimited(page: Page, value: number): Promise<void> {
  await expect(page.getByTestId('star-range-upper')).toHaveValue(String(value))
}

test.describe('49m-B 从主菜单再进（enter）时星级范围把刚打的难度筛掉：先红的一组', () => {
  test('再进来：全局选中、楔形、详情是刚打的难度，轮播没有高亮、没有随机换；放开筛选后它高亮、集合展开', async ({ page }) => {
    const errors = collectPageErrors(page)
    const sets = [STAR_A, STAR_B, STAR_C]
    const stars = await starsOf(sets)
    await importStarSets(page, sets)
    const highKey = await selectPlayAndQuit(page, STAR_A.title, 'SA-high')
    const upper = await limitUpperBetween(page, stars.get('SA-low')!, stars.get('SA-high')!)

    await leaveAndEnter(page)
    await expectRangeLimited(page, upper)
    await expect(search(page)).toHaveValue('')
    await expect(page.getByTestId('beatmap-set'), '前提：高星难度被筛掉，三个集合各剩一个低星难度').toHaveCount(3)

    await expect.poll(async () => (await globalProbe(page)).diffKey, { message: '全局选中是刚打的难度（被筛掉的选中仍有效，不随机换）', timeout: 8_000 }).toBe(highKey)
    await expect(page.getByTestId('selected-title')).toHaveText(STAR_A.title)
    await expect(page.getByTestId('selected-version')).toHaveText('SA-high')
    await frames(page, 4)
    await expect(activePanels(page), '可见行里没有选中高亮').toHaveCount(0)
    expect((await globalProbe(page)).diffKey, '等几帧之后选中没被别的路径改走').toBe(highKey)

    // 放开筛选（不手动选）：刚打的难度在轮播上高亮、它所在的集合展开。
    await dragUpper(page, 1.4)
    await expect(page.getByTestId('star-range-upper')).toHaveValue('10.1')
    await expect(difficultyRow(page, 'SA-high').first()).toHaveClass(/\bactive\b/)
    await expect(setPanelOf(page, STAR_A.title)).toHaveAttribute('aria-expanded', 'true')
    expect((await globalProbe(page)).diffKey).toBe(highKey)
    expect(errors).toEqual([])
    // 拔线：恢复 effect 改回「只在 `sortedRows` 里找、找不到就 return」⇒ 再进来之后全局选中不是 SA-high（空，或被点唱机同步成别的难度），第一组断言红；
    //   去掉 `rememberAbsentSelection` 的写入 ⇒ 放开筛选后集合没展开、SA-high 面板没挂载，最后两条断言红。
  })

  test('再进来之后手动点选另一行，再放开筛选：选中仍是手动选的那一行，不被改回', async ({ page }) => {
    const errors = collectPageErrors(page)
    const sets = [STAR_A, STAR_B, STAR_C]
    const stars = await starsOf(sets)
    await importStarSets(page, sets)
    const highKey = await selectPlayAndQuit(page, STAR_A.title, 'SA-high')
    await limitUpperBetween(page, stars.get('SA-low')!, stars.get('SA-high')!)

    await leaveAndEnter(page)
    await expect.poll(async () => (await globalProbe(page)).diffKey, { timeout: 8_000 }).toBe(highKey)

    await selectDifficulty(page, { set: STAR_C.title, version: 'SC-low' })
    await globalSettled(page)
    const manualKey = (await globalProbe(page)).diffKey
    expect(manualKey).not.toBe(highKey)

    await dragUpper(page, 1.4)
    await expect(page.getByTestId('star-range-upper')).toHaveValue('10.1')
    await frames(page, 6)
    await globalSettled(page)
    expect((await globalProbe(page)).diffKey, '放开筛选之后选中仍是手动选的 SC-low').toBe(manualKey)
    await expect(page.getByTestId('selected-title')).toHaveText(STAR_C.title)
    await expect(difficultyRow(page, 'SC-low').first()).toHaveClass(/\bactive\b/)
    await expect(setPanelOf(page, STAR_A.title), 'Alpha 回到列表里，但没被选中').not.toHaveAttribute('aria-expanded', 'true')
    expect(errors).toEqual([])
    // 拔线：恢复的「完成」标记仍挂在目标可见上 ⇒ 放开筛选的那一刻恢复才迟到地执行，选中被改回 SA-high，红。
  })

  test('筛选结果只剩一个集合：补位选中该集合的低星难度', async ({ page }) => {
    const errors = collectPageErrors(page)
    const sets = [ONE_A, ONE_B, ONE_C]
    const stars = await starsOf(sets)
    await importStarSets(page, sets)
    await selectPlayAndQuit(page, ONE_B.title, 'OB-high')
    await limitUpperBetween(page, stars.get('OA-low')!, stars.get('OA-high')!)
    await expect(page.getByTestId('beatmap-set'), '前提：只剩 Alpha 一个集合').toHaveCount(1)

    await leaveAndEnter(page)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
    await expect(page.getByTestId('selected-title'), '只剩一个集合 ⇒ 选中它（官方单结果规则）').toHaveText(ONE_A.title, { timeout: 8_000 })
    await globalSettled(page)
    await expect(difficultyRow(page, 'OA-low').first()).toHaveClass(/\bactive\b/)
    expect(errors).toEqual([])
  })

  test('再进来之后点开导入完成通知：导入的集合被选中（改动前恢复一直挂起，通知选中不跑）', async ({ page }) => {
    const errors = collectPageErrors(page)
    const sets = [STAR_A, STAR_B, STAR_C]
    const stars = await starsOf(sets)
    await importStarSets(page, sets)
    await selectPlayAndQuit(page, STAR_A.title, 'SA-high')
    await limitUpperBetween(page, stars.get('SA-low')!, stars.get('SA-high')!)

    await leaveAndEnter(page)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)

    // 导入的 buildImportOsz 只有一个圆（星级很低），落在上界之内：集合出现在列表里。
    await dismissNotifications(page)
    await expect(page.getByTestId('notification-item')).toHaveCount(0)
    await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(849_202, '49m Present Q')])
    const done = page.locator('[data-testid="notification-item"][data-kind="progress"]').filter({ hasText: '导入完成' })
    await expect(done).toHaveCount(1, { timeout: 20_000 })
    const p = await restingCardPoint(page, done)
    await page.mouse.click(p.x, p.y)
    await expect(page.getByTestId('selected-title'), '点开完成通知：选中导入的集合').toHaveText('49m Present Q', { timeout: 8_000 })
    expect(errors).toEqual([])
    // 拔线：恢复不标记完成 ⇒ `presentRequestedSet` 以 `restoredInitialSelection` 为前提，一直不跑，选中不会跳到导入的集合，红。
  })
})
