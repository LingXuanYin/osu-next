import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DefaultSkin } from './DefaultSkin.ts'
import { DEFAULT_COMBO_COLOURS } from './colours.ts'

test('四个方法全部同步返回（不返回 Promise/thenable）', () => {
  const skin = new DefaultSkin()
  const texture = skin.getTextureUrl('hitcircle')
  const sample = skin.getSampleUrl('normal-hitnormal')
  const combo = skin.getComboColour(0)
  const config = skin.getConfig<boolean>('CursorExpand')
  for (const value of [texture, sample, combo, config]) {
    assert.ok(!(value instanceof Promise), '返回值不能是 Promise')
  }
})

test('取不到纹理/采样时返回 null，不抛错', () => {
  const skin = new DefaultSkin()
  assert.equal(skin.getTextureUrl('this-element-does-not-exist'), null)
  assert.equal(skin.getSampleUrl('this-sample-does-not-exist'), null)
  assert.equal(skin.getSampleUrl(['also-missing', 'still-missing']), null)
})

test('取不到配置时返回 undefined，不抛错', () => {
  const skin = new DefaultSkin()
  assert.equal(skin.getConfig('NotARealConfigKey'), undefined)
})

test('getTextureUrl 对已知逻辑名大小写/首尾空白不敏感', () => {
  const skin = new DefaultSkin()
  const canonical = skin.getTextureUrl('hitcircle')
  assert.equal(skin.getTextureUrl('HitCircle'), canonical)
  assert.equal(skin.getTextureUrl('  hitcircle  '), canonical)
})

test('getSampleUrl 接受候选名列表，按顺序取第一个能解析的', () => {
  const skin = new DefaultSkin()
  const direct = skin.getSampleUrl('normal-hitnormal')
  const viaFallback = skin.getSampleUrl(['does-not-exist', 'normal-hitnormal'])
  assert.equal(viaFallback, direct)
})

test('getComboColour 对任意非负整数都恒有定义，返回 0..255 的 RGB', () => {
  const skin = new DefaultSkin()
  for (const i of [0, 1, 7, 8, 100]) {
    const c = skin.getComboColour(i)
    assert.ok(Number.isInteger(c.r) && c.r >= 0 && c.r <= 255)
    assert.ok(Number.isInteger(c.g) && c.g >= 0 && c.g <= 255)
    assert.ok(Number.isInteger(c.b) && c.b >= 0 && c.b <= 255)
  }
})

test('39e：官方连击序号从 1 起，内置色表为此错一位——第一个连击（序号 1）仍是色表第 0 色，画面与改前一致', () => {
  const skin = new DefaultSkin()
  assert.deepEqual(skin.getComboColour(1), DEFAULT_COMBO_COLOURS[0])
  assert.deepEqual(skin.getComboColour(2), DEFAULT_COMBO_COLOURS[1])
  assert.deepEqual(skin.getComboColour(1 + DEFAULT_COMBO_COLOURS.length), DEFAULT_COMBO_COLOURS[0])
})

test('已知配置键返回文档化的默认值', () => {
  const skin = new DefaultSkin()
  assert.equal(skin.getConfig<boolean>('CursorExpand'), true)
  assert.equal(skin.getConfig<boolean>('LayeredHitSounds'), true)
  assert.equal(skin.getConfig<boolean>('AllowSliderBallTint'), false)
})

test('两个独立实例各自缓存，互不干扰（每条用例可以各自 new 一份互不影响）', () => {
  const a = new DefaultSkin()
  const b = new DefaultSkin()
  assert.equal(a.getTextureUrl('hitcircle'), b.getTextureUrl('hitcircle'))
})
