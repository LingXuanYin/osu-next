// 48w：osu! 判定光（皮肤元素 `lighting`）的纯函数：曲线与「谁有光」的规则。
//
// 官方出处（`pinned-b11b274d`，读原文核过）：
//   曲线   `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableOsuJudgement.cs:73-87`：
//            `Lighting.Alpha = 0`；设置「命中光效」开时 `ScaleTo(0.8f).ScaleTo(1.2f, 600, Easing.Out)`、`FadeIn(200).Then().Delay(200).FadeOut(1000)`；关时什么都不播。
//   颜色   `SkinnableLighting.cs:46`：`IsHit && !Type.IsTick()` 取判定那一刻的强调色，否则 `Color4.Transparent`；`HitResult.IsTick`（`HitResult.cs:248-262`）含 `SliderTailHit`。
//
// 期望值全是手算的字面数（算式写在旁边），不 import 产品里的缓动函数。
//   透明度：[0, 200] 0 → 1 线性；[200, 400] 保持 1；[400, 1400] 1 → 0 线性。
//   缩放：  0.8 → 1.2，600 ms，Easing.Out（= OutQuad，p × (2 − p)）；600 ms 之后保持 1.2。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { JUDGEMENT_LIGHTING_LIFETIME_MS, judgementLightingAt, judgementLightingLit, writeJudgementLighting } from './osuLegacyFeedbackCurves.ts'

function near(actual: number, expected: number, label: string, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}`)
}

test('判定光曲线：透明度 0 → 1 用 200 ms、保持 200 ms、再 1000 ms 到 0（0、100、200、400、900、1400 ms）', () => {
  const want: ReadonlyArray<readonly [number, number]> = [
    [0, 0], // FadeIn 起点
    [100, 0.5], // 200 ms 线性的一半
    [200, 1], // 淡入刚完
    [400, 1], // 保持了 200 ms，淡出刚要开始
    [900, 0.5], // 淡出 1000 ms 线性的一半
    [1400, 0], // 淡出走完
  ]
  for (const [dt, alpha] of want) near(judgementLightingAt(dt, true)!.alpha, alpha, `${dt} ms 的透明度`)
})

test('判定光曲线：缩放 0.8 → 1.2 用 600 ms Easing.Out（OutQuad），600 ms 之后保持 1.2（0、100、200、400、900、1400 ms）', () => {
  // OutQuad(p) = p × (2 − p)：p = 1/6 → 11/36；p = 1/3 → 5/9；p = 2/3 → 8/9。缩放 = 0.8 + 0.4 × OutQuad(p)。
  const want: ReadonlyArray<readonly [number, number]> = [
    [0, 0.8],
    [100, 0.8 + (0.4 * 11) / 36], // 0.92222…
    [200, 0.8 + (0.4 * 5) / 9], // 1.02222…
    [400, 0.8 + (0.4 * 8) / 9], // 1.15555…
    [900, 1.2],
    [1400, 1.2],
  ]
  for (const [dt, scale] of want) near(judgementLightingAt(dt, true)!.scale, scale, `${dt} ms 的缩放`)
})

test('判定光曲线：「命中光效」设置关时为空，不论过了多久（官方此时不播任何过渡，`:79`）', () => {
  for (const dt of [0, 100, 200, 400, 900, 1400]) assert.equal(judgementLightingAt(dt, false), null, `${dt} ms`)
  const out = { alpha: 0.25, scale: 0.75 }
  assert.equal(writeJudgementLighting(out, 100, false), false)
  assert.deepEqual(out, { alpha: 0.25, scale: 0.75 }, '关着时不写输出')
})

test('判定光曲线：还没到判定时刻（dt < 0）为空；整条曲线的寿命是 1400 ms（200 + 200 + 1000，官方 `LifetimeEnd = Lighting.LatestTransformEndTime`）', () => {
  assert.equal(judgementLightingAt(-1, true), null)
  assert.equal(JUDGEMENT_LIGHTING_LIFETIME_MS, 1400)
})

test('判定光曲线：write 版本写进传入的对象（逐帧不分配）并返回 true，值与分配版本一致', () => {
  const out = { alpha: -1, scale: -1 }
  assert.equal(writeJudgementLighting(out, 100, true), true)
  assert.deepEqual(out, judgementLightingAt(100, true))
})

test('谁有光：命中且不是 tick 类的判定出强调色（Great / Ok / Meh，官方 `IsHit && !IsTick`）', () => {
  for (const result of [HitResult.Great, HitResult.Ok, HitResult.Meh, HitResult.Perfect, HitResult.Good]) assert.equal(judgementLightingLit(result), true, `HitResult ${result}`)
})

test('谁有光：miss 类透明（Miss、IgnoreMiss、LargeTickMiss、SmallTickMiss、ComboBreak）', () => {
  for (const result of [HitResult.Miss, HitResult.IgnoreMiss, HitResult.LargeTickMiss, HitResult.SmallTickMiss, HitResult.ComboBreak, HitResult.None]) assert.equal(judgementLightingLit(result), false, `HitResult ${result}`)
})

test('谁有光：tick 类透明，包括命中的（LargeTickHit、SmallTickHit，以及 `IsTick` 含的 SliderTailHit）', () => {
  for (const result of [HitResult.LargeTickHit, HitResult.SmallTickHit, HitResult.SliderTailHit]) assert.equal(judgementLightingLit(result), false, `HitResult ${result}`)
})
