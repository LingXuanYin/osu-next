// `ControlPointInfo` 类实例过 worker 边界后的快照/复原往返：验证复原出来的实例在难度计算关心的
// 查询接口（`timingPointAt`/`difficultyPointAt`，经由 `buildOsuBeatmapModel`/`computeStacking`
// 间接使用）上与原始实例行为一致，而不只是"字段存在"这种表面检查。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import { snapshotControlPoints, rehydrateBeatmapControlPoints } from './beatmapWorkerSnapshot.ts'
import { calculateOsuDifficulty } from './osu/calculator.ts'

function loadFixture(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./osu/fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

test('snapshotControlPoints 产出的是纯数据数组（可以被 JSON 往返，模拟结构化克隆丢失原型方法后的状态）', () => {
  const beatmap = loadFixture('diffcalc-test')
  const snapshot = snapshotControlPoints(beatmap)
  assert.ok(Array.isArray(snapshot))
  assert.ok(snapshot.length > 0)
  // JSON 往返模拟真正跨 worker 边界的结构化克隆（对纯数据对象两者等价），确认没有残留任何
  // 只有类实例才有的不可枚举/方法属性会在这一步丢失掉需要保留的信息。
  const roundTripped = JSON.parse(JSON.stringify(snapshot))
  assert.deepEqual(roundTripped, snapshot)
})

test('rehydrateBeatmapControlPoints 复原出的 ControlPointInfo 是真正可调用查询方法的实例，不是裸数据壳', () => {
  const beatmap = loadFixture('diffcalc-test')
  const snapshot = snapshotControlPoints(beatmap)

  // 模拟结构化克隆：deep-clone 一份 beatmap，剥离掉 controlPoints 原本的方法（用普通对象替换，
  // 只留数据形状），代表 worker 线程收到消息后看到的"死"状态。
  const deadBeatmap = { ...beatmap, controlPoints: { allControlPoints: [...snapshot] } } as unknown as typeof beatmap

  const rehydrated = rehydrateBeatmapControlPoints(deadBeatmap, snapshot)
  assert.equal(typeof rehydrated.controlPoints.timingPointAt, 'function')
  assert.equal(typeof rehydrated.controlPoints.difficultyPointAt, 'function')

  // 用复原后的实例真的跑一遍查询，产出应与原始（未经历"跨边界"）beatmap 的同名查询完全一致。
  // beatmap/types.ts 的 HitObject 起始时刻字段是 time，没有 startTime。
  const firstObjectTime = beatmap.hitObjects[0].time
  const originalTiming = beatmap.controlPoints.timingPointAt(firstObjectTime)
  const rehydratedTiming = rehydrated.controlPoints.timingPointAt(firstObjectTime)
  assert.deepEqual(rehydratedTiming, originalTiming)
})

test('快照/复原往返后，完整星级计算结果与未经历该往返的原始 beatmap 逐字段相同', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const snapshot = snapshotControlPoints(beatmap)

  const clonedBeatmap = structuredClone({ ...beatmap, controlPoints: undefined }) as unknown as typeof beatmap
  const rehydrated = rehydrateBeatmapControlPoints(clonedBeatmap, snapshot)

  const originalAttrs = await calculateOsuDifficulty(beatmap, [])
  const rehydratedAttrs = await calculateOsuDifficulty(rehydrated, [])
  assert.deepEqual(rehydratedAttrs, originalAttrs)
})
