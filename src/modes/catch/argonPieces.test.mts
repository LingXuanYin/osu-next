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
import { CATCH_FALL_DURATION_MS } from './catchFall.ts'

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

test('香蕉光晕窗口（ArgonBananaPiece.cs:103-120）：常量 0.3 / 0.8；出现后 30% 之前恒 1，30%-80% OutQuint 1→0，之后 0', () => {
  assert.equal(BANANA_FLARE_START, 0.3)
  assert.equal(BANANA_FLARE_END, 0.8)
  assert.equal(CATCH_FALL_DURATION_MS, 600)
  // 物件时间 2000：出现 1400，窗口 [1580, 1880]
  assert.equal(bananaFlareAlpha(2000, 1400), 1)
  assert.equal(bananaFlareAlpha(2000, 1579), 1)
  assert.equal(bananaFlareAlpha(2000, 1580), 1)
  assert.ok(close(bananaFlareAlpha(2000, 1640), 1 - (1 + (0.2 - 1) ** 5))) // OutQuint(0.2) = 0.67232
  assert.ok(close(bananaFlareAlpha(2000, 1640), 0.32768))
  assert.ok(close(bananaFlareAlpha(2000, 1730), 0.03125))
  assert.equal(bananaFlareAlpha(2000, 1880), 0)
  assert.equal(bananaFlareAlpha(2000, 1990), 0)
  assert.equal(bananaFlareAlpha(2000, 5000), 0)
  // 单调不增
  let prev = 1
  for (let t = 1400; t <= 2000; t += 5) {
    const a = bananaFlareAlpha(2000, t)
    assert.ok(a <= prev + 1e-12 && a >= 0 && a <= 1)
    prev = a
  }
})

test('香蕉光晕窗口：开局不足一个下落时长的物件按真实在屏时间；fallMs 是参数（19h）', () => {
  // 物件时间 300：在屏时长 300，出现 0，窗口 [90, 240]
  assert.equal(bananaFlareAlpha(300, 90), 1)
  assert.ok(close(bananaFlareAlpha(300, 90 + 75), 0.03125))
  assert.equal(bananaFlareAlpha(300, 240), 0)
  // fallMs = 1000：物件时间 5000，出现 4000，窗口 [4300, 4800]
  assert.equal(bananaFlareAlpha(5000, 4300, 1000), 1)
  assert.ok(close(bananaFlareAlpha(5000, 4550, 1000), 0.03125))
  assert.equal(bananaFlareAlpha(5000, 4800, 1000), 0)
  // 与默认 600 的窗口不同
  assert.notEqual(bananaFlareAlpha(5000, 4550, 1000), bananaFlareAlpha(5000, 4550))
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
