// 19i 段 C1（D395）：同一帧的超级冲刺守卫。官方 `Catcher.OnNewResult` 的守卫 `lastHyperDashStartTime != Time.Current`
// （`osu.Game.Rulesets.Catch/UI/Catcher.cs:243-259`，`:297` 清除写 null，`:308` 开始写 `Time.Current`）。
//
// seam 只取 `CatchRuleset` 的公开接口（loadBeatmap / advance / applyInput / seekTo / objectStates / catcherX / isHyperDashing）。
// 「同一帧」在本仓 = 同一次 `advance(trackTimeMs)` 调用（`judge()` 里 `judgedAtMs = trackTimeMs`，见 `CatchRuleset.ts` judge() 头注释）。
//
// 夹具的几何（都由本仓 `convert.ts` 的 `computeHyperDashTargets` 产生，它与官方 `CatchBeatmapProcessor.cs:218-252` 同式）：
//   - 半宽：候选判定用 `catcherPlateHalfWidth(5)` = 53.375（`geometry.ts:63-65`）；接盘判定用 `catchHalfWidth(5)` = 42.7。
//   - 候选 = 数组里的下一个 fruit/droplet；同一时刻的两个物件按写入顺序排（`convert.ts:628`，稳定排序）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'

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

// 夹具 A（超级在前）：S（x=256，t=1000，超级）写在前，N（x=316，t=1000，普通）写在后。
// 候选：S 的下一个是 N，timeToNext = 0 − 1000/60/4 = −4.1667，距离 |316−256| − 53.375 = 6.625，
// distanceToHyper = −4.1667 − 6.625 < 0 ⇒ S.hyperDashTarget = {x: 316, time: 1000}。N 的下一个不存在，无目标。
// N 距接盘 60 > 42.7，漏接。
const SUPER_FIRST = ['256,200,1000,1,0,0:0:0:0:', '316,200,1000,1,0,0:0:0:0:']

// 夹具 B（普通在前）：N（x=256，t=1000，普通）、S（x=256，t=1000，超级）、F（x=400，t=1010）。
// N 的下一个是 S，距离 0 ⇒ distanceToHyper = −4.1667 + 53.375 > 0，N 无目标。
// S 的下一个是 F：timeToNext = 10 − 4.1667，距离 |400−256| − 53.375 = 90.625，distanceToHyper < 0 ⇒ S.hyperDashTarget = F(400)。
const NORMAL_FIRST = ['256,200,1000,1,0,0:0:0:0:', '256,200,1000,1,0,0:0:0:0:', '400,200,1010,1,0,0:0:0:0:']

test('D395 同一帧，超级水果在前、普通水果在后：超级冲刺不被后判的普通水果清掉（官方 Catcher.cs:243-259）', () => {
  // 官方推导：
  //   S 接住（canCatch，X=256）：timeDifference = 1000 − 1000 = 0；velocity = 60 / Math.Max(1.0, 0 − 1000/60) = 60；
  //     SetHyperDashState(60 / BASE_DASH_SPEED(1.0) = 60, 316)（Catcher.cs:249-255），lastHyperDashStartTime = Time.Current（:308）。
  //   N 同一帧后判：Catcher.cs:247 `lastHyperDashStartTime != Time.Current` 为假，整段跳过，:258 的清除不执行。
  //     N 漏接，漏接同样走 :258 的清除分支（`result.IsHit` 为假），所以守卫必须挡住它，不能靠 N 命中来绕开。
  //   冲刺时右键按住：Speed = BASE_WALK_SPEED(0.5) × 60 = 30 px/ms（Catcher.cs:81）。
  //     1000→1001：X = 256 + 30 = 286；1001→1002：X = 316（恰好到达，越界条件 `target < X` 为假，仍在冲刺）；
  //     1002→1003：X = 346 > 316，越界收位吸附到 316 并 SetHyperDashState()（Catcher.cs:360-364）。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(SUPER_FIRST.join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)

  assert.equal(ruleset.objectStates[0]!.result, HitResult.Great, 'S 应被接住')
  assert.equal(ruleset.objectStates[1]!.result, HitResult.Miss, 'N 距接盘 60 px，应漏接')
  assert.equal(ruleset.isHyperDashing, true, '同一帧后判的普通水果不应清除超级冲刺（官方 Catcher.cs:247 守卫）')

  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  assert.equal(ruleset.catcherX, 286, '冲刺第 1 帧：256 + 30 × 1，应为官方 float 值')
  ruleset.advance(1002)
  assert.equal(ruleset.catcherX, 316, '冲刺第 2 帧：恰好到达超级水果的目标')
  assert.equal(ruleset.isHyperDashing, true, '恰好到达时越界条件为假，冲刺仍在进行（官方 Catcher.cs:360）')
  ruleset.advance(1003)
  assert.equal(ruleset.catcherX, 316, '第 3 帧越过目标，越界收位应吸附到超级水果的目标')
  assert.equal(ruleset.isHyperDashing, false, '吸附那一帧冲刺结束（官方 Catcher.cs:364 SetHyperDashState()）')
})

test('D395 同一帧，普通水果在前、超级水果在后：超级冲刺照超级水果的目标走（守卫不挡后判的超级水果）', () => {
  // 官方推导：
  //   N 先判（X=256，接住）：N 没有 HyperDashTarget，走 :258 清除；lastHyperDashStartTime 置 null。
  //   S 后判：null != Time.Current，进入 :249-255，target = F(400)。
  //     velocity = (400 − 256) / Math.Max(1.0, 10 − 1000/60) = 144 / 1 = 144；modifier = 144。
  //   冲刺时右键按住：Speed = 0.5 × 144 = 72 px/ms。
  //     1000→1001：X = 328；1001→1002：X = 400（恰好到达，仍在冲刺）；1002→1003：X = 472 > 400，吸附到 400 并结束冲刺。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(NORMAL_FIRST.join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)

  assert.equal(ruleset.objectStates[0]!.result, HitResult.Great, 'N 应被接住')
  assert.equal(ruleset.objectStates[1]!.result, HitResult.Great, 'S 应被接住')
  assert.equal(ruleset.isHyperDashing, true, '后判的超级水果应开始冲刺（官方 Catcher.cs:249-255）')

  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  assert.equal(ruleset.catcherX, 328, '冲刺第 1 帧：256 + 72 × 1')
  ruleset.advance(1002)
  assert.equal(ruleset.catcherX, 400, '冲刺第 2 帧：恰好到达超级水果的目标 F')
  ruleset.advance(1003)
  assert.equal(ruleset.catcherX, 400, '第 3 帧越过目标，越界收位吸附到 F')
  assert.equal(ruleset.isHyperDashing, false, '吸附那一帧冲刺结束')
})

test('D395 越过同一帧再回退到帧前：超级冲刺状态与直播一致（守卫随判定栈 undo 复原）', () => {
  // 直播过帧：advance(1000) 判定 S、N，冲刺开始，守卫为 1000；按住右移后 1001 时 X = 286，1002 时 X = 316（恰好到达，未越界，
  // 守卫仍为 1000）。
  // 回退到 999：S、N 的判定都被 popAbove 撤销（judgedAtMs = 1000 > 999），守卫应复原为撤销前的 null。
  // 接盘在 999 时静止在 256（没有按键，判定也已撤销），不冲刺。
  // 再直播：advance(1000) 应重新开始冲刺（守卫为 null，即官方 :247 为真）。
  // 若 undo 不复原守卫，守卫仍是 1000，advance(1000) 时 S 被守卫跳过，冲刺不开始。
  // 注意：回退不跨过 1003 的越界收位（它的清除不进判定栈，见 resync 那条测试末尾的说明）。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(SUPER_FIRST.join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  ruleset.advance(1002)
  assert.equal(ruleset.catcherX, 316, '直播过帧后接盘应到达超级水果的目标')
  assert.equal(ruleset.isHyperDashing, true, '直播过帧后仍在冲刺')

  ruleset.seekTo(999)
  assert.equal(ruleset.catcherX, 256, '回退到帧前，接盘应回到 256（没有按键，判定也已撤销）')
  assert.equal(ruleset.isHyperDashing, false, '回退到帧前，冲刺状态应撤销')

  ruleset.advance(1000)
  assert.equal(ruleset.isHyperDashing, true, '重新直播过这一帧，超级冲刺应与直播一致地开始（守卫已复原为 null）')
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  assert.equal(ruleset.catcherX, 286, '重新直播的第 1 帧，应与第一次直播一致')
  ruleset.advance(1002)
  assert.equal(ruleset.catcherX, 316, '重新直播的第 2 帧，应与第一次直播一致')
  ruleset.advance(1003)
  assert.equal(ruleset.catcherX, 316, '重新直播越过目标，应与第一次直播一致')
  assert.equal(ruleset.isHyperDashing, false, '重新直播吸附后冲刺结束')
})

test('D395 越过同一帧再回退到帧后：重放出的超级冲刺位置与直播一致（resync 带守卫）', () => {
  // 直播过帧：advance(1000) 判定 S、N；按住右移后 1001 时 X = 286，1002 时 X = 316（恰好到达，越界条件为假，仍在冲刺）。
  // 回退到 1001：判定都保留（judgedAtMs = 1000 ≤ 1001），resync 从头重放事件表：
  // S 开始冲刺（target 316），N 在同一帧被守卫跳过，冲刺保持；1000→1001 的位移 30 ⇒ X = 286。
  // 若重放不带守卫，N 会清掉重放里的冲刺，1000→1001 只走 0.5 ⇒ X = 256.5。
  // 这条只验守卫，所以停在 1001，不跨过 1003 的越界收位。越界收位的 SetHyperDashState()（Catcher.cs:364）不进判定栈，判定栈的 undo() 撤不掉它，
  // 这一点已由 D398 修掉：seek 时超级冲刺的各字段（含收位）由 `resyncCatcherPosition` 的重放写回真实字段。跨过收位的 seek 由
  // `CatchRuleset.hyperDashSeek.test.mts` 守着。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(SUPER_FIRST.join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  ruleset.advance(1002)
  assert.equal(ruleset.catcherX, 316, '直播到 1002：恰好到达超级水果的目标')
  assert.equal(ruleset.isHyperDashing, true, '直播到 1002：仍在冲刺')

  ruleset.seekTo(1001)
  assert.equal(ruleset.catcherX, 286, 'seekTo(1001) 的接盘位置应与直播到 1001 逐位相等（重放带守卫）')
  assert.equal(ruleset.isHyperDashing, true, 'seekTo(1001) 的冲刺状态应与直播到 1001 一致')
})
