// 音频偏移的数值部分（09b 甲段）。纯函数，不 import Svelte、Pixi。
//
// 符号（票面裁定 1）：设置里存官方的 o（`OsuConfigManager.cs:109` 的 AudioOffset）——正值 = 物件提前出现、
// 同一次按键判得更晚。本仓 `AudioClock` 的 userOffsetMs 是反号（u = −o），只在建时钟的那一处换一次号，
// 见 `toClockUserOffsetMs`。

/** 设置取值范围与步进：官方 `OsuConfigManager.cs:109`（`SetDefault(AudioOffset, 0, -500.0, 500.0, 1)`）。 */
export const OFFSET_MIN_MS = -500
export const OFFSET_MAX_MS = 500
export const OFFSET_STEP_MS = 1
export const OFFSET_DEFAULT_MS = 0

/**
 * C# `Math.Round(double)` 的默认行为：中点取偶（MidpointRounding.ToEven）。官方在两处用它：
 * `AudioOffsetAdjustControl.cs:152`（建议值），以及设置值的写入（framework `BindableNumber.cs:74-86`，
 * decimal 上 `Math.Round(v / precision) * precision`）。JS 的 Math.round 是半数向正，在 ±k.5 上不同，所以自己写。
 * 结果里的 -0 归成 0，免得 `Object.is` 与设置值比较时出错。
 */
export function roundHalfEven(x: number): number {
  const floor = Math.floor(x)
  const diff = x - floor
  let r: number
  if (diff < 0.5) r = floor
  else if (diff > 0.5) r = floor + 1
  else r = floor % 2 === 0 ? floor : floor + 1
  return r === 0 ? 0 : r
}

/**
 * 设置值的落值：非有限值回到默认 0；夹到 [OFFSET_MIN_MS, OFFSET_MAX_MS]，再按步进取整（中点取偶）。
 * 官方顺序同此：`BindableNumber.cs:74-86` 先 `T.Clamp(value, MinValue, MaxValue)` 再 `Math.Round(v / precision) * precision`。
 * 采纳建议时也走这里（建议值可能超出范围，官方由 bindable 在写入时夹紧，`AudioOffsetAdjustControl.cs:97-98`）。
 */
export function settleOffsetMs(value: number): number {
  if (!Number.isFinite(value)) return OFFSET_DEFAULT_MS
  const clamped = Math.min(OFFSET_MAX_MS, Math.max(OFFSET_MIN_MS, value))
  return roundHalfEven(clamped / OFFSET_STEP_MS) * OFFSET_STEP_MS
}

/**
 * 设置的偏移 o → 本仓 `AudioClock` 的 userOffsetMs（u = −o）。`0 - o` 而不是 `-o`，免得 o = 0 时得到 -0。
 * 推导与出处：第一阶段笔记 notes-02 §3（AudioClock.ts:303-306 的「调大 → 读数变小」与 FramedOffsetClock.cs:11 相反）。
 */
export function toClockUserOffsetMs(offsetMs: number): number {
  return 0 - offsetMs
}

/**
 * 刻度在滑条轨道上的相对位置（0 到 1，夹到范围内）：−500 → 0，0 → 0.5，500 → 1。
 * 票面裁定（第一阶段审查「刻度」）：与滑条值的位置一致。官方 `getXPositionForOffset`（AudioOffsetAdjustControl.cs:155）
 * 是 `clamp(v) / (2 * max)`，配合 :78-81 的半宽右锚容器，只铺轨道中间约一半（推算，未渲染核实）。本仓按票面铺满轨道。
 */
export function offsetTickPosition(offsetMs: number): number {
  const v = Math.min(OFFSET_MAX_MS, Math.max(OFFSET_MIN_MS, offsetMs))
  return (v - OFFSET_MIN_MS) / (OFFSET_MAX_MS - OFFSET_MIN_MS)
}

/**
 * 中位数：偶数个取中间两个的平均，奇数个取中间值；空数组返回 null。
 * 官方 `HitEventExtensions.CalculateMedianHitError`（HitEventExtensions.cs:81-92，:83 只取 AffectsUnstableRate 的事件，
 * 调用方负责过滤；:88-91 的取中间值规则在这里）。
 */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}
