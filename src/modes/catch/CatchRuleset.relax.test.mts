// 22g：catch 的 Relax（RX）——「用鼠标控制接盘」。官方 `CatchModRelax.cs:35-65`：没有回放时在接盘区上挂一个覆盖全屏的 `MouseInputHelper`，
// 鼠标横坐标 / 接盘区宽度 × 512 直接设为接盘位置（`SetCatcherPosition`，夹到 [0, 512]，`CatcherArea.cs:122-133`）；键盘的左右移动与冲刺被它吃掉。
// 本仓把这个位置当一种输入事件 `{ action: 'position', x, timeMs }` 送进 `CatchRuleset.applyInput`（实况、录制、回放同一条路）。
// 期望值手写。
//
// 接缝：`ModeRuleset` 的 `loadBeatmap(beatmap, { mods })` → `applyInput` / `advance` / `seekTo` → `catcherX`、`objectStates`。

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
0,1000,4,0,0,50,1,0

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

const FRUITS = ['100,100,1000,1,0,0:0:0:0:', '400,100,1500,1,0,0:0:0:0:'].join('\n')

function load(mods: readonly string[]): CatchRuleset {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(FRUITS), { mods })
  return ruleset
}

function playTo(ruleset: CatchRuleset, targetMs: number, positions: ReadonlyArray<readonly [number, number]> = []): void {
  const STEP_MS = 1000 / 60
  const pending = [...positions]
  for (let t = 0; t <= targetMs; t += STEP_MS) {
    while (pending.length > 0 && pending[0]![0] <= t) {
      const [at, x] = pending.shift()!
      ruleset.applyInput({ action: 'position', x, timeMs: at })
    }
    ruleset.advance(t)
  }
}

test('position：把接盘直接放到那个横坐标（官方 SetCatcherPosition）', () => {
  const ruleset = load(['RX'])
  ruleset.applyInput({ action: 'position', x: 123, timeMs: 0 })
  assert.equal(ruleset.catcherX, 123)
})

test('position：夹到 [0, 512]', () => {
  const ruleset = load(['RX'])
  ruleset.applyInput({ action: 'position', x: -50, timeMs: 0 })
  assert.equal(ruleset.catcherX, 0)
  ruleset.applyInput({ action: 'position', x: 900, timeMs: 1 })
  assert.equal(ruleset.catcherX, 512)
})

test('position：朝向跟着位移方向（右移朝右、左移朝左；官方 CatcherArea.cs:129-132）', () => {
  const ruleset = load(['RX'])
  ruleset.applyInput({ action: 'position', x: 100, timeMs: 0 })
  assert.equal(ruleset.catcherVisualDirection, -1)
  ruleset.applyInput({ action: 'position', x: 300, timeMs: 1 })
  assert.equal(ruleset.catcherVisualDirection, 1)
})

test('RX：鼠标位置跟着果实走 ⇒ 两个果实都接住，满连击', () => {
  const ruleset = load(['RX'])
  playTo(ruleset, 1700, [
    [0, 100],
    [1200, 400],
  ])
  const fruits = ruleset.objectStates.filter((o) => o.kind === 'fruit')
  assert.equal(fruits.length, 2)
  for (const f of fruits) assert.equal(f.result, HitResult.Great)
  assert.equal(ruleset.getScoreState().combo, 2)
})

test('对照：同一份谱面、鼠标不动（留在出生点）⇒ 两个果实都漏', () => {
  const ruleset = load(['RX'])
  playTo(ruleset, 1700)
  for (const f of ruleset.objectStates.filter((o) => o.kind === 'fruit')) assert.equal(f.result, HitResult.Miss)
})

test('RX：seek 回到两次鼠标位置之间，接盘位置等于那一刻的鼠标位置；再前进回去等于回退前', () => {
  const ruleset = load(['RX'])
  playTo(ruleset, 1700, [
    [100, 100],
    [1200, 400],
  ])
  assert.equal(ruleset.catcherX, 400)
  ruleset.seekTo(1000)
  assert.equal(ruleset.catcherX, 100)
  ruleset.seekTo(50)
  assert.equal(ruleset.catcherX, 256, '第一次鼠标位置之前，还在出生点')
})

test('relaxMouse：只有开着 RX 才为真', () => {
  assert.equal(load(['RX']).relaxMouse, true)
  assert.equal(load([]).relaxMouse, false)
  assert.equal(load(['HD']).relaxMouse, false)
})
