// 21 号票：osu! / catch / mania 三个模式「打到失败」的语义验收——taiko 的等价测试已经在
// `src/modes/taiko/TaikoRuleset.test.mts`（"HP：中途连续 miss 血量很低也不会提前触发失败——只在
// 最后一个物件判完才检查一次"）落地，本文件不重复。
//
// **这三条测试目前是红的，且红得符合预期**：`src/modes/{osu,catch,mania}/*Ruleset.ts` 各自在
// `loadBeatmap()` 里注册了 `this.healthProcessor.addFailVeto(() => false)`——16-20 号票留下的
// NoFail 等价占位否决（见三处源码注释"真正的失败流程属于 21 号票"）。本票的文件所有权不覆盖
// `src/modes/`，无法直接删除这三行；三行的确切位置与替换方式见最终报告"需要 leader 代为接线的
// 确切代码"一节，leader 应用后这三条测试才会转绿。测在 `ModeRuleset` 接缝上（loadBeatmap /
// advance / 读取成绩状态），与 `OsuRuleset.test.mts`/`CatchRuleset.test.mts` 同一套既有分层。
//
// HP=10 时三个模式的单次 Miss 血量增量都来自各自 `healthProcessor.ts` 里的固定表：
//   - osu!/catch 共用 `difficultyRange(10, -0.03, -0.125, -0.2)` = -0.2 ⇒ 第 5 次 Miss 精确归零。
//   - mania `-(hpSetting+1)*0.0075` = -0.0825 ⇒ 前 12 次共 -0.99（未到 0），第 13 次才越过。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { OsuRuleset } from '../modes/osu/OsuRuleset.ts'
import { CatchRuleset } from '../modes/catch/CatchRuleset.ts'
import { ManiaRuleset } from '../modes/mania/ManiaRuleset.ts'
import { odToHitWindows } from '../difficulty/difficultyRanges.ts'

test('osu!：被动/主动掉血两条路径都关闭时，连续 Miss 到第 5 次精确归零并闩锁失败；此后血量冻结、判定仍继续推进', () => {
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

  const circles = ruleset.circleStates
  let lastHealth = 1
  for (let i = 0; i < circles.length; i++) {
    ruleset.advance(circles[i]!.time + windows.meh + 1) // 越过窗口，自动 Miss，不点击
    const state = ruleset.getScoreState()
    if (i < 4) {
      assert.equal(state.hasFailed, false, `第 ${i + 1} 次 Miss 后不应该失败（累计掉血 ${(i + 1) * 0.2}）`)
    } else if (i === 4) {
      assert.equal(state.hasFailed, true, '第 5 次 Miss 应该让血量精确归零（±浮点噪声）并闩锁失败')
      // 5 * 0.2 = 1 只在实数意义上精确；连续五次浮点减法会留下量级 1e-17 的噪声（`checkDefaultFailCondition`
      // 用的 `FAIL_HEALTH_EPSILON=1e-7` 正是为了吞掉这种噪声），所以这里按容差比对而不是 `assert.equal(...,0)`。
      assert.ok(state.health < 1e-7, `血量应该几乎精确归零，实际 ${state.health}`)
    } else {
      assert.equal(state.hasFailed, true, '失败一旦闩锁，后续帧应该保持失败')
      assert.equal(state.health, lastHealth, '失败后血量应该冻结在闩锁那一刻的读数，不再随后续 Miss 变化')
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
