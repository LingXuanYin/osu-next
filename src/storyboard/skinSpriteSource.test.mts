// 37c：把皮肤链（`SkinSource.getTextureUrl` / `getTextureScale`）接成故事板要的「有没有 / 取字节与 ScaleAdjust」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSkinSpriteSource } from './skinSpriteSource.ts'
import { ComposedSkin } from '../skin/import/ComposedSkin.ts'

function dataUri(bytes: number[], mime = 'image/png'): string {
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
}

test('has：皮肤给得出 URL 就是有；texture：把 data URI 解成字节，并带上皮肤命中的 ScaleAdjust（@2x 为 2，官方 `Texture.ScaleAdjust`）', () => {
  const source = createSkinSpriteSource({
    getTextureUrl: (name) => (name === 'hit300' ? dataUri([1, 2, 3, 250]) : name === 'hd' ? dataUri([9]) : null),
    getTextureScale: (name) => (name === 'hd' ? 2 : 1),
  })
  assert.equal(source.has('hit300'), true)
  assert.equal(source.has('nope'), false)
  assert.deepEqual(source.texture('hit300'), { bytes: new Uint8Array([1, 2, 3, 250]), scaleAdjust: 1 })
  assert.equal(source.texture('hd')?.scaleAdjust, 2)
  assert.equal(source.texture('nope'), undefined)
})

test('皮肤没有实现 getTextureScale（内置默认层）：ScaleAdjust 取 1', () => {
  const source = createSkinSpriteSource({ getTextureUrl: () => dataUri([7]) })
  assert.equal(source.texture('x')?.scaleAdjust, 1)
})

test('故事板的素材名来自用户文件：皮肤查询对任意名字都不得抛（`constructor` 这类和 Object.prototype 同名的也一样），抛了就按「皮肤没有」处理', () => {
  const real = createSkinSpriteSource(new ComposedSkin())
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(real.has(name), false, name)
    assert.equal(real.texture(name), undefined, name)
  }
  const throwing = createSkinSpriteSource({
    getTextureUrl: () => {
      throw new Error('boom')
    },
  })
  assert.equal(throwing.has('a'), false)
  assert.equal(throwing.texture('a'), undefined)
})

test('不是 base64 data URI 的结果（不该出现，但来自皮肤链内部）按「没有」处理，不抛', () => {
  const source = createSkinSpriteSource({ getTextureUrl: () => 'blob:http://x/1' })
  assert.equal(source.has('a'), true)
  assert.equal(source.texture('a'), undefined)
})
