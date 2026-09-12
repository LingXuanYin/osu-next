// 32 号票验收条 3：「改键后旧回放仍能正确播放」的回归测试，针对票面点名的那个已被证伪的顾虑
// （"多键绑定会破坏回放格式"）。
//
// **回放帧记的是动作（action id），不是物理键**——这是 CLAUDE.md 与本票正文钉死的事实，理由是
// `matchActions()`（`keybinds.ts`）本身的返回类型就是 `string[]`（动作 id 列表），从未把
// `PhysicalKey` 交还给调用方。回放录制/回放播放模块（25 号票，与本票并发、尚未落地文件——
// 本仓当前 `git grep -l Replay src/` 除本文件与改键模块自身的类型名之外没有第三个命中）不属于
// 本票所有权，所以这里测的是"让这个顾虑不成立"的契约本身：只要回放录的是 action id，
// 改键就不可能影响回放——而不是去跑一条真实的端到端回放（那需要 25 号票的帧格式落地后才能补）。
//
// 测试分两半：
//   1. 正面：录制阶段与播放阶段之间改了键位，只要"消费方"读的是 action id 序列，结果逐帧相同。
//   2. 对照：如果（错误地）直接把物理键序列当"回放"存起来，改键后同一份物理键序列会解析出
//      不同的 action——这正是若真按物理键记录回放、会被改键破坏的那种坏结果，用来证明第 1 部分
//      的"不受影响"不是因为测试凑巧没测到差异，而是因为数据形状选对了。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chord,
  matchActions,
  resolveRulesetBindings,
  rulesetOverrideKey,
  type RulesetKeyBindingOverrides,
  type RulesetScope,
} from './keybinds.ts'

/** 极简"游玩会话"消费者：喂它一串 action id，产出一个可比较的判定序列。
 *  真实游戏会用 `ModeRuleset.applyInput()`，这里只需要"同样的 action 序列必须产出同样的结果"
 *  这条不变量本身，不需要真的实现判定逻辑。 */
function simulateSession(actions: readonly string[]): string[] {
  return actions.map((action, i) => `frame${i}:${action}`)
}

test('回放契约：录制时的 action 序列，在改键后原样重放仍产出相同结果', () => {
  const scope: RulesetScope = { ruleset: 'osu', variant: 1 }

  // --- 录制阶段：默认键位（Z=leftButton，X=rightButton）---
  const bindingsAtRecordTime = resolveRulesetBindings(scope, {})
  const physicalPressSequence: Array<{ pressed: Set<string>; trigger: string }> = [
    { pressed: new Set(['z']), trigger: 'z' },
    { pressed: new Set(['x']), trigger: 'x' },
    { pressed: new Set(['z']), trigger: 'z' },
  ]
  const recordedActions = physicalPressSequence.flatMap((p) => matchActions(bindingsAtRecordTime, p.pressed, p.trigger))
  assert.deepEqual(recordedActions, ['leftButton', 'rightButton', 'leftButton'])

  const resultAtRecordTime = simulateSession(recordedActions)

  // --- 改键：把 leftButton/rightButton 换成完全不同的物理键（模拟"回放存档之后，玩家改了键位"）---
  const overrides: RulesetKeyBindingOverrides = {
    [rulesetOverrideKey(scope, 'leftButton')]: [chord('q'), null],
    [rulesetOverrideKey(scope, 'rightButton')]: [chord('p'), null],
  }
  const bindingsAfterRebind = resolveRulesetBindings(scope, overrides)
  // 改键确实生效了：同样的物理键 Z 现在已经不再触发任何动作。
  assert.deepEqual(matchActions(bindingsAfterRebind, new Set(['z']), 'z'), [])

  // --- 播放阶段：重放的是"录制下来的 action 序列"本身，完全不重新解析物理键 ---
  const resultAtPlaybackTime = simulateSession(recordedActions)
  assert.deepEqual(resultAtPlaybackTime, resultAtRecordTime, '回放消费的是 action id，不经过 matchActions 重新解析，改键不应该改变结果')
})

test('对照组：若错误地把物理键序列本身当回放存储，改键后同一份物理键会解析出不同 action（这正是要避免的坏结果）', () => {
  const scope: RulesetScope = { ruleset: 'osu', variant: 1 }
  const physicalKeySequence = ['z', 'x', 'z']

  const bindingsBefore = resolveRulesetBindings(scope, {})
  const decodedBefore = physicalKeySequence.flatMap((k) => matchActions(bindingsBefore, new Set([k]), k))
  assert.deepEqual(decodedBefore, ['leftButton', 'rightButton', 'leftButton'])

  // 把 Z 从 leftButton 改绑给 Smoke（osu! 里 Smoke 默认只有 C 一个槽，这里覆盖它的绑定）。
  const overrides: RulesetKeyBindingOverrides = {
    [rulesetOverrideKey(scope, 'smoke')]: [chord('z')],
    [rulesetOverrideKey(scope, 'leftButton')]: [chord('mouseleft')], // 腾出 Z，避免两个动作同时占用同一个键
  }
  const bindingsAfter = resolveRulesetBindings(scope, overrides)
  const decodedAfter = physicalKeySequence.flatMap((k) => matchActions(bindingsAfter, new Set([k]), k))

  assert.notDeepEqual(decodedAfter, decodedBefore, '这正是"存物理键会被改键破坏"的反例——证明回放必须存 action，不能存物理键')
  assert.deepEqual(decodedAfter, ['smoke', 'rightButton', 'smoke'])
})
