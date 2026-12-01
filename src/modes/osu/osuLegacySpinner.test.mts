// 39f 段 A 单测：osuLegacySpinner.ts 的纯函数（旧版转盘的选择、新式/旧式的几何与时间线）。
//
// 期望值全部按官方 `pinned-b11b274d` 的公式现算后写成字面量（公式与出处写在各用例注释里），不 import
// 被测模块的常数。出处 file:line 指向参照树里的原文（行号以 `git show` 取到的文件为准）。
// 缓动：`Easing.Out` = OutQuad（`osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs:50-52`，t×(2−t)）；
// `ScaleTo`/`FadeOut`/`FadeInFromZero`/`MoveToOffset` 的缺省缓动是 `Easing.None`（线性，
// `osu.Framework/Graphics/TransformSequenceExtensions.cs` 的各签名）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LEGACY_SPINNER_LAYOUT,
  approachCircleScale,
  bonusCounterAt,
  clearSpriteAt,
  legacyFixedMiddleTint,
  legacyGroupAlpha,
  legacySpinnerKind,
  legacySpinnerKindOfSkin,
  metreBarCount,
  newStyleGlowHitFade,
  newStyleGlowTint,
  metreHeight,
  metreWindow,
  newStyleGlowAlpha,
  newStyleRotations,
  newStyleScale,
  spinSpriteAlpha,
  spinningSampleFrequency,
  spmOffsetY,
  windowToPlayfield,
} from './osuLegacySpinner.ts'

const EPS = 1e-9

function near(actual: number, expected: number, message = ''): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${message} actual=${actual} expected=${expected}`)
}

// 不应被调用的随机源：闪烁关闭时官方不取随机数（`LegacyOldStyleSpinner.cs:127` 的 `spinnerBlink &&` 短路）。
const neverRandom = (): number => {
  throw new Error('闪烁关闭时不应取随机数')
}

test('选择：spinner-top 与 spinner-background 的四种组合（OsuLegacySkinTransformer.cs:267-275）', () => {
  // :270 `GetTexture("spinner-top") != null && !hasBackground` ⇒ 新式；:272 `hasBackground` ⇒ 旧式；:275 否则 null
  assert.equal(legacySpinnerKind(true, false), 'new')
  assert.equal(legacySpinnerKind(true, true), 'old', '两张都有时旧式优先（background 存在即旧式，不论 top）')
  assert.equal(legacySpinnerKind(false, true), 'old')
  assert.equal(legacySpinnerKind(false, false), null, '只有 approachcircle 等其他零件也是 null')
})

test('新式缩放：0.625 × (0.8 + 0.2 × OutQuad(p))（LegacyNewStyleSpinner.cs:147）', () => {
  // p=0 ⇒ 0.625×0.8 = 0.5；p=0.5 ⇒ OutQuad(0.5)=0.75 ⇒ 0.625×(0.8+0.15) = 0.59375；p=1 ⇒ 0.625
  near(newStyleScale(0), 0.5, 'p=0')
  near(newStyleScale(0.5), 0.59375, 'p=0.5')
  near(newStyleScale(1), 0.625, 'p=1')
})

test('新式 glow 的 alpha = 进度（LegacyNewStyleSpinner.cs:145）', () => {
  near(newStyleGlowAlpha(0.4), 0.4)
  near(newStyleGlowAlpha(1), 1)
  near(newStyleGlowAlpha(1.5), 1, '越界夹到 1')
})

test('新式盘的旋转：含 spinner-middle2 时 discTop 减半、spinningMiddle 全速、discBottom = discTop/3（:139-143）', () => {
  // 旋转角 100°：有 middle2 ⇒ turnRatio 0.5 ⇒ discTop 50，spinningMiddle 100，discBottom 50/3
  const withMiddle2 = newStyleRotations(100, true)
  near(withMiddle2.discTop, 50)
  near(withMiddle2.spinningMiddle, 100)
  near(withMiddle2.discBottom, 50 / 3)
  // 没有 middle2 ⇒ turnRatio 1 ⇒ discTop 100
  const withoutMiddle2 = newStyleRotations(100, false)
  near(withoutMiddle2.discTop, 100)
  near(withoutMiddle2.spinningMiddle, 100)
  near(withoutMiddle2.discBottom, 100 / 3)
})

test('新式 fixedMiddle 的颜色：start 之前白，之后按时间线性过渡到 Color4.Red（:113-116，Colour4.Red = (255,0,0)，不随进度）', () => {
  // 起点 10000、时长 4000：9000 ⇒ 白；12000 ⇒ 中途 (1, 0.5, 0.5)；14000 ⇒ 红 (1, 0, 0)；15000 ⇒ 仍是红
  assert.deepEqual(legacyFixedMiddleTint(9000, { start: 10000, duration: 4000 }), [1, 1, 1])
  const mid = legacyFixedMiddleTint(12000, { start: 10000, duration: 4000 })
  near(mid[0], 1)
  near(mid[1], 0.5)
  near(mid[2], 0.5)
  assert.deepEqual(legacyFixedMiddleTint(14000, { start: 10000, duration: 4000 }), [1, 0, 0])
  assert.deepEqual(legacyFixedMiddleTint(15000, { start: 10000, duration: 4000 }), [1, 0, 0])
})

test('metre 格数：未闪烁时 floor(p×10)，且不取随机数（LegacyOldStyleSpinner.cs:117-131，:122-128 的 spinnerBlink 短路）', () => {
  // p=0.37 ⇒ progress=37 ⇒ 37/10 = 3；p=1 ⇒ 100/10 = 10；p=0 ⇒ 0
  assert.equal(metreBarCount(0.37, false, neverRandom), 3)
  assert.equal(metreBarCount(1, false, neverRandom), 10)
  assert.equal(metreBarCount(0, false, neverRandom), 0)
})

test('metre 格数：闪烁时 progress 封顶 99，余数对 RNG.NextBool 决定是否多一格（:122-128）', () => {
  // p=0.37：progress=37，barCount=3，余数 7 ⇒ NextBool(0.7) 即 rnd<0.7 为真 ⇒ 4，否则 3
  assert.equal(metreBarCount(0.37, true, () => 0.69), 4)
  assert.equal(metreBarCount(0.37, true, () => 0.71), 3)
  // p=1：progress=min(99,100)=99，barCount=9，余数 9 ⇒ NextBool(0.9)：rnd<0.9 ⇒ 10，否则 9
  assert.equal(metreBarCount(1, true, () => 0.85), 10)
  assert.equal(metreBarCount(1, true, () => 0.95), 9, '100% 时仍闪烁，不会直接满格')
  // p=0：余数 0 ⇒ NextBool(0) 恒假
  assert.equal(metreBarCount(0, true, () => 0), 0)
})

test('metre 高度：bars/10 × 432.5（LegacyOldStyleSpinner.cs:30 与 :130，692 × 0.625）', () => {
  near(metreHeight(3), 129.75, '3 格')
  near(metreHeight(10), 432.5, '满格')
  near(metreHeight(0), 0, '空')
})

test('metre 裁切窗口：窗口顶 = 29 + (432.5 − 高度)（:62 Margin、:111 metre.Y）；可见底边 = 精灵底边 29 + 692×0.625（:66-69）', () => {
  // 3 格：top = 29 + (432.5 − 129.75) = 331.75；底边 = 29 + 432.5 = 461.5；可见高 = 129.75
  const three = metreWindow(3, 692)
  near(three.top, 331.75, '3 格的窗口顶')
  near(three.bottom, 461.5, '底边固定')
  near(three.height, 129.75, '3 格的可见高')
  // 满格：整张露出（窗口顶回到 29）
  const full = metreWindow(10, 692)
  near(full.top, 29)
  near(full.height, 432.5)
  // 空：可见高为 0（窗口顶落在底边上）
  near(metreWindow(0, 692).height, 0)
})

test('approach circle：从 ×1.86 线性缩到 ×0.1（LegacySpinner.cs:197-198，Duration 线性）', () => {
  // 起点 10000、时长 2000：起点 0.625×1.86 = 1.1625；中点 0.625×(1.86+0.1)/2 = 0.6125；终点 0.625×0.1 = 0.0625
  near(approachCircleScale(9000, 10000, 2000), 1.1625, '起点前')
  near(approachCircleScale(10000, 10000, 2000), 1.1625, '起点')
  near(approachCircleScale(11000, 10000, 2000), 0.6125, '中点')
  near(approachCircleScale(12000, 10000, 2000), 0.0625, '终点')
  near(approachCircleScale(13000, 10000, 2000), 0.0625, '终点后')
})

test('整组透明度：start−preempt 瞬时归 0，start−fadeIn 起线性升到 1，结束后 240 ms 线性淡出（:105-109、DrawableSpinner.cs:71,186-201）', () => {
  // start=10000、end=14000、preempt=600、fadeIn=400：升入从 9600 开始（9800 ⇒ 0.5），10000 起为 1；
  // 淡出从 14000 起 240 ms（14120 ⇒ 0.5，14240 ⇒ 0）。假设 HitStateUpdateTime = EndTime。
  const opts = { start: 10000, end: 14000, preempt: 600, fadeIn: 400 }
  near(legacyGroupAlpha(9400, opts), 0, 'start−preempt')
  near(legacyGroupAlpha(9800, opts), 0.5, '升入中途')
  near(legacyGroupAlpha(10000, opts), 1, 'start')
  near(legacyGroupAlpha(13000, opts), 1, '转盘中')
  near(legacyGroupAlpha(14120, opts), 0.5, '淡出中途')
  near(legacyGroupAlpha(14240, opts), 0, '淡出完')
  near(legacyGroupAlpha(15000, opts), 0, '淡出后')
})

test('spin 文字的透明度：前半 fadeIn 的一半升入，结束前 min(400,时长) 线性淡出；命中加成 tick 后从当前值起 300 ms 淡出（LegacySpinner.cs:194-211）', () => {
  // start=10000、end=14000、fadeIn=400：升入从 9800 开始（9900 ⇒ 0.5）；淡出 L=min(400,4000)=400，从 13600 起（13800 ⇒ 0.5）
  const opts = { start: 10000, end: 14000, fadeIn: 400 }
  near(spinSpriteAlpha(9800, opts), 0, '升入前')
  near(spinSpriteAlpha(9900, opts), 0.5, '升入中途')
  near(spinSpriteAlpha(12000, opts), 1, '中段')
  near(spinSpriteAlpha(13800, opts), 0.5, '结束前淡出中途')
  near(spinSpriteAlpha(14000, opts), 0, '结束')
  // 加成 tick 在 12000 命中：此时 alpha=1，之后 300 ms 线性淡到 0
  const hit = { ...opts, tickHitsMs: [12000] }
  near(spinSpriteAlpha(12150, hit), 0.5, '命中后 150 ms')
  near(spinSpriteAlpha(12300, hit), 0, '命中后 300 ms')
  // 两次命中：第二次在 12100 从第一次淡出的当前值（2/3）起淡出，到 12250 为 2/3 × 0.5 = 1/3
  near(spinSpriteAlpha(12250, { ...opts, tickHitsMs: [12000, 12100] }), 1 / 3, '第二次命中从当前值起淡出')
})

test('bonus 读数（非满额）：整圈变化时刻起，文字取 CurrentBonusScore；缩放 ×2 瞬时后 ×1.28 800 ms OutQuad；透明度 800 ms OutQuad（LegacySpinner.cs:119-137）', () => {
  // 变化时刻 20000，分数 50，满额 500（50 = ScoreProcessor.cs:378-379 LargeBonus 基础分）
  const opts = { changeMs: 20000, bonusScore: 50, maxBonusScore: 500 }
  const at0 = bonusCounterAt(20000, opts)
  assert.equal(at0.text, '50')
  near(at0.scale, 1.25, '0.625×2 瞬时')
  near(at0.alpha, 1)
  // +400 ms：OutQuad(0.5)=0.75 ⇒ 缩放 1.25 + (0.8−1.25)×0.75 = 0.9125；透明度 1 − 0.75 = 0.25
  const at400 = bonusCounterAt(20400, opts)
  near(at400.scale, 0.9125)
  near(at400.alpha, 0.25)
  // +800 ms：缩放 0.625×1.28 = 0.8，透明度 0
  const at800 = bonusCounterAt(20800, opts)
  near(at800.scale, 0.8)
  near(at800.alpha, 0)
  // 变化之前：不可见，缩放是初值 0.625，文字还没写
  const before = bonusCounterAt(19999, opts)
  near(before.alpha, 0)
  near(before.scale, 0.625)
  assert.equal(before.text, '')
})

test('bonus 读数（满额）：1.4 瞬时，1000 ms OutQuad 到 1.8；500 ms 淡出（LegacySpinner.cs:127-130，绝对值不乘 SPRITE_SCALE）', () => {
  const opts = { changeMs: 20000, bonusScore: 500, maxBonusScore: 500 }
  const at0 = bonusCounterAt(20000, opts)
  assert.equal(at0.text, '500')
  near(at0.scale, 1.4)
  near(at0.alpha, 1)
  // +500 ms：1.4 + 0.4 × OutQuad(0.5)=0.75 ⇒ 1.7；透明度 0
  const at500 = bonusCounterAt(20500, opts)
  near(at500.scale, 1.7)
  near(at500.alpha, 0)
  near(bonusCounterAt(21000, opts).scale, 1.8)
})

test('bonus 读数：分数 ≤ 0 时不动画（:122-123 直接 return），保持不可见', () => {
  const r = bonusCounterAt(20100, { changeMs: 20000, bonusScore: 0, maxBonusScore: 500 })
  near(r.alpha, 0)
  assert.equal(r.text, '')
})

test('SPM 读数位移：瞬时无；start−fadeIn 起 fadeIn 内 OutQuad 上移 50（LegacySpinner.cs:190-191）', () => {
  // start=10000、fadeIn=400：9600 起移动；9800 ⇒ OutQuad(0.5)=0.75 ⇒ −37.5；10000 ⇒ −50
  near(spmOffsetY(9000, 10000, 400), 0, '动画前')
  near(spmOffsetY(9600, 10000, 400), 0, '动画起点')
  near(spmOffsetY(9800, 10000, 400), -37.5, '中途')
  near(spmOffsetY(10000, 10000, 400), -50, '终点')
  near(spmOffsetY(11000, 10000, 400), -50, '之后')
})

test('clear 文字：完成后从 min(完成, 结束−400) 起 400 ms OutQuad 升入，×2→×0.8（240 ms）→×1（160 ms），结束前 50 ms 淡出（LegacySpinner.cs:151-168）', () => {
  // 完成 20000，命中 21000（≥ 完成+450，min 取完成）：
  const opts = { completedMs: 20000, hitStateMs: 21000 }
  const at0 = clearSpriteAt(20000, opts)
  near(at0.alpha, 0, '完成瞬间透明')
  near(at0.scale, 1.25, '×2 瞬时')
  const at240 = clearSpriteAt(20240, opts)
  near(at240.scale, 0.5, '×0.8 到头（0.625×0.8）')
  near(at240.alpha, 0.84, 'OutQuad(240/400=0.6)=0.84')
  const at400 = clearSpriteAt(20400, opts)
  near(at400.scale, 0.625)
  near(at400.alpha, 1)
  const fadeStart = clearSpriteAt(20950, opts)
  near(fadeStart.alpha, 1, 'H−50 起淡出')
  near(clearSpriteAt(20975, opts).alpha, 0.5)
  near(clearSpriteAt(21000, opts).alpha, 0)
  // 未完成：不可见、缩放是初值
  const before = clearSpriteAt(19999, opts)
  near(before.alpha, 0)
  near(before.scale, 0.625)
})

test('clear 文字：结束−400 早于完成时，起点取结束−400（LegacySpinner.cs:155 的 Math.Min）', () => {
  // 完成 20000，命中 20300 ⇒ 起点 min(20000, 19900) = 19900；20250 时 OutQuad((20250−19900)/400)=0.984375，
  // 随后 H−50=20250 起淡出，到 20300 为 0
  const opts = { completedMs: 20000, hitStateMs: 20300 }
  near(clearSpriteAt(20250, opts).alpha, 0.984375)
  near(clearSpriteAt(20300, opts).alpha, 0)
})

test('spinner 音轨频率（latest-20261126）：min(100000/44100, 20000/44100 + 未夹进度 × 40000/44100)，0 / 0.5 / 1 / 2 / 3 倍与封顶', () => {
  const base = 20000 / 44100
  const slope = 40000 / 44100
  near(spinningSampleFrequency(0, true), base) // ≈ 0.4535，起点不再是 0.5
  near(spinningSampleFrequency(0.5, true), base + 0.5 * slope) // ≈ 0.907
  near(spinningSampleFrequency(1, true), base + slope) // 60000/44100 ≈ 1.3605
  // 超额转不夹进度：2 倍时 = 100000/44100 恰好到封顶，3 倍仍封在 ≈ 2.268
  near(spinningSampleFrequency(2, true), 100000 / 44100)
  near(spinningSampleFrequency(3, true), 100000 / 44100)
  near(spinningSampleFrequency(1.5, true), base + 1.5 * slope) // 封顶之前继续升调
  assert.ok(spinningSampleFrequency(1.5, true) > spinningSampleFrequency(1, true), '过 1 圈量之后仍然升调')
  near(spinningSampleFrequency(0, true), 20000 / 44100, '起播初值 20000/44100，不是 1.0')
})

test('spinner 音轨频率：皮肤关闭调制 ⇒ 恒为 1，与进度无关（DrawableSpinner.cs:286-287 的 `: 1`）', () => {
  for (const p of [0, 0.4, 1, 3]) near(spinningSampleFrequency(p, false), 1)
})

test('坐标：官方 640×480 窗口坐标 → 游玩区 512×384（盘心 (320,248) ⇒ (256,192)；框左上 ⇒ (−64,−56)）', () => {
  // 游玩区在窗口中的偏移：x = (640−512)/2 = 64；y = (480−384)/2 + 8（PlayfieldShift）= 56
  const centre = windowToPlayfield(320, 248)
  near(centre.x, 256)
  near(centre.y, 192)
  const corner = windowToPlayfield(0, 0)
  near(corner.x, -64)
  near(corner.y, -56)
})

// ---- 39f 段 C 补的纯函数 ----

test('选择（逐层）：谱面层、用户层各自按 spinner-top / spinner-background 判，先答出的层算数；两层都答不出 ⇒ null（OsuLegacySkinTransformer.cs:267-275，每层一个变换器）', () => {
  const skinWith = (files: Record<string, string[]>) => ({
    layerHasTexture: (layer: 'user' | 'beatmap', name: string): boolean => (files[layer] ?? []).includes(name),
  })
  assert.equal(legacySpinnerKindOfSkin(skinWith({ user: ['spinner-top'] })), 'new')
  assert.equal(legacySpinnerKindOfSkin(skinWith({ user: ['spinner-background', 'spinner-top'] })), 'old')
  assert.equal(legacySpinnerKindOfSkin(skinWith({ user: ['spinner-approachcircle', 'spinner-glow'] })), null, '只带零件（没有 top 与 background）：官方落到经典默认皮肤，本仓画内置转盘')
  assert.equal(legacySpinnerKindOfSkin(skinWith({})), null)
  // 谱面层先问：它答出新式就是新式，哪怕用户层是旧式
  assert.equal(legacySpinnerKindOfSkin(skinWith({ beatmap: ['spinner-top'], user: ['spinner-background'] })), 'new')
  // 谱面层答不出（null）才轮到用户层
  assert.equal(legacySpinnerKindOfSkin(skinWith({ beatmap: ['spinner-glow'], user: ['spinner-background'] })), 'old')
})

test('位置：bonus、SPM 底图与数字、spin、clear 在 640×480 窗口坐标里的位置（LegacySpinner.cs:65-105）', () => {
  // 锚点 TopCentre ⇒ x = 320 + 偏移；Y 常量 = SPINNER_TOP_OFFSET(29) + …
  // bonus :71 Y = 29 + 299 = 328；spin :95 Y = 29 + 335 = 364；clear :104 Y = 29 + 115 = 144
  // SPM 底图 :78 Position (−87, 445 + 50)：原点 TopLeft ⇒ (233, 495)；SPM 数字 :85 Position (80, 448 + 50)：原点 TopRight ⇒ (400, 498)
  assert.deepEqual(LEGACY_SPINNER_LAYOUT, {
    centre: { x: 320, y: 248 },
    bonus: { x: 320, y: 328 },
    spmBackground: { x: 233, y: 495 },
    spmCounter: { x: 400, y: 498 },
    spmCounterScale: 0.5625,
    spin: { x: 320, y: 364 },
    clear: { x: 320, y: 144 },
  })
})

test('新式 glow 着色：基色 (3,151,255)；加成 tick 命中的瞬间白，200 ms 线性回到基色（LegacyNewStyleSpinner.cs:30、:127-129；framework FlashColour）', () => {
  const base = [3 / 255, 151 / 255, 1]
  const eq = (a: readonly number[], b: readonly number[], msg: string): void => a.forEach((v, i) => near(v, b[i]!, `${msg}[${i}]`))
  eq(newStyleGlowTint(5000, null), base, '没有命中')
  eq(newStyleGlowTint(5000, 6000), base, '命中还没发生')
  eq(newStyleGlowTint(6000, 6000), [1, 1, 1], '命中那一刻是白')
  // 命中后 100 ms：白与基色各一半
  eq(newStyleGlowTint(6100, 6000), [(1 + base[0]!) / 2, (1 + base[1]!) / 2, 1], '命中后 100 ms')
  eq(newStyleGlowTint(6200, 6000), base, '命中后 200 ms 回到基色')
  eq(newStyleGlowTint(9000, 6000), base, '之后保持基色')
})

test('新式 glow 命中后淡出：结果为 Hit 时从结果时刻起 300 ms 线性到 0（LegacyNewStyleSpinner.cs:119-123）；没有命中不淡出', () => {
  near(newStyleGlowHitFade(9000, null), 1, '还没有结果 / Miss')
  near(newStyleGlowHitFade(9999, 10000), 1, '结果之前')
  near(newStyleGlowHitFade(10000, 10000), 1, '结果那一刻')
  near(newStyleGlowHitFade(10150, 10000), 0.5, '结果后 150 ms')
  near(newStyleGlowHitFade(10300, 10000), 0, '结果后 300 ms')
  near(newStyleGlowHitFade(11000, 10000), 0, '之后')
})

test('spin 文字：只数前 tickHitCount 个整圈（超出 tick 总数的额外整圈没有 tick，不触发淡出）', () => {
  const opts = { start: 10000, end: 14000, fadeIn: 400 }
  // 第 1 圈在 12000 命中 tick；第 2 圈（12100）没有对应 tick（tickHitCount = 1）
  near(spinSpriteAlpha(12150, { ...opts, tickHitsMs: [12000, 12100], tickHitCount: 1 }), 0.5, '只有第一次命中算：12150 处 = 1 − 150/300')
  near(spinSpriteAlpha(12150, { ...opts, tickHitsMs: [12000, 12100], tickHitCount: 0 }), 1, '没有 tick 命中：不淡出')
})
