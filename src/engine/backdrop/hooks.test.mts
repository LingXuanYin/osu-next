// 36c 2a：测试钩子注册函数的单测。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BACKDROP_SET_VISUAL_HOOK, BACKDROP_STATE_HOOK, registerBackdropHooks, registerHook, type HookHost } from './hooks.ts'
import { STORYBOARD_STATE_HOOK, registerStoryboardHook } from '../storyboardStage/hooks.ts'
import type { BackdropState } from './Backdrop.ts'
import type { StoryboardStageState } from '../storyboardStage/StoryboardStage.ts'

const fakeState = { mode: 'fallback' } as unknown as BackdropState

test('registerHook：挂上与摘下；摘的时候只在仍是自己挂的那个函数时才删', () => {
  const host: HookHost = {}
  const fn = (): number => 1
  const off = registerHook('__owX', fn, host)
  assert.equal(host.__owX, fn)
  off()
  assert.equal('__owX' in host, false)

  // 重开一局：新的先挂、旧的后摘——旧的摘除不得把新的也摘掉。
  const first = registerHook('__owX', () => 1, host)
  const second = registerHook('__owX', () => 2, host)
  first()
  assert.equal(typeof host.__owX, 'function')
  assert.equal((host.__owX as () => number)(), 2)
  second()
  assert.equal('__owX' in host, false)
})

test('registerBackdropHooks：读取钩子返回目标的实时状态；写入钩子把覆盖转交；摘除后两个都消失', () => {
  const host: HookHost = {}
  const seen: unknown[] = []
  const off = registerBackdropHooks({ getState: () => fakeState, setVisual: (v) => seen.push(v) }, host)
  assert.equal((host[BACKDROP_STATE_HOOK] as () => unknown)(), fakeState)
  ;(host[BACKDROP_SET_VISUAL_HOOK] as (v: unknown) => void)({ dim: 0.1 })
  ;(host[BACKDROP_SET_VISUAL_HOOK] as (v: unknown) => void)(null)
  assert.deepEqual(seen, [{ dim: 0.1 }, null])
  off()
  assert.equal(BACKDROP_STATE_HOOK in host, false)
  assert.equal(BACKDROP_SET_VISUAL_HOOK in host, false)
})

test('registerStoryboardHook：两个实例合成一个钩子 { underlay, overlay }', () => {
  const host: HookHost = {}
  const under = { scope: 'underlay' } as unknown as StoryboardStageState
  const off = registerStoryboardHook({ underlay: () => under, overlay: () => null }, host)
  assert.deepEqual((host[STORYBOARD_STATE_HOOK] as () => unknown)(), { underlay: under, overlay: null })
  off()
  assert.equal(STORYBOARD_STATE_HOOK in host, false)
})

test('默认挂到 globalThis（浏览器里即 window）', () => {
  const off = registerHook('__owProbe36c', () => 42)
  assert.equal((globalThis as unknown as Record<string, () => number>).__owProbe36c(), 42)
  off()
  assert.equal('__owProbe36c' in globalThis, false)
})
