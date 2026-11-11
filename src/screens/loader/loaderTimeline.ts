// 16b S1：游玩前过渡屏的整条时间轴，全部是「时刻 → 数值」的纯函数。不读时钟、不碰 DOM、不引用 Pixi；
// 调用方（S2）每帧用同一个可注入时钟算出 `t` 再填样式。这样注入的时钟既能定格任意一帧做视觉循环，
// 也能让快进模式下的退场瞬间收尾。
//
// 缓动统一走 `src/storyboard/easing.ts` 的 `applyEasing`（逐字移植自
// `osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs`），序号是
// `osu.Framework/Graphics/Easing.cs` 的声明顺序（0 None、1 Out、13 OutQuint，`EASING_OUT_QUINT` 与
// `src/engine/backdrop/dimTransition.ts:18` 共用）。
//
// 官方出处（`pinned-b11b274d`，除另注外都是 `osu.Game/Screens/Play/PlayerLoader.cs`）：
//   - 内容 alpha：`:614` `content.FadeInFromZero(500, Easing.OutQuint)`，t=0 起。
//   - 内容缩放：`:378` 进场先 `content.ScaleTo(0.7f)`（瞬时），`:616-618` 再 `ScaleTo(1, 650, OutQuint)`。
//   - 元数据：`:380-382` `MetadataInfo.Delay(500).FadeIn(500, Easing.OutQuint)`（500 → 1000）。
//   - 卡片（左列，官方 `disclaimers`）与侧栏（右列，官方 `sideContent`）：`:375-376` 进场时分别移到屏外，
//     `:622-629` 在 `metadata_delay + 250 = 750` 之后 `FadeInFromZero(500, Easing.Out) + MoveToX(0, 500, Easing.OutQuint)`。
//   - logo：`:462` `logo.ScaleTo(0.15, 300, OutQuint)`（目标缩放 0.15；300 ms 的过渡本身是跨屏移动的一部分，归 05e），
//     `:470` `logo.FadeIn(350)`（easing 缺省 = None 线性）。
//   - 背景压暗：`:123-134` `BackgroundBrightnessReduction = true` 时 `FadeColour(OsuColour.Gray(0.8f), 200)`
//     （缺省 easing = None），`:536` 在 `Update()` 里设置；`:418`、`:442` 放行 / Esc 时设回 false（再 200 ms 回到 1）。
//   - 退场（`ContentOut()`，`:644-669`）：内容 `ScaleTo(0.7, CONTENT_OUT_DURATION*2 = 600, OutQuint)`、
//     `FadeOut(CONTENT_OUT_DURATION = 300, OutQuint)`（`:650-651`）；卡片 `FadeOut(300, Easing.Out)` +
//     `MoveToX(-宽, 600, OutQuint)`（`:663-664`）；侧栏 `FadeOut(300, OutQuint)` + `MoveToX(+宽, 600, OutQuint)`（`:665-666`）。
//   - logo 放行时的淡出：`LogoSuspending`（`:489-498`）`FadeOut(150, OutQuint)`（`:497`）；同一段里的 `ScaleTo(×0.8, 600)`
//     （`:498`）属于跨屏交接（05e），本模块不做。Esc 时官方不走这段（`LogoExiting` 无动画），本模块统一按放行处理，见报告。
//   - Player 入场（`osu.Game/Screens/Play/Player.cs:1113-1163`）：`:1120` `Alpha = 0`；`:1122-1125`
//     `ScaleTo(0.7)` → `ScaleTo(1, 750, OutQuint)` → `Delay(250)` → `FadeIn(250)`（缺省 linear）；
//     `:1159` `GameplayClockContainer.FadeInFromZero(750, OutQuint)`。
//
// 框架语义：新过渡从**那一刻的当前值**起步（`TransformTo` 的起点是该量在新过渡开始时的值）。所以进场途中放行时，
// 内容从那一刻的缩放与 alpha 开始退，不是从 1 开始。`TransformSequence.Delay` 只是把起点往后推，
// 不推进 `currentTime`（`osu.Framework/Graphics/Transforms/TransformSequence.cs:376,387-392`），
// 这就是 `Player.cs:1121-1125` 里淡入从 250 ms（而不是 750 + 250）开始的原因。
//
// 重开（16d）：`OnResuming`（`:393-409`）调 `contentIn()`（`:582-642`），内容、卡片、侧栏、logo 按重开的分支重新入场；元数据早已淡入
// （`:380-382` 只在 `OnEntering` 排一次），所以重开时它恒为可见。普通重开：内容照常 500 ms 淡入 + 650 ms 缩放，卡片与侧栏 0 延迟出现
// （`:622` 的 `delayBeforeSideDisplays` 缺省 0），logo `FadeIn(350)`（`:470`）。快速重开：内容 `Delay(500).ScaleTo(1).FadeInFromZero(500, OutQuint)`
// （`:604-607`），卡片与侧栏不动（`:586-611` 只有普通分支里有它们的淡入），logo `Delay(500).FadeIn(350)`（`:464-468`），背景不压暗
// （`:516`、`:525`）。黑层与返回钮的时刻在 `playerLoaderRules.ts`。
//
// 不做：logo 跨屏移动（05e）、游玩前设置组（16e）、Player 背景的白色淡入（`Player.cs:1127-1131`，视觉循环时再定）。

import { applyEasing } from '../../storyboard/easing.ts'
import { EASING_OUT_QUINT } from '../../engine/backdrop/dimTransition.ts'
import { QUICK_RESTART_INITIAL_DELAY_MS, quickContentAlphaAt } from './playerLoaderRules.ts'

/** `Easing.OutQuint`（`Easing.cs` 第 13 项）的序号，与 `src/engine/backdrop/dimTransition.ts:18` 同一出处。 */
export { EASING_OUT_QUINT }

/** `Easing.None`（线性）。 */
export const EASING_NONE = 0
/** `Easing.Out`（`Easing.cs` 第 1 项）。 */
export const EASING_OUT = 1

/** `:614` 内容淡入时长。 */
export const CONTENT_FADE_IN_MS = 500
/** `:616-618` 内容缩放起点与时长。缩放结束后才开始装配 Player（`:620`），这个挂载时机由 App 决定（S2）。 */
export const CONTENT_SCALE_START = 0.7
export const CONTENT_SCALE_IN_MS = 650
/** `:622` 卡片与侧栏的出现延迟（`contentIn(metadata_delay + 250)`，`:383`）。 */
export const SIDE_DISPLAY_DELAY_MS = 750
/** `:380` `metadata_delay`。 */
export const METADATA_DELAY_MS = 500
/** `:382` 元数据淡入时长。 */
export const METADATA_FADE_IN_MS = 500
/** `:624-628` 卡片与侧栏的淡入、横移时长。 */
export const SIDE_FADE_IN_MS = 500
/** `:462` logo 的目标缩放。 */
export const LOGO_SCALE = 0.15
/** `:470` logo 淡入时长。 */
export const LOGO_FADE_IN_MS = 350
/** `:497` logo 放行时淡出时长 = `CONTENT_OUT_DURATION / 2`。 */
export const LOGO_FADE_OUT_MS = 150
/** `:132` 背景颜色过渡时长。 */
export const BACKGROUND_FADE_MS = 200
/** `:132` 加载页上背景压到的灰阶。 */
export const BACKGROUND_DIM_BRIGHTNESS = 0.8
/** `:53,55` `CONTENT_OUT_DURATION`：内容、卡片、侧栏的淡出时长。 */
export const CONTENT_OUT_MS = 300
/** `:650,664,666` 内容缩放与横移的退场时长（= `CONTENT_OUT_DURATION * 2`）。 */
export const CONTENT_OUT_SCALE_MS = 600
/** `Player.cs:1123` 整屏缩放时长。 */
export const PLAYER_ENTRY_SCALE_MS = 750
/** `Player.cs:1124` `Delay(250)`：淡入从 250 ms 开始。 */
export const PLAYER_ENTRY_ALPHA_DELAY_MS = 250
/** `Player.cs:1125` 整屏淡入时长。 */
export const PLAYER_ENTRY_ALPHA_MS = 250
/** `Player.cs:1159` 游玩内容淡入时长。 */
export const PLAYER_ENTRY_CONTENT_MS = 750

/** 一帧的过渡屏视觉量。除 `exited` 外都是标量，由 S2 直接写进样式。 */
export interface LoaderVisual {
  /** 内容层的缩放（`:378,616-618`）。 */
  contentScale: number
  /** 内容层自身的 alpha（`:614`）。元数据是它的子元素，**有效 alpha = `contentAlpha × metadataAlpha`**（框架 alpha 逐层相乘，推断，S2 核对）。 */
  contentAlpha: number
  /** 元数据自身的 alpha（`:380-382`），进场后 500 ms 才开始淡入。它的过渡独立于内容层，退场时不被打断。 */
  metadataAlpha: number
  /** 卡片列（左侧）的横移，单位是**列宽的倍数**：`-1` 完全在左侧屏外，`0` 到位。像素由 S2 乘。 */
  cardOffset: number
  /** 卡片列的 alpha（`:627`，Easing.Out）。 */
  cardAlpha: number
  /** 侧栏（右侧，官方的游玩前设置组与返回钮所在列）的横移，`+1` 完全在右侧屏外，`0` 到位。 */
  sideOffset: number
  /** 侧栏的 alpha（`:625`，Easing.Out）。 */
  sideAlpha: number
  /** logo 缩放，恒为 0.15（见文件头）。 */
  logoScale: number
  /** logo 的 alpha（`:470` 线性淡入，`:497` 放行淡出）。 */
  logoAlpha: number
  /** 背景颜色乘数：1 = 原样，0.8 = 压暗（`:132`）。 */
  backgroundBrightness: number
  /** 退场的淡出段是否已经走完（`t >= releaseAtMs + CONTENT_OUT_MS`）。 */
  exited: boolean
}

export interface LoaderVisualOptions {
  /** 放行或 Esc 触发 `ContentOut()` 的时刻（同一个时刻，`:431-432` 与 `:668`）。`null`/缺省表示还没开始退场。 */
  releaseAtMs?: number | null
  /** 这是重开（官方 `OnResuming`，`:393-409`）：`tMs` 从重开那一刻起算。缺省 false = 首次进场（`OnEntering`）。 */
  restarted?: boolean
  /** 快速重开（`prepareForRestart` 的 `QuickRestart = …`，`:572`）。只在 `restarted` 为真时有意义。 */
  quickRestart?: boolean
}

function clamp01(value: number): number {
  if (!(value > 0)) return 0
  return value > 1 ? 1 : value
}

/**
 * 从 `from` 过渡到 `to`：`elapsedMs` 是从过渡开始算起的毫秒数，`durationMs` 是总时长，`easing` 作用在归一化进度上。
 * 与框架 `Interpolation.ValueAt` 同构（`osu.Framework/Utils/Interpolation.cs:334-348`）：未开始返回起点，结束后
 * 返回终点的**精确值**（不做 `from + (to-from)*1` 的浮点往返），过渡时长为 0 时立即到位。
 */
function tween(from: number, to: number, elapsedMs: number, durationMs: number, easing: number): number {
  if (elapsedMs <= 0) return from
  if (durationMs <= 0 || elapsedMs >= durationMs) return to
  return from + (to - from) * applyEasing(easing, clamp01(elapsedMs / durationMs))
}

function contentScaleIn(tMs: number): number {
  return tween(CONTENT_SCALE_START, 1, tMs, CONTENT_SCALE_IN_MS, EASING_OUT_QUINT)
}

function contentAlphaIn(tMs: number): number {
  return tween(0, 1, tMs, CONTENT_FADE_IN_MS, EASING_OUT_QUINT)
}

function metadataAlphaIn(tMs: number): number {
  return tween(0, 1, tMs - METADATA_DELAY_MS, METADATA_FADE_IN_MS, EASING_OUT_QUINT)
}

function cardOffsetIn(tMs: number): number {
  return tween(-1, 0, tMs - SIDE_DISPLAY_DELAY_MS, SIDE_FADE_IN_MS, EASING_OUT_QUINT)
}

function cardAlphaIn(tMs: number): number {
  return tween(0, 1, tMs - SIDE_DISPLAY_DELAY_MS, SIDE_FADE_IN_MS, EASING_OUT)
}

function sideOffsetIn(tMs: number): number {
  return tween(1, 0, tMs - SIDE_DISPLAY_DELAY_MS, SIDE_FADE_IN_MS, EASING_OUT_QUINT)
}

function sideAlphaIn(tMs: number): number {
  return tween(0, 1, tMs - SIDE_DISPLAY_DELAY_MS, SIDE_FADE_IN_MS, EASING_OUT)
}

function logoAlphaIn(tMs: number): number {
  return tween(0, 1, tMs, LOGO_FADE_IN_MS, EASING_NONE)
}

/**
 * 入场那一段的各个量（`tMs` 从进场或重开起算）。首次进场、普通重开、快速重开三套取值，选哪套由 `restarted` / `quickRestart` 定；
 * 退场（`ContentOut`）从这些量在放行那一刻的值起退，所以进场的取值与退场共用同一个对象。
 */
interface EntryCurves {
  contentScale(tMs: number): number
  contentAlpha(tMs: number): number
  metadataAlpha(tMs: number): number
  cardOffset(tMs: number): number
  cardAlpha(tMs: number): number
  sideOffset(tMs: number): number
  sideAlpha(tMs: number): number
  logoAlpha(tMs: number): number
  backgroundBrightness(tMs: number, releaseAtMs: number | null): number
}

const FIRST_ENTRY: EntryCurves = {
  contentScale: contentScaleIn,
  contentAlpha: contentAlphaIn,
  metadataAlpha: metadataAlphaIn,
  cardOffset: cardOffsetIn,
  cardAlpha: cardAlphaIn,
  sideOffset: sideOffsetIn,
  sideAlpha: sideAlphaIn,
  logoAlpha: logoAlphaIn,
  backgroundBrightness: (tMs, releaseAtMs) => backgroundBrightnessAt(tMs, releaseAtMs),
}

/** 普通重开：`contentIn()` 的 else 分支（`:612-630`），`delayBeforeSideDisplays = 0`；元数据早已显示。 */
const NORMAL_RESTART: EntryCurves = {
  ...FIRST_ENTRY,
  metadataAlpha: () => 1,
  cardOffset: (tMs) => tween(-1, 0, tMs, SIDE_FADE_IN_MS, EASING_OUT_QUINT),
  cardAlpha: (tMs) => tween(0, 1, tMs, SIDE_FADE_IN_MS, EASING_OUT),
  sideOffset: (tMs) => tween(1, 0, tMs, SIDE_FADE_IN_MS, EASING_OUT_QUINT),
  sideAlpha: (tMs) => tween(0, 1, tMs, SIDE_FADE_IN_MS, EASING_OUT),
}

/** 快速重开：`contentIn()` 的 if 分支（`:586-611`）；卡片与侧栏留在屏外（上一次 `ContentOut` 把它们移走了，这条分支不再带回来）。 */
const QUICK_RESTART: EntryCurves = {
  contentScale: () => 1,
  contentAlpha: quickContentAlphaAt,
  metadataAlpha: () => 1,
  cardOffset: () => -1,
  cardAlpha: () => 0,
  sideOffset: () => 1,
  sideAlpha: () => 0,
  logoAlpha: (tMs) => tween(0, 1, tMs - QUICK_RESTART_INITIAL_DELAY_MS, LOGO_FADE_IN_MS, EASING_NONE),
  backgroundBrightness: () => 1,
}

function curvesFor(opts: LoaderVisualOptions): EntryCurves {
  if (opts.restarted !== true) return FIRST_ENTRY
  return opts.quickRestart === true ? QUICK_RESTART : NORMAL_RESTART
}

/**
 * 装配 Player 的时刻（`tMs` 从进场或重开起算）：首次进场与普通重开都是内容缩放走完才排 `prepareNewPlayer`（`:616-620`），
 * 快速重开在 `contentIn()` 里立刻调（`:602`）。
 */
export function contentInDelayMs(opts: Pick<LoaderVisualOptions, 'restarted' | 'quickRestart'>): number {
  return opts.restarted === true && opts.quickRestart === true ? 0 : CONTENT_SCALE_IN_MS
}

/** 重开时背景替身盖上的时长：旧 Player 的 `FadeOut(250)`（`Player.cs:1286-1288`，默认线性）。 */
export const RESTART_BACKDROP_FADE_MS = 250

/**
 * 背景替身的出现度（`tMs` 从进场或重开起算）：首次进场恒为 1；普通重开 250 ms 线性盖上（旧 Player 淡出的同一段时间里，
 * 本仓的旧游玩屏停在最后一帧，由替身盖掉它）；快速重开恒为 1（旧 Player 不淡出，`skipExitTransition`，`Player.cs:1293-1295`，黑层盖着）。
 */
export function restartBackdropAlphaAt(tMs: number, opts: Pick<LoaderVisualOptions, 'restarted' | 'quickRestart'>): number {
  if (opts.restarted !== true || opts.quickRestart === true) return 1
  return tween(0, 1, tMs, RESTART_BACKDROP_FADE_MS, EASING_NONE)
}

/**
 * 背景颜色乘数（`:123-134`，`:418`，`:442`，`:536`）：进场后 200 ms 内线性从 1 压到 0.8；
 * 放行或 Esc 之后从**那一刻的值**线性回到 1（同样 200 ms）。`releaseAtMs` 为 null 时不回升。
 */
export function backgroundBrightnessAt(tMs: number, releaseAtMs: number | null): number {
  if (releaseAtMs === null || tMs < releaseAtMs) {
    return tween(1, BACKGROUND_DIM_BRIGHTNESS, tMs, BACKGROUND_FADE_MS, EASING_NONE)
  }
  const atRelease = tween(1, BACKGROUND_DIM_BRIGHTNESS, releaseAtMs, BACKGROUND_FADE_MS, EASING_NONE)
  return tween(atRelease, 1, tMs - releaseAtMs, BACKGROUND_FADE_MS, EASING_NONE)
}

/**
 * `tMs`（t=0 为进场）这一刻过渡屏的全部视觉量。负的 `tMs` 按进场起点算，超过退场终点的 `tMs` 返回端点值，
 * 两个方向都不抛异常。
 */
export function loaderVisualAt(tMs: number, opts: LoaderVisualOptions = {}): LoaderVisual {
  const releaseAtMs = opts.releaseAtMs ?? null
  const entry = curvesFor(opts)

  if (releaseAtMs === null || tMs < releaseAtMs) {
    return {
      contentScale: entry.contentScale(tMs),
      contentAlpha: entry.contentAlpha(tMs),
      metadataAlpha: entry.metadataAlpha(tMs),
      cardOffset: entry.cardOffset(tMs),
      cardAlpha: entry.cardAlpha(tMs),
      sideOffset: entry.sideOffset(tMs),
      sideAlpha: entry.sideAlpha(tMs),
      logoScale: LOGO_SCALE,
      logoAlpha: entry.logoAlpha(tMs),
      backgroundBrightness: entry.backgroundBrightness(tMs, null),
      exited: false,
    }
  }

  // 退场：每一项都从 releaseAtMs 那一刻的当前值起步。
  const elapsed = tMs - releaseAtMs
  return {
    contentScale: tween(entry.contentScale(releaseAtMs), CONTENT_SCALE_START, elapsed, CONTENT_OUT_SCALE_MS, EASING_OUT_QUINT),
    contentAlpha: tween(entry.contentAlpha(releaseAtMs), 0, elapsed, CONTENT_OUT_MS, EASING_OUT_QUINT),
    // 元数据的过渡独立于内容层（它是 `Delay(500).FadeIn(500)` 作用在自己身上），退场不改它的自身 alpha。
    metadataAlpha: entry.metadataAlpha(tMs),
    cardOffset: tween(entry.cardOffset(releaseAtMs), -1, elapsed, CONTENT_OUT_SCALE_MS, EASING_OUT_QUINT),
    cardAlpha: tween(entry.cardAlpha(releaseAtMs), 0, elapsed, CONTENT_OUT_MS, EASING_OUT),
    sideOffset: tween(entry.sideOffset(releaseAtMs), 1, elapsed, CONTENT_OUT_SCALE_MS, EASING_OUT_QUINT),
    sideAlpha: tween(entry.sideAlpha(releaseAtMs), 0, elapsed, CONTENT_OUT_MS, EASING_OUT_QUINT),
    logoScale: LOGO_SCALE,
    logoAlpha: tween(entry.logoAlpha(releaseAtMs), 0, elapsed, LOGO_FADE_OUT_MS, EASING_OUT_QUINT),
    backgroundBrightness: entry.backgroundBrightness(tMs, releaseAtMs),
    exited: tMs >= releaseAtMs + CONTENT_OUT_MS,
  }
}

/** Player 入场（`Player.cs:1113-1163`）。`tMs = 0` 是放行那一刻。 */
export interface PlayerEntryVisual {
  /** 整屏缩放：0.7 → 1（750 ms OutQuint）。 */
  scale: number
  /** 整屏 alpha：250 ms 之前为 0，然后 250 ms 线性淡入到 1。 */
  alpha: number
  /** 游玩内容层（`GameplayClockContainer`）：0 → 1，750 ms OutQuint。 */
  contentAlpha: number
}

export function playerEntryVisualAt(tMs: number): PlayerEntryVisual {
  return {
    scale: tween(CONTENT_SCALE_START, 1, tMs, PLAYER_ENTRY_SCALE_MS, EASING_OUT_QUINT),
    alpha: tween(0, 1, tMs - PLAYER_ENTRY_ALPHA_DELAY_MS, PLAYER_ENTRY_ALPHA_MS, EASING_NONE),
    contentAlpha: tween(0, 1, tMs, PLAYER_ENTRY_CONTENT_MS, EASING_OUT_QUINT),
  }
}

// ---- 16b 修复轮：星级胶囊淡入、全局页脚的退场 --------------------------------------------------------------------

/** `Easing.InQuint`（`Easing.cs` 第 12 项）；`applyEasing` 里的 `// 12 InQuint`（`src/storyboard/easing.ts`）。 */
export const EASING_IN_QUINT = 12

/** 星级胶囊淡入时长（`BeatmapMetadataDisplay.cs:253-258`：`starRatingDisplay.FadeIn(300, Easing.InQuint)`）。 */
export const STAR_PILL_FADE_IN_MS = 300

/**
 * 星级胶囊的 alpha。`elapsedMs` 从**第一次有值**的那一刻起算：官方胶囊初始 `Alpha = 0`（`:196`），
 * `LoadComplete` 里 `starDifficulty.BindValueChanged(…, true)` 立刻用初值（谱面存下的无 mod 星级）触发 `FadeIn(300, InQuint)`
 * （`:253-258`）。之后每次值变化都会再调一次 `FadeIn`，但此时 alpha 已是 1，不再有可见变化，所以这里只建模第一次。
 * 没有值之前（`elapsedMs` 取负）为 0。
 */
export function starPillAlphaAt(elapsedMs: number): number {
  return tween(0, 1, elapsedMs, STAR_PILL_FADE_IN_MS, EASING_IN_QUINT)
}

/** 全局页脚弹出（`ScreenFooter.PopOut`，`ScreenFooter.cs:178-186`）的位移时长（`:43` `transition_duration = 500`）。 */
export const FOOTER_POP_OUT_MS = 500

/** 页脚下沉的距离，单位（`ScreenFooterButton.HEIGHT`，与选歌页的 `FOOTER_BUTTON_HEIGHT_UNITS` 同值 75）。 */
export const FOOTER_POP_OUT_UNITS = 75

/**
 * 放行进游玩时页脚收起（官方 `Player` 不要页脚：`ShowFooter` 缺省 false，`PlayerLoader` 那一个才是 `!QuickRestart`）：
 * `this.MoveToY(ScreenFooterButton.HEIGHT, 500, OutQuint)`（`ScreenFooter.cs:183`）。返回的是进度 0 → 1（乘 `FOOTER_POP_OUT_UNITS × u` 得下沉 px）。
 * `elapsedMs` 从放行那一刻起算。本模块的退场只有 300 ms，OutQuint 在 300 ms 处已走完 99%，页脚此时已经在屏外。
 * 随后的 `.Then().FadeOut()`（`:185`）没有可见效果（已在屏外），不建模。
 * Esc 退回选歌页时页脚不动（选歌页自己也显示页脚），所以这个函数只用于放行那一支。
 */
export function footerPopOutAt(elapsedMs: number): number {
  return tween(0, 1, elapsedMs, FOOTER_POP_OUT_MS, EASING_OUT_QUINT)
}
