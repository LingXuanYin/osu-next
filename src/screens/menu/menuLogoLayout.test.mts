// D308：主菜单按钮行里 logo 占位的尺寸与按钮行偏移（seam：`facadeWidthFor`、`rowOffsetX`、`SIZE_FOR_FLOW`）。
//
// 官方（pinned-b11b274d）：
//   LogoTrackingContainer.cs:94  facade.SetSize(Logo.SizeForFlow * Logo.Scale.X)：占位尺寸每帧 = logo 的流尺寸 × logo 当前缩放。
//   ButtonSystem.cs:134          facade.Scale = 0.74：放进按钮区时再缩 0.74（FlowContainer 排版用带缩放的包围盒）。
//   ButtonSystem.cs:72           buttonArea.Flow.Position = (WEDGE_WIDTH × 2 − (BUTTON_WIDTH + SizeForFlow / 4), 0)。
//   OsuLogo.cs:42、:177          圆（本仓叫球）= 流尺寸 × SCALE_ADJUST（0.94）。
// 本仓 logo 在 scale 1 时的球径是 200（MAIN_MENU_LOGO_DIAMETER），所以流尺寸 = 200 / 0.94。
// 期望值直接用官方公式算，不 import 被测常量之外的东西。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { facadeWidthFor, rowOffsetX, SIZE_FOR_FLOW } from './menuLogoLayout.ts'

function near(actual: number, want: number, label: string): void {
  assert.ok(Math.abs(actual - want) < 1e-9, `${label}：应为 ${want}，实际 ${actual}`)
}

test('流尺寸 = 球径 200 / 0.94（OsuLogo 的圆是流尺寸的 0.94）', () => {
  near(SIZE_FOR_FLOW, 200 / 0.94, 'SIZE_FOR_FLOW')
})

test('占位宽 = 球径 / 0.94 × 0.74：展开态（球径 100）约 78.72 px，不再是布局直径 200', () => {
  near(facadeWidthFor(100), (100 / 0.94) * 0.74, '球径 100')
  near(facadeWidthFor(200), (200 / 0.94) * 0.74, '球径 200（Initial）')
  near(facadeWidthFor(0), 0, '球径 0')
})

test('按钮行偏移 = 20×2 − (140 + 流尺寸/4)（ButtonSystem.cs:72）：约 −153.19 px', () => {
  near(rowOffsetX(), 40 - (140 + 200 / 0.94 / 4), 'rowOffsetX')
})

test('展开态没有色带：占位的一半（39.36）比球半径（50）小，按钮内端（占位边缘再向里缩 20）藏在球底下', () => {
  // 开始游玩按钮的内端 = 占位右缘 − 20（Flow.Spacing = −WEDGE_WIDTH，ButtonArea.cs:45）；球右缘 = 球径 / 2。
  const buttonInnerEdge = facadeWidthFor(100) / 2 - 20
  assert.ok(buttonInnerEdge < 100 / 2, `按钮内端 ${buttonInnerEdge} 应在球半径 50 之内`)
})
