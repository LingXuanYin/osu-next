// 19f-b（裁定 D）：外层变换在两条路径上——果实倾斜、水滴自旋、香蕉缩放 + 旋转作用在 `scaler` 上（外层 drawable 旋转恒 0）；
// 盘上 / 掉落物件在接住那一刻冻结（`CaughtObject.RestoreState`）。
//
// 分解（19g 仪器不变式）：本文件的期望值全部来自 `catch19f-argon.ts` 的 `outerModel`（官方 `DrawableFruit.cs:35` /
// `DrawableDroplet.cs:38,47-48` / `DrawableBanana.cs:52-76` 的公式，种子用 `statelessRng` 的逐字移植），不 import 渲染器的 `outerTransformAt`。
// 钩子读的是真实 `scaler.rotation` / `scaler.scale.x`（`__owCatchObjects()`）。
// `.osk` 路径的像素证明在 `19f-outer-transform-pixels.spec.ts`。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { OUTER, buildFixtureCatch19fAllKindsOsz, buildFixtureCatch19fOuterOsz } from './helpers/catch19f-fixtures'
import { importOszAndStart, pauseOnce, readJudged, readObjects, saveJson, seekPaused, type CatchObjectsSnapshot, type JudgedState } from './helpers/catch19f-page'
import { FIXTURE_AR9, outerModel, type Kind } from './helpers/catch19f-argon'

test.use({ deviceScaleFactor: 1 })

const RAD_TO_DEG = 180 / Math.PI

type Falling = CatchObjectsSnapshot['falling'][number]

/** 角度差按 360° 归一（屏幕上的旋转只差 2π 的整数倍就等价）。 */
const angleError = (a: number, b: number): number => {
  let d = (a - b) % 360
  if (d > 180) d -= 360
  if (d < -180) d += 360
  return Math.abs(d)
}

async function read(page: Parameters<typeof readObjects>[0], timeMs: number): Promise<{ snap: CatchObjectsSnapshot; judged: JudgedState[] }> {
  await seekPaused(page, timeMs)
  const snap = await readObjects(page)
  const judged = await readJudged(page)
  expect(snap, '钩子 __owCatchObjects 应存在').not.toBeNull()
  expect(judged, '钩子 __owGameplayRuleset 应存在').not.toBeNull()
  return { snap: snap!, judged: judged! }
}

/** 一个下落物件的期望外层变换：`isHit` = 已判定且命中（香蕉进度封顶 1）；漏接继续外推。 */
function wantFalling(f: Falling, judged: JudgedState[], trackMs: number): { rotationDeg: number; scale: number } {
  const info = judged.find((o) => o.time === f.timeMs)!
  const isHit = Boolean(info.judged) && info.result === info.maxResult
  return outerModel(f.kind as Kind, f.timeMs, trackMs, isHit, FIXTURE_AR9.P)
}

test('下落物件的外层变换对独立模型：果实倾斜恒定、水滴自旋随时间线性（速率 ∝ 1/(下落 + 2000)）、香蕉旋转与缩放按进度插值；外层 drawable 旋转恒 0', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fOuterOsz(-19740), 'fixture-catch19f-outer')
  await pauseOnce(page)
  const bad: string[] = []
  const rows: unknown[] = []
  const check = (label: string, f: Falling, judged: JudgedState[], trackMs: number): void => {
    const want = wantFalling(f, judged, trackMs)
    const gotDeg = f.scalerRotation * RAD_TO_DEG
    const err = angleError(gotDeg, want.rotationDeg)
    rows.push({ label, kind: f.kind, timeMs: f.timeMs, trackMs, gotDeg, wantDeg: want.rotationDeg, scale: f.scalerScale, wantScale: want.scale })
    if (err > 1e-6 * Math.max(1, Math.abs(want.rotationDeg))) bad.push(`${label} ${f.kind}@${f.timeMs}：旋转应为 ${want.rotationDeg}°，实际 ${gotDeg}°`)
    if (Math.abs(f.scalerScale - want.scale) > 1e-6 * Math.max(1, want.scale)) bad.push(`${label} ${f.kind}@${f.timeMs}：缩放应为 ${want.scale}，实际 ${f.scalerScale}`)
    // 裁定 A：外层 drawable 旋转恒 0（变换全在 scaler 上）
    if (f.rotation !== 0) bad.push(`${label} ${f.kind}@${f.timeMs}：外层 drawable 旋转应恒 0，实际 ${f.rotation}`)
  }

  // 1) 果实倾斜：漏接的滑条头果实（2500）在判定前两个时刻，倾斜角相同（与时间无关）
  {
    const a = await read(page, 2300)
    const b = await read(page, 2500 - 20)
    const fa = a.snap.falling.find((f) => f.timeMs === OUTER.sliderMs && f.kind === 'fruit')
    expect(fa, '前提：滑条头果实在下落层').toBeTruthy()
    check('果实倾斜(前)', fa!, a.judged, a.snap.trackTimeMs)
    const fb = b.snap.falling.find((f) => f.timeMs === OUTER.sliderMs && f.kind === 'fruit')
    if (fb) {
      check('果实倾斜(后)', fb, b.judged, b.snap.trackTimeMs)
      if (Math.abs(fa!.scalerRotation - fb.scalerRotation) > 1e-12) bad.push('果实的倾斜角不应随时间变化')
    }
  }

  // 2) 水滴 / tinyDroplet 自旋：滑条（x=60，接盘在 256 ⇒ 全部漏接）上的两枚，各自两个时刻
  {
    const a = await read(page, 3000)
    const droplet = a.snap.falling.find((f) => f.kind === 'droplet')
    const tiny = a.snap.falling.find((f) => f.kind === 'tinyDroplet')
    expect(droplet && tiny, '前提：滑条上同时有 droplet 与 tinyDroplet').toBeTruthy()
    const items = [droplet!, tiny!]
    for (const it of items) check('水滴(t=3000)', it, a.judged, a.snap.trackTimeMs)
    const b = await read(page, 3150)
    for (const it of items) {
      const later = b.snap.falling.find((f) => f.timeMs === it.timeMs && f.kind === it.kind)
      if (later) check('水滴(t=3150)', later, b.judged, b.snap.trackTimeMs)
    }
  }

  // 3) 香蕉：转盘开始的几根，三个时刻（外层缩放从 s0 向 0.6 走，旋转从 a0 向 a1 走）
  for (const t of [6000, 6300, 6500]) {
    const { snap, judged } = await read(page, t)
    const bananas = snap.falling.filter((f) => f.kind === 'banana' && !f.judged)
    expect.soft(bananas.length, `t=${t} 应有下落香蕉`).toBeGreaterThan(0)
    for (const b of bananas) check(`香蕉(t=${t})`, b, judged, snap.trackTimeMs)
  }

  // 4) 盘上物件：冻结在接住那一刻（判定的命中）——两个时刻不变
  {
    const a = await read(page, 6650)
    const b = await read(page, 6720)
    const pa = a.snap.plate.filter((p) => p.kind === 'banana')
    expect(pa.length, '6650 时盘上应有接住的香蕉（转盘 6200–6800，末根 LastInCombo 判定时才清盘）').toBeGreaterThan(0)
    for (const p of pa) {
      const J = p.judgedAtMs!
      const want = outerModel(p.kind as Kind, p.timeMs, J, true, FIXTURE_AR9.P)
      const gotDeg = p.scalerRotation * RAD_TO_DEG
      rows.push({ label: '盘上香蕉', kind: p.kind, timeMs: p.timeMs, judgedAtMs: J, gotDeg, wantDeg: want.rotationDeg, scale: p.scalerScale, wantScale: want.scale })
      if (angleError(gotDeg, want.rotationDeg) > 1e-6 * Math.max(1, Math.abs(want.rotationDeg))) bad.push(`盘上香蕉 ${p.timeMs}：旋转应冻结在 J=${J} 的 ${want.rotationDeg}°，实际 ${gotDeg}°`)
      if (Math.abs(p.scalerScale - want.scale) > 1e-6) bad.push(`盘上香蕉 ${p.timeMs}：缩放应冻结在 ${want.scale}，实际 ${p.scalerScale}`)
      const later = b.snap.plate.find((q) => q.timeMs === p.timeMs)
      if (later) {
        if (Math.abs(later.scalerRotation - p.scalerRotation) > 1e-12 || Math.abs(later.scalerScale - p.scalerScale) > 1e-12) bad.push(`盘上香蕉 ${p.timeMs}：冻结后不应再变`)
      }
    }
  }

  // 5) 掉落物件：同样冻结（清理盘的判定时刻），且不再随谱面时间变
  {
    const a = await read(page, 6900)
    const b = await read(page, 7000)
    const da = a.snap.dropped
    expect.soft(da.length, '6900 时掉落层应有物件（转盘末根判定时清盘）').toBeGreaterThan(0)
    for (const d of da) {
      const J = d.judgedAtMs!
      const want = outerModel(d.kind as Kind, d.timeMs, J, true, FIXTURE_AR9.P)
      const gotDeg = d.scalerRotation * RAD_TO_DEG
      rows.push({ label: '掉落', kind: d.kind, timeMs: d.timeMs, judgedAtMs: J, gotDeg, wantDeg: want.rotationDeg, scale: d.scalerScale, wantScale: want.scale })
      if (angleError(gotDeg, want.rotationDeg) > 1e-6 * Math.max(1, Math.abs(want.rotationDeg))) bad.push(`掉落 ${d.kind}@${d.timeMs}：旋转应冻结在 J=${J} 的 ${want.rotationDeg}°，实际 ${gotDeg}°`)
      if (Math.abs(d.scalerScale - want.scale) > 1e-6) bad.push(`掉落 ${d.kind}@${d.timeMs}：缩放应冻结在 ${want.scale}，实际 ${d.scalerScale}`)
      const later = b.snap.dropped.find((q) => q.timeMs === d.timeMs && q.animation === d.animation)
      if (later && (Math.abs(later.scalerRotation - d.scalerRotation) > 1e-12 || Math.abs(later.scalerScale - d.scalerScale) > 1e-12)) bad.push(`掉落 ${d.kind}@${d.timeMs}：冻结后不应再变`)
    }
  }

  // 样本覆盖：果实、水滴、香蕉、盘上、掉落都被量到
  const kinds = new Set(rows.map((r) => (r as { kind: string }).kind))
  const labels = new Set(rows.map((r) => (r as { label: string }).label))
  expect.soft([...kinds].sort().join(','), '应覆盖 droplet / tinyDroplet / fruit / banana 四类').toBe('banana,droplet,fruit,tinyDroplet')
  expect.soft(labels.has('盘上香蕉'), '应量到盘上冻结的香蕉').toBe(true)
  expect.soft(labels.has('掉落'), '应量到掉落冻结的物件').toBe(true)
  await saveJson(testInfo, 'outer-hooks.json', { rows, bad })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join(' | ')}`).toEqual([])
})

// 19f-b 验收收尾补充（接手方，2026-10-17）：m15（盘上 / 掉落物件不冻结）在上面那条用例里不会变红——香蕉的进度封顶 1、果实倾斜与时间无关，
// 所以「冻结」读不出差别；只有水滴的自旋随谱面时间变。这里用全种类夹具（滑条在 x=256，水滴全被接住 ⇒ 进掉落层）单测水滴冻结：
//   官方 `CaughtObject.RestoreState`（`CaughtObject.cs:61`）按判定那一刻的 DisplayRotation 冻结，之后不再转。
//   期望值 = 独立模型 `outerModel(kind, timeMs, judgedAtMs, true)`；同一枚在两个时刻的 scalerRotation 必须逐位相同。
test('掉落的水滴：外层旋转冻结在判定那一刻（CaughtObject.RestoreState），两个时刻读到的是同一个角度', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fAllKindsOsz(-19742), 'fixture-catch19f-allkinds')
  await pauseOnce(page)
  const bad: string[] = []
  const rows: unknown[] = []
  let compared = 0
  let framesWithDroplets = 0
  const isDroplet = (k: string): boolean => k === 'droplet' || k === 'tinyDroplet'
  let prev: { trackMs: number; items: CatchObjectsSnapshot['dropped'] } | null = null
  for (const t of [3500, 3560, 3620, 3680, 3740, 3800]) {
    const { snap } = await read(page, t)
    const items = snap.dropped.filter((d) => isDroplet(d.kind))
    if (items.length > 0) framesWithDroplets++
    for (const d of items) {
      const J = d.judgedAtMs!
      const want = outerModel(d.kind as Kind, d.timeMs, J, true, FIXTURE_AR9.P)
      const gotDeg = d.scalerRotation * RAD_TO_DEG
      rows.push({ t: snap.trackTimeMs, kind: d.kind, timeMs: d.timeMs, animation: d.animation, judgedAtMs: J, gotDeg, wantDeg: want.rotationDeg })
      if (angleError(gotDeg, want.rotationDeg) > 1e-6 * Math.max(1, Math.abs(want.rotationDeg))) bad.push(`t=${snap.trackTimeMs} ${d.kind}@${d.timeMs}（${d.animation}）：旋转应冻结在 J=${J} 的 ${want.rotationDeg}°，实际 ${gotDeg}°`)
      const before = prev?.items.find((q) => q.timeMs === d.timeMs && q.kind === d.kind && q.animation === d.animation)
      if (before) {
        compared++
        if (Math.abs(before.scalerRotation - d.scalerRotation) > 1e-12) bad.push(`${d.kind}@${d.timeMs}（${d.animation}）：t=${prev!.trackMs} → ${snap.trackTimeMs} 冻结后角度不应再变：${before.scalerRotation} → ${d.scalerRotation}`)
      }
    }
    prev = { trackMs: snap.trackTimeMs, items }
  }
  expect(framesWithDroplets, '掉落层应在多数采样时刻有被接住的水滴').toBeGreaterThanOrEqual(3)
  expect(compared, '应至少有 3 次「同一枚水滴在相邻两个时刻都在掉落层」的比较').toBeGreaterThanOrEqual(3)
  await saveJson(testInfo, 'dropped-droplet-frozen.json', { compared, framesWithDroplets, rows, bad })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join(' | ')}`).toEqual([])
})
