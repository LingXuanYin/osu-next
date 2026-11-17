// D308：主菜单按钮行里 logo 占位的尺寸与按钮行偏移（seam：`facadeWidthFor`、`rowOffsetX`、`SIZE_FOR_FLOW`、`MAIN_MENU_LOGO_DIAMETER`）。
//
// 官方（pinned-b11b274d）：
//   LogoTrackingContainer.cs:94  facade.SetSize(Logo.SizeForFlow * Logo.Scale.X)：占位尺寸每帧 = logo 的流尺寸 × logo 当前缩放。
//   ButtonSystem.cs:134          facade.Scale = 0.74：放进按钮区时再缩 0.74（FlowContainer 排版用带缩放的包围盒）。
//   ButtonSystem.cs:72           buttonArea.Flow.Position = (WEDGE_WIDTH × 2 − (BUTTON_WIDTH + SizeForFlow / 4), 0)。
//   OsuLogo.cs:42、:177          圆（本仓叫球）= 流尺寸 × SCALE_ADJUST（0.94）。
//   OsuLogo.cs:76                SizeForFlow = logo 贴图的 DrawSize（AutoSize），即贴图边长；本仓的代用值 460（`IntroSequence.cs:21` 的 logo_size，
//                                与选歌页、过渡屏、频谱环同一个数，来历见 `logoVisualiser.ts` 的 `LOGO_REFERENCE_SIZE`）。
// 134：主菜单 logo 在 scale 1（Initial，`ButtonSystem.cs:474`）时的球径 = 460 × 0.94 = 432.4 个屏幕单位；此前是 200。
// 期望值直接用官方公式算，不 import 被测常量之外的东西。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { facadeWidthFor, MAIN_MENU_LOGO_DIAMETER, rowOffsetX, SIZE_FOR_FLOW } from './menuLogoLayout.ts'

function near(actual: number, want: number, label: string): void {
  assert.ok(Math.abs(actual - want) < 1e-9, `${label}：应为 ${want}，实际 ${actual}`)
}

test('134：Initial 的球径 = 贴图边长 460 × 0.94 = 432.4 个屏幕单位（OsuLogo.cs:42、IntroSequence.cs:21）', () => {
  near(MAIN_MENU_LOGO_DIAMETER, 432.4, 'MAIN_MENU_LOGO_DIAMETER')
})

test('流尺寸 = 贴图边长 460（球径 / 0.94）', () => {
  near(SIZE_FOR_FLOW, 460, 'SIZE_FOR_FLOW')
})

test('占位宽 = 球径 / 0.94 × 0.74：展开态（scale 0.5，球径 216.2）是 170.2 个单位', () => {
  near(facadeWidthFor(216.2), 460 * 0.5 * 0.74, '球径 216.2（TopLevel）')
  near(facadeWidthFor(432.4), 460 * 0.74, '球径 432.4（Initial）')
  near(facadeWidthFor(0), 0, '球径 0')
})

test('按钮行偏移 = 20×2 − (140 + 460/4)（ButtonSystem.cs:72）= −215 个单位', () => {
  near(rowOffsetX(), -215, 'rowOffsetX')
})

test('展开态没有色带：占位的一半比球半径小，按钮内端（占位边缘再向里缩 20）藏在球底下', () => {
  // 开始游玩按钮的内端 = 占位右缘 − 20（Flow.Spacing = −WEDGE_WIDTH，ButtonArea.cs:45）；球右缘 = 球径 / 2。
  const ball = 432.4 * 0.5
  const buttonInnerEdge = facadeWidthFor(ball) / 2 - 20
  assert.ok(buttonInnerEdge < ball / 2, `按钮内端 ${buttonInnerEdge} 应在球半径 ${ball / 2} 之内`)
})
