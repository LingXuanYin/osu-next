// #159：触屏层的挂载条件（`gameplayTouchLayer.ts`）。游玩屏用这两个函数决定挂不挂 mania 触屏层、要不要让 mania / taiko 渲染器按触屏改版式（taiko 据此挂底部鼓区）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { touchLayerOnFor, touchLayoutFor } from './gameplayTouchLayer.ts'

test('触屏设备上的真人游玩挂触屏层；回放与自动游玩（isWatching）不挂；桌面不挂', () => {
  assert.equal(touchLayerOnFor('touch', false), true)
  assert.equal(touchLayerOnFor('touch', true), false)
  assert.equal(touchLayerOnFor('desktop', false), false)
  assert.equal(touchLayerOnFor('desktop', true), false)
})

test('taiko 与 mania 按触屏层改版式（taiko 挂鼓区），osu! 与 catch 不改；触屏层没开时谁都不改', () => {
  assert.equal(touchLayoutFor('taiko', true), true)
  assert.equal(touchLayoutFor('mania', true), true)
  assert.equal(touchLayoutFor('osu', true), false)
  assert.equal(touchLayoutFor('catch', true), false)
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) assert.equal(touchLayoutFor(mode, false), false, mode)
})

test('taiko：回放、自动游玩时不挂鼓区，真人游玩时挂（两步串起来）', () => {
  assert.equal(touchLayoutFor('taiko', touchLayerOnFor('touch', true)), false)
  assert.equal(touchLayoutFor('taiko', touchLayerOnFor('touch', false)), true)
})
