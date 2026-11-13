// 51 R1（P1-39）：taiko 小节线走官方 `BarLineGenerator`（`osu.Game/Rulesets/Objects/BarLineGenerator.cs:24-97`，
// `DrawableTaikoRuleset.cs:59` 对转换后的 taiko 谱面调用）。期望值按官方算法手推成字面量：
//   - 起点 = 红线时刻；红线不晚于 generationStartTime = min(0, 第一个物件) 时，对齐到它之后的第一条（:51-62）；
//   - omitFirstBarLine 只把起点推后一小节，计数 currentBeat 仍从 0 起，所以推后的那条是大节线（:64-67、:69-89）；
//   - 最后一段的终点 = 1 + 最后一个物件的结束时刻 + 一小节，含端点（`Precision.AlmostBigger`，:30、:46、:69）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { convertTaikoBeatmap } from './convert.ts'

function taikoBeatmap(timingLine: string, hitTimes: readonly number[]) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 1

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${timingLine}

[HitObjects]
${hitTimes.map((t) => `256,192,${t},1,0,0:0:0:0:`).join('\n')}
`,
    { onWarning: () => {} },
  )
}

const bars = (beatmap: ReturnType<typeof parseBeatmap>) => convertTaikoBeatmap(beatmap).barLines.map((b) => ({ time: b.time, major: b.major }))

test('小节线：省略首条的红线，推后的那条是大节线；最后一个物件之后再多画到 1 + 末物件 + 一小节（含端点）', () => {
  // 红线 1000，拍长 500，4/4 ⇒ 一小节 2000；效果位 8 = 省略首条。物件到 9000 ⇒ 终点 9001 + 2000 = 11001。
  const beatmap = taikoBeatmap('1000,500,4,1,0,100,1,8', [1000, 5000, 9000])
  assert.deepEqual(bars(beatmap), [
    { time: 3000, major: true },
    { time: 5000, major: false },
    { time: 7000, major: false },
    { time: 9000, major: false },
    { time: 11000, major: true },
  ])
})

test('小节线：红线早于 0 时从 min(0, 第一个物件) 之后对齐的第一条开始，那一条是大节线', () => {
  // 红线 −3000，一小节 2000；第一个物件 1000 ⇒ generationStartTime = 0，barCount = ⌈3000 / 2000⌉ = 2 ⇒ 起点 1000。
  // 物件到 4000 ⇒ 终点 4001 + 2000 = 6001。
  const beatmap = taikoBeatmap('-3000,500,4,1,0,100,1,0', [1000, 4000])
  assert.deepEqual(bars(beatmap), [
    { time: 1000, major: true },
    { time: 3000, major: false },
    { time: 5000, major: false },
  ])
})
