// 点唱机端到端的共用流程（43s 与 38g 共用）：导入谱面、开 / 收浮层、换曲、点「开始」、退出游玩、去主菜单、
// 精确点一下到结算页。原先都写在 `43s-songselect-return-jukebox.spec.ts` 里；挪过来时只挪不改行为（唯一的形式变化：
// `importSets` 的谱面集不再有默认值，由调用方传；谱面集的数据——标题、音频秒数、物件时间——仍归各 spec 自己）。
//
// 观测探针（元素 `play()` 计数等）在 `tests/helpers/jukeboxLoadWindow.ts`，本文件不重复它。
// 43o 改动（原因码见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：
// 43o（C1、C8；helpers/jukeboxFlow.ts 被 43s、38g 共用）：选歌页默认结构变成「集合面板 + 展开集合的难度面板」之后——
//   - `importSets` 返回的「行」改成集合面板（`beatmap-set`，标题在上面）：每个测试集合都是单难度，点集合面板 = 选推荐难度（唯一的那个）并展开，等价于原先点行；
//   - `clickStartButton`：开局走难度面板（集合面板上没有，Q1）。集合已展开时点展开的那个选中的难度面板；集合没展开时（43s 的前置正是
//     「选中在别处、开另一首」，它测的是开局先选中再进游玩，D166）只有「按难度排序」的单独成行结构里每首歌自己带一个难度面板，
//     于是切到那个结构再开（`useFlatCarousel`；写明理由：这条前置要的是「非选中项自己的难度面板」，默认结构里它不存在，官方的做法是先点集合面板选中——那就是另一条前置了），
//     非选中的面板走难度面板右键菜单的「开始游玩」（`startRowViaMenu`）。
//     选歌页每次重新挂载（进游玩再回来、去主菜单再回来）排序都回到默认，所以只在开局之前切，不在导入时切。

import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './menu05b'
import { startRowViaMenu } from './panelMenu293'
import { playCirclesPreciselyUntilTimedIn } from './gameplayReady'
import type { JukeboxAudioElementSeen } from './jukeboxLoadWindow'
import { createOsuPlayfieldTransform } from '../../src/engine/PlayfieldTransform.ts'
import { odToHitWindows } from '../../src/difficulty/difficultyRanges.ts'
import { useFlatCarousel } from './songSelect43o'
import { parkPointerOffLoaderColumn } from './loaderPointer'
import { playFromMainMenu } from './navigation'

export interface TestSet {
  readonly setId: number
  readonly title: string
  /** 音频秒数——两首不同，元素的 `duration` 就是它的身份。 */
  readonly audioSeconds: number
  /** 谱面里那一个物件的时间（毫秒）：比任何一次游玩前的等待都长；游玩由用例自己退出。 */
  readonly lastObjectMs: number
}

/** 持有 blob（没被释放）、`play()` 过、此刻没暂停——「正在出声」。 */
export const isSounding = (e: Pick<JukeboxAudioElementSeen, 'src' | 'playCalls' | 'paused'>): boolean =>
  e.src !== null && e.playCalls >= 1 && !e.paused

export async function importSets(page: Page, sets: readonly TestSet[]): Promise<Locator> {
  await page.getByTestId('osz-file-input').setInputFiles(
    sets.map((s) => ({
      name: `jukebox-flow-${s.setId}.osz`,
      mimeType: 'application/octet-stream',
      buffer: buildMenuTestOsz(
        { 'return.osu': buildMenuTestOsu({ setId: s.setId, title: s.title, version: 'Normal', previewTimeMs: 0, lastObjectTimeMs: s.lastObjectMs }) },
        toneWav(s.audioSeconds),
      ),
    })),
  )
  const rows = page.getByTestId('beatmap-set')
  await expect(rows).toHaveCount(sets.length, { timeout: 15_000 })
  return rows
}

export const rowOf = (rows: Locator, set: TestSet): Locator => rows.filter({ hasText: set.title })

export async function openJukeboxPopover(page: Page): Promise<Locator> {
  const popover = page.getByTestId('jukebox-popover')
  if (!(await popover.isVisible())) await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(popover).toBeVisible()
  return popover
}

/** 收起浮层。浮层开着时点它外面只会关浮层、行的点击收不到（`Toolbar.svelte` 的 `handleClickCapture`），所以进游玩 / 点 logo 前先收。 */
export async function closeJukeboxPopover(page: Page): Promise<void> {
  const popover = page.getByTestId('jukebox-popover')
  if (await popover.isVisible()) await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(popover).toBeHidden()
}

/** 点唱机浮层「下一首」。只有两首，一定落在另一首上；选歌页开着时选中跟过去（`syncSelectedFromJukebox`）。 */
export async function jukeboxNext(page: Page, expectedTitle: string): Promise<void> {
  const popover = await openJukeboxPopover(page)
  await popover.getByTestId('jukebox-next').click()
  await expect(popover.getByTestId('jukebox-current-title')).toHaveText(expectedTitle)
}

/**
 * 开 `set` 的那一个难度，不等游玩屏。选中的面板再点一下 = 开始（钩子 `start-difficulty` 只在选中面板的文字区上），
 * 没选中的走右键菜单的「开始」（官方 `SoloSongSelect.cs:63-95` 的 Play 项，`SelectAndRun`：先选中再开）。
 */
export async function clickStartButton(rows: Locator, set: TestSet): Promise<void> {
  const page = rows.page()
  const panel = rowOf(rows, set)
  if ((await panel.count()) > 0 && (await panel.getAttribute('aria-expanded')) === 'true') {
    // 集合已展开（每个测试集合都是单难度）⇒ 挂载着的那一个难度面板就是它的、也就是选中的那一个。
    await page.getByTestId('beatmap-row').getByTestId('start-difficulty').click()
    return
  }
  if ((await page.getByTestId('sort-select').getAttribute('data-value')) !== 'difficulty') await useFlatCarousel(page)
  const row = page.getByTestId('beatmap-row').filter({ hasText: set.title })
  if (await row.getByTestId('start-difficulty').count()) await row.getByTestId('start-difficulty').click()
  else await startRowViaMenu(page, row)
}

/** 开 `set` 的那一个难度（同 `clickStartButton`）并等游玩屏挂载。 */
export async function clickStart(page: Page, rows: Locator, set: TestSet): Promise<void> {
  await clickStartButton(rows, set)
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('gameplay')).toBeAttached({ timeout: 15_000 })
}

/**
 * 工具栏滑入走完：屏幕舞台恢复恒等（`App.svelte` 的 `applyToolbarOffset`：工具栏全显时撤掉 `.screen-fit` 的 `scale` / `translate`）。
 * 从游玩回来时工具栏是收起的，选歌页一露面它才开始 500 ms OutQuint 滑入，舞台每帧跟着它缩放平移（官方 `OsuGame.cs:183`、`:1722-1723` 屏幕层跟着工具栏位移，`ScalingContainer.cs:86`）：
 * 滑入没走完时屏上每个元素的位置还在变（远端实测同一个端点在 y = 61 → 94、宽 32.6 → 30.9 之间走，宽度比 = 工具栏高度带来的缩放 0.948）。
 * 慢时段里滑入的起步会被长帧推迟，用例读完位置之后它才开始走，按下的点就落在别的元素上（49m-B 偶发红，上界读回 10.1，178）。
 * 所以**读屏上位置（`boundingBox` / `getBoundingClientRect` / 按坐标的鼠标操作）之前**要等舞台恒等。Playwright 的 `locator.click()` 自己会等元素位置稳定，不用靠它。
 * 工具栏一直显示时立即返回，不增加等待。
 */
export async function toolbarSlideDone(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const fit = document.querySelector('[data-testid="screen-fit"]')
    return fit !== null && getComputedStyle(fit).scale === 'none' && getComputedStyle(fit).translate === 'none'
  })
}

/**
 * 游玩 Escape → 暂停菜单 → 退出，回到选歌页（`App.svelte` 的 `handleBackToSelect`）。返回回到选歌页的时刻（Node 钟，只用来打日志，取在等工具栏之前）。
 * 返回前等工具栏滑入走完（`toolbarSlideDone`）：调用方随后按位置读几何、按坐标点鼠标都不会落在滑动中的舞台上（183）。
 */
export async function leaveGameplay(page: Page): Promise<number> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  const returnedAt = Date.now()
  await toolbarSlideDone(page)
  return returnedAt
}

/** 工具栏「主菜单」→ 主菜单。 */
export async function goToMenu(page: Page): Promise<void> {
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
}

/**
 * 主菜单 → （Initial 才点 logo 展开）→ Play → Solo → 选歌页（`App.svelte` 的 `handleMenuPlay`；#87 起 Play 先展开成 Solo / Roam / Back）。
 * 49x：从别的屏返回的主菜单已经是 TopLevel，按 `data-stage` 决定从哪一级开始点（`navigation.ts` 的 `enterSoloFromMainMenu`）。
 */
export async function enterSongSelectFromMenu(page: Page): Promise<void> {
  await playFromMainMenu(page)
}

/**
 * 已经在游玩屏（`waitForGameplayPlaying` 之后），谱面只有一个圆、在 `(100,100)`、时间 `lastObjectMs`：精确点一下，
 * 等价于 `gameplay-osu-tracer.spec.ts` 同一个共用实现（`playCirclesPreciselyUntilTimedIn`）。调用方自己再等 `results` 出现。
 * 调用前要 `installTrackTimeCapture(page)`。
 */
export async function playSingleCircleToResults(page: Page, testInfo: TestInfo, lastObjectMs: number): Promise<void> {
  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const canvas = createOsuPlayfieldTransform(stageBox.width, stageBox.height).toCanvas(100, 100)
  await playCirclesPreciselyUntilTimedIn(
    page,
    [{ kind: 'click', clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: lastObjectMs }],
    testInfo,
    { maxOvershootMs: odToHitWindows(5).great - 15 },
  )
}
