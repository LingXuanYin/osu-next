// #123：皮肤贴图（内置默认皮肤的 SVG 光栅图与导入皮肤的位图）开三线性 mipmap。
// 官方：皮肤贴图都从 `TextureStore` 取（`Skin.cs:88`，默认参数 `filteringMode = Linear`、`manualMipmaps = false`，`TextureStore.cs:51`），
// GL 纹理上传后 `GenerateMipmap`（`GLTexture.cs:358-361`），缩小过滤 `LinearMipmapLinear`（`GLTexture.cs:423-424`）。
// 本站默认皮肤按 `RASTER_SCALE=3` 光栅化、屏上缩小 2.3–3.5 倍显示，不带 mipmap 时边缘一个像素内硬跳变（#123 的锯齿）。
// 接缝：各模式纹理桥的取图入口与共用的解码建纹理函数；读的是纹理源本身的 `autoGenerateMipmaps` 与采样参数（Pixi 上传时按它们 `generateMipmap`、设 `LINEAR_MIPMAP_LINEAR`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Texture } from 'pixi.js'
import { loadImageTexture } from './loadImageTexture.ts'
import { greyscaleTextureFromImage } from './legacyGreyscaleTexture.ts'
import { currentSkin } from './currentSkin.ts'
import { TextureOwner } from '../modes/shared/textureSetRetirement.ts'
import { applyUserLayer, fakePng, installSkinSwapStubs } from '../modes/shared/skinSwapTestKit.mts'
import * as osu from '../modes/osu/skinTextureBridge.ts'
import * as taiko from '../modes/taiko/skinTextureBridge.ts'
import * as mania from '../modes/mania/skinTextureBridge.ts'
import * as catchBridge from '../modes/catch/skinTextureBridge.ts'

function assertTrilinear(texture: Texture, what: string): void {
  const { source } = texture
  assert.equal(source.autoGenerateMipmaps, true, `${what}：上传后自动生成 mip 链`)
  assert.equal(source.style.minFilter, 'linear', `${what}：minFilter`)
  assert.equal(source.style.mipmapFilter, 'linear', `${what}：mipmapFilter（两级之间线性插值 ⇒ LINEAR_MIPMAP_LINEAR）`)
  assert.equal(source.style.magFilter, 'linear', `${what}：magFilter（放大不受 mipmap 影响，仍是双线性）`)
}

const PNG_URL = `data:image/png;base64,${Buffer.from(fakePng(12, 12)).toString('base64')}`

test('#123 默认皮肤：osu / taiko / mania 纹理桥取到的贴图都是三线性 mipmap', async (t) => {
  installSkinSwapStubs(t)
  for (const name of ['hitcircle', 'hitcircleoverlay', 'approachcircle', 'argon-circle-border']) assertTrilinear(await osu.getSkinTexture(name), `osu ${name}`)
  for (const name of ['taiko-argon-don', 'taiko-argon-kat']) assertTrilinear(await taiko.getSkinTexture(name), `taiko ${name}`)
  for (const name of ['mania-note-normal', 'mania-key']) assertTrilinear(await mania.getSkinTexture(name), `mania ${name}`)
})

test('#123 导入皮肤：四个模式的单张贴图、裁切后的贴图、帧组都是三线性 mipmap（官方导入皮肤同样走 TextureStore）', async (t) => {
  installSkinSwapStubs(t)
  await applyUserLayer({
    'hitcircle.png': fakePng(300, 300),
    'taiko-hitcircle.png': fakePng(40, 40),
    'mania-note1.png': fakePng(30, 10),
    'mania-hit300-0.png': fakePng(20, 20),
    'mania-hit300-1.png': fakePng(20, 20),
    'fruit-pear.png': fakePng(30, 30),
    'fruit-catcher-idle-0.png': fakePng(40, 40),
    'fruit-catcher-idle-1.png': fakePng(40, 40),
  })
  const cropped = await osu.getSkinTexture('hitcircle')
  assert.notEqual(cropped.frame.width, cropped.source.width, '前提：300 px（1x）超过官方 256 上限，取到的是裁切纹理（与原图共用源）')
  assertTrilinear(cropped, 'osu 导入 hitcircle（裁切）')
  assertTrilinear(await taiko.getSkinTexture('taiko-hitcircle'), 'taiko 导入 taiko-hitcircle')
  assertTrilinear(await mania.getSkinTexture('mania-note1'), 'mania 导入 mania-note1')
  const set = mania.skinTexturesFor(currentSkin)
  await set.ensureFrameVisual('mania-hit300')
  const frames = set.tryGetFrameVisualSync('mania-hit300')?.frames ?? []
  assert.equal(frames.length, 2)
  for (const frame of frames) assertTrilinear(frame, 'mania 判定帧组')
  assertTrilinear(await catchBridge.getSkinTexture('fruit-pear'), 'catch 导入 fruit-pear')
  const catcher = await catchBridge.getSkinCatcherVisual('fruit-catcher-idle')
  assert.equal(catcher?.frames.length, 2)
  for (const frame of catcher?.frames ?? []) assertTrilinear(frame, 'catch 接盘帧组')
})

test('#123 共用的解码建纹理：TextureOwner.loadImage（字体、转盘、光标、旧版部件）与 loadImageTexture（喷泉）都是三线性 mipmap', async (t) => {
  installSkinSwapStubs(t)
  const owner = new TextureOwner()
  assertTrilinear(await owner.loadImage(PNG_URL), 'TextureOwner.loadImage')
  owner.destroyAll()
  const fountain = await loadImageTexture(PNG_URL)
  assertTrilinear(fountain, 'loadImageTexture')
  fountain.destroy(true)
})

test('#123 灰阶转换出来的贴图（预乘的 BufferImageSource）同样三线性 mipmap', (t) => {
  installSkinSwapStubs(t)
  const g = globalThis as { document?: unknown }
  const saved = g.document
  g.document = {
    createElement: () => ({
      width: 1,
      height: 1,
      getContext: () => ({ drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) }),
    }),
  }
  t.after(() => {
    g.document = saved
  })
  const img = { naturalWidth: 6, naturalHeight: 4, width: 6, height: 4 } as unknown as HTMLImageElement
  const texture = greyscaleTextureFromImage(img)
  assertTrilinear(texture, 'greyscaleTextureFromImage')
  assert.equal(texture.source.alphaMode, 'premultiplied-alpha', '数据已预乘：盒滤波生成的 mip 是正确的平均')
})
