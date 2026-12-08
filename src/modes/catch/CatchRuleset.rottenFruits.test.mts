// #158：catch 的 Rotten Fruits（RF）——「The fruit has gone bad... dodge it!」。官方 `CatchModRottenFruits.cs`（tag 2026.1204.0-tachyon，ppy/osu #37065）：
//   · `ApplyToBeatmap`（`:34-40`、`:104-118`）：所有可接物件（含嵌套的水滴）的 `HyperDashTarget = null`、`DistanceToHyperDash = 206`——游玩里没有超级冲刺；
//   · `CheckPosition`（`:59-73`）：`caught = Catcher.CanCatch(h)`，判定结果取反——接住是漏接（Miss / 小水滴的 Miss），躲开才是命中；
//   · 判定之后的接盘动画态照常由结果决定（`Catcher.OnNewResult`，`Catcher.cs:227-230`）：接住了（漏接）就是 Fail，躲开（命中）回到 Idle。
// 期望值手写，场景对照官方 `TestSceneCatchModRottenFruits.cs`（不动接盘：接盘停在正中 256）。
//
// 接缝：`ModeRuleset` 的 `loadBeatmap(beatmap, { mods })` → `advance` / `seekTo` → `objectStates`、`getScoreState`、`catcherAnimationState`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { HitResult } from '../../scoring/hitResult.ts'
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
0,500,4,0,0,50,1,0

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

function load(objects: readonly string[], mods: readonly string[] = ['RF']): CatchRuleset {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(objects.join('\n')), { mods })
  return ruleset
}

function playTo(ruleset: CatchRuleset, targetMs: number): void {
  for (let t = 0; t <= targetMs; t += 1000 / 60) ruleset.advance(t)
  ruleset.advance(targetMs)
}

// 官方 `TestMissingFruitsIsGood`：两个果实、两条果汁流都在两边（x = 0 / 512），接盘停在正中，一个都接不到。
const AWAY = [
  '0,192,0,1,0,0:0:0:0:',
  '512,192,500,1,0,0:0:0:0:',
  '0,192,1000,2,0,L|0:292,1,100',
  '512,192,2000,2,0,L|512:292,1,100',
]

test('躲开就是命中：接盘一个都没接到 ⇒ 全部命中、满连击（官方 TestMissingFruitsIsGood）', () => {
  const ruleset = load(AWAY)
  playTo(ruleset, 3000)
  const state = ruleset.getScoreState()
  for (const o of ruleset.objectStates) assert.equal(o.result, o.maxResult, `${o.kind} @${o.time}`)
  assert.equal(state.scoreResultCounts.get(HitResult.Miss) ?? 0, 0)
  const comboObjects = ruleset.objectStates.filter((o) => o.kind === 'fruit' || o.kind === 'droplet').length
  assert.ok(comboObjects >= 6, '两个果实 + 两条果汁流的头尾')
  assert.equal(state.combo, comboObjects)
  assert.equal(state.highestCombo, comboObjects)
  assert.equal(ruleset.catcherAnimationState, 'idle')
})

test('对照：不开 RF，同样的谱面一个都接不到 ⇒ 全是漏接', () => {
  const ruleset = load(AWAY, [])
  playTo(ruleset, 3000)
  for (const o of ruleset.objectStates) assert.notEqual(o.result, o.maxResult, `${o.kind} @${o.time}`)
  assert.equal(ruleset.getScoreState().combo, 0)
})

test('接住就是漏接：正中的那个果实落进接盘 ⇒ 恰好一个 Miss，接盘进入 Fail（官方 TestCatchingFruitIsBad）', () => {
  const ruleset = load(['0,192,0,1,0,0:0:0:0:', '512,192,500,1,0,0:0:0:0:', '256,192,1000,1,0,0:0:0:0:'])
  playTo(ruleset, 900)
  assert.equal(ruleset.catcherAnimationState, 'idle', '前两个躲开了')
  playTo(ruleset, 1500)
  const state = ruleset.getScoreState()
  assert.equal(state.scoreResultCounts.get(HitResult.Miss) ?? 0, 1)
  assert.equal(state.scoreResultCounts.get(HitResult.Great) ?? 0, 2)
  assert.equal(ruleset.objectStates[2]!.result, HitResult.Miss)
  assert.equal(state.combo, 0)
  assert.equal(ruleset.catcherAnimationState, 'fail')
})

test('超级冲刺整个关掉：相隔 100 ms、横跨全场的果实与果汁流，开 RF 后没有一个物件带冲刺目标（官方 TestHyperDashesDisabled）', () => {
  const objects = ['0,192,0,1,0,0:0:0:0:', '512,192,100,1,0,0:0:0:0:', '0,192,200,1,0,0:0:0:0:', '512,192,300,1,0,0:0:0:0:']
  assert.ok(load(objects, []).objectStates.some((o) => o.hyperDashTarget !== null), '前提：不开 RF 时这张谱有冲刺')
  const ruleset = load(objects)
  for (const o of ruleset.objectStates) assert.equal(o.hyperDashTarget, null, `${o.kind} @${o.time}`)
  playTo(ruleset, 600)
  assert.equal(ruleset.isHyperDashing, false)
})

test('记下接住那一刻的接盘位置（渲染器据此在原地留一个 Fail 残影，官方 CatchModRottenFruits.cs:65-68）；向后 seek 撤销判定时一起清掉', () => {
  const ruleset = load(['256,192,1000,1,0,0:0:0:0:', '0,192,1500,1,0,0:0:0:0:'])
  playTo(ruleset, 2000)
  const [caught, dodged] = ruleset.objectStates
  assert.equal(caught!.result, HitResult.Miss)
  assert.equal(caught!.catcherXAtJudgement, 256)
  assert.equal(dodged!.result, HitResult.Great)
  ruleset.seekTo(500)
  assert.equal(caught!.judged, false)
  assert.equal(caught!.catcherXAtJudgement, null)
})

test('rottenFruits：开 RF 时为真（渲染器读它决定不放盘、不发光、换色与弹出动画）', () => {
  assert.equal(load(AWAY).rottenFruits, true)
  assert.equal(load(AWAY, []).rottenFruits, false)
})
