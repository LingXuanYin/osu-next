// hit-object 堆叠：当圆圈/滑条头在时间和位置上都挨得足够近时，沿 (1,1) 对角线错开，
// 让密集图案里重叠的物件仍然可读（osu! 里常见的"楼梯"效果）。
// 算法与常数对齐 docs/ALGORITHMS.md / docs/FORMATS.md §1.5，按谱面格式版本分两路，对应官方
// osu.Game.Rulesets.Osu.Beatmaps.OsuBeatmapProcessor.ApplyStacking（OsuBeatmapProcessor.cs:52-66）：
//   - format version >= 6：applyStacking（倒序遍历；滑条末端取 ProgressAt(1)，偶数次回到滑条头）；
//   - format version < 6：applyStackingOld（正序遍历；滑条末端取 Path.PositionAt(1)，不看来回次数；
//     圆叠在滑条末端时往右下推；内层比较用 StartTime）。08d 之前本仓只有前一条。
// 两路共用 calculateStackThreshold（官方 :280）。
//
// 简化：官方为了增量处理超大谱面，把 applyStacking 拆成"按 chunk 分批的 pass 1"（只扩宽 chunk 的工作
// 窗口）与真正做高度分配的 pass 2（倒序遍历）。这里一次性处理整个谱面，pass 1 因此是无操作，
// 只搬了 pass 2（真正的堆叠算法）。applyStackingOld 没有 pass 1，整段照官方逐行移植。

import type { Beatmap, HitObject } from './types.ts'
import { computeSliderGeometry, positionAtProgress, type Vec2 } from './sliderPath.ts'

const STACK_DISTANCE = 3 // osu!pixels

export interface StackedObject {
  object: HitObject
  stackHeight: number
}

function sliderDurationMs(beatmap: Beatmap, slider: Extract<HitObject, { kind: 'slider' }>): number {
  const timingPoint = beatmap.controlPoints.timingPointAt(slider.time)
  const difficultyPoint = beatmap.controlPoints.difficultyPointAt(slider.time)
  const scoringDistance = 100 * beatmap.difficulty.sliderMultiplier * difficultyPoint.sliderVelocity
  const velocity = scoringDistance / timingPoint.beatLength
  if (velocity <= 0 || !Number.isFinite(velocity)) return 0
  const geometry = computeSliderGeometry(slider.controlPoints, slider.expectedDistance, { optimiseCatmull: true })
  return (slider.slides * geometry.distance) / velocity
}

interface Resolved {
  object: HitObject
  startTime: number
  endTime: number
  pos: Vec2
  /** format version >= 6 的滑条末端（applyStacking 的 EndPosition）：Position + ProgressAt(1)，偶数次回到滑条头。 */
  endPos: Vec2
  /** format version < 6 的滑条末端（applyStackingOld 的 position2）：Position + Path.PositionAt(1)，不看来回次数。 */
  pathEndPos: Vec2
  stackHeight: number
}

function resolve(beatmap: Beatmap): Resolved[] {
  return beatmap.hitObjects.map((object) => {
    const pos = { x: object.x, y: object.y }
    if (object.kind === 'slider') {
      const geometry = computeSliderGeometry(object.controlPoints, object.expectedDistance, { optimiseCatmull: true })
      // 官方 Slider.cs:41 `EndPosition = Position + CurvePositionAt(1)`：Position 与路径坐标都是 float，和在 float 上做（fround）。
      // 滑条头位置加上「走完全部 slides 次之后停在哪」的路径坐标。奇数次停在路径终点，偶数次弹回路径起点
      // （`ProgressAt(1)`，osu.Game/Rulesets/Objects/Types/IHasPathWithRepeats.cs）。
      // positionAtProgress 返回的是相对滑条头的路径坐标，所以要再加上滑条头的位置。
      const tail = positionAtProgress(geometry, object.slides % 2 === 1 ? 1 : 0)
      const endPos = { x: Math.fround(pos.x + tail.x), y: Math.fround(pos.y + tail.y) }
      // 官方 applyStackingOld 的 `currSlider.Position + currSlider.Path.PositionAt(1)`（OsuBeatmapProcessor.cs:244-246）：
      // 总取路径终点，不看来回次数。float 和，fround。
      const path = positionAtProgress(geometry, 1)
      const pathEndPos = { x: Math.fround(pos.x + path.x), y: Math.fround(pos.y + path.y) }
      return {
        object,
        startTime: object.time,
        endTime: object.time + sliderDurationMs(beatmap, object),
        pos,
        endPos,
        pathEndPos,
        stackHeight: 0,
      }
    }
    const endTime = object.kind === 'spinner' || object.kind === 'maniaHold' ? object.endTime : object.time
    return { object, startTime: object.time, endTime, pos, endPos: pos, pathEndPos: pos, stackHeight: 0 }
  })
}

function dist(a: Vec2, b: Vec2): number {
  // 19i 段 A：官方 `Vector2Extensions.Distance`（framework Vector2Extensions.cs:51-54，ref/out 重载）整条在 float 上算：
  // `MathF.Sqrt((vec2.X - vec1.X) * (vec2.X - vec1.X) + (vec2.Y - vec1.Y) * (vec2.Y - vec1.Y))`。
  // 每一步都是 float 运算，逐步 fround；double 精度中间值会在 3.0 这类边界上差一个 ulp。
  const dx = Math.fround(b.x - a.x)
  const dy = Math.fround(b.y - a.y)
  return Math.fround(Math.sqrt(Math.fround(Math.fround(dx * dx) + Math.fround(dy * dy))))
}

/** AR→preempt 的换算独立于本票范围（属于 osu! 渲染/难度层），这里内联官方公式，避免跨票引入依赖。 */
function arToPreemptMs(ar: number): number {
  if (ar <= 5) return 1800 - ar * 120
  return 1200 - (ar - 5) * 150
}

/**
 * 官方 `calculateStackThreshold`（OsuBeatmapProcessor.cs:280-281）：`(int)TimePreempt * StackLeniency`。两路共用。
 * 官方逐个外层 i 现算；AR 是谱面级单值，这里在外层算一次，数值恒等。
 * 19i 段 A：`(int)` 的整数与 `StackLeniency`（float，parser 已存 float32）相乘，结果是 C# float，所以套一次 fround。
 * 取整写 `Math.floor`、不写官方的 `(int)` 截断：生产路径的 AR 恒在 [0,10]（解析器夹过，HR 封顶 10，EZ 减半），
 * preempt 在 [450,1800] 恒正，两者相同。AR→preempt 的整数部分与官方 `DifficultyRangeInt`（IBeatmapDifficultyInfo.cs:57-64,120-121）
 * 以 float 输入逐格核过：0.00–10.00 步长 0.01 共 1001 格，0 个不同（`.tmp/19i/evidence/segA/preempt-grid.txt`）。
 * AR 超过 10 时两式会分叉（如 10.5：官方 374、本仓 375），生产路径进不了那个域。
 */
function calculateStackThreshold(beatmap: Beatmap): number {
  const preempt = arToPreemptMs(beatmap.difficulty.approachRate)
  return Math.fround(Math.floor(preempt) * beatmap.general.stackLeniency)
}


/**
 * 计算 osu! 标准模式 hit object 的堆叠高度。format version >= 6 走倒序的 applyStacking，< 6 走正序的 applyStackingOld。
 */
export function computeStacking(beatmap: Beatmap): StackedObject[] {
  const objs = resolve(beatmap)
  const threshold = calculateStackThreshold(beatmap)
  if (beatmap.formatVersion < 6) applyStackingOld(objs, threshold)
  else applyStacking(objs, threshold)
  return objs.map(({ object, stackHeight }) => ({ object, stackHeight }))
}

/** format version >= 6：官方 `applyStacking` 的 pass 2（OsuBeatmapProcessor.cs:119-221），倒序遍历。 */
function applyStacking(objs: Resolved[], threshold: number): void {
  for (let i = objs.length - 1; i > 0; i--) {
    let objectI = objs[i]
    if (objectI.stackHeight !== 0 || objectI.object.kind === 'spinner') continue

    if (objectI.object.kind === 'circle') {
      let n = i
      while (--n >= 0) {
        const objectN = objs[n]
        if (objectN.object.kind === 'spinner') continue
        if (Math.trunc(objectI.startTime) - Math.trunc(objectN.endTime) > threshold) break

        if (objectN.object.kind === 'slider' && dist(objectN.endPos, objectI.pos) < STACK_DISTANCE) {
          const offset = objectI.stackHeight - objectN.stackHeight + 1
          for (let j = n + 1; j <= i; j++) {
            if (dist(objectN.endPos, objs[j].pos) < STACK_DISTANCE) objs[j].stackHeight -= offset
          }
          break
        }
        if (dist(objectN.pos, objectI.pos) < STACK_DISTANCE) {
          objectN.stackHeight = objectI.stackHeight + 1
          objectI = objectN
        }
      }
    } else if (objectI.object.kind === 'slider') {
      let n = i
      while (--n >= 0) {
        const objectN = objs[n]
        if (objectN.object.kind === 'spinner') continue
        if (objectI.startTime - objectN.startTime > threshold) break
        if (dist(objectN.endPos, objectI.pos) < STACK_DISTANCE) {
          objectN.stackHeight = objectI.stackHeight + 1
          objectI = objectN
        }
      }
    }
  }
}

/**
 * format version < 6：官方 `applyStackingOld`（OsuBeatmapProcessor.cs:224-269）逐行移植。08d 之前本仓没有这条分支。
 * - 正序遍历：物件 i 向后扫 j。扫描窗口的起点是 i 的 EndTime（官方 `GetEndTime()`），每次匹配后移到 j 的 StartTime。
 * - 滑条末端是 Position + Path.PositionAt(1)（pathEndPos），不看来回次数。
 * - 圆叠在滑条末端：sliderStack 逐个递增，stackHeight 减去它，往右下推（负的高度）。
 * - 内层比较用 StartTime，不用 EndTime（官方注释 :248-253：稳定版里内层物件的 EndTime 是默认值）。
 * - 与 applyStacking 不同：这里不跳过转盘（官方 applyStackingOld 没有 spinner 判断），
 *   也不因为滑条已有高度而跳过（官方 `if (StackHeight != 0 && !(currHitObject is Slider)) continue;`）。
 */
function applyStackingOld(objs: Resolved[], threshold: number): void {
  for (let i = 0; i < objs.length; i++) {
    const cur = objs[i]
    if (cur.stackHeight !== 0 && cur.object.kind !== 'slider') continue

    let startTime = cur.endTime
    let sliderStack = 0
    for (let j = i + 1; j < objs.length; j++) {
      const other = objs[j]
      if (other.startTime - threshold > startTime) break

      // 官方 `currHitObject is Slider ? Position + Path.PositionAt(1) : Position`
      const position2 = cur.object.kind === 'slider' ? cur.pathEndPos : cur.pos
      if (dist(other.pos, cur.pos) < STACK_DISTANCE) {
        cur.stackHeight++
        startTime = other.startTime
      } else if (dist(other.pos, position2) < STACK_DISTANCE) {
        // 滑条末端：往右下推（case for sliders - bump notes down and right, rather than up and left）
        sliderStack++
        other.stackHeight -= sliderStack
        startTime = other.startTime
      }
    }
  }
}
