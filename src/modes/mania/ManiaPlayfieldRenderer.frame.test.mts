// 48i：mania 的内容框照官方填满画布（Minimum 支也是画布 / 缩放），双舞台在两等分格里各自居中。真实的 `ManiaPlayfieldRenderer`，
// 断言读渲染器写进 Pixi 的状态（`__owManiaArgon` 的舞台带与判定线、`__owManiaColumns` 的列矩形，画布像素）。期望值按官方手算写死：
//   - `ManiaPlayfieldAdjustmentContainer.cs:54-60` + 框架 `DrawSizePreservingFillContainer.cs:44-70`：Minimum 缩放 = min(W / 1024, H / 768)，内容框 = 画布 / 缩放，无偏移；
//   - `ManiaPlayfield.cs:63-80`：一行的 GridContainer 把内容框宽等分成舞台数那么多格；`Stage.cs:70-73`：舞台 Anchor = Origin = Centre，宽度自适应 → 第 i 个舞台的中心 = (i + 0.5) × 内容框宽 / 舞台数；
//   - 内置外观（Argon）：每列宽 60、左右各留 1（舞台宽 = 列数 × 62），舞台上下各留 30，判定线在舞台下沿之上 110（`ManiaArgonSkinTransformer.cs:142-155`、`Stage.cs:38`）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { ManiaArgonReading, ManiaColumnReading } from './ManiaPlayfieldRenderer.ts'
import { createManiaRenderer, installManiaStubs, readColumnsHook, settleTextures, stubRuleset } from './maniaRendererTestKit.mts'
import { resetSettingsStoreForTest } from '../../settings/store.ts'

function near(actual: number, expected: number, label: string, tol = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: got ${actual}, want ${expected}`)
}

function readArgon(): ManiaArgonReading {
  const fn = (globalThis as unknown as { window?: { __owManiaArgon?: () => ManiaArgonReading } }).window?.__owManiaArgon
  assert.ok(fn, '渲染器应当已经把 __owManiaArgon 装到 window 上')
  return fn()
}

async function setup(t: TestContext, width: number, height: number) {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  const renderer = await createManiaRenderer(width, height)
  kit.onCleanup(() => renderer.dispose())
  await settleTextures()
  return renderer
}

/** 每个舞台的中心 x（画布像素）：最左列左缘减左列距 1、最右列右缘加右列距 1，取中点。 */
function stageCentres(cols: readonly ManiaColumnReading[], scale: number): number[] {
  return [0, 1]
    .map((stage) => cols.filter((c) => c.stage === stage))
    .filter((cs) => cs.length > 0)
    .map((cs) => (Math.min(...cs.map((c) => c.x)) - scale + Math.max(...cs.map((c) => c.x + c.width)) + scale) / 2)
}

test('双舞台（12K = 6 + 6）1280×720：缩放 0.9375、内容框宽 1365.33；两个舞台中心在 341.33 与 1024 单位，即画布 320 与 960 px', async (t) => {
  const renderer = await setup(t, 1280, 720)
  renderer.render(stubRuleset(12, 2), 1000)
  const centres = stageCentres(readColumnsHook(), 0.9375)
  assert.equal(centres.length, 2)
  near(centres[0]!, 320, '舞台 0 中心 = W / 4', 0.5)
  near(centres[1]!, 960, '舞台 1 中心 = 3W / 4', 0.5)
  // 列宽照旧（60 × 0.9375），舞台宽 6 × 62 × 0.9375 = 348.75。
  const cols = readColumnsHook()
  near(cols[0]!.width, 60 * 0.9375, '列宽')
})

test('双舞台 1920×1080：缩放 1.40625、内容框宽 1365.33；舞台中心在画布 480 与 1440 px', async (t) => {
  const renderer = await setup(t, 1920, 1080)
  renderer.render(stubRuleset(12, 2), 1000)
  const centres = stageCentres(readColumnsHook(), 1.40625)
  near(centres[0]!, 480, '舞台 0 中心 = W / 4', 0.5)
  near(centres[1]!, 1440, '舞台 1 中心 = 3W / 4', 0.5)
})

test('双舞台 900×1000（竖屏但两个舞台 → Minimum）：缩放 0.878906、内容框 1024 × 1137.78；舞台中心在 256 与 768 单位；判定线 = (1137.78 − 30 − 110) × 缩放', async (t) => {
  const renderer = await setup(t, 900, 1000)
  renderer.render(stubRuleset(8, 2), 1000)
  const s = 900 / 1024
  const centres = stageCentres(readColumnsHook(), s)
  near(centres[0]!, 256 * s, '舞台 0 中心 = 225 px', 0.5)
  near(centres[1]!, 768 * s, '舞台 1 中心 = 675 px', 0.5)
  const a = readArgon()
  near(a.stageTopY, 30 * s, '舞台上沿')
  near(a.stageBottomY, 1000 - 30 * s, '舞台下沿：内容框下沿 1137.78 之上 30')
  near(a.hitLineY, 1000 - 140 * s, '判定线：内容框下沿之上 140')
})

test('单舞台 1280×1024（宽高比 1.25，在 1 与 4/3 之间）：舞台带上下缘 = 30 × 1.25 = 37.5 与 (819.2 − 30) × 1.25 = 986.5 px，判定线 849，舞台居中', async (t) => {
  const renderer = await setup(t, 1280, 1024)
  renderer.render(stubRuleset(4), 1000)
  const a = readArgon()
  near(a.stageTopY, 37.5, '舞台上沿')
  near(a.stageBottomY, 986.5, '舞台下沿')
  near(a.hitLineY, (819.2 - 30 - 110) * 1.25, '判定线')
  near(a.scrollLength, (819.2 - 30 - 110 - 30) * 1.25, '滚动长度：判定线到舞台上沿')
  near(stageCentres(readColumnsHook(), 1.25)[0]!, 640, '舞台中心 = W / 2', 1e-6)
})

test('单舞台 1920×1080（宽于 4:3）：舞台几何与改动前一致——判定线 628 × 1.40625 = 883.125、舞台带 [42.1875, 1037.8125]、中心 960', async (t) => {
  const renderer = await setup(t, 1920, 1080)
  renderer.render(stubRuleset(4), 1000)
  const a = readArgon()
  near(a.hitLineY, 883.125, '判定线')
  near(a.stageTopY, 42.1875, '舞台上沿')
  near(a.stageBottomY, 1037.8125, '舞台下沿')
  near(stageCentres(readColumnsHook(), 1.40625)[0]!, 960, '舞台中心', 1e-6)
})

test('物件与小节线的裁切跟着舞台走：官方每个舞台各有一张宽 1366、以舞台为中心的遮罩（`Stage.cs:97-105`），宽屏双舞台不会把舞台裁掉一截', async (t) => {
  // 2400×720：缩放 min(2400/1024, 720/768) = 0.9375，内容框宽 2400 / 0.9375 = 2560；舞台中心 640 与 1920 单位。
  // 两张遮罩是 [640 − 683, 640 + 683] 与 [1920 − 683, 1920 + 683]，中间重叠，并集 [−43, 2603] 单位 → [−40.3125, 2440.3125] px。
  // 一张以内容框中心（1280）为中心的 1366 宽遮罩只到 [597, 1963] 单位：舞台 1（1920 ± 186）的右半截与舞台 0（640 ± 186）整个落在外面。
  const renderer = await setup(t, 2400, 720)
  renderer.render(stubRuleset(12, 2), 1000)
  const a = readArgon()
  assert.ok(a.noteClip, '音符层挂着裁切')
  near(a.noteClip.left, -40.3125, '音符裁切左缘 = (舞台 0 中心 − 683) × 缩放')
  near(a.noteClip.right, 2440.3125, '音符裁切右缘 = (舞台 1 中心 + 683) × 缩放')
  near(a.noteClip.top, 30 * 0.9375, '音符裁切上沿 = 舞台带上沿')
  near(a.noteClip.bottom, 720 - 30 * 0.9375, '音符裁切下沿 = 舞台带下沿')
  assert.ok(a.barClip, '小节线层挂着裁切')
  near(a.barClip.left, -40.3125, '小节线裁切左缘')
  near(a.barClip.right, 2440.3125, '小节线裁切右缘')
  // 每一列都在裁切之内。
  for (const c of readColumnsHook()) {
    assert.ok(c.x >= a.noteClip.left && c.x + c.width <= a.noteClip.right, `列 ${c.column} [${c.x}, ${c.x + c.width}] 应在裁切 [${a.noteClip.left}, ${a.noteClip.right}] 之内`)
  }
})

test('单舞台的裁切照旧：宽 1366、以舞台（= 内容框）为中心', async (t) => {
  // 1920×1080：缩放 1.40625，内容框宽 1365.33，舞台中心 682.67 单位；遮罩 [682.67 − 683, 682.67 + 683] × 1.40625 = [−0.46875, 1920.46875] px。
  const renderer = await setup(t, 1920, 1080)
  renderer.render(stubRuleset(4), 1000)
  const a = readArgon()
  near(a.noteClip!.left, -0.46875, '音符裁切左缘', 1e-6)
  near(a.noteClip!.right, 1920.46875, '音符裁切右缘', 1e-6)
})
