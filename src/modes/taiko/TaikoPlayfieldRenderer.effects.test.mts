// 18b：taiko 命中特效的渲染器单测——真实的 `TaikoPlayfieldRenderer`（`create()` → `render()` → 钩子 `__owTaikoEffects` / `__owFailObjects`），在 Node 里跑，不读像素。
//
// 桩与读法同 `taikoRendererTestKit.mts`。读数是真实 Pixi 状态（层名取自容器的真实父级、alpha / 缩放取自真实对象、宽度取自世界包围盒）。
// **期望值全部手算写死**（出处写在各用例的注释里，官方 `pinned-b11b274d`；命中动画开关与随倍速照 `fetched-fc819e0`），不调被测的曲线函数。
//
// 手算的几何（1280×720）：barHeight = 187.5，1 个官方单位 = 0.9375 px，轨道中线 y = 296.25，判定线 x = 240，Multiplier 1（本仓 0.1）的屏上滚速 0.21 px/ms。
// 命中曲线（`DrawableHit.UpdateHitStateTransforms`，起点是判定时刻）：L = 300 × (rateAdjusted ? 1 : rate)；缩放 1 − 0.2·OutQuad(τ/2L)；
// 竖直偏移 τ ≤ L：−200·Out(τ/L)，之后 −200 + 600·In((τ−L)/2L)（单位 = 播放场高 / 200）；alpha 1 − τ/800；Argon 白闪 0.9·(1 − OutQuint(τ/500))。
// 下面用到的缓动值：Out(p) = p(2−p)、In(p) = p²、OutQuad = Out、OutQuint(p) = 1 − (1−p)⁵、OutSine(p) = sin(πp/2)。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import type { FailDropSnapshot } from '../shared/failDropHook.ts'
import type { TaikoEffectsHitReading, TaikoEffectsSnapshot } from './effectsHook.ts'
import {
  createRenderer,
  drumRollState,
  fakeDocument,
  hitState,
  installBrowserStubs,
  officialAppearLeadMs,
  pngOfSize,
  rulesetOf,
  swellState,
  withImportedSkin,
} from './taikoRendererTestKit.mts'

const W = 1280
const H = 720
const UNIT = 0.9375
const DIAMETER = 89.0625 // barHeight × 官方 DEFAULT_SIZE 0.475
const S = 2000

function close(actual: number | null | undefined, expected: number, label: string, tol = 1e-4): void {
  assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= tol, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tol}）`)
}

function defaultSettings(t: TestContext): void {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
}

function hitReading(snap: TaikoEffectsSnapshot, index: number): TaikoEffectsHitReading {
  const r = snap.hits.find((h) => h.key === `hit:${index}`)
  assert.ok(r, `应有 hit:${index} 的读数（现有 ${snap.hits.map((h) => h.key).join(',')}）`)
  return r
}

function greatHit(index: number, judgedAtMs: number, overrides: Parameters<typeof hitState>[3] = {}) {
  return hitState(S, index, 0.1, { judged: true, result: HitResult.Great, judgedAtMs, ...overrides })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// D298：命中变换从判定时刻起算，命中动画开关，倍速
// ---------------------------------------------------------------------------------------------------------------------------------

test('18b（D298）：命中的音符从判定时刻起弹跳——上移、缩小、淡出、白闪，并搬进代理层（判定时刻 ≠ 物件时刻）', async (t) => {
  defaultSettings(t)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const judgedAt = S + 20
  const ruleset = rulesetOf([greatHit(0, judgedAt)])

  // 判定之前（回退）：中性值，不从物件时刻 S 起算。
  renderer.render(ruleset, S + 10)
  const before = hitReading(readEffects(), 0)
  close(before.alpha, 1, '判定前 alpha')
  close(before.scale, 1, '判定前缩放')
  close(before.offsetUnits, 0, '判定前偏移')

  // τ = 0：刚判定，alpha 1、缩放 1、偏移 0，白闪 0.9。
  renderer.render(ruleset, judgedAt)
  const at0 = hitReading(readEffects(), 0)
  close(at0.alpha, 1, 'τ=0 alpha')
  close(at0.offsetUnits, 0, 'τ=0 偏移')
  close(at0.flashAlpha, 0.9, 'τ=0 白闪')
  assert.equal(at0.layer, 'taiko-proxy', '命中的音符在代理层')

  // τ = 150：偏移 −200·Out(0.5) = −150；缩放 1 − 0.2·OutQuad(0.25) = 0.9125；alpha 1 − 150/800 = 0.8125；白闪 0.9·0.7⁵ = 0.151263 × alpha 0.8125 = 0.1229011875。
  renderer.render(ruleset, judgedAt + 150)
  const mid = hitReading(readEffects(), 0)
  close(mid.offsetUnits, -150, 'τ=150 偏移（单位）')
  close(mid.scale, 0.9125, 'τ=150 缩放')
  close(mid.alpha, 0.8125, 'τ=150 alpha')
  close(mid.flashAlpha, 0.1229011875, 'τ=150 白闪（乘音符 alpha）')

  // τ = 450（> L = 300）：偏移 −200 + 600·In(0.25) = −162.5；缩放 1 − 0.2·OutQuad(0.75) = 0.8125；alpha 1 − 450/800 = 0.4375。
  renderer.render(ruleset, judgedAt + 450)
  const late = hitReading(readEffects(), 0)
  close(late.offsetUnits, -162.5, 'τ=450 偏移')
  close(late.scale, 0.8125, 'τ=450 缩放')
  close(late.alpha, 0.4375, 'τ=450 alpha')

  // τ = 800：alpha 0 仍在场；τ = 801：存活期过，离场。
  renderer.render(ruleset, judgedAt + 800)
  close(hitReading(readEffects(), 0).alpha, 0, 'τ=800 alpha')
  renderer.render(ruleset, judgedAt + 801)
  assert.equal(readEffects().hits.length, 0, 'τ=801 离场，钩子里没有它')
})

test('18b（D298）：漏判的音符不弹跳——原地 100 ms 线性淡出，留在物件层，不闪白；100 ms 之后离场', async (t) => {
  defaultSettings(t)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const judgedAt = S + 90
  const ruleset = rulesetOf([hitState(S, 0, 0.1, { judged: true, result: HitResult.Miss, judgedAtMs: judgedAt })])
  renderer.render(ruleset, judgedAt + 50)
  const r = hitReading(readEffects(), 0)
  close(r.alpha, 0.5, '漏判 50 ms：alpha = 1 − 50/100')
  close(r.scale, 1, '漏判不缩放')
  close(r.offsetUnits, 0, '漏判不上移')
  close(r.flashAlpha, 0, '漏判不闪白')
  assert.equal(r.layer, 'taiko-objects', '漏判的音符留在物件层，不进代理层')
  renderer.render(ruleset, judgedAt + 100)
  close(hitReading(readEffects(), 0).alpha, 0, '漏判 100 ms：alpha 0')
  renderer.render(ruleset, judgedAt + 101)
  assert.equal(readEffects().hits.length, 0, '漏判 101 ms 离场')
})

test('18b（裁定 1）：命中动画开关关掉——命中的音符立即不可见、不弹跳、不进代理层，多活 30 ms 即离场；漏判淡出 60 ms', async (t) => {
  defaultSettings(t)
  setSetting(SETTINGS_SCHEMA.taikoHitAnimations, false)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const ruleset = rulesetOf([greatHit(0, S + 20), hitState(S + 500, 1, 0.1, { judged: true, result: HitResult.Miss, judgedAtMs: S + 590 })])
  renderer.render(ruleset, S + 30) // 命中 τ = 10
  const snap = readEffects()
  assert.equal(snap.settings.hitAnimations, false, '渲染器这一帧读到的开关')
  const hit = hitReading(snap, 0)
  close(hit.alpha, 0, '开关关：命中的音符 alpha 0（FadeOut() 立即）')
  close(hit.offsetUnits, 0, '开关关：不上移')
  close(hit.scale, 1, '开关关：不缩放')
  assert.equal(hit.layer, 'taiko-objects', '开关关：命中不进代理层')
  renderer.render(ruleset, S + 20 + 31)
  assert.ok(!readEffects().hits.some((h) => h.key === 'hit:0'), '判定后 31 ms 离场（SECOND_HIT_WINDOW = 30）')
  renderer.render(ruleset, S + 590 + 30) // 漏判 τ = 30
  close(hitReading(readEffects(), 1).alpha, 0.5, '开关关：漏判淡出 60 ms，τ=30 时 alpha 0.5')
  renderer.render(ruleset, S + 590 + 61)
  assert.ok(!readEffects().hits.some((h) => h.key === 'hit:1'), '开关关：漏判 61 ms 离场')
})

test('18b（裁定 1）：倍速——rateAdjusted 关时弹跳时长随倍速（DT 1.5：L = 450），rateAdjusted 开时不随（L = 300）', async (t) => {
  defaultSettings(t)
  setSetting(SETTINGS_SCHEMA.taikoRateAdjustedHitAnimation, false)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const judgedAt = S + 20
  const ruleset = rulesetOf([greatHit(0, judgedAt)], { rate: 1.5 })
  // rateAdjusted 关、rate 1.5：L = 450。τ = 225：偏移 −200·Out(0.5) = −150；缩放 1 − 0.2·OutQuad(225/900) = 0.9125；alpha 不随倍速（1 − 225/800 = 0.71875）。
  renderer.render(ruleset, judgedAt + 225)
  const snap = readEffects()
  assert.equal(snap.settings.rate, 1.5)
  assert.equal(snap.settings.rateAdjusted, false)
  const a = hitReading(snap, 0)
  close(a.offsetUnits, -150, 'DT τ=225 偏移')
  close(a.scale, 0.9125, 'DT τ=225 缩放')
  close(a.alpha, 0.71875, 'DT τ=225 alpha（不随倍速）')
  // τ = 450：L = 450，正好在最高点 −200。
  renderer.render(ruleset, judgedAt + 450)
  close(hitReading(readEffects(), 0).offsetUnits, -200, 'DT τ=450 偏移（最高点）')
  // 同一个 τ = 450，开着 rateAdjusted：L = 300，已在下落段：−162.5。
  setSetting(SETTINGS_SCHEMA.taikoRateAdjustedHitAnimation, true)
  renderer.render(ruleset, judgedAt + 450)
  close(hitReading(readEffects(), 0).offsetUnits, -162.5, 'rateAdjusted 开：DT τ=450 偏移（L 仍是 300）')
})

// ---------------------------------------------------------------------------------------------------------------------------------
// kiai 逐音符闪（Argon）
// ---------------------------------------------------------------------------------------------------------------------------------

function kiaiControlPoints(): ControlPointInfo {
  const cp = new ControlPointInfo()
  cp.add(0, { kind: 'timing', time: 0, beatLength: 500, timeSignature: 4, omitFirstBarLine: false })
  cp.add(1000, { kind: 'effect', time: 1000, kiaiMode: true, scrollSpeed: 1 })
  return cp
}

test('18b（故事 38）：kiai 拍上未判定的音符闪白——拍前 80 ms 起 0.15，OutSine 淡出 0.75 拍；非 kiai 拍不闪；判定后由命中白闪接管', async (t) => {
  defaultSettings(t)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const note = hitState(3000, 0, 0.1)
  const ruleset = rulesetOf([note], { controlPoints: kiaiControlPoints() })
  const flashAt = (t0: number): number => {
    renderer.render(ruleset, t0)
    return hitReading(readEffects(), 0).flashAlpha
  }
  close(flashAt(500), 0, '非 kiai 拍（t=500）：不闪')
  assert.equal(readEffects().kiaiBeat, null, '非 kiai 时钩子里没有 kiai 拍')
  // 拍在 1000，闪从 920 起：τ = 0 → 0.15。
  close(flashAt(920), 0.15, 't=920：0.15')
  assert.deepEqual(readEffects().kiaiBeat, { timeMs: 1000, beatLengthMs: 500 }, '最近一拍 b = 1000，拍长 500')
  // τ = 187.5，淡出时长 0.75 × 500 = 375：0.15 × (1 − OutSine(0.5)) = 0.15 × (1 − 0.70710678) = 0.04393398。
  close(flashAt(1107.5), 0.04393398, 't=1107.5：0.15·(1 − sin(π/4))')
  close(flashAt(1296), 0, 'τ = 376 > 375：淡完了')
  // 下一拍 1500，闪从 1420 起：新拍把 alpha 直接置回 0.15，不接旧拍的尾巴。
  close(flashAt(1420), 0.15, '下一拍 t=1420：0.15')
  // 判定之后（Great，τ = 0）：kiai 闪让位给命中白闪 0.9（不是 0.15）。
  note.judged = true
  note.result = HitResult.Great
  note.judgedAtMs = 1420
  close(flashAt(1420), 0.9, '判定后：白闪 0.9，不是 kiai 闪')
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 命中爆炸
// ---------------------------------------------------------------------------------------------------------------------------------

test('18b（裁定 4）：Argon 爆炸——Great 与 Ok 亮度不同（0.25 / 0.05 @15 ms，1 / 0.2 @30 ms），Miss 不画，寿命 480 / 230 ms，层在判定圈之下', async (t) => {
  defaultSettings(t)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const ruleset = rulesetOf([
    hitState(S, 0, 0.1, { judged: true, result: HitResult.Great, judgedAtMs: S }),
    hitState(S, 1, 0.1, { judged: true, result: HitResult.Ok, judgedAtMs: S }),
    hitState(S, 2, 0.1, { judged: true, result: HitResult.Miss, judgedAtMs: S }),
  ])
  const ex = (snap: TaikoEffectsSnapshot, index: number) => snap.explosions.find((e) => e.index === index)
  // τ = 15：Great (15/30)² = 0.25；Ok 0.2 × 0.25 = 0.05。
  renderer.render(ruleset, S + 15)
  let snap = readEffects()
  close(ex(snap, 0)?.alpha, 0.25, 'Great τ=15')
  close(ex(snap, 1)?.alpha, 0.05, 'Ok τ=15')
  assert.equal(ex(snap, 2), undefined, 'Miss 不画（Argon）')
  assert.equal(ex(snap, 0)?.style, 'argon')
  assert.equal(ex(snap, 0)?.layer, 'taiko-explosions')
  close(ex(snap, 0)?.diameterPx, DIAMETER, '外环直径 = barHeight × 0.475')
  // τ = 30：峰值，Great 1、Ok 0.2。
  renderer.render(ruleset, S + 30)
  snap = readEffects()
  close(ex(snap, 0)?.alpha, 1, 'Great τ=30')
  close(ex(snap, 1)?.alpha, 0.2, 'Ok τ=30')
  // Great τ = 255：1 − OutQuint(225/450) = 0.5⁵ = 0.03125；Ok τ = 130：0.2 × (1 − OutQuint(100/200)) = 0.2 × 0.03125 = 0.00625。
  renderer.render(ruleset, S + 255)
  snap = readEffects()
  close(ex(snap, 0)?.alpha, 0.03125, 'Great τ=255')
  assert.equal(ex(snap, 1), undefined, 'Ok 寿命 230 ms：τ=255 已离场')
  renderer.render(ruleset, S + 130)
  close(ex(readEffects(), 1)?.alpha, 0.00625, 'Ok τ=130')
  renderer.render(ruleset, S + 481)
  assert.equal(ex(readEffects(), 0), undefined, 'Great 寿命 480 ms：τ=481 离场')
  renderer.render(ruleset, S - 5)
  assert.equal(readEffects().explosions.length, 0, '回退到判定之前：爆炸消失')
})

test('18b（故事 36）：大音符第二击——Argon 爆炸外环 500 ms OutQuint 放大到 1/0.65（τ2 = 250 时 1.521635 倍）；没有第二击不放大', async (t) => {
  defaultSettings(t)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const strong = hitState(S, 0, 0.1, {
    isStrong: true,
    judged: true,
    result: HitResult.Great,
    judgedAtMs: S,
    strongJudged: true,
    strongResult: HitResult.LargeBonus,
    strongJudgedAtMs: S + 100,
  })
  const single = hitState(S, 1, 0.1, { isStrong: true, judged: true, result: HitResult.Great, judgedAtMs: S, strongJudged: false })
  const ruleset = rulesetOf([strong, single])
  const ex = (index: number) => readEffects().explosions.find((e) => e.index === index)!
  renderer.render(ruleset, S + 50) // 第二击之前
  close(ex(0).outerScale, 1, '第二击之前外环缩放 1')
  // τ2 = 250：1 + (1/0.65 − 1) × (1 − 0.5⁵) = 1 + 0.5384615 × 0.96875 = 1.5216346；直径 89.0625 × 1.5216346 = 135.5206。
  renderer.render(ruleset, S + 350)
  close(ex(0).outerScale, 1.5216346, '第二击 250 ms 后外环缩放', 1e-6)
  close(ex(0).diameterPx, 135.5206, '第二击 250 ms 后外环直径（px）', 1e-3)
  close(ex(1).outerScale, 1, '没有第二击：外环不放大')
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 小节线
// ---------------------------------------------------------------------------------------------------------------------------------

test('18b（D294、故事 37）：Argon 小节线——宽 2 单位、大节 α1 + 锚 α0.3、小节 α0.5 无锚、与同速音符同位置、从 S 起 150 ms 线性淡出后离场；层在物件之下', async (t) => {
  defaultSettings(t)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const ruleset = rulesetOf([hitState(S, 0, 0.1)], {
    barLines: [
      { time: S, major: true, scrollPxPerMs: 0.1 },
      { time: S, major: false, scrollPxPerMs: 0.1 },
      { time: S, major: true, scrollPxPerMs: 0.2 },
    ],
  })
  const line = (snap: TaikoEffectsSnapshot, index: number) => snap.barLines.find((b) => b.index === index)!
  const lead = officialAppearLeadMs(W, H, 1)
  renderer.render(ruleset, S - lead - 1)
  assert.equal(readEffects().barLines.length, 0, '出场前 1 ms：不在场')
  renderer.render(ruleset, S - 500)
  const snap = readEffects()
  assert.equal(snap.barLines.length, 3)
  // x = 240 + 500 × 0.21 = 345（与 Multiplier 1 的音符同一公式）；速度 0.2 的那条 240 + 500 × 0.42 = 450。
  close(line(snap, 0).x, 345, '大节 x（= 240 + 500 × 0.21）')
  close(line(snap, 1).x, 345, '小节 x')
  close(line(snap, 2).x, 450, '速度翻倍的小节线 x（用它自己的滚速：240 + 500 × 0.42）')
  // 宽 2 单位 = 1.875 px，高 = 播放场高 187.5 px；大节与小节同宽。
  close(line(snap, 0).widthPx, 2 * UNIT, '大节宽')
  close(line(snap, 1).widthPx, 2 * UNIT, '小节同宽（官方不随大节变宽）')
  close(line(snap, 0).heightPx, 187.5, '主线高 = 播放场高')
  close(line(snap, 0).lineAlpha, 1, '大节主线 α')
  close(line(snap, 0).anchorAlpha, 0.3, '大节锚 α')
  close(line(snap, 1).lineAlpha, 0.5, '小节主线 α')
  close(line(snap, 1).anchorAlpha, 0, '小节没有锚')
  assert.equal(line(snap, 0).style, 'argon')
  assert.equal(line(snap, 0).layer, 'taiko-bar-lines')
  // 淡出：S 时 1，S+75 时 0.5，S+150 时离场。
  renderer.render(ruleset, S)
  close(line(readEffects(), 0).alpha, 1, 'τ=0')
  renderer.render(ruleset, S + 75)
  close(line(readEffects(), 0).alpha, 0.5, 'τ=75')
  renderer.render(ruleset, S + 150)
  assert.equal(readEffects().barLines.length, 0, 'τ=150 离场')
})

test('18b（D334）：导入皮肤带 taiko-barline——精灵、FillMode.Fill（宽 = max(盒宽, 盒高 × 宽高比)），不分大节小节，不画锚', async (t) => {
  defaultSettings(t)
  // 贴图 1×100（宽高比 0.01）：盒 = 1.875 × 165（0.88 × 187.5）；盒高 × 比 = 1.65 < 1.875 → 宽 1.875、高 187.5。
  {
    const { readEffects, onCleanup } = stubs(t)
    await withImportedSkin(onCleanup, { 'taiko-barline.png': pngOfSize(1, 100) }, '18b-barline-thin')
    const renderer = await createRenderer(W, H)
    t.after(() => renderer.dispose())
    const ruleset = rulesetOf([], { barLines: [{ time: S, major: true, scrollPxPerMs: 0.1 }, { time: S, major: false, scrollPxPerMs: 0.1 }] })
    renderer.render(ruleset, S - 500)
    const [a, b] = readEffects().barLines
    assert.equal(a!.style, 'legacy')
    close(a!.widthPx, 1.875, '细贴图：宽 = 盒宽')
    close(a!.heightPx, 187.5, '细贴图：高 = 宽 / 宽高比 = 187.5')
    close(a!.anchorAlpha, 0, '旧版不画锚')
    close(a!.lineAlpha, b!.lineAlpha, '旧版不分大节小节')
  }
  // 贴图 8×100（宽高比 0.08）：盒高 × 比 = 13.2 > 1.875 → 宽 13.2、高 165（比盒还宽，官方 Fill 的行为）。
  {
    const { readEffects, onCleanup } = stubs(t)
    await withImportedSkin(onCleanup, { 'taiko-barline.png': pngOfSize(8, 100) }, '18b-barline-wide')
    const renderer = await createRenderer(W, H)
    t.after(() => renderer.dispose())
    renderer.render(rulesetOf([], { barLines: [{ time: S, major: true, scrollPxPerMs: 0.1 }] }), S - 500)
    const a = readEffects().barLines[0]!
    close(a.widthPx, 13.2, '宽贴图：宽 = 盒高 × 宽高比')
    close(a.heightPx, 165, '宽贴图：高 = 0.88 × 播放场高')
  }
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 代理层（D329）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18b（D329）：代理层——层序在判定文字层之上；命中的音符与 S−100 起的摇铃在代理层；撤销判定搬回物件层；失败时代理层 alpha 跟物件层', async (t) => {
  defaultSettings(t)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const idle = hitState(S + 400, 0, 0.1)
  const hit = hitState(S, 1, 0.1, { judged: true, result: HitResult.Great, judgedAtMs: S })
  const ruleset = rulesetOf([idle, hit, swellState(S + 1000, S + 3000, 2, 0.1)])
  renderer.render(ruleset, S + 100)
  let snap = readEffects()
  const order = snap.stageOrder
  assert.ok(order.indexOf('taiko-proxy') > order.indexOf('taiko-judgement'), '代理层在判定文字层之上')
  assert.ok(order.indexOf('taiko-judgement') > order.indexOf('taiko-objects'), '判定文字层在物件层之上')
  assert.equal(hitReading(snap, 1).layer, 'taiko-proxy', '命中的音符在代理层')
  assert.equal(hitReading(snap, 0).layer, 'taiko-objects', '未判定的音符在物件层')
  assert.equal(snap.swells.find((s) => s.index === 2)?.layer, 'taiko-objects', '摇铃在 S−100 之前在物件层')
  renderer.render(ruleset, S + 900) // S_swell − 100
  assert.equal(readEffects().swells.find((s) => s.index === 2)?.layer, 'taiko-proxy', '摇铃从 S−100 起在代理层')
  renderer.render(ruleset, S + 899)
  assert.equal(readEffects().swells.find((s) => s.index === 2)?.layer, 'taiko-objects', 'S−101 回到物件层')
  // 撤销判定：搬回物件层。
  hit.judged = false
  hit.result = null
  hit.judgedAtMs = null
  renderer.render(ruleset, S + 100)
  assert.equal(hitReading(readEffects(), 1).layer, 'taiko-objects', '撤销判定后回到物件层')
  hit.judged = true
  hit.result = HitResult.Great
  hit.judgedAtMs = S
  // 失败时：物件层淡出，代理层同步（F = 3000，p = 0.25 → 物件层 0.5）。
  renderer.render(ruleset, 3000)
  renderer.setFailDrop({ failStartTrackMs: 3000, terminal: false })
  renderer.render(ruleset, 3000)
  renderer.render(ruleset, 3625)
  snap = readEffects()
  close(snap.layerAlpha.objects, 0.5, '失败 p=0.25：物件层 alpha')
  close(snap.layerAlpha.proxy, 0.5, '失败 p=0.25：代理层 alpha 同步')
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 飞出的小音符（D341）
// ---------------------------------------------------------------------------------------------------------------------------------

test('18b（D341）：鼓卷 tick 命中飞出小音符——起点 = tick 时刻 + 判定偏移（夹到窗内），类型随按键，大小随鼓卷是否强击，走命中曲线；漏判的 tick 与动画关时不生成', async (t) => {
  defaultSettings(t)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  // tick 在 S+100，按下在 S+130（偏移 30 < 窗 50）→ 起点 S+130；第二个 tick 漏判。
  const ticks = [
    { time: S + 100, hitWindowMs: 50, judged: true, result: HitResult.SmallBonus, judgedAtMs: S + 130, pressType: 'rim' as const },
    { time: S + 300, hitWindowMs: 50, judged: true, result: HitResult.IgnoreMiss, judgedAtMs: S + 350, pressType: null },
  ]
  const roll = drumRollState(S, S + 1000, 0, 0.1, { ticks })
  const strongRoll = drumRollState(S + 5000, S + 6000, 1, 0.1, { isStrong: true, ticks: [{ time: S + 5100, hitWindowMs: 50, judged: true, result: HitResult.SmallBonus, judgedAtMs: S + 5100, pressType: 'centre' as const }] })
  const ruleset = rulesetOf([roll, strongRoll])
  renderer.render(ruleset, S + 130)
  assert.equal(readEffects().flyingHits.length, 0, '回退 / 刚到起点（t = 起点）：不画')
  // τ = 150：偏移 −150 单位，缩放 0.9125，alpha 0.8125；类型 rim；普通大小 89.0625 × 0.9125 = 81.2695（世界包围盒含缩放）。
  renderer.render(ruleset, S + 130 + 150)
  let snap = readEffects()
  assert.equal(snap.flyingHits.length, 1, '漏判的 tick 不生成')
  const fly = snap.flyingHits[0]!
  assert.equal(fly.layer, 'taiko-flying')
  assert.equal(fly.hitType, 'rim', '类型随按下的键（咔）')
  close(fly.offsetUnits, -150, '飞出 τ=150 偏移')
  close(fly.scale, 0.9125, '飞出 τ=150 缩放')
  close(fly.alpha, 0.8125, '飞出 τ=150 alpha')
  close(fly.widthPx, DIAMETER * 0.9125, '普通鼓卷的小音符大小', 1e-3)
  // 强击鼓卷：0.475/0.65 × 187.5 = 137.0192；× 0.9125 = 125.030。
  renderer.render(ruleset, S + 5100 + 150)
  snap = readEffects()
  const strongFly = snap.flyingHits.find((f) => f.isStrong)!
  assert.ok(strongFly, '强击鼓卷的 tick 命中也飞出')
  assert.equal(strongFly.hitType, 'centre')
  close(strongFly.widthPx, 125.03, '强击鼓卷的小音符大小', 5e-3)
  // 命中动画关：不生成。
  setSetting(SETTINGS_SCHEMA.taikoHitAnimations, false)
  renderer.render(ruleset, S + 130 + 150)
  assert.equal(readEffects().flyingHits.length, 0, '命中动画关着：不生成飞出的小音符')
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 判定文字（D343）与旧版爆炸（D335）
// ---------------------------------------------------------------------------------------------------------------------------------

/** 浏览器桩 + 判定文字桩（已判定的音符会飘字，`Text` 要读字族与字体）。 */
function stubs(t: TestContext): ReturnType<typeof installBrowserStubs> {
  const k = installBrowserStubs(t)
  installTextStubs(t)
  return k
}

function installTextStubs(t: TestContext): void {
  // 判定文字（`Text`）要读字族与字体（`design/canvasText.ts`）：同 `TaikoPlayfieldRenderer.failDrop.test.mts` 的桩。
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
}

function judgementTexts(): NonNullable<FailDropSnapshot['judgementTexts']> {
  const fn = (globalThis as unknown as { window: { __owFailObjects?: () => FailDropSnapshot } }).window.__owFailObjects
  assert.ok(fn, '渲染器应当已经把 __owFailObjects 装到 window 上')
  return fn().judgementTexts ?? []
}

test('18b（D343）：判定文字从判定时刻起飘（800 ms OutQuint 淡出，122），不是物件时刻', async (t) => {
  defaultSettings(t)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const judgedAt = S + 30
  const ruleset = rulesetOf([greatHit(0, judgedAt)])
  renderer.render(ruleset, judgedAt)
  assert.equal(readEffects().hits.length, 1)
  close(judgementTexts()[0]?.alpha, 1, '判定那一刻文字 alpha 1')
  // 判定后 300 ms：官方 `FadeOutFromOne(800, OutQuint)`：alpha = (1 − 300/800)^5 = 0.0953674（从物件时刻起算会是 (1 − 330/800)^5 = 0.0710）。
  renderer.render(ruleset, judgedAt + 300)
  close(judgementTexts()[0]?.alpha, Math.pow(0.625, 5), '判定后 300 ms 文字 alpha')
  // 判定后 200 ms：(1 − 200/800)^5 = 0.2373（旧的线性 600 ms 是 0.667）。
  renderer.render(ruleset, judgedAt + 200)
  close(judgementTexts()[0]?.alpha, Math.pow(0.75, 5), '判定后 200 ms 文字 alpha')
  renderer.render(ruleset, judgedAt + 801)
  assert.equal(judgementTexts().length, 0, '800 ms 之后离场')
})

// 122（D-02）：官方 `ArgonJudgementPiece`：判定容器是 `FillMode.Fit` 的方块（边长 = 播放场高，`TaikoPlayfield.cs:157-163`），横向以判定线为中心、顶 = 条带顶；
// 文字锚在方块中心，Y 相对方块高。1280×720：barTop = 202.5、barHeight = 187.5、判定线 x = 240，方块中心 y = 296.25。
test('122（D-02）：命中判定字的位置——x = 判定线，Y 从中心上 0.6 个播放场高升到 1.0（OutQuint 800 ms），缩放 1 → 1.4；Great 带 8 个环、Ok 带 4 个', async (t) => {
  defaultSettings(t)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const ruleset = rulesetOf([greatHit(0, S), hitState(S + 100, 1, 0.1, { judged: true, result: HitResult.Ok, judgedAtMs: S + 100 })])
  renderer.render(ruleset, S + 100)
  const first = readEffects().judgements
  const great0 = first.find((j) => j.key === 'hit:0')!
  const ok0 = first.find((j) => j.key === 'hit:1')!
  // 刚判定的 Ok：Y = 296.25 − 0.6 × 187.5 = 183.75；Great 已过 100 ms：p = 0.125，OutQuint = 1 − 0.875⁵ = 0.486969。
  close(ok0.x, 240, 'Ok 的 x = 判定线')
  close(ok0.y, 296.25 - 0.6 * 187.5, 'Ok 刚判定的 y')
  close(ok0.scale, 1, 'Ok 刚判定的缩放')
  const e = 1 - Math.pow(0.875, 5)
  close(great0.y, 296.25 + 187.5 * (-0.6 - 0.4 * e), 'Great +100 ms 的 y')
  close(great0.scale, 1 + 0.4 * e, 'Great +100 ms 的缩放')
  close(great0.rotationRad, 0, '命中不旋转')
  assert.equal(great0.ringCount, 8, 'Great：4 小 + 4 大')
  assert.equal(ok0.ringCount, 4, 'Ok：4 小')
  // 字距 10 个官方单位（Regular 20 的字体、加色混合）。
  assert.equal(great0.additive, true, '加色混合')
  close(great0.letterSpacingUnits, 10, '字距 10')
  close(great0.fontUnits, 20, '字号 20')
})

test('122（D-02）：Miss 判定字——整块 1.6 → 1、下坠、倾斜 40°，没有环爆', async (t) => {
  defaultSettings(t)
  const { readEffects } = stubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const ruleset = rulesetOf([hitState(S, 0, 0.1, { judged: true, result: HitResult.Miss, judgedAtMs: S })])
  renderer.render(ruleset, S)
  const at0 = readEffects().judgements[0]!
  close(at0.scale, 1.6, 'Miss 起始整块缩放')
  close(at0.y, 296.25, 'Miss 文字起点在方块中心')
  close(at0.rotationRad, 0, '起始不旋转')
  assert.equal(at0.ringCount, 0, 'Miss 没有环爆')
  // +160 ms：p = 0.2，InQuint = 0.00032；文字下移 100 × 187.5 × 0.00032 = 6 px；旋转 40° × 0.00032；整块缩放 1。
  renderer.render(ruleset, S + 160)
  const mid = readEffects().judgements[0]!
  close(mid.scale, 1, '+160 ms 整块缩放回到 1')
  close(mid.y, 296.25 + 187.5 * 100 * Math.pow(0.2, 5), '+160 ms 文字 y（下坠）', 1e-3)
  close(mid.rotationRad, ((40 * Math.PI) / 180) * Math.pow(0.2, 5), '+160 ms 旋转', 1e-6)
  close(mid.alpha, Math.pow(0.8, 5), '+160 ms alpha')
})

test('18b（D335）：导入皮肤带 taiko-hit300——判定文字整个藏起来，爆炸换成旧版（0.6 → 1.1 缩放、120 ms 渐入 + 180 ms 渐出）；没有 taiko-hit100 的 Ok 档仍用 Argon', async (t) => {
  defaultSettings(t)
  const { readEffects, onCleanup } = stubs(t)
  await withImportedSkin(onCleanup, { 'taiko-hit300.png': pngOfSize(128, 128) }, '18b-explosion')
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const ruleset = rulesetOf([
    hitState(S, 0, 0.1, { judged: true, result: HitResult.Great, judgedAtMs: S }),
    hitState(S, 1, 0.1, { judged: true, result: HitResult.Ok, judgedAtMs: S }),
  ])
  // τ = 60：包络 60/120 = 0.5；缩放 0.6 + 0.5 × 60/96 = 0.9125；贴图 128 px / 缩放 1 × 0.9375 = 120 → 世界宽 120 × 0.9125 = 109.5。
  renderer.render(ruleset, S + 60)
  const snap = readEffects()
  const great = snap.explosions.find((e) => e.index === 0)!
  const ok = snap.explosions.find((e) => e.index === 1)!
  assert.equal(great.style, 'legacy')
  close(great.alpha, 0.5, '旧版爆炸 τ=60 包络')
  close(great.containerScale, 0.9125, '旧版爆炸 τ=60 缩放')
  close(great.diameterPx, 109.5, '旧版爆炸 τ=60 世界宽', 1e-3)
  assert.equal(ok.style, 'argon', '没有 taiko-hit100：Ok 档用 Argon')
  assert.equal(judgementTexts().length, 0, '有 taiko-hit300：不显示判定文字')
  // τ = 210：1 − (210 − 120)/180 = 0.5；τ = 300：离场。
  renderer.render(ruleset, S + 210)
  close(readEffects().explosions.find((e) => e.index === 0)!.alpha, 0.5, '旧版爆炸 τ=210 包络')
  renderer.render(ruleset, S + 300)
  assert.equal(readEffects().explosions.find((e) => e.index === 0), undefined, '旧版爆炸 τ=300 离场')
})

test('18b（D335）：没有 taiko-hit300 的导入皮肤仍显示判定文字，爆炸走 Argon', async (t) => {
  defaultSettings(t)
  const { readEffects, onCleanup } = stubs(t)
  await withImportedSkin(onCleanup, { 'taiko-barline.png': pngOfSize(1, 100) }, '18b-no-hit300')
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const ruleset = rulesetOf([greatHit(0, S)])
  renderer.render(ruleset, S + 15)
  assert.equal(readEffects().explosions[0]?.style, 'argon')
  assert.equal(judgementTexts().length, 1, '没有 taiko-hit300：判定文字照常')
})

test('18b（D335）：旧版强击图——大音符第二击之后换成 taiko-hit300k（50 ms OutQuint 交叉淡变）', async (t) => {
  defaultSettings(t)
  const { readEffects, onCleanup } = stubs(t)
  await withImportedSkin(onCleanup, { 'taiko-hit300.png': pngOfSize(128, 128), 'taiko-hit300k.png': pngOfSize(128, 128) }, '18b-explosion-k')
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const ruleset = rulesetOf([
    hitState(S, 0, 0.1, { isStrong: true, judged: true, result: HitResult.Great, judgedAtMs: S, strongJudged: true, strongResult: HitResult.LargeBonus, strongJudgedAtMs: S + 100 }),
  ])
  renderer.render(ruleset, S + 50)
  assert.equal(readEffects().explosions[0]?.showsStrongSprite, false, '第二击之前：普通图')
  renderer.render(ruleset, S + 160) // τ2 = 60 ≥ 50：强击图 α 1、普通图 α 0
  assert.equal(readEffects().explosions[0]?.showsStrongSprite, true, '第二击 50 ms 之后：强击图')
})
