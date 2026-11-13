// 39i：旧版血条（官方 `LegacyHealthDisplay.cs`、`HealthDisplay.cs`，`pinned-b11b274d`）的显示状态机与几何。纯函数 + 一个可推进的状态，不碰 DOM；画面在 `legacy/LegacyHealthDisplay.svelte`。
//
// 旧式 / 新式：背景所在那一层有没有 `scorebar-marker` 决定（`LegacyHealthDisplay.cs:41-42`）。两式共用背景；填充条与标记不同：
//   - 旧式：标记 `ki`，血量 < 0.5 换 `kidanger`、< 0.2 换 `kidanger2`（`:127-133`），填充条在 (3, 10) × 1.6（`:187`），标记贴在填充条右端的上边（`:79`）；
//   - 新式：标记 `marker`，着填充色，血量 ≥ 0.5 用加色混合（`:151-157`），填充条在 (7.5, 7.8) × 1.6（`:196`）并也着填充色（`:202`），标记在填充条右端的竖直中点（`:79`）。

/** 官方 `epic_cutoff`（`LegacyHealthDisplay.cs:23`）。 */
import { outQuint } from '../../design/officialEasing.ts'
import { Easing, applyEasing } from '../../storyboard/easing.ts'

export const EPIC_CUTOFF = 0.5

export interface Rgb {
  readonly r: number
  readonly g: number
  readonly b: number
}

/** `getFillColour`（`:93-102`）：直接在 sRGB 里线性插值（`LegacyUtils.InterpolateNonLinear`，无缓动）。 */
export function legacyFillColour(hp: number): Rgb {
  if (hp < 0.2) {
    const t = Math.min(Math.max((0.2 - hp) / 0.2, 0), 1) // 黑 → 红
    return { r: 255 * t, g: 0, b: 0 }
  }
  if (hp < EPIC_CUTOFF) {
    const t = Math.min(Math.max((EPIC_CUTOFF - hp) / EPIC_CUTOFF, 0), 1) // 白 → 黑
    const v = 255 * (1 - t)
    return { r: v, g: v, b: v }
  }
  return { r: 255, g: 255, b: 255 }
}

export type LegacyHealthStyle = 'old' | 'new'

export interface LegacyMarkerLook {
  /** 要用的贴图名（`scorebar-` 加后缀，`LegacyHealthDisplay.cs:91`）。 */
  readonly texture: 'scorebar-ki' | 'scorebar-kidanger' | 'scorebar-kidanger2' | 'scorebar-marker'
  /** 着色；null = 不着色。 */
  readonly tint: Rgb | null
  /** 加色混合。 */
  readonly additive: boolean
}

export function legacyMarker(hp: number, style: LegacyHealthStyle): LegacyMarkerLook {
  if (style === 'new') return { texture: 'scorebar-marker', tint: legacyFillColour(hp), additive: hp >= EPIC_CUTOFF }
  if (hp < 0.2) return { texture: 'scorebar-kidanger2', tint: null, additive: false }
  if (hp < EPIC_CUTOFF) return { texture: 'scorebar-kidanger', tint: null, additive: false }
  return { texture: 'scorebar-ki', tint: null, additive: false }
}

/** 填充条在背景里的位置（官方单位，`(3, 10) × 1.6`、`(7.5, 7.8) × 1.6`，`:187`、`:196`）。 */
export const FILL_OFFSET = { old: { x: 4.8, y: 16 }, new: { x: 12, y: 12.48 } } as const

/** `:79`：标记位置 = 填充条位置 + (填充宽，新式取填充高的一半、旧式 0)。 */
export function markerPosition(style: LegacyHealthStyle, fillPosition: { x: number; y: number }, fillWidth: number, fillHeight: number): { x: number; y: number } {
  return { x: fillPosition.x + fillWidth, y: fillPosition.y + (style === 'new' ? fillHeight / 2 : 0) }
}

/** `:75-77`：`Interpolation.ValueAt(clamp(帧间隔, 0, 200), 当前宽, 目标宽, 0, 200, OutQuint)`。 */
export function fillWidthStep(current: number, target: number, dtMs: number): number {
  const elapsed = Math.min(Math.max(dtMs, 0), 200)
  if (elapsed === 0) return current
  return current + (target - current) * outQuint(elapsed / 200)
}

/** `HealthDisplay.cs:112`：开局涨血的步长间隔；`:116`：每步抬 0.05。 */
const RAMP_INTERVAL_MS = 150
const RAMP_STEP = 0.05
/** `LegacyHealthDisplay.cs:245`：鼓起 1.2 → 0.8 / 150 ms。 */
const BULGE_MS = 150
/** `:238-239`：闪光副本 120 ms，目标缩放 2（≥ 0.5）或 1.6。 */
const FLASH_MS = 120

export interface LegacyHealthState {
  /** 官方 `Current.Value` 在最近一步之后的值。 */
  current: number
  lastCurrent: number
  readonly initialHealth: number
  /** 开局涨血动画还在不在（官方 `initialIncrease != null`）。 */
  rampActive: boolean
  rampFrom: number
  rampTo: number
  rampStartMs: number
  nextFireMs: number
  /** 填充条此刻的宽（官方单位）。官方在加载后先把宽设成 0（`:68`）。 */
  fillWidth: number
  bulgeAtMs: number | null
  flashAtMs: number | null
  flashEpic: boolean
}

/** `HealthDisplay.cs:69-75`：血量大于 0 时开局从 0 涨上去；0（taiko 的累积血条）就直接取血量。 */
export function createLegacyHealthState(health: number, nowMs: number): LegacyHealthState {
  return {
    current: 0,
    lastCurrent: 0,
    initialHealth: health,
    rampActive: health > 0,
    rampFrom: 0,
    rampTo: 0,
    rampStartMs: nowMs,
    nextFireMs: nowMs + RAMP_INTERVAL_MS,
    fillWidth: 0,
    bulgeAtMs: null,
    flashAtMs: null,
    flashEpic: false,
  }
}

function rampValue(s: LegacyHealthState, nowMs: number): number {
  const p = Math.min(Math.max((nowMs - s.rampStartMs) / RAMP_INTERVAL_MS, 0), 1)
  return s.rampFrom + (s.rampTo - s.rampFrom) * p
}

export interface LegacyHealthStepInput {
  readonly nowMs: number
  readonly dtMs: number
  /** 此刻的真实血量 0–1。 */
  readonly health: number
  /** 自上一步以来成功命中的判定数（官方 `onNewJudgement` 里 `IsHit && != IgnoreHit`）；一帧里多次只闪一次。 */
  readonly hitCount: number
  /** 填充条满血时的宽（官方 `maxFillWidth`，`:67`）。 */
  readonly maxFillWidth: number
}

/** 推进一帧（官方的调度器先跑、再 `Update`：`HealthDisplay.Update` → `LegacyHealthDisplay.Update`）。 */
export function stepLegacyHealth(s: LegacyHealthState, input: LegacyHealthStepInput): void {
  const { nowMs, health } = input
  let flash = input.hitCount > 0

  // 开局涨血：每 150 ms 一步（`:114-122`）。一步里的闪光是 `Scheduler.AddOnce(Flash)`（`:118`）。
  while (s.rampActive && nowMs >= s.nextFireMs) {
    const from = s.rampTo
    const to = Math.min(from + RAMP_STEP, health)
    s.rampFrom = from
    s.rampTo = to
    s.rampStartMs = s.nextFireMs
    flash = true
    if (to >= health) {
      // `FinishInitialAnimation`：取消调度，把正在走的 transform 走完（`:125-138`）
      s.rampActive = false
      break
    }
    s.nextFireMs += RAMP_INTERVAL_MS
  }

  // `HealthDisplay.Update`（`:84-90`）：动画不在、或血量已经离开初值，显示值取血量并结束动画
  if (s.rampActive && health !== s.initialHealth) s.rampActive = false
  s.current = s.rampActive ? rampValue(s, nowMs) : health

  // `:94-98`：显示值变化超过 0.001 才算变；上升时标记鼓起（`LegacyHealthDisplay.cs:82-87`）
  if (Math.abs(s.lastCurrent - s.current) > 0.001) {
    if (s.current > s.lastCurrent) s.bulgeAtMs = nowMs
    s.lastCurrent = s.current
  }

  if (flash) {
    // `LegacyMarker.Flash`：先鼓起，再放闪光副本（`:233-240`）；`isEpic` 读闪光那一刻的显示值（`:89`）
    s.bulgeAtMs = nowMs
    s.flashAtMs = nowMs
    s.flashEpic = s.current >= EPIC_CUTOFF
  }

  s.fillWidth = fillWidthStep(s.fillWidth, s.current * input.maxFillWidth, input.dtMs)
}

export interface LegacyHealthView {
  readonly current: number
  readonly fillWidth: number
  /** 标记主体的缩放：没鼓起过是 1；鼓起 1.2 → 0.8 后停在 0.8。 */
  readonly markerScale: number
  /** 闪光副本；没有（或已走完）为 null。 */
  readonly explode: { readonly scale: number; readonly alpha: number; readonly epic: boolean } | null
}

export function legacyHealthView(s: LegacyHealthState, nowMs: number): LegacyHealthView {
  let markerScale = 1
  if (s.bulgeAtMs !== null) {
    const p = Math.min(Math.max((nowMs - s.bulgeAtMs) / BULGE_MS, 0), 1)
    markerScale = 1.2 + (0.8 - 1.2) * p
  }
  let explode: LegacyHealthView['explode'] = null
  if (s.flashAtMs !== null) {
    const elapsed = nowMs - s.flashAtMs
    if (elapsed >= 0 && elapsed <= FLASH_MS) {
      const e = applyEasing(Easing.OutQuad, elapsed / FLASH_MS)
      explode = { scale: 1 + ((s.flashEpic ? 2 : 1.6) - 1) * e, alpha: 1 - e, epic: s.flashEpic }
    }
  }
  return { current: s.rampActive ? rampValue(s, nowMs) : s.current, fillWidth: s.fillWidth, markerScale, explode }
}
