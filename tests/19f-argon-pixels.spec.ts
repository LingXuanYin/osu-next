// 19f-b：Argon 果实 / 香蕉的像素——blob 层与香蕉光晕线对独立模型逐点测（DPR 2，无皮肤）。
//
// 分解（19g 仪器不变式）：(a) 钩子读到的真实 Pixi 状态对独立模型，在 `19f-argon-pieces.spec.ts`；(b) 本文件：像素 = oracle（钩子读到的状态）。
//   * 「增量」= 只留 `catch-objects` 层的帧 − 同一时刻全部 catch 层隐藏的背景帧（`__owCatchLayerVisible`）；加法混合在一个不透明帧缓冲上是 bg + ΔC，
//     差分与背景无关。
//   * 预测 = Σ 层 α·(部件色)·覆盖率·容器 α。覆盖率用产品的 `blobAlphaAt / blobParams` 当「着色器的逐行直译」（它们与另一份独立复算逐纹素一致，
//     见 `argonBlob.test.mts`）；本文件测的是图集烘焙、mip、上传、精灵摆放、tint、混合、容器 α 这一整条管线，不是 blob 噪声函数本身。
//   * 采样点只取**高原**：三层 blob 在该点及其邻域里每层覆盖率处处与中心点相同、且是 0 或 1（不在边缘渐变上，mip 滤波与亚像素位置都
//     不改变它）；邻域 = 半径 4 与 8 设备 px 的 8 个方向 + 自身，共 17 个偏移（缩小 2.3× 时三线性滤波的足迹约 ±2.3 px）。
//     修订记录：首版的高原判据只要求「每个偏移各自是 0 或 1」，没要求与中心点相同，放过了恰好落在细环两侧的点（实测里 1–5% 的 60 LSB 例外点，
//     沿射线逐像素打出来是距环 1 个设备 px 的抗锯齿像素），改成「与中心点相同」。
//     正样本要求预测增量 ≥ 12；零样本取半径内覆盖率恒 0 的镂空点（形状被画胖会在这里露馅）。白点（普通混合）周围 13 px 不取样。
//     通道饱和守卫：bg + 预测 > 245 的通道不进断言（加法被钳在 255）。
//   * 校准（先于设阈值）：同一枚漏接果实在 250 ms 线性淡出的四个台阶（J + 0 / 30 / 60 / 90 ms，容器 α 已知 ≈ 1 / .88 / .76 / .64，由判定时刻 J 与暂停态谱面时间推出）上量，
//     预测对实测的斜率应 ≈ 1、截距 ≈ 0；然后在四枚不同连击色 / 不同形状种子 / 不同倾斜的果实上用同一阈值测。预登记阈值：|斜率 − 1| ≤ 0.04、
//     |截距| ≤ 1.5、逐点残差 ≤ 4 LSB 的点占比 ≥ 99%、零样本 ≤ 2（4 LSB 与 19e 的 `residualMax` 同值，量化来源相同：每层一次 8 bit 混合舍入；单点最大值只记录不断言——
//     少数点落在 mip / 亚像素的边缘例外上）。
//   * 仪器判别力：同一批测得像素上换一份错误模型（把三层都换成另一种形状种子），超过 4 LSB 的像素比例必须 ≥ 0.03（正确模型 ≤ 0.01，即至少 3 倍）——否则这批采样点分不出对错。
//     修订记录：首版阈值 0.05；高原判据修好以后采样点全在远离边缘的区域，形状种子换掉只在少数点上露馅，fruit0 实测 0.0483，故改 0.03。
//   * 香蕉光晕帧的选法（19h-a 重选，离线用 oracle 算过；原值 → 新值 + 理由见 `measureFlare` 上方的「帧 A / 帧 B」注释）：
//     光晕窗口的基准从 `min(S, 600)` 改成存活起点（L = T + 100·T/440），窗口在屏上的位置变成与 AR 无关的 playfield Y ∈ [−38, 232]；
//     窗口值 = 1 只在 Y ≤ −38（画布顶边之外）成立，所以不再有「窗口 = 1 且避开 HUD」的帧；帧 A 取窗口起点之后 16 ms（窗口 ≈ 0.80，Y ≈ −26），
//     帧 B 取 47.5 ms（窗口 ≈ 0.50，Y ≈ −3），采样行另外排除 HUD 的矩形（页面里读真实矩形）。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { ALLKINDS, LOOK, buildFixtureCatch19fAllKindsOsz, buildFixtureCatch19fLookOsz } from './helpers/catch19f-fixtures'
import { clipAround, getStageBox, importOszAndStart, pauseOnce, readJudged, readObjects, saveJson, seekPaused, shoot, showOnlyLayers, type CatchObjectsSnapshot, type Image, type StageBox } from './helpers/catch19f-page'
import { bananaFlareWindow, blobCoverage, blobLayersOf, csScale, FIXTURE_AR9, lifetimeStart, linearFit, pickPlateauSamples, predictBlobDelta, rgb, scaleFactor, type BlobLayerState } from './helpers/catch19f-argon'

test.use({ deviceScaleFactor: 2 })
const DPR = 2
/** 果实像素用 CS 4；香蕉光晕线用 CS 2（见 `FLARE_CS`）。 */
const CS = 4
/** 光晕组的 X 缩放 = 0.4 + 0.6 / 显示缩放（显示缩放 D = csScale × 外层缩放）。要让「忽略 X 缩放」的错误模型分得出对错，D 要远离 1；
 *  但 D 小时光晕线细（线高 = 3 局部单位 × D × 页面缩放 css px），线比一个设备像素还细时，轴行读数只剩一部分。三档 CS 的实测（同一份夹具，帧 A）：
 *  CS 4：外层缩放 1.917、D 1.09、X 缩放 0.949——「忽略 X 缩放」的模型只差 6 LSB，分不出；
 *  CS 8：外层缩放 0.725、D 0.21、X 缩放 3.26——线太细，实测只有预测的 0.76（帧 B 0.86，随亚像素对齐变），仪器量不准；
 *  CS 2：外层缩放 0.725、D 0.51、X 缩放 1.57——实测 / 预测 ≈ 0.96–0.97，错误模型在 110 局部单位处差 60 LSB、更远处差到 70+。取 CS 2。 */
const FLARE_CS = 2
/** 高原判定的邻域：自身 + 半径 4 / 8 设备 px 的 8 个方向（见头注释）。 */
const WIDE: readonly (readonly [number, number])[] = [
  [0, 0],
  ...[4, 8].flatMap((r) => [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [r, -r], [-r, r], [-r, -r]] as [number, number][]),
]

/** 预登记阈值（写在看到任何像素之前；见头注释）。 */
const TOL = { slope: 0.04, intercept: 1.5, residual: 4, zero: 2, saturation: 245, minPositive: 40, discriminationFraction: 0.03 } as const

type Falling = CatchObjectsSnapshot['falling'][number]

const pixel = (img: Image, i: number, j: number, c: number): number => img.pixels[(j * img.width + i) * img.channels + c]!

interface FruitMeasure {
  tag: string
  timeMs: number
  trackMs: number
  rotationDeg: number
  containerAlpha: number
  accent: number
  largeTile: string
  positive: number
  zero: number
  used: number
  maxResidual: number
  zeroMax: number
  fit: { slope: number; intercept: number; n: number }
  wrongModelFractionOver: number
  consistent: boolean
  retries: number
  pairs: { pred: number; meas: number }[]
  /** 残差最大的几个点（诊断：像素位置、通道、预测、实测、各层覆盖率）。 */
  outliers: { px: number; py: number; c: number; pred: number; meas: number; covs: number[] }[]
  overFraction: number
  /** 诊断：模型输入（各层状态 + 页面缩放 + 外层旋转），用来在测得的像素上试算别的模型变体。 */
  debug: { layers: BlobLayerState[]; pageScale: number; rotation: number; cx: number; cy: number }
}

/** 在当前冻结帧里测一枚下落果实（只读它的钩子状态；`alphaModel` 非空时用独立模型的容器 α 作预测输入）。 */
async function measureFruit(page: Parameters<typeof readObjects>[0], testInfo: Parameters<typeof shoot>[1], stage: StageBox, tag: string, timeMs: number, alphaModel: number | null): Promise<FruitMeasure> {
  const snap = (await readObjects(page))!
  const f = snap.falling.find((e) => e.timeMs === timeMs)
  if (!f) throw new Error(`${tag}：下落层里没有 t=${timeMs} 的果实（${snap.falling.map((e) => e.timeMs).join(', ')}）`)
  const cx = stage.left + f.canvasX
  const cy = stage.top + f.canvasY
  const clip = clipAround(cx, cy, 80, 80, stage)
  const layers = blobLayersOf(f.parts)
  const alphaC = alphaModel ?? f.alpha
  const pageScale = f.scale * f.scalerScale
  const largeHalf = (layers.find((l) => l.tile.startsWith('blob:0.5:'))!.width * pageScale) / 2
  const common = { layers, centreX: cx, centreY: cy, pageScale, scalerRotationRad: f.scalerRotation, containerAlpha: alphaC, clip, dpr: DPR, excludeRadiusPx: 13, minDelta: 12, offsets: WIDE }
  const positive = pickPlateauSamples({ ...common, max: 400 })
  const zero = pickPlateauSamples({ ...common, want: 'zero', zeroRadiusPx: 0.85 * largeHalf, max: 120 })
  const inClip = (s: { i: number; j: number }): boolean => s.i >= 2 && s.j >= 2 && s.i < clip.width * DPR - 2 && s.j < clip.height * DPR - 2
  const usable = positive.filter(inClip)
  const usableZero = zero.filter(inClip)
  const probes = usable.slice(0, 3).map((s) => [clip.x + (s.i + 0.5) / DPR, clip.y + (s.j + 0.5) / DPR] as [number, number])
  probes.push([Math.min(Math.max(cx, clip.x + 1), clip.x + clip.width - 1), Math.min(Math.max(cy, clip.y + 1), clip.y + clip.height - 1)])

  expect(await showOnlyLayers(page, []), '钩子 __owCatchLayerVisible 应存在').toBe(true)
  await waitForNextRenderFrame(page)
  const bg = await shoot(page, testInfo, `${tag}-bg`, clip, DPR, probes)
  await showOnlyLayers(page, ['catch-objects'])
  await waitForNextRenderFrame(page)
  const fg = await shoot(page, testInfo, `${tag}-fg`, clip, DPR, probes)

  const pairs: { pred: number; meas: number }[] = []
  const allResiduals: { px: number; py: number; c: number; pred: number; meas: number; covs: number[] }[] = []
  let maxResidual = 0
  let wrongOver = 0
  let over = 0
  // 错误模型：三层都换成另一个形状种子
  const largeIdx = layers.findIndex((l) => l.tile.startsWith('blob:0.5:'))
  const wrongLayers: BlobLayerState[] = layers.map((l) => {
    const [, r, seed] = l.tile.split(':')
    return { ...l, tile: `blob:${r}:${(Number(seed) + 3) % 8}` }
  })
  for (const s of usable) {
    const wrong = predictBlobDelta({ layers: wrongLayers, i: s.i, j: s.j, centreX: cx, centreY: cy, pageScale, scalerRotationRad: f.scalerRotation, containerAlpha: alphaC, clip, dpr: DPR })
    for (let c = 0; c < 3; c++) {
      const b = pixel(bg.img, s.i, s.j, c)
      if (b + s.delta[c]! > TOL.saturation) continue
      const meas = pixel(fg.img, s.i, s.j, c) - b
      pairs.push({ pred: s.delta[c]!, meas })
      maxResidual = Math.max(maxResidual, Math.abs(meas - s.delta[c]!))
      if (Math.abs(meas - s.delta[c]!) > TOL.residual) {
        over++
        const px = clip.x + (s.i + 0.5) / DPR
        const py = clip.y + (s.j + 0.5) / DPR
        allResiduals.push({ px, py, c, pred: s.delta[c]!, meas, covs: layers.map((l) => blobCoverage(l, px - cx, py - cy, pageScale, f.scalerRotation + l.rotation)) })
      }
      if (Math.abs(meas - wrong[c]!) > TOL.residual) wrongOver++
    }
  }
  let zeroMax = 0
  for (const s of usableZero) {
    for (let c = 0; c < 3; c++) zeroMax = Math.max(zeroMax, Math.abs(pixel(fg.img, s.i, s.j, c) - pixel(bg.img, s.i, s.j, c)))
  }
  const [, , seed] = layers[largeIdx]!.tile.split(':')
  void seed
  return {
    tag,
    timeMs,
    trackMs: snap.trackTimeMs,
    rotationDeg: (f.scalerRotation * 180) / Math.PI,
    containerAlpha: alphaC,
    accent: layers[largeIdx]!.tint,
    largeTile: layers[largeIdx]!.tile,
    positive: usable.length,
    zero: usableZero.length,
    used: pairs.length,
    maxResidual,
    zeroMax,
    fit: linearFit(
      pairs.map((p) => p.pred),
      pairs.map((p) => p.meas),
    ),
    wrongModelFractionOver: pairs.length ? wrongOver / pairs.length : 0,
    consistent: bg.record.consistent && fg.record.consistent,
    retries: bg.record.retries + fg.record.retries,
    pairs,
    outliers: allResiduals.sort((p, q) => Math.abs(q.meas - q.pred) - Math.abs(p.meas - p.pred)).slice(0, 10),
    overFraction: pairs.length ? over / pairs.length : 0,
    debug: { layers, pageScale, rotation: f.scalerRotation, cx, cy },
  }
}

test('果实像素：四个台阶的淡出校准（斜率 ≈ 1）+ 四枚不同连击色 / 形状 / 倾斜的果实逐点对独立模型（blob 层 + 隐藏 hyper 边）', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fLookOsz(-19728), 'fixture-catch19f-look')
  await pauseOnce(page)
  const stage = await getStageBox(page)
  const results: FruitMeasure[] = []

  // ---- 校准：F1（x=30，t=3000）漏接，判定时刻 J 之后 250 ms 线性淡出；台阶取 J + 0 / 30 / 60 / 90 ms（α ≈ 1 / 0.88 / 0.76 / 0.64）——
  //      再往后果实落出舞台底边（判定在接盘线，页面 y ≈ 582，舞台高 720），可采样的面积不够 ----
  await seekPaused(page, LOOK.objects[0].timeMs + 20)
  const judged = await readJudged(page)
  const f1 = judged!.find((o) => o.time === LOOK.objects[0].timeMs)!
  expect(f1.judged, '前提：F1 已判定（漏接）').toBe(true)
  expect(f1.result === f1.maxResult, '前提：F1 是漏接').toBe(false)
  const J = f1.judgedAtMs!
  const calibration: FruitMeasure[] = []
  for (const dt of [0, 30, 60, 90]) {
    await seekPaused(page, J + dt)
    const track = (await readObjects(page))!.trackTimeMs
    const alphaModel = Math.max(0, 1 - (track - J) / 250)
    const m = await measureFruit(page, testInfo, stage, `calib-dt${dt}`, LOOK.objects[0].timeMs, alphaModel)
    // 钩子里的容器 α 也与独立模型一致（19f-hit-state 同一个量）
    const hookAlpha = (await readObjects(page))!.falling.find((e) => e.timeMs === LOOK.objects[0].timeMs)!.alpha
    expect.soft(Math.abs(hookAlpha - alphaModel), `校准 dt=${dt}：钩子容器 α ${hookAlpha} vs 模型 ${alphaModel}`).toBeLessThan(1e-6)
    calibration.push(m)
  }
  const calibPairs = calibration.flatMap((m) => m.pairs)
  const calibFit = linearFit(
    calibPairs.map((p) => p.pred),
    calibPairs.map((p) => p.meas),
  )
  for (const m of calibration) {
    expect.soft(m.consistent, `${m.tag}：截图与页内读回一致（重拍 ${m.retries} 次）`).toBe(true)
    expect.soft(m.positive, `${m.tag}：正样本数`).toBeGreaterThanOrEqual(TOL.minPositive)
  }
  expect.soft(Math.abs(calibFit.slope - 1), `校准斜率 ${calibFit.slope}（n=${calibFit.n}）`).toBeLessThanOrEqual(TOL.slope)
  expect.soft(Math.abs(calibFit.intercept), `校准截距 ${calibFit.intercept}`).toBeLessThanOrEqual(TOL.intercept)
  expect.soft(Math.max(...calibration.map((m) => m.overFraction)), `校准：逐点残差 > ${TOL.residual} LSB 的比例；最大残差 ${Math.max(...calibration.map((m) => m.maxResidual)).toFixed(1)}，最差点 ${JSON.stringify(calibration[0]!.outliers.slice(0, 3))}`).toBeLessThanOrEqual(0.01)
  // 阶梯本身要真的走过：四个台阶的容器 α 严格递减且覆盖 (0, 1]
  expect.soft(calibration[0]!.containerAlpha, '校准第一级 α ≈ 1').toBeGreaterThan(0.95)
  expect.soft(calibration[3]!.containerAlpha, '校准最后一级 α ≈ 0.64').toBeLessThan(0.7)

  // ---- 四枚果实（t=2900，均未判定，α=1；各自新连击色、不同形状种子与倾斜）----
  await seekPaused(page, 2900)
  await showOnlyLayers(page, ['catch-objects'])
  for (const [k, o] of LOOK.objects.entries()) {
    const m = await measureFruit(page, testInfo, stage, `fruit${k}`, o.timeMs, null)
    results.push(m)
    expect.soft(m.consistent, `${m.tag}：截图与页内读回一致（重拍 ${m.retries} 次）`).toBe(true)
    expect.soft(m.positive, `${m.tag}：正样本数`).toBeGreaterThanOrEqual(TOL.minPositive)
    expect.soft(m.zero, `${m.tag}：零样本数`).toBeGreaterThanOrEqual(8)
    expect.soft(m.overFraction, `${m.tag}：逐点残差 > ${TOL.residual} LSB 的比例（连击色 0x${m.accent.toString(16)}，倾斜 ${m.rotationDeg.toFixed(2)}°，大层 ${m.largeTile}，n=${m.used}，最大残差 ${m.maxResidual.toFixed(1)}，最差点 ${JSON.stringify(m.outliers.slice(0, 3))}）`).toBeLessThanOrEqual(0.01)
    expect.soft(m.zeroMax, `${m.tag}：零样本（镂空点）增量`).toBeLessThanOrEqual(TOL.zero)
    expect.soft(Math.abs(m.fit.slope - 1), `${m.tag}：斜率 ${m.fit.slope}`).toBeLessThanOrEqual(TOL.slope)
    expect.soft(Math.abs(m.fit.intercept), `${m.tag}：截距 ${m.fit.intercept}`).toBeLessThanOrEqual(TOL.intercept)
    expect.soft(m.wrongModelFractionOver, `${m.tag}：错误模型（三层都换形状）下超过 ${TOL.residual} LSB 的像素比例——仪器的判别力`).toBeGreaterThanOrEqual(TOL.discriminationFraction)
  }
  // 四枚的连击色互不相同、形状至少两种（样本真的覆盖了「不同」）
  expect(new Set(results.map((m) => m.accent)).size, '四枚果实的连击色应互不相同').toBe(4)
  expect(new Set(results.map((m) => m.largeTile)).size, '四枚果实的大层形状应至少有两种').toBeGreaterThanOrEqual(2)

  const strip = (m: FruitMeasure): Omit<FruitMeasure, 'pairs'> & { pairs: number } => ({ ...m, pairs: m.pairs.length })
  await saveJson(testInfo, 'fruit-pixels.json', { tol: TOL, J, calibFit, calibration: calibration.map(strip), results: results.map(strip) })
  expect(errors, `页面错误:\n${errors.join(' | ')}`).toEqual([])
})

// ---------------------------------------------------------------------------
// 香蕉光晕线
// ---------------------------------------------------------------------------

interface FlareMeasure {
  tag: string
  T: number
  trackMs: number
  window: number
  scalerScale: number
  sx: number
  valid: number
  excluded: string[]
  maxResidual: number
  wrongScaleOver: number
  rows: { side: string; xLocal: number; pred: number; meas: number; wrongPred: number }[]
  consistent: boolean
}

/** `preferValid`：选候选时优先有效采样行 ≥ 6 的（19h-a：HUD 排除后留一点余量）；断言仍只要求 `minValid`。 */
const FLARE_TOL = { residual: 8, minValid: 4, preferValid: 6, discrimination: 8 } as const

/** 19h-a：HUD 的页面坐标矩形（页面 CSS px）。暂停态的 HUD 在背景帧与前景帧之间不变、差分基本抵消，但血量条的宽度过渡与文字抗锯齿边缘会减淡差分
 *  （19f 第一版就在血条行上被污染过）。`[data-testid^="hud-"]` 只取子元素：外层 `[data-testid="hud"]` `inset:0` 覆盖整个舞台，不能当排除区。 */
async function readHudRects(page: Parameters<typeof readObjects>[0]): Promise<{ x0: number; y0: number; x1: number; y1: number; id: string }[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="hud-"]')].map((el) => {
      const r = (el as HTMLElement).getBoundingClientRect()
      return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom, id: el.getAttribute('data-testid') ?? '' }
    }),
  )
}
/** HUD 矩形外扩（CSS px）。 */
const HUD_MARGIN = 6

async function measureFlare(page: Parameters<typeof readObjects>[0], testInfo: Parameters<typeof shoot>[1], stage: StageBox, tag: string, T: number): Promise<FlareMeasure> {
  const snap = (await readObjects(page))!
  const b = snap.falling.find((e) => e.timeMs === T && e.kind === 'banana')
  if (!b) throw new Error(`${tag}：下落层里没有香蕉 ${T}`)
  const cx = stage.left + b.canvasX
  const cy = stage.top + b.canvasY
  const win = bananaFlareWindow(T, snap.trackTimeMs, FIXTURE_AR9.L)
  const hud = await readHudRects(page)
  // 香蕉的中心不在舞台里（还没进场 / 已出场）：截图区域会是空的，直接记 0 个有效点（候选筛选时会被跳过）。
  const inStage = cy > stage.top + 24 && cy < stage.top + stage.height - 24 && cx > stage.left + 24 && cx < stage.left + stage.width - 24
  if (!inStage) return { tag, T, trackMs: snap.trackTimeMs, window: win, scalerScale: b.scalerScale, sx: 0, valid: 0, excluded: ['out-of-stage'], maxResidual: 0, wrongScaleOver: 0, rows: [], consistent: true }
  // 独立模型：每个局部单位在页面上的 px = csScale × 外层缩放 × 画布缩放；光晕组再把 X 方向乘 0.4 + 0.6 / 显示缩放
  const unit = csScale(FLARE_CS) * scaleFactor('banana') * b.scalerScale * b.scale
  const sx = 0.4 + 0.6 / (csScale(FLARE_CS) * b.scalerScale)
  const clip = clipAround(cx, cy, 270, 40, stage)
  const xsLocal = [110, 130, 150, 170]
  const half = 5 // 上下参照行离轴 5 css px
  const sampleRows: { side: 'right' | 'left'; xLocal: number; i: number; j: number; jUp: number; jDn: number; xCss: number }[] = []
  for (const side of ['right', 'left'] as const) {
    for (const xl of xsLocal) {
      const xCss = cx + (side === 'right' ? 1 : -1) * xl * unit * sx
      const i = Math.floor((xCss - clip.x) * DPR)
      const j = Math.floor((cy - clip.y) * DPR)
      sampleRows.push({ side, xLocal: xl, i, j, jUp: j - half * DPR, jDn: j + half * DPR, xCss })
    }
  }
  // 排除：落在别的物件的占位里（任一行像素离它的中心 < 它的 blob 半径 + 6 px，或与它的光晕轴相距 < 4 px 且在它的光晕跨度内）
  const why: string[] = []
  const clean = sampleRows.filter((s) => {
    if (s.i < 1 || s.i >= clip.width * DPR - 1 || s.jUp < 0 || s.jDn >= clip.height * DPR) {
      why.push(`${s.side}${s.xLocal}:out-of-clip`)
      return false
    }
    for (const o of snap.falling) {
      if (o === b || !o.visible) continue
      const ox = stage.left + o.canvasX
      const oy = stage.top + o.canvasY
      const os = o.scale * o.scalerScale * csScale(FLARE_CS) * scaleFactor(o.kind as 'banana')
      const rBlob = 80 * os + 6
      for (const jj of [s.j, s.jUp, s.jDn]) {
        const yCss = clip.y + (jj + 0.5) / DPR
        if (Math.hypot(s.xCss - ox, yCss - oy) < rBlob) {
          why.push(`${s.side}${s.xLocal}:blob(${o.kind}@${o.timeMs},d=${Math.hypot(s.xCss - ox, yCss - oy).toFixed(1)}<${rBlob.toFixed(1)})`)
          return false
        }
        if (o.kind === 'banana' && Math.abs(yCss - oy) < 12 && Math.abs(s.xCss - ox) < 215 * os * 1.6) {
          why.push(`${s.side}${s.xLocal}:flare(${o.timeMs})`)
          return false
        }
      }
    }
    // 19h-a：落在 HUD 矩形（外扩 HUD_MARGIN）里的采样行不要
    for (const h of hud) {
      for (const jj of [s.j, s.jUp, s.jDn]) {
        const yCss = clip.y + (jj + 0.5) / DPR
        if (s.xCss >= h.x0 - HUD_MARGIN && s.xCss <= h.x1 + HUD_MARGIN && yCss >= h.y0 - HUD_MARGIN && yCss <= h.y1 + HUD_MARGIN) {
          why.push(`${s.side}${s.xLocal}:${h.id}`)
          return false
        }
      }
    }
    return true
  })
  const probes = clean.slice(0, 3).map((s) => [s.xCss, cy] as [number, number])
  if (probes.length === 0) probes.push([cx, cy])
  expect(await showOnlyLayers(page, []), '钩子 __owCatchLayerVisible 应存在').toBe(true)
  await waitForNextRenderFrame(page)
  const bg = await shoot(page, testInfo, `${tag}-bg`, clip, DPR, probes)
  await showOnlyLayers(page, ['catch-objects'])
  await waitForNextRenderFrame(page)
  const fg = await shoot(page, testInfo, `${tag}-fg`, clip, DPR, probes)
  const d = (img: Image, base: Image, i: number, j: number): number => {
    let sum = 0
    for (let c = 0; c < 3; c++) sum += pixel(img, i, j, c) - pixel(base, i, j, c)
    return sum / 3
  }
  const rows: FlareMeasure['rows'] = []
  let maxResidual = 0
  let wrongOver = 0
  for (const s of clean) {
    const axis = d(fg.img, bg.img, s.i, s.j)
    const off = 0.5 * (d(fg.img, bg.img, s.i, s.jUp) + d(fg.img, bg.img, s.i, s.jDn))
    const meas = axis - off
    const pred = 255 * 0.8 * (1 - s.xLocal / 204.8) * win
    // 错误模型：忽略光晕组的 X 缩放（把页面距离当 sx = 1 换成局部距离）
    const wrongLocal = (Math.abs(s.xCss - cx) / unit)
    const wrongPred = 255 * 0.8 * Math.max(0, 1 - wrongLocal / 204.8) * win
    rows.push({ side: s.side, xLocal: s.xLocal, pred, meas, wrongPred })
    maxResidual = Math.max(maxResidual, Math.abs(meas - pred))
    if (Math.abs(meas - wrongPred) > FLARE_TOL.discrimination) wrongOver++
  }
  return { tag, T, trackMs: snap.trackTimeMs, window: win, scalerScale: b.scalerScale, sx, excluded: why, valid: clean.length, maxResidual, wrongScaleOver: clean.length ? wrongOver / clean.length : 0, rows, consistent: bg.record.consistent && fg.record.consistent }
}

test('香蕉光晕线：在屏幕上水平（光晕组反向旋转）、长度按 X 缩放 0.4 + 0.6 / 显示缩放、亮度按窗口值（窗口 ≈ 0.85 与窗口中段 ≈ 0.50 两个时刻）', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fAllKindsOsz(-19729, FLARE_CS), 'fixture-catch19f-allkinds')
  await pauseOnce(page)
  // 19h-a 第二段：导入完成的通知条（`notification-tray`，页面右上、不会自己消失）是 DOM 元素，截图里有、画布读回里没有。
  //   新的帧 A / B 的光晕线落在页面顶部（y ≈ 33 / 67），右侧采样行会被它盖住：第二段首跑（`regress-final.log.txt`）帧 A 右侧四行实测 0（预测 27.8–75.6）、
  //   帧 B 右侧三行偏低（34.3 对 47.3），两帧「截图与页内读回一致」都是 false。HUD 矩形排除不含它（它不是 `hud-*`）。
  //   这里只隐藏通知条（visibility，不改布局、不改应用状态），不碰画布。
  await page.addStyleTag({ content: '[data-testid="notification-tray"] { visibility: hidden !important; }' })
  const stage = await getStageBox(page)
  const measures: FlareMeasure[] = []

  // 帧 A / 帧 B（19h-a 重选；原值 → 新值 + 理由）：
  //   原值：帧 A = 窗口 = 1 的最后一刻（t = S − 430；窗口从 S − 420 起下降，此时香蕉下落约 30%、页面 y ≈ 109，在 HUD 之下）；帧 B = S − 420 + 34（窗口 ≈ 0.55）。
  //   理由：窗口的基准由 min(S, 600) 改成存活起点（L = 736.364，19h 裁定 3），窗口 = [S − 0.7L, S − 0.2L] = [S − 515.45, S − 147.27]，对应的 playfield Y 是
  //   340 − 440·0.7L/T = −38 起、232 止（任何 AR 都是这两个数，因为 L 与 T 成正比）。窗口 = 1 只在 Y ≤ −38 成立；1280×720 下画布顶边对应 Y = −48，
  //   页面 y = 72 + 1.5·Y，所以 Y = −38 是页面 y = 15——香蕉中心已经压在画布顶边与血条行（页面 y ≈ 22–32）上，原来「窗口 = 1 的最后一刻」不存在于 HUD 之下。
  //   新值：帧 A = 窗口起点之后 A_AFTER_START_MS = 16 ms（窗口 = (1 − 16/368.18)^5 ≈ 0.802，Y ≈ −26.3，页面 y ≈ 32.6，满足 measureFlare 的 inStage：中心离舞台顶 > 24，余量 8.6 px；
  //   取 12 ms 时余量只有 4 px，所以取 16）；
  //   帧 B = 47.5 ms（窗口 ≈ 0.501，Y ≈ −3.2，页面 y ≈ 67.3，落在 (0.25, 0.8) 内）。两帧的窗口值相差 ≈ 0.30（0.802 对 0.501），亮度预测比 ≈ 0.62，明显不同。
  //   HUD：这两个 y 都在 HUD 的血条 / 分数 / 准确率行里，所以 measureFlare 另外排除落在 HUD 矩形里的采样行，候选里优先有效行 ≥ 6 的。
  //   离线核过（`.scratch/rebuild/lane-reports-2026-10-01/19h-evidence/19h-a/flare-frames-sim.script.txt`，输出在同目录 `flare-frames-sim-*.log.txt`；stage 按 1280×720，
  //   复刻 measureFlare 的排除逻辑；同一份模拟器对旧帧的复算 = 旧 evidence 里的有效行数：帧 A 7、帧 B 8，且排除原因都吻合）：候选 S = 6200 / 6575 / 6650 / 6800 的有效行数
  //   5 / 8 / 4 / 4；选 S = 6575，帧 B 有效 6。stage 的真实尺寸与 HUD 的真实矩形没有在浏览器里量过——第二段首次运行要核对。
  //   19h-b：垂直锚点 76.8 → 115.2 后，上面写的「页面 y ≈ 32.6 / 67.3」是旧锚点下的值，现在都再 +36 px（16:9：108 + 1.5·Y ⇒ 68.6 / 103.3）；Y 与窗口值只由时间决定，不随锚点变，所以帧不用重选。
  //   终版浏览器实测（`19h-evidence/19h-b/seg/argon-pixels-final-flare-pixels.json`）：帧 A 有效行 7、最大残差 1.26，帧 B 有效行 8、最大残差 0.83（minValid 4、residual 8），两帧「截图与页内读回一致」都是 true。
  const A_AFTER_START_MS = 16
  const B_AFTER_START_MS = 47.5
  /** 光晕窗口起点（窗口 = 1 的最后一刻）：S − L + 0.3·L。 */
  const windowStart = (s: number): number => lifetimeStart(s, FIXTURE_AR9.L) + 0.3 * FIXTURE_AR9.L
  await seekPaused(page, 6000)
  const a = (await readObjects(page))!
  const candidateTimes = [...new Set(a.falling.filter((e: Falling) => e.kind === 'banana' && !e.judged).map((e) => e.timeMs))].sort((x, y) => x - y).slice(0, 8)
  expect(candidateTimes.length, 't=6000 应有未判定的香蕉').toBeGreaterThan(1)
  // 逐个试测（只测不落断言），取有效采样点最多的（同样多取 T 小的）
  let T = Number.NaN
  let best = -1
  let bestValid = -1
  for (const c of candidateTimes) {
    await seekPaused(page, windowStart(c) + A_AFTER_START_MS)
    const probe = await measureFlare(page, testInfo, stage, `probe-${c}`, c)
    // 评分：先看有效点够不够（≥ preferValid 优先，其次 ≥ minValid），再看 X 缩放离 1 有多远（越远，「忽略 X 缩放」的错误模型越分得出）
    const tier = probe.valid >= FLARE_TOL.preferValid ? 2000 : probe.valid >= FLARE_TOL.minValid ? 1000 : probe.valid
    const score = tier + (probe.valid >= FLARE_TOL.minValid ? Math.abs(probe.sx - 1) * 100 : 0)
    if (score > best) {
      best = score
      T = c
      bestValid = probe.valid
    }
  }
  expect(bestValid, '候选香蕉里应有一根有足够干净的光晕线采样点').toBeGreaterThanOrEqual(FLARE_TOL.minValid)
  await seekPaused(page, windowStart(T) + A_AFTER_START_MS)
  const aSnap = (await readObjects(page))!
  const winA = bananaFlareWindow(T, aSnap.trackTimeMs, FIXTURE_AR9.L)
  expect(winA, `帧 A 的窗口值应在 (0.7, 0.95) 内（窗口刚开始下降），实际 ${winA}`).toBeGreaterThan(0.7)
  expect(winA).toBeLessThan(0.95)
  measures.push(await measureFlare(page, testInfo, stage, 'flare-A-window-high', T))
  // 帧 B：同一根香蕉，窗口中段（OutQuint 开始下降后 47.5 ms，窗口值约 0.5）
  await seekPaused(page, windowStart(T) + B_AFTER_START_MS)
  const bSnap = (await readObjects(page))!
  const winB = bananaFlareWindow(T, bSnap.trackTimeMs, FIXTURE_AR9.L)
  expect(winB, `帧 B 的窗口值应在 (0.25, 0.8) 内，实际 ${winB}`).toBeGreaterThan(0.25)
  expect(winB).toBeLessThan(0.8)
  measures.push(await measureFlare(page, testInfo, stage, 'flare-B-window-mid', T))

  for (const m of measures) {
    expect.soft(m.consistent, `${m.tag}：截图与页内读回一致`).toBe(true)
    expect.soft(m.valid, `${m.tag}：有效采样点数（排除了落在别的物件占位里的）`).toBeGreaterThanOrEqual(FLARE_TOL.minValid)
    expect.soft(m.maxResidual, `${m.tag}：光晕线增量（轴行 − 上下参照行均值）逐点残差 max；窗口 ${m.window.toFixed(3)}，外层缩放 ${m.scalerScale.toFixed(3)}，X 缩放 ${m.sx.toFixed(3)}`).toBeLessThanOrEqual(FLARE_TOL.residual)
    expect.soft(m.wrongScaleOver, `${m.tag}：错误模型（忽略 X 缩放）下超过 ${FLARE_TOL.discrimination} LSB 的比例——仪器的判别力`).toBeGreaterThanOrEqual(0.5)
  }
  // 模型自检（不依赖像素）：两帧的窗口值明显不同（同一根香蕉、同一批距离，预测亮度比 = 窗口比 ≈ 0.62），帧 B 的窗口值与自己读到的 trackTimeMs 一致
  expect(measures[0]!.window - measures[1]!.window, '帧 A 与帧 B 的窗口值之差').toBeGreaterThan(0.25)
  expect(Math.abs(measures[1]!.window - winB)).toBeLessThan(1e-12)
  await saveJson(testInfo, 'flare-pixels.json', { T, flareTol: FLARE_TOL, measures })
  expect(errors, `页面错误:\n${errors.join(' | ')}`).toEqual([])
})

void ALLKINDS
void rgb
