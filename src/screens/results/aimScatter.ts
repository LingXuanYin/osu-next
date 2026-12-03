// #17 PR-B：数据带右栏的小命中散点（osu）：每次圆圈命中相对物件中心的位置，坐标系与命中位置热力图同一个（官方 `AccuracyHeatmap.FindRelativeHitPosition`：
// 沿「上一物件 → 本物件」的运动方向转好，半径 1 = 物件半径）。点多时等距抽样，最多 `limit` 个；离中心超过 `clampRadius` 的钉在外圈上（标出来）。
import { findRelativeHitPosition, type HeatmapSourcePoint } from '../resultsHeatmap.ts'

export interface ScatterDot {
  readonly x: number
  readonly y: number
  readonly clamped: boolean
}

export function aimScatter(points: readonly HeatmapSourcePoint[], objectRadius: number, limit = 160, clampRadius = 1.25): ScatterDot[] {
  if (!(objectRadius > 0) || points.length === 0 || limit <= 0) return []
  const count = Math.min(limit, points.length)
  const step = points.length / count
  const dots: ScatterDot[] = []
  for (let k = 0; k < count; k++) {
    const p = points[Math.floor(k * step)]!
    const rel = findRelativeHitPosition(p.lastPosition, p.position, p.hitPosition, objectRadius)
    if (!Number.isFinite(rel.x) || !Number.isFinite(rel.y)) continue
    const d = Math.hypot(rel.x, rel.y)
    if (d > clampRadius) dots.push({ x: (rel.x / d) * clampRadius, y: (rel.y / d) * clampRadius, clamped: true })
    else dots.push({ x: rel.x, y: rel.y, clamped: false })
  }
  return dots
}
