// 19f-b（裁定 D，像素侧）：`.osk` 路径上外层变换真的画出来了——白色方块贴图作探针，逐像素判「在不在旋转后的方块里」。
//
// 仪器：
//   * 贴图是导入的纯白 64×64 方块（`buildFixtureCatch19fFullOsk`），tint = 连击色；只留 `catch-objects` 层，背景帧 = 全部 catch 层隐藏。
//   * 判定「这一点是不是方块」= 前景（与背景差 > 40）；采样点 = 离**正确模型**边缘 2–12 px 的带内（< 2 px 是抗锯齿带，判不准）。θ 由**独立模型**给出
//     （`outerModel`，官方公式 + `statelessRng` 的逐字移植），不读渲染器的 `outerTransformAt`；钩子只用来取方块中心与显示尺寸。
//   * 三份模型（正确、反号旋转、不旋转）在**同一批像素**上比较一致率（采样点由正确模型定死，换成各自模型自己的边缘带会让错误模型沾便宜）。
//   * 判别力随角度与方块大小变（小角度、小方块上三份模型几乎重合；θ = 45° 时反号旋转与正确模型是同一个方块），所以不用固定的错误模型阈值，
//     改成**几何预测**：同一批采样点上「错误模型与正确模型判相反」的比例 `geom`（纯几何，不看像素）。选物件时要求 `geom ≥ 0.06`（第一版 0.08，首次运行看到果实倾斜只有 10.6° 与 17.5°、最小几何可分度 0.031 与 0.077，全被过滤；果实倾斜的幅度是官方定的，只能放宽选取线，断言线 0.05 不变）（点名过滤，
//     被过滤的物件写进 JSON 的 `skipped`）；断言时 `geom ≥ 0.05`，且实测的一致率差 `agreeTrue − agreeWrong ≥ 0.5 × geom`。
//   * 方块显示尺寸取钩子 `skinSprite.width / height`（贴图自己的显示尺寸，39c 已单独钉过），页面 px = × `scale` × `scalerScale`。
//   * 预登记阈值：正确模型一致率 ≥ 0.97；参与的边缘像素 ≥ 200；`geom` 与差值的规则如上。
//   * 修订记录：第一版用固定阈值「错误模型一致率 ≤ 0.90」，首次运行看到 10.6° 的果实上「不旋转」模型一致率 0.924、44.7° 的水滴上「反号旋转」一致率 1.000
//     （θ = 45° 的几何退化），于是把判别力改成上面的几何预测规则——阈值变了，原因是这两个读数，不是正确模型没过。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildFixtureCatch19fAllKindsOsz, buildFixtureCatch19fFullOsk } from './helpers/catch19f-fixtures'
import { clipAround, getStageBox, importOszAndStart, importSkinViaSettings, pauseOnce, readJudged, readObjects, saveJson, seekPaused, shoot, showOnlyLayers, type CatchObjectsSnapshot, type StageBox } from './helpers/catch19f-page'
import { FIXTURE_AR9, outerModel, type Kind } from './helpers/catch19f-argon'

test.use({ deviceScaleFactor: 1 })
const DPR = 1
const TOL = { agree: 0.97, minEdge: 200, geomPick: 0.06, geomMin: 0.05, separationShare: 0.5 } as const
const BAND = { inner: 2, outer: 12 } as const

type Falling = CatchObjectsSnapshot['falling'][number]

/** 旋转方块的内深度（页面 px；> 0 在内）。y 向下、顺时针为正，与 Pixi 一致。 */
function depth(px: number, py: number, cx: number, cy: number, hw: number, hh: number, thetaRad: number): number {
  const c = Math.cos(thetaRad)
  const s = Math.sin(thetaRad)
  const dx = px - cx
  const dy = py - cy
  return Math.min(hw - Math.abs(dx * c + dy * s), hh - Math.abs(-dx * s + dy * c))
}

/** 纯几何：以 θ 的边缘带（2–12 px）为采样点，反号旋转 / 不旋转两份模型与它判相反的比例（步长 2 px，与像素读取同密度）。 */
function geometricSeparation(w: number, h: number, theta: number): { neg: number; zero: number; n: number } {
  let n = 0
  let neg = 0
  let zero = 0
  const rx = Math.hypot(w, h) / 2 + 8
  for (let y = -rx; y <= rx; y += 2) {
    for (let x = -rx; x <= rx; x += 2) {
      const d0 = depth(x, y, 0, 0, w / 2, h / 2, theta)
      if (Math.abs(d0) > BAND.outer || Math.abs(d0) < BAND.inner) continue
      n++
      if (depth(x, y, 0, 0, w / 2, h / 2, -theta) >= 0 !== d0 >= 0) neg++
      if (depth(x, y, 0, 0, w / 2, h / 2, 0) >= 0 !== d0 >= 0) zero++
    }
  }
  return { neg: n ? neg / n : 0, zero: n ? zero / n : 0, n }
}

interface Verdict {
  label: string
  kind: string
  timeMs: number
  trackMs: number
  wantDeg: number
  edgePixels: number
  agreeTrue: number
  agreeNeg: number
  agreeZero: number
  geomNeg: number
  geomZero: number
  size: [number, number]
  centre: [number, number]
}

/** 对一个下落物件做「方块内 / 外」判读：采样离真边 2–12 px 的带，比较三份模型的一致率。 */
async function classify(page: Parameters<typeof readObjects>[0], testInfo: Parameters<typeof shoot>[1], stage: StageBox, label: string, f: Falling, judgedTrack: { wantDeg: number; trackMs: number }): Promise<Verdict> {
  const cx = stage.left + f.canvasX
  const cy = stage.top + f.canvasY
  const w = f.skinSprite!.width * f.scale * f.scalerScale
  const h = f.skinSprite!.height * f.scale * f.scalerScale
  const halfDiag = Math.hypot(w, h) / 2
  const clip = clipAround(cx, cy, halfDiag + BAND.outer + 2, halfDiag + BAND.outer + 2, stage)
  const probes: [number, number][] = [
    [cx, cy],
    [cx + w / 4, cy - h / 4],
    [cx, cy + h / 2 - 1],
  ]
  expect(await showOnlyLayers(page, []), '钩子 __owCatchLayerVisible 应存在').toBe(true)
  await waitForNextRenderFrame(page)
  const bg = await shoot(page, testInfo, `${label}-bg`, clip, DPR, probes)
  await showOnlyLayers(page, ['catch-objects'])
  await waitForNextRenderFrame(page)
  const fg = await shoot(page, testInfo, `${label}-fg`, clip, DPR, probes)
  const diff = (i: number, j: number): number => {
    let d = 0
    for (let c = 0; c < 3; c++) d += Math.abs(fg.img.pixels[(j * fg.img.width + i) * fg.img.channels + c]! - bg.img.pixels[(j * bg.img.width + i) * bg.img.channels + c]!)
    return d / 3
  }
  const theta = (judgedTrack.wantDeg * Math.PI) / 180
  const samples: { x: number; y: number; inside: boolean }[] = []
  for (let j = 1; j < clip.height * DPR - 1; j += 2) {
    for (let i = 1; i < clip.width * DPR - 1; i += 2) {
      const x = clip.x + (i + 0.5) / DPR
      const y = clip.y + (j + 0.5) / DPR
      const d0 = depth(x, y, cx, cy, w / 2, h / 2, theta)
      if (Math.abs(d0) > BAND.outer || Math.abs(d0) < BAND.inner) continue
      samples.push({ x, y, inside: diff(i, j) > 40 })
    }
  }
  const variant = (mult: number): number => {
    let ok = 0
    for (const s of samples) if (depth(s.x, s.y, cx, cy, w / 2, h / 2, theta * mult) >= 0 === s.inside) ok++
    return samples.length ? ok / samples.length : 0
  }
  const geom = geometricSeparation(w, h, theta)
  return { label, kind: f.kind, timeMs: f.timeMs, trackMs: judgedTrack.trackMs, wantDeg: judgedTrack.wantDeg, edgePixels: samples.length, agreeTrue: variant(1), agreeNeg: variant(-1), agreeZero: variant(0), geomNeg: geom.neg, geomZero: geom.zero, size: [w, h], centre: [cx, cy] }
}

test('.osk 路径的外层旋转真的画出来了：果实倾斜 / 水滴自旋的屏幕方向与独立模型一致（反向与不旋转两份错误模型被排除）', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatch19fFullOsk(), 'fixture-19f-full.osk')
  await importOszAndStart(page, buildFixtureCatch19fAllKindsOsz(-19741), 'fixture-catch19f-allkinds')
  await pauseOnce(page)
  const stage = await getStageBox(page)
  const verdicts: Verdict[] = []
  const skipped: { label: string; wantDeg: number; geomNeg: number; geomZero: number }[] = []
  const want = (f: Falling, judged: Awaited<ReturnType<typeof readJudged>>, trackMs: number) => {
    const info = judged!.find((o) => o.time === f.timeMs)!
    const isHit = Boolean(info.judged) && info.result === info.maxResult
    return { wantDeg: outerModel(f.kind as Kind, f.timeMs, trackMs, isHit, FIXTURE_AR9.P).rotationDeg, trackMs }
  }
  /** 在 `times` 里依次取，直到收满 `max` 枚「几何上分得清对错」的物件。 */
  const collect = async (times: number[], kinds: string[], max: number): Promise<number> => {
    let got = 0
    for (const t of times) {
      await seekPaused(page, t)
      const snap = (await readObjects(page))!
      const judged = await readJudged(page)
      for (const f of snap.falling.filter((e) => e.look === 'skin' && kinds.includes(e.kind))) {
        if (got >= max) return got
        if (verdicts.some((v) => v.kind === f.kind && v.timeMs === f.timeMs)) continue
        const w = want(f, judged, snap.trackTimeMs)
        const g = geometricSeparation(f.skinSprite!.width * f.scale * f.scalerScale, f.skinSprite!.height * f.scale * f.scalerScale, (w.wantDeg * Math.PI) / 180)
        const label = `${f.kind}-${f.timeMs}-t${t}`
        if (Math.min(g.neg, g.zero) < TOL.geomPick) {
          skipped.push({ label, wantDeg: w.wantDeg, geomNeg: g.neg, geomZero: g.zero })
          continue
        }
        verdicts.push(await classify(page, testInfo, stage, label, f, w))
        got++
      }
    }
    return got
  }
  // 果实（漏接的果实在判定前是倾斜的）与水滴 / tinyDroplet（自旋角随时间变，扫几个时刻直到几何上分得清）
  const nFruit = await collect([1450, 8950, 1300, 8800], ['fruit'], 2)
  const nDroplet = await collect([3000, 3100, 3200, 3300, 3400, 3500, 3600], ['droplet', 'tinyDroplet'], 2)
  expect(nFruit, `应读到走贴图路径、几何上分得清的果实（跳过 ${JSON.stringify(skipped)}）`).toBeGreaterThanOrEqual(1)
  expect(nDroplet, `应读到走贴图路径、几何上分得清的水滴（跳过 ${JSON.stringify(skipped)}）`).toBeGreaterThanOrEqual(1)
  for (const v of verdicts) {
    expect.soft(v.edgePixels, `${v.label}（${v.kind}@${v.timeMs}，方块 ${v.size.map((x) => x.toFixed(1)).join('×')}）：参与判读的边缘像素`).toBeGreaterThanOrEqual(TOL.minEdge)
    expect.soft(v.agreeTrue, `${v.label}：正确模型（旋转 ${v.wantDeg.toFixed(2)}°）的一致率`).toBeGreaterThanOrEqual(TOL.agree)
    expect.soft(v.geomNeg, `${v.label}：反向旋转模型的几何可分度`).toBeGreaterThanOrEqual(TOL.geomMin)
    expect.soft(v.geomZero, `${v.label}：不旋转模型的几何可分度`).toBeGreaterThanOrEqual(TOL.geomMin)
    expect.soft(v.agreeTrue - v.agreeNeg, `${v.label}：反向旋转模型的一致率应比正确模型低至少 ${TOL.separationShare} × 几何预测 ${v.geomNeg.toFixed(3)}（实测 ${v.agreeNeg.toFixed(3)}）`).toBeGreaterThanOrEqual(TOL.separationShare * v.geomNeg)
    expect.soft(v.agreeTrue - v.agreeZero, `${v.label}：不旋转模型的一致率应比正确模型低至少 ${TOL.separationShare} × 几何预测 ${v.geomZero.toFixed(3)}（实测 ${v.agreeZero.toFixed(3)}）`).toBeGreaterThanOrEqual(TOL.separationShare * v.geomZero)
  }
  // 两类都覆盖到（果实倾斜 与 水滴自旋）
  expect(new Set(verdicts.map((v) => v.kind === 'fruit')).size, '应同时覆盖果实与水滴').toBe(2)
  await saveJson(testInfo, 'outer-pixels.json', { tol: TOL, band: BAND, verdicts, skipped })
  expect(errors, `页面错误:\n${errors.join(' | ')}`).toEqual([])
})
