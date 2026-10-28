// 18f 号票（D242）：taiko 滚动速度对 SV 线性。
//
// 被测：`src/modes/taiko/convert.ts` 的 `scrollPxPerMsAt`（不导出，经 `convertTaikoBeatmap` 的
// `objects[].scrollPxPerMs` 读到）。每一条的期望值都由**官方公式在测试里重算**，不写结果数：
//
//   屏上位置 = (time − currentTime) / timeRange × Multiplier × scrollLength
//            （`OverlappingScrollAlgorithm.cs:36-37`，taiko 恒用它：`DrawableTaikoRuleset.cs:53`）
//   Multiplier = Velocity × EffectPoint.ScrollSpeed × BaseBeatLength / TimingPoint.BeatLength
//            （`MultiplierControlPoint.cs:24`；`Velocity = SliderMultiplier`，taiko 的 BaseBeatLength 取默认 1000，
//              `DrawableScrollingRuleset.cs:109,145`）
//   ScrollSpeed = clamp(绿线的 speedMultiplier, 0.01, 10)
//            （`LegacyBeatmapDecoder.cs:493,558` 写入、`EffectControlPoint.cs:22-26` 夹紧）
//
// 本仓的 `scrollPxPerMs` 与官方 Multiplier 只差一个常数标度（本仓乘 100、官方 BaseBeatLength 是 1000，`TAIKO_BASE_SCROLL_PX_PER_MS` = 0.1）。
// 18h（D258）：渲染器的屏上标度与 preempt 用的是绝对值（不再对第一个物件归一化），所以标度现在进入屏上位置。
// 因此文件里既有比值断言（SV / BPM 之间的比），也有绝对值断言（`scrollPxPerMs / TAIKO_BASE_SCROLL_PX_PER_MS` = 官方 Multiplier，见 18h 两条）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { convertTaikoBeatmap, TAIKO_BASE_SCROLL_PX_PER_MS } from './convert.ts'

/** 官方 `MultiplierControlPoint.Multiplier`；`baseBeatLength` 取 taiko 的默认值 1000。 */
function officialMultiplier(sliderMultiplier: number, scrollSpeed: number, beatLength: number): number {
  return (sliderMultiplier * scrollSpeed * 1000) / beatLength
}

/** 官方 `EffectControlPoint.ScrollSpeedBindable` 的上下限（`EffectControlPoint.cs:22-26`）。 */
const OFFICIAL_SCROLL_SPEED_MIN = 0.01
const OFFICIAL_SCROLL_SPEED_MAX = 10

function officialScrollSpeed(scrollSpeed: number): number {
  return Math.min(OFFICIAL_SCROLL_SPEED_MAX, Math.max(OFFICIAL_SCROLL_SPEED_MIN, scrollSpeed))
}

/** 两侧浮点路径不同（官方 `SM×sv×1000`，本仓 `SM×100×sv`），比值按相对 1e-12 比对，不做逐位相等。 */
function assertRatio(actual: number, expected: number, message: string): void {
  const tolerance = 1e-12 * Math.abs(expected)
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}：实得 ${actual}，期望 ${expected}`)
}

/**
 * 一段红线 + 若干绿线的 taiko 谱面。`sections` 的 `sv` 是绿线 SV，按官方 `100 / −beatLength` 编码成
 * `[TimingPoints]` 的负数拍长；`hitTimes` 是打击音符时刻。
 */
function taikoBeatmap(options: {
  redBeatLength: number
  sections: readonly { readonly time: number; readonly sv: number }[]
  readonly hitTimes: readonly number[]
  readonly sliderMultiplier?: number
}): ReturnType<typeof parseBeatmap> {
  const sliderMultiplier = options.sliderMultiplier ?? 1.4
  const timingLines = [
    `0,${options.redBeatLength},4,1,0,100,1,0`,
    ...options.sections.map((s) => `${s.time},${-100 / s.sv},4,1,0,100,0,0`),
  ]
  const hitLines = options.hitTimes.map((t) => `256,192,${t},1,0,0:0:0:0:`)
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 1
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:${sliderMultiplier}
SliderTickRate:1

[TimingPoints]
${timingLines.join('\n')}

[HitObjects]
${hitLines.join('\n')}
`,
    { onWarning: () => {} },
  )
}

/** `convertTaikoBeatmap` 的结果里，时刻为 `time` 的那个打击音符的 scrollPxPerMs。 */
function scrollSpeedAt(beatmap: ReturnType<typeof parseBeatmap>, time: number): number {
  const converted = convertTaikoBeatmap(beatmap)
  const object = converted.objects.find((o) => o.time === time)
  assert.ok(object, `转谱结果里应有 time=${time} 的物件`)
  return object.scrollPxPerMs
}

const RED_BEAT_LENGTH = 500

test('18f：SV 0.5 / 1 / 2 三段的滚速比值是 0.5 / 1 / 2（官方 Multiplier 的比值）', () => {
  const beatmap = taikoBeatmap({
    redBeatLength: RED_BEAT_LENGTH,
    // 绿线在 10000 换成 0.5、在 20000 换成 2；0..10000 段是 SV 1。
    sections: [
      { time: 10000, sv: 0.5 },
      { time: 20000, sv: 2 },
    ],
    hitTimes: [5000, 15000, 25000],
  })
  const sm = beatmap.difficulty.sliderMultiplier

  const sv1 = scrollSpeedAt(beatmap, 5000)
  const svHalf = scrollSpeedAt(beatmap, 15000)
  const svDouble = scrollSpeedAt(beatmap, 25000)

  // 期望比值由官方公式算出：同一拍长下 Multiplier 正比于 ScrollSpeed。
  const expectedHalf = officialMultiplier(sm, 0.5, RED_BEAT_LENGTH) / officialMultiplier(sm, 1, RED_BEAT_LENGTH)
  const expectedDouble = officialMultiplier(sm, 2, RED_BEAT_LENGTH) / officialMultiplier(sm, 1, RED_BEAT_LENGTH)
  assertRatio(expectedHalf, 0.5, '官方公式的 SV 0.5 比值')
  assertRatio(expectedDouble, 2, '官方公式的 SV 2 比值')

  assertRatio(svHalf / sv1, expectedHalf, `SV 0.5 的 s/s(SV1)（旧实现按平方是 0.25）`)
  assertRatio(svDouble / sv1, expectedDouble, `SV 2 的 s/s(SV1)（旧实现按平方是 4）`)
  // 线性 ⇒ 倍数与商对称：SV 0.5 与 SV 2 是两个方向的一半/两倍。
  assertRatio(sv1 / svHalf, 2, 'SV 1 相对 SV 0.5 的比值')
  assertRatio(svDouble / svHalf, 4, 'SV 2 相对 SV 0.5 的比值')
})

test('18f：BPM 翻倍（拍长减半）时滚速翻倍——拍长用时间点的原值，不做精度调整', () => {
  const shared = { sections: [] as const, hitTimes: [1000, 3000] as const }
  const slow = taikoBeatmap({ ...shared, redBeatLength: 500 })
  const fast = taikoBeatmap({ ...shared, redBeatLength: 250 })

  const slowSpeed = scrollSpeedAt(slow, 1000)
  const fastSpeed = scrollSpeedAt(fast, 3000)

  const expected = officialMultiplier(slow.difficulty.sliderMultiplier, 1, 250) / officialMultiplier(slow.difficulty.sliderMultiplier, 1, 500)
  assertRatio(expected, 2, '官方公式的 BPM 翻倍比值')
  assertRatio(fastSpeed / slowSpeed, expected, '拍长 500 → 250 时滚速应翻倍')
})

test('18f：SV 越界按官方 EffectControlPoint.ScrollSpeed 的上下限夹住（0.01 / 10）', () => {
  // 三条越界绿线：0.001（下越界）、20（上越界）、以及恰好落边界上的 0.01 / 10 作对照。
  const beatmap = taikoBeatmap({
    redBeatLength: RED_BEAT_LENGTH,
    sections: [
      { time: 10000, sv: 0.001 },
      { time: 20000, sv: 0.01 },
      { time: 30000, sv: 10 },
      { time: 40000, sv: 20 },
    ],
    hitTimes: [5000, 15000, 25000, 35000, 45000],
  })

  const sv1 = scrollSpeedAt(beatmap, 5000)
  const belowMin = scrollSpeedAt(beatmap, 15000)
  const atMin = scrollSpeedAt(beatmap, 25000)
  const atMax = scrollSpeedAt(beatmap, 35000)
  const aboveMax = scrollSpeedAt(beatmap, 45000)

  // 越界值被夹到边界：与恰在边界上的那条逐位相同（同一个 sv 进同一条公式）。
  assert.equal(belowMin, atMin, 'SV 0.001 应被夹到 0.01（与 SV 0.01 的滚速逐位相同）')
  assert.equal(aboveMax, atMax, 'SV 20 应被夹到 10（与 SV 10 的滚速逐位相同）')

  // 边界值本身来自官方公式：夹紧后的 ScrollSpeed 代进 Multiplier，比值等于 0.01 与 10。
  const sm = beatmap.difficulty.sliderMultiplier
  const minRatio = officialMultiplier(sm, officialScrollSpeed(0.001), RED_BEAT_LENGTH) / officialMultiplier(sm, 1, RED_BEAT_LENGTH)
  const maxRatio = officialMultiplier(sm, officialScrollSpeed(20), RED_BEAT_LENGTH) / officialMultiplier(sm, 1, RED_BEAT_LENGTH)
  assertRatio(minRatio, OFFICIAL_SCROLL_SPEED_MIN, '官方下限夹紧后的比值')
  assertRatio(maxRatio, OFFICIAL_SCROLL_SPEED_MAX, '官方上限夹紧后的比值')
  assertRatio(belowMin / sv1, minRatio, 'SV 0.001 的 s/s(SV1)')
  assertRatio(aboveMax / sv1, maxRatio, 'SV 20 的 s/s(SV1)')
})

test('18f：SV 同在界内时不做任何夹紧（0.5 / 1 / 2 与公式一致）', () => {
  const beatmap = taikoBeatmap({
    redBeatLength: RED_BEAT_LENGTH,
    sections: [
      { time: 10000, sv: 0.5 },
      { time: 20000, sv: 2 },
    ],
    hitTimes: [5000, 15000, 25000],
  })
  const sm = beatmap.difficulty.sliderMultiplier
  const official1 = officialMultiplier(sm, 1, RED_BEAT_LENGTH)
  const sv1 = scrollSpeedAt(beatmap, 5000)
  for (const [time, sv] of [
    [15000, 0.5],
    [25000, 2],
  ] as const) {
    assertRatio(scrollSpeedAt(beatmap, time) / sv1, officialMultiplier(sm, sv, RED_BEAT_LENGTH) / official1, `SV ${sv} @ ${time} ms`)
  }
})


// 18h（D258）：绝对标度。渲染器的屏上标度不再对第一个物件归一化，所以物件上的 `scrollPxPerMs` 必须是官方 Multiplier 的 `× TAIKO_BASE_SCROLL_PX_PER_MS`（= × 0.1）。
// 比值断言（上面几条）测不出「整体乘一个常数」的错，这里用官方绝对值逐个比。期望值由 `officialMultiplier` 算出，不手抄。
test('18h：物件的 scrollPxPerMs / TAIKO_BASE_SCROLL_PX_PER_MS 就是官方 Multiplier（绝对值，不只是比值）', () => {
  const beatmap = taikoBeatmap({
    redBeatLength: RED_BEAT_LENGTH,
    sections: [
      { time: 10000, sv: 0.5 },
      { time: 20000, sv: 2 },
    ],
    hitTimes: [5000, 15000, 25000],
  })
  const sm = beatmap.difficulty.sliderMultiplier
  for (const [time, sv] of [
    [5000, 1],
    [15000, 0.5],
    [25000, 2],
  ] as const) {
    const multiplier = scrollSpeedAt(beatmap, time) / TAIKO_BASE_SCROLL_PX_PER_MS
    assertRatio(multiplier, officialMultiplier(sm, sv, RED_BEAT_LENGTH), `SV ${sv} @ ${time} ms 的官方 Multiplier（绝对值）`)
  }
})

test('18h：18f 夹具（SM 1.4、拍长 500、首物件 SV 0.5）的首物件官方 Multiplier = 1.4，本仓 scrollPxPerMs = 0.14', () => {
  const beatmap = taikoBeatmap({ redBeatLength: RED_BEAT_LENGTH, sections: [{ time: 0, sv: 0.5 }], hitTimes: [1000] })
  const speed = scrollSpeedAt(beatmap, 1000)
  assertRatio(speed / TAIKO_BASE_SCROLL_PX_PER_MS, 1.4, '官方 Multiplier = 1.4 × 0.5 × 1000 / 500')
  assertRatio(speed, 0.14, '本仓 scrollPxPerMs = 1.4 × 0.1')
})
