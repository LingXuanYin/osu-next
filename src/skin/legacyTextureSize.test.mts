// 19e 号票（DEBTS D37）：catch 渲染器删掉本地 `cropTextureToMaxDisplaySize` 副本、改为调用本目录
// 共享实现（上限传 160）——本文件钉住「行为等价」。
//
// oracle = 删除前的 catch 本地函数体，**逐字照抄**自 `git show f276fc8:src/modes/catch/CatchPlayfieldRenderer.ts`
// `:754`（常量）与 `:775-786`（函数体），只把函数名改成 `oldCatchCrop` 以免与被测导入重名。
// 不要"顺手整理"这段 oracle：它的价值就在于与旧字节一致。
//
// 判据：对每个（原生宽, 原生高, textureScale）组合，
//   - oracle 原样返回入参纹理（不裁）⇔ 共享实现也原样返回同一个对象（`===`）；
//   - 否则两者都返回新纹理，`frame` 的 x/y/width/height 逐项严格相等，且共享同一份 `source`。
// 矩阵刻意含：显示尺寸**正好等于 160** 的边界（160@1、320@2、240@1.5、120@0.75）、刚越界的 161、
// 非整数 scale（1.5、0.75、2.5、1/3——1/3 让 `width / scale` 不可精确表示）、单方向超限与双方向超限。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Texture, TextureSource, Rectangle } from 'pixi.js'
import { cropTextureToMaxDisplaySize } from './legacyTextureSize.ts'

// ---- oracle：f276fc8 catch 本地实现（逐字照抄，仅改名） ----
const TEXTURE_MAX_DISPLAY_SIZE = 160
function oldCatchCrop(texture: Texture, textureScale: number): Texture {
  const displayWidth = texture.width / textureScale
  const displayHeight = texture.height / textureScale
  if (displayWidth <= TEXTURE_MAX_DISPLAY_SIZE && displayHeight <= TEXTURE_MAX_DISPLAY_SIZE) return texture
  const maxNative = TEXTURE_MAX_DISPLAY_SIZE * textureScale
  const newWidth = Math.min(texture.width, maxNative)
  const newHeight = Math.min(texture.height, maxNative)
  return new Texture({
    source: texture.source,
    frame: new Rectangle(texture.width / 2 - newWidth / 2, texture.height / 2 - newHeight / 2, newWidth, newHeight),
  })
}
// ---- oracle 结束 ----

function makeTexture(width: number, height: number): Texture {
  return new Texture({ source: new TextureSource({ width, height, resolution: 1 }) })
}

const SIZES = [1, 63, 64, 120, 159, 160, 161, 200, 239, 240, 241, 319, 320, 321, 400, 480, 1024]
const SCALES = [1, 2, 1.5, 0.75, 2.5, 1 / 3]

test('D37：共享 cropTextureToMaxDisplaySize(…, 160) 与删除前的 catch 本地实现在尺寸 × scale 矩阵上逐项等价', () => {
  let compared = 0
  let cropped = 0
  let boundaryExact = 0
  for (const w of SIZES) {
    for (const h of SIZES) {
      for (const scale of SCALES) {
        const input = makeTexture(w, h)
        const expected = oldCatchCrop(input, scale)
        const actual = cropTextureToMaxDisplaySize(input, scale, TEXTURE_MAX_DISPLAY_SIZE)
        const label = `w=${w} h=${h} scale=${scale}`
        if (w / scale === 160 || h / scale === 160) boundaryExact++
        if (expected === input) {
          assert.strictEqual(actual, input, `${label}：旧实现不裁（原样返回），共享实现也必须原样返回同一个对象`)
        } else {
          cropped++
          assert.notStrictEqual(actual, input, `${label}：旧实现裁了，共享实现也必须返回新纹理`)
          assert.strictEqual(actual.source, expected.source, `${label}：必须共享同一份 source（不重新解码/上传）`)
          assert.strictEqual(actual.frame.x, expected.frame.x, `${label}：frame.x`)
          assert.strictEqual(actual.frame.y, expected.frame.y, `${label}：frame.y`)
          assert.strictEqual(actual.frame.width, expected.frame.width, `${label}：frame.width`)
          assert.strictEqual(actual.frame.height, expected.frame.height, `${label}：frame.height`)
        }
        compared++
      }
    }
  }
  // 矩阵自检：确认两条分支与"正好 160"边界都真的被覆盖到了，防止日后改矩阵把它们悄悄删掉。
  assert.strictEqual(compared, SIZES.length * SIZES.length * SCALES.length)
  assert.ok(cropped > 0 && cropped < compared, `矩阵必须同时覆盖"裁"与"不裁"两条分支（裁 ${cropped} / 共 ${compared}）`)
  assert.ok(boundaryExact > 0, '矩阵必须包含显示尺寸正好等于 160 的边界组合')
})

test('D37：显示尺寸正好 160 不裁、161 才裁（`<=` 边界，两份实现一致）', () => {
  for (const [w, scale] of [[160, 1], [320, 2], [240, 1.5], [120, 0.75]] as const) {
    const t = makeTexture(w, 10)
    assert.strictEqual(oldCatchCrop(t, scale), t, `oracle：${w}@${scale} 显示宽正好 160，不裁`)
    assert.strictEqual(cropTextureToMaxDisplaySize(t, scale, 160), t, `共享：${w}@${scale} 显示宽正好 160，不裁`)
  }
  const over = makeTexture(161, 10)
  const out = cropTextureToMaxDisplaySize(over, 1, 160)
  assert.notStrictEqual(out, over)
  assert.strictEqual(out.frame.width, 160)
  assert.strictEqual(out.frame.x, 0.5, '居中裁切：(161 - 160) / 2')
})
