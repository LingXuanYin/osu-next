// 48f：没代理的物件层裁在输入鼓区域右缘以右、条带之内。真实的 `TaikoPlayfieldRenderer`（`create()` → `render()` / `resize()` → 钩子 `__owTaikoEffects`），在 Node 里跑，不读像素。
//
// 官方（`pinned-b11b274d`）：`TaikoPlayfield.cs:71-82` 输入鼓在宽 `INPUT_DRUM_WIDTH = 180`（`:32`）的 `Left overlay`；`:91-95` `Right area` 铺满播放场、左内边距 180；
// `:134-141` `Masked hit objects content`（`RelativeSizeAxes = Both`、`Masking = true`）装着 `HitObjectContainer`，它自己的左内边距 76 只挪子物件的原点。
// framework（`pinned-framework-2026.629.0`）`CompositeDrawable.DrawNode.cs:95` `MaskingRect = Source.DrawRectangle`：裁切矩形是容器自己的整块，不被内边距缩小。
// 所以裁切 = x ∈ [180 单位, 播放场右缘]，y ∈ [条带上缘, 条带下缘]。代理层（`:168-171`）、飞出的小音符（`:173`）、判定文字与爆炸（`:98-117`、`:142-165`）、小节线（`:120-133`）都不在这个容器里。
//
// **预期值纪律**：几何全部手算写死（官方 `TaikoPlayfieldAdjustmentContainer.cs:36-56`：条带高 = 画布高 × min(200/768 × 宽高比修正, 1/3)，
// 上缘 = 画布高 × 135/480，1 单位 = 条带高 / 200，鼓区宽 180 单位 = 0.9 × 条带高），不 import 布局函数。
//   1280×720：条带高 187.5，上缘 202.5，下缘 390，鼓区右缘 168.75。
//   1920×1080：条带高 281.25，上缘 303.75，下缘 585，鼓区右缘 253.125。
//   2560×1080（宽高比 2.37 > 16:9）：200/768 × (2.370 / 1.778) = 0.3472 → 封顶 1/3，条带高 360，上缘 303.75，下缘 663.75，鼓区右缘 324。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import type { TaikoEffectsSnapshot } from './effectsHook.ts'
import { createRenderer, drumRollState, fakeDocument, hitState, installBrowserStubs, pngOfSize, rulesetOf, withImportedSkin } from './taikoRendererTestKit.mts'
import type { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'

function close(actual: number | null | undefined, expected: number, label: string, tol = 1e-6): void {
  assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= tol, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tol}）`)
}

interface Setup {
  readonly renderer: TaikoPlayfieldRenderer
  readonly readEffects: () => TaikoEffectsSnapshot
}

async function setup(t: TestContext, width: number, height: number, files: Record<string, Uint8Array> = {}): Promise<Setup> {
  const { readEffects, onCleanup } = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (Object.keys(files).length > 0) await withImportedSkin(onCleanup, files, '48f-clip')
  const renderer = await createRenderer(width, height)
  t.after(() => renderer.dispose())
  return { renderer, readEffects }
}

function expectClip(snap: TaikoEffectsSnapshot, want: { left: number; top: number; right: number; bottom: number }, where: string): void {
  const clip = snap.objectsClip
  assert.ok(clip, `${where}：物件层应有裁切矩形`)
  close(clip.left, want.left, `${where} 左缘 = 输入鼓区域右缘（180 单位）`, 1e-4)
  close(clip.top, want.top, `${where} 上缘 = 条带上缘`, 1e-4)
  close(clip.right, want.right, `${where} 右缘 = 画布右缘`, 1e-4)
  close(clip.bottom, want.bottom, `${where} 下缘 = 条带下缘`, 1e-4)
}

const AT_1280 = { left: 168.75, top: 202.5, right: 1280, bottom: 390 }
const AT_1920 = { left: 253.125, top: 303.75, right: 1920, bottom: 585 }
const AT_2560 = { left: 324, top: 303.75, right: 2560, bottom: 663.75 }

test('48f：物件层的裁切矩形 = 输入鼓区域右缘到画布右缘、条带上下缘（1280×720 与 1920×1080）', async (t) => {
  const a = await setup(t, 1280, 720)
  a.renderer.render(rulesetOf([]), 0)
  expectClip(a.readEffects(), AT_1280, '1280×720')
})

test('48f：1920×1080 下同一条规则', async (t) => {
  const b = await setup(t, 1920, 1080)
  b.renderer.render(rulesetOf([]), 0)
  expectClip(b.readEffects(), AT_1920, '1920×1080')
})

test('48f：resize 之后裁切矩形跟着布局走（1280×720 → 1920×1080 → 2560×1080 → 1280×720）', async (t) => {
  const s = await setup(t, 1280, 720)
  s.renderer.render(rulesetOf([]), 0)
  expectClip(s.readEffects(), AT_1280, '初始 1280×720')
  s.renderer.resize(1920, 1080)
  s.renderer.render(rulesetOf([]), 0)
  expectClip(s.readEffects(), AT_1920, 'resize 到 1920×1080')
  s.renderer.resize(2560, 1080)
  s.renderer.render(rulesetOf([]), 0)
  expectClip(s.readEffects(), AT_2560, 'resize 到 2560×1080（条带高封顶 1/3）')
  s.renderer.resize(1280, 720)
  s.renderer.render(rulesetOf([]), 0)
  expectClip(s.readEffects(), AT_1280, 'resize 回 1280×720')
})

test('48f：裁切只给没代理的物件层——命中的音符在代理层、未判定的音符与鼓卷在物件层；代理层、判定文字、爆炸、小节线、飞出的小音符都不裁', async (t) => {
  const s = await setup(t, 1280, 720)
  const roll = drumRollState(1000, 4000, 0, 0.1)
  const idle = hitState(2600, 1, 0.1)
  const hit = hitState(2000, 2, 0.1, { judged: true, result: HitResult.Great, judgedAtMs: 2000 })
  s.renderer.render(rulesetOf([roll, idle, hit]), 2050)
  const snap = s.readEffects()
  assert.equal(snap.hits.find((h) => h.key === 'hit:2')?.layer, 'taiko-proxy', '命中的音符在代理层')
  assert.equal(snap.hits.find((h) => h.key === 'hit:1')?.layer, 'taiko-objects', '未判定的音符在物件层')
  assert.deepEqual(snap.maskedLayers, ['taiko-objects'], `舞台上只有物件层带裁切（实际 ${JSON.stringify(snap.maskedLayers)}）`)
})

test('48f：导入旧版皮肤（taikohitcircle + taiko-roll-middle）时物件层同样裁', async (t) => {
  const s = await setup(t, 1280, 720, { 'taikohitcircle.png': pngOfSize(128, 128), 'taiko-roll-middle.png': pngOfSize(16, 128) })
  s.renderer.render(rulesetOf([drumRollState(1000, 4000, 0, 0.1)]), 2000)
  const snap = s.readEffects()
  expectClip(snap, AT_1280, '旧版皮肤 1280×720')
  assert.deepEqual(snap.maskedLayers, ['taiko-objects'])
})
