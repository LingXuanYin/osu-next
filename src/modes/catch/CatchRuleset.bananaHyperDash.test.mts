// 19i 段 C1b（D399）：香蕉判定清除超级冲刺。
// 官方规则（`osu.Game.Rulesets.Catch/UI/Catcher.cs` 的 `OnNewResult`，`pinned-b11b274d`）：
//   - 只有两处提前返回：非 palpable 物件（`:212`），TinyDroplet（`:241`）。香蕉是 palpable 物件
//     （`Objects/Banana.cs:17`，`Objects/Drawables/DrawableBanana.cs:13`），所以不提前返回。
//   - 香蕉没有超级冲刺目标：`Beatmaps/CatchBeatmapProcessor.cs:214-216` 只给 Fruit 与非 Tiny 的 Droplet 算目标。
//   - 所以每个香蕉判定，接住或漏接，都走到 `SetHyperDashState()`（`:258`，清除）。守卫 `lastHyperDashStartTime != Time.Current`
//     （`:247`）为假时例外：同一帧已有超级水果开始冲刺，就跳过。
//   - 香蕉漏接不设 Fail（`:229`，动画态不变）。
//
// seam 只取 `CatchRuleset` 的公开接口。夹具里的香蕉由旋转器（`256,192,t,12,0,t2`）产生：第一个香蕉在旋转器起点，
// 时刻 = 起点，间距 = 终点 − 起点（≤100 ms 时）。香蕉的 x 由 `convert.ts` 的 `convertSpinner` 从谱面内的随机数序列取得（确定的）；
// 本文件的夹具里谱面没有滑条，所以第一个香蕉 x=65.55，第二个 x=482.88。下面的用例依赖这两个值（漏接/接住的结果）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { isHit } from '../../scoring/hitResult.ts'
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

function bananaAt(ruleset: CatchRuleset, timeMs: number): (typeof ruleset.objectStates)[number] {
  const found = ruleset.objectStates.find((o) => o.kind === 'banana' && o.time === timeMs)
  assert.ok(found, `谱面里应有 ${timeMs} ms 的香蕉`)
  return found
}

// 超级水果的冲刺几何（候选判定与 `CatchRuleset.hyperDashSameFrame.test.mts` 同式）：S 的下一个 fruit/droplet 是冲刺目标，
// 要求 `timeToNext − 1000/60/4 · … < 距离 − 53.375`，即目标离得远、时间近时才需要冲刺（`convert.ts` 的
// `computeHyperDashTargets`，官方 `CatchBeatmapProcessor.cs:218-252`）。冲刺速度 = 0.5 × 修正系数（`Catcher.cs:81`）。

test('D399 香蕉漏接：超级水果冲刺途中、到达目标之前的香蕉判定清除冲刺（官方 Catcher.cs:258，香蕉无目标、非 TinyDroplet）', () => {
  // S（x=256，t=1000）→ N（x=316，t=1010）。旋转器 1001–1002：香蕉 1001（x=65.55，接盘在 286 时距约 220 px，漏接）与 1002（x=482.88，漏接）。
  // 1000 开始冲刺；按住右移；1001 时 X=286（冲刺速度，段 [1000,1001] 仍在冲刺），然后香蕉 1001 判定，清除冲刺（:258）。
  // 之后 1002 的接盘按步行速度 0.5 前进：X=286.5，不是冲刺的 30。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(['256,200,1000,1,0,0:0:0:0:', '316,200,1010,1,0,0:0:0:0:', '256,192,1001,12,0,1002,0:0:0:0:'].join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)
  assert.equal(ruleset.isHyperDashing, true, '超级水果 1000 开始冲刺')

  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  const banana = bananaAt(ruleset, 1001)
  assert.equal(banana.judgedAtMs, 1001, '香蕉的 judgedAtMs 与水果一样，等于判定它的那次 advance()')
  assert.equal(banana.catchAtMs, 1001, '香蕉的 catchAtMs 与水果一样有值（它是分段点）')
  assert.equal(isHit(banana.result!), false, '香蕉 1001 在 x=65.55 漏接')
  assert.equal(ruleset.catcherX, 286, '香蕉判定之前的段 [1000,1001] 仍是冲刺速度：256 + 30')
  assert.equal(ruleset.isHyperDashing, false, '香蕉 1001 漏接，同样清除冲刺（官方 Catcher.cs:258）')

  ruleset.advance(1002)
  assert.equal(ruleset.catcherX, 286.5, '清除之后按步行速度 0.5 前进，不是冲刺的 30')
  assert.equal(ruleset.isHyperDashing, false, '1002 之后保持清除')
})

test('D399 香蕉接住：同样清除冲刺（官方 Catcher.cs:258，香蕉无目标，接住与漏接走同一支）', () => {
  // 接盘从 256 向左走：688 按下左键，1000 时 X = 256 − 0.5 × 312 = 100。S（x=100，t=1000）被接住（canCatch 在 X=100 时为真），
  // 开始冲刺，目标 N（x=0，t=1045）：速度 = (0−100)/(45−1000/60) ≈ −3.53 ⇒ 修正系数 3.53，冲刺速度 ≈ 1.765 px/ms。
  // 旋转器 1020–1021：香蕉 1020（x=65.55）。1020 时 X ≈ 64.7，在 65.55 的可接范围（半宽 42.7，`catchHalfWidth(5)`）之内，接住。
  // N 在 1045 才判定，所以香蕉 1020 判定时冲刺仍在，接住的香蕉清除冲刺是可观察的。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(['100,200,1000,1,0,0:0:0:0:', '0,200,1045,1,0,0:0:0:0:', '256,192,1020,12,0,1021,0:0:0:0:'].join('\n')))
  ruleset.advance(0)
  ruleset.advance(688)
  ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: 688 })
  ruleset.advance(1000)
  assert.equal(isHit(ruleset.objectStates[0]!.result!), true, '超级水果 S 在 X=100 被接住')
  assert.equal(ruleset.isHyperDashing, true, 'S 1000 开始冲刺（目标在左侧）')

  ruleset.advance(1019)
  assert.equal(ruleset.isHyperDashing, true, '1019 仍在冲刺，香蕉 1020 还没判定')

  ruleset.advance(1020)
  const banana = bananaAt(ruleset, 1020)
  assert.equal(isHit(banana.result!), true, '香蕉 1020 接住（接盘 X≈64.7，香蕉 x=65.55）')
  assert.equal(ruleset.isHyperDashing, false, '接住的香蕉同样清除冲刺（官方 Catcher.cs:258，香蕉无目标）')
})

test('D399 同一帧，超级水果在前、香蕉在后：香蕉不清除（官方 Catcher.cs:247 守卫 lastHyperDashStartTime != Time.Current）', () => {
  // 旋转器 1000–1002：香蕉 1000 与 1002。S 写在前，所以同一次 advance(1000) 里 S 先判（开始冲刺，守卫记 1000），香蕉 1000 后判：
  // 守卫为假，整段跳过，冲刺保持（官方 Catcher.cs:247-258 整段跳过，:258 的清除不执行）。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(['256,200,1000,1,0,0:0:0:0:', '316,200,1010,1,0,0:0:0:0:', '256,192,1000,12,0,1002,0:0:0:0:'].join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)
  assert.equal(bananaAt(ruleset, 1000).judgedAtMs, 1000, '同一帧的香蕉与超级水果判定在同一次 advance(1000)')
  assert.equal(ruleset.isHyperDashing, true, '同一帧后判的香蕉不应清除超级冲刺（官方 Catcher.cs:247 守卫）')

  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  assert.equal(ruleset.catcherX, 286, '冲刺保持：段 [1000,1001] 的速度是 30 px/ms')
  assert.equal(ruleset.isHyperDashing, true, '1001 仍在冲刺')
})

test('D399 同一帧，香蕉在前、超级水果在后：超级水果照常开始冲刺（对照：香蕉的清除在开始之前，不挡开始）', () => {
  // 旋转器写在前：香蕉 1000 先判（清除一个本来就没有的冲刺，无效），S 后判，守卫此时为 null，照常开始。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(['256,192,1000,12,0,1002,0:0:0:0:', '256,200,1000,1,0,0:0:0:0:', '316,200,1010,1,0,0:0:0:0:'].join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)
  assert.equal(ruleset.isHyperDashing, true, '超级水果在香蕉之后判定，照常开始冲刺')

  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  assert.equal(ruleset.catcherX, 286, '冲刺速度 30 px/ms')
})

test('D399 seek 越过香蕉再回退：与直播一致（撤销路径与重放路径各一次）', () => {
  // 直播：1001 香蕉清除，1002 与 1003 按步行速度前进。
  //   1001 {x 286，已清除}；1002 {x 286.5，已清除}；1003 {x 287，已清除}。
  // 回退到 1000（撤销路径：香蕉 1001 的判定被 popAbove 撤销，冲刺恢复）：{x 256，冲刺中}；前进到 1001 应与直播一致。
  // 回退到 1002（重放路径：香蕉 1001 仍保留，重放必须在 1001 的分段点清除冲刺）：{x 286.5，已清除}。
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(['256,200,1000,1,0,0:0:0:0:', '316,200,1010,1,0,0:0:0:0:', '256,192,1001,12,0,1002,0:0:0:0:'].join('\n')))
  ruleset.advance(0)
  ruleset.advance(1000)
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1001)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 286, hyper: false }, '直播 1001')
  ruleset.advance(1002)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 286.5, hyper: false }, '直播 1002')
  ruleset.advance(1003)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 287, hyper: false }, '直播 1003')

  ruleset.advance(1010)
  ruleset.seekTo(1000)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 256, hyper: true }, 'seekTo(1000)：香蕉 1001 还没判，冲刺仍在')
  ruleset.advance(1001)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 286, hyper: false }, '撤销后重新直播到 1001，应与直播一致')
  ruleset.advance(1002)
  ruleset.advance(1003)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 287, hyper: false }, '撤销后重新直播到 1003，应与直播一致')

  ruleset.advance(1010)
  ruleset.seekTo(1002)
  assert.deepEqual({ x: ruleset.catcherX, hyper: ruleset.isHyperDashing }, { x: 286.5, hyper: false }, 'seekTo(1002)：重放必须在香蕉 1001 的分段点清除冲刺')
  ruleset.advance(1003)
  assert.equal(ruleset.catcherX, 287, 'seekTo(1002) 之后 advance(1003) 应与直播一致')
})
