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
// 四档评级怎么打出来（40 个圆，第 i 个在 2000 + 400·i ms，位置见 `circleAt`；判定只由按下时刻相对圆的时刻决定）：
//   · X（SS）：40 个全中（偏差 0）。准确率 1，X。
//   · S：38 个全中，另 2 个晚按 110 ms。110 落在 `odToHitWindows(0)` 的 great 与 ok 之间（test 里核过），判 Good。准确率 (300·38 + 100·2)/(300·40)，S，没有 miss。
//   · A（普通）：37 个全中，3 个漏（不按）。准确率 0.925，A。
//   · A 以下（B）：35 个全中，5 个漏。准确率 0.875，B。
//   · 准确率够 S、只因 miss 拿到 A：39 个全中，1 个漏。准确率 0.975，有 miss 所以评级 A；`failedS` 那层 S 出现。
//   · catch 一局：4 个果子，不接，全部 miss，D。只读分级圈的分界（对照 `CATCH_ACCURACY_CUTOFFS` 与 `BASE_ACCURACY_CUTOFFS`）。
//   · 正中桶为空（裁定 3）：40 个圆都晚按 40 ms（都是 Great），偏差 40 落进 +40 那一桶，正中那一桶没有计数，它的空点是白色（官方 `HitEventTimingDistributionGraph.cs:268`）。
//
// 「autoplay 进结算不播时间线，第一帧就是终态」不在本文件：22g 接上 AT 入口之后，由 `tests/22g-automation-mods.spec.ts`（D296）从真实入口覆盖。
//
// 滚动条：`::-webkit-scrollbar*` 的计算样式。⚠️ 未在本机验证：第二阶段先确认 Chromium 对伪元素的 `getComputedStyle` 有返回值。
// Playwright 的 headless 带 `--hide-scrollbars`，那只影响绘制；它不影响样式读数，这是推断，未实测。

import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { playCirclesPreciselyUntilTimedIn, waitForGameplayPlaying, type PreciseActionTarget } from './helpers/gameplayReady'
import { nextFrames, openLibraryWith, startFromSelect, type OszFile } from './helpers/loader16b'
import { readBothPreferences } from './helpers/reducedMotion46j'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { ScoreRank } from '../src/scoring/rank.ts'
import { BASE_ACCURACY_CUTOFFS, CATCH_ACCURACY_CUTOFFS } from '../src/scoring/scoreProcessor.ts'
import { computeRankDisplay, rankLetter } from '../src/screens/resultsRank.ts'
import {
  TIMELINE_END,
  accuracyFillTarget,
  accuracyTimelineAt,
  gradeSegments,
  scoreOpacityAt,
  statOpacityAt,
  type AccuracyTimelineInput,
} from '../src/screens/resultsAccuracyTimeline.ts'
import {
  HISTOGRAM_CENTRE_BIN_INDEX,
  histogramGrowthAt,
  histogramSegments,
  type HistogramBin,
  type HistogramSegment,
} from '../src/screens/resultsHistogram.ts'

type Rgb = [number, number, number]
type Hit = 'great' | 'late' | 'miss'

const TITLE = '46g look'
const VERSION = '46g playfield'
const CIRCLE_COUNT = 40
const FIRST_CIRCLE_MS = 2000
const CIRCLE_SPACING_MS = 400
const LATE_PRESS_MS = 110
/** 正中桶为空那一局：40 个圆都晚按这么多（都判 Great，偏差 40 落进 +40 那一桶，正中（偏差 0）那一桶没有计数）。 */
const CENTRE_EMPTY_SHIFT_MS = 40
/** 官方 `HitEventTimingDistributionGraph.cs:213` 的 `minimum_height`：柱子最矮的高度占图高的比例。 */
const OFFICIAL_MINIMUM_HEIGHT = 0.02
const GREAT_WINDOW_MS = odToHitWindows(0).great
const OK_WINDOW_MS = odToHitWindows(0).ok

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
const OSZ_S = oszOf('46g-s', buildOsu(946102, 0, CIRCLE_OBJECTS))
const OSZ_A = oszOf('46g-a', buildOsu(946103, 0, CIRCLE_OBJECTS))
const OSZ_B = oszOf('46g-b', buildOsu(946104, 0, CIRCLE_OBJECTS))
const OSZ_FAILED_S = oszOf('46g-fs', buildOsu(946105, 0, CIRCLE_OBJECTS))
const OSZ_CATCH = oszOf('46g-catch', buildOsu(946106, 2, CATCH_OBJECTS))
const OSZ_REDUCED = oszOf('46g-rm', buildOsu(946107, 0, CIRCLE_OBJECTS))
const OSZ_CENTRE_EMPTY = oszOf('46g-ce', buildOsu(946108, 0, CIRCLE_OBJECTS))

/** 按 `lates`（晚按 110 ms）与 `misses`（不按）给 40 个圆的打法；其余全中。 */
function plan(lates: readonly number[], misses: readonly number[]): Hit[] {
  return Array.from({ length: CIRCLE_COUNT }, (_, i): Hit => (misses.includes(i) ? 'miss' : lates.includes(i) ? 'late' : 'great'))
}

const PLAN_X = plan([], [])
const PLAN_S = plan([36, 37], [])
const PLAN_A = plan([], [37, 38, 39])
const PLAN_B = plan([], [35, 36, 37, 38, 39])
const PLAN_FAILED_S = plan([], [39])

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

/** 准确率环的拍点光晕（`.rank-glow`）的 filter 读数：只看同一次运行里随时间变没变，见 46j 的那条用例。 */
async function sampleGlowFilters(page: Page): Promise<string[]> {
  const out: string[] = []
  for (let i = 0; i < 8; i++) {
    out.push(await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="results-rank-glow"]') as HTMLElement).filter))
    await page.waitForTimeout(150)
  }
  return out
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
      histogram,
    }
  })
}

/** 滚动条：`.results-scroll` 的 `::-webkit-scrollbar*` 计算样式（未在本机验证，见文件头）。 */
interface ScrollbarRaw {
  scrollbar: { width: string }
  thumb: { minHeight: string; radius: string; borderTop: string; background: string }
  track: { background: string }
}

async function readScrollbar(page: Page): Promise<ScrollbarRaw> {
  // 先把指针挪到页面外：指针停在滑块上时滑块是 `:hover` 色（`--gray-50`），读到的不是静止色（2026-10-28 第一次实跑：243 而不是 141）。
  await page.mouse.move(0, 0)
  await nextFrames(page, 2)
  return page.evaluate((): ScrollbarRaw => {
    const el = document.querySelector('[data-testid="results-scroll"]') as HTMLElement
    const pick = (pseudo: string): CSSStyleDeclaration => getComputedStyle(el, pseudo)
    const sb = pick('::-webkit-scrollbar')
    const thumb = pick('::-webkit-scrollbar-thumb')
    const track = pick('::-webkit-scrollbar-track')
    return {
      scrollbar: { width: sb.width },
      thumb: {
        minHeight: thumb.minHeight,
        radius: thumb.borderTopLeftRadius,
        borderTop: thumb.borderTopWidth,
        background: thumb.backgroundColor,
      },
      track: { background: track.backgroundColor },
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

/** `resolveColours` 的结果按变量名对上号。 */
function coloursByVar(varNames: readonly string[], resolved: readonly Rgb[]): Map<string, Rgb> {
  return new Map(varNames.map((v, k): [string, Rgb] => [v, resolved[k] ?? [0, 0, 0]]))
}

function nearly(actual: number, expected: number, tol: number, what: string): void {
  expect(Math.abs(actual - expected), `${what}：读到 ${actual}，期望 ${expected}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

function nearlyRgb(actual: Rgb, expected: Rgb, what: string): void {
  actual.forEach((v, k) => nearly(v, expected[k] ?? 0, TOL_COLOUR, `${what}（通道 ${k}）`))
}

/** `t` 是挂载后的毫秒；`t ≥ TIMELINE_END` 时期望值按终态算，DOM 的 data-elapsed 应当是 "Infinity"。 */
function expectSceneAt(s: SceneRaw, input: AccuracyTimelineInput, t: number, where: string, ctx: Ctx): void {
  const at = `${where}（t=${t}）`
  const terminal = t >= TIMELINE_END
  const exp = accuracyTimelineAt(input, terminal ? Number.POSITIVE_INFINITY : t)
  const expectedAttr = terminal ? 'Infinity' : String(t)
  expect(s.circleElapsed, `${at}：准确率圈的 data-elapsed 应当是定格的那一刻`).toBe(expectedAttr)
  expect(s.panelElapsed, `${at}：结算页根节点的 data-elapsed 应当是定格的那一刻`).toBe(expectedAttr)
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

/** 分数与统计项的淡入（裁定 5）：`results-score` 在 450 ms 直接显示，统计项每隔 200 ms 一项，各自淡入 100 ms。 */
function expectStatsAt(s: SceneRaw, t: number, where: string): void {
  const at = `${where}（t=${t}）`
  nearly(s.stats.score, scoreOpacityAt(t), TOL_OPACITY, `${at}：分数的不透明度`)
  nearly(s.stats.accuracy, statOpacityAt(0, t), TOL_OPACITY, `${at}：准确率的不透明度`)
  nearly(s.stats.maxCombo, statOpacityAt(1, t), TOL_OPACITY, `${at}：最大连击的不透明度`)
  expect(s.breakdown.length, `${at}：判定明细的行数`).toBeGreaterThan(0)
  s.breakdown.forEach((op, k) => nearly(op, statOpacityAt(3 + k, t), TOL_OPACITY, `${at}：判定明细第 ${k} 行的不透明度`))
}

/**
 * 直方图：每根柱子的分段对照 `histogramSegments`（bin 由 DOM 的 data-result / data-seg-count 还原），高与上移量乘载入进度。
 * `colours` 是 `colourVar` 解析出的 rgb。空桶的形状：圆角 999px（官方 `Circle`）。
 */
function expectHistogramAt(
  s: SceneRaw,
  expectedBars: readonly (readonly HistogramSegment[])[],
  t: number,
  colours: ReadonlyMap<string, Rgb>,
  where: string,
): void {
  const at = `${where}（t=${t}）`
  const hist = s.histogram
  expect(hist, `${at}：直方图应当在（osu 模式）`).not.toBeNull()
  if (hist === null) return
  const growth = histogramGrowthAt(t)
  expect(hist.bars.length, `${at}：柱子数`).toBe(expectedBars.length)
  hist.bars.forEach((bar, i) => {
    const segs = expectedBars[i] ?? []
    expect(bar.segments.length, `${at}：第 ${i} 根柱子的段数`).toBe(segs.length)
    bar.segments.forEach((seg, j) => {
      const e = segs[j]
      if (e === undefined) return
      const what = `${at}：第 ${i} 根柱子第 ${j} 段`
      expect(seg.result, `${what}的判定`).toBe(e.result === null ? null : String(e.result))
      expect(seg.count, `${what}的计数`).toBe(e.count)
      nearly(seg.heightPx, e.heightFraction * growth * hist.barHeightPx, TOL_PX, `${what}的高`)
      nearly(seg.bottomPx, e.offsetFraction * growth * hist.barHeightPx, TOL_PX, `${what}的上移`)
      const want = colours.get(e.colourVar)
      if (want === undefined) throw new Error(`${what}：颜色 ${e.colourVar} 没有解析`)
      nearlyRgb(parseColour(seg.colour), want, `${what}的颜色（${e.colourVar}）`)
      if (bar.empty) expect(seg.radius, `${what}：空桶是圆形端点`).toBe('999px')
    })
  })
}

/** 用 DOM 里的 data-result / data-seg-count 还原每根柱子的 bin，再算期望的分段（颜色变量名由调用方解析）。 */
function expectedBarsFrom(s: SceneRaw): HistogramSegment[][] {
  const hist = s.histogram
  if (hist === null) return []
  const maxTotal = Math.max(0, ...hist.bars.map((b) => b.total))
  return hist.bars.map((bar, i) => {
    const counts = new Map<HitResult, number>()
    for (const seg of bar.segments) {
      if (seg.result === null) continue
      const value = (Object.values(HitResult) as HitResult[]).find((v) => String(v) === seg.result)
      if (value === undefined) throw new Error(`data-result=${seg.result} 不是 HitResult 的值`)
      counts.set(value, seg.count)
    }
    const bin: HistogramBin = { counts, total: bar.total }
    return histogramSegments(bin, maxTotal, i === HISTOGRAM_CENTRE_BIN_INDEX)
  })
}

// ---- 测试 -----------------------------------------------------------------------------------------------------------------

const X_INPUT: AccuracyTimelineInput = { rank: ScoreRank.X, accuracy: accuracyOf(PLAN_X), silver: false, cutoffs: BASE_ACCURACY_CUTOFFS }

test('全中一局（X）：从游玩进结算，几个时刻读圈的缩放、分级圈、填充、徽章与字母，对照官方曲线；终态的填充与徽章的个数与位置', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playOsuRound(page, testInfo, OSZ_X, PLAN_X)
  const ctx = await contextOf(page)
  const first = await readScene(page)
  expect(first.title, '真实入口进来的应当是这份谱面').toBe(TITLE)
  for (const t of [0, 150, 900, 1700, 1950, 2300, 3000, 3900, TIMELINE_END - 1, TIMELINE_END, 5200]) {
    await freezeResultsAt(page, t)
    expectSceneAt(await readScene(page), X_INPUT, t, '全中', ctx)
  }
  // 终态：圈填到修正后的目标值（accuracyFillTarget 的三处修正），徽章六个都出现（X 不隐藏任何一个）。
  const terminal = await readScene(page)
  nearly(terminal.fill, accuracyFillTarget(X_INPUT.accuracy, X_INPUT.rank, X_INPUT.cutoffs), 1e-9, '终态：填充')
  expect(terminal.badges.filter((b) => Number.isFinite(b.appearAt)).length, '终态：X 的六个徽章都出现').toBe(6)
  expect(errors).toEqual([])
})

test('全中一局（X）：分数与统计项的淡入（裁定 5），各时刻读透明度', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playOsuRound(page, testInfo, OSZ_X, PLAN_X)
  for (const t of [0, 440, 450, 540, 550, 650, 750, 850, 1050, 1250, 1450, 2000, TIMELINE_END]) {
    await freezeResultsAt(page, t)
    expectStatsAt(await readScene(page), t, '全中')
  }
  expect(errors).toEqual([])
})

// ---- 修复轮 C（46g 裁定 3、4、5）：成绩卡的顺序、圈的上边距与小牌的盒子 -----------------------------------------------

interface Box {
  top: number
  bottom: number
  left: number
  right: number
}

function needBox(b: Box | null, what: string): Box {
  expect(b, `${what} 应当在 DOM 里`).not.toBeNull()
  return b ?? { top: 0, bottom: 0, left: 0, right: 0 }
}

/** 下面的块不压住上面的块：它的 top 在上面的 top 之下，且不早于上面的 bottom（容差 TOL_PX）。 */
function expectBelow(upper: { name: string; box: Box }, lower: { name: string; box: Box }): void {
  expect(lower.box.top, `顺序：${lower.name}（top ${lower.box.top}）应当在${upper.name}（top ${upper.box.top}）下面`).toBeGreaterThan(upper.box.top)
  expect(lower.box.top, `顺序：${lower.name} 压住了${upper.name}（${upper.name} 的 bottom ${upper.box.bottom}）`).toBeGreaterThanOrEqual(upper.box.bottom - TOL_PX)
}

function intersects(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

// 修复轮 C：成绩卡从上到下照官方 `ExpandedPanelMiddleContent.cs:96-190`（标题、艺术家 → 上边距 40 → 圈 → 总分 → 星数、mods → 难度名、谱师 → 统计项），
// 六个小牌（这一局六个都显示）的盒子不与标题、艺术家、星数一行、总分相交，小牌字母用基础字族（`--font-family-rank`）。
test('全中一局（X）终态（修复轮 C）：成绩卡的上下顺序与圈的上边距 40；六个小牌的盒子不压标题、艺术家、星数一行、总分；小牌字母用基础字族', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playOsuRound(page, testInfo, OSZ_X, PLAN_X)
  await freezeResultsAt(page, TIMELINE_END)
  const layout = await page.evaluate(() => {
    const rect = (el: Element | null): { top: number; bottom: number; left: number; right: number } | null => {
      if (el === null) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
    }
    const q = (sel: string): Element | null => document.querySelector(sel)
    const stars = q('[data-testid="results-stars"]')
    const letter = q('.drawable-rank-letter')
    return {
      title: rect(q('[data-testid="results-title"]')),
      artist: rect(q('[data-testid="results-artist"]')),
      circle: rect(q('[data-testid="results-accuracy-circle"]')),
      score: rect(q('[data-testid="results-score"]')),
      starsRow: rect(stars === null ? null : stars.parentElement),
      difficulty: rect(q('[data-testid="results-difficulty"]')),
      creator: rect(q('[data-testid="results-creator"]')),
      stats: rect(q('[data-testid="results-stats"]')),
      badges: Array.from(document.querySelectorAll('[data-testid="results-accuracy-circle"] [data-testid^="results-rank-badge-"]')).map((b) => ({
        label: (b as HTMLElement).dataset.testid ?? '',
        opacity: getComputedStyle(b).opacity,
        box: rect(b),
      })),
      badgeLetterFont: letter === null ? '' : getComputedStyle(letter).fontFamily,
    }
  })

  const title = { name: '标题', box: needBox(layout.title, '标题') }
  const artist = { name: '艺术家', box: needBox(layout.artist, '艺术家') }
  const circle = { name: '准确率圈', box: needBox(layout.circle, '准确率圈') }
  const score = { name: '总分', box: needBox(layout.score, '总分') }
  const starsRow = { name: '星数与 mods 一行', box: needBox(layout.starsRow, '星数一行') }
  const difficulty = { name: '难度名', box: needBox(layout.difficulty, '难度名') }
  const creator = { name: '谱师', box: needBox(layout.creator, '谱师') }
  const stats = { name: '统计项', box: needBox(layout.stats, '统计项') }

  // 顺序（裁定 5）。拔线：① 把 <AccuracyCircle> 挪回星数那一行下面（Results.svelte），本段红（c1）；② 把 data-testid="results-score" 放回 dl.stats，本段红（c2）。
  expectBelow(title, artist)
  expectBelow(artist, circle)
  expectBelow(circle, score)
  expectBelow(score, starsRow)
  expectBelow(starsRow, difficulty)
  expectBelow(difficulty, creator)
  expectBelow(creator, stats)
  // 圈的上边距 40（官方 `ExpandedPanelMiddleContent.cs:110`，`Margin Top 40`），量从艺术家的下缘到圈的上缘。
  // 拔线：把 `.accuracy-circle` 的 margin 上边距 40 改成 0（AccuracyCircle.svelte，即 c5），本段红（读到 0，期望 40）。
  // 46c：40 是单位数，乘屏幕层单位 u。
  nearly(circle.box.top - artist.box.bottom, 40 * screenU(page), TOL_PX, '圈的上边距（艺术家下缘到圈的上缘）')

  // 小牌的盒子（裁定 3、5）：六个都显示的那一局，盒子不与标题、艺术家、星数一行、总分相交。
  // 拔线：把 `.badge-layer` 上移 30 px（AccuracyCircle.svelte 的 top: -30px，即 c4），小牌压住艺术家，本段红。
  expect(layout.badges.length, '六个小牌都在 DOM 里').toBe(6)
  for (const badge of layout.badges) {
    expect(badge.opacity, `小牌 ${badge.label} 应当显示`).toBe('1')
    const box = needBox(badge.box, `小牌 ${badge.label}`)
    for (const other of [title, artist, starsRow, score]) {
      expect(intersects(box, other.box), `小牌 ${badge.label}（${JSON.stringify(box)}）与${other.name}（${JSON.stringify(other.box)}）相交`).toBe(false)
    }
  }

  // 小牌字母的字族（裁定 4）：基础字族的令牌（--font-family-rank），不是等宽。
  // 拔线：DrawableRank.svelte 的 .drawable-rank-letter 字族改回 var(--font-family-mono, monospace)，本段红（c3）。
  expect(layout.badgeLetterFont.startsWith('Poppins'), `小牌字母的字族（${layout.badgeLetterFont}）应当是基础字族（--font-family-rank），不是等宽`).toBe(true)

  expect(errors).toEqual([])
})

// 修复轮 D（46g 修复轮 C 审查）：字形的阴影。字形在 `FixedWidthText` 的子元素里，容器上的 none 不往下传，所以逐个元素核计算值（含 ::before、::after）。
test('全中一局（X）终态（修复轮 D）：results-rank 与 results-rank-glow 之下每个元素（含伪元素）的计算 text-shadow 都是 none', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playOsuRound(page, testInfo, OSZ_X, PLAN_X)
  await freezeResultsAt(page, TIMELINE_END)
  const rows = await page.evaluate(() => {
    const out: { root: string; tag: string; cls: string; textShadow: string; before: string; after: string }[] = []
    for (const tid of ['results-rank-glow', 'results-rank']) {
      const root = document.querySelector(`[data-testid="${tid}"]`)
      if (root === null) continue
      for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
        out.push({
          root: tid,
          tag: el.tagName.toLowerCase(),
          cls: el.getAttribute('class') ?? '',
          textShadow: getComputedStyle(el).textShadow,
          before: getComputedStyle(el, '::before').textShadow,
          after: getComputedStyle(el, '::after').textShadow,
        })
      }
    }
    return out
  })
  // 覆盖：X 局是两个字形（SS），每一层各应有两个 .fw-glyph，核对的是字形本身，不只是容器。
  for (const tid of ['results-rank-glow', 'results-rank']) {
    expect(rows.filter((r) => r.root === tid && r.cls.includes('fw-glyph')).length, `${tid} 之下应有两个字形（SS）`).toBe(2)
  }
  // 拔线：删掉 AccuracyCircle.svelte 里 `.rank :global(*)`、`.rank-glow :global(*)` 的后代规则，字形回到全站默认阴影，本条红（c6）。
  for (const r of rows) {
    expect(r.textShadow, `${r.root} 之下的 ${r.tag}.${r.cls} 的计算 text-shadow`).toBe('none')
    expect(r.before, `${r.root} 之下的 ${r.tag}.${r.cls} 的 ::before`).toBe('none')
    expect(r.after, `${r.root} 之下的 ${r.tag}.${r.cls} 的 ::after`).toBe('none')
  }
  expect(errors).toEqual([])
})

test('全中一局（X）：直方图（空桶的颜色、高度与形状；有计数的桶各段对照 histogramSegments；300 ms 的载入增长）与滚动条的计算样式', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playOsuRound(page, testInfo, OSZ_X, PLAN_X)
  const probe = await readScene(page)
  const bars = expectedBarsFrom(probe)
  const varNames = [...new Set(bars.flat().map((seg) => seg.colourVar))]
  const colours = coloursByVar(varNames, await resolveColours(page, varNames.map((v) => `var(${v})`)))
  // 空桶必须存在（全中的局只有一个中心桶有计数），否则「空桶」这条断言没有对象。
  expect(probe.histogram?.bars.filter((b) => b.empty).length ?? 0, '全中的局应当有空桶').toBeGreaterThan(0)
  for (const t of [0, 75, 150, 300, 600, TIMELINE_END]) {
    await freezeResultsAt(page, t)
    expectHistogramAt(await readScene(page), bars, t, colours, '全中')
  }
  const sb = await readScrollbar(page)
  // 门禁修复 46c：结算页的滚动容器在屏幕层的缩放链里（官方 `ResultsScreen.cs:534` 的 `VerticalScrollContainer : OsuScrollContainer`，整屏在 `ScreenContainer` 的 `ScalingContainer` 之内）。
  // 官方这条纵向滚动条 `ScrollbarVisible = false`（`ResultsScreen.cs:118`），本仓的滚动条是网页替身，几何取 `OsuScrollbar` 的单位数
  // （`SCROLL_BAR_WIDTH = 10`、两侧边距 3、最短 `SCROLL_BAR_WIDTH * 3`：`OsuScrollContainer.cs:32`、`:96`、`:110`），宽 16 / 最短 30 / 边框 3 乘 u；圆角 999 是胶囊，不缩放。
  const u = screenU(page)
  expect(Number.parseFloat(sb.scrollbar.width), '滚动条宽 16 单位（轨道 = 10 + 2×3）').toBeCloseTo(16 * u, 2)
  expect(Number.parseFloat(sb.thumb.minHeight), '滑块最短 30 单位').toBeCloseTo(30 * u, 2)
  expect(sb.thumb.radius, '滑块圆角 999px').toBe('999px')
  // 边框宽度 Chromium 会向下取整到整设备像素（3·u = 2.67 px 的计算值是 2px），所以期望值按设备像素取整。
  const dpr = await page.evaluate(() => window.devicePixelRatio)
  expect(Number.parseFloat(sb.thumb.borderTop), '滑块 3 单位透明边框（向下取整到整设备像素）').toBeCloseTo(Math.floor(3 * u * dpr) / dpr, 2)
  expect(sb.track.background, '轨道透明').toBe('rgba(0, 0, 0, 0)')
  const [gray400] = await resolveColours(page, ['var(--gray-400, #8a8a95)'])
  nearlyRgb(parseColour(sb.thumb.background), gray400 ?? [0, 0, 0], '滑块颜色（var(--gray-400)）')
  expect(errors).toEqual([])
})

test('S 档（38 全中、2 个晚按 Good）：字母的出场（缩放 1.05 → 1，闪光层淡出），对照官方曲线', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  // 核过：110 ms 晚按落在 Great 与 Ok 窗口之间，判 Good。
  expect(LATE_PRESS_MS, 'Good 的按法要落在 great 与 ok 之间').toBeGreaterThan(GREAT_WINDOW_MS)
  expect(LATE_PRESS_MS, 'Good 的按法要落在 great 与 ok 之间').toBeLessThan(OK_WINDOW_MS)
  await playOsuRound(page, testInfo, OSZ_S, PLAN_S)
  const ctx = await contextOf(page)
  const input: AccuracyTimelineInput = { rank: ScoreRank.S, accuracy: accuracyOf(PLAN_S), silver: false, cutoffs: BASE_ACCURACY_CUTOFFS }
  for (const t of [1950, 2100, 2500, 3000, TIMELINE_END - 1, TIMELINE_END]) {
    await freezeResultsAt(page, t)
    expectSceneAt(await readScene(page), input, t, 'S', ctx)
  }
  expect(errors).toEqual([])
})

test('A 档（37 全中、3 个漏）：字母与圈的出场，没有叠 S', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playOsuRound(page, testInfo, OSZ_A, PLAN_A)
  const ctx = await contextOf(page)
  const input: AccuracyTimelineInput = { rank: ScoreRank.A, accuracy: accuracyOf(PLAN_A), silver: false, cutoffs: BASE_ACCURACY_CUTOFFS }
  for (const t of [1950, 2400, 3300, TIMELINE_END - 1, TIMELINE_END]) {
    await freezeResultsAt(page, t)
    expectSceneAt(await readScene(page), input, t, 'A', ctx)
  }
  expect(errors).toEqual([])
})

test('A 以下（B 档，35 全中、5 个漏）：字母的弹落、D 以下的倾斜（这里是 B 的弹落段与 700 ms 后的转动）', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playOsuRound(page, testInfo, OSZ_B, PLAN_B)
  const ctx = await contextOf(page)
  const input: AccuracyTimelineInput = { rank: ScoreRank.B, accuracy: accuracyOf(PLAN_B), silver: false, cutoffs: BASE_ACCURACY_CUTOFFS }
  for (const t of [1950, 2000, 2100, 2300, 2650, 2800, 3100, TIMELINE_END - 1, TIMELINE_END]) {
    await freezeResultsAt(page, t)
    expectSceneAt(await readScene(page), input, t, 'B', ctx)
  }
  expect(errors).toEqual([])
})

test('准确率够 S、因为 miss 只拿到 A（39 全中、1 个漏）：叠在字母上的那层 S 的出现（1750 ms 淡入）、变红与掉落（1950 ms 起）', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await playOsuRound(page, testInfo, OSZ_FAILED_S, PLAN_FAILED_S)
  const ctx = await contextOf(page)
  const input: AccuracyTimelineInput = { rank: ScoreRank.A, accuracy: accuracyOf(PLAN_FAILED_S), silver: false, cutoffs: BASE_ACCURACY_CUTOFFS }
  for (const t of [1700, 1750, 1800, 1900, 1950, 2000, 2100, 2400, 2950, 3000, TIMELINE_END - 1, TIMELINE_END]) {
    await freezeResultsAt(page, t)
    expectSceneAt(await readScene(page), input, t, '够 S 只因 miss', ctx)
  }
  expect(errors).toEqual([])
})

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

test('减弱动效（reduce）下与 no-preference 同一时刻读数相等：结算页不因系统偏好跳到终态（46j 裁定 (3)）', async ({ browser }, testInfo) => {
  // 46j 撤掉了 reduce 分支：原先这里断言 reduce 下第一帧就是终态。现在两种偏好各自逐时刻对照纯函数（直方图的期望由本局的 DOM 数据还原，同其它 46g 用例），
  // 数据无关的读数（圈、字母、统计与判定明细的不透明度）再跨两次运行相等。
  // 直方图不做跨运行相等：每局是真实点击，单个圆的判定偏差落进哪一根柱子，每次运行都可能不同（46j 第四次绿跑：一个圆挪了一根柱）。
  // 准确率环的拍点光晕不归手动时钟管（节拍原点是挂载时刻的真实 performance.now()），所以它只看同一次运行里随时间变没变。
  test.setTimeout(300_000)
  const times = [300, 1100, 1950, TIMELINE_END] as const
  const { reduce, noPreference } = await readBothPreferences(browser, testInfo, async (page, reducedMotion) => {
    await playOsuRound(page, testInfo, OSZ_REDUCED, PLAN_X)
    const scenes: SceneRaw[] = []
    for (const t of times) {
      await freezeResultsAt(page, t)
      scenes.push(await readScene(page))
    }
    const where = `减弱动效（${reducedMotion}）`
    const ctx = await contextOf(page)
    const terminal = scenes[scenes.length - 1]
    if (terminal === undefined) throw new Error('没有终态读数')
    const bars = expectedBarsFrom(terminal)
    const varNames = [...new Set(bars.flat().map((seg) => seg.colourVar))]
    const colours = coloursByVar(varNames, await resolveColours(page, varNames.map((v) => `var(${v})`)))
    times.forEach((t, k) => {
      const s = scenes[k]
      if (s === undefined) throw new Error(`第 ${k} 个时刻没有读数`)
      expectSceneAt(s, X_INPUT, t, where, ctx)
      expectStatsAt(s, t, where)
      expectHistogramAt(s, bars, t, colours, where)
    })
    return { scenes, glow: await sampleGlowFilters(page) }
  })
  const withoutHistogram = (scenes: SceneRaw[]): SceneRaw[] => scenes.map((s) => ({ ...s, histogram: null }))
  expect(withoutHistogram(reduce.scenes), '圈、字母与统计的不透明度（数据无关的读数）应与 no-preference 相等').toEqual(withoutHistogram(noPreference.scenes))
  for (const run of [reduce, noPreference]) {
    expect(run.scenes[0]?.circleElapsed, '第一帧不是终态（终态的 data-elapsed 是 Infinity）').not.toBe('Infinity')
    expect(new Set(run.glow).size, '准确率环的拍点光晕应随时间变化（否则两边都静止也会相等）').toBeGreaterThan(1)
  }
})

// 正中桶为空（修复轮 B 审查裁定 3）：40 个圆都晚按 40 ms（都判 Great）。偏差 40 落进 +40 那一桶，正中（偏差 0）那一桶没有计数。
// 官方：没有计数的桶画一个灰点，正中那个是白点（`HitEventTimingDistributionGraph.cs:258-271`，`Color4.White`）。
// 「一根柱子里有两种判定（多段堆叠）」端到端做不到：两种判定要落进同一个桶，打点时刻要准到约 1 ms。这一局没有覆盖它，报告里记为 PARTIAL。
test('正中桶为空（40 个圆都晚按 40 ms，都是 Great）：正中那一桶没有计数，它的空点是白色、高 2%、圆形、贴底；其余空桶是灰点；40 ms 落在 great 窗内', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  expect(CENTRE_EMPTY_SHIFT_MS, '40 ms 要落在 great 窗内（OD 0 的 great 为 79.5 ms）').toBeLessThan(GREAT_WINDOW_MS)
  expect(CENTRE_EMPTY_SHIFT_MS, '偏差要不为 0，否则正中那一桶有计数').toBeGreaterThan(0)
  await playOsuRound(page, testInfo, OSZ_CENTRE_EMPTY, PLAN_X, CENTRE_EMPTY_SHIFT_MS)
  // 时钟只能往前推（`freezeResultsAt`）：先按时刻从 0 推到终态，逐段对照 histogramSegments；终态那一次同时做结构与几何的检查。
  const probeAt0 = await readScene(page)
  const bars = expectedBarsFrom(probeAt0)
  const varNames = [...new Set(bars.flat().map((seg) => seg.colourVar))]
  const colours = coloursByVar(varNames, await resolveColours(page, varNames.map((v) => `var(${v})`)))
  for (const t of [0, 150, 300]) {
    await freezeResultsAt(page, t)
    expectHistogramAt(await readScene(page), bars, t, colours, '正中桶为空')
  }
  await freezeResultsAt(page, TIMELINE_END)
  const probe = await readScene(page)
  expectHistogramAt(probe, bars, TIMELINE_END, colours, '正中桶为空')
  const hist = probe.histogram
  expect(hist, '直方图应当在（osu 模式）').not.toBeNull()
  if (hist === null) return
  const centre = hist.bars[HISTOGRAM_CENTRE_BIN_INDEX]
  expect(centre, '正中那一根柱子').toBeDefined()
  if (centre === undefined) return
  expect(centre.centre, '正中柱的标记').toBe(true)
  expect(centre.total, '正中桶没有计数').toBe(0)
  expect(centre.empty, '正中桶为空').toBe(true)
  expect(
    hist.bars.reduce((sum, bar) => sum + bar.total, 0),
    '40 个圆都落在正中以外的桶里（偏差约 +40 ms）',
  ).toBe(CIRCLE_COUNT)

  // 正中空点：一段，判定为 null，高为图高的 2%（官方 minimum_height），贴底，圆形，白色。
  expect(centre.segments.length, '正中空点只有一段').toBe(1)
  const dot = centre.segments[0]!
  expect(dot.result, '空点没有判定').toBeNull()
  nearly(dot.heightPx, OFFICIAL_MINIMUM_HEIGHT * hist.barHeightPx, TOL_PX, '正中空点的高（官方 minimum_height 0.02）')
  nearly(dot.bottomPx, 0, TOL_PX, '正中空点贴底')
  expect(dot.radius, '正中空点是圆形').toBe('999px')
  // 白色：官方 Color4.White。本仓用 --text-primary（≈ hsl(245 24% 96%)，各通道约 242–247），三个通道都 ≥ 240 即按白色判。
  const [r, g, b] = parseColour(dot.colour)
  expect(Math.min(r, g, b), `正中空点应是白色，读到 ${dot.colour}`).toBeGreaterThanOrEqual(240)
  testInfo.annotations.push({
    type: 'centre-empty-dot',
    description: JSON.stringify({
      heightPx: dot.heightPx,
      bottomPx: dot.bottomPx,
      radius: dot.radius,
      colour: dot.colour,
      barHeightPx: hist.barHeightPx,
      nonEmptyBins: hist.bars.map((bar, i) => [i, bar.total]).filter(([, n]) => n > 0),
    }),
  })
  expect(errors).toEqual([])
})
