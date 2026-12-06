// #10 A8（ppy/osu 9f227ed）：taiko FL 光斑中心 = `208 × 1.6 × PlayfieldAdjustmentContainer.Scale.X`（两个分量同值），本仓 `Scale.X = barHeight / 200`。
// 真实 `TaikoPlayfieldRenderer`，在 Node 里渲染；断言读 `__owVisibility` 钩子里洞精灵的真实位置（画布像素），期望值是手算的字面数字。
// 手算：barHeight = 画布高 × min(200/768 × 宽高比修正, 1/3)；中心 = 332.8 × barHeight / 200。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import type { VisibilitySnapshot } from '../shared/visibilityHook.ts'
import { buildVisibilityConfig } from '../../mods/visibility.ts'
import { fakeDocument, installBrowserStubs, rulesetOf } from './taikoRendererTestKit.mts'
import { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'

async function flashlightCentre(t: TestContext, width: number, height: number): Promise<{ cx: number; cy: number }> {
  const { readHook } = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const renderer = await TaikoPlayfieldRenderer.create(new Container(), width, height, { visibility: buildVisibilityConfig('taiko', ['FL']) })
  t.after(() => renderer.dispose())
  const ruleset = { ...rulesetOf([]), currentCombo: 0, isComplete: () => false }
  renderer.render(ruleset as never, 1000)
  const fl = (readHook() as unknown as VisibilitySnapshot).flashlight
  assert.ok(fl, '开 FL 时钩子里应有光斑读数')
  return { cx: fl.cx, cy: fl.cy }
}

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) <= 1e-6, `${label}：期望 ${expected}，实际 ${actual}`)
}

test('taiko FL 中心：1280×720（16:9）→ barHeight 187.5，中心 (312, 312)，x、y 同值', async (t) => {
  const c = await flashlightCentre(t, 1280, 720)
  near(c.cx, 312, 'x')
  near(c.cy, 312, 'y')
})

test('taiko FL 中心：1920×1080 → barHeight 281.25，中心 (468, 468)', async (t) => {
  const c = await flashlightCentre(t, 1920, 1080)
  near(c.cx, 468, 'x')
  near(c.cy, 468, 'y')
})

test('taiko FL 中心：超宽屏 2560×1080 里 barHeight 被 1/3 封顶到 360，中心 (599.04, 599.04)——随 Scale 变，不随判定线位置变', async (t) => {
  const c = await flashlightCentre(t, 2560, 1080)
  near(c.cx, 599.04, 'x')
  near(c.cy, 599.04, 'y')
})
