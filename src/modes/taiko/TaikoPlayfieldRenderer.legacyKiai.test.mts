// 39j：导入皮肤的 kiai 表现接进渲染器——右条的 `taiko-bar-right-glow`、`LegacyKiaiGlow`（`taiko-glow`）、旧版音符圈与鼓卷头圆的 kiai 闪。Node 里跑真实的渲染器，读 `__owTaikoEffects` 钩子里的真实 Pixi 状态，不读像素。
//
// 官方（`pinned-b11b274d`）：三者都是 `BeatSyncedContainer`（提前量 0）：
//   - 右条光（`TaikoLegacyPlayfieldBackgroundRight.cs:46-58`）：kiai 中每帧 alpha + |dt| / 200，否则 − |dt| / 200；
//   - `LegacyKiaiGlow`（门 `taiko-glow`，`:21-60`）：着色 (255, 228, 0)，缩放 0.8，kiai 中 alpha + |dt| / 100，否则 − |dt| / 600；kiai 中每次命中（`IsHit`）放大到 0.95 再 80 ms OutQuad 收回；
//     挂在判定圈之下的「Elements behind hit objects」（`TaikoPlayfield.cs:105-108`），圆心与判定圈同点；
//   - 旧版音符圈的闪（`LegacyKiaiFlashingDrawable.cs:36-49`）：音符底层的一份加色副本，kiai 拍上 FadeTo(0.3) 再 FadeOut(max(80, 拍长 − 80), OutSine)。
// 回落：缺 `taiko-bar-right-glow` / `taiko-glow` 时内置里没有对应零件，不画；门不满足（没有导入皮肤）时一个节点都不建。
//
// **预期值纪律**：全是官方源码字面值手算，不 import 渲染器里的常量。控制点：0 ms 起每拍 500 ms，1000 ms 进 kiai，3000 ms 出 kiai。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { TaikoEffectsSnapshot } from './effectsHook.ts'
import { createRenderer, drumRollState, fakeDocument, hitState, installBrowserStubs, officialAppearLeadMs, pngOfSize, rulesetOf, withImportedSkin } from './taikoRendererTestKit.mts'
import type { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'

const W = 1280
const H = 720

const near = (a: number | null | undefined, b: number, tol = 1e-6): boolean => typeof a === 'number' && Math.abs(a - b) <= tol

function kiaiControlPoints(): ControlPointInfo {
  const cp = new ControlPointInfo()
  cp.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  cp.add(1000, { kind: 'effect', time: 1000, kiaiMode: true, scrollSpeed: 1 })
  cp.add(3000, { kind: 'effect', time: 3000, kiaiMode: false, scrollSpeed: 1 })
  return cp
}

const FILES = {
  'taikohitcircle.png': pngOfSize(128, 128),
  'taiko-roll-middle.png': pngOfSize(128, 128),
  'taiko-bar-right.png': pngOfSize(64, 64),
  'taiko-bar-right-glow.png': pngOfSize(64, 64),
  'taiko-glow.png': pngOfSize(200, 100),
}

interface Setup {
  readonly renderer: TaikoPlayfieldRenderer
  readonly readEffects: () => TaikoEffectsSnapshot
}

async function setup(t: TestContext, files: Record<string, Uint8Array>): Promise<Setup> {
  const { readEffects, onCleanup } = installBrowserStubs(t)
  // 已判定的音符会生成判定文字（`Text`），要读字族与字体：同 `TaikoPlayfieldRenderer.effects.test.mts` 的桩。
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (Object.keys(files).length > 0) await withImportedSkin(onCleanup, files, '39j-kiai')
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  return { renderer, readEffects }
}

function renderAt(s: Setup, ruleset: ReturnType<typeof rulesetOf>, time: number): TaikoEffectsSnapshot {
  s.renderer.render(ruleset, time)
  return s.readEffects()
}

test('39j 右条光：kiai 中每帧 alpha + |dt| / 200，出 kiai 每帧 − |dt| / 200，封顶 [0, 1]；kiai 状态按拍采样', async (t) => {
  const s = await setup(t, FILES)
  const ruleset = rulesetOf([], { controlPoints: kiaiControlPoints() })
  assert.ok(near(renderAt(s, ruleset, 900).legacyKiai.barGlowAlpha, 0), '非 kiai')
  assert.ok(near(renderAt(s, ruleset, 1000).legacyKiai.barGlowAlpha, 0.5), '进 kiai 的拍：+ 100 / 200')
  assert.ok(near(renderAt(s, ruleset, 1100).legacyKiai.barGlowAlpha, 1))
  assert.ok(near(renderAt(s, ruleset, 1400).legacyKiai.barGlowAlpha, 1), '封顶 1')
  assert.ok(near(renderAt(s, ruleset, 2900).legacyKiai.barGlowAlpha, 1))
  assert.ok(near(renderAt(s, ruleset, 3000).legacyKiai.barGlowAlpha, 0.5), '出 kiai 的拍：− 100 / 200')
  assert.ok(near(renderAt(s, ruleset, 3100).legacyKiai.barGlowAlpha, 0.0), '− 100 / 200 到底')
  assert.ok(near(renderAt(s, ruleset, 3500).legacyKiai.barGlowAlpha, 0), '不低于 0')
})

test('39j 右条光：暂停（同一时刻重复渲染）不变化；回退时同样按 |dt|', async (t) => {
  const s = await setup(t, FILES)
  const ruleset = rulesetOf([], { controlPoints: kiaiControlPoints() })
  renderAt(s, ruleset, 1000)
  const a = renderAt(s, ruleset, 1040).legacyKiai.barGlowAlpha // 1000 → 1040：+ 40 / 200
  assert.ok(near(a, 40 / 200), `${a}`)
  assert.ok(near(renderAt(s, ruleset, 1040).legacyKiai.barGlowAlpha, a!), '暂停不动')
  assert.ok(near(renderAt(s, ruleset, 1000).legacyKiai.barGlowAlpha, a! + 40 / 200), '回退 40 ms（仍在 kiai 拍）：按 |dt| 继续增加')
})

test('39j 右条光：缺 taiko-bar-right-glow ⇒ 不画（内置没有对应零件）', async (t) => {
  const { 'taiko-bar-right-glow.png': _drop, ...without } = FILES
  const s = await setup(t, without)
  const snap = renderAt(s, rulesetOf([], { controlPoints: kiaiControlPoints() }), 1100)
  assert.equal(snap.legacyKiai.barGlowAlpha, null)
})

test('39j taiko-glow：着色 (255, 228, 0)，静止缩放 0.8（显示 = 贴图尺寸 × 0.8 × 单位），圆心在判定圈上；kiai 中 100 ms 淡入、出 kiai 600 ms 淡出', async (t) => {
  const s = await setup(t, FILES)
  const ruleset = rulesetOf([], { controlPoints: kiaiControlPoints() })
  const first = renderAt(s, ruleset, 900).legacyKiai.glow!
  assert.ok(first, '门满足：画 taiko-glow')
  assert.equal(first.tint, 0xffe400)
  const unit = 0.9375
  assert.ok(near(first.widthPx, 200 * 0.8 * unit, 1e-4), `宽 ${first.widthPx}，应为 200 × 0.8 × u = ${200 * 0.8 * unit}`)
  assert.ok(near(first.x, 240, 1e-6) && near(first.y, 296.25, 1e-6), `圆心 (${first.x}, ${first.y})，应在判定圈 (240, 296.25)`)
  assert.ok(near(first.alpha, 0))
  renderAt(s, ruleset, 950)
  assert.ok(near(renderAt(s, ruleset, 1000).legacyKiai.glow!.alpha, 0.5), '进 kiai：+ 50 / 100')
  assert.ok(near(renderAt(s, ruleset, 1100).legacyKiai.glow!.alpha, 1))
  assert.ok(near(renderAt(s, ruleset, 2900).legacyKiai.glow!.alpha, 1))
  assert.ok(near(renderAt(s, ruleset, 3000).legacyKiai.glow!.alpha, 1 - 100 / 600), '出 kiai：− 100 / 600')
  assert.ok(near(renderAt(s, ruleset, 3300).legacyKiai.glow!.alpha, 1 - 400 / 600))
})

test('39j taiko-glow：kiai 中命中瞬间放大到 0.95，80 ms OutQuad 收回 0.8；非 kiai 中命中、未命中（Miss）都不放大', async (t) => {
  const s = await setup(t, FILES)
  const unit = 0.9375
  const hit = hitState(1900, 0, 0.1, { judged: true, result: HitResult.Great, judgedAtMs: 2000 })
  const ruleset = rulesetOf([hit], { controlPoints: kiaiControlPoints() })
  // 47m：读数带上这次 render 用来算缩放的命中时刻（判定之前没有，80 ms 之后也没有）。
  assert.equal(renderAt(s, ruleset, 1990).legacyKiai.glow!.scaleHitMs, null, '判定之前：render 没有 kiai 命中')
  const at = renderAt(s, ruleset, 2000).legacyKiai.glow!
  assert.ok(near(at.widthPx, 200 * 0.95 * unit, 1e-4), '判定那一刻 0.95')
  assert.equal(at.scaleHitMs, 2000, '判定那一刻：render 用的命中时刻 = 判定时刻')
  // 40 ms：p = 0.5，OutQuad = 0.75 ⇒ 0.8 + 0.15 × 0.25
  assert.ok(near(renderAt(s, ruleset, 2040).legacyKiai.glow!.widthPx, 200 * (0.8 + 0.15 * 0.25) * unit, 1e-4))
  const after = renderAt(s, ruleset, 2080).legacyKiai.glow!
  assert.ok(near(after.widthPx, 200 * 0.8 * unit, 1e-4))
  assert.equal(after.scaleHitMs, 2000, '80 ms 那一刻仍在窗内（p = 1，已收回）')
  assert.equal(renderAt(s, ruleset, 2081).legacyKiai.glow!.scaleHitMs, null, '过了 80 ms：不再记这次命中')
  const outside = hitState(400, 1, 0.1, { judged: true, result: HitResult.Great, judgedAtMs: 500 })
  const miss = hitState(1900, 2, 0.1, { judged: true, result: HitResult.Miss, judgedAtMs: 2000 })
  const quiet = rulesetOf([outside, miss], { controlPoints: kiaiControlPoints() })
  renderAt(s, quiet, 490)
  assert.ok(near(renderAt(s, quiet, 500).legacyKiai.glow!.widthPx, 200 * 0.8 * unit, 1e-4), '非 kiai 中的命中不放大')
  assert.ok(near(renderAt(s, quiet, 2000).legacyKiai.glow!.widthPx, 200 * 0.8 * unit, 1e-4), 'Miss 不放大')
})

test('39j taiko-glow：缺 taiko-glow ⇒ 不画；没有导入皮肤时也不画', async (t) => {
  const { 'taiko-glow.png': _drop, ...without } = FILES
  const a = await setup(t, without)
  assert.equal(renderAt(a, rulesetOf([], { controlPoints: kiaiControlPoints() }), 1100).legacyKiai.glow, null)
})

test('39j taiko-glow：没有导入皮肤时 legacyKiai 里什么都没有', async (t) => {
  const s = await setup(t, {})
  const snap = renderAt(s, rulesetOf([], { controlPoints: kiaiControlPoints() }), 1100)
  assert.deepEqual(snap.legacyKiai, { barGlowAlpha: null, glow: null })
})

test('39j taiko-glow：层序 —— 在轨道条之上、命中爆炸与判定圈之下', async (t) => {
  const s = await setup(t, FILES)
  const order = renderAt(s, rulesetOf([], { controlPoints: kiaiControlPoints() }), 900).stageOrder
  const glow = order.indexOf('taiko-legacy-kiai-glow')
  assert.ok(glow > order.indexOf('taiko-legacy-bar'), JSON.stringify(order))
  assert.ok(glow < order.indexOf('taiko-explosions'), JSON.stringify(order))
})

test('39j 旧版音符圈 kiai 闪：kiai 拍上加色副本 FadeTo(0.3)，接 FadeOut(max(80, 拍长 − 80) = 420, OutSine)；起点是拍时刻本身（提前量 0）；非 kiai 拍不闪', async (t) => {
  const s = await setup(t, FILES)
  const lead = officialAppearLeadMs(W, H)
  const objTime = 5200
  assert.ok(objTime - lead < 5000, `前提：音符在 5000 的拍之前已入场（入场 ${objTime - lead}）`)
  const note = hitState(objTime, 0, 0.1)
  const cp = kiaiControlPoints()
  cp.add(3500, { kind: 'effect', time: 3500, kiaiMode: true, scrollSpeed: 1 }) // 3500 起再进 kiai
  const ruleset = rulesetOf([note], { controlPoints: cp })
  const at = (time: number): number | null => renderAt(s, ruleset, time).hits[0]!.legacyKiaiAlpha
  assert.ok(near(at(4999), 0), '4500 的拍闪了 499 ms，早已淡完（> 420 ms）')
  assert.ok(near(at(5000), 0.3), '5000 的拍上：0.3')
  // 拍后 210 ms：OutSine(0.5) = sin(π/4) ⇒ 0.3 × (1 − 0.7071…)
  assert.ok(near(at(5210), 0.3 * (1 - Math.sin(Math.PI / 4)), 1e-9), `${at(5210)}`)
  assert.ok(near(at(5420), 0, 1e-9), '420 ms 后淡完')
})

test('39j 旧版音符圈 kiai 闪：非 kiai 拍上不闪', async (t) => {
  const s = await setup(t, FILES)
  const note = hitState(800, 0, 0.1)
  const quiet = renderAt(s, rulesetOf([note], { controlPoints: kiaiControlPoints() }), 500)
  assert.ok(near(quiet.hits[0]!.legacyKiaiAlpha, 0), '非 kiai 拍')
})

test('39j 旧版音符圈 kiai 闪：内置皮肤不画（读数 null），Argon 自己的白闪不受影响', async (t) => {
  const s = await setup(t, {})
  const note = hitState(5200, 0, 0.1)
  const snap = renderAt(s, rulesetOf([note], { controlPoints: kiaiControlPoints() }), 5000)
  assert.equal(snap.hits[0]!.legacyKiaiAlpha, null)
})

test('39j 旧版鼓卷头圆 kiai 闪：同音符圈，头圆底层的加色副本在 kiai 拍上 0.3', async (t) => {
  const s = await setup(t, FILES)
  const roll = drumRollState(5200, 6200, 0, 0.1)
  const cp = kiaiControlPoints()
  cp.add(3500, { kind: 'effect', time: 3500, kiaiMode: true, scrollSpeed: 1 }) // 3500 起再进 kiai
  const ruleset = rulesetOf([roll], { controlPoints: cp })
  assert.ok(near(renderAt(s, ruleset, 5000).drumRolls[0]!.headKiaiAlpha, 0.3), '5000 的拍上：0.3')
  assert.ok(near(renderAt(s, ruleset, 5210).drumRolls[0]!.headKiaiAlpha, 0.3 * (1 - Math.sin(Math.PI / 4)), 1e-9))
})
