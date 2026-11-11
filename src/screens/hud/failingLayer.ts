// 07b：血量低时的红边（官方 `FailingLayer.cs`，`pinned-b11b274d`；D318）。逻辑见 `healthDisplayModel.test.mts` 头注释。

import type { HudMode } from './hudLayout.ts'

const MAX_ALPHA = 0.4 // `:34`
const LOW_HEALTH_THRESHOLD = 0.2 // `:41`
/** 左右两条渐变各占宽度的 0.2（`:36`）。 */
export const FAILING_GRADIENT_SIZE = 0.2
/** `:35`、`:98`：开关变化时整层淡入淡出 400 ms OutQuint。 */
export const FAILING_FADE_MS = 400

/** `:105`：`Math.Clamp(max_alpha × (1 − 血量 / low_health_threshold), 0, max_alpha)`。 */
export function failingTargetAlpha(health: number): number {
  return Math.min(Math.max(MAX_ALPHA * (1 - health / LOW_HEALTH_THRESHOLD), 0), MAX_ALPHA)
}

/**
 * `:107`：`Interpolation.Lerp(当前, 目标, 帧间隔 × 0.01)`。官方不夹系数（帧间隔 > 100 ms 会冲过目标）；这里夹到 1，防一次卡帧把红边冲出 0.4 的上限。
 */
export function stepFailingAlpha(current: number, health: number, dtMs: number): number {
  const amount = Math.min(Math.max(dtMs * 0.01, 0), 1)
  return current + (failingTargetAlpha(health) - current) * amount
}

/**
 * `:97`：`HealthProcessor is DrainingHealthProcessor && FadePlayfieldWhenHealthLow && ShowHealth`。
 * 官方的掉血式血量处理有 osu、catch、mania（`LegacyDrainingHealthProcessor` 继承 `DrainingHealthProcessor`）；taiko 是累积式 `AccumulatingHealthProcessor`。
 * `ShowHealth` 来自 `HUDOverlay.ShowHealthBar`，默认真；`ModNoFail.cs:41` 才会改它（读设置 `ShowHealthDisplayWhenCantFail`，官方默认真）。
 */
export function failingLayerShown(input: { mode: HudMode; setting: boolean; showHealth: boolean }): boolean {
  return input.mode !== 'taiko' && input.setting && input.showHealth
}
