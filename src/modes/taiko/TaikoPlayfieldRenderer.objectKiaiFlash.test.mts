// 48e：内置外观（Argon）的鼓卷与摇铃在 kiai 拍上的白闪。真实的 `TaikoPlayfieldRenderer`（`create()` → `render()` → 钩子 `__owTaikoEffects`），在 Node 里跑，不读像素。
//
// 官方（`pinned-b11b274d`）：`ArgonElongatedCirclePiece`（鼓卷主体，`TaikoArgonSkinTransformer` 的 `DrumRollBody`）与 `ArgonSwellCirclePiece`（`ArgonSwell` 的中心圆）都继承
// `ArgonCirclePiece`，带同一个闪层（`ArgonCirclePiece.cs:66-74`：白色、加色混合、铺满整个形状）。`EarlyActivationMilliseconds = 80`（`:22`、`:55`）；
// `OnNewBeat`：非 kiai 拍直接返回（`:105-106`），`drawableHitObject.State == Idle`（容器还没判定）时 `FadeTo(0.15)`（`:24`）接 `FadeOut(拍长 × 0.75, OutSine)`（`:110-113`）。
// 命中后的 0.9 白闪只给 `Hit`（`:88` 不是 `Hit` 就返回），鼓卷与摇铃没有。判定时状态切换会清掉闪层上的变换（`DrawableHitObject.updateState` 的 `ClearTransformsAfter(double.MinValue, true)`），
// 所以判定之后恒为 0。
//
// **预期值纪律**：全是官方字面值手算，不 import 渲染器里的常量与曲线。控制点：0 ms 起每拍 500 ms，1000 ms 进 kiai，3000 ms 出 kiai。
// 闪的起点 = 拍 − 80；淡出 0.75 × 500 = 375 ms；τ = 187.5 时 0.15 × (1 − sin(π/4)) = 0.04393398。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { TaikoEffectsSnapshot } from './effectsHook.ts'
import { createRenderer, drumRollState, fakeDocument, installBrowserStubs, pngOfSize, rulesetOf, swellState, withImportedSkin } from './taikoRendererTestKit.mts'
import type { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'
import type { TaikoDrumRollState, TaikoSwellState } from './TaikoRuleset.ts'

const W = 1280
const H = 720

function close(actual: number | null | undefined, expected: number, label: string, tol = 1e-6): void {
  assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= tol, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tol}）`)
}

function kiaiControlPoints(): ControlPointInfo {
  const cp = new ControlPointInfo()
  cp.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  cp.add(1000, { kind: 'effect', time: 1000, kiaiMode: true, scrollSpeed: 1 })
  cp.add(3000, { kind: 'effect', time: 3000, kiaiMode: false, scrollSpeed: 1 })
  return cp
}

interface Setup {
  readonly renderer: TaikoPlayfieldRenderer
  readonly readEffects: () => TaikoEffectsSnapshot
}

async function setup(t: TestContext, files: Record<string, Uint8Array> = {}): Promise<Setup> {
  const { readEffects, onCleanup } = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (Object.keys(files).length > 0) await withImportedSkin(onCleanup, files, '48e-kiai')
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  return { renderer, readEffects }
}

/** 鼓卷 1500–4500（序号 0）与摇铃 1600–4500（序号 1）：两者在 0 ms 起就已在场（入场提前约 5.6 s），整段都没判定。 */
function objects(): { roll: TaikoDrumRollState; swell: TaikoSwellState } {
  return { roll: drumRollState(1500, 4500, 0, 0.1), swell: swellState(1600, 4500, 1, 0.1) }
}

function flashes(s: Setup, ruleset: ReturnType<typeof rulesetOf>, t: number): { roll: number | null | undefined; swell: number | null | undefined } {
  s.renderer.render(ruleset, t)
  const snap = s.readEffects()
  const roll = snap.drumRolls.find((d) => d.index === 0)
  const swell = snap.swells.find((w) => w.index === 1)
  assert.ok(roll, `t=${t}：鼓卷应在场`)
  assert.ok(swell, `t=${t}：摇铃应在场`)
  return { roll: roll.flashAlpha, swell: swell.flashAlpha }
}

test('48e：内置外观下未判定的鼓卷与摇铃在 kiai 拍上闪——拍前 80 ms 起 0.15，OutSine 经 0.75 拍落到 0；非 kiai 拍恒为 0', async (t) => {
  const s = await setup(t)
  const { roll, swell } = objects()
  const ruleset = rulesetOf([roll, swell], { controlPoints: kiaiControlPoints() })
  for (const [time, want, label] of [
    [420, 0, '拍 500 不是 kiai'],
    [500, 0, '非 kiai 段'],
    [919, 0, '拍 1000 的闪起点 920 之前（最近一拍 500 不是 kiai）'],
    [920, 0.15, '拍 1000 的闪起点 920：0.15'],
    [1107.5, 0.04393398, 'τ = 187.5：0.15 × (1 − sin(π/4))'],
    [1294, 0.15 * (1 - Math.sin((Math.PI / 2) * (374 / 375))), 'τ = 374：快淡完'],
    [1295, 0, 'τ = 375：淡完'],
    [1420, 0.15, '下一拍 1500 的闪起点 1420：直接回到 0.15'],
    [2420, 0.15, 'kiai 里最后一拍 2500 的闪起点 2420'],
    [2920, 0, '拍 3000 不是 kiai：最近一拍不闪'],
    [3420, 0, '出 kiai 之后的拍 3500：不闪'],
  ] as const) {
    const f = flashes(s, ruleset, time)
    close(f.roll, want, `鼓卷 t=${time}（${label}）`, 1e-6)
    close(f.swell, want, `摇铃 t=${time}（${label}）`, 1e-6)
  }
})

test('48e：判定之后（容器判定）鼓卷与摇铃的闪恒为 0，也没有 0.9 的命中白闪', async (t) => {
  const s = await setup(t)
  const { roll, swell } = objects()
  const ruleset = rulesetOf([roll, swell], { controlPoints: kiaiControlPoints() })
  // 判定在 2000：拍 2000 的闪从 1920 起，判定之前照闪；判定那一刻起归 0；之后的 kiai 拍（2500）也不闪。
  roll.containerJudged = true
  roll.containerJudgedAtMs = 2000
  swell.judged = true
  swell.result = HitResult.LargeBonus
  swell.hitsSoFar = 10
  swell.pressLog = [{ timeMs: 2000, deliveredAtMs: 2000, isCentre: true }]
  const before = flashes(s, ruleset, 1920)
  close(before.roll, 0.15, '鼓卷判定之前的拍：0.15')
  close(before.swell, 0.15, '摇铃判定之前的拍：0.15')
  for (const time of [2000, 2010, 2100]) {
    const f = flashes(s, ruleset, time)
    close(f.roll, 0, `鼓卷判定后 t=${time}：0（不是 0.9）`)
    close(f.swell, 0, `摇铃判定后 t=${time}：0（不是 0.9）`)
  }
  // 鼓卷容器判定后 100 ms 淡出、t > 结束 + 200 才离场；摇铃判定后 300 ms 淡出。2420 两者都在场。
  const late = flashes(s, ruleset, 2420)
  close(late.roll, 0, '判定之后的 kiai 拍：鼓卷不闪')
  close(late.swell, 0, '判定之后的 kiai 拍：摇铃不闪')
})

test('48e：导入皮肤画旧版鼓卷（taiko-roll-middle）与旧版摇铃（spinner-circle）时没有 Argon 闪层（读数 null）', async (t) => {
  const legacy = await setup(t, { 'taiko-roll-middle.png': pngOfSize(128, 128), 'spinner-circle.png': pngOfSize(120, 120) })
  const { roll, swell } = objects()
  const f = flashes(legacy, rulesetOf([roll, swell], { controlPoints: kiaiControlPoints() }), 920)
  assert.equal(f.roll, null, '旧版鼓卷：没有 Argon 闪层')
  assert.equal(f.swell, null, '旧版摇铃：没有 Argon 闪层')
})

test('48e：只带 taikohitcircle 的导入皮肤——鼓卷没有旧版主体，画内置胶囊，kiai 拍上照闪', async (t) => {
  const s = await setup(t, { 'taikohitcircle.png': pngOfSize(128, 128) })
  const { roll, swell } = objects()
  const f = flashes(s, rulesetOf([roll, swell], { controlPoints: kiaiControlPoints() }), 920)
  close(f.roll, 0.15, '内置胶囊的闪')
  close(f.swell, 0.15, '内置摇铃的闪')
})
