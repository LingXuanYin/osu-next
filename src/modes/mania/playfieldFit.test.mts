import { test } from 'node:test'
import assert from 'node:assert/strict'
import { maniaPlayfieldFit } from './playfieldFit.ts'

// 期望值由官方公式手算（`ManiaPlayfieldAdjustmentContainer.cs:30-53` 与框架 `DrawSizePreservingFillContainer.cs:46-70`），算式写在注释里。
// 官方：宽高比 < 1 且只有一个舞台时 Strategy = Maximum，TargetDrawSize = (1024, base_width × max(舞台宽 / 宽高比 / (base_width × 0.9), 1))，base_width = 768 / 1.25 = 614.4；
// 其它情形 Minimum、1024×768。内容缩放 = Maximum 取两轴比值的大者，内容尺寸 = 画布 / 缩放。

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: got ${actual}, want ${expected}`)
}

test('横屏：Minimum，1024×768 的框居中，缩放 = min(W/1024, H/768)（960×540 → 0.703125，横向偏移 120）', () => {
  const fit = maniaPlayfieldFit({ canvasWidth: 960, canvasHeight: 540, stageCount: 1, stageWidth: 248 })
  near(fit.scale, 0.703125, '缩放：min(960/1024, 540/768) = min(0.9375, 0.703125)')
  near(fit.frameWidth, 1024, '框宽')
  near(fit.frameHeight, 768, '框高')
  near(fit.offsetX, 120, '横向偏移：(960 − 1024 × 0.703125) / 2')
  near(fit.offsetY, 0, '纵向偏移：(540 − 768 × 0.703125) / 2')
})

test('竖屏单舞台、舞台窄：Maximum，目标高 = 614.4，缩放 = H / 614.4，框高 614.4，框宽 = 614.4 × 宽高比，没有偏移', () => {
  // 画布 600×1200：宽高比 0.5；舞台宽 248：248 / 0.5 / (614.4 × 0.9) = 496 / 552.96 = 0.897… < 1，所以 max(…, 1) = 1，目标高 614.4。
  // 缩放 = max(600/1024, 1200/614.4) = max(0.5859375, 1.953125) = 1.953125；框 = (600 / 1.953125, 1200 / 1.953125) = (307.2, 614.4)。
  const fit = maniaPlayfieldFit({ canvasWidth: 600, canvasHeight: 1200, stageCount: 1, stageWidth: 248 })
  near(fit.scale, 1.953125, '缩放')
  near(fit.frameWidth, 307.2, '框宽')
  near(fit.frameHeight, 614.4, '框高')
  near(fit.offsetX, 0, '横向偏移')
  near(fit.offsetY, 0, '纵向偏移')
})

test('竖屏单舞台、舞台宽：目标高按舞台宽放大，两侧各留 5%（舞台宽 = 框宽 × 0.9）', () => {
  // 画布 400×800：宽高比 0.5；舞台宽 494（7K：6 × 62 + 122 = 494）：494 / 0.5 / 552.96 = 988 / 552.96 = 1.78673… > 1，目标高 = 614.4 × 1.78673… = 988 / 0.9 = 1097.7777…
  // 缩放 = max(400/1024, 800 / 1097.7777…) = max(0.390625, 0.728744…) = 0.728744…（= 0.9 × 400 / 494）；框高 = 800 / 0.728744… = 1097.7777…；框宽 = 400 / 0.728744… = 548.888…（= 494 / 0.9）。
  const fit = maniaPlayfieldFit({ canvasWidth: 400, canvasHeight: 800, stageCount: 1, stageWidth: 494 })
  near(fit.scale, (0.9 * 400) / 494, '缩放')
  near(fit.frameWidth, 494 / 0.9, '框宽 = 舞台宽 / 0.9')
  near(fit.frameHeight, 988 / 0.9, '框高 = 舞台宽 / 宽高比 / 0.9')
  near(fit.offsetX, 0, '横向偏移')
  near(fit.offsetY, 0, '纵向偏移')
})

test('竖屏但双舞台：仍是 Minimum、1024×768（官方条件是 Stages.Count == 1）', () => {
  // 画布 600×1200：缩放 = min(600/1024, 1200/768) = 0.5859375；偏移 y = (1200 − 768 × 0.5859375) / 2 = 375。
  const fit = maniaPlayfieldFit({ canvasWidth: 600, canvasHeight: 1200, stageCount: 2, stageWidth: 800 })
  near(fit.scale, 0.5859375, '缩放')
  near(fit.frameWidth, 1024, '框宽')
  near(fit.frameHeight, 768, '框高')
  near(fit.offsetX, 0, '横向偏移')
  near(fit.offsetY, 375, '纵向偏移')
})

test('宽高比恰为 1：不算竖屏（官方 aspectRatio < 1f 为严格小于），走 Minimum', () => {
  // 画布 768×768：缩放 = min(768/1024, 768/768) = 0.75；偏移 y = (768 − 768 × 0.75) / 2 = 96。
  const fit = maniaPlayfieldFit({ canvasWidth: 768, canvasHeight: 768, stageCount: 1, stageWidth: 248 })
  near(fit.scale, 0.75, '缩放')
  near(fit.frameHeight, 768, '框高')
  near(fit.offsetY, 96, '纵向偏移')
})
