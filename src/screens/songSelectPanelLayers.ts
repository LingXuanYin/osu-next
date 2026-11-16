// 43n：面板各层的时序常数与选中层的节拍脉动（官方 `osu.Game/Screens/Select/Panel.cs`，`pinned-b11b274d`）。纯函数与常量，`SongSelect.svelte` 与它的样式读这里。
//
// 官方 `Panel` 的层（自下而上）：背景、图标、内容、`hoverLayer`（`:136-142`）、`selectionLayer`（`PulsatingBox`，`:143-151`）、`keyboardSelectionLayer`（`:152-158`）、
// `activationFlash`（`:159-162`）；`TopLevelContent.EdgeEffect`（`:286-318`）。颜色本站自选（版权判据：官方 hex 不抄，见仓库 CLAUDE.md），时长与缓动照抄。

import type { PanelKind } from './songSelectLayout.ts'

/** 各层的时长（ms）与不透明度，逐项带出处。 */
export const PANEL_LAYER_TIMING = {
  /** `Panel.cs:35` `DURATION = 400`；`:335` `TopLevelContent.MoveToX(x, DURATION, OutQuint)`；边缘阴影颜色 `:312` 同。 */
  moveXMs: 400,
  /** `:339` 悬停层淡入 100 ms OutQuint；`:346` 淡出 1000 ms OutQuint。 */
  hoverInMs: 100,
  hoverOutMs: 1000,
  /** `:316` 选中层 `FadeIn(100, OutQuint)`；`:318` `FadeOut(200, OutQuint)`。 */
  selectionInMs: 100,
  selectionOutMs: 200,
  edgeColourMs: 400,
  /** `:226-228` 成为键盘选中项：`FadeIn(80, Out)` 再 `FadeTo(0.5, 2000, OutQuint)`；`:234` 不再是：`FadeOut(1000, OutQuint)`。 */
  keyboardInMs: 80,
  keyboardSettleMs: 2000,
  keyboardSettleAlpha: 0.5,
  keyboardOutMs: 1000,
  /** `:391-394` `Activated()`：`activationFlash.FadeOutFromOne(1000, OutQuint)`；闪光层颜色 `:159` `Color4.White.Opacity(0.4f)`，所以有效亮度从 0.4 起。 */
  activationMs: 1000,
  activationAlpha: 0.4,
  /** `ScreenFooterButton.cs:215` `Flash`：800 ms OutQuint；闪光层颜色 `:177-181` `Colour4.White.Opacity(0.9f)`。 */
  footerFlashMs: 800,
  footerFlashAlpha: 0.9,
} as const

/** 边缘阴影（`Panel.cs:286-318`）：选中或展开 `Radius = 2`、无偏移、强调色 0.8；其余 `Radius = 4`、`Offset = (0, 1)`、黑 0.2；都是 `Hollow`（只画在面板外）。单位随选歌页单位。 */
export const PANEL_EDGE_EFFECT = {
  lit: { radiusUnits: 2, offsetYUnits: 0, alpha: 0.8 },
  idle: { radiusUnits: 4, offsetYUnits: 1, alpha: 0.2 },
} as const

/** 官方 `CarouselItem.DepthLayer`：分组标题 −2（`BeatmapCarouselFilterGrouping.cs:85`）、集合面板 −1（`:114`）、难度面板 0（缺省）。 */
export function panelDepthLayer(kind: PanelKind): -2 | -1 | 0 {
  return kind === 'group' ? -2 : kind === 'set' ? -1 : 0
}

// ---- 选中层的脉动（`Panel.PulsatingBox`，`:171-206`） -------------------------------------------------------------

/** `:177` `EarlyActivationMilliseconds = 40`：节拍提前 40 ms 触发。 */
export const PULSE_EARLY_MS = 40
/** `:198-199` `box.FadeTo(0.8f, 40, Easing.Out).Then().FadeTo(0.4f, length, Easing.Out)`。 */
export const PULSE_PEAK = 0.8
export const PULSE_FLOOR = 0.4
export const PULSE_RISE_MS = 40
/** `:193-196`：拍长不足 250 ms 就一直翻倍到不小于 250。 */
export const PULSE_MIN_FALL_MS = 250

/** 这一拍闪不闪：`:188` `beatIndex % Math.Pow(2, FlashOffset) != 0` 则不闪；`FlashOffset = −DepthLayer`（`:246`）。C# 的 `%` 对负数保留被除数的符号，余数为 0 才闪，JS 的 `%` 同。 */
export function pulseFlashes(beatIndex: number, depthLayer: number): boolean {
  return beatIndex % Math.pow(2, -depthLayer) === 0
}

/** 降落时长（ms）：`:190-196`。盒子的包络本身（初始 1；闪时从当时的值 40 ms Out 升到 0.8，再用降落时长 Out 降到 0.4）由 `PanelLayers.svelte` 用 Web Animations 播放。 */
export function pulseFallMs(beatLengthMs: number): number {
  let length = beatLengthMs
  if (!(length > 0)) return PULSE_MIN_FALL_MS
  while (length < PULSE_MIN_FALL_MS) length *= 2
  return length
}

/** `Easing.Out`（二次缓出）与 `Easing.OutQuint` 的三次贝塞尔近似，与 `app.css` 的 `--ease-out-quad` / `--ease-out-quint` 同一张表（Web Animations 的 easing 字符串解不了 `var()`，所以在这里写一份）。 */
export const EASE_OUT_QUAD = 'cubic-bezier(0.5, 1, 0.89, 1)'
export const EASE_OUT_QUINT = 'cubic-bezier(0.23, 1, 0.32, 1)'

/** 一次脉动：起点时刻（ms）、起点值、降落时长。 */
export interface PulseRun {
  readonly startMs: number
  readonly from: number
  readonly fallMs: number
}

/**
 * 盒子在 `nowMs` 的不透明度（124 / F-04）：没闪过是初始 1；闪过之后先 40 ms `Easing.Out` 从起点升到 0.8，再按降落时长 `Easing.Out` 降到 0.4，之后停在 0.4。
 * 新一拍从「此刻的值」起（官方 `FadeTo` 相对当前值）。原先用 `getComputedStyle` 读，每个点亮面板每拍强制一次样式重算，进选歌页那一帧尤其贵；包络是自己起的，自己算得出来。
 */
export function pulseOpacityAt(run: PulseRun | null, nowMs: number): number {
  if (!run) return 1
  const out = (t: number): number => 1 - (1 - t) * (1 - t)
  const elapsed = nowMs - run.startMs
  if (elapsed <= 0) return run.from
  if (elapsed < PULSE_RISE_MS) return run.from + (PULSE_PEAK - run.from) * out(elapsed / PULSE_RISE_MS)
  const fall = elapsed - PULSE_RISE_MS
  if (fall >= run.fallMs) return PULSE_FLOOR
  return PULSE_PEAK + (PULSE_FLOOR - PULSE_PEAK) * out(fall / run.fallMs)
}
