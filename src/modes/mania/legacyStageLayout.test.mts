import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LEGACY_STAGE_PADDING,
  barLineAlphaAt,
  barLineSpec,
  judgementHintSpec,
  judgementLineSpec,
  keyImageSpec,
  stageEdgeSpec,
  stageForegroundSpec,
} from './legacyStageLayout.ts'

// 期望值一律写成字面量，手算过程写在注释里。
// 留白恒为 0（Stage.cs:176-183，LegacySkin.cs 无分支）；判定线 hint 缩放 0.9 × 1.6025（LegacyHitTarget.cs:45）；
// 小节线淡出 150 ms（DrawableBarLine.cs:54）；舞台边 X = ±0.05（LegacyStageBackground.cs:45、:52）；
// 舞台前景缩放 1.6（LegacyStageForeground.cs:31）。下面的像素位置是按官方锚点与 Origin 推的，待 B1 像素核对。

const EPS = 1e-9

function close(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${label}: got ${actual}, want ${expected}`)
}

test('留白恒为 0（旧版皮肤不读 StagePaddingTop/Bottom）', () => {
  assert.equal(LEGACY_STAGE_PADDING.top, 0)
  assert.equal(LEGACY_STAGE_PADDING.bottom, 0)
})

test('判定线透明度：显示为 0.9，不显示为 0；高 1', () => {
  assert.equal(judgementLineSpec({ direction: 'down', hitLineY: 618, show: true }).alpha, 0.9)
  assert.equal(judgementLineSpec({ direction: 'down', hitLineY: 618, show: false }).alpha, 0)
  assert.equal(judgementLineSpec({ direction: 'down', hitLineY: 618, show: true }).heightPx, 1)
})

test('判定线位置：下行线在判定线之下 [618, 619]；上行线在判定线之上 [149, 150]', () => {
  // 手算：下行线 Box 的顶在判定线 618，高 1，占 [618, 619]。
  // 上行：directionContainer 锚在判定线 150、Scale −1，Box 翻到判定线之上，占 [149, 150]，顶为 149。
  assert.equal(judgementLineSpec({ direction: 'down', hitLineY: 618, show: true }).topY, 618)
  assert.equal(judgementLineSpec({ direction: 'up', hitLineY: 150, show: true }).topY, 149)
})

test('判定线 hint：缩放 1.44225（= 0.9 × 1.6025），居中于判定线；上行缩放为负', () => {
  // 手算：0.9 × 1.6025 = 1.44225。上行再乘 Scale −1 → −1.44225。
  close(judgementHintSpec({ direction: 'down', hitLineY: 618 }).scaleY, 1.44225, 'hint scale down')
  assert.equal(judgementHintSpec({ direction: 'down', hitLineY: 618 }).centreY, 618)
  close(judgementHintSpec({ direction: 'up', hitLineY: 150 }).scaleY, -1.44225, 'hint scale up')
})

test('旧版小节线：高 BarLineHeight，透明度 1', () => {
  // 手算：BarLineHeight 取 1.2（缺省）。
  assert.deepEqual(barLineSpec({ heightPx: 1.2 }), { heightPx: 1.2, alpha: 1 })
})

test('小节线淡出：−1、0 为 1；75 为 0.5；150 为 0；200 为 0', () => {
  // 手算：起始之前（−1）为 1；起始（0）为 1；75 ms 为 1 − 75/150 = 0.5；150 ms 为 1 − 150/150 = 0；200 ms 已满 150，为 0。
  assert.equal(barLineAlphaAt(-1), 1)
  assert.equal(barLineAlphaAt(0), 1)
  assert.equal(barLineAlphaAt(75), 0.5)
  assert.equal(barLineAlphaAt(150), 0)
  assert.equal(barLineAlphaAt(200), 0)
})

test('舞台边：左右图的位置与纵向缩放（舞台左 100、右 500、顶 60、高 648；图宽 40、高 324）', () => {
  // 手算（左图）：x = 舞台左 100 + X 0.05 − 图宽 40 = 60.05；右边 60.05 + 40 = 100.05 = 舞台左 + 0.05（略伸进舞台 0.05）。
  //   y = 舞台顶 60。scaleY = 舞台高 648 / 图高 324 = 2。
  // 手算（右图）：x = 舞台右 500 − 0.05 = 499.95（左边略伸进舞台 0.05，与左图对称）。y = 60，scaleY = 2。
  const left = stageEdgeSpec({ side: 'left', stageLeftX: 100, stageRightX: 500, stageTopY: 60, stageHeightPx: 648, textureWidthPx: 40, textureHeightPx: 324 })
  const right = stageEdgeSpec({ side: 'right', stageLeftX: 100, stageRightX: 500, stageTopY: 60, stageHeightPx: 648, textureWidthPx: 40, textureHeightPx: 324 })
  close(left.x, 60.05, 'left x')
  close(left.y, 60, 'left y')
  close(left.scaleY, 2, 'left scaleY')
  close(right.x, 499.95, 'right x')
  close(right.y, 60, 'right y')
  close(right.scaleY, 2, 'right scaleY')
})

test('舞台前景：缩放 1.6；下行锚在舞台底，上行锚在舞台顶', () => {
  // 手算：下行锚 1（底），y = 舞台底 708；上行锚 0（顶），y = 舞台顶 60；两者缩放都是 1.6。
  assert.deepEqual(stageForegroundSpec({ direction: 'down', stageTopY: 60, stageBottomY: 708 }), { anchorY: 1, y: 708, scale: 1.6 })
  assert.deepEqual(stageForegroundSpec({ direction: 'up', stageTopY: 60, stageBottomY: 708 }), { anchorY: 0, y: 60, scale: 1.6 })
})

test('键位区：下行图的底边贴列底（y = 700），图向上画、缩放 1；上行贴列顶（y = 100）、缩放 −1', () => {
  // 手算：列顶 100、列底 700、列宽 48、图高 60。
  //   下行：原点（底边）在 y = 700，scaleY = 1，图占 [640, 700]。
  //   上行：原点在 y = 100，scaleY = −1，图翻到下方，占 [100, 160]。
  // 两种都是宽 48（铺满列宽）、高 60（照图高）。
  assert.deepEqual(
    keyImageSpec({ direction: 'down', columnTopY: 100, columnBottomY: 700, columnWidthPx: 48, textureHeightPx: 60 }),
    { anchorY: 1, y: 700, scaleY: 1, widthPx: 48, heightPx: 60 },
  )
  assert.deepEqual(
    keyImageSpec({ direction: 'up', columnTopY: 100, columnBottomY: 700, columnWidthPx: 48, textureHeightPx: 60 }),
    { anchorY: 1, y: 100, scaleY: -1, widthPx: 48, heightPx: 60 },
  )
})
