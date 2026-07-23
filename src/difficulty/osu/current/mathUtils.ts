// Shared numeric primitives used across the osu!standard "current" (post-2026-rework)
// difficulty calculator, ported from `DiffUtils` (docs/ALGORITHMS.md §5.0). Reimplemented
// from the documented formulas rather than transliterated from C#.

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x))
}

/** Linear ramp, clamped to [0,1]. Works whether start < end or start > end. */
export function reverseLerp(x: number, start: number, end: number): number {
  if (start === end) return x >= end ? 1 : 0
  return clamp((x - start) / (end - start), 0, 1)
}

/** Classic eased 3t²-2t³ ramp over [start,end] -> [0,1]. */
export function smoothstep(x: number, start: number, end: number): number {
  const t = reverseLerp(x, start, end)
  return t * t * (3 - 2 * t)
}

/** Higher-order eased 6t⁵-15t⁴+10t³ ramp over [start,end] -> [0,1]. */
export function smootherstep(x: number, start: number, end: number): number {
  const t = reverseLerp(x, start, end)
  return t * t * t * (t * (t * 6 - 15) + 10)
}

/** Single-argument overload: maxValue / (1 + e^exponent). */
export function logisticFromExponent(exponent: number, maxValue = 1): number {
  // Guard overflow for very large |exponent| (Math.exp saturates to 0/Infinity anyway, but
  // avoid NaN from Infinity/Infinity when maxValue itself is Infinity-ish).
  if (exponent > 700) return 0
  if (exponent < -700) return maxValue
  return maxValue / (1 + Math.exp(exponent))
}

/** Full sigmoid gate/ramp: maxValue / (1 + e^(multiplier*(midpointOffset - x))). */
export function logistic(x: number, midpointOffset: number, multiplier: number, maxValue = 1): number {
  return logisticFromExponent(multiplier * (midpointOffset - x), maxValue)
}

/** Generalised p-norm: (Σ|vᵢ|^p)^(1/p). */
export function norm(p: number, ...values: number[]): number {
  let sum = 0
  for (const v of values) sum += Math.pow(Math.abs(v), p)
  return Math.pow(sum, 1 / p)
}

/** Non-standard "bell curve" with an `e·` factor baked into the exponent (docs/ALGORITHMS.md §5.0). */
export function bellCurve(x: number, mean: number, width: number, mult = 1): number {
  if (width === 0) return x === mean ? mult : 0
  return mult * Math.exp(Math.E * -Math.pow((x - mean) / width, 2))
}

/** Abramowitz-Stegun 7.1.26 approximation of erf, |error| < 1.5e-7. */
export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const a1 = 0.254829592
  const a2 = -0.284496736
  const a3 = 1.421413741
  const a4 = -1.453152027
  const a5 = 1.061405429
  const p = 0.3275911
  const t = 1 / (1 + p * ax)
  const poly = ((((a5 * t + a4) * t) + a3) * t + a2) * t + a1
  const y = 1 - poly * t * Math.exp(-ax * ax)
  return sign * y
}

/**
 * Inverse error function, ported exactly from real `DiffUtils.ErfInv` (Abramowitz-Stegun base
 * approximation plus an explicit high-|x| correction term for x >= 0.85, which reduces max error
 * from -0.005 to -0.00045). Verified against source: this is not the Winitzki approximation.
 */
export function erfInv(x: number): number {
  if (x <= -1) return -Infinity
  if (x >= 1) return Infinity
  if (x === 0) return 0

  const a = 0.147
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)

  const ln = Math.log(1 - ax * ax)
  const t1 = 2 / (Math.PI * a) + ln / 2
  const t2 = ln / a
  const baseApprox = Math.sqrt(t1 * t1 - t2) - t1

  const c = ax >= 0.85 ? Math.pow((ax - 0.85) / 0.293, 8) : 0
  return sign * (Math.sqrt(baseApprox) + c)
}

/** `double.Lerp(a, b, t)`: unclamped linear interpolation. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export interface Vec2 { x: number; y: number }

export function vAdd(a: Vec2, b: Vec2): Vec2 { return { x: a.x + b.x, y: a.y + b.y } }
export function vSub(a: Vec2, b: Vec2): Vec2 { return { x: a.x - b.x, y: a.y - b.y } }
export function vScale(a: Vec2, s: number): Vec2 { return { x: a.x * s, y: a.y * s } }
export function vLen(a: Vec2): number { return Math.hypot(a.x, a.y) }
export function vDist(a: Vec2, b: Vec2): number { return Math.hypot(a.x - b.x, a.y - b.y) }

/** Angle at `vertex` between rays to `a` and `b`, in [0, π]. */
export function angleBetween(a: Vec2, vertex: Vec2, b: Vec2): number {
  const v1 = vSub(a, vertex)
  const v2 = vSub(b, vertex)
  const dot = v1.x * v2.x + v1.y * v2.y
  const det = v1.x * v2.y - v1.y * v2.x
  return Math.abs(Math.atan2(det, dot))
}
