// 46g 端到端：结算页的入场时间线、成绩面板的淡入、直方图与滚动条（票面 46g「验收」的端到端部分）。
//
// ⚠️ 修复轮 B 只写、不跑：本轮没有开浏览器，只过了 `tsc -p tsconfig.tests.json`。第二阶段由 leader 放行后这样跑（前台加 `--global-timeout`，取值低于 Bash 超时）：
//   node tools/local/e2e.mjs 46g <端口> --gpu --trace off --global-timeout <毫秒> tests/46g-results-look.spec.ts
//
// 入口：导入合成谱面（真实的 `osz-file-input`）→ 选歌页点「开始」（`start-difficulty`）→ 游玩（`playCirclesPreciselyUntilTimedIn` 精确点击）→ 结算页。
// 不直接改屏幕状态，也不 seek 结算页。
//
// 按时刻读数：`window.__owResultsClock` 是手动时钟（`installResultsClock`），结算页挂载时它是 0。`freezeResultsAt(page, t)` 把它推到
// 挂载后 t 毫秒并等三帧；然后在**同一次 `page.evaluate`** 里读 `data-elapsed` 与各层的计算样式。先断言 `data-elapsed` 就是定格的那一刻，
// 再拿每一层与纯函数的期望值比残差。终态（t ≥ TIMELINE_END）两处的 `data-elapsed` 都是 "Infinity"。
//
// 期望值全部由 `src/screens/resultsAccuracyTimeline.ts`、`results/rankDisc.ts`、`results/resultsEntry.ts`、`resultsHistogram.ts`、`scoreProcessor.ts`、`resultsRank.ts` 导出的纯函数算出，这里不重抄常数。
// #17 PR-2：V1 的准确率圈换成了 V2 的 D 形评级盘（`ArgonScoreRankDisplay.cs`）：圈的缩放、字母的位移 / 旋转 / 闪光、徽章都没有了，
// 改读评级盘各层（字形、加色副本、右半边的光、红闪）的计算样式，对照 `rankDiscAt`；分级环的段对照 `gradedRingSegments`。填环与展开进度的时间线没变，照旧对照 `accuracyTimelineAt`。
// #17 PR-B：评级盘换成 R2 斜切实心评级牌（`results-rank-reveal`）：时间线与各层不变，入场改随判决块（组 2，从左进），去掉了光（V8 不发光），正方形改查牌的宽高比。
//
// 容差（事先定，不按读数反推）：
//   · 不透明度与缩放：1/255，8 位 alpha 与合成的量化；
//   · 位置：0.5 px，布局按 1/64 px 取整，再加半个设备像素的余量（视口 DPR = 1）；
//   · 旋转：0.5°。字母的旋转半径约 40 px，0.5° 的弧长约 0.35 px，在半像素之内；
//   · 颜色通道：2/255，`color-mix` 与 rgb 的取整。
//
// 评级怎么打出来（40 个圆，第 i 个在 2000 + 400·i ms，位置见 `circleAt`；判定只由按下时刻相对圆的时刻决定）：
//   · X（SS）：40 个全中（偏差 0）。准确率 1，X。
//   · catch 一局：4 个果子，不接，全部 miss，D。只读分级圈的分界（对照 `CATCH_ACCURACY_CUTOFFS` 与 `BASE_ACCURACY_CUTOFFS`）。
//
// 「autoplay 进结算不播时间线，第一帧就是终态」不在本文件：22g 接上 AT 入口之后，由 `tests/22g-automation-mods.spec.ts`（D296）从真实入口覆盖。

import { expect, type Page, type TestInfo } from '@playwright/test'
import { test } from './helpers/seededTest'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { playCirclesPreciselyUntilTimedIn, waitForGameplayPlaying, type PreciseActionTarget } from './helpers/gameplayReady'
import { nextFrames, openLibraryWith, startFromSelect, type OszFile } from './helpers/loader16b'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'
import { ScoreRank } from '../src/scoring/rank.ts'
import { BASE_ACCURACY_CUTOFFS, CATCH_ACCURACY_CUTOFFS } from '../src/scoring/scoreProcessor.ts'
import { computeRankDisplay } from '../src/screens/resultsRank.ts'
import { formatAccuracy } from '../src/scoring/formatUtils.ts'
import { accuracyRoll, rollingCountAt, rollingEndMs, rollingValueAt, scoreRoll, statCountRoll } from '../src/screens/results/resultsRolling.ts'
import { TIMELINE_END, accuracyFillTarget, accuracyTimelineAt, isFailedSDueToMisses, type AccuracyTimelineInput } from '../src/screens/resultsAccuracyTimeline.ts'
import { gradedRingSegments, rankDiscAt } from '../src/screens/results/rankDisc.ts'
import { panelEntryAt } from '../src/screens/results/resultsEntry.ts'
import { plateGeometry } from '../src/screens/results/rankPlate.ts'

type Hit = 'great' | 'late' | 'miss'

const TITLE = '46g look'
const VERSION = '46g playfield'
const CIRCLE_COUNT = 40
const FIRST_CIRCLE_MS = 2000
const CIRCLE_SPACING_MS = 400
const LATE_PRESS_MS = 110
const GREAT_WINDOW_MS = odToHitWindows(0).great

const TOL_OPACITY = 1 / 255
const TOL_SCALE = 1 / 255
const TOL_PX = 0.5

// ---- 谱面 ----------------------------------------------------------------------------------------------------------------

/** 第 i 个圆的位置（osu 坐标）与判定时刻（谱面时间，ms）。6 列 4 行，相邻两个圆的中心相距 80 px，不重叠。 */
function circleAt(i: number): { x: number; y: number; timeMs: number } {
  return {
    x: 64 + (i % 6) * 80,
    y: 80 + (Math.floor(i / 6) % 4) * 80,
    timeMs: FIRST_CIRCLE_MS + i * CIRCLE_SPACING_MS,
  }
}

function buildOsu(setId: number, mode: 0 | 2, objects: readonly string[]): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${mode}
StackLeniency: 0.7

[TimingPoints]
0,2000,4,2,0,100,1,0

[Metadata]
Title:${TITLE}
TitleUnicode:${TITLE}
Artist:46g-artist
ArtistUnicode:46g-artist
Creator:46g-mapper
Version:${VERSION}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:0.4
SliderTickRate:1

[HitObjects]
${objects.join('\n')}
`
}

function oszOf(name: string, osuText: string): OszFile {
  const wavDataUri = synthSoundDataUri({ durationMs: 20000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const zipped = zipSync({ [`${name}.osu`]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes })
  return { name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipped) }
}

const CIRCLE_OBJECTS: string[] = Array.from({ length: CIRCLE_COUNT }, (_, i) => {
  const c = circleAt(i)
  return `${c.x},${c.y},${c.timeMs},1,0,0:0:0:0:`
})

/** catch 的 4 个果子：不接，全部 miss。接盘默认停在中央（`catcherXState = PLAYFIELD_WIDTH / 2` = 256，无输入就不动），
 *  CS 4 的捕获半宽约 48.7（`catchHalfWidth(4)`），所以果子放在离中央 60 以上的地方（x = 24、80、432、488），一个都接不到。
 *  旧的位置 64、164、264、364 里 264 离中央只有 8，会被接到（accuracy 0.25，2026-10-28 第一次实跑读到 fill 0.249）。 */
const CATCH_OBJECTS: string[] = [24, 80, 432, 488].map((x, i) => `${x},192,${2000 + i * 800},1,0,0:0:0:0:`)

const OSZ_X = oszOf('46g-x', buildOsu(946101, 0, CIRCLE_OBJECTS))
const OSZ_CATCH = oszOf('46g-catch', buildOsu(946106, 2, CATCH_OBJECTS))

/** 按 `lates`（晚按 110 ms）与 `misses`（不按）给 40 个圆的打法；其余全中。 */
function plan(lates: readonly number[], misses: readonly number[]): Hit[] {
  return Array.from({ length: CIRCLE_COUNT }, (_, i): Hit => (misses.includes(i) ? 'miss' : lates.includes(i) ? 'late' : 'great'))
}

const PLAN_X = plan([], [])

/** 准确率 = (300·n300 + 100·n100) / (300·总圈数)，与计分处理器同一公式（miss 计入总数）。 */
function accuracyOf(hits: readonly Hit[]): number {
  const n300 = hits.filter((h) => h === 'great').length
  const n100 = hits.filter((h) => h === 'late').length
  return (300 * n300 + 100 * n100) / (300 * hits.length)
}

// ---- 可注入时钟与游玩 -------------------------------------------------------------------------------------------------------

/** 结算页的手动时钟：挂载前冻结在 0（`window.__owResultsClockState.t`）。`freezeResultsAt` 只往前推。 */
async function installResultsClock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = { t: 0 }
    const w = window as unknown as { __owResultsClockState: { t: number }; __owResultsClock: { now(): number } }
    w.__owResultsClockState = state
    w.__owResultsClock = { now: () => state.t }
  })
}

/** 把结算页的时钟推到挂载后 `ms` 毫秒，等三帧让 rAF 与 Svelte 的刷新都走完。 */
async function freezeResultsAt(page: Page, ms: number): Promise<void> {
  await page.evaluate((t: number) => {
    const w = window as unknown as { __owResultsClockState: { t: number } }
    w.__owResultsClockState.t = t
  }, ms)
  await nextFrames(page, 3)
}

/** 真实入口：导入 → 选歌页开局。之后由调用方等游玩屏或结算页。 */
async function importAndStart(page: Page, osz: OszFile): Promise<void> {
  await installTrackTimeCapture(page)
  await installResultsClock(page)
  await openLibraryWith(page, osz)
  await startFromSelect(page)
}

/** 游玩一局（osu 谱面）：按 `hits` 精确点击，返回时结算页已经可见。`shiftMs`：判 great 的按键都晚按这么多（默认 0；正中桶为空那一局用 40）。 */
async function playOsuRound(page: Page, testInfo: TestInfo, osz: OszFile, hits: readonly Hit[], shiftMs = 0): Promise<void> {
  await importAndStart(page, osz)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  const stage = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { left: rect.left, top: rect.top, width: el.clientWidth, height: el.clientHeight }
  })
  const transform = createOsuPlayfieldTransform(stage.width, stage.height)
  const targets: PreciseActionTarget[] = []
  hits.forEach((hit, i) => {
    if (hit === 'miss') return
    const c = circleAt(i)
    const p = transform.toCanvas(c.x, c.y)
    targets.push({
      kind: 'click',
      timeMs: c.timeMs + (hit === 'late' ? LATE_PRESS_MS : shiftMs),
      clientX: stage.left + p.x,
      clientY: stage.top + p.y,
    })
  })
  await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: GREAT_WINDOW_MS - 15 })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  // 303：统计面板默认隐藏，先点已展开的成绩卡（原值：统计随结算页出现即可见 → 新值：先点卡；理由：官方 `StatisticsPanel.StartHidden`，`:45`）。
  // 读数（直方图的柱高等）是计算样式，展开与否不影响读到的值；这里展开，是为了让这些断言读的是用户看得见的那一页。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
}

/** 游玩一局（catch）：不接任何果子，等结算页出现。 */
async function playCatchRound(page: Page, osz: OszFile): Promise<void> {
  await importAndStart(page, osz)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
}

// ---- 读数（每个时刻一次 page.evaluate）---------------------------------------------------------------------------------------

interface SceneRaw {
  title: string
  circleElapsed: string
  panelElapsed: string
  fill: number
  gradeProgress: number
  rankText: string
  /** #17 PR-2：评级盘各层的计算样式（不是 data 属性）。`red` 只有「够 S、只因 miss 得 A」才有。 */
  disc: {
    opacity: number
    offsetX: number
    glyph: number
    additive: number
    additiveScale: number
    red: number | null
    /** 盘的宽、高（布局尺寸）。 */
    w: number
    h: number
  }
  grades: { rank: number; start: number; end: number }[]
  stats: { score: number; accuracy: number; maxCombo: number }
  breakdown: number[]
  /** #17 PR-1：滚动揭晓的数字。`label` 是容器 `aria-label`（终值），`text` 是此刻显示的文字。 */
  numbers: {
    score: { text: string; label: string }
    items: { index: number; text: string; label: string; count: number | null }[]
  }
  histogram: {
    barHeightPx: number
    bars: {
      total: number
      empty: boolean
      centre: boolean
      segments: { result: string | null; count: number; heightPx: number; bottomPx: number; colour: string; radius: string }[]
    }[]
  } | null
}

async function readScene(page: Page): Promise<SceneRaw> {
  return page.evaluate((): SceneRaw => {
    const circle = document.querySelector('[data-testid="results-rank-reveal"]') as HTMLElement
    const hero = document.querySelector('[data-testid="results-hero"]') as HTMLElement
    const root = document.querySelector('[data-testid="results"]') as HTMLElement
    const num = (s: string): number => Number.parseFloat(s)
    // 2D 的 computed transform 是 matrix(a, b, c, d, e, f)；没有变换时是 none。
    const matrix = (el: Element): number[] => {
      const t = getComputedStyle(el).transform
      return t === 'none' ? [1, 0, 0, 1, 0, 0] : t.slice(7, -1).split(',').map((x) => Number.parseFloat(x))
    }
    const glyphs = Array.from(circle.querySelectorAll('.glyph')) as HTMLElement[]
    const additive = circle.querySelector('.glyph-additive') as HTMLElement
    const red = circle.querySelector('[data-testid="results-rank-red"]') as HTMLElement | null
    const histEl = document.querySelector('[data-testid="results-histogram"]') as HTMLElement | null
    const histogram = histEl
      ? {
          barHeightPx: num(getComputedStyle(histEl.querySelector('.histogram-bar') as Element).height),
          bars: Array.from(histEl.querySelectorAll('.histogram-bar')).map((bar) => ({
            total: Number(bar.getAttribute('data-count')),
            empty: bar.classList.contains('histogram-bar-empty'),
            centre: bar.classList.contains('histogram-bar-centre'),
            segments: Array.from(bar.querySelectorAll('.histogram-seg')).map((seg) => {
              const cs = getComputedStyle(seg)
              return {
                result: seg.getAttribute('data-result'),
                count: Number(seg.getAttribute('data-seg-count')),
                heightPx: num(cs.height),
                bottomPx: num(cs.bottom),
                colour: cs.backgroundColor,
                radius: cs.borderTopLeftRadius,
              }
            }),
          })),
        }
      : null
    const opacityOf = (sel: string): number => num(getComputedStyle(document.querySelector(sel) as Element).opacity)
    return {
      title: (document.querySelector('[data-testid="results-title"]') as HTMLElement).textContent?.trim() ?? '',
      circleElapsed: circle.getAttribute('data-elapsed') ?? '',
      panelElapsed: root.getAttribute('data-elapsed') ?? '',
      fill: num(circle.getAttribute('data-fill') ?? ''),
      gradeProgress: num(circle.getAttribute('data-grade-progress') ?? ''),
      rankText: (circle.querySelector('[data-testid="results-rank"]') as HTMLElement).textContent?.trim() ?? '',
      disc: {
        opacity: num(getComputedStyle(hero).opacity),
        offsetX: matrix(hero)[4] ?? 0,
        glyph: num(getComputedStyle(glyphs[0] as Element).opacity),
        additive: num(getComputedStyle(additive).opacity),
        additiveScale: matrix(additive)[0] ?? 1,
        red: red ? num(getComputedStyle(red).opacity) : null,
        w: circle.getBoundingClientRect().width,
        h: circle.getBoundingClientRect().height,
      },
      // 205：分级圈画在画布上，没有 DOM 节点，段的起止由圈的 `data-grade-segments` 给出。
      grades: JSON.parse(circle.getAttribute('data-grade-segments') ?? '[]') as { rank: number; start: number; end: number }[],
      stats: {
        score: opacityOf('[data-testid="results-score"]'),
        accuracy: opacityOf('[data-testid="results-accuracy"]'),
        maxCombo: opacityOf('[data-testid="results-max-combo"]'),
      },
      breakdown: Array.from(document.querySelectorAll('[data-testid^="results-breakdown-count-"]')).map((el) =>
        num(getComputedStyle(el).opacity),
      ),
      numbers: {
        score: {
          text: (document.querySelector('[data-testid="results-score"]') as HTMLElement).textContent?.trim() ?? '',
          label: document.querySelector('[data-testid="results-score"]')?.getAttribute('aria-label') ?? '',
        },
        items: Array.from(document.querySelectorAll('[data-stat-index]')).map((el) => ({
          index: Number((el as HTMLElement).dataset.statIndex),
          text: el.textContent?.trim() ?? '',
          label: el.getAttribute('aria-label') ?? '',
          count: (el as HTMLElement).dataset.count === undefined ? null : Number((el as HTMLElement).dataset.count),
        })),
      },
      histogram,
    }
  })
}

// ---- 对照纯函数 -------------------------------------------------------------------------------------------------------------

interface Ctx {
  /** 一个官方单位的像素（46c：结算页在屏幕层、工具栏显示，u = min(W/1024, (H − 40·s1)/768)）。时间线给的位移、小牌的盒子与环都以单位计。 */
  u: number
}

/** 46c：屏幕层单位（官方 `OsuGame.cs:940-942`、`:1108`、`:183`）。 */
function screenU(page: Page): number {
  const vp = page.viewportSize()!
  const s1 = Math.min(vp.width / 1024, vp.height / 768)
  return Math.min(vp.width / 1024, (vp.height - 40 * s1) / 768)
}

async function contextOf(page: Page): Promise<Ctx> {
  return { u: screenU(page) }
}

function nearly(actual: number, expected: number, tol: number, what: string): void {
  expect(Math.abs(actual - expected), `${what}：读到 ${actual}，期望 ${expected}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

/**
 * #17 PR-1：结算页根节点的时钟走到「圈的时间线」与「最后一项统计滚完」中较晚的那个（`Results.svelte`）；统计项数从页面上读（判定行有几行）。
 */
function panelEndMs(s: SceneRaw): number {
  const statCount = Math.max(3, ...s.numbers.items.map((i) => i.index + 1))
  return Math.max(TIMELINE_END, rollingEndMs(statCount))
}

/** 终值：测试自己写死的期望（全中的 {@link CIRCLE_COUNT} 个圆：总分 1 000 000、准确率 100%、连击 n/n、GREAT n、其余判定 0），不读页面自己的 `aria-label`。 */
interface ExpectedFinal {
  readonly total: number
  readonly accuracy: number
  /** 统计项序号 → 终值文本（不含滚动）：1 最大连击带满数，3 起是判定明细。 */
  readonly counts: ReadonlyMap<number, { readonly count: number; readonly max?: number }>
}

const X_FINAL: ExpectedFinal = {
  total: 1_000_000,
  accuracy: 1,
  counts: new Map([
    [1, { count: CIRCLE_COUNT, max: CIRCLE_COUNT }],
    [3, { count: CIRCLE_COUNT }],
    [4, { count: 0 }],
    [5, { count: 0 }],
    [6, { count: 0 }],
  ]),
}

/**
 * #17 PR-1：数字滚动的期望值（官方 `TotalScoreCounter` / `StatisticCounter` 3000 ms OutPow10、`AccuracyStatistic` 1500 ms OutQuad，
 * 起点 450 与 450 + 200 i；`results/resultsRolling.ts`）。终值取自测试里写死的 `expected`；容器 `aria-label` 必须等于它，显示文本必须等于同一个格式化套在 t 时刻的滚动值上。
 */
function expectNumbersAt(s: SceneRaw, expected: ExpectedFinal, t: number, at: string): void {
  const elapsed = t >= panelEndMs(s) ? Number.POSITIVE_INFINITY : t
  expect(s.numbers.score.label, `${at}：总分容器的 aria-label 是终值`).toBe(expected.total.toLocaleString('en-US'))
  expect(s.numbers.score.text, `${at}：总分此刻显示的文字`).toBe(rollingCountAt(elapsed, scoreRoll(expected.total)).toLocaleString('en-US'))
  const accuracyItem = s.numbers.items.find((i) => i.index === 0)
  expect(accuracyItem?.label, `${at}：准确率容器的 aria-label 是终值`).toBe(formatAccuracy(expected.accuracy))
  expect(accuracyItem?.text, `${at}：准确率此刻显示的文字`).toBe(formatAccuracy(rollingValueAt(elapsed, accuracyRoll(expected.accuracy))))
  for (const [index, final] of expected.counts) {
    const item = s.numbers.items.find((i) => i.index === index)
    expect(item, `${at}：统计项 ${index} 在页面上`).toBeDefined()
    if (!item) continue
    const maxText = final.max === undefined ? '' : `/${final.max}`
    expect(item.label, `${at}：统计项 ${index} 的 aria-label 是终值`).toBe(`${final.count}${maxText}`)
    expect(item.text, `${at}：统计项 ${index} 此刻显示的文字`).toBe(`${rollingCountAt(elapsed, statCountRoll(index, final.count))}${maxText}`)
  }
}

/** `t` 是挂载后的毫秒；`t ≥ TIMELINE_END` 时圈的期望值按终态算；根节点的时钟要等最后一项数字滚完（`panelEndMs`）才是 "Infinity"。 */
function expectSceneAt(s: SceneRaw, input: AccuracyTimelineInput, t: number, where: string, ctx: Ctx, expected?: ExpectedFinal): void {
  const at = `${where}（t=${t}）`
  const terminal = t >= TIMELINE_END
  const exp = accuracyTimelineAt(input, terminal ? Number.POSITIVE_INFINITY : t)
  expect(s.circleElapsed, `${at}：准确率圈的 data-elapsed 应当是定格的那一刻`).toBe(terminal ? 'Infinity' : String(t))
  expect(s.panelElapsed, `${at}：结算页根节点的 data-elapsed 应当是定格的那一刻`).toBe(t >= panelEndMs(s) ? 'Infinity' : String(t))
  // catch 那一条的 `input` 是只为分级圈拼的占位（评级 D、准确率 0），不是这一局的真实读数，数字的期望值没有依据，不查。
  if (expected) expectNumbersAt(s, expected, t, at)
  expect(s.rankText, `${at}：圈心的字母`).toBe(computeRankDisplay(input.rank, false, false).text)

  nearly(s.fill, exp.fill, 1e-9, `${at}：准确率圈的填充`)
  nearly(s.gradeProgress, exp.gradeProgress, 1e-9, `${at}：分级圈的展开进度`)
  // #17 PR-B：评级牌（R2 斜切实心牌）随判决块（`results-hero`）走组 2 的入场（`resultsEntry.ts`，从左侧滑入）；揭晓的各层对照 `rankDiscAt`。
  const discT = terminal ? Number.POSITIVE_INFINITY : t
  const entry = panelEntryAt(2, s.panelElapsed === 'Infinity' ? Number.POSITIVE_INFINITY : t)
  nearly(s.disc.opacity, entry.opacity, TOL_OPACITY, `${at}：评级牌（判决块）的入场不透明度`)
  nearly(s.disc.offsetX, entry.offsetX * ctx.u, TOL_PX, `${at}：评级牌（判决块）的入场位移（从左侧进）`)
  const failedS = isFailedSDueToMisses(input.rank, input.accuracy, input.cutoffs)
  const disc = rankDiscAt(input.rank, failedS, discT)
  nearly(s.disc.glyph, disc.glyphAlpha, TOL_OPACITY, `${at}：评级字形的不透明度`)
  nearly(s.disc.additive, disc.additiveAlpha, TOL_OPACITY, `${at}：加色副本的不透明度`)
  nearly(s.disc.additiveScale, disc.additiveScale, TOL_SCALE, `${at}：加色副本的缩放`)
  if (failedS) {
    expect(s.disc.red, `${at}：够 S 只因 miss 得 A 时有红字形`).not.toBeNull()
    nearly(s.disc.red ?? -1, disc.redAlpha * disc.glyphAlpha, TOL_OPACITY, `${at}：红闪`)
  } else {
    expect(s.disc.red, `${at}：只有「够 S、只因 miss 拿到 A」才有红字形`).toBeNull()
  }
  // #17 PR-B：牌的宽高比等于牌的几何（`plateGeometry`，斜切 0.2、字宽随评级），不被版式拉伸。
  const plate = plateGeometry(input.rank, 'hero')
  nearly(s.disc.w / s.disc.h, plate.width / plate.height, 0.01, `${at}：评级牌的宽高比`)

  // 分级环：段的起止对照当前模式的截断（V2 的分段，`gradedRingSegments`）。
  const expGrades = gradedRingSegments(input.cutoffs)
  expect(s.grades.length, `${at}：分级环段数`).toBe(expGrades.length)
  expGrades.forEach((e, k) => {
    const g = s.grades[k]
    expect(g, `${at}：分级环第 ${k} 段`).toBeDefined()
    if (g === undefined) return
    expect(g.rank, `${at}：分级环第 ${k} 段的评级`).toBe(e.rank)
    nearly(g.start, e.start, 1e-9, `${at}：分级环第 ${k} 段的起点`)
    nearly(g.end, e.end, 1e-9, `${at}：分级环第 ${k} 段的终点`)
  })
}

// ---- 测试 -----------------------------------------------------------------------------------------------------------------

const X_INPUT: AccuracyTimelineInput = { rank: ScoreRank.X, accuracy: accuracyOf(PLAN_X), silver: false, cutoffs: BASE_ACCURACY_CUTOFFS }

test('全中一局（X）：从游玩进结算，几个时刻读评级牌的入场、分级环、填充与字形，对照官方曲线；终态的填充与字形', { tag: '@gpu' }, async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playOsuRound(page, testInfo, OSZ_X, PLAN_X)
  const ctx = await contextOf(page)
  const first = await readScene(page)
  expect(first.title, '真实入口进来的应当是这份谱面').toBe(TITLE)
  for (const t of [0, 150, 250, 900, 1700, 1950, 2100, 2300, 3000, 3900, TIMELINE_END - 1, TIMELINE_END, 5200, 6500]) {
    await freezeResultsAt(page, t)
    const scene = await readScene(page)
    expectSceneAt(scene, X_INPUT, t, '全中', ctx, X_FINAL)
    // 滚动真的在滚：中途的总分与准确率都不是终值（读的是同一张现场，不是计算值对计算值）。
    if (t === 900) {
      expect(scene.numbers.score.text, '900 ms：总分还在滚').not.toBe(X_FINAL.total.toLocaleString('en-US'))
      expect(scene.numbers.items.find((i) => i.index === 0)?.text, '900 ms：准确率还在滚').not.toBe(formatAccuracy(X_INPUT.accuracy))
    }
    if (t === 0) expect(scene.numbers.score.text, '0 ms：总分从 0 起').toBe('0')
    if (t === 6500) expect(scene.numbers.score.text, '6500 ms：总分已是终值').toBe('1,000,000')
  }
  // 终态：环填到修正后的目标值（accuracyFillTarget 的三处修正）；字形满、加色副本没了、光停在静止值。
  const terminal = await readScene(page)
  nearly(terminal.fill, accuracyFillTarget(X_INPUT.accuracy, X_INPUT.rank, X_INPUT.cutoffs), 1e-9, '终态：填充')
  nearly(terminal.disc.glyph, 1, TOL_OPACITY, '终态：字形满')
  nearly(terminal.disc.additive, 0, TOL_OPACITY, '终态：加色副本淡完')
  expect(errors).toEqual([])
})

// ---- 修复轮 C（46g 裁定 3、4、5）：成绩卡的顺序、圈的上边距与小牌的盒子 -----------------------------------------------

test('catch 一局：分级环各段的分界按 catch 的截断（CATCH_ACCURACY_CUTOFFS），不是基类的；评级 D 低评级淡入后静止', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playCatchRound(page, OSZ_CATCH)
  const ctx = await contextOf(page)
  // 结算页按模式取截断：catch 的 S 段起点与基类的不同，两边都从模块里算，不写死数字。
  const catchS = gradedRingSegments(CATCH_ACCURACY_CUTOFFS).find((g) => g.rank === ScoreRank.S)
  const baseS = gradedRingSegments(BASE_ACCURACY_CUTOFFS).find((g) => g.rank === ScoreRank.S)
  expect(catchS?.start, 'catch 与基类的 S 段起点应当不同（否则这条测不出按模式取）').not.toBe(baseS?.start)
  const input: AccuracyTimelineInput = { rank: ScoreRank.D, accuracy: 0, silver: false, cutoffs: CATCH_ACCURACY_CUTOFFS }
  await freezeResultsAt(page, TIMELINE_END)
  expectSceneAt(await readScene(page), input, TIMELINE_END, 'catch', ctx)
  expect(errors).toEqual([])
})
