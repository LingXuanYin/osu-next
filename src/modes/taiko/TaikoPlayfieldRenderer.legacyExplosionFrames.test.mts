// 48e：导入皮肤的旧版命中爆炸支持帧序列（`taiko-hit300-0`、`-1`…）。真实的 `TaikoPlayfieldRenderer`，读 `__owTaikoEffects` / `__owFailObjects` 钩子里的真实 Pixi 状态，不读像素。
//
// 官方（`pinned-b11b274d`）：
//   - `TaikoLegacySkinTransformer.cs:171-190`：Miss / Ok / Great 用 `GetAnimation(名字, animatable: true, looping: false)`，强击图 `名字 + "k"` 同样；
//   - `LegacySkinExtensions.cs:58-109`：有 `名字-0` 时取 `-0`、`-1`… 直到第一张缺的为止，否则取单张；只有一张时是普通 `Sprite`（`:36-41`）；
//     帧长 `SIXTY_FRAME_TIME = 1000 / 60`（`:225`，`applyConfigFrameRate` 为假，`:229-240`）；不循环 ⇒ 停在最后一帧；
//   - `LegacyHitExplosion.cs:65-66`：爆炸开始时 `GotoFrame(0)`（普通图与强击图都是）；`:68` 淡入 120 ms 再淡出 180 ms；`:71-72` 帧数 > 1 时不做缩放；
//   - 判定文字隐藏的门只看单张 `taiko-hit300`（`:30` 的 `GetTexture`，`:96-103`）。
//   - 每帧的显示尺寸随这一帧自己的贴图（framework `CustomisableSizeCompositeDrawable.UpdateSizing`，`TextureAnimation.GetCurrentDisplaySize`）。
//
// 手算（1280×720）：1 单位 = 0.9375 px；128 / 100 / 80 px 的帧显示宽 120 / 93.75 / 75 px。帧序号 = floor(τ / 16.667)，τ 从判定时刻起算，三帧时停在 2。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import type { FailDropSnapshot } from '../shared/failDropHook.ts'
import type { TaikoEffectsExplosionReading, TaikoEffectsSnapshot } from './effectsHook.ts'
import { createRenderer, fakeDocument, hitState, installBrowserStubs, pngOfSize, rulesetOf, withImportedSkin } from './taikoRendererTestKit.mts'
import type { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'

const W = 1280
const H = 720
const UNIT = 0.9375
const S = 2000

function close(actual: number | null | undefined, expected: number, label: string, tol = 1e-4): void {
  assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= tol, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tol}）`)
}

interface Setup {
  readonly renderer: TaikoPlayfieldRenderer
  readonly readEffects: () => TaikoEffectsSnapshot
}

async function setup(t: TestContext, files: Record<string, Uint8Array>): Promise<Setup> {
  const { readEffects, onCleanup } = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  await withImportedSkin(onCleanup, files, '48e-frames')
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  return { renderer, readEffects }
}

function judgementTexts(): NonNullable<FailDropSnapshot['judgementTexts']> {
  const fn = (globalThis as unknown as { window: { __owFailObjects?: () => FailDropSnapshot } }).window.__owFailObjects
  assert.ok(fn, '渲染器应当已经把 __owFailObjects 装到 window 上')
  return fn().judgementTexts ?? []
}

function explosionAt(s: Setup, ruleset: ReturnType<typeof rulesetOf>, t: number, index = 0): TaikoEffectsExplosionReading {
  s.renderer.render(ruleset, t)
  const e = s.readEffects().explosions.find((x) => x.index === index)
  assert.ok(e, `t=${t}：应有爆炸 ${index}`)
  return e
}

const THREE_FRAMES = { 'taiko-hit300-0.png': pngOfSize(128, 128), 'taiko-hit300-1.png': pngOfSize(100, 100), 'taiko-hit300-2.png': pngOfSize(80, 80) }

test('48e：只带 taiko-hit300-0..2 的皮肤——Great 爆炸用旧版图，帧序号 floor(τ / (1000/60)) 走到 2 停住，每帧尺寸随这一帧，没有缩放动画', async (t) => {
  const s = await setup(t, THREE_FRAMES)
  const ruleset = rulesetOf([hitState(S, 0, 0.1, { judged: true, result: HitResult.Great, judgedAtMs: S })])
  for (const [tau, frame, width] of [
    [0, 0, 120],
    [16, 0, 120],
    [17, 1, 93.75],
    [33, 1, 93.75],
    [34, 2, 75],
    [50, 2, 75],
    [250, 2, 75],
  ] as const) {
    const e = explosionAt(s, ruleset, S + tau)
    assert.equal(e.style, 'legacy', `τ=${tau}：旧版爆炸`)
    assert.equal(e.frameIndex, frame, `τ=${tau}：帧序号`)
    close(e.containerScale, 1, `τ=${tau}：帧序列不做缩放动画`)
    close(e.diameterPx, width, `τ=${tau}：第 ${frame} 帧显示宽 = 原生 / 1 × ${UNIT}`, 1e-3)
  }
  // 包络照旧（单张与帧序列都一样）：τ = 60 → 60 / 120 = 0.5。
  close(explosionAt(s, ruleset, S + 60).alpha, 0.5, 'τ=60 包络')
  // 没有单张 taiko-hit300：判定文字照常显示。
  assert.equal(judgementTexts().length, 1, '只有帧序列：判定文字不隐藏')
})

test('48e：只带单张 taiko-hit300 的皮肤与之前一致——帧序号恒 0，0.6 → 1.1 的缩放照做，判定文字隐藏', async (t) => {
  const s = await setup(t, { 'taiko-hit300.png': pngOfSize(128, 128) })
  const ruleset = rulesetOf([hitState(S, 0, 0.1, { judged: true, result: HitResult.Great, judgedAtMs: S })])
  const e = explosionAt(s, ruleset, S + 60)
  assert.equal(e.style, 'legacy')
  assert.equal(e.frameIndex, 0, '单张：帧序号 0')
  close(e.containerScale, 0.9125, 'τ=60：0.6 + 0.5 × 60 / 96')
  close(e.diameterPx, 120 * 0.9125, 'τ=60 世界宽', 1e-3)
  assert.equal(judgementTexts().length, 0, '有单张 taiko-hit300：判定文字隐藏')
})

test('48e：单张与帧序列都在时取帧序列（animatable 先找 -0），判定文字仍按单张隐藏', async (t) => {
  const s = await setup(t, { 'taiko-hit300.png': pngOfSize(64, 64), 'taiko-hit300-0.png': pngOfSize(128, 128), 'taiko-hit300-1.png': pngOfSize(100, 100) })
  const ruleset = rulesetOf([hitState(S, 0, 0.1, { judged: true, result: HitResult.Great, judgedAtMs: S })])
  const e = explosionAt(s, ruleset, S + 17)
  assert.equal(e.frameIndex, 1)
  close(e.diameterPx, 93.75, '第 1 帧（不是单张的 64 px）', 1e-3)
  close(e.containerScale, 1, '帧序列不缩放')
  assert.equal(judgementTexts().length, 0, '单张在：判定文字隐藏')
})

test('48e：只有一张 -0 帧的 Ok 档按单张处理（一张贴图是普通 Sprite），缩放照做；Miss 档的帧序列同样播', async (t) => {
  const s = await setup(t, { 'taiko-hit100-0.png': pngOfSize(128, 128), 'taiko-hit0-0.png': pngOfSize(128, 128), 'taiko-hit0-1.png': pngOfSize(100, 100) })
  const ruleset = rulesetOf([
    hitState(S, 0, 0.1, { judged: true, result: HitResult.Ok, judgedAtMs: S }),
    hitState(S, 1, 0.1, { judged: true, result: HitResult.Miss, judgedAtMs: S }),
  ])
  const ok = explosionAt(s, ruleset, S + 60, 0)
  assert.equal(ok.style, 'legacy', 'Ok 档：-0 一张也算旧版图')
  assert.equal(ok.frameIndex, 0)
  close(ok.containerScale, 0.9125, '一张：缩放照做')
  const miss = explosionAt(s, ruleset, S + 17, 1)
  assert.equal(miss.style, 'legacy', 'Miss 档：旧版图')
  assert.equal(miss.frameIndex, 1, 'Miss 档的帧序列')
  close(miss.containerScale, 1, 'Miss 帧序列不缩放')
})

test('48e：强击图 taiko-hit300k-0..1 同样按帧序列播，从爆炸开始（判定时刻）起算，第二击之后显示强击图', async (t) => {
  const s = await setup(t, { ...THREE_FRAMES, 'taiko-hit300k-0.png': pngOfSize(128, 128), 'taiko-hit300k-1.png': pngOfSize(100, 100) })
  const ruleset = rulesetOf([
    hitState(S, 0, 0.1, { isStrong: true, judged: true, result: HitResult.Great, judgedAtMs: S, strongJudged: true, strongResult: HitResult.LargeBonus, strongJudgedAtMs: S + 5 }),
  ])
  const early = explosionAt(s, ruleset, S + 10)
  assert.equal(early.strongFrameIndex, 0, 'τ=10：强击图第 0 帧')
  const later = explosionAt(s, ruleset, S + 60)
  assert.equal(later.strongFrameIndex, 1, 'τ=60：强击图两帧，停在 1')
  assert.equal(later.showsStrongSprite, true, '第二击 50 ms 之后：强击图')
})
