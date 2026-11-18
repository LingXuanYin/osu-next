// 248：`Playfield.json` 外框的量取（布局坐标，不含变换）。期望值手算：1280×720 的舞台，osu playfield 的 512×384 落在画布 (256, 84)–(1024, 660)
// （游戏区缩放 min(1280/640, 720/480) = 1.5，宽 512 × 1.5 = 768、高 384 × 1.5 = 576）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layoutBoxOf, playfieldFrameStyle, type OffsetNode } from './playfieldFrame.ts'

function node(fields: Partial<OffsetNode>, offsetParent: OffsetNode | null = null): OffsetNode {
  return { offsetLeft: 0, offsetTop: 0, offsetWidth: 0, offsetHeight: 0, clientLeft: 0, clientTop: 0, offsetParent, ...fields }
}

function parse(style: string | null): Record<string, number> {
  assert.ok(style !== null)
  const out: Record<string, number> = {}
  for (const part of style.split(';')) {
    const [key, value] = part.split(':')
    out[key!] = parseFloat(value!)
  }
  return out
}

function near(actual: number | undefined, expected: number, message: string): void {
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-9, `${message}：期望 ${expected}，实际 ${actual}`)
}

test('layoutBoxOf：沿 offsetParent 链累加位置与边框，尺寸取元素自己的布局尺寸', () => {
  const page = node({ offsetWidth: 1280, offsetHeight: 720 })
  const container = node({ offsetLeft: 10, offsetTop: 20, offsetWidth: 1000, offsetHeight: 600, clientLeft: 2, clientTop: 3 }, page)
  const el = node({ offsetLeft: 5, offsetTop: 7, offsetWidth: 100, offsetHeight: 50 }, container)
  assert.deepEqual(layoutBoxOf(el), { left: 5 + 10 + 2, top: 7 + 20 + 3, width: 100, height: 50 })
  assert.deepEqual(layoutBoxOf(page), { left: 0, top: 0, width: 1280, height: 720 })
})

test('playfieldFrameStyle：非 osu 玩法铺满舞台，百分比相对根节点布局盒', () => {
  const style = parse(playfieldFrameStyle({ left: 0, top: 0, width: 1280, height: 720 }, { left: 0, top: 0, width: 1280, height: 720, clientWidth: 1280, clientHeight: 720 }, false))
  assert.deepEqual(style, { left: 0, top: 0, width: 100, height: 100 })
})

test('playfieldFrameStyle：osu 取 512×384 的 playfield 边框', () => {
  const style = parse(playfieldFrameStyle({ left: 0, top: 0, width: 1280, height: 720 }, { left: 0, top: 0, width: 1280, height: 720, clientWidth: 1280, clientHeight: 720 }, true))
  near(style.left, (256 / 1280) * 100, 'left')
  near(style.top, (84 / 720) * 100, 'top')
  near(style.width, (768 / 1280) * 100, 'width')
  near(style.height, (576 / 720) * 100, 'height')
})

test('playfieldFrameStyle：舞台相对根节点有偏移时扣掉根节点的位置', () => {
  const style = parse(playfieldFrameStyle({ left: 100, top: 50, width: 1280, height: 720 }, { left: 140, top: 80, width: 1280, height: 720, clientWidth: 1280, clientHeight: 720 }, false))
  near(style.left, (40 / 1280) * 100, 'left')
  near(style.top, (30 / 720) * 100, 'top')
})

test('playfieldFrameStyle：根节点或舞台还没有布局尺寸时不给值（保持上一次）', () => {
  const stage = { left: 0, top: 0, width: 1280, height: 720, clientWidth: 1280, clientHeight: 720 }
  assert.equal(playfieldFrameStyle({ left: 0, top: 0, width: 0, height: 0 }, stage, false), null)
  assert.equal(playfieldFrameStyle({ left: 0, top: 0, width: 1280, height: 720 }, { ...stage, clientWidth: 0 }, true), null)
})
