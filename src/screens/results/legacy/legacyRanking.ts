// #198 档 2（所有者裁定：导入的旧版皮肤在「对齐 stable」时换用旧皮肤的结算页）：版式、计数文本与入场时间线的纯函数。
//
// 照官方 tag `2026.1117.0-lazer`：
//   - 组装与整屏摆放：`osu.Game/Skinning/LegacySkin.cs:478-583`（`GlobalSkinnableContainers.Results`）；
//   - 面板：`osu.Game/Screens/RankingV2/Legacy/LegacyRankingPanel.cs`（总分、各模式的判定图与计数、最大连击、准确率）；
//   - 大评级 `LegacyRankingGrade.cs`、完美标记 `LegacyRankingPerfectIndicator.cs`、按钮 `LegacyRankingButton.cs`、背景光 `LegacyRankingBackgroundOverlay.cs`；
//   - 入场的分组时序：`osu.Game/Skinning/IAnimatableSkinnable.cs:70-92`（同组同时起，下一组等上一组最晚的那个结束）。
//
// 坐标系：官方屏幕层的逻辑单位（1024 × 768 的「保尺寸填充」，见 `LegacyResultsScreen.svelte`）。stable 的坐标乘 `STABLE_MAGIC_SCALE_FACTOR`（1.6 = 1024 / 640）。
// 位置一律是「锚点处的偏移」：锚在右上的（大评级、标题、按钮、背景光）x 是负数，从右缘往左量。

import { HitResult } from '../../../scoring/hitResult.ts'
import { ScoreRank } from '../../../scoring/rank.ts'
import { formatAccuracy } from '../../../scoring/formatUtils.ts'
import { Easing, applyEasing } from '../../../storyboard/easing.ts'
import type { RulesetId } from '../../../beatmap/types.ts'

/** `LegacySkin.STABLE_MAGIC_SCALE_FACTOR`（`LegacySkin.cs:39`）。 */
export const STABLE_MAGIC_SCALE_FACTOR = 1.6
/** 查不到 Version（没有 skin.ini）时按最新版（`LegacySkin.cs:343` 的 `LegacyVersion ?? SkinConfiguration.LATEST_VERSION`，`SkinConfiguration.cs:17`）。 */
export const LATEST_LEGACY_SKIN_VERSION = 2.7

/** 判定图的淡入与缩放、计数文字的滑入（`LegacyRankingPanel.cs:444-445`）。 */
export const ELEMENT_TRANSITION_MS = 300
export const ELEMENT_TEXT_DELAY_MS = 200
/** 总分每一位定下来的间隔（`LegacyRankingPanel.cs:376`）。 */
export const SCORE_DIGIT_REVEAL_MS = 500
/** 大评级落下与闪光（`LegacyRankingGrade.cs:102-103`：`flash_duration = 3400 - 1000`）。 */
export const GRADE_TRANSITION_MS = 1000
export const GRADE_FLASH_MS = 2400
/** 完美标记（`LegacyRankingPerfectIndicator.cs:81-82`）。 */
export const PERFECT_TRANSITION_MS = 300
/** 背景光转一圈（`LegacyRankingBackgroundOverlay.cs:46`）。 */
export const BACKGROUND_ROTATION_MS = 20_000
/** 按钮悬停：0.7 ↔ 1，200 ms（`LegacyRankingButton.cs:81`）。 */
export const BUTTON_IDLE_OPACITY = 0.7
export const BUTTON_FADE_MS = 200
/** 触屏的最小可点高度（px）。竖屏里按官方缩放后的按钮矮于它时，按钮改排在底部一行（工单：竖屏不能挡住、不能点不到）。 */
export const MIN_TOUCH_TARGET_PX = 44

const M = STABLE_MAGIC_SCALE_FACTOR

export interface Vec {
  readonly x: number
  readonly y: number
}

function stable(x: number, y: number): Vec {
  return { x: x * M, y: y * M }
}

/** `useNewLayout = Version > 1`（`LegacyRankingPanel.cs:77`、`LegacySkin.cs:496`）。 */
export function usesNewRankingLayout(version: number | undefined): boolean {
  return (version ?? LATEST_LEGACY_SKIN_VERSION) > 1
}

export interface LegacyHeaderText {
  readonly x: number
  readonly y: number
  /** 字号（逻辑单位）：官方是 40 号字乘 `Scale`（`22 × 1.6 / 40` 等），等于 stable 字号 × 1.6。 */
  readonly fontSize: number
}

export interface LegacyRankingScreenLayout {
  /** 背景光：锚右上、中心原点（`LegacySkin.cs:498-501`）。 */
  readonly backgroundOverlay: Vec
  /** 页头黑条：`(-5, -5)`，宽 9999 × 1.6 + 5（铺满），高 60 × 1.6 + 5（`:503-506`）。 */
  readonly header: { readonly x: number; readonly y: number; readonly height: number }
  /** 页头三行字（`:508-523`）。 */
  readonly artistTitle: LegacyHeaderText
  readonly creator: LegacyHeaderText
  readonly playedBy: LegacyHeaderText
  /** `ranking-title`：锚右上、右上原点（`:525-529`）。 */
  readonly title: Vec
  /** 面板：锚左上、左上原点（`:531-532`）。 */
  readonly panel: Vec
  /** `ranking-graph`：锚左上、左上原点（`:534-535`）。 */
  readonly graph: Vec
  /** `ranking-perfect`：锚左上、中心原点（`:537-539`）。 */
  readonly perfect: Vec
  /** 大评级：锚右上、中心原点（`:541-544`）。 */
  readonly grade: Vec
  /** 重试、回放按钮：锚右上、右中原点（`:553-561`）。 */
  readonly retry: Vec
  readonly replay: Vec
}

export function legacyRankingScreenLayout(newLayout: boolean): LegacyRankingScreenLayout {
  return {
    backgroundOverlay: stable(-180, newLayout ? 200 : 170),
    header: { x: -5, y: -5, height: 60 * M + 5 },
    artistTitle: { x: 0, y: 0, fontSize: 22 * M },
    creator: { ...stable(1, 20), fontSize: 16 * M },
    playedBy: { ...stable(1, 34), fontSize: 16 * M },
    title: stable(-20, 0),
    panel: stable(0, newLayout ? 64 : 46),
    graph: stable(160, newLayout ? 380 : 360),
    perfect: stable(newLayout ? 260 : 200, 430),
    grade: stable(-120, newLayout ? 200 : 170),
    retry: stable(0, 360),
    replay: stable(0, 420),
  }
}

// ---- 计数 ----

/** 面板用到的计数（官方 `ScoreInfoExtensions` 的 `GetCount300` 等，按模式取不同的判定）。 */
export interface LegacyRankingCounts {
  readonly count300: number
  readonly count100: number
  readonly count50: number
  readonly countMiss: number
  readonly countGeki: number
  readonly countKatu: number
}

/**
 * `osu.Game/Scoring/Legacy/ScoreInfoExtensions.cs`：300 = Great；100 = Ok（catch 是 LargeTickHit）；50 = Meh（catch 是 SmallTickHit）；
 * 失误 = Miss（catch 另加 LargeTickMiss）；geki = taiko 的 LargeBonus、mania 的 Perfect；katu = mania 的 Good、catch 的 SmallTickMiss。
 * 没出现过的判定官方取到 `null`、插进字符串成了空，这里按 0 算（stable 的面板写 `0x`）。
 */
export function legacyRankingCounts(ruleset: RulesetId, counts: ReadonlyMap<HitResult, number>): LegacyRankingCounts {
  const n = (result: HitResult): number => counts.get(result) ?? 0
  return {
    count300: n(HitResult.Great),
    count100: ruleset === 'catch' ? n(HitResult.LargeTickHit) : n(HitResult.Ok),
    count50: ruleset === 'catch' ? n(HitResult.SmallTickHit) : n(HitResult.Meh),
    countMiss: n(HitResult.Miss) + (ruleset === 'catch' ? n(HitResult.LargeTickMiss) : 0),
    countGeki: ruleset === 'taiko' ? n(HitResult.LargeBonus) : ruleset === 'mania' ? n(HitResult.Perfect) : 0,
    countKatu: ruleset === 'mania' ? n(HitResult.Good) : ruleset === 'catch' ? n(HitResult.SmallTickMiss) : 0,
  }
}

// ---- 面板 ----

export interface LegacyRankingElementSpec {
  /** 皮肤贴图名（取第一帧：`GetTextures(name, animatable: true)`，`LegacyRankingPanel.cs:495`）。 */
  readonly name: string
  /** 元素原点相对面板原点的位置。 */
  readonly position: Vec
  /** 图的原点：判定图居中，最大连击与准确率左上（`:105`、`:116`、`:474`）。 */
  readonly origin: 'centre' | 'topLeft'
  readonly initialScale: number
  readonly finalScale: number
  /** 乘色（`ElementColour`）；`null` 是白色（不乘）。 */
  readonly colour: string | null
  readonly rotationDeg: number
  /** 覆盖层：画在所有元素之上，入场与下一个元素同时起（`:344-354`、`:594`）。 */
  readonly overlay: boolean
  /** 计数文字；`null` 不写。 */
  readonly text: string | null
  /** 计数文字左上角相对元素原点的位置。 */
  readonly textPosition: Vec
}

export interface LegacyRankingPanelLayout {
  /** 总分：中心原点；`spacing` 为 `null` 时用皮肤的 ScoreOverlap（`LegacySpriteText` 的缺省），新版式固定 2（`:127-128`）。 */
  readonly score: { readonly position: Vec; readonly scale: number; readonly spacing: number | null }
  /** 本模式的判定图，按入场顺序（覆盖层也在里面，画的时候提到最上层）。 */
  readonly elements: readonly LegacyRankingElementSpec[]
  readonly maxCombo: LegacyRankingElementSpec
  readonly accuracy: LegacyRankingElementSpec
}

/** 计数文字的字号缩放（`LegacyRankingPanel.cs:545`）。 */
export const ELEMENT_TEXT_SCALE = 1.12

// `LegacyRankingPanel.cs:61-70`
const TEXT_X1 = 80
const TEXT_X2 = 280
const IMG_X1 = 40
const IMG_X2 = 240
const ROW1 = 160
const ROW2 = 220
const ROW3 = 280
const ROW4 = 320

// osuTK 的 `Colour4` 具名色（.NET `Color` 同名色的值）。
const ORANGE = '#ffa500'
const YELLOW_GREEN = '#9acd32'
const LIGHT_BLUE = '#add8e6'
const LIGHT_GRAY = '#d3d3d3'

interface ElementInit {
  readonly name: string
  readonly at: Vec
  readonly text?: string
  readonly colour?: string
  readonly initialScale?: number
  readonly finalScale?: number
  readonly rotation?: number
  readonly overlay?: boolean
}

export function legacyRankingPanel(ruleset: RulesetId, counts: LegacyRankingCounts, maxCombo: number, accuracy: number, newLayout: boolean): LegacyRankingPanelLayout {
  const baseline: Vec = { x: 0, y: newLayout ? 64 : 46 } // `:78`
  const row4Offset = newLayout ? 20 : 8 // `:81`
  const at = (x: number, y: number): Vec => ({ x: (x - baseline.x) * M, y: (y - baseline.y) * M })
  const defaultTextPosition = stable(40, newLayout ? -16 : -25) // `:552-555`

  const element = (init: ElementInit): LegacyRankingElementSpec => ({
    name: init.name,
    position: init.at,
    origin: 'centre',
    initialScale: init.initialScale ?? 1,
    finalScale: init.finalScale ?? 0.5,
    colour: init.colour ?? null,
    rotationDeg: ((init.rotation ?? 0) * 180) / Math.PI,
    overlay: init.overlay ?? false,
    text: init.text ?? null,
    textPosition: defaultTextPosition,
  })
  const x = (n: number): string => `${n}x`

  let elements: LegacyRankingElementSpec[]
  switch (ruleset) {
    case 'osu': // `:149-179`
      elements = [
        element({ name: 'hit300', text: x(counts.count300), at: at(IMG_X1, ROW1) }),
        element({ name: 'hit100', text: x(counts.count100), at: at(IMG_X1, ROW2) }),
        element({ name: 'hit50', text: x(counts.count50), at: at(IMG_X1, ROW3) }),
        element({ name: 'hit0', text: x(counts.countMiss), at: at(IMG_X2, ROW3) }),
      ]
      break
    case 'taiko': // `:181-210`
      elements = [
        element({ name: 'taiko-hit300', text: x(counts.count300), at: at(IMG_X1, ROW1) }),
        element({ name: 'taiko-hit100', text: x(counts.count100), at: at(IMG_X1, ROW2) }),
        element({ name: 'taiko-hit0', text: x(counts.countMiss), at: at(IMG_X1, ROW3) }),
        element({ name: 'taiko-hit300g', text: x(counts.countGeki), at: at(IMG_X2, ROW1) }),
      ]
      break
    case 'catch': // `:212-271`
      elements = [
        element({ name: 'fruit-orange-overlay', at: at(IMG_X1, ROW1), overlay: true }),
        element({ name: 'fruit-orange', colour: ORANGE, text: x(counts.count300), at: at(IMG_X1, ROW1) }),
        element({ name: 'fruit-drop', colour: YELLOW_GREEN, initialScale: 1, finalScale: 0.6, text: x(counts.count100), at: at(IMG_X1, ROW2) }),
        element({ name: 'fruit-drop', colour: LIGHT_BLUE, initialScale: 1, finalScale: 0.4, rotation: 4, text: x(counts.count50), at: at(IMG_X1, ROW3) }),
        element({ name: 'fruit-orange-overlay', rotation: 0.8, at: at(IMG_X2, ROW1), overlay: true }),
        element({ name: 'hit0', at: at(IMG_X2 - 20, ROW1 - 20), initialScale: 0.7, finalScale: 0.2, overlay: true }),
        element({ name: 'fruit-orange', colour: LIGHT_GRAY, rotation: 0.8, text: x(counts.countMiss), at: at(IMG_X2, ROW1) }),
      ]
      break
    case 'mania': // `:273-313`
      elements = [
        element({ name: 'mania-hit300', text: x(counts.count300), at: at(IMG_X1, ROW1) }),
        element({ name: 'mania-hit200', text: x(counts.countKatu), at: at(IMG_X1, ROW2) }),
        element({ name: 'mania-hit50', colour: LIGHT_BLUE, text: x(counts.count50), at: at(IMG_X1, ROW3) }),
        element({ name: 'mania-hit300g', text: x(counts.countGeki), at: at(IMG_X2, ROW1) }),
        element({ name: 'mania-hit100', text: x(counts.count100), at: at(IMG_X2, ROW2) }),
        element({ name: 'mania-hit0', text: x(counts.countMiss), at: at(IMG_X2, ROW3) }),
      ]
      break
  }

  /** 最大连击与准确率：图左上原点、不缩放，文字钉在面板里的固定位置（`ScoreTextPosition`，`:103-121`、`:548-549`）。 */
  const fixed = (name: string, image: Vec, textAt: Vec, text: string): LegacyRankingElementSpec => ({
    name,
    position: image,
    origin: 'topLeft',
    initialScale: 1,
    finalScale: 1,
    colour: null,
    rotationDeg: 0,
    overlay: false,
    text,
    textPosition: { x: textAt.x - image.x, y: textAt.y - image.y },
  })

  return {
    score: { position: at(220, 94), scale: newLayout ? 1.3 : 1.05, spacing: newLayout ? 2 : null },
    elements,
    maxCombo: fixed('ranking-maxcombo', at(IMG_X1 - 35, ROW4 - row4Offset), at(TEXT_X1 - 65, ROW4 + 10), `${maxCombo}x`),
    accuracy: fixed('ranking-accuracy', at(IMG_X2 - 58, ROW4 - row4Offset), at(TEXT_X2 - 86, ROW4 + 10), formatAccuracy(accuracy)),
  }
}

// ---- 文本 ----

/** 总分文本：标准化计分的模板是 7 个 `0`（`LegacyRankingPanel.cs:372-374`；本仓只有标准化计分，经典计分是 Q6 排除项）。 */
export function formatLegacyTotalScore(totalScore: number): string {
  return String(Math.max(0, Math.round(totalScore))).padStart(7, '0')
}

/** 揭晓中的总分：从起点起每 500 ms 定下一位，没定的位是随机数字（`:376-395`，含官方对 stable 随机上界的修正）。`elapsed` 为 `Infinity` 时是终值。 */
export function legacyScoreTextAt(finalText: string, elapsed: number, random: () => number): string {
  const digitsVisible = elapsed / SCORE_DIGIT_REVEAL_MS
  if (digitsVisible >= finalText.length) return finalText
  let out = ''
  for (let i = 0; i < finalText.length; i++) out += i >= digitsVisible ? String(Math.min(9, Math.floor(random() * 10))) : finalText[i]
  return out
}

// ---- 入场时间线 ----

export interface LegacyRankingTimeline {
  /** `elements[i]` 的起点（毫秒，相对入场时间线零点）。 */
  readonly elementStarts: readonly number[]
  readonly maxComboStart: number
  readonly accuracyStart: number
  /** 第 1 组（大评级、完美标记）的起点 = 第 0 组（面板、血量图）最晚结束的时刻。 */
  readonly gradeStart: number
  readonly perfectStart: number
}

/**
 * 面板（第 0 组，`LegacyRankingPanel.GroupNumber` 缺省 0）里元素一个接一个：非覆盖层占 300 ms（`element.LatestTransformEndTime`），覆盖层不占（`:594`）；
 * 然后最大连击、准确率（`:415-429`）。血量图同在第 0 组、不拖后（`LegacyRankingHealthGraph.cs:227-228`）。
 * 大评级与完美标记是第 1 组（`GroupNumber = new BindableInt(1)`），等第 0 组结束才起。
 */
export function legacyRankingTimeline(panel: LegacyRankingPanelLayout): LegacyRankingTimeline {
  let t = 0
  const elementStarts: number[] = []
  for (const element of panel.elements) {
    elementStarts.push(t)
    if (!element.overlay) t += ELEMENT_TRANSITION_MS
  }
  const maxComboStart = t
  t += ELEMENT_TRANSITION_MS
  const accuracyStart = t
  t += ELEMENT_TRANSITION_MS
  return { elementStarts, maxComboStart, accuracyStart, gradeStart: t, perfectStart: t }
}

function progress(elapsed: number, start: number, duration: number): number {
  if (elapsed === Number.POSITIVE_INFINITY) return 1
  return Math.min(1, Math.max(0, (elapsed - start) / duration))
}

export interface ElementState {
  readonly opacity: number
  readonly scale: number
  readonly textOpacity: number
  /** 计数文字相对终位的横向偏移（逻辑单位）。 */
  readonly textOffsetX: number
}

/** 判定图此刻的样子（`LegacyRankingElement.StartAnimating`，`:572-596`）。`elapsed` 为 `Infinity` 是不播入场（`FinishAnimating`）。 */
export function elementStateAt(elapsed: number, start: number, spec: Pick<LegacyRankingElementSpec, 'initialScale' | 'finalScale'>): ElementState {
  const e = applyEasing(Easing.In, progress(elapsed, start, ELEMENT_TRANSITION_MS))
  const tx = applyEasing(Easing.Out, progress(elapsed, start + ELEMENT_TEXT_DELAY_MS, ELEMENT_TRANSITION_MS))
  return {
    opacity: e,
    scale: spec.initialScale + (spec.finalScale - spec.initialScale) * e,
    textOpacity: tx,
    textOffsetX: tx === 1 ? 0 : -40 * M * (1 - tx),
  }
}

export interface GradeState {
  readonly scale: number
  readonly opacity: number
  /** 叠加（加色）的那一份：高于 C 才闪（`LegacyRankingGrade.cs:111-119`）。 */
  readonly flashScale: number
  readonly flashOpacity: number
}

export function gradeStateAt(elapsed: number, start: number, rank: ScoreRank): GradeState {
  const e = applyEasing(Easing.In, progress(elapsed, start, GRADE_TRANSITION_MS))
  const flashes = rank > ScoreRank.C
  const flashStart = start + GRADE_TRANSITION_MS
  const f = applyEasing(Easing.Out, progress(elapsed, flashStart, GRADE_FLASH_MS))
  const flashing = flashes && (elapsed === Number.POSITIVE_INFINITY || elapsed >= flashStart)
  return {
    scale: 2 - e,
    opacity: e,
    flashScale: flashing ? 1 + 0.05 * f : 1,
    flashOpacity: flashing ? 1 - f : 0,
  }
}

export interface PerfectState {
  readonly scale: number
  readonly opacity: number
}

/** 完美标记（`LegacyRankingPerfectIndicator.cs:68-87`）：不满连时一直不可见。 */
export function perfectStateAt(elapsed: number, start: number, perfect: boolean): PerfectState {
  if (elapsed === Number.POSITIVE_INFINITY) return { scale: 1, opacity: perfect ? 1 : 0 }
  if (!perfect) return { scale: 1.1, opacity: 0 }
  const e = applyEasing(Easing.Out, progress(elapsed, start, PERFECT_TRANSITION_MS))
  return { scale: 1.1 - 0.1 * e, opacity: e }
}

/** 第 0、1 组都走完的时刻（之后不必再逐帧算）：评级闪完、总分定完，取较晚者。 */
export function legacyRankingTimelineEnd(timeline: LegacyRankingTimeline, scoreText: string): number {
  return Math.max(timeline.gradeStart + GRADE_TRANSITION_MS + GRADE_FLASH_MS, timeline.perfectStart + PERFECT_TRANSITION_MS, scoreText.length * SCORE_DIGIT_REVEAL_MS)
}

// ---- 竖屏 ----

/**
 * 按钮要不要改排在底部一行：只在竖屏（`data-phone-layout='portrait'`）时、按官方坐标等比缩放后最矮的按钮矮于 44 px 时。
 * 理由：竖屏里 4:3 的官方坐标系按宽度缩放，按钮会小到点不准；横屏手机与桌面照官方摆。
 */
export function legacyButtonsInRow(input: { readonly portrait: boolean; readonly unitPx: number; readonly buttonHeights: readonly number[] }): boolean {
  if (!input.portrait || input.buttonHeights.length === 0) return false
  return Math.min(...input.buttonHeights) * input.unitPx < MIN_TOUCH_TARGET_PX
}

// ---- 舞台与按钮 ----

/**
 * 一个官方逻辑单位的像素数：min(舞台宽 / 1024, 视口高 / 768)，与 stable 暂停层同一条规则（视口而不是工具栏下的净高）。
 * 舞台从工具栏下沿铺到屏底；用视口高算单位，16:9 屏上 16:9 的整屏 `ranking-panel`（1366 × 768 单位）正好铺满宽度，
 * 代价是 768 单位的坐标系底部有工具栏那么高的一截落在屏外（那里本来就被底栏盖着）。
 */
export function legacyUnitPx(input: { readonly widthPx: number; readonly viewportHeightPx: number }): number {
  if (input.widthPx <= 0 || input.viewportHeightPx <= 0) return 0
  return Math.min(input.widthPx / 1024, input.viewportHeightPx / 768)
}

/**
 * 重试 / 回放钮按官方坐标（右中原点）摆下后，若有一个的命中区下缘落进底栏（`bottomInsetPx`），两个一起上移的像素数，正好让开；
 * 落不进去返回 0。命中区 = 图高与 `minHitPx`（触屏 44 px）取大，绕按钮中线。
 */
export function legacyButtonLift(input: {
  readonly unitPx: number
  readonly areaHeightPx: number
  readonly bottomInsetPx: number
  readonly minHitPx: number
  readonly buttons: readonly { readonly y: number; readonly height: number }[]
}): number {
  const limit = input.areaHeightPx - input.bottomInsetPx
  let lowest = Number.NEGATIVE_INFINITY
  for (const b of input.buttons) lowest = Math.max(lowest, b.y * input.unitPx + Math.max(b.height * input.unitPx, input.minHitPx) / 2)
  return lowest > limit ? lowest - limit : 0
}
