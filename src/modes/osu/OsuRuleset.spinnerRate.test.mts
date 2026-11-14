// 47v：osu! 转盘的手转增量乘游玩速率。官方 pinned-b11b274d：
//   - `osu.Game.Rulesets.Osu/Skinning/Default/SpinnerRotationTracker.cs:106-107`：`AddRotation` 先把增量乘 |GetTrueGameplayRate()|，
//     再同时进 `currentRotation`（视觉旋转）与 `Result.History.ReportDelta`（整圈数 / tick / bonus 的累加器，`:109-110`）。
//   - `osu.Game/Screens/Play/GameplayClockExtensions.cs:14-23`：真实游玩速率 = 时钟方向的符号 × mod 的 AggregateFrequency × AggregateTempo，
//     不含用户的回放倍速。
//   - `DrawableSpinner.cs:328`：RPM 用同一份 `Result.TotalRotation` 算，所以读数跟着速率变。
//   - SO（`OsuModSpunOut.cs:46-52`）先按墙钟时间（谱面时间 ÷ 时钟速率）算，`AddRotation` 再乘回速率，整段累计恒为 1.01 × SpinsRequired 圈。
// 期望值手写：轨迹每步 +20°、共 90 步 = 1800°（5 整圈），DT 1.5 倍 = 2700°（7 整圈余 180°），HT 0.75 倍 = 1350°（3 整圈余 270°）。
//
// 接缝：`ModeRuleset` 的 `loadBeatmap(beatmap, { mods })` → `setGameplayRate`（`Gameplay.svelte` 每帧推入的 mod 速率）→
// `applyInput` / `advance` → `spinnerStates`。用户的回放倍速只进 `AudioClock.setUserRate`，到不了 ruleset，所以在这个接缝上它只表现为
// 每一帧推进的谱面时间更长（外层步长加倍），回放帧本身不变。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import { OsuRuleset, type OsuInputEvent } from './OsuRuleset.ts'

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

const STEP_DEG = 20
const STEPS = 90
const STEP_MS = 10

function load(mods: readonly string[], rate: number): OsuRuleset {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }), { mods })
  // `loadBeatmap` 把外部速率复位成 1；`Gameplay.svelte` 的 `primeGameplayRate` 在装配之后推入 mod 速率。
  ruleset.setGameplayRate(rate)
  return ruleset
}

/** 顺时针每步 +20°（`angleDeg = -atan2(dx, dy)`，光标从正上方起绕圆心走），第 0 步按下，之后都是移动。 */
function spinFrames(ruleset: OsuRuleset): Array<{ timeMs: number; action: OsuInputEvent }> {
  const spinner = ruleset.spinnerStates[0]!
  const frames: Array<{ timeMs: number; action: OsuInputEvent }> = []
  for (let i = 0; i <= STEPS; i++) {
    const a = (i * STEP_DEG * Math.PI) / 180
    const timeMs = spinner.startTime + i * STEP_MS
    frames.push({ timeMs, action: { kind: i === 0 ? 'down' : 'move', x: spinner.x + 50 * Math.sin(a), y: spinner.y - 50 * Math.cos(a), timeMs } })
  }
  return frames
}

/** 每个光标采样一帧：先输入、再推进到这一刻（现场游玩的形状）。 */
function spinLive(ruleset: OsuRuleset): void {
  for (const f of spinFrames(ruleset)) {
    ruleset.applyInput(f.action)
    ruleset.advance(f.timeMs)
  }
}

const near = (actual: number, expected: number, what: string): void => {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${what}：期望 ${expected}，实际 ${actual}`)
}

test('47v：DT（1.5）下同一条光标轨迹的旋转量是无 mod 的 1.5 倍，整圈数从 5 变 7；视觉旋转同样乘 1.5', () => {
  const nomod = load([], 1)
  spinLive(nomod)
  const dt = load(['DT'], 1.5)
  spinLive(dt)
  const a = nomod.spinnerStates[0]!
  const b = dt.spinnerStates[0]!
  assert.equal(b.spinsRequired, a.spinsRequired, 'DT 不改 SpinsRequired（按谱面时长算）')
  near(a.totalRotationDeg, 1800, '无 mod 的 TotalRotation')
  assert.equal(a.completedFullSpins, 5)
  near(b.totalRotationDeg, 2700, 'DT 的 TotalRotation')
  assert.equal(b.completedFullSpins, 7)
  near(a.currentRotationDeg, 1800, '无 mod 的视觉旋转累加器')
  near(b.currentRotationDeg, 2700, 'DT 的视觉旋转累加器')
})

test('47v：HT（0.75）下同一条光标轨迹的旋转量是无 mod 的 0.75 倍，整圈数从 5 变 3', () => {
  const ht = load(['HT'], 0.75)
  spinLive(ht)
  const s = ht.spinnerStates[0]!
  near(s.totalRotationDeg, 1350, 'HT 的 TotalRotation')
  assert.equal(s.completedFullSpins, 3)
  near(s.currentRotationDeg, 1350, 'HT 的视觉旋转累加器')
})

test('47v：RPM 用同一份旋转量算（DrawableSpinner.cs:328）——匀速转时 DT 读数是无 mod 的 1.5 倍', () => {
  // 每 10 ms 转 20° = 2000°/s = 333.33… 转/分；窗口 595 ms 填满之后读数就是这个匀速值乘速率。
  const nomod = load([], 1)
  spinLive(nomod)
  const dt = load(['DT'], 1.5)
  spinLive(dt)
  near(nomod.spinnerStates[0]!.rpm, 2000 * 60 / 360, '无 mod 的 RPM')
  near(dt.spinnerStates[0]!.rpm, 1.5 * 2000 * 60 / 360, 'DT 的 RPM')
})

test('47v：回放时用户倍速 2× 不改变旋转量——ruleset 只收 mod 速率，外层每帧推进两倍谱面时间，旋转量与 1× 相同', () => {
  const runReplay = (outerStepMs: number): number => {
    const ruleset = load(['DT'], 1.5)
    const player = new ReplayPlayer(spinFrames(ruleset), (action) => ruleset.applyInput(action as OsuInputEvent))
    const spinner = ruleset.spinnerStates[0]!
    for (let t = 0; t <= spinner.startTime + STEPS * STEP_MS + 50; t += outerStepMs) player.advanceTo(ruleset, t)
    return spinner.totalRotationDeg
  }
  // 1× 用户倍速：rAF 每帧约推进 16 ms 谱面时间；2×：约 32 ms。两者都只把 DT 的 1.5 推给 ruleset（`Gameplay.svelte` 的 `syncGameplayRate`）。
  near(runReplay(16), 2700, '1× 用户倍速的 TotalRotation')
  near(runReplay(32), 2700, '2× 用户倍速的 TotalRotation')
})

test('47v：SO 在 DT / HT 下整段旋转量仍是 1.01 × SpinsRequired × 360°（合成增量按谱面时间折算，不再乘一次速率）', () => {
  for (const [mods, rate] of [[['SO', 'DT'], 1.5], [['SO', 'HT'], 0.75], [['SO'], 1]] as const) {
    const ruleset = load(mods, rate)
    const spinner = ruleset.spinnerStates[0]!
    for (let t = 0; t <= spinner.endTime + 20; t += 16) ruleset.advance(t)
    near(spinner.totalRotationDeg, 1.01 * spinner.spinsRequired * 360, `${mods.join('+')} 的 TotalRotation`)
    assert.equal(spinner.completedFullSpins, spinner.spinsRequired, `${mods.join('+')} 的整圈数`)
    assert.equal(spinner.result, HitResult.Great, `${mods.join('+')} 的判定`)
  }
})
