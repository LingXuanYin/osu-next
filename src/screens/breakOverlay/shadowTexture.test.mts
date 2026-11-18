// 248：阴影位图只写一次、读一次，画布必须留在 CPU（`willReadFrequently: true`），否则 `toDataURL` 要同步等 GPU 回读（243 的 profile：约 51 ms）。
// 这里用假 `document` 记下 `getContext` 的参数与 `putImageData` 收到的像素：参数是接缝，像素逐字节与「手算公式」比（不 import 被测模块的像素循环）。
// 像素的期望值不引用 `breakOverlayModel.ts` 的 `shadowAlphaAt`，按 `breakShadow.test.mts` 头注释里的代入自己算一遍。

import { test } from 'node:test'
import assert from 'node:assert/strict'

interface FakeContext {
  createImageData(width: number, height: number): { data: Uint8ClampedArray; width: number; height: number }
  putImageData(image: { data: Uint8ClampedArray }, x: number, y: number): void
}

function installFakeDocument(): { contextArgs: unknown[][]; written: Uint8ClampedArray[]; size: { width: number; height: number }; restore(): void } {
  const record = { contextArgs: [] as unknown[][], written: [] as Uint8ClampedArray[], size: { width: 0, height: 0 } }
  const ctx: FakeContext = {
    createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
    putImageData: (image) => {
      record.written.push(image.data)
    },
  }
  const canvas = {
    width: 0,
    height: 0,
    getContext(...args: unknown[]) {
      record.contextArgs.push(args)
      record.size = { width: this.width, height: this.height }
      return ctx
    },
    toDataURL: () => 'data:image/png;base64,FAKE',
  }
  const g = globalThis as { document?: unknown }
  const previous = g.document
  g.document = { createElement: () => canvas }
  return Object.assign(record, {
    restore() {
      if (previous === undefined) delete g.document
      else g.document = previous
    },
  })
}

/** 手算：官方 EdgeEffect（80×4、Radius 260、Roundness 12）逐点的 alpha（0..1）。 */
function referenceAlpha(x: number, y: number): number {
  const dx = Math.max(0, Math.abs(x) - 26)
  const dy = Math.abs(y) + 12
  const dist = Math.hypot(dx, dy) / 260
  const a = Math.min(274 / 260 - dist, 1)
  return a <= 0 ? 0 : a * a
}

// 模块级缓存只生成一次，所以参数与像素在同一次生成里一起查。
test('阴影位图：画布用 willReadFrequently；300×262、rgb 51、alpha 逐像素 = round(手算 alpha × 0.8 × 255)', async () => {
  const fake = installFakeDocument()
  try {
    const { breakShadowTextureUrl } = await import('./shadowTexture.ts')
    assert.equal(breakShadowTextureUrl(), 'url(data:image/png;base64,FAKE)')
    assert.equal(fake.contextArgs.length, 1)
    assert.deepEqual(fake.contextArgs[0], ['2d', { willReadFrequently: true }])
    assert.deepEqual(fake.size, { width: 300, height: 262 })
    assert.equal(fake.written.length, 1)
    const data = fake.written[0]!
    assert.equal(data.length, 300 * 262 * 4)
    let mismatches = 0
    for (let py = 0; py < 262; py++) {
      for (let px = 0; px < 300; px++) {
        const o = (py * 300 + px) * 4
        const x = (px + 0.5) / 0.5 - 300
        const y = (py + 0.5) / 0.5 - 262
        const expected = Math.round(referenceAlpha(x, y) * 0.8 * 255)
        if (data[o] !== 51 || data[o + 1] !== 51 || data[o + 2] !== 51 || Math.abs(data[o + 3]! - expected) > 0) mismatches++
      }
    }
    assert.equal(mismatches, 0, `${mismatches} 个像素与手算不同`)
    // 抽几个点：中心不透明度 round(0.8×255) = 204，四角为 0。
    assert.equal(data[(131 * 300 + 150) * 4 + 3], 204)
    assert.equal(data[3], 0)
    assert.equal(data[(300 * 262 - 1) * 4 + 3], 0)
  } finally {
    fake.restore()
  }
})
