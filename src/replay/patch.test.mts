// `patch.ts` 的两个补丁本身——尤其是"不录"与"不判"必须同进同出这一条。
//
// 这条测试存在的理由是一次真实缺陷：第三个参数原先叫 `shouldRecord`，只挡录制、照常转发判定。
// osu! 看不出来（`Gameplay.svelte` 在调用点自己先判了一次 `playState`），但 taiko 的键盘监听
// 挂在渲染器构造函数里、整局只挂一次、不看 `playState`——暂停期间按键于是在现场被判定、在回放里
// 不存在，同一局重看必然分叉。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attachRecordingPatch, attachPlaybackPatch } from './patch.ts'
import type { ModeRuleset } from '../modes/types.ts'

/** 只实现本文件用得到的那一点点表面——`patch.ts` 只碰 `applyInput` 一个方法。
 *  **必须是类**：`restore()` 靠 `delete ruleset.applyInput` 让实例属性重新露出原型上的方法，
 *  用对象字面量当替身会把方法本体一起删掉，测出来的是替身的毛病不是补丁的。 */
class FakeRuleset {
  readonly applied: unknown[]
  constructor(applied: unknown[]) {
    this.applied = applied
  }
  applyInput(action: unknown): void {
    this.applied.push(action)
  }
}

function makeRuleset(applied: unknown[]): ModeRuleset {
  return new FakeRuleset(applied) as unknown as ModeRuleset
}

test('录制补丁：允许时既录也判', () => {
  const applied: unknown[] = []
  const recorded: unknown[] = []
  const ruleset = makeRuleset(applied)
  attachRecordingPatch(ruleset, (a) => void recorded.push(a), () => true)

  ruleset.applyInput({ timeMs: 1 } as never)
  assert.deepEqual(recorded, [{ timeMs: 1 }])
  assert.deepEqual(applied, [{ timeMs: 1 }])
})

test('录制补丁：不允许时既不录也不判——两者必须同一个判据', () => {
  const applied: unknown[] = []
  const recorded: unknown[] = []
  const ruleset = makeRuleset(applied)
  let accepting = true
  attachRecordingPatch(ruleset, (a) => void recorded.push(a), () => accepting)

  ruleset.applyInput({ timeMs: 1 } as never)
  accepting = false
  ruleset.applyInput({ timeMs: 2 } as never) // 暂停中按下的那一下
  accepting = true
  ruleset.applyInput({ timeMs: 3 } as never)

  assert.deepEqual(recorded, [{ timeMs: 1 }, { timeMs: 3 }])
  assert.deepEqual(
    applied,
    [{ timeMs: 1 }, { timeMs: 3 }],
    '暂停期间的输入被判定了但没被录制——现场与回放会就此分叉，而且暂停中本来就不该打得动',
  )
})

test('录制补丁：restore() 之后恢复成原型上的方法，既不录也不再拦', () => {
  const applied: unknown[] = []
  const recorded: unknown[] = []
  const ruleset = makeRuleset(applied)
  const patch = attachRecordingPatch(ruleset, (a) => void recorded.push(a), () => false)
  patch.restore()

  ruleset.applyInput({ timeMs: 1 } as never)
  assert.deepEqual(recorded, [])
  assert.deepEqual(applied, [{ timeMs: 1 }])
})

test('播放补丁：真实输入被静音，originalApplyInput 仍能绕过静音施加回放帧', () => {
  const applied: unknown[] = []
  const ruleset = makeRuleset(applied)
  const patch = attachPlaybackPatch(ruleset)

  ruleset.applyInput({ timeMs: 1 } as never) // 观战期间画布上的点击
  assert.deepEqual(applied, [], '重看期间的真实输入不应产生任何判定')

  patch.originalApplyInput({ timeMs: 2 })
  assert.deepEqual(applied, [{ timeMs: 2 }])
})
