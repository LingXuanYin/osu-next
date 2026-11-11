// 22g：Spun Out（SO）在 OsuRuleset 里的行为。官方 `OsuModSpunOut.cs:26-54`：
//   转盘不再处理玩家输入（`HandleUserInput = false`，`:30`）、转盘时间窗内一直在转（`Tracking = IsSpinnableTime`，`:39`）、
//   转速 = 1.01 × SpinsRequired / Duration 圈每毫秒（`:50-52`），所以整段转盘累计的旋转量恒为 1.01 × SpinsRequired × 360°，
//   转够 ⇒ Great，每圈一个 tick（与手转同一条路径）。
// 期望值手写：圈数从 `spinsRequired` 与 1.01 这个官方常数推出，不用被测代码的内部量反推。
//
// 接缝：`ModeRuleset` 的 `loadBeatmap(beatmap, { mods })` → `advance` / `applyInput` → `spinnerStates`、`getScoreState`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { OsuRuleset } from './OsuRuleset.ts'

const MAP = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
256,192,1000,12,0,3000,0:0:0:0:
`

function load(mods: readonly string[]): OsuRuleset {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }), { mods })
  return ruleset
}

test('SO：完全没有输入，转盘照样转够——Great；前 SpinsRequired 个 tick 命中（每整圈一个），多出来的不命中（总共只转 1.01 × SpinsRequired 圈）', () => {
  const ruleset = load(['SO'])
  const spinner = ruleset.spinnerStates[0]!
  assert.ok(spinner.spinsRequired > 0)
  for (let t = 0; t <= spinner.endTime + 20; t += 16) ruleset.advance(t)
  assert.equal(spinner.judged, true)
  assert.equal(spinner.result, HitResult.Great)
  assert.equal(spinner.completedFullSpins, spinner.spinsRequired)
  // 官方 `DrawableSpinner.updateBonusScore`：每整圈命中一个 tick；转盘结束时没命中的 tick 判 IgnoreMiss（`DrawableSpinner.cs:257-259`）。
  assert.ok(spinner.ticks.length > spinner.spinsRequired)
  spinner.ticks.forEach((t, i) => {
    if (i < spinner.spinsRequired) assert.notEqual(t.result, HitResult.IgnoreMiss, `第 ${i + 1} 个 tick 应命中`)
    else assert.equal(t.result, HitResult.IgnoreMiss, `第 ${i + 1} 个 tick 不应命中`)
  })
})

test('对照：没开 SO、没有输入 ⇒ Miss（SO 才是转盘自己转的原因）', () => {
  const ruleset = load([])
  const spinner = ruleset.spinnerStates[0]!
  for (let t = 0; t <= spinner.endTime + 20; t += 16) ruleset.advance(t)
  assert.equal(spinner.result, HitResult.Miss)
  assert.equal(spinner.totalRotationDeg, 0)
})

test('SO：旋转量只由时间决定——一帧跳到转盘结束也转够（与帧率无关）', () => {
  const ruleset = load(['SO'])
  const spinner = ruleset.spinnerStates[0]!
  ruleset.advance(spinner.endTime + 20)
  assert.equal(spinner.result, HitResult.Great)
})

test('SO：转到一半时累计旋转量 = 1.01 × SpinsRequired × 360° × 已过比例（官方 OsuModSpunOut.cs:50-52）', () => {
  const ruleset = load(['SO'])
  const spinner = ruleset.spinnerStates[0]!
  const duration = spinner.endTime - spinner.startTime
  ruleset.advance(spinner.startTime + duration / 2)
  const expected = 1.01 * spinner.spinsRequired * 360 * 0.5
  assert.ok(Math.abs(spinner.totalRotationDeg - expected) < 1, `期望约 ${expected}°，实际 ${spinner.totalRotationDeg}°`)
})

test('SO：转盘开始之前不转（Tracking = IsSpinnableTime）', () => {
  const ruleset = load(['SO'])
  const spinner = ruleset.spinnerStates[0]!
  ruleset.advance(spinner.startTime - 1)
  assert.equal(spinner.totalRotationDeg, 0)
})

test('SO：玩家自己的旋转不再计入（HandleUserInput = false）——总量仍是 1.01 × SpinsRequired 圈，不是再加上手转的圈数', () => {
  const ruleset = load(['SO'])
  const spinner = ruleset.spinnerStates[0]!
  // 玩家在转盘上再手转 10 圈（每步 20°、8 ms）。
  for (let i = 0; i <= 180; i++) {
    const a = (i * 20 * Math.PI) / 180
    const t = spinner.startTime + i * 8
    ruleset.applyInput({ kind: i === 0 ? 'down' : 'move', x: spinner.x + 50 * Math.sin(a), y: spinner.y - 50 * Math.cos(a), timeMs: t })
    ruleset.advance(t)
  }
  ruleset.advance(spinner.endTime + 20)
  const expected = 1.01 * spinner.spinsRequired * 360
  assert.ok(Math.abs(spinner.totalRotationDeg - expected) < 360, `期望约 ${expected}°（自转），实际 ${spinner.totalRotationDeg}°`)
})
