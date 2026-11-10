// 39j：旧版皮肤的 kiai 表现（纯函数，不 import Pixi）：`LegacyKiaiGlow`（`taiko-glow`，D332）与旧版音符圈的 kiai 闪（`LegacyKiaiFlashingDrawable`，D342）。
// 右条光（`taiko-bar-right-glow`）的逐帧步进在 `legacyPlayfield.ts` 的 `kiaiGlowAlphaAfterFrame`。
//
// kiai 状态与拍点：官方三者都是 `BeatSyncedContainer`（提前量 0，`BeatSyncedContainer.cs`），由调用方用 `beatSync.ts` 的 `latestTriggeredBeat(controlPoints, 时刻, 0)` 给出最近一拍。
// 出处（pinned-b11b274d）：`LegacyKiaiGlow.cs`（下称 KG）、`osu.Game/Skinning/LegacyKiaiFlashingDrawable.cs`（下称 KF）、`LegacyCirclePiece.cs:64`（音符圈底层用它）。

import { applyEasing } from '../../storyboard/easing.ts'
import { isHit } from '../../scoring/hitResult.ts'
import type { KiaiBeat } from './kiaiFlash.ts'
import type { TaikoObjectState } from './TaikoRuleset.ts'

const EASING_OUT_QUAD = 4
const EASING_OUT_SINE = 16

/** `TaikoLegacyHitTarget.SCALE`（`TaikoLegacyHitTarget.cs:19`）：`taiko-glow` 的静止缩放。 */
export const KIAI_GLOW_SCALE = 0.8
/** kiai 中每次命中放大到 `SCALE + 0.15` 再 80 ms `OutQuad` 收回（KG:57-58）。 */
export const KIAI_GLOW_HIT_SCALE_BUMP = 0.15
export const KIAI_GLOW_HIT_RETURN_MS = 80
/** 着色 (255, 228, 0)（KG:36）。 */
export const KIAI_GLOW_COLOUR = 0xffe400
/** 淡入 / 淡出的毫秒数：kiai 中 alpha 每帧 `+ |dt| / 100`，否则 `− |dt| / 600`（KG:46-49）。 */
export const KIAI_GLOW_FADE_IN_MS = 100
export const KIAI_GLOW_FADE_OUT_MS = 600

/** `taiko-glow` 精灵每帧的透明度（KG:46-49；`Math.Abs(Clock.ElapsedFrameTime)`，回退时同样走）。 */
export function kiaiGlowSpriteAlphaAfterFrame(alpha: number, kiaiActive: boolean, elapsedFrameMs: number): number {
  const dt = Math.abs(elapsedFrameMs)
  return kiaiActive ? Math.min(1, alpha + dt / KIAI_GLOW_FADE_IN_MS) : Math.max(0, alpha - dt / KIAI_GLOW_FADE_OUT_MS)
}

/**
 * `taiko-glow` 的缩放：最近一次「kiai 中的命中判定」在 `latestKiaiHitMs`，那一刻瞬间放大到 0.95，之后 80 ms `OutQuad` 收回到 0.8（KG:51-58）。
 * 没有这样的判定、或已经过了 80 ms、或时刻回退到判定之前，都是静止缩放。
 */
export function kiaiGlowScaleAt(nowMs: number, latestKiaiHitMs: number | null): number {
  if (latestKiaiHitMs === null || nowMs < latestKiaiHitMs) return KIAI_GLOW_SCALE
  const p = (nowMs - latestKiaiHitMs) / KIAI_GLOW_HIT_RETURN_MS
  if (p >= 1) return KIAI_GLOW_SCALE
  return KIAI_GLOW_SCALE + KIAI_GLOW_HIT_SCALE_BUMP * (1 - applyEasing(EASING_OUT_QUAD, p))
}

/** 把一个判定时刻并进「最近一次 kiai 中的命中」：只看 [现在 − 80 ms, 现在]（更早的放大早已收回），且那一刻在 kiai 中。 */
function pickKiaiHit(latest: number | null, timeMs: number | null | undefined, nowMs: number, kiaiAt: (timeMs: number) => boolean): number | null {
  if (timeMs === null || timeMs === undefined || timeMs > nowMs || timeMs < nowMs - KIAI_GLOW_HIT_RETURN_MS) return latest
  if (latest !== null && timeMs <= latest) return latest
  return kiaiAt(timeMs) ? timeMs : latest
}

/**
 * 最近一次「kiai 中的命中判定」的时刻（`LegacyKiaiGlow.onNewJudgement`：`healthProcessor.NewJudgement` 里 `IsHit` 且 kiai 中，KG:51-58）。
 * 官方每一个判定都触发：打击音符（Great / Ok）、大音符第二击（LargeBonus）、鼓卷的 tick 命中、摇铃的每一次有效击打；`kiaiAt(t)` 回答 t 那一刻 kiai 开没开（按拍采样）。
 * 没有这样的判定返回 null。鼓卷收尾与摇铃完成各自的容器判定没有单独存时刻，这里不算（摇铃完成与最后一击同刻，已含）。
 */
export function latestKiaiHitMs(objects: readonly TaikoObjectState[], nowMs: number, kiaiAt: (timeMs: number) => boolean): number | null {
  let latest: number | null = null
  for (const obj of objects) {
    if (obj.kind === 'hit') {
      if (!obj.judged) continue
      if (obj.result !== null && isHit(obj.result)) latest = pickKiaiHit(latest, obj.judgedAtMs ?? obj.time, nowMs, kiaiAt)
      if (obj.strongResult !== null && isHit(obj.strongResult)) latest = pickKiaiHit(latest, obj.strongJudgedAtMs, nowMs, kiaiAt)
    } else if (obj.kind === 'drumroll') {
      if (nowMs < obj.time || nowMs > obj.endTime + KIAI_GLOW_HIT_RETURN_MS) continue
      for (const tick of obj.ticks) {
        if (tick.judged && tick.result !== null && isHit(tick.result)) latest = pickKiaiHit(latest, tick.judgedAtMs ?? tick.time, nowMs, kiaiAt)
      }
    } else {
      if (nowMs < obj.time || nowMs > obj.endTime + KIAI_GLOW_HIT_RETURN_MS) continue
      for (const press of obj.pressLog) latest = pickKiaiHit(latest, press.timeMs, nowMs, kiaiAt)
    }
  }
  return latest
}

/** 旧版音符圈 kiai 闪的起始透明度（KF:20 `flash_opacity = 0.3f`）。 */
export const LEGACY_KIAI_FLASH_OPACITY = 0.3

/** 闪的淡出时长：`Math.Max(80, 拍长 − 80)`（KF:47-48）。 */
export function legacyKiaiFlashFadeMs(beatLengthMs: number): number {
  return Math.max(80, beatLengthMs - 80)
}

export interface LegacyKiaiFlashInput {
  readonly trackTimeMs: number
  /** 音符第一次在场的时刻：它在场之前的拍它收不到（与 Argon 的逐音符闪同一条约定，`kiaiFlash.ts`）。 */
  readonly appearAtMs: number
  /** 最近一次触发了闪的 kiai 拍（提前量 0）；非 kiai 拍或没有为 null。 */
  readonly latestBeat: KiaiBeat | null
}

/**
 * 旧版音符圈上叠的那一层加色副本的透明度：kiai 拍上 `FadeTo(0.3)`，接 `FadeOut(max(80, 拍长 − 80), OutSine)`（KF:38-49；`!KiaiMode` 的拍直接返回，不碰变换）。
 * 与 Argon 的区别：不看判定状态（旧版没有白闪接管），拍起点是拍时刻本身（提前量 0）。
 */
export function legacyKiaiFlashAlpha(input: LegacyKiaiFlashInput): number {
  const beat = input.latestBeat
  if (beat === null || !beat.kiai) return 0
  if (beat.timeMs < input.appearAtMs) return 0
  const tau = input.trackTimeMs - beat.timeMs
  if (tau < 0) return 0
  const fadeMs = legacyKiaiFlashFadeMs(beat.beatLengthMs)
  if (tau >= fadeMs) return 0
  return LEGACY_KIAI_FLASH_OPACITY * (1 - applyEasing(EASING_OUT_SINE, tau / fadeMs))
}
