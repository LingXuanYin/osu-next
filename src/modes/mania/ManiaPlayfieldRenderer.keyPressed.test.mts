// 25e：mania 键位区的按下态 = 「这一列的动作按下」——ruleset 的 press 通知进入、release 通知复原，真实输入、回放与自动游玩同一来源。
// 官方：每次按下键位区都换成按下态，松开复原（旧版 `LegacyKeyArea.cs:92-108`，Argon `ArgonKeyArea.cs:184-230`）；各皮肤的样子与松开的时序不在本票（20j、39k）。
//
// 测的是真实的 `ManiaPlayfieldRenderer`（`onRulesetInput`、`render()`），读数是钩子 `window.__owManiaColumns` 的 `keyPressed`
// （渲染器本帧给这一列键位区画的状态）。没有物件的 ruleset 桩：点按、空按、长条按住在渲染器眼里都只是「这一列按下了」，不看 `columnObjects`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createManiaRenderer, installManiaStubs, readColumnsHook, stubRuleset } from './maniaRendererTestKit.mts'

function pressedColumns(): number[] {
  return readColumnsHook()
    .filter((c) => c.keyPressed)
    .map((c) => c.column)
}

test('按下进入、松开复原：只有被按的那一列进入按下态；没有物件的空按照样亮', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const ruleset = stubRuleset(4)

  renderer.render(ruleset, 900)
  assert.deepEqual(pressedColumns(), [], '没按键时四列都是抬起态')

  renderer.onRulesetInput({ type: 'press', action: 2, timeMs: 1000 })
  renderer.render(ruleset, 1010)
  assert.deepEqual(pressedColumns(), [2])

  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 1020 })
  renderer.render(ruleset, 1030)
  assert.deepEqual(pressedColumns(), [0, 2], '同时按两列，两列都在按下态')

  renderer.onRulesetInput({ type: 'release', action: 2, timeMs: 1100 })
  renderer.render(ruleset, 1110)
  assert.deepEqual(pressedColumns(), [0], '松开的那一列复原，另一列不受影响')

  renderer.onRulesetInput({ type: 'release', action: 0, timeMs: 1200 })
  renderer.render(ruleset, 1210)
  assert.deepEqual(pressedColumns(), [])
})

test('回退到按下之前（seek 回去）：这次按下属于未来，丢弃；与 taiko 鼓面同一规矩', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const ruleset = stubRuleset(4)

  renderer.onRulesetInput({ type: 'press', action: 1, timeMs: 5000 })
  renderer.render(ruleset, 5100)
  assert.deepEqual(pressedColumns(), [1])

  renderer.render(ruleset, 2000) // 倒回去：按下是 5000 ms 的事，此刻还没发生
  assert.deepEqual(pressedColumns(), [], '倒回到按下之前，不能还显示按着')
  renderer.render(ruleset, 6000)
  assert.deepEqual(pressedColumns(), [], '丢弃之后再走过那一刻，不会凭空重新亮起（那一帧要由回放重新喂）')
})

test('列号超出当前列数的通知不报错、不亮任何列', async (t) => {
  const { onCleanup } = installManiaStubs(t)
  const renderer = await createManiaRenderer(800, 600)
  onCleanup(() => renderer.dispose())
  const ruleset = stubRuleset(4)
  renderer.onRulesetInput({ type: 'press', action: 9, timeMs: 1000 })
  renderer.render(ruleset, 1010)
  assert.deepEqual(pressedColumns(), [])
})
