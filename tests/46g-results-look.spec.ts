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
// 期望值全部由 `src/screens/resultsAccuracyTimeline.ts`、`resultsHistogram.ts`、`scoreProcessor.ts`、`resultsRank.ts` 导出的纯函数算出，这里不重抄常数。
// 只有徽章的几何（盒子半宽半高、环比圈多出的半径）是组件自己的，写在下面 `BADGE_*` 旁边并注明出处。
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
import { computeRankDisplay, rankLetter } from '../src/screens/resultsRank.ts'
import { formatAccuracy } from '../src/scoring/formatUtils.ts'
import { accuracyRoll, rollingCountAt, rollingEndMs, rollingValueAt, scoreRoll, statCountRoll } from '../src/screens/results/resultsRolling.ts'
import { TIMELINE_END, accuracyFillTarget, accuracyTimelineAt, gradeSegments, type AccuracyTimelineInput } from '../src/screens/resultsAccuracyTimeline.ts'

type Rgb = [number, number, number]
type Hit = 'great' | 'late' | 'miss'

const TITLE = '46g look'
const VERSION = '46g playfield'
const CIRCLE_COUNT = 40
const FIRST_CIRCLE_MS = 2000
const CIRCLE_SPACING_MS = 400
const LATE_PRESS_MS = 110
const GREAT_WINDOW_MS = odToHitWindows(0).great

/** 徽章盒的半宽、半高：`AccuracyCircle.svelte` 的 `BADGE_W / 2`、`BADGE_H / 2`，盒子中心 = 左上角 + 半宽、半高。 */
const BADGE_HALF_W = 14
const BADGE_HALF_H = 7
/** 徽章环比圈多出的半径：官方 `AccuracyCircle.cs:181`（Horizontal −20、Vertical −15）。 */
const BADGE_RING_PAD_X = 20
const BADGE_RING_PAD_Y = 15

const TOL_OPACITY = 1 / 255
const TOL_SCALE = 1 / 255
const TOL_PX = 0.5
const TOL_DEG = 0.5
const TOL_COLOUR = 2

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
  circleScale: number
  circleW: number
  circleH: number
  rankText: string
  letter: { opacity: number; a: number; b: number; f: number; textScale: number; flash: number; superFlash: number }
  failedS: { opacity: number; colour: string; a: number; b: number; f: number } | null
  badges: { label: string; left: number; top: number; w: number; h: number; opacity: number; glow: number; appearAt: number }[]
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
    const circle = document.querySelector('[data-testid="results-accuracy-circle"]') as HTMLElement
    const root = document.querySelector('[data-testid="results"]') as HTMLElement
    const num = (s: string): number => Number.parseFloat(s)
    // 2D 的 computed transform 是 matrix(a, b, c, d, e, f)；没有变换时是 none。
    const matrix = (el: Element): number[] => {
      const t = getComputedStyle(el).transform
      return t === 'none' ? [1, 0, 0, 1, 0, 0] : t.slice(7, -1).split(',').map((x) => Number.parseFloat(x))
    }
    const letter = circle.querySelector('.letter') as HTMLElement
    const lm = matrix(letter)
    const textM = matrix(circle.querySelector('.letter-text') as HTMLElement)
    const failed = circle.querySelector('.failed-s') as HTMLElement | null
    const failedM = failed ? matrix(failed) : [1, 0, 0, 1, 0, 0]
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
      circleScale: num(circle.getAttribute('data-circle-scale') ?? ''),
      // 46c：圈宽 230·u 不是整像素，取计算样式（布局尺寸、不受 transform 影响），不取取整过的 offsetWidth。
      circleW: num(getComputedStyle(circle).width),
      circleH: num(getComputedStyle(circle).height),
      rankText: (circle.querySelector('[data-testid="results-rank"]') as HTMLElement).textContent?.trim() ?? '',
      letter: {
        opacity: num(getComputedStyle(letter).opacity),
        a: lm[0],
        b: lm[1],
        f: lm[5],
        textScale: textM[0],
        flash: num(getComputedStyle(circle.querySelector('.flash') as Element).opacity),
        superFlash: num(getComputedStyle(circle.querySelector('.super-flash') as Element).opacity),
      },
      failedS: failed
        ? { opacity: num(getComputedStyle(failed).opacity), colour: getComputedStyle(failed).color, a: failedM[0], b: failedM[1], f: failedM[5] }
        : null,
      badges: Array.from(circle.querySelectorAll('[data-testid^="results-rank-badge-"]')).map((el) => {
        const e = el as HTMLElement
        const cs = getComputedStyle(e)
        return {
          label: (e.dataset.testid ?? '').replace('results-rank-badge-', ''),
          left: num(cs.left),
          top: num(cs.top),
          w: e.offsetWidth,
          h: e.offsetHeight,
          opacity: num(cs.opacity),
          glow: num(getComputedStyle(e.querySelector('.badge-glow') as Element).opacity),
          appearAt: Number(e.getAttribute('data-appear-at')),
        }
      }),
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

/** 把 CSS 颜色字符串读成 0..255 的 rgb（兼容 `rgb()` / `rgba()` 与 `color(srgb …)`）。 */
function parseColour(s: string): Rgb {
  if (s.startsWith('color(')) {
    const [r = 0, g = 0, b = 0] = s.slice(6, -1).trim().split(/\s+/).slice(1, 4).map(Number)
    return [r * 255, g * 255, b * 255]
  }
  const [r = 0, g = 0, b = 0] = (s.match(/[\d.]+/g) ?? []).map(Number)
  return [r, g, b]
}

/** 在页面里把一组 CSS 颜色表达式解析成 rgb（探针元素，用完即删）。 */
async function resolveColours(page: Page, exprs: readonly string[]): Promise<Rgb[]> {
  const raw = await page.evaluate(
    (list: string[]): string[] =>
      list.map((expr) => {
        const probe = document.createElement('span')
        probe.style.color = expr
        document.body.append(probe)
        const colour = getComputedStyle(probe).color
        probe.remove()
        return colour
      }),
    [...exprs],
  )
  return raw.map(parseColour)
}

// ---- 对照纯函数 -------------------------------------------------------------------------------------------------------------

interface Ctx {
  /** `var(--danger)` 解析出的 rgb：失败的 S 变红时用。 */
  danger: Rgb
  /** `var(--text-primary)` 解析出的 rgb：失败的 S 的白端（46g 修复轮 C 裁定 2：官方的白在本仓对应这个令牌）。 */
  textPrimary: Rgb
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
  const resolved = await resolveColours(page, ['var(--danger)', 'var(--text-primary)'])
  return { danger: resolved[0] ?? [0, 0, 0], textPrimary: resolved[1] ?? [0, 0, 0], u: screenU(page) }
}

function nearly(actual: number, expected: number, tol: number, what: string): void {
  expect(Math.abs(actual - expected), `${what}：读到 ${actual}，期望 ${expected}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

function nearlyRgb(actual: Rgb, expected: Rgb, what: string): void {
  actual.forEach((v, k) => nearly(v, expected[k] ?? 0, TOL_COLOUR, `${what}（通道 ${k}）`))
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
  nearly(s.circleScale, exp.circleScale, TOL_SCALE, `${at}：圈的缩放`)

  nearly(s.letter.opacity, exp.rankText.alpha, TOL_OPACITY, `${at}：字母的不透明度`)
  nearly(s.letter.f, exp.rankText.offsetY * ctx.u, TOL_PX, `${at}：字母的竖直位移`)
  nearly((Math.atan2(s.letter.b, s.letter.a) * 180) / Math.PI, exp.rankText.rotation, TOL_DEG, `${at}：字母的旋转`)
  nearly(s.letter.textScale, exp.rankText.scale, TOL_SCALE, `${at}：字母的缩放`)
  nearly(s.letter.flash, exp.rankText.flashAlpha, TOL_OPACITY, `${at}：闪光层的不透明度`)
  nearly(s.letter.superFlash, exp.rankText.superFlashAlpha, TOL_OPACITY, `${at}：白色大光晕的不透明度`)

  const f = s.failedS
  if (exp.failedS === null) {
    expect(f, `${at}：只有「够 S、只因 miss 拿到 A」才有叠在字母上的那层 S`).toBeNull()
  } else if (f === null) {
    throw new Error(`${at}：这一层应当在（failedS），DOM 里没有 .failed-s`)
  } else {
    nearly(f.opacity, exp.failedS.alpha, TOL_OPACITY, `${at}：失败的 S 的不透明度`)
    nearly(f.f, exp.failedS.offsetY * ctx.u, TOL_PX, `${at}：失败的 S 的竖直位移`)
    nearly((Math.atan2(f.b, f.a) * 180) / Math.PI, exp.failedS.rotation, TOL_DEG, `${at}：失败的 S 的旋转`)
    // color-mix(in srgb, var(--danger) P%, var(--text-primary))：P = red × 100（46g 修复轮 C：白端从 #fff 改为令牌）。
    const red = exp.failedS.red
    const mixed: Rgb = [0, 1, 2].map((k) => red * (ctx.danger[k] ?? 0) + (1 - red) * (ctx.textPrimary[k] ?? 0)) as Rgb
    nearlyRgb(parseColour(f.colour), mixed, `${at}：失败的 S 的颜色`)
  }

  // 徽章：DOM 里六个都在，按 rank 的字母找。个数 = 有出现时刻（有限）的那几个。
  expect(s.badges.length, `${at}：徽章的个数（六个都在 DOM 里，不该出现的隐藏）`).toBe(exp.badges.length)
  for (const b of exp.badges) {
    const label = rankLetter(b.rank)
    const dom = s.badges.find((x) => x.label === label)
    expect(dom, `${at}：徽章 ${label} 在 DOM 里`).toBeDefined()
    if (dom === undefined) continue
    if (Number.isFinite(b.appearAt)) {
      nearly(dom.appearAt, b.appearAt, 1e-6, `${at}：徽章 ${label} 的出现时刻（官方 inverseEasing 算出）`)
    } else {
      expect(dom.appearAt, `${at}：徽章 ${label} 隐藏，出现时刻应为 Infinity`).toBe(Infinity)
    }
    nearly(dom.opacity, b.alpha, TOL_OPACITY, `${at}：徽章 ${label} 的不透明度`)
    nearly(dom.glow, b.overlayAlpha, TOL_OPACITY, `${at}：徽章 ${label} 的光晕`)
    if (Number.isFinite(b.appearAt)) {
      // 盒子的实际尺寸（offsetWidth/Height，不受 transform 影响，取整到整像素）应当是 2 × BADGE_HALF_* 个单位：常量是推断的，这里量一次（2026-10-28 补）。
      nearly(dom.w, 2 * BADGE_HALF_W * ctx.u, 1, `${at}：徽章 ${label} 的盒宽`)
      nearly(dom.h, 2 * BADGE_HALF_H * ctx.u, 1, `${at}：徽章 ${label} 的盒高`)
      // 位置：圈心为容器的一半，徽章的环比圈大出 BADGE_RING_PAD（官方 :181）；角度按 RankBadge 的 position 转。半宽、环距都是单位数，乘 u。
      const cx = s.circleW / 2
      const cy = s.circleH / 2
      const theta = -Math.PI / 2 - (1 - b.position) * Math.PI * 2
      nearly(dom.left + BADGE_HALF_W * ctx.u, cx + (cx + BADGE_RING_PAD_X * ctx.u) * Math.cos(theta), TOL_PX, `${at}：徽章 ${label} 的 x`)
      nearly(dom.top + BADGE_HALF_H * ctx.u, cy + (cy + BADGE_RING_PAD_Y * ctx.u) * Math.sin(theta), TOL_PX, `${at}：徽章 ${label} 的 y`)
    }
  }

  // 分级圈：六段的起止对照当前模式的截断（`gradeSegments`）。
  const expGrades = gradeSegments(input.cutoffs)
  expect(s.grades.length, `${at}：分级圈段数`).toBe(expGrades.length)
  expGrades.forEach((e, k) => {
    const g = s.grades[k]
    expect(g, `${at}：分级圈第 ${k} 段`).toBeDefined()
    if (g === undefined) return
    expect(g.rank, `${at}：分级圈第 ${k} 段的评级`).toBe(e.rank)
    nearly(g.start, e.start, 1e-9, `${at}：分级圈第 ${k} 段的起点`)
    nearly(g.end, e.end, 1e-9, `${at}：分级圈第 ${k} 段的终点`)
  })
}

// ---- 测试 -----------------------------------------------------------------------------------------------------------------

const X_INPUT: AccuracyTimelineInput = { rank: ScoreRank.X, accuracy: accuracyOf(PLAN_X), silver: false, cutoffs: BASE_ACCURACY_CUTOFFS }

test('全中一局（X）：从游玩进结算，几个时刻读圈的缩放、分级圈、填充、徽章与字母，对照官方曲线；终态的填充与徽章的个数与位置', { tag: '@gpu' }, async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playOsuRound(page, testInfo, OSZ_X, PLAN_X)
  const ctx = await contextOf(page)
  const first = await readScene(page)
  expect(first.title, '真实入口进来的应当是这份谱面').toBe(TITLE)
  for (const t of [0, 150, 900, 1700, 1950, 2300, 3000, 3900, TIMELINE_END - 1, TIMELINE_END, 5200, 6500]) {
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
  // 终态：圈填到修正后的目标值（accuracyFillTarget 的三处修正），徽章六个都出现（X 不隐藏任何一个）。
  const terminal = await readScene(page)
  nearly(terminal.fill, accuracyFillTarget(X_INPUT.accuracy, X_INPUT.rank, X_INPUT.cutoffs), 1e-9, '终态：填充')
  expect(terminal.badges.filter((b) => Number.isFinite(b.appearAt)).length, '终态：X 的六个徽章都出现').toBe(6)
  expect(errors).toEqual([])
})

// ---- 修复轮 C（46g 裁定 3、4、5）：成绩卡的顺序、圈的上边距与小牌的盒子 -----------------------------------------------

test('catch 一局：分级圈各段的分界按 catch 的截断（CATCH_ACCURACY_CUTOFFS），不是基类的；徽章只有 D', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playCatchRound(page, OSZ_CATCH)
  const ctx = await contextOf(page)
  // 结算页按模式取截断：catch 的 S 段起点与基类的不同，两边都从模块里算，不写死数字。
  const catchS = gradeSegments(CATCH_ACCURACY_CUTOFFS).find((g) => g.rank === ScoreRank.S)
  const baseS = gradeSegments(BASE_ACCURACY_CUTOFFS).find((g) => g.rank === ScoreRank.S)
  expect(catchS?.start, 'catch 与基类的 S 段起点应当不同（否则这条测不出按模式取）').not.toBe(baseS?.start)
  const input: AccuracyTimelineInput = { rank: ScoreRank.D, accuracy: 0, silver: false, cutoffs: CATCH_ACCURACY_CUTOFFS }
  await freezeResultsAt(page, TIMELINE_END)
  expectSceneAt(await readScene(page), input, TIMELINE_END, 'catch', ctx)
  expect(errors).toEqual([])
})
