// 21 号票：osu! / catch / mania 三个模式「打到失败」的语义验收——taiko 的等价测试已经在
// `src/modes/taiko/TaikoRuleset.test.mts`（"HP：中途连续 miss 血量很低也不会提前触发失败——只在
// 最后一个物件判完才检查一次"）落地，本文件不重复。
//
// **现状（26b-fix 号票起）：三条测试都是绿的**——`src/modes/{osu,catch,mania}/*Ruleset.ts` 的
// `addFailVeto(() => false)` 占位否决已经在 21 号票落地时移除，真正的失败流程（`hasFailed` 闩锁 +
// 判定继续推进）已经接好。下面的断言写法分两种：osu! 用精确逐次血量数组（见该测试内注释，
// **不是官方 golden**，是本仓库接上被动掉血之后自己跑出来的模拟结果，价值是能分辨"去掉被动
// 掉血"这类回归）；catch/mania 用"前 N-1 次不失败、第 N 次起已失败"的边界写法（因为 catch 还叠加
// 了两次判定之间的被动掉血,精确值依赖谱面间距/帧步进,写死会很脆——这是**故意选择的容忍度**，
// 不是遗留下来的、等对上精确值就该收紧的临时状态）。测在 `ModeRuleset` 接缝上（loadBeatmap /
// advance / 读取成绩状态），与 `OsuRuleset.test.mts`/`CatchRuleset.test.mts` 同一套既有分层。
//
// HP=10 时三个模式的单次 Miss 血量增量都来自各自 `healthProcessor.ts` 里的固定表：
//   - osu!/catch 共用 `difficultyRange(10, -0.03, -0.125, -0.2)` = -0.2 ⇒ 不算被动掉血时第 5 次
//     Miss 精确归零。
//   - mania `-(hpSetting+1)*0.0075` = -0.0825 ⇒ 前 12 次共 -0.99（未到 0），第 13 次才越过
//     （mania 官方 `ManiaHealthProcessor.ComputeDrainRate` 恒返回 0，没有被动掉血,这条断言仍然
//     精确）。
//
// 26b 号票：osu! 补上了此前完全缺失的被动掉血（`OsuHealthProcessor`/`DrainingHealthProcessor.
// updateDrain()`）——上面这张固定表描述的"不算被动掉血"的归零点（第 5 次 Miss）因此不再是 osu!
// 测试的真实断言：本谱面物件间距 600ms 足够让被动掉血在两次 Miss 之间累积出可观的量，实测归零点
// 提前到第 4 次 Miss。26b-fix 号票起改回精确逐次血量数组断言（见下方测试内注释），不是"前 N-1
// 次不失败"这种容忍写法——固定表这几行仍然只是"单次 Miss 增量"的官方数值出处，不代表 osu! 测试
// 里最终的归零次数。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { OsuRuleset } from '../modes/osu/OsuRuleset.ts'
import { CatchRuleset } from '../modes/catch/CatchRuleset.ts'
import { ManiaRuleset } from '../modes/mania/ManiaRuleset.ts'
import { odToHitWindows } from '../difficulty/difficultyRanges.ts'

test('osu!：连续 Miss（叠加被动掉血）到第 4 次归零并闩锁失败；此后血量冻结、判定仍继续推进', () => {
  const lines: string[] = []
  for (let i = 0; i < 8; i++) lines.push(`${100 + i * 20},100,${1000 + i * 600},1,0,0:0:0:0:`)
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:10
CircleSize:5
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${lines.join('\n')}
`,
    { onWarning: () => {} },
  )
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const windows = odToHitWindows(5)

  // 26b-fix 号（票面第 8 条）：恢复精确断言——数值是接上被动掉血之后本仓库自己的模拟结果
  // （`node .tmp/26bfix-verify/probe-osu-drain.mjs` 逐帧打印核实,drainRate 由 `computeDrainRate`
  // 二分搜索拟合，不是手推），**不是官方 golden**（osu! 被动掉血叠加自动 Miss 的组合没有已知的
  // 官方逐帧数值向量可对）。这条断言的价值是**回归快照**：M8（去掉 osu! 被动掉血）会让轨迹变成
  // 纯 Miss 递减（0.8/0.6/0.4/0.2/0），与这里的精确值在第 2 次 Miss 起就能立刻分辨——不是
  // parity 证据，写清楚以免被误读成"官方数值核对过"。
  // 27-2 第一阶段 c（根因 A）：首帧的掉血从 drainStartTime 起算（官方 DrainingHealthProcessor.Update 的起点），
  // 第 1 次 Miss 后由 0.8 变为 0.7719（此前首帧 [drainStartTime, 本帧] 的掉血整段丢失）。新值与 0.5 ms 逐步播放逐次相等（27-2 验证）。
  const expectedHealthAfterMiss = [0.7718685150146485, 0.45971641540527347, 0.14756431579589846, 0, 0, 0, 0, 0]
  const circles = ruleset.circleStates
  let lastHealth = 1
  for (let i = 0; i < circles.length; i++) {
    ruleset.advance(circles[i]!.time + windows.meh + 1) // 越过窗口，自动 Miss，不点击
    const state = ruleset.getScoreState()
    assert.equal(state.health, expectedHealthAfterMiss[i], `第 ${i + 1} 次 Miss 后血量应该精确等于 ${expectedHealthAfterMiss[i]}，实际 ${state.health}`)
    if (i < 3) {
      assert.equal(state.hasFailed, false, `第 ${i + 1} 次 Miss 后不应该失败（当前血量 ${state.health}）`)
    } else {
      assert.equal(state.hasFailed, true, `第 ${i + 1} 次 Miss 起应该已经失败`)
      if (i > 3) assert.equal(state.health, lastHealth, '失败后血量应该冻结在闩锁那一刻的读数，不再随后续 Miss/被动掉血变化')
    }
    lastHealth = state.health
  }

  assert.equal(ruleset.getScoreState().judgedCount, 8, '失败不应该阻止后续物件继续被判定（官方 fail 演出期间物件仍在处理）')
  assert.equal(ruleset.isComplete(), true)
})

test('catch：连续接不住（接盘从不移动）到第 5 次 Miss 精确归零并闩锁失败', () => {
  const lines: string[] = []
  for (let i = 0; i < 8; i++) lines.push(`0,200,${1000 + i * 600},1,0,0:0:0:0:`) // x=0，接盘恒在 256，永远接不住
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:10
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
${lines.join('\n')}
`,
    { onWarning: () => {} },
  )
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)

  const objects = ruleset.objectStates
  let lastHealth = 1
  for (let i = 0; i < objects.length; i++) {
    ruleset.advance(objects[i]!.time + 50)
    const state = ruleset.getScoreState()
    // catch 除了每次 Miss 的 -0.2，两次判定之间还叠加被动掉血（`applyPassiveDrain`，见
    // `CatchRuleset.ts` 头注释引用的官方 `DrainingHealthProcessor.Update()`），所以只断言
    // "前 4 次不失败、第 5 次起已失败"这一条边界，不逐帧手推被动掉血叠加后的精确血量。
    if (i < 4) assert.equal(state.hasFailed, false, `第 ${i + 1} 次 Miss 后不应该失败（当前血量 ${state.health}）`)
    else {
      assert.equal(state.hasFailed, true, `第 ${i + 1} 次 Miss 起应该已经失败`)
      assert.ok(state.health < 1e-7, `血量应该已经归零，实际 ${state.health}`)
      if (i > 4) assert.equal(state.health, lastHealth, '失败闩锁后血量应该冻结，不再随后续 Miss/被动掉血继续变化')
    }
    lastHealth = state.health
  }

  assert.equal(ruleset.getScoreState().judgedCount, 8)
  assert.equal(ruleset.isComplete(), true)
})

test('mania：连续 Miss（-(HP+1)*0.0075/次，HP=10 ⇒ -0.0825）到第 13 次才越过 0 并闩锁失败', () => {
  const lines: string[] = []
  for (let i = 0; i < 15; i++) lines.push(`64,192,${1000 + i * 600},1,0,0:0:0:0:`) // column 0（CS=4）
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:10
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${lines.join('\n')}
`,
    { onWarning: () => {} },
  )
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const W = { meh: 136.5 } // OD=5，与 ManiaRuleset.test.mts 的既有六档窗口表一致

  for (let i = 0; i < 15; i++) {
    ruleset.advance(1000 + i * 600 + W.meh + 1)
    const state = ruleset.getScoreState()
    const cumulative = (i + 1) * 0.0825
    if (cumulative < 1) {
      assert.equal(state.hasFailed, false, `第 ${i + 1} 次 Miss 后累计掉血 ${cumulative.toFixed(4)} 还不到 1，不应该失败`)
    } else {
      assert.equal(state.hasFailed, true, `第 ${i + 1} 次 Miss 应该已经越过归零点`)
      assert.equal(state.health, 0)
    }
  }

  assert.equal(ruleset.getScoreState().judgedCount, 15)
  assert.equal(ruleset.isComplete(), true)
})
