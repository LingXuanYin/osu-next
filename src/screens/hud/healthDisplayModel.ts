// 07b：血条（官方 `ArgonHealthDisplay.cs`，`pinned-b11b274d`）的显示状态机。逻辑出处见 `healthDisplayModel.test.mts` 头注释；画面在 `ArgonHealthDisplay.svelte`。

/** `Interpolation.DampContinuously`：`Lerp(当前, 目标, 1 − 0.5^(经过 / 半衰期))`；半衰期 ≤ 0 时一步到位。 */
export function dampContinuously(current: number, target: number, halfTimeMs: number, elapsedMs: number): number {
  if (halfTimeMs <= 0) return target
  return current + (target - current) * (1 - Math.pow(0.5, elapsedMs / halfTimeMs))
}

/** `triggerMissDisplay`：`Delay(500)` 之后才收回发光值（`:205`）。 */
const MISS_HOLD_MS = 500

export interface HealthDisplayState {
  /** 主条的显示值 0–1。 */
  healthBar: number
  /** 发光条的显示值：失误时停在失误前的位置。损伤段 = [healthBar, glowBar]。 */
  glowBar: number
  mainAlpha: number
  glowAlpha: number
  /** 官方 `displayingMiss`：失误的损伤段正在显示。 */
  missing: boolean
  /** 失误开始的时刻；非 `missing` 时无意义。 */
  missStartMs: number
}

export function createHealthDisplay(initialHealth: number): HealthDisplayState {
  return { healthBar: initialHealth, glowBar: initialHealth, mainAlpha: initialHealth > 0 ? 1 : 0, glowAlpha: initialHealth > 0 ? 1 : 0, missing: false, missStartMs: 0 }
}

/**
 * 推进一步（`ArgonHealthDisplay.Update`，`:154-165`；`HealthChanged`，`:167-178`）。
 * `missed`：这一步里有一次「命中判定但血量减少」的失误（`onNewJudgement`，`:141-145`）。
 */
export function stepHealthDisplay(s: HealthDisplayState, input: { health: number; nowMs: number; dtMs: number; missed: boolean }): void {
  const { health, nowMs, dtMs } = input
  // `HealthChanged`（`base.Update()` 里，先于下面的阻尼）：血量追上发光值就结束损伤段；这一步有失误则（重新）开始。
  if (s.missing && health >= s.glowBar) s.missing = false
  if (input.missed) {
    s.missing = true
    s.missStartMs = nowMs
  }
  s.healthBar = dampContinuously(s.healthBar, health, 50, dtMs)
  if (!s.missing) s.glowBar = dampContinuously(s.glowBar, health, 50, dtMs)
  s.mainAlpha = dampContinuously(s.mainAlpha, health > 0 ? 1 : 0, 40, dtMs)
  s.glowAlpha = dampContinuously(s.glowAlpha, s.glowBar > 0 ? 1 : 0, 40, dtMs)
  // 500 ms 之后收回（`Delay(500)`）：之后发光值照常追血量。
  if (s.missing && nowMs - s.missStartMs >= MISS_HOLD_MS) s.missing = false
}
