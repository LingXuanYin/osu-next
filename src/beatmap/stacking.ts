// hit-object 堆叠：当圆圈/滑条头在时间和位置上都挨得足够近时，沿 (1,1) 对角线错开，
// 让密集图案里重叠的物件仍然可读（osu! 里常见的"楼梯"效果）。
// 算法与常数对齐 docs/ALGORITHMS.md / docs/FORMATS.md §1.5
// （osu.Game.Rulesets.Osu.Beatmaps.OsuBeatmapProcessor.applyStacking，format version >= 6）。
//
// 简化：官方为了增量处理超大谱面，把处理过程拆成"按 chunk 分批的 pass 1"（只扩宽 chunk 的工作
// 窗口）与真正做高度分配的 pass 2（倒序遍历）。这里一次性处理整个谱面，pass 1 因此是无操作，
// 只搬了 pass 2（真正的堆叠算法）。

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
  const geometry = computeSliderGeometry(slider.controlPoints, slider.expectedDistance)
  return (slider.slides * geometry.distance) / velocity
}

interface Resolved {
  object: HitObject
  startTime: number
  endTime: number
  pos: Vec2
  endPos: Vec2
  stackHeight: number
}

function resolve(beatmap: Beatmap): Resolved[] {
  return beatmap.hitObjects.map((object) => {
    const pos = { x: object.x, y: object.y }
    if (object.kind === 'slider') {
      const geometry = computeSliderGeometry(object.controlPoints, object.expectedDistance)
      // 官方 `Slider.EndPosition = Position + CurvePositionAt(1)`（osu.Game.Rulesets.Osu/Objects/Slider.cs:41）：
      // 滑条头位置加上「走完全部 slides 次之后停在哪」的路径坐标。奇数次停在路径终点，偶数次弹回路径起点
      // （`ProgressAt(1)`，osu.Game/Rulesets/Objects/Types/IHasPathWithRepeats.cs）。
      // positionAtProgress 返回的是相对滑条头的路径坐标，所以要再加上滑条头的位置。
      const tail = positionAtProgress(geometry, object.slides % 2 === 1 ? 1 : 0)
      const endPos = { x: pos.x + tail.x, y: pos.y + tail.y }
      return { object, startTime: object.time, endTime: object.time + sliderDurationMs(beatmap, object), pos, endPos, stackHeight: 0 }
    }
    const endTime = object.kind === 'spinner' || object.kind === 'maniaHold' ? object.endTime : object.time
    return { object, startTime: object.time, endTime, pos, endPos: pos, stackHeight: 0 }
  })
}

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** AR→preempt 的换算独立于本票范围（属于 osu! 渲染/难度层），这里内联官方公式，避免跨票引入依赖。 */
function arToPreemptMs(ar: number): number {
  if (ar <= 5) return 1800 - ar * 120
  return 1200 - (ar - 5) * 150
}

/**
 * 计算 osu! 标准模式 hit object 的堆叠高度，沿用 osu!(stable/lazer) format version >= 6 的
 * 倒序遍历算法。
 */
export function computeStacking(beatmap: Beatmap): StackedObject[] {
  const objs = resolve(beatmap)
  const preempt = arToPreemptMs(beatmap.difficulty.approachRate)
  const threshold = Math.floor(preempt) * beatmap.general.stackLeniency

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

  return objs.map(({ object, stackHeight }) => ({ object, stackHeight }))
}
