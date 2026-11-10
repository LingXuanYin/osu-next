// mania Argon 内置外观的动效曲线（段 A 纯函数）。不 import Pixi。
//
// 输入：「从事件起算的毫秒数」（负数按 0 处理）与需要的起点值（事件发生那一刻的当前值）。官方的 FadeTo / ScaleTo 从当前值起算：
// 框架 osu.Framework/Graphics/Transforms/TargetGroupingTransformTracker.cs:121-157，新变换激活时移除同一成员上未完成的旧变换，
// 并在 :153-157 读取当前值作为起点。同一事件重复触发（中途再按）因此从当前值接着过渡，与纯函数的 from 参数一致。
// 颜色类（灰线、下图标）只返回进度 p，颜色由调用方从事件时刻的颜色 lerp 得到，因为颜色的起点不是一个数。
// 输出：一个 number，不返回对象，保证每帧零分配。
//
// 时钟：
//   - 键区与列背景的动画（按下与松开）在**真实时钟**上：官方 R/UI/Column.cs:113-114 `ApplyGameWideClock`，
//     不受变速与暂停影响。输入的毫秒数由调用方从按下/松开的那一刻起算（用真实时钟的 performance.now，见票面 L11b）。
//   - 爆点在**游玩时钟**上：R/UI/PoolableHitExplosion.cs 挂在 Column 的 Explosions 容器里，随游玩时间推进。
//
// 缓动：复用 applyEasing（src/storyboard/easing.ts）。序号与官方 Easing 枚举一致：
//   1 = Out（t × (2 − t)，框架 DefaultEasingFunction 的 Out / OutQuad 分支）；
//   13 = OutQuint（1 − (1 − t)^5，框架 Easing.cs:24 的 OutQuint）。
// 官方 Easing.None（FadeTo 不带缓动的缺省）是线性。
//
// 常数（每个都注官方 file:line；R/ = osu.Game.Rulesets.Mania/Skinning/Argon/，pinned-b11b274d）：

import { applyEasing } from '../../storyboard/easing.ts'

/** 框架 Easing.Out（Easing.cs:12）。 */
const EASE_OUT = 1
/** 框架 Easing.OutQuint（Easing.cs:24）。 */
const EASE_OUT_QUINT = 13

// 键区按下：R/ArgonKeyArea.cs
/** 按下的渐入时长，同时是灰线、下图标、上图标的时长（:188 lighting_fade_in_duration；:193、:197、:205、:213）。 */
const KEY_PRESS_MS = 70
/** 按下后背景的目标 alpha（:193 FadeTo(1, 70, OutQuint)）。 */
const KEY_PRESS_BG_ALPHA = 1
/** 按住后背景回落到的 alpha（:195 FadeTo(0.8f, 500)）。 */
const KEY_PRESS_BG_HOLD_ALPHA = 0.8
/** 从 1 回落到 0.8 的线性时长（:195，缺省 Easing.None）。 */
const KEY_PRESS_BG_HOLD_MS = 500
/** 闪色时长（:192 FlashColour(…, 200, OutQuint)）。 */
const KEY_FLASH_MS = 200
/** 上图标按下的缩放（:205 topIcon.ScaleTo(0.9f, 70, OutQuint)）。 */
const KEY_PRESS_ICON_SCALE = 0.9

// 键区松开：R/ArgonKeyArea.cs
/** 背景先快速降到 0.3 的时长（:237 FadeTo(0.3f, 50, OutQuint)）。 */
const KEY_RELEASE_BG_MS = 50
/** 背景降到的 alpha（:237）。 */
const KEY_RELEASE_BG_ALPHA = 0.3
/** 背景继续淡出、灰线与下图标回到灰/强调色的时长（:232 lighting_fade_out_duration；:239 FadeOut、:249、:257）。 */
const KEY_RELEASE_FADE_MS = 800
/** 上图标回到 1 的时长（:241 topIcon.ScaleTo(1f, 200, OutQuint)）。 */
const KEY_RELEASE_ICON_MS = 200
/** 上图标松开后的缩放（:241）。 */
const ICON_RELEASE_SCALE = 1

// 列背景：R/ArgonColumnBackground.cs
/** 按下叠层第一段：到 1（:91 FadeTo(1, 50, OutQuint)）。 */
const COLUMN_PRESS_MS = 50
/** 按住时叠层的 alpha（:91 FadeTo(0.5f, 250, OutQuint)）。 */
const COLUMN_HOLD_ALPHA = 0.5
/** 第二段时长（:91）。 */
const COLUMN_HOLD_MS = 250
/** 松开淡出时长（:98 FadeTo(0, 250, OutQuint)）。 */
const COLUMN_RELEASE_MS = 250

// 爆点：R/ArgonHitExplosion.cs、R/UI/PoolableHitExplosion.cs
/** 生命周期与淡出时长（PoolableHitExplosion.cs:16 DURATION = 200；ArgonHitExplosion.cs:97 FadeOutFromOne(DURATION, Easing.Out)）。 */
const EXPLOSION_MS = 200

/** 负数按 0 处理（事件时刻之前没有动画）。 */
function clampMs(elapsedMs: number): number {
  return elapsedMs > 0 ? elapsedMs : 0
}

/** 进度 min(1, t / duration)，t 先夹到非负。 */
function progress(elapsedMs: number, durationMs: number): number {
  const t = clampMs(elapsedMs)
  return t >= durationMs ? 1 : t / durationMs
}

function outQuint(p: number): number {
  return applyEasing(EASE_OUT_QUINT, p)
}

/**
 * 键区背景 alpha（按下）。时钟：真实时钟。
 * 段一（0–70 ms）：从 `fromAlpha` 用 OutQuint 到 1。
 * 保持：1 保持到 200 ms。
 * 段二（200 ms 起）：从 1 线性（缺省 Easing.None）到 0.8，历时 500 ms；之后保持 0.8。
 * 官方 :191-195，`FlashColour(…, 200).FadeTo(1, 70, OutQuint).Then().FadeTo(0.8f, 500)`：三者在同一条 TransformSequence 里，`Then()` 把后续起点
 * 推到序列里所有变换的最晚结束时刻（框架 TransformSequence.cs:359-377），也就是闪色的 200 ms，不是 FadeTo(1) 的 70 ms
 * （段 A 原先按 70 ms 起算，20j 段 B 回源核对后改正）。
 */
export function keyPressBackgroundAlpha(elapsedMs: number, fromAlpha: number): number {
  const t = clampMs(elapsedMs)
  if (t < KEY_PRESS_MS) {
    return fromAlpha + (KEY_PRESS_BG_ALPHA - fromAlpha) * outQuint(t / KEY_PRESS_MS)
  }
  if (t < KEY_FLASH_MS) return KEY_PRESS_BG_ALPHA
  return KEY_PRESS_BG_ALPHA + (KEY_PRESS_BG_HOLD_ALPHA - KEY_PRESS_BG_ALPHA) * progress(t - KEY_FLASH_MS, KEY_PRESS_BG_HOLD_MS)
}

/**
 * 闪色权重（按下）：颜色 = 背景底色 + (闪色 − 底色) × w。时钟：真实时钟。
 * 官方 :192 `FlashColour(闪色, 200, OutQuint)`：瞬时设成闪色，再用 OutQuint 过渡回底色
 * （框架 TransformableExtensions.cs:573-578，过渡终点是当前的底色）。每次按下都从 w = 1 重新开始，与之前的状态无关。
 */
export function keyPressFlashWeight(elapsedMs: number): number {
  return 1 - outQuint(progress(elapsedMs, KEY_FLASH_MS))
}

/**
 * 灰线进度（按下）：`p = OutQuint(t / 70)`，0 → 1。时钟：真实时钟。
 * 官方 :197 `hitTargetLine.FadeColour(White, 70, OutQuint)`，从按下那一刻的颜色起算。
 * 调用方的颜色 = lerp(事件时刻的颜色, 白, p)；事件时刻的颜色由调用方记下（中途松开、再按时，它不是灰）。
 */
export function keyPressLineT(elapsedMs: number): number {
  return outQuint(progress(elapsedMs, KEY_PRESS_MS))
}

/**
 * 上图标缩放（按下）：`s = fromScale + (0.9 − fromScale) × OutQuint(t / 70)`。时钟：真实时钟。
 * 官方 :205 `topIcon.ScaleTo(0.9f, 70, OutQuint)`。
 */
export function keyPressTopIconScale(elapsedMs: number, fromScale: number): number {
  return fromScale + (KEY_PRESS_ICON_SCALE - fromScale) * outQuint(progress(elapsedMs, KEY_PRESS_MS))
}

/**
 * 下图标颜色进度（按下）：`p = OutQuint(t / 70)`，0 → 1，颜色 = lerp(事件时刻的颜色, 白, p)。时钟：真实时钟。
 * 官方 :213 `bottomIcon.FadeColour(White, 70, OutQuint)`。
 */
export function keyPressBottomIconT(elapsedMs: number): number {
  return outQuint(progress(elapsedMs, KEY_PRESS_MS))
}

/**
 * 键区背景 alpha（松开）。时钟：真实时钟。
 * 段一（0–50 ms）：从 `fromAlpha` 用 OutQuint 到 0.3。
 * 段二（50 ms 起）：从 0.3 用 OutQuint 淡到 0，历时 800 ms。
 * 官方 :237、:239，`FadeTo(0.3f, 50, OutQuint).Then().FadeOut(800, OutQuint)`。
 */
export function keyReleaseBackgroundAlpha(elapsedMs: number, fromAlpha: number): number {
  const t = clampMs(elapsedMs)
  if (t < KEY_RELEASE_BG_MS) {
    return fromAlpha + (KEY_RELEASE_BG_ALPHA - fromAlpha) * outQuint(t / KEY_RELEASE_BG_MS)
  }
  return KEY_RELEASE_BG_ALPHA * (1 - outQuint(progress(t - KEY_RELEASE_BG_MS, KEY_RELEASE_FADE_MS)))
}

/**
 * 灰线进度（松开）：`p = OutQuint(t / 800)`，0 → 1，颜色 = lerp(释放时的颜色, 灰, p)。时钟：真实时钟。
 * 官方 :249 `hitTargetLine.FadeColour(Gray, 800, OutQuint)`，从释放那一刻的颜色起算（中途按下、松开时它不是白）。
 */
export function keyReleaseLineT(elapsedMs: number): number {
  return outQuint(progress(elapsedMs, KEY_RELEASE_FADE_MS))
}

/**
 * 上图标缩放（松开）：`s = fromScale + (1 − fromScale) × OutQuint(t / 200)`。时钟：真实时钟。
 * 官方 :241 `topIcon.ScaleTo(1f, 200, OutQuint)`。
 */
export function keyReleaseTopIconScale(elapsedMs: number, fromScale: number): number {
  return fromScale + (ICON_RELEASE_SCALE - fromScale) * outQuint(progress(elapsedMs, KEY_RELEASE_ICON_MS))
}

/**
 * 下图标颜色进度（松开）：`p = OutQuint(t / 800)`，0 → 1，颜色 = lerp(释放时的颜色, 强调色, p)。时钟：真实时钟。
 * 官方 :257 `bottomIcon.FadeColour(accent, 800, OutQuint)`。
 */
export function keyReleaseBottomIconT(elapsedMs: number): number {
  return outQuint(progress(elapsedMs, KEY_RELEASE_FADE_MS))
}

/**
 * 列背景按下叠层 alpha。时钟：真实时钟。
 * 段一（0–50 ms）：从 `fromAlpha` 用 OutQuint 到 1。
 * 段二（50–300 ms）：从 1 用 OutQuint 到 0.5，历时 250 ms；之后保持 0.5。
 * 官方 ArgonColumnBackground.cs:91，`FadeTo(1, 50, OutQuint).Then().FadeTo(0.5f, 250, OutQuint)`。
 */
export function columnPressOverlayAlpha(elapsedMs: number, fromAlpha: number): number {
  const t = clampMs(elapsedMs)
  if (t < COLUMN_PRESS_MS) {
    return fromAlpha + (1 - fromAlpha) * outQuint(t / COLUMN_PRESS_MS)
  }
  return 1 + (COLUMN_HOLD_ALPHA - 1) * outQuint(progress(t - COLUMN_PRESS_MS, COLUMN_HOLD_MS))
}

/**
 * 列背景松开叠层 alpha。时钟：真实时钟。
 * `alpha = fromAlpha × (1 − OutQuint(t / 250))`。官方 ArgonColumnBackground.cs:98 `FadeTo(0, 250, OutQuint)`，
 * 从松开那一刻的 alpha 起算（不是固定从 1 起）。
 */
export function columnReleaseOverlayAlpha(elapsedMs: number, fromAlpha: number): number {
  return fromAlpha * (1 - outQuint(progress(elapsedMs, COLUMN_RELEASE_MS)))
}

/**
 * 打击爆点 alpha。时钟：游玩时钟（PoolableHitExplosion.cs，随游玩时间推进）。
 * `alpha = 1 − Out(t / 200)`，200 ms 之后为 0（ArgonHitExplosion.cs:97 FadeOutFromOne(DURATION, Easing.Out)；生命周期见 PoolableHitExplosion.cs:16）。
 */
export function explosionAlpha(elapsedMs: number): number {
  return 1 - applyEasing(EASE_OUT, progress(elapsedMs, EXPLOSION_MS))
}

// 光晕（A2）。官方 ArgonKeyArea.cs 的 EdgeEffect（Glow）：
//   按下：:198-203（灰线）、:206-211（上图标）、:217-222（下图标的三个圆，:215 的 foreach），时长 lighting_fade_in_duration = 70（:188），OutQuint。
//   松开：:242-247（上图标）、:250-255（灰线）、:261-266（下图标的三个圆，:259 的 foreach），时长 lighting_fade_out_duration = 800（:232），OutQuint。
//   颜色：lightingColour（:189 按下、:234 松开）是 accent 与白色的混合，比例见 ARGON_LIGHTING_MIX；
//   按下的 Colour = lightingColour.Opacity(a)，松开的 Colour = lightingColour.Opacity(0)（:234）。
// 框架插值：EdgeEffectParameters 逐字段 ValueAt（osu.Framework/Utils/Interpolation.cs:238-247）。Radius 是标量；
// Colour 的 A 在 ToLinear / ToSRGB 中原样保留（osu.Framework/Extensions/Color4Extensions/Color4Extensions.cs:54-66），
// 所以 alpha 是线性插值。超时前后的钳位由 TransformCustom.cs:174-180（valueAt）完成，与下面 progress 的钳位一致。

/** 光晕的元素：hitTargetLine 是判定线的灰线；topIcon 是上图标；bottomCircle 是下图标的三个圆之一（三个圆同值）。 */
export type ArgonGlowElement = 'hitTargetLine' | 'topIcon' | 'bottomCircle'
/** 光晕的阶段：press 按下（70 ms 渐入），release 松开（800 ms 渐出）。 */
export type ArgonGlowPhase = 'press' | 'release'

/** 光晕的目标值。radius 是 EdgeEffectParameters.Radius；alpha 是 EdgeEffect 颜色的 A（即 Opacity 的参数）。 */
interface ArgonGlowTarget {
  readonly radius: number
  readonly alpha: number
}

/** 光晕的时长：按下用 lighting_fade_in_duration（ArgonKeyArea.cs:188，与键区的按下同一个常数），松开用 lighting_fade_out_duration（:232）。 */
const GLOW_PRESS_MS = KEY_PRESS_MS
const GLOW_RELEASE_MS = KEY_RELEASE_FADE_MS

/** 按下的目标。 */
const GLOW_PRESS_TARGET: Readonly<Record<ArgonGlowElement, ArgonGlowTarget>> = {
  hitTargetLine: { radius: 20, alpha: 0.4 }, // :201 Opacity(0.4)，:202 Radius = 20
  topIcon: { radius: 20, alpha: 0.1 }, // :209 Opacity(0.1)，:210 Radius = 20
  bottomCircle: { radius: 60, alpha: 0.2 }, // :220 Opacity(0.2)，:221 Radius = 60
}

/** 松开的目标。alpha 恒为 0，来自 :234 的 Opacity(0)。 */
const GLOW_RELEASE_TARGET: Readonly<Record<ArgonGlowElement, ArgonGlowTarget>> = {
  hitTargetLine: { radius: 25, alpha: 0 }, // :254 Radius = 25
  topIcon: { radius: 20, alpha: 0 }, // :246 Radius = 20
  bottomCircle: { radius: 30, alpha: 0 }, // :265 Radius = 30
}

/**
 * 光晕颜色的混合比例（ArgonKeyArea.cs:270）：`lightingColour = Interpolation.ValueAt(0.2f, accent, White, 0, 1)`，
 * 即 accent 与白色之间 20% 处的颜色。光晕的 Colour 取它的 RGB，alpha 用 Opacity 直接置为目标值：按下 Opacity(0.4 / 0.1 / 0.2)（:201、:209、:220），松开 Opacity(0)（:234）。
 * 所以这个比例只决定光晕的 RGB；alpha 的曲线是 argonGlowAlpha，与它无关。
 * 框架在线性空间混合（Interpolation.cs:258-278，ToLinear → 插值 → ToSRGB），不是 sRGB 直接混。颜色本身由段 B 计算，这里不算。
 */
export const ARGON_LIGHTING_MIX = 0.2

function glowTarget(element: ArgonGlowElement, phase: ArgonGlowPhase): ArgonGlowTarget {
  return phase === 'press' ? GLOW_PRESS_TARGET[element] : GLOW_RELEASE_TARGET[element]
}

function glowDuration(phase: ArgonGlowPhase): number {
  return phase === 'press' ? GLOW_PRESS_MS : GLOW_RELEASE_MS
}

/**
 * 光晕半径（EdgeEffect.Radius）。时钟：真实时钟（与键区同一条 TransformTo 链，见 ArgonKeyArea.cs:198-266）。
 * 曲线：`from + (to − from) × OutQuint(min(1, t / d))`，按下 d = 70、松开 d = 800，从调用方给的当前值起算。
 */
export function argonGlowRadius(element: ArgonGlowElement, phase: ArgonGlowPhase, elapsedMs: number, fromRadius: number): number {
  const to = glowTarget(element, phase).radius
  return fromRadius + (to - fromRadius) * outQuint(progress(elapsedMs, glowDuration(phase)))
}

/**
 * 光晕 alpha（EdgeEffect 颜色的 A）。时钟：真实时钟。
 * 曲线同 argonGlowRadius：`from + (to − from) × OutQuint(min(1, t / d))`。目标见 GLOW_PRESS_TARGET / GLOW_RELEASE_TARGET。
 */
export function argonGlowAlpha(element: ArgonGlowElement, phase: ArgonGlowPhase, elapsedMs: number, fromAlpha: number): number {
  const to = glowTarget(element, phase).alpha
  return fromAlpha + (to - fromAlpha) * outQuint(progress(elapsedMs, glowDuration(phase)))
}
