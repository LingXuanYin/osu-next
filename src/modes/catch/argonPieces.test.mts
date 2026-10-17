// `argonPieces.ts` 单测（19f-b，裁定 7 / 8 / C）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ARGON_BLOB_SEED_COUNT,
  ARGON_BOX,
  ARGON_FLARE_ELLIPSE_ALPHA,
  ARGON_FLARE_ELLIPSE_HEIGHT,
  ARGON_FLARE_ELLIPSE_WIDTH,
  ARGON_FLARE_LINE_HEIGHT,
  ARGON_FLARE_LINE_SPRITE_HEIGHT,
  ARGON_FLARE_LINE_WIDTH,
  ARGON_HALO_BORDER_ALPHA,
  ARGON_HALO_DIAMETER,
  ARGON_HALO_GLOW_ALPHA,
  BANANA_FLARE_END,
  BANANA_FLARE_PARENT_SCALE_APPLICATION,
  BANANA_FLARE_START,
  argonLayerRateDegPerMs,
  argonLayerRotationDeg,
  argonPartAlpha,
  argonPartSeedIndex,
  argonPieceParts,
  argonPieceRandom,
  argonSplitByBlend,
  bananaFlareAlpha,
  bananaFlareScaleX,
  interpolationValueAt,
  type ArgonPart,
} from './argonPieces.ts'
import { catchFallModel } from './catchFall.ts'

const close = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps
const byId = (parts: readonly ArgonPart[], id: string): ArgonPart => {
  const p = parts.find((x) => x.id === id)
  if (!p) throw new Error(`没有部件 ${id}`)
  return p
}
const ON = { hyper: true, hitAlpha: 1, flareAlpha: 1 } as const

test('常量：盒子 128、每个 radius 8 个形状', () => {
  assert.equal(ARGON_BOX, 128)
  assert.equal(ARGON_BLOB_SEED_COUNT, 8)
})

test('果实构成（ArgonFruitPiece.cs:33-89）：白点 + 三层加法 blob + hyper 光圈，尺寸 / alpha / radius / 层号逐项钉死', () => {
  const parts = argonPieceParts('fruit')
  assert.deepEqual(
    parts.map((p) => p.id),
    ['centre', 'large', 'mid', 'small', 'hyper'],
  )
  const row = (p: ArgonPart): unknown[] => [p.tile.kind === 'blob' ? p.tile.innerRadius : p.tile.kind, p.blend, p.width, p.height, p.alpha, p.tint, p.layerIndex, p.hyperOnly]
  assert.deepEqual(row(byId(parts, 'centre')), ['disc', 'normal', 20, 20, 1, 'white', -1, false])
  assert.deepEqual(row(byId(parts, 'large')), [0.5, 'add', 140.8, 140.8, 0.15, 'accent', 0, false])
  assert.deepEqual(row(byId(parts, 'mid')), [0.2, 'add', 128, 128, 0.5, 'accent', 1, false])
  assert.deepEqual(row(byId(parts, 'small')), [0.05, 'add', 128, 128, 1, 'accent', 2, false])
  assert.deepEqual(row(byId(parts, 'hyper')), [0.08, 'add', 147.2, 147.2, 1, 'hyper', -1, true])
})

test('水滴构成（ArgonDropletPiece.cs:31-86）：layers 容器 0.7 缩放、中层再 0.7、radius 0.5 / 0.4；hyper 光圈 radius 0.5', () => {
  const parts = argonPieceParts('droplet')
  assert.deepEqual(
    parts.map((p) => p.id),
    ['centre', 'large', 'mid', 'hyper'],
  )
  const large = byId(parts, 'large')
  assert.ok(close(large.width, 89.6) && large.tile.kind === 'blob' && large.tile.innerRadius === 0.5 && large.alpha === 0.15 && large.layerIndex === 0)
  const mid = byId(parts, 'mid')
  assert.ok(close(mid.width, 62.72) && mid.tile.kind === 'blob' && mid.tile.innerRadius === 0.4 && mid.alpha === 0.5 && mid.layerIndex === 1)
  const hyper = byId(parts, 'hyper')
  assert.ok(close(hyper.width, 89.6) && hyper.tile.kind === 'blob' && hyper.tile.innerRadius === 0.5 && hyper.tint === 'hyper' && hyper.hyperOnly && hyper.layerIndex === -1)
  // 白点不随 layers 缩放
  assert.equal(byId(parts, 'centre').width, 20)
})

test('香蕉 = 果实 + 光晕四件（椭圆 200×8 α0.4、左右渐变线 204.8×2、Glow 光晕、描边光环）', () => {
  const parts = argonPieceParts('banana')
  const fruit = argonPieceParts('fruit')
  assert.deepEqual(parts.slice(0, fruit.length), [...fruit])
  assert.deepEqual(
    parts.slice(fruit.length).map((p) => p.id),
    ['flare-ellipse', 'flare-line-left', 'flare-line-right', 'halo-glow', 'halo-ring'],
  )
  assert.equal(ARGON_FLARE_ELLIPSE_WIDTH, 200)
  assert.equal(ARGON_FLARE_ELLIPSE_HEIGHT, 8)
  assert.equal(ARGON_FLARE_ELLIPSE_ALPHA, 0.4)
  assert.ok(close(ARGON_FLARE_LINE_WIDTH, 204.8))
  assert.equal(ARGON_FLARE_LINE_HEIGHT, 2)
  // 精灵高度 = tile 覆盖的纵向范围（线高 2 + 上下各 0.5 羽化），线本体才是官方的 2 个单位厚（19f-b 像素测量查出的 bug）
  assert.equal(ARGON_FLARE_LINE_SPRITE_HEIGHT, 3)
  assert.equal(byId(parts, 'flare-line-left').height, 3)
  assert.equal(byId(parts, 'flare-line-right').height, 3)
  assert.ok(close(ARGON_HALO_DIAMETER, 153.6))
  assert.equal(ARGON_HALO_GLOW_ALPHA, 0.1)
  assert.equal(ARGON_HALO_BORDER_ALPHA, 0.1)
  const e = byId(parts, 'flare-ellipse')
  assert.deepEqual([e.blend, e.width, e.height, e.alpha, e.stabilised, e.flare], ['add', 200, 8, 0.4, true, true])
  const l = byId(parts, 'flare-line-left')
  const r = byId(parts, 'flare-line-right')
  assert.ok(close(l.offsetX, -102.4) && close(r.offsetX, 102.4))
  assert.deepEqual([l.tile, r.tile], [{ kind: 'flareLine', mirror: true }, { kind: 'flareLine', mirror: false }])
  // Glow 边缘效果是加法（framework CompositeDrawable.DrawNode.cs:142），描边是普通混合；两者都不在 stabilised 容器里
  const g = byId(parts, 'halo-glow')
  const b = byId(parts, 'halo-ring')
  assert.deepEqual([g.blend, g.width, g.alpha, g.stabilised], ['add', 253.6, 0.1, false])
  assert.deepEqual([b.blend, b.width, b.alpha, b.stabilised], ['normal', 153.6, 0.1, false])
})

test('只有白点不被 AccentColour 染色；accent 只给 layers 里的 blob；hyper 光圈用 hyper 色', () => {
  for (const kind of ['fruit', 'droplet', 'banana'] as const) {
    for (const p of argonPieceParts(kind)) {
      if (p.id === 'centre') assert.equal(p.tint, 'white')
      else if (p.id === 'hyper') assert.equal(p.tint, 'hyper')
      else if (p.layerIndex >= 0) assert.equal(p.tint, 'accent')
      else assert.equal(p.tint, 'white')
    }
  }
})

test('裁定 7：下层只有普通混合部件、上层只有加法部件；果实 normal = [centre]，香蕉 normal = [centre, halo-ring]', () => {
  for (const kind of ['fruit', 'droplet', 'banana'] as const) {
    const s = argonSplitByBlend(argonPieceParts(kind))
    assert.ok(s.normal.every((p) => p.blend === 'normal'))
    assert.ok(s.add.every((p) => p.blend === 'add'))
    assert.equal(s.normal.length + s.add.length, argonPieceParts(kind).length)
  }
  assert.deepEqual(argonSplitByBlend(argonPieceParts('fruit')).normal.map((p) => p.id), ['centre'])
  assert.deepEqual(argonSplitByBlend(argonPieceParts('droplet')).normal.map((p) => p.id), ['centre'])
  assert.deepEqual(argonSplitByBlend(argonPieceParts('banana')).normal.map((p) => p.id), ['centre', 'halo-ring'])
  assert.deepEqual(argonSplitByBlend(argonPieceParts('fruit')).add.map((p) => p.id), ['large', 'mid', 'small', 'hyper'])
  // 每层内保持官方顺序
  const banana = argonPieceParts('banana')
  const addIds = argonSplitByBlend(banana).add.map((p) => p.id)
  assert.deepEqual(addIds, ['large', 'mid', 'small', 'hyper', 'flare-ellipse', 'flare-line-left', 'flare-line-right', 'halo-glow'])
})

test('裁定 C：水滴 hyper 光圈开着 hyper 时 alpha 恒 1（构造里的 0.15 被 HyperDash 绑定覆盖）；关着为 0', () => {
  const hyper = byId(argonPieceParts('droplet'), 'hyper')
  assert.equal(hyper.alpha, 1)
  assert.equal(argonPartAlpha(hyper, { hyper: true, hitAlpha: 1, flareAlpha: 1 }), 1)
  assert.equal(argonPartAlpha(hyper, { hyper: false, hitAlpha: 1, flareAlpha: 1 }), 0)
  assert.equal(argonPartAlpha(hyper, { hyper: true, hitAlpha: 0.4, flareAlpha: 1 }), 0.4)
  // 同一个 alpha 公式下，水滴的大层仍是 0.15
  assert.equal(argonPartAlpha(byId(argonPieceParts('droplet'), 'large'), ON), 0.15)
  // 果实 hyper 光圈同样恒 1
  assert.equal(argonPartAlpha(byId(argonPieceParts('fruit'), 'hyper'), ON), 1)
})

test('argonPartAlpha：层 alpha × 判定淡出 × （光晕组才乘）光晕窗口；非 hyper 物件的 hyperOnly 部件为 0', () => {
  const banana = argonPieceParts('banana')
  const s = { hyper: false, hitAlpha: 0.5, flareAlpha: 0.2 }
  assert.equal(argonPartAlpha(byId(banana, 'mid'), s), 0.25)
  assert.equal(argonPartAlpha(byId(banana, 'hyper'), s), 0)
  assert.ok(close(argonPartAlpha(byId(banana, 'flare-ellipse'), s), 0.4 * 0.5 * 0.2))
  assert.ok(close(argonPartAlpha(byId(banana, 'halo-glow'), s), 0.1 * 0.5 * 0.2))
  assert.ok(close(argonPartAlpha(byId(banana, 'halo-ring'), s), 0.1 * 0.5 * 0.2))
  // 果实部件不受光晕窗口影响
  assert.equal(argonPartAlpha(byId(banana, 'centre'), s), 0.5)
})

test('随机量：确定性、范围、两种符号、8 个形状都能取到、三层不总相同', () => {
  const a = argonPieceRandom('fruit', 1337)
  assert.deepEqual(a, argonPieceRandom('fruit', 1337))
  // 黄金值（seed 1337；statelessRng series 16..20）
  assert.deepEqual([a.largeSeed, a.midSeed, a.smallSeed], [5, 5, 5])
  assert.ok(close(a.rotationRandomness, 0.6513845920562744, 1e-12))
  const b = argonPieceRandom('fruit', 1000)
  assert.deepEqual([b.largeSeed, b.midSeed, b.smallSeed], [6, 7, 3])
  assert.ok(close(b.rotationRandomness, 0.7718562126159669, 1e-12))
  const c = argonPieceRandom('fruit', 2500)
  assert.deepEqual([c.largeSeed, c.midSeed, c.smallSeed], [0, 6, 5])
  assert.ok(close(c.rotationRandomness, 0.21229324340820313, 1e-12))
  let neg = 0
  let pos = 0
  let differs = 0
  const seen = [new Set<number>(), new Set<number>(), new Set<number>()]
  for (let seed = 0; seed < 400; seed++) {
    const f = argonPieceRandom('fruit', seed)
    const d = argonPieceRandom('droplet', seed)
    assert.ok(Math.abs(f.rotationRandomness) >= 0.2 && Math.abs(f.rotationRandomness) < 1)
    assert.ok(d.rotationRandomness >= 0.2 && d.rotationRandomness < 1, '水滴恒正')
    assert.equal(Math.abs(f.rotationRandomness), d.rotationRandomness)
    if (f.rotationRandomness < 0) neg++
    else pos++
    for (const [i, v] of [f.largeSeed, f.midSeed, f.smallSeed].entries()) {
      assert.ok(Number.isInteger(v) && v >= 0 && v < ARGON_BLOB_SEED_COUNT)
      seen[i].add(v)
    }
    if (f.largeSeed !== f.midSeed || f.midSeed !== f.smallSeed) differs++
  }
  assert.ok(neg > 150 && pos > 150, `符号分布 ${neg}/${pos}`)
  for (const s of seen) assert.equal(s.size, 8)
  assert.ok(differs > 300)
  // 香蕉与果实用同一套（继承）
  assert.deepEqual(argonPieceRandom('banana', 77), argonPieceRandom('fruit', 77))
})

test('hyper 光圈与大层共用形状下标；中 / 小层各用自己的；白点不用', () => {
  const r = { largeSeed: 1, midSeed: 2, smallSeed: 3, rotationRandomness: 0.5 }
  const fruit = argonPieceParts('fruit')
  assert.equal(argonPartSeedIndex(byId(fruit, 'large'), r), 1)
  assert.equal(argonPartSeedIndex(byId(fruit, 'hyper'), r), 1)
  assert.equal(argonPartSeedIndex(byId(fruit, 'mid'), r), 2)
  assert.equal(argonPartSeedIndex(byId(fruit, 'small'), r), 3)
  assert.equal(argonPartSeedIndex(byId(fruit, 'centre'), r), -1)
  assert.equal(argonPartSeedIndex(byId(argonPieceParts('banana'), 'halo-glow'), r), -1)
})

test('层转速（度/毫秒）：果实 (i*2)*0.02*rr*(i 奇 ? +1 : -1)；水滴 -0.4*rr*(i 奇 ? 0.5 : 1)', () => {
  // rr = 1
  assert.equal(Math.abs(argonLayerRateDegPerMs('fruit', 0, 1)), 0)
  assert.ok(close(argonLayerRateDegPerMs('fruit', 1, 1), 0.04))
  assert.ok(close(argonLayerRateDegPerMs('fruit', 2, 1), -0.08))
  assert.ok(close(argonLayerRateDegPerMs('droplet', 0, 1), -0.4))
  assert.ok(close(argonLayerRateDegPerMs('droplet', 1, 1), -0.2))
  // 负的 rr 翻转果实方向
  assert.ok(close(argonLayerRateDegPerMs('fruit', 1, -0.5), -0.02))
  assert.ok(close(argonLayerRateDegPerMs('fruit', 2, -0.5), 0.04))
  // 香蕉同果实
  assert.equal(argonLayerRateDegPerMs('banana', 2, 0.3), argonLayerRateDegPerMs('fruit', 2, 0.3))
  // 水滴 rr 线性
  assert.ok(close(argonLayerRateDegPerMs('droplet', 0, 0.5), -0.2))
})

test('层角度 = 转速 × (t - 起点)；起点可重置（盘上物件从接住时刻重新计时）；时间倒退成负角', () => {
  assert.ok(close(argonLayerRotationDeg('fruit', 1, 1, 1600, 1000), 0.04 * 600))
  assert.ok(close(argonLayerRotationDeg('fruit', 2, 1, 1600, 1000), -0.08 * 600))
  assert.ok(close(argonLayerRotationDeg('droplet', 0, 0.5, 1600, 1000), -0.2 * 600))
  assert.equal(argonLayerRotationDeg('fruit', 1, 1, 1000, 1000), 0)
  assert.ok(close(argonLayerRotationDeg('fruit', 1, 1, 400, 1000), -0.04 * 600))
  // 起点不同、同一时刻角度不同
  assert.notEqual(argonLayerRotationDeg('fruit', 1, 1, 1600, 1000), argonLayerRotationDeg('fruit', 1, 1, 1600, 1300))
})

test('interpolationValueAt 逐字复刻 Interpolation.ValueAt(double)：v1==v2→v1、current==0→v1、duration==0→v2、缓动输入不夹', () => {
  assert.equal(interpolationValueAt(5, 3, 3, 0, 10, 13), 3)
  assert.equal(interpolationValueAt(0, 1, 0, 0, 10, 13), 1)
  assert.equal(interpolationValueAt(7, 1, 0, 7, 7, 13), 1)
  assert.equal(interpolationValueAt(8, 1, 0, 7, 7, 13), 0)
  assert.equal(interpolationValueAt(10, 1, 0, 0, 10, 13), 0)
  // OutQuint(0.5) = 0.96875
  assert.ok(close(interpolationValueAt(5, 1, 0, 0, 10, 13), 1 - 0.96875))
  // 窗口之前（current < 0）：OutQuint(-0.1) = 1 + (-1.1)^5 < 0 ⇒ 值 > 1，不夹
  assert.ok(interpolationValueAt(-1, 1, 0, 0, 10, 13) > 1)
  // 窗口之后（current > duration）：OutQuint(1.5) = 1 + 0.5^5 = 1.03125 ⇒ 值 = 1 - 1.03125，同样不夹（官方不夹缓动输入）
  assert.ok(close(interpolationValueAt(15, 1, 0, 0, 10, 13), -0.03125))
  // 线性缓动（0）：v1 + t*(v2-v1)
  assert.ok(close(interpolationValueAt(2.5, 10, 20, 0, 10, 0), 12.5))
})

test('香蕉光晕窗口（ArgonBananaPiece.cs:103-120）：常量 0.3 / 0.8；存活起点之后 30% 之前恒 1，30%-80% OutQuint 1→0，之后 0（L = lifetimeLeadMs）', () => {
  assert.equal(BANANA_FLARE_START, 0.3)
  assert.equal(BANANA_FLARE_END, 0.8)
  // 手算用的 L = 600（AR 10 的 T 是 450，L = 450 + 100·450/440 = 552.27；这里用任意一个 L 验公式，下面再接模型）
  const L = 600
  // 物件时间 2000：存活起点 1400，窗口 [1580, 1880]
  assert.equal(bananaFlareAlpha(2000, 1400, L), 1)
  assert.equal(bananaFlareAlpha(2000, 1579, L), 1)
  assert.equal(bananaFlareAlpha(2000, 1580, L), 1)
  assert.ok(close(bananaFlareAlpha(2000, 1640, L), 1 - (1 + (0.2 - 1) ** 5))) // OutQuint(0.2) = 0.67232
  assert.ok(close(bananaFlareAlpha(2000, 1640, L), 0.32768))
  assert.ok(close(bananaFlareAlpha(2000, 1730, L), 0.03125))
  assert.equal(bananaFlareAlpha(2000, 1880, L), 0)
  assert.equal(bananaFlareAlpha(2000, 1990, L), 0)
  assert.equal(bananaFlareAlpha(2000, 5000, L), 0)
  // 单调不增
  let prev = 1
  for (let t = 1400; t <= 2000; t += 5) {
    const a = bananaFlareAlpha(2000, t, L)
    assert.ok(a <= prev + 1e-12 && a >= 0 && a <= 1)
    prev = a
  }
})

test('香蕉光晕窗口以存活起点为基准（19h 裁定 3）：AR 9 下 L = 736.36，窗口 [S − 515.45, S − 147.27]；不是 T、P 或旧的 600', () => {
  const m9 = catchFallModel(9)
  const S = 5000
  const t1 = S - 0.7 * m9.lifetimeLeadMs
  const t2 = S - 0.2 * m9.lifetimeLeadMs
  assert.ok(close(t1, S - 515.4545454545454, 1e-9))
  assert.ok(close(t2, S - 147.27272727272728, 1e-9))
  assert.equal(bananaFlareAlpha(S, t1 - 1, m9.lifetimeLeadMs), 1)
  assert.equal(bananaFlareAlpha(S, t1, m9.lifetimeLeadMs), 1)
  assert.ok(bananaFlareAlpha(S, t1 + 20, m9.lifetimeLeadMs) < 1)
  assert.equal(bananaFlareAlpha(S, t2, m9.lifetimeLeadMs), 0)
  // OutQuint 中点：t = t1 + 0.5·(t2 − t1) 时窗口值 = 1/32
  assert.ok(close(bananaFlareAlpha(S, (t1 + t2) / 2, m9.lifetimeLeadMs), 0.03125, 1e-12))
  // 与 T = 600 / P = 600 / 旧的「min(S,600)」窗口的差：窗口起点差 95.45 ms
  assert.notEqual(bananaFlareAlpha(S, S - 450, m9.lifetimeLeadMs), bananaFlareAlpha(S, S - 450, m9.timeRangeMs))
  assert.notEqual(bananaFlareAlpha(S, S - 450, m9.lifetimeLeadMs), bananaFlareAlpha(S, S - 450, m9.timePreemptMs))
})

test('香蕉光晕窗口与 AR 无关的屏上位置（19h Q4 的安全网）：任何 AR 下，窗口起点在 playfield Y = −38、终点在 Y = 232', () => {
  for (const ar of [3, 5, 9, 10, 11]) {
    const m = catchFallModel(ar)
    const S = 9000
    const yAt = (t: number): number => 340 - (440 * (S - t)) / m.timeRangeMs
    const t1 = S - 0.7 * m.lifetimeLeadMs
    const t2 = S - 0.2 * m.lifetimeLeadMs
    assert.ok(close(yAt(t1), -37.99999999999997, 1e-9), `AR ${ar}：窗口起点 Y ${yAt(t1)}`)
    assert.ok(close(yAt(t2), 232, 1e-9), `AR ${ar}：窗口终点 Y ${yAt(t2)}`)
    // playfield Y = 0 处（t = S − 0.7727·T）所有 AR 的 α 逐位相同
    const t0 = S - (340 / 440) * m.timeRangeMs
    assert.ok(close(bananaFlareAlpha(S, t0, m.lifetimeLeadMs), 0.46840, 1e-4), `AR ${ar}：Y=0 处 α = ${bananaFlareAlpha(S, t0, m.lifetimeLeadMs)}`)
  }
  const alphas = [3, 9, 10].map((ar) => {
    const m = catchFallModel(ar)
    return bananaFlareAlpha(9000, 9000 - (340 / 440) * m.timeRangeMs, m.lifetimeLeadMs)
  })
  assert.ok(Math.abs(alphas[0]! - alphas[1]!) < 1e-12 && Math.abs(alphas[1]! - alphas[2]! ) < 1e-12, `三个 AR 的 α 应相同：${alphas.join(', ')}`)
})

test('香蕉光晕窗口：开局不足一个 L 的物件不钳位（存活起点为负、窗口照常按 L 算）', () => {
  const m9 = catchFallModel(9)
  // 物件时间 300：存活起点 300 − 736.36 = −436.36；窗口 [300 − 515.45, 300 − 147.27] = [−215.45, 152.73]
  assert.equal(bananaFlareAlpha(300, -215.46, m9.lifetimeLeadMs), 1)
  assert.ok(close(bananaFlareAlpha(300, (300 - 515.4545454545454 + 300 - 147.27272727272728) / 2, m9.lifetimeLeadMs), 0.03125, 1e-12))
  assert.equal(bananaFlareAlpha(300, 152.73, m9.lifetimeLeadMs), 0)
  // 与同一 L 下 S 很大的物件，窗口形状（相对 S 的偏移）完全相同
  assert.ok(close(bananaFlareAlpha(300, 300 - 400, m9.lifetimeLeadMs), bananaFlareAlpha(9000, 9000 - 400, m9.lifetimeLeadMs), 1e-9))
  // L 是必填参数
  assert.equal(bananaFlareAlpha.length, 3)
})

test('香蕉光晕 X 缩放（ArgonBananaPiece.cs:100,107）：0.4 + 0.6 / 显示缩放', () => {
  assert.equal(BANANA_FLARE_PARENT_SCALE_APPLICATION, 0.4)
  assert.ok(close(bananaFlareScaleX(1), 1))
  assert.ok(close(bananaFlareScaleX(0.5), 1.6))
  assert.ok(close(bananaFlareScaleX(2), 0.7))
  assert.ok(close(bananaFlareScaleX(0.85), 0.4 + 0.6 / 0.85))
  // 世界 X 缩放 = 显示缩放 × 它 = 0.4·s + 0.6
  for (const s of [0.5, 0.85, 1.7]) assert.ok(close(s * bananaFlareScaleX(s), 0.4 * s + 0.6))
})
