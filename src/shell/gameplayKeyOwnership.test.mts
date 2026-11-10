// 38f：游玩中全局键与游玩键位的归属——官方里游玩的键位容器比全局容器更深，同一个键游玩先收、收了就不再往上传（框架 KeyBindingContainer.cs:250-290、
// 输入队列子先于父）；本仓两边各自在 window 上收键，所以由壳层在游玩中先问「这个键是不是游玩键位用的」。

import test from 'node:test'
import assert from 'node:assert/strict'
import { rulesetConsumesKey } from './gameplayKeyOwnership.ts'
import { chord, globalOverrideKey, rulesetOverrideKey, type GlobalShortcutOverrides } from '../settings/keybinds.ts'

const NONE = {}

test('catch：Alt+←（上一条音量条）与 catch 的向左移动共用 ← 键，游玩先收（官方 Any 匹配模式：多按的 Alt 不挡）', () => {
  assert.equal(rulesetConsumesKey('catch', NONE, new Set(['alt', 'arrowleft']), 'arrowleft'), true)
  assert.equal(rulesetConsumesKey('catch', NONE, new Set(['alt', 'arrowright']), 'arrowright'), true)
})

test('catch：Alt+↑ 不是游玩键位，照常交给全局动作', () => {
  assert.equal(rulesetConsumesKey('catch', NONE, new Set(['alt', 'arrowup']), 'arrowup'), false)
})

test('osu / taiko：方向键不是游玩键位，Alt+← 交给全局动作；Ctrl+F4（静音）、F12 也不是', () => {
  for (const mode of ['osu', 'taiko'] as const) {
    assert.equal(rulesetConsumesKey(mode, NONE, new Set(['alt', 'arrowleft']), 'arrowleft'), false, mode)
    assert.equal(rulesetConsumesKey(mode, NONE, new Set(['control', 'f4']), 'f4'), false, mode)
    assert.equal(rulesetConsumesKey(mode, NONE, new Set(['f12']), 'f12'), false, mode)
  }
})

test('osu：游玩键位（Z）当然是游玩的', () => {
  assert.equal(rulesetConsumesKey('osu', NONE, new Set(['z']), 'z'), true)
})

test('改键后：把 catch 向左移动改到别的键，Alt+← 就归全局了；游玩键位覆盖读的是当前设置', () => {
  const overrides = { [rulesetOverrideKey({ ruleset: 'catch', variant: 1 }, 'moveLeft')]: [chord('z'), chord('j')] }
  assert.equal(rulesetConsumesKey('catch', overrides, new Set(['alt', 'arrowleft']), 'arrowleft'), false)
  assert.equal(rulesetConsumesKey('catch', overrides, new Set(['j']), 'j'), true)
})

test('mania：各列数的单舞台键位都算（按列数最多的那份取并集，宁多不漏）', () => {
  assert.equal(rulesetConsumesKey('mania', NONE, new Set(['d']), 'd'), true)
  assert.equal(rulesetConsumesKey('mania', NONE, new Set(['alt', 'arrowleft']), 'arrowleft'), false)
})

test('与全局覆盖无关：传全局键位覆盖不影响判断（参数只收游玩键位覆盖）', () => {
  const globalOnly: GlobalShortcutOverrides = { [globalOverrideKey('audioControl', 'previousVolumeMeter')]: [chord('alt', 'arrowleft')] }
  assert.equal(rulesetConsumesKey('osu', {}, new Set(['alt', 'arrowleft']), 'arrowleft'), false)
  assert.ok(globalOnly)
})
