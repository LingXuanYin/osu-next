/**
 * `cssColour.ts` 的单测（段 4 修复轮 F2）。
 *
 * 纯函数（读回串转数字、哨兵的两次读回比较）用桩画布测；`cssColourToPixi` 在 Node 里没有 DOM，只测它「没有画布时返回 null」。
 * 真画布的归一化在浏览器里由 `tests/20h-mania-judgements.spec.ts` 的颜色用例覆盖（读像素，等于令牌色）。
 *
 * 用 Node 内置 `node:test` + `node:assert/strict`，`node --test src/design/cssColour.test.mts` 可单独跑。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canvasReadbackToPixi, cssColourToPixi, readCanvasColour, type FillStyleTarget } from './cssColour.ts'

/** 桩画布：只认表里的写法（像真画布一样把它们规范化），认不出的赋值被忽略、保留上一次的 `fillStyle`。 */
function stubCanvas(table: Readonly<Record<string, string>>): FillStyleTarget {
  const target = {
    current: '#000000',
    get fillStyle(): string {
      return this.current
    },
    set fillStyle(value: string) {
      const normal = table[value]
      if (normal !== undefined) this.current = normal
    },
  }
  return target as FillStyleTarget
}

const SENTINELS = { '#000001': '#000001', '#000002': '#000002' }

test('canvasReadbackToPixi：规范的 #rrggbb 转 0xRRGGBB', () => {
  assert.equal(canvasReadbackToPixi('#c0aff4'), 0xc0aff4)
  assert.equal(canvasReadbackToPixi('#69D39E'), 0x69d39e)
  assert.equal(canvasReadbackToPixi('  #000000 '), 0)
})

test('canvasReadbackToPixi：rgba(r, g, b, a) 带 alpha 时只取颜色', () => {
  assert.equal(canvasReadbackToPixi('rgba(192, 175, 244, 1)'), 0xc0aff4)
  assert.equal(canvasReadbackToPixi('rgba(255, 0, 0, 0.5)'), 0xff0000)
  assert.equal(canvasReadbackToPixi('rgb(1, 2, 3)'), 0x010203)
})

test('canvasReadbackToPixi：认不出的读回串返回 null', () => {
  assert.equal(canvasReadbackToPixi(''), null)
  assert.equal(canvasReadbackToPixi('#12345'), null)
  assert.equal(canvasReadbackToPixi('hsl(255 75% 82%)'), null)
  assert.equal(canvasReadbackToPixi('rgba(256, 0, 0, 1)'), null)
})

test('readCanvasColour：有效写法读回规范串，两次哨兵的结果一致', () => {
  const canvas = stubCanvas({ ...SENTINELS, 'hsl(255 75% 82%)': '#c0aff4', '#69d39e': '#69d39e' })
  assert.equal(readCanvasColour(canvas, 'hsl(255 75% 82%)'), '#c0aff4')
  assert.equal(readCanvasColour(canvas, '#69d39e'), '#69d39e')
})

test('readCanvasColour：无效写法返回 null（画布保留哨兵，两次读回不一样）', () => {
  const canvas = stubCanvas({ ...SENTINELS, 'hsl(255 75% 82%)': '#c0aff4' })
  assert.equal(readCanvasColour(canvas, 'not a colour'), null)
  assert.equal(readCanvasColour(canvas, ''), null)
})

test('readCanvasColour：值与哨兵相同时仍然有效（读回的就是那个哨兵色）', () => {
  const canvas = stubCanvas({ ...SENTINELS })
  assert.equal(readCanvasColour(canvas, '#000001'), '#000001')
})

test('cssColourToPixi：没有 DOM（纯单测）返回 null，任何写法都一样', () => {
  assert.equal(cssColourToPixi('#c0aff4'), null)
  assert.equal(cssColourToPixi('hsl(255 75% 82%)'), null)
  assert.equal(cssColourToPixi(''), null)
})
