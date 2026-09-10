// 22 号票要求的"把官方 CatchBeatmapConversionTest 的夹具接进来做位置回归"——第一次用官方合成
// 夹具核对 19 号票 `convertBeatmapToCatchObjects` 的输出（该函数交付时没有接官方 golden，
// 只有自建断言，见本票报告）。
//
// **只跑 nomod 用例**：HR 用例（`hardrock-*`/`right-bound-hr-offset`）需要 `CatchModHardRock`
// 的位置扰动（`applyHardRockOffset`，见 `catchHardRockOffset.ts` 头注释），而那段算法必须共享
// `convert.ts` 内部同一个 `LegacyRandom` 实例才能复现正确的随机数交织顺序——`convert.ts` 不在
// 本票文件所有权范围内，这批 HR 夹具因此原样复制进来但**不在本文件断言**，留给 leader 接线后
// 直接复用这份夹具（不需要再找一次官方源）。
//
// 容差对齐官方 `ConvertValue.Equals`：`conversion_lenience = 3`（`Precision.AlmostEquals`，
// 用于 StartTime 与 Position），`HyperDash` 精确匹配。
//
// 夹具来源：`osu.Game.Rulesets.Catch.Tests/Resources/Testing/Beatmaps/*.osu`/`*-expected-
// conversion.json`（`pinned-b11b274d`）——ppy 自造的合成测试夹具，MIT，按 CLAUDE.md 可提交
// （**不是** `CatchBeatmapConversionTest.cs` 里那批以谱面 ID 命名的真实社区谱面，那批本文件
// 没有复制）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import { convertBeatmapToCatchObjects } from '../modes/catch/convert.ts'

const LENIENCE = 3

interface ExpectedObject {
  readonly StartTime: number
  readonly Position: number
  readonly HyperDash: boolean
}

interface ExpectedFile {
  readonly Mappings: ReadonlyArray<{ readonly Objects: readonly ExpectedObject[] }>
}

function loadFixtureBeatmap(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./fixtures/catch-conversion/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

function loadExpected(name: string): ExpectedObject[] {
  const text = readFileSync(fileURLToPath(new URL(`./fixtures/catch-conversion/${name}-expected-conversion.json`, import.meta.url)), 'utf8')
  const parsed = JSON.parse(text) as ExpectedFile
  return parsed.Mappings.flatMap((m) => m.Objects)
}

const NOMOD_FIXTURES = [
  'basic',
  'basic-hyperdash',
  'pixel-jump',
  'slider',
  'spinner',
  'spinner-and-circles',
  'spinner-precision',
  'tiny-ticks',
  'v8-tick-distance',
  'high-speed-multiplier-precision',
]

/** 逐个物件比对 StartTime / Position / HyperDash，容差是官方 `conversion_lenience = 3`。 */
function assertMatchesExpected(
  objects: readonly { time: number; x: number; hyperDashTarget: unknown }[],
  expected: readonly { StartTime: number; Position: number; HyperDash: boolean }[],
  name: string,
): void {
  assert.equal(objects.length, expected.length, `物件总数不符：got ${objects.length}, want ${expected.length}`)

  for (let i = 0; i < expected.length; i++) {
    const got = objects[i]!
    const want = expected[i]!
    assert.ok(Math.abs(got.time - want.StartTime) <= LENIENCE, `[${name}][${i}] StartTime got=${got.time} want=${want.StartTime}`)
    assert.ok(Math.abs(got.x - want.Position) <= LENIENCE, `[${name}][${i}] Position got=${got.x} want=${want.Position}`)
    assert.equal(
      got.hyperDashTarget !== null,
      want.HyperDash,
      `[${name}][${i}] HyperDash got=${got.hyperDashTarget !== null} want=${want.HyperDash}`,
    )
  }
}

for (const name of NOMOD_FIXTURES) {
  test(`catch 转换回归（nomod）：${name}`, () => {
    const beatmap = loadFixtureBeatmap(name)
    const expected = loadExpected(name)
    const result = convertBeatmapToCatchObjects(beatmap)
    assertMatchesExpected(result.objects, expected, name)
  })
}

// HR 夹具：`applyHardRockOffset` 已接进 `convert.ts`（leader，wave 2），所以这里**真的比对
// 官方期望值**，不再是"文件能解析"这种存在即通过的弱断言——22 号票正文点名要求过这条：
// 「否则 HR 在 catch 上的位置扰动是『实现了但没有任何数字证明它对』」。
const HR_FIXTURES = ['hardrock-stream', 'hardrock-repeat-slider', 'hardrock-spinner', 'right-bound-hr-offset']

for (const name of HR_FIXTURES) {
  test(`catch 转换回归（HR）：${name}`, () => {
    const beatmap = loadFixtureBeatmap(name)
    const expected = loadExpected(name)
    const { objects } = convertBeatmapToCatchObjects(beatmap, { hardRockOffsets: true })
    assertMatchesExpected(objects, expected, name)
  })
}
