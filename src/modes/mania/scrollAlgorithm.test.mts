import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Beatmap, HitObject } from '../../beatmap/types.ts'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { createScrollPositioner, mostCommonBeatLength, DEFAULT_TIME_RANGE_MS } from './scrollAlgorithm.ts'

// **不经过 `parseBeatmap`**：`src/beatmap/parser.ts`（08 号票所有，本票不越界修改）目前把
// `EffectControlPoint.scrollSpeed` 硬编码成 1（`handleTimingPoint` 里 `{ kind: 'effect', ...,
// scrollSpeed: 1 }`），没有像官方 `LegacyBeatmapDecoder`（`effectPoint.ScrollSpeed =
// speedMultiplier`，`git show pinned-b11b274d:osu.Game/Beatmaps/Formats/LegacyBeatmapDecoder.cs`
// 第 558 行核对）那样把 SV 值接进去——这是解析器侧一处尚未发现的缺口，已经在本票最终报告里
// 单独报告给 leader，不在本票文件所有权范围内修（会影响 mania **以及未来 taiko** 的绿线效果，
// 不是 mania 专属 bug）。为了不让本模块的测试被这处上游缺口挡住，这里直接构造 `ControlPointInfo`
// （绕开 parser），验证 `scrollAlgorithm.ts` 自己在拿到正确 `scrollSpeed` 时的行为是对的——
// 缺口修好之后，端到端（parseBeatmap → 本模块）自然获得同样正确的结果，不需要再回来改这个测试。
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

test('DEFAULT_TIME_RANGE_MS 是一个正数（滚动速度的固定默认值，后续设置面板可替换）', () => {
  assert.ok(DEFAULT_TIME_RANGE_MS > 0)
})
