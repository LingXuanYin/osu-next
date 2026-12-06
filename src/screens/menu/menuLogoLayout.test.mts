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

// #159：手机视口里按钮系统的缩放。期望值手算：竖屏跨度 = 160 + 460 × 0.5 × 0.74 + 300 = 630.2；横屏 = 0.85 × 按钮区高 / 432.4。
test('#159 menuFitFor：桌面恒为 1；竖屏按宽度缩到整行放得下；横屏把 logo 缩到按钮区高的 0.85', async () => {
  const { menuFitFor, portraitRowOffsetX, PORTRAIT_ROW_SPAN_UNITS } = await import('./menuLogoLayout.ts')
  near(PORTRAIT_ROW_SPAN_UNITS, 160 + 460 * 0.5 * 0.74 + 300, '竖屏跨度')
  assert.equal(menuFitFor(null, 1365, 768), 1)
  near(menuFitFor('portrait', 492, 1024), (492 - 24) / (160 + 170.2 + 300), '竖屏 492 单位宽')
  assert.equal(menuFitFor('portrait', 900, 1024), 1) // 放得下就不缩
  near(menuFitFor('landscape', 1024, 330), (0.85 * 330) / 432.4, '横屏按钮区 330 单位高')
  assert.equal(menuFitFor('landscape', 1024, 768), 1)
  near(portraitRowOffsetX(), -70, '竖屏行偏移')
})

// #159：手机上底部文字的单位下限与底部条的预留高。期望值手算：12.5 单位的链接 × 0.96 = 12 px；
// 横屏预留 = 底边距 12 + 块高 104 + 间隔 8 = 124，第三方部署提示（与归属块并排）另加 24；竖屏 = 底边距 12 + 提示卡 64 + 间隔 8 + 归属块 140 + 间隔 8 = 232，第三方另加 140。
test('#159 phoneMenuTextUnit 不小于 0.96 px / 单位；bottomReserveUnits 横屏 124 / 148、竖屏 232 / 372、桌面 0', async () => {
  const { phoneMenuTextUnit, bottomReserveUnits } = await import('./menuLogoLayout.ts')
  assert.equal(phoneMenuTextUnit(0.82), 0.96)
  assert.equal(phoneMenuTextUnit(1.2), 1.2)
  assert.equal(bottomReserveUnits('landscape', false), 124)
  assert.equal(bottomReserveUnits('landscape', true), 148)
  assert.equal(bottomReserveUnits('portrait', false), 232)
  assert.equal(bottomReserveUnits('portrait', true), 372)
  assert.equal(bottomReserveUnits(null, true), 0)
})
