// 36c 2a：故事板渲染器纯函数的单测。期望值来自官方源码的转写（位标志版 `AdjustOrigin`）与手算。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  VISIBILITY_CUTOFF,
  adjustOrigin,
  animationFrameIndex,
  canvasMaskRect,
  colourToTint,
  isPresent,
  layerMasks,
  officialAlpha,
  orderedLayers,
  originAnchor,
  spriteFramePath,
  spriteFramePaths,
} from './math.ts'
import { computeCanvas } from '../../storyboard/layout.ts'
import type { StoryboardOrigin } from '../../storyboard/types.ts'
import { makeLayer, makeSprite } from './fixtures.ts'

// ---------------------------------------------------------------------------
// AdjustOrigin：对照官方位标志实现（StoryboardExtensions.cs:19-40）
// ---------------------------------------------------------------------------
const X0 = 1, X1 = 2, X2 = 4, Y0 = 8, Y1 = 16, Y2 = 32
const NAME_TO_FLAGS: Record<StoryboardOrigin, number> = {
  TopLeft: X0 | Y0,
  TopCentre: X1 | Y0,
  TopRight: X2 | Y0,
  CentreLeft: X0 | Y1,
  Centre: X1 | Y1,
  CentreRight: X2 | Y1,
  BottomLeft: X0 | Y2,
  BottomCentre: X1 | Y2,
  BottomRight: X2 | Y2,
}
const FLAGS_TO_NAME = new Map(Object.entries(NAME_TO_FLAGS).map(([k, v]) => [v, k as StoryboardOrigin]))

/** 官方 `AdjustOrigin` 的逐行转写（`HasFlag` = 位与）。 */
function officialAdjustOrigin(origin: number, vsx: number, vsy: number, flipH: boolean, flipV: boolean): number {
  if (flipH !== vsx < 0) {
    if (origin & X0) origin = X2 | (origin & (Y0 | Y1 | Y2))
    else if (origin & X2) origin = X0 | (origin & (Y0 | Y1 | Y2))
  }
  if (flipV !== vsy < 0) {
    if (origin & Y0) origin = Y2 | (origin & (X0 | X1 | X2))
    else if (origin & Y2) origin = Y0 | (origin & (X0 | X1 | X2))
  }
  return origin
}

test('adjustOrigin：九个原点 × 翻转 × 向量缩放符号（共 144 种）与官方位标志实现逐一相同', () => {
  let n = 0
  for (const name of Object.keys(NAME_TO_FLAGS) as StoryboardOrigin[]) {
    for (const flipH of [false, true]) {
      for (const flipV of [false, true]) {
        for (const vsx of [1, -1, 0.5]) {
          for (const vsy of [1, -1]) {
            const expected = FLAGS_TO_NAME.get(officialAdjustOrigin(NAME_TO_FLAGS[name], vsx, vsy, flipH, flipV))
            assert.equal(adjustOrigin(name, { x: vsx, y: vsy }, flipH, flipV), expected, `${name} flipH=${flipH} flipV=${flipV} vs=(${vsx},${vsy})`)
            n++
          }
        }
      }
    }
  }
  assert.equal(n, 9 * 2 * 2 * 3 * 2)
})

test('adjustOrigin：具体例子——左上角翻转后变右上；两者同时（翻转 + 负缩放）等于没翻；居中不变', () => {
  assert.equal(adjustOrigin('TopLeft', { x: 1, y: 1 }, true, false), 'TopRight')
  assert.equal(adjustOrigin('TopLeft', { x: -1, y: 1 }, false, false), 'TopRight')
  assert.equal(adjustOrigin('TopLeft', { x: -1, y: 1 }, true, false), 'TopLeft')
  assert.equal(adjustOrigin('BottomRight', { x: 1, y: 1 }, false, true), 'TopRight')
  assert.equal(adjustOrigin('BottomRight', { x: 1, y: 1 }, true, true), 'TopLeft')
  assert.equal(adjustOrigin('Centre', { x: 1, y: 1 }, true, true), 'Centre')
  assert.equal(adjustOrigin('TopCentre', { x: 1, y: 1 }, true, false), 'TopCentre')
  assert.equal(adjustOrigin('TopCentre', { x: 1, y: 1 }, false, true), 'BottomCentre')
})

test('originAnchor：九个原点 → (0|0.5|1, 0|0.5|1)', () => {
  assert.deepEqual([...originAnchor('TopLeft')], [0, 0])
  assert.deepEqual([...originAnchor('Centre')], [0.5, 0.5])
  assert.deepEqual([...originAnchor('BottomRight')], [1, 1])
  assert.deepEqual([...originAnchor('CentreLeft')], [0, 0.5])
  assert.deepEqual([...originAnchor('TopCentre')], [0.5, 0])
  // 未知原点（解析器之外的脏数据）退回左上，与官方 `Anchor.TopLeft` 默认一致。
  assert.deepEqual([...originAnchor('Bogus' as StoryboardOrigin)], [0, 0])
  for (const name of Object.keys(NAME_TO_FLAGS) as StoryboardOrigin[]) {
    const f = NAME_TO_FLAGS[name]
    const [ax, ay] = originAnchor(name)
    assert.equal(ax, f & X0 ? 0 : f & X1 ? 0.5 : 1)
    assert.equal(ay, f & Y0 ? 0 : f & Y1 ? 0.5 : 1)
  }
})

// ---------------------------------------------------------------------------
// alpha：原值 min(1, α) → 新值 α>1 ? α%1 : α（DEBTS D186）
// ---------------------------------------------------------------------------
test('officialAlpha：>1 取小数部分（闪烁语义），≤1 原样；恰好 1 仍是 1', () => {
  assert.equal(officialAlpha(0.3), 0.3)
  assert.equal(officialAlpha(0), 0)
  assert.equal(officialAlpha(-0.5), -0.5)
  assert.equal(officialAlpha(1), 1)
  assert.ok(Math.abs(officialAlpha(1.5) - 0.5) < 1e-12)
  assert.ok(Math.abs(officialAlpha(2.25) - 0.25) < 1e-12)
  assert.equal(officialAlpha(2), 0)
  assert.equal(officialAlpha(3), 0)
  // 与旧实现 Math.min(1, α) 的差：α=1.5 旧值 1、新值 0.5。
  assert.notEqual(officialAlpha(1.5), Math.min(1, 1.5))
})

test('isPresent：alpha 须大于 0.0001 且两个缩放分量非零（官方 Drawable.IsPresent）', () => {
  assert.equal(VISIBILITY_CUTOFF, 0.0001)
  assert.equal(isPresent(1, 1, 1), true)
  assert.equal(isPresent(0.0001, 1, 1), false, '恰好等于阈值不算在场（严格大于）')
  assert.equal(isPresent(0.00011, 1, 1), true)
  assert.equal(isPresent(0, 1, 1), false)
  assert.equal(isPresent(1, 0, 1), false)
  assert.equal(isPresent(1, 1, 0), false)
  assert.equal(isPresent(1, -1, -2), true, '负缩放（翻转）仍在场')
})

// ---------------------------------------------------------------------------
// 颜色
// ---------------------------------------------------------------------------
test('colourToTint：四舍五入到 8 位并夹到 0..255', () => {
  assert.equal(colourToTint(255, 255, 255), 0xffffff)
  assert.equal(colourToTint(255, 128, 0), 0xff8000)
  assert.equal(colourToTint(127.5, 127.4, 0.5), 0x807f01)
  assert.equal(colourToTint(-10, 300, 12.6), 0x00ff0d)
})

// ---------------------------------------------------------------------------
// 动画帧（逻辑搬自旧 StoryboardView；这里钉住行为）
// ---------------------------------------------------------------------------
test('animationFrameIndex：LoopForever 按帧延迟循环；LoopOnce 停在最后一帧；播放起点是 EarliestTransformTime', () => {
  const loop = makeSprite({ kind: 'animation', frameCount: 3, frameDelayMs: 100, loopType: 'LoopForever' })
  assert.equal(animationFrameIndex(loop, 1000, 1000), 0)
  assert.equal(animationFrameIndex(loop, 1099, 1000), 0)
  assert.equal(animationFrameIndex(loop, 1100, 1000), 1)
  assert.equal(animationFrameIndex(loop, 1299, 1000), 2)
  assert.equal(animationFrameIndex(loop, 1300, 1000), 0, '循环回到第 0 帧')
  assert.equal(animationFrameIndex(loop, 900, 1000), 0, '起点之前不倒着播')
  const once = makeSprite({ kind: 'animation', frameCount: 3, frameDelayMs: 100, loopType: 'LoopOnce' })
  assert.equal(animationFrameIndex(once, 1299, 1000), 2)
  assert.equal(animationFrameIndex(once, 1300, 1000), 2, '恰好播完一圈时停在最后一帧，不越界到第 3 帧')
  assert.equal(animationFrameIndex(once, 5000, 1000), 2)
  const still = makeSprite({ kind: 'sprite' })
  assert.equal(animationFrameIndex(still, 9999, 0), 0)
  const oneFrame = makeSprite({ kind: 'animation', frameCount: 1, frameDelayMs: 100 })
  assert.equal(animationFrameIndex(oneFrame, 9999, 0), 0)
  // 帧延迟为 0（谱面作者的脏数据）：恒为第 0 帧，不出 NaN、不越界；非动画精灵即使带着多帧字段也是 0。
  for (const loopType of ['LoopForever', 'LoopOnce'] as const) {
    const zeroDelay = makeSprite({ kind: 'animation', frameCount: 3, frameDelayMs: 0, loopType })
    assert.equal(animationFrameIndex(zeroDelay, 5000, 0), 0, loopType)
  }
  const fakeMulti = makeSprite({ kind: 'sprite', frameCount: 3, frameDelayMs: 100 })
  assert.equal(animationFrameIndex(fakeMulti, 150, 0), 0)
})

test('animationFrameIndex：实际帧数可以由调用方给（37c：UseSkinSprites 的帧数取皮肤里连续有几张，不是 FrameCount）；循环周期按实际帧数算', () => {
  const loop = makeSprite({ kind: 'animation', frameCount: 9, frameDelayMs: 100, loopType: 'LoopForever' })
  assert.equal(animationFrameIndex(loop, 1100, 1000, 2), 1)
  assert.equal(animationFrameIndex(loop, 1200, 1000, 2), 0, '2 帧一圈，不是 9 帧')
  const once = makeSprite({ kind: 'animation', frameCount: 9, frameDelayMs: 100, loopType: 'LoopOnce' })
  assert.equal(animationFrameIndex(once, 5000, 1000, 2), 1, '停在实际的最后一帧')
  assert.equal(animationFrameIndex(loop, 5000, 1000, 1), 0)
})

test('spriteFramePaths（D374）：帧数 ≤ 0 的动画没有帧（不再保底预载一帧）', () => {
  assert.deepEqual(spriteFramePaths(makeSprite({ kind: 'animation', path: 'sb/boom.png', frameCount: 0 })), [])
  assert.deepEqual(spriteFramePaths(makeSprite({ kind: 'animation', path: 'sb/boom.png', frameCount: -2 })), [])
})

test('spriteFramePath：动画每帧都在扩展名前插入序号（含第 0 帧），普通精灵原样', () => {
  const anim = makeSprite({ kind: 'animation', path: 'sb/boom.png', frameCount: 3, frameDelayMs: 50 })
  assert.equal(spriteFramePath(anim, 0), 'sb/boom0.png')
  assert.equal(spriteFramePath(anim, 2), 'sb/boom2.png')
  assert.deepEqual(spriteFramePaths(anim), ['sb/boom0.png', 'sb/boom1.png', 'sb/boom2.png'])
  const plain = makeSprite({ path: 'sb/a.png' })
  assert.equal(spriteFramePath(plain, 7), 'sb/a.png')
  assert.deepEqual(spriteFramePaths(plain), ['sb/a.png'])
  const plainMulti = makeSprite({ kind: 'sprite', path: 'sb/a.png', frameCount: 3, frameDelayMs: 100 })
  assert.deepEqual(spriteFramePaths(plainMulti), ['sb/a.png'], '非动画精灵只有一帧')
})

// ---------------------------------------------------------------------------
// 图层
// ---------------------------------------------------------------------------
test('orderedLayers：按 depth 降序（最深最先画），自定义层（负深度）在 Foreground 之前面；scope 把 Overlay 单独分出去', () => {
  const layers = [
    makeLayer('Foreground', []),
    makeLayer('Overlay', []),
    makeLayer('Video', []),
    makeLayer('Pass', []),
    makeLayer('Background', []),
    makeLayer('Fail', []),
    makeLayer('Custom1', [], { depth: -1 }),
    makeLayer('Custom2', [], { depth: -2 }),
  ]
  assert.deepEqual(
    orderedLayers(layers, 'underlay').map((l) => l.name),
    ['Video', 'Background', 'Fail', 'Pass', 'Foreground', 'Custom1', 'Custom2'],
  )
  assert.deepEqual(
    orderedLayers(layers, 'overlay').map((l) => l.name),
    ['Overlay'],
  )
})

test('orderedLayers：深度相同保持原顺序（稳定）', () => {
  const layers = [makeLayer('A', [], { depth: 1 }), makeLayer('B', [], { depth: 1 }), makeLayer('C', [], { depth: 1 })]
  assert.deepEqual(
    orderedLayers(layers, 'underlay').map((l) => l.name),
    ['A', 'B', 'C'],
  )
})

test('layerMasks：只有 Video 层不遮罩（官方 StoryboardVideoLayer 传 masking=false）', () => {
  for (const name of ['Background', 'Fail', 'Pass', 'Foreground', 'Overlay', 'Custom']) assert.equal(layerMasks(makeLayer(name, [])), true, name)
  assert.equal(layerMasks(makeLayer('Video', [])), false)
})

test('canvasMaskRect：取外层 4:3 / 16:9 画布，不是内层 640×480', () => {
  // 1920×1080 视口 + 4:3 故事板：画布 1440×1080，水平居中 offsetX=240。
  const c43 = canvasMaskRect(computeCanvas(1920, 1080, 4 / 3))
  assert.deepEqual(c43, { x: 240, y: 0, width: 1440, height: 1080 })
  // 16:9 故事板铺满 16:9 视口。
  const c169 = canvasMaskRect(computeCanvas(1920, 1080, 16 / 9))
  assert.deepEqual(c169, { x: 0, y: 0, width: 1920, height: 1080 })
  // 视口比画布窄：缩放取宽度。
  const narrow = canvasMaskRect(computeCanvas(800, 800, 4 / 3))
  assert.ok(Math.abs(narrow.width - 800) < 1e-9 && Math.abs(narrow.height - 600) < 1e-9)
  assert.ok(Math.abs(narrow.y - 100) < 1e-9)
})
