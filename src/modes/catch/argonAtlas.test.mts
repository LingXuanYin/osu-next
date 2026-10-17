// `argonAtlas.ts` 单测（19f-b）：tile 尺寸推导、版面、烘焙任务、支持 tile 的 alpha 场。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ARGON_ATLAS_GUTTER,
  ARGON_ATLAS_MAX_SIZE,
  ARGON_ATLAS_MIP_LEVELS,
  argonAtlasLayout,
  ARGON_DISC_KEY,
  ARGON_FLARE_LINE_KEY,
  ARGON_FLARE_LINE_TILE_H,
  ARGON_FLARE_LINE_TILE_W,
  ARGON_HALO_GLOW_KEY,
  ARGON_HALO_GLOW_TILE_PX,
  ARGON_HALO_RING_KEY,
  ARGON_HALO_RING_TILE_PX,
  ARGON_DISC_TILE_PX,
  ARGON_REF_DPR,
  ARGON_TILE_ROUND,
  argonBakeJobs,
  argonAtlasSlots,
  argonBlobRadii,
  argonBlobTileKey,
  argonBlobTilePx,
  argonRefDevicePxPerLocal,
  atlasUv,
  bakeArgonAtlas,
  discCoverageAt,
  flareLineAlphaAt,
  haloGlowFactorAt,
  haloRingCoverageAt,
  layoutAtlas,
  runArgonBakeJob,
  type AtlasSlot,
} from './argonAtlas.ts'
import { ARGON_BLOB_SEED_COUNT, ARGON_HALO_DIAMETER, ARGON_HALO_GLOW_RADIUS, argonPieceParts } from './argonPieces.ts'

test('参照换算：1 局部单位 = 3.825 设备像素（1920×1080：2.25 css px/osu px × csScale(0)=0.85 × DPR 2）', () => {
  assert.equal(ARGON_REF_DPR, 2)
  assert.ok(Math.abs(argonRefDevicePxPerLocal() - 3.825) < 1e-5, String(argonRefDevicePxPerLocal()))
})

test('blob radius 集合 = Argon 部件里用到的全部 inner radius', () => {
  assert.deepEqual([...argonBlobRadii()], [0.5, 0.4, 0.2, 0.08, 0.05])
})

test('tile 边长：黄金值，且恰为「最大显示直径向上取 16 的倍数」', () => {
  const expected: Record<string, number> = { '0.5': 544, '0.4': 240, '0.2': 496, '0.08': 576, '0.05': 496 }
  for (const r of argonBlobRadii()) {
    const px = argonBlobTilePx(r)
    assert.equal(px, expected[String(r)], `radius ${r}`)
    assert.equal(px % ARGON_TILE_ROUND, 0)
    let maxLocal = 0
    for (const kind of ['fruit', 'droplet', 'banana'] as const) for (const p of argonPieceParts(kind)) if (p.tile.kind === 'blob' && p.tile.innerRadius === r) maxLocal = Math.max(maxLocal, p.width, p.height)
    const display = maxLocal * argonRefDevicePxPerLocal()
    assert.ok(px >= display, `radius ${r}: tile ${px} < 最大显示 ${display}`)
    assert.ok(px - display < ARGON_TILE_ROUND, `radius ${r}: tile ${px} 比最大显示 ${display} 多于一档`)
  }
  // 大层 1.1 × 128 × 3.825 = 538.56，是 radius 0.5 的决定因素
  assert.ok(argonBlobTilePx(0.5) >= 538.56 && argonBlobTilePx(0.5) < 538.56 + 16)
  // 没有部件用的 radius 要报错，而不是默默给个尺寸
  assert.throws(() => argonBlobTilePx(0.3), RangeError)
})

test('槽位：5 个 radius × 8 个形状 = 40 个 blob tile，加 disc / haloGlow / haloRing / flareLine，key 唯一', () => {
  const slots = argonAtlasSlots()
  assert.equal(ARGON_BLOB_SEED_COUNT, 8)
  assert.equal(slots.length, 44)
  assert.equal(new Set(slots.map((s) => s.key)).size, 44)
  for (const r of argonBlobRadii()) for (let k = 0; k < 8; k++) assert.ok(slots.some((s) => s.key === argonBlobTileKey(r, k) && s.w === argonBlobTilePx(r) && s.h === s.w))
  const by = (key: string): AtlasSlot => slots.find((s) => s.key === key)!
  assert.deepEqual([by(ARGON_DISC_KEY).w, by(ARGON_DISC_KEY).h], [ARGON_DISC_TILE_PX, ARGON_DISC_TILE_PX])
  assert.deepEqual([by(ARGON_HALO_GLOW_KEY).w, by(ARGON_HALO_GLOW_KEY).h], [ARGON_HALO_GLOW_TILE_PX, ARGON_HALO_GLOW_TILE_PX])
  assert.deepEqual([by(ARGON_HALO_RING_KEY).w, by(ARGON_HALO_RING_KEY).h], [ARGON_HALO_RING_TILE_PX, ARGON_HALO_RING_TILE_PX])
  assert.deepEqual([by(ARGON_FLARE_LINE_KEY).w, by(ARGON_FLARE_LINE_KEY).h], [ARGON_FLARE_LINE_TILE_W, ARGON_FLARE_LINE_TILE_H])
})

test('版面：黄金尺寸、不超过 4096、含衬边的格子两两不相交、结果与输入顺序无关', (t) => {
  const slots = argonAtlasSlots()
  const layout = layoutAtlas(slots)
  t.diagnostic(`图集 ${layout.width} × ${layout.height}，${((layout.width * layout.height * 4) / 1048576).toFixed(1)} MiB`)
  assert.equal(layout.width, 4096)
  assert.equal(layout.height, 3120)
  assert.ok(layout.width <= ARGON_ATLAS_MAX_SIZE && layout.height <= ARGON_ATLAS_MAX_SIZE)
  assert.equal(layout.rects.size, slots.length)
  const cells = [...layout.rects.entries()].map(([key, r]) => ({ key, x0: r.x - ARGON_ATLAS_GUTTER, y0: r.y - ARGON_ATLAS_GUTTER, x1: r.x + r.w + ARGON_ATLAS_GUTTER, y1: r.y + r.h + ARGON_ATLAS_GUTTER }))
  for (const c of cells) assert.ok(c.x0 >= 0 && c.y0 >= 0 && c.x1 <= layout.width && c.y1 <= layout.height, `${c.key} 出界`)
  for (let a = 0; a < cells.length; a++)
    for (let b = a + 1; b < cells.length; b++) {
      const A = cells[a]
      const B = cells[b]
      const overlap = A.x0 < B.x1 && B.x0 < A.x1 && A.y0 < B.y1 && B.y0 < A.y1
      assert.ok(!overlap, `${A.key} 与 ${B.key} 重叠`)
    }
  // 顺序无关
  const reversed = layoutAtlas([...slots].reverse())
  assert.equal(reversed.width, layout.width)
  assert.equal(reversed.height, layout.height)
  for (const [k, r] of layout.rects) assert.deepEqual(reversed.rects.get(k), r)
  // 尺寸与槽位一致
  for (const s of slots) {
    const r = layout.rects.get(s.key)!
    assert.deepEqual([r.w, r.h], [s.w, s.h])
  }
})

test('整张图集 ≤ 4096 两边（「审 2a 后」第 4 条）；超过时版面函数自己抛错', () => {
  const layout = argonAtlasLayout()
  assert.ok(layout.width <= ARGON_ATLAS_MAX_SIZE, `${layout.width}`)
  assert.ok(layout.height <= ARGON_ATLAS_MAX_SIZE, `${layout.height}`)
  assert.equal(ARGON_ATLAS_MAX_SIZE, 4096)
  // 把同一个槽位表塞进更窄的上限：版面本身会换行（不抛错），高度会超过上限 ⇒ argonAtlasLayout 的检查才抛
  const narrow = layoutAtlas(argonAtlasSlots(), 1024)
  assert.ok(narrow.height > ARGON_ATLAS_MAX_SIZE)
})

test('tile 间隙 ≥ 2^L（L = 用到的最高 mip 级）：任意两个 tile 本体之间、本体到图集边缘，都隔着至少 2^L 个纹素', () => {
  assert.equal(ARGON_ATLAS_MIP_LEVELS, 4)
  const g = 1 << ARGON_ATLAS_MIP_LEVELS
  assert.ok(ARGON_ATLAS_GUTTER >= g, `衬边 ${ARGON_ATLAS_GUTTER} < 2^${ARGON_ATLAS_MIP_LEVELS}`)
  const layout = argonAtlasLayout()
  const rects = [...layout.rects.entries()]
  // 本体到图集四边都 ≥ g（第 L 级的采样不会读到图集外的 clamp 值）
  for (const [key, r] of rects) {
    assert.ok(r.x >= g && r.y >= g, `${key} 左 / 上边距 ${r.x} / ${r.y} < ${g}`)
    assert.ok(layout.width - (r.x + r.w) >= g && layout.height - (r.y + r.h) >= g, `${key} 右 / 下边距 < ${g}`)
  }
  // 任意两个 tile 本体：水平方向或竖直方向的净间距 ≥ 2g（两侧各 g，第 L 级的一个纹素覆盖 g 个 0 级纹素，装不下两个 tile 的内容）
  let pairs = 0
  for (let a = 0; a < rects.length; a++)
    for (let b = a + 1; b < rects.length; b++) {
      const [ka, A] = rects[a]
      const [kb, B] = rects[b]
      const gapX = Math.max(B.x - (A.x + A.w), A.x - (B.x + B.w))
      const gapY = Math.max(B.y - (A.y + A.h), A.y - (B.y + B.h))
      assert.ok(Math.max(gapX, gapY) >= 2 * g, `${ka} 与 ${kb} 的间距 ${Math.max(gapX, gapY)} < ${2 * g}`)
      pairs++
    }
  assert.equal(pairs, (44 * 43) / 2)
})

test('layoutAtlas：宽度不够放下一个 tile 时报错；衬边参数生效；单行与换行', () => {
  assert.throws(() => layoutAtlas([{ key: 'a', w: 100, h: 10 }], 50), RangeError)
  // 恰好等于最大宽度不算超宽（判定是 > 而不是 >=）
  const exact = layoutAtlas([{ key: 'a', w: 10, h: 10 }], 12, 1)
  assert.deepEqual(exact.rects.get('a'), { x: 1, y: 1, w: 10, h: 10 })
  assert.equal(exact.width, 12)
  assert.throws(() => layoutAtlas([{ key: 'a', w: 10, h: 10 }], 11, 1), RangeError)
  const one = layoutAtlas([{ key: 'a', w: 10, h: 10 }], 100, 3)
  assert.deepEqual(one.rects.get('a'), { x: 3, y: 3, w: 10, h: 10 })
  assert.equal(one.width, 16)
  assert.equal(one.height, 16)
  // 两个 10 宽、衬边 1：格子 12 宽，最大宽度 23 放不下第二个 ⇒ 换行
  const two = layoutAtlas(
    [
      { key: 'a', w: 10, h: 10 },
      { key: 'b', w: 10, h: 10 },
    ],
    23,
    1,
  )
  assert.equal(two.height, 24)
  assert.equal(two.width, 12)
  // 最大宽度 24 放得下 ⇒ 一行
  const row = layoutAtlas(
    [
      { key: 'a', w: 10, h: 10 },
      { key: 'b', w: 10, h: 10 },
    ],
    24,
    1,
  )
  assert.equal(row.height, 12)
  assert.equal(row.width, 24)
  // 货架高度取该行最高
  const mixed = layoutAtlas(
    [
      { key: 'tall', w: 10, h: 30 },
      { key: 'short', w: 10, h: 5 },
      { key: 'next', w: 10, h: 5 },
    ],
    24,
    1,
  )
  assert.equal(mixed.rects.get('tall')!.y, 1)
  // 同高同宽按 key 升序：next 先、与 tall 同一行；short 换行
  assert.equal(mixed.rects.get('next')!.y, 1)
  assert.equal(mixed.rects.get('short')!.y, 33)
  assert.equal(mixed.height, 32 + 7)
})

test('atlasUv：UV 是 tile 本体（不含衬边）占整张图的比例；未知 key 报错', () => {
  const layout = layoutAtlas([{ key: 'a', w: 10, h: 20 }], 100, 2)
  const uv = atlasUv(layout, 'a')
  assert.ok(Math.abs(uv.u0 - 2 / 14) < 1e-12 && Math.abs(uv.u1 - 12 / 14) < 1e-12)
  assert.ok(Math.abs(uv.v0 - 2 / 24) < 1e-12 && Math.abs(uv.v1 - 22 / 24) < 1e-12)
  assert.throws(() => atlasUv(layout, 'nope'), RangeError)
})

test('缩放只给单测用：tileScale 0.125 / 0.05 / 0.01 的边长 = max(8, ceil(原尺寸 × 缩放))，下限 8 生效', () => {
  const full: Record<string, [number, number]> = {}
  for (const s of argonAtlasSlots()) full[s.key] = [s.w, s.h]
  for (const scale of [0.125, 0.05, 0.01]) {
    const slots = argonAtlasSlots(scale)
    assert.equal(slots.length, 44, '槽位数不随缩放变')
    for (const s of slots) {
      const [fw, fh] = full[s.key]
      if (s.key === ARGON_FLARE_LINE_KEY) {
        // flareLine：宽随缩放，高固定 12（缩到 8 会退化成一两个纹素），见 argonAtlas.ts 的槽位表
        assert.deepEqual([s.w, s.h], [Math.max(8, Math.ceil(fw * scale)), fh], `${s.key} @ ${scale}`)
        continue
      }
      assert.equal(s.w, Math.max(8, Math.ceil(fw * scale)), `${s.key} 宽 @ ${scale}`)
      assert.equal(s.h, Math.max(8, Math.ceil(fh * scale)), `${s.key} 高 @ ${scale}`)
    }
  }
  // 0.05：544 × 0.05 = 27.2 ⇒ 28（向上取整，不是 27）；256 × 0.05 = 12.8 ⇒ 13；0.01：256 × 0.01 = 2.56 ⇒ 下限 8
  assert.equal(argonAtlasSlots(0.05).find((s) => s.key === argonBlobTileKey(0.5, 0))!.w, 28)
  assert.equal(argonAtlasSlots(0.05).find((s) => s.key === ARGON_HALO_RING_KEY)!.w, 13)
  assert.equal(argonAtlasSlots(0.01).find((s) => s.key === ARGON_HALO_RING_KEY)!.w, 8)
})

test('烘焙任务：与槽位一一对应，blob 任务的 radius / 形状下标来自 key', () => {
  const layout = argonAtlasLayout(0.125)
  const jobs = argonBakeJobs(layout, 0.125)
  assert.equal(jobs.length, 44)
  for (const j of jobs) assert.deepEqual(j.rect, layout.rects.get(j.key))
  const blob = jobs.filter((j) => j.kind === 'blob')
  assert.equal(blob.length, 40)
  for (const j of blob) {
    if (j.kind !== 'blob') continue
    assert.equal(j.key, argonBlobTileKey(j.params.innerRadius, [...blob].filter((x) => x.kind === 'blob' && x.params.innerRadius === j.params.innerRadius).indexOf(j)))
  }
  assert.deepEqual(jobs.filter((j) => j.kind !== 'blob').map((j) => j.kind).sort(), ['disc', 'flareLine', 'haloGlow', 'haloRing'])
})

test('缩小版整张图集：每个 tile 非空、全部 premultiplied 白（R=G=B=A）、衬边与空隙全 0', () => {
  const { layout, data } = bakeArgonAtlas(0.125)
  const w = layout.width
  for (let o = 0; o < data.length; o += 4) {
    assert.equal(data[o], data[o + 3])
    assert.equal(data[o + 1], data[o + 3])
    assert.equal(data[o + 2], data[o + 3])
  }
  let covered = 0
  for (const [key, r] of layout.rects) {
    let sum = 0
    for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) sum += data[((r.y + j) * w + r.x + i) * 4 + 3]
    assert.ok(sum > 0, `${key} 是空的`)
    covered += r.w * r.h
  }
  // tile 之外的任何像素都是 0
  let outsideNonZero = 0
  const inRect = (x: number, y: number): boolean => {
    for (const r of layout.rects.values()) if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return true
    return false
  }
  for (let y = 0; y < layout.height; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] !== 0 && !inRect(x, y)) outsideNonZero++
  assert.equal(outsideNonZero, 0)
  assert.ok(covered > 0)
})

test('blob 满尺寸 tile 最外一圈纹素恒为 0（衬边是防御性的）：radius 0.5 / 0.08 × 8 个形状', () => {
  const layout = argonAtlasLayout()
  const jobs = argonBakeJobs(layout).filter((j) => j.kind === 'blob' && (j.params.innerRadius === 0.5 || j.params.innerRadius === 0.08))
  assert.equal(jobs.length, 16)
  for (const job of jobs) {
    const n = job.rect.w
    const out = new Uint8Array(n * n * 4)
    runArgonBakeJob(out, n, { ...job, rect: { x: 0, y: 0, w: n, h: n } })
    for (let k = 0; k < n; k++) {
      assert.equal(out[(0 * n + k) * 4 + 3], 0)
      assert.equal(out[((n - 1) * n + k) * 4 + 3], 0)
      assert.equal(out[(k * n + 0) * 4 + 3], 0)
      assert.equal(out[(k * n + n - 1) * 4 + 3], 0)
    }
  }
})

test('任务按行切分与一次烘完逐字节相同（blob 与支持 tile 都是）', () => {
  const layout = argonAtlasLayout(0.125)
  const jobs = argonBakeJobs(layout, 0.125)
  for (const job of [jobs[0], jobs[17], ...jobs.filter((j) => j.kind !== 'blob')]) {
    const whole = new Uint8Array(layout.width * layout.height * 4)
    runArgonBakeJob(whole, layout.width, job)
    const parts = new Uint8Array(layout.width * layout.height * 4)
    const h = job.rect.h
    runArgonBakeJob(parts, layout.width, job, 0, 3)
    runArgonBakeJob(parts, layout.width, job, 3, Math.ceil(h / 2))
    runArgonBakeJob(parts, layout.width, job, Math.ceil(h / 2), h)
    assert.deepEqual(parts, whole, job.key)
  }
})

test('disc：圆心 255、边缘 1 纹素羽化、四角 0、面积 ≈ π R²', () => {
  const n = 128
  assert.equal(discCoverageAt(63, 63, n), 1)
  assert.equal(discCoverageAt(0, 0, n), 0)
  assert.equal(discCoverageAt(127, 0, n), 0)
  let area = 0
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) area += discCoverageAt(i, j, n)
  assert.ok(Math.abs(area - Math.PI * 64 * 64) < 40, String(area))
  // 边缘：沿对角线上恰跨圆周的那个纹素是严格的分数覆盖（0 < c < 1）
  const edge = discCoverageAt(18, 18, n)
  assert.ok(edge > 0 && edge < 1, String(edge))
  assert.equal(discCoverageAt(19, 19, n), 1)
  assert.equal(discCoverageAt(17, 17, n), 0)
})

test('haloGlow：盘内系数恒 1（Hollow=false 填满）、76.8 处 1、126.8 处 0、之间单调不增且为平方衰减', () => {
  const half = ARGON_HALO_DIAMETER / 2
  assert.equal(half, 76.8)
  assert.equal(ARGON_HALO_GLOW_RADIUS, 50)
  assert.equal(haloGlowFactorAt(0), 1)
  assert.equal(haloGlowFactorAt(half), 1)
  assert.equal(haloGlowFactorAt(half + ARGON_HALO_GLOW_RADIUS), 0)
  assert.equal(haloGlowFactorAt(200), 0)
  // 中点：a = 1 - 25/50 = 0.5 ⇒ 0.25（AlphaExponent 2）
  assert.ok(Math.abs(haloGlowFactorAt(half + 25) - 0.25) < 1e-9)
  let prev = 1
  for (let r = half; r <= half + 50; r += 1) {
    const f = haloGlowFactorAt(r)
    assert.ok(f <= prev + 1e-12)
    prev = f
  }
})

test('haloRing：描边在 [73.8, 76.8]，内部与外部为 0，边缘按纹素羽化', () => {
  const texel = 153.6 / 256
  assert.equal(haloRingCoverageAt(0, texel), 0)
  assert.equal(haloRingCoverageAt(70, texel), 0)
  assert.equal(haloRingCoverageAt(75.3, texel), 1)
  assert.equal(haloRingCoverageAt(80, texel), 0)
  // 外缘 76.8 处：半覆盖
  assert.ok(Math.abs(haloRingCoverageAt(76.8, texel) - 0.5) < 1e-9)
  assert.ok(Math.abs(haloRingCoverageAt(73.8, texel) - 0.5) < 1e-9)
})

test('flareLine：沿线 0.8 → 0 线性衰减；纵向 |v|≤1 满值、1→1.5 羽化到 0（左右两半关于盒心镜像由 sprite 翻转给出）', () => {
  assert.ok(Math.abs(flareLineAlphaAt(0, 0) - 0.8) < 1e-12)
  assert.ok(Math.abs(flareLineAlphaAt(0.5, 0) - 0.4) < 1e-12)
  assert.equal(flareLineAlphaAt(1, 0), 0)
  assert.ok(Math.abs(flareLineAlphaAt(0.25, 1) - 0.6) < 1e-12)
  assert.ok(Math.abs(flareLineAlphaAt(0.25, -1) - 0.6) < 1e-12)
  assert.ok(Math.abs(flareLineAlphaAt(0, 1.25) - 0.4) < 1e-12)
  assert.equal(flareLineAlphaAt(0, 1.5), 0)
  assert.equal(flareLineAlphaAt(0, -3), 0)
})

test('支持 tile 边长常量钉死（槽位测试用常量自比对，这里补黄金值）', () => {
  assert.equal(ARGON_DISC_TILE_PX, 128)
  assert.equal(ARGON_HALO_GLOW_TILE_PX, 192)
  assert.equal(ARGON_HALO_RING_TILE_PX, 256)
  assert.equal(ARGON_FLARE_LINE_TILE_W, 256)
  assert.equal(ARGON_FLARE_LINE_TILE_H, 12)
  assert.equal(ARGON_ATLAS_MAX_SIZE, 4096)
  assert.equal(ARGON_ATLAS_GUTTER, 16)
  assert.equal(ARGON_ATLAS_MIP_LEVELS, 4)
  assert.equal(ARGON_TILE_ROUND, 16)
})

test('支持 tile 烘焙像素：disc / haloGlow / haloRing / flareLine 的关键纹素（独立算式，不调产品的 alpha 函数）', () => {
  const layout = argonAtlasLayout()
  const jobs = argonBakeJobs(layout)
  const px = (key: string, i: number, j: number): number => {
    const job = jobs.find((x) => x.key === key)!
    const out = new Uint8Array(job.rect.w * job.rect.h * 4)
    runArgonBakeJob(out, job.rect.w, { ...job, rect: { x: 0, y: 0, w: job.rect.w, h: job.rect.h } })
    return out[(j * job.rect.w + i) * 4 + 3]
  }
  // disc 128：圆心 255，角 0
  assert.equal(px(ARGON_DISC_KEY, 64, 64), 255)
  assert.equal(px(ARGON_DISC_KEY, 0, 0), 0)
  // haloGlow 192（覆盖 [-126.8, 126.8]²，纹素 1.3208）：圆心 = 系数 1 → 255；r = 76.8 + 25 = 101.8 处 0.25 → 64；角 0
  const gt = (2 * 126.8) / 192
  assert.equal(px(ARGON_HALO_GLOW_KEY, 96, 96), 255)
  const iAt = Math.round((101.8 + 126.8) / gt - 0.5)
  assert.ok(Math.abs(px(ARGON_HALO_GLOW_KEY, iAt, 96) - 64) <= 3, String(px(ARGON_HALO_GLOW_KEY, iAt, 96)))
  assert.equal(px(ARGON_HALO_GLOW_KEY, 0, 0), 0)
  // haloRing 256（覆盖 [-76.8, 76.8]²，纹素 0.6）：圆心 0；r ≈ 75.3（描边中）255；r ≈ 70 处 0
  const rt = 153.6 / 256
  assert.equal(px(ARGON_HALO_RING_KEY, 128, 128), 0)
  const ringI = Math.round((75.3 + 76.8) / rt - 0.5)
  assert.equal(px(ARGON_HALO_RING_KEY, ringI, 128), 255)
  const innerI = Math.round((70 + 76.8) / rt - 0.5)
  assert.equal(px(ARGON_HALO_RING_KEY, innerI, 128), 0)
  // flareLine 256 × 12（u 沿线 0..1，v 覆盖 ±1.5）：第 0 列、v≈0 的行 ≈ 0.8*(1 - 0.5/256) → 204；最后一列 ≈ 0；最上一行（v ≈ -1.375）羽化中
  const mid = px(ARGON_FLARE_LINE_KEY, 0, 5)
  assert.ok(Math.abs(mid - Math.round(255 * 0.8 * (1 - 0.5 / 256) * 1)) <= 8, String(mid))
  assert.ok(px(ARGON_FLARE_LINE_KEY, 255, 5) <= 2)
  assert.ok(px(ARGON_FLARE_LINE_KEY, 128, 5) > 90 && px(ARGON_FLARE_LINE_KEY, 128, 5) < 115)
  // 行对称（12 行关于中线对称）
  for (let j = 0; j < 6; j++) assert.equal(px(ARGON_FLARE_LINE_KEY, 40, j), px(ARGON_FLARE_LINE_KEY, 40, 11 - j))
  // 最外两行在羽化区（v = ±1.375 / ±1.125 之外）比中间低
  assert.ok(px(ARGON_FLARE_LINE_KEY, 40, 0) < px(ARGON_FLARE_LINE_KEY, 40, 5))
})

test('支持 tile 的采样是纹素中心（i + 0.5）：整块 tile 关于中心 180° 对称（半纹素偏移会破坏它）', () => {
  const layout = argonAtlasLayout()
  const jobs = argonBakeJobs(layout)
  for (const key of [ARGON_DISC_KEY, ARGON_HALO_GLOW_KEY, ARGON_HALO_RING_KEY]) {
    const job = jobs.find((x) => x.key === key)!
    const n = job.rect.w
    assert.equal(job.rect.h, n)
    const out = new Uint8Array(n * n * 4)
    runArgonBakeJob(out, n, { ...job, rect: { x: 0, y: 0, w: n, h: n } })
    let checked = 0
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        assert.equal(out[(j * n + i) * 4 + 3], out[((n - 1 - j) * n + (n - 1 - i)) * 4 + 3], `${key} (${i},${j}) 不对称`)
        checked++
      }
    assert.ok(checked === n * n)
  }
})

test('flareLine 每一列 = round(255 × 0.8 × (1 − (i+0.5)/w) × 羽化)（独立算式逐列对拍）', () => {
  const layout = layoutAtlas(argonAtlasSlots())
  const job = argonBakeJobs(layout).find((x) => x.key === ARGON_FLARE_LINE_KEY)!
  const { w, h } = job.rect
  const out = new Uint8Array(w * h * 4)
  runArgonBakeJob(out, w, { ...job, rect: { x: 0, y: 0, w, h } })
  const featherAt = (j: number): number => {
    const v = -1.5 + ((j + 0.5) / h) * 3
    return Math.min(1, Math.max(0, (1.5 - Math.abs(v)) / 0.5))
  }
  for (let j = 0; j < h; j++) {
    const f = featherAt(j)
    for (let i = 0; i < w; i++) {
      const want = Math.round(255 * 0.8 * (1 - (i + 0.5) / w) * f)
      assert.equal(out[(j * w + i) * 4 + 3], want, `(${i},${j})`)
    }
  }
  // 中间两行羽化恒为 1（|v| ≈ 0.125），首末两行在羽化段里
  assert.equal(featherAt(5), 1)
  assert.equal(featherAt(6), 1)
  assert.ok(Math.abs(featherAt(0) - 0.25) < 1e-12)
})
