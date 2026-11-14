import { test } from 'node:test'
import assert from 'node:assert/strict'
import { maniaPlayfieldFit } from './playfieldFit.ts'

// 期望值由官方公式手算（`ManiaPlayfieldAdjustmentContainer.cs:35-61` 与框架 `DrawSizePreservingFillContainer.cs:44-70`），算式写在注释里。
// 官方：宽高比 < 1 且只有一个舞台时 Strategy = Maximum，TargetDrawSize = (1024, base_width × max(舞台宽 / 宽高比 / (base_width × 0.9), 1))，base_width = 768 / 1.25 = 614.4；
// 其它情形 Minimum、TargetDrawSize 1024×768。内容缩放 = Minimum 取两轴「画布 / 目标」比值的小者、Maximum 取大者；内容尺寸 = 画布 / 缩放（`content.Size = 1 / Scale`，填满画布，没有偏移）。

function near(actual: number, expected: number, label: string, tol = 1e-9): void {
  assert.ok(Math.abs(actual - expected) < tol, `${label}: got ${actual}, want ${expected}`)
}

test('Minimum（48i）：1280×1024 → 缩放 min(1.25, 1.3333) = 1.25，内容框 1024 × 819.2 填满画布，没有偏移', () => {
  const fit = maniaPlayfieldFit({ canvasWidth: 1280, canvasHeight: 1024, stageCount: 1, stageWidth: 248 })
  near(fit.scale, 1.25, '缩放')
  near(fit.frameWidth, 1024, '框宽：1280 / 1.25')
  near(fit.frameHeight, 819.2, '框高：1024 / 1.25')
  near(fit.offsetX, 0, '横向偏移')
  near(fit.offsetY, 0, '纵向偏移')
})

test('Minimum（48i）：1920×1080 → 缩放 min(1.875, 1.40625) = 1.40625，内容框 1365.33 × 768，没有偏移', () => {
  const fit = maniaPlayfieldFit({ canvasWidth: 1920, canvasHeight: 1080, stageCount: 1, stageWidth: 248 })
  near(fit.scale, 1.40625, '缩放')
  near(fit.frameWidth, 1920 / 1.40625, '框宽：1365.333…')
  near(fit.frameHeight, 768, '框高')
  near(fit.offsetX, 0, '横向偏移')
  near(fit.offsetY, 0, '纵向偏移')
})

test('Minimum（48i）：960×540 → 缩放 0.703125，内容框 1365.33 × 768（宽于 4:3 时竖向不变，横向填满）', () => {
  const fit = maniaPlayfieldFit({ canvasWidth: 960, canvasHeight: 540, stageCount: 1, stageWidth: 248 })
  near(fit.scale, 0.703125, '缩放：min(960/1024, 540/768) = min(0.9375, 0.703125)')
  near(fit.frameWidth, 960 / 0.703125, '框宽')
  near(fit.frameHeight, 768, '框高')
  near(fit.offsetX, 0, '横向偏移')
  near(fit.offsetY, 0, '纵向偏移')
})

test('宽高比恰为 1：不算竖屏（官方 aspectRatio < 1f 为严格小于），走 Minimum：768×768 → 缩放 0.75，内容框 1024 × 1024', () => {
  const fit = maniaPlayfieldFit({ canvasWidth: 768, canvasHeight: 768, stageCount: 1, stageWidth: 248 })
  near(fit.scale, 0.75, '缩放')
  near(fit.frameWidth, 1024, '框宽')
  near(fit.frameHeight, 1024, '框高')
  near(fit.offsetY, 0, '纵向偏移')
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

test('900×1000：单舞台是 Maximum（与改动前相同）；双舞台是 Minimum，缩放 0.878906，内容框 1024 × 1137.78', () => {
  // 单舞台：宽高比 0.9；舞台宽 248：248 / 0.9 / 552.96 = 0.4983 < 1 → 目标高 614.4；缩放 = max(900/1024, 1000/614.4) = 1000/614.4 = 1.627604…；框 (552.96, 614.4)。
  const single = maniaPlayfieldFit({ canvasWidth: 900, canvasHeight: 1000, stageCount: 1, stageWidth: 248 })
  near(single.scale, 1000 / 614.4, '单舞台缩放')
  near(single.frameWidth, 552.96, '单舞台框宽', 1e-6)
  near(single.frameHeight, 614.4, '单舞台框高', 1e-6)
  near(single.offsetX + single.offsetY, 0, '单舞台没有偏移')
  // 双舞台（官方条件是 Stages.Count == 1）：Minimum，缩放 = min(900/1024, 1000/768) = 0.87890625；框 = (1024, 1000 / 0.87890625 = 1137.777…)。
  const dual = maniaPlayfieldFit({ canvasWidth: 900, canvasHeight: 1000, stageCount: 2, stageWidth: 248 })
  near(dual.scale, 0.87890625, '双舞台缩放')
  near(dual.frameWidth, 1024, '双舞台框宽')
  near(dual.frameHeight, 1000 / 0.87890625, '双舞台框高 1137.78')
  near(dual.offsetX, 0, '横向偏移')
  near(dual.offsetY, 0, '纵向偏移')
})

test('竖屏但双舞台：仍是 Minimum（官方条件是 Stages.Count == 1）：600×1200 → 缩放 0.5859375，内容框 1024 × 2048', () => {
  const fit = maniaPlayfieldFit({ canvasWidth: 600, canvasHeight: 1200, stageCount: 2, stageWidth: 800 })
  near(fit.scale, 0.5859375, '缩放')
  near(fit.frameWidth, 1024, '框宽')
  near(fit.frameHeight, 2048, '框高：1200 / 0.5859375')
  near(fit.offsetX, 0, '横向偏移')
  near(fit.offsetY, 0, '纵向偏移')
})
