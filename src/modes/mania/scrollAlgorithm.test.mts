import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Beatmap, HitObject } from '../../beatmap/types.ts'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { createScrollPositioner, mostCommonBeatLength, DEFAULT_TIME_RANGE_MS } from './scrollAlgorithm.ts'

// **不经过 `parseBeatmap`**：这里直接构造 `ControlPointInfo`，测的是 `scrollAlgorithm.ts` 自己在拿到
// 给定 `scrollSpeed` 时的行为（算法本身）。经解析器的端到端路径（`parseBeatmap` → `buildMultiplierControlPoints`）
// 由 `src/modes/mania/greenLineSv.test.mts` 覆盖。20d 之前解析器把 `EffectControlPoint.scrollSpeed` 恒写成 1，
// 这里曾是绕开那处缺口的唯一测试；缺口已补（`parser.ts` 写入处，官方 `LegacyBeatmapDecoder.cs:556-558`）。
function fakeBeatmap(controlPoints: ControlPointInfo, sliderMultiplier: number, hitObjects: readonly Pick<HitObject, 'kind' | 'time'>[]): Beatmap {
  return {
    difficulty: { sliderMultiplier } as Beatmap['difficulty'],
    controlPoints,
    hitObjects: hitObjects as HitObject[],
  } as Beatmap
}

function withTimingAndEffect(entries: ReadonlyArray<{ time: number; beatLength?: number; scrollSpeed?: number }>): ControlPointInfo {
  const cpi = new ControlPointInfo()
  for (const e of entries) {
    const group = cpi.groupAt(e.time, true)!
    if (e.beatLength !== undefined) {
      group.add({ kind: 'timing', time: e.time, beatLength: e.beatLength, timeSignature: 4, omitFirstBarLine: false })
    }
    if (e.scrollSpeed !== undefined) {
      group.add({ kind: 'effect', time: e.time, kiaiMode: false, scrollSpeed: e.scrollSpeed })
    }
  }
  return cpi
}

const ONE_NOTE_AT_1000: Pick<HitObject, 'kind' | 'time'>[] = [{ kind: 'circle', time: 1000 }]

test('绿线 SV 改变位置：更高的 scrollSpeed 让同一物件在剩余时间相同时占用更大的相对位置', () => {
  const slowCps = withTimingAndEffect([{ time: 0, beatLength: 500, scrollSpeed: 1 }])
  const fastCps = withTimingAndEffect([
    { time: 0, beatLength: 500, scrollSpeed: 1 },
    { time: 500, scrollSpeed: 2 }, // 500ms 起绿线把 scrollSpeed 提到 2x
  ])

  const slow = fakeBeatmap(slowCps, 1.4, ONE_NOTE_AT_1000)
  const fast = fakeBeatmap(fastCps, 1.4, ONE_NOTE_AT_1000)

  const slowPositioner = createScrollPositioner(slow)
  const fastPositioner = createScrollPositioner(fast)

  // 当前时间落在绿线之后（600ms），物件在 1000ms——两份谱面剩下的"真实时间"完全相同（400ms），
  // 但 SV 更高的一份要在这段相同的真实时间里滚动过更长的视觉距离，所以此刻的相对位置（还没滚过
  // 的距离）必须更大，不是更小——物件在高 SV 区段本来就摆得离判定线更远，好让它用同样的时间冲过
  // 更长的路。
  const slowPos = slowPositioner.positionAt(1000, 600)
  const fastPos = fastPositioner.positionAt(1000, 600)
  assert.ok(fastPos > slowPos, `fastPos=${fastPos} 应大于 slowPos=${slowPos}`)
  assert.ok(fastPos > 0 && slowPos > 0) // 物件还没到判定线，相对位置应为正
})

test('当前时间等于物件时间时，相对位置恒为 0（判定线上）', () => {
  const cps = withTimingAndEffect([{ time: 0, beatLength: 500, scrollSpeed: 1 }])
  const beatmap = fakeBeatmap(cps, 1.4, ONE_NOTE_AT_1000)
  const positioner = createScrollPositioner(beatmap)
  assert.equal(positioner.positionAt(1000, 1000), 0)
})

test('mostCommonBeatLength 按生效时长加权，取最长的那个', () => {
  // 两条 timing point：0..2000ms 用 beatLength=500，2000ms 往后（到最后物件 3000ms）用 250。
  // 前者生效 2000ms，后者生效 ~1000ms，应该选前者。
  const cps = withTimingAndEffect([
    { time: 0, beatLength: 500 },
    { time: 2000, beatLength: 250 },
  ])
  const beatmap = fakeBeatmap(cps, 1.4, [{ kind: 'circle', time: 3000 }])
  assert.equal(mostCommonBeatLength(beatmap), 500)
})

test('DEFAULT_TIME_RANGE_MS 只是兜底值（滚动规则集基类的缺省 1500，DrawableScrollingRuleset.cs:37），mania 的实际跨度由设置换算（scrollSpeed.ts）', () => {
  assert.equal(DEFAULT_TIME_RANGE_MS, 1500)
})

test('20b：时间跨度可以原地改（设置里的滚动速度变了、倍速变了）：同一物件的相对位置按 1/跨度 缩放，之后不用重建定位器', () => {
  const cps = withTimingAndEffect([{ time: 0, beatLength: 500, scrollSpeed: 1 }])
  const beatmap = fakeBeatmap(cps, 1.4, ONE_NOTE_AT_1000)
  const positioner = createScrollPositioner(beatmap, 1000)
  // 单个 timing point、effect 倍率 1：位置 = (物件时刻 − 当前时刻) / 跨度 × 倍率；倍率 = 速度倍率 × 1 × 基准拍长 / 拍长，基准拍长就是 500（只有一个点）。
  // 这里只钉比例：跨度翻倍，位置减半。
  const atThousand = positioner.positionAt(1000, 400)
  positioner.setTimeRange(2000)
  assert.ok(Math.abs(positioner.positionAt(1000, 400) - atThousand / 2) < 1e-12)
  positioner.setTimeRange(500)
  assert.ok(Math.abs(positioner.positionAt(1000, 400) - atThousand * 2) < 1e-12)
})
