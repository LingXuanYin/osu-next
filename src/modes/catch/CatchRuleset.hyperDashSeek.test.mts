// 19i 段 C1b（D398）：seek 之后的超级冲刺状态与过渡起点。
// 病根：超冲收位（`Catcher.Update()` 的越界吸附，官方 `osu.Game.Rulesets.Catch/UI/Catcher.cs:360-364`）调的
// `SetHyperDashState()` 是清除，不是判定，不进判定栈。`seekTo(t)` 落在「开始冲刺的判定」与「收位」之间时，
// 判定栈的 `undo()` 复原不了收位之后被清掉的字段，真实字段与直播不一致。
//
// seam 只取 `CatchRuleset` 的公开接口（loadBeatmap / advance / applyInput / seekTo / catcherX /
// isHyperDashing / hyperDashTransitionStartMs / hyperDashTransitionStartFraction）。期望值的出处写在每条用例里。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from './CatchRuleset.ts'

function catchBeatmap(hitObjectsBlock: string): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v128

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

// 探针夹具（段 C1 的读数，见 `.scratch/rebuild/lane-reports-2026-10-01/19i-evidence/segC1/probe-overshoot-seek.txt`）：S（x=256，t=1000，超级）；N（x=316，t=1010）是 S 的冲刺目标。
// 几何出处：S 的候选目标是 N，`timeToNext` = 10 − 1000/60/4，距离 |316−256| − 53.375，`distanceToHyper < 0`，见
// `CatchRuleset.hyperDashSameFrame.test.mts` 夹具 A 的推导。
const PROBE_FIXTURE = ['256,200,1000,1,0,0:0:0:0:', '316,200,1010,1,0,0:0:0:0:']

// 1000 开始冲刺（官方 `Catcher.cs:308`，过渡起点 1000）。按住右移，冲刺速度 = 0.5 × 60 = 30 px/ms（`Catcher.cs:81`）：
// 1001 X=286，1002 X=316（恰好到达，越界条件 `target < X` 为假，仍在冲刺），1003 越过目标，越界收位吸附到 316 并清除
// （`Catcher.cs:360-364`，过渡起点改为 1003）。
//
// 过渡分数：清除那一刻（1003）的渐变进度。起点分数 0（第一次切换，官方 `Catcher.cs:333-335` 从白色起播），
// 目标 1（切换前是冲刺中），时长 180 ms，缓动 OutQuint（官方 `runHyperDashStateTransition` 的 `FadeColour(…, 180, Easing.OutQuint)`）。
const OUT_QUINT_AT_3_MS = 1 - (1 - 3 / 180) ** 5

function snapshot(ruleset: CatchRuleset): { x: number; hyper: boolean; start: number | null; fraction: number } {
  return {
    x: ruleset.catcherX,
    hyper: ruleset.isHyperDashing,
    start: ruleset.hyperDashTransitionStartMs,
    fraction: ruleset.hyperDashTransitionStartFraction,
  }
}

function assertFractionNear(actual: number, expected: number, message: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-12, `${message}：实际 ${actual}，期望 ${expected}`)
}

test('D398 探针夹具：直播越过收位之后 seekTo(1001)，冲刺状态与接盘位置与直播 1001 一致；前进到 1002 也一致', () => {
  // 直播读数：1001 {x 286，冲刺中}；1002 {x 316，冲刺中}；1003 {x 316，已清除}（收位，官方 Catcher.cs:360-364）。
  // 收位那次清除发生在 1003，所以 seekTo(1001) 时冲刺应仍在，与 1001 的直播读数一致。
  // 再 advance(1002)：冲刺速度仍是 30 px/ms，接盘到 316（与直播一致）。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(PROBE_FIXTURE.join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 286, hyper: true }, '直播 1001')
  ruleset.advance(1002)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 316, hyper: true }, '直播 1002：恰好到达，仍在冲刺')
  ruleset.advance(1003)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 316, hyper: false }, '直播 1003：越界收位')

  ruleset.advance(1010)
  ruleset.seekTo(1001)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 286, hyper: true }, 'seekTo(1001) 应与直播 1001 一致')
  ruleset.advance(1002)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 316, hyper: true }, 'seekTo(1001) 之后 advance(1002) 应与直播 1002 一致')
  ruleset.advance(1003)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 316, hyper: false }, 'seekTo(1001) 之后 advance(1003) 应与直播 1003 一致')
})

test('D398 过渡起点：seekTo(1001) 之后与直播 1001 一致（起点 1000、分数 0）；越过收位后与直播一致（起点 1003、分数 OutQuint(3/180)）', () => {
  // 直播：1000 开始冲刺，过渡起点 1000，首次切换的起点分数 0（官方 Catcher.cs:333-335 从白色起播）。
  // 1003 清除，过渡起点改为 1003，起点分数 = 以 1000 为起点、目标 1、时长 180 ms、OutQuint 在 1003 处的值。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(PROBE_FIXTURE.join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  assert.deepEqual({ start: ruleset.hyperDashTransitionStartMs, fraction: ruleset.hyperDashTransitionStartFraction }, { start: 1000, fraction: 0 }, '直播 1001 的过渡起点')
  ruleset.advance(1002)
  ruleset.advance(1003)
  assert.equal(ruleset.hyperDashTransitionStartMs, 1003, '直播 1003 清除，过渡起点应为 1003')
  assertFractionNear(ruleset.hyperDashTransitionStartFraction, OUT_QUINT_AT_3_MS, '直播 1003 的过渡起点分数')

  ruleset.advance(1010)
  ruleset.seekTo(1001)
  assert.deepEqual({ start: ruleset.hyperDashTransitionStartMs, fraction: ruleset.hyperDashTransitionStartFraction }, { start: 1000, fraction: 0 }, 'seekTo(1001) 的过渡起点应与直播 1001 一致')
  ruleset.advance(1002)
  ruleset.advance(1003)
  assert.equal(ruleset.hyperDashTransitionStartMs, 1003, 'seekTo(1001) 之后越过收位，过渡起点应为 1003')
  assertFractionNear(ruleset.hyperDashTransitionStartFraction, OUT_QUINT_AT_3_MS, 'seekTo(1001) 之后越过收位的过渡起点分数')
})

test('D398 收位之前的最后一帧：直播过 1010 之后 seekTo(1002)，冲刺仍在、接盘在 316（与直播 1002 一致）', () => {
  // 直播读数：1002 {x 316，冲刺中，过渡起点 1000，分数 0}。N（1010）在收位之后判定，它的撤销快照是收位之后的「已清除」，
  // 所以基线的 seekTo(1002) 会把冲刺恢复成清除态。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(PROBE_FIXTURE.join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  ruleset.advance(1002)
  const live1002 = snapshot(ruleset)
  assert.deepEqual({ x: live1002.x, hyper: live1002.hyper, start: live1002.start, fraction: live1002.fraction }, { x: 316, hyper: true, start: 1000, fraction: 0 }, '直播 1002')

  ruleset.advance(1003)
  ruleset.advance(1010)
  ruleset.seekTo(1002)
  const seek1002 = snapshot(ruleset)
  assert.deepEqual({ x: seek1002.x, hyper: seek1002.hyper, start: seek1002.start, fraction: seek1002.fraction }, { x: 316, hyper: true, start: 1000, fraction: 0 }, 'seekTo(1002) 应与直播 1002 一致')
})

test('D398 F0 恰好是收位那一帧：直播过 1010 之后 seekTo(1003)，冲刺已清除、接盘在 316、过渡起点是 1003（与直播 1003 一致）', () => {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(PROBE_FIXTURE.join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  ruleset.advance(1002)
  ruleset.advance(1003)
  const live1003 = snapshot(ruleset)
  assert.deepEqual({ x: live1003.x, hyper: live1003.hyper, start: live1003.start }, { x: 316, hyper: false, start: 1003 }, '直播 1003')
  assertFractionNear(live1003.fraction, OUT_QUINT_AT_3_MS, '直播 1003 的过渡起点分数')

  ruleset.advance(1010)
  ruleset.seekTo(1003)
  const seek1003 = snapshot(ruleset)
  assert.deepEqual({ x: seek1003.x, hyper: seek1003.hyper, start: seek1003.start }, { x: 316, hyper: false, start: 1003 }, 'seekTo(1003) 应与直播 1003 一致')
  assertFractionNear(seek1003.fraction, OUT_QUINT_AT_3_MS, 'seekTo(1003) 的过渡起点分数')
})
