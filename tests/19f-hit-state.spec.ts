// 19f-a：D65 判定后的外观变换——命中判定瞬间消失；漏接从判定瞬间起 250 ms 线性淡出、不旋转、不变色、照常继续下落。
//
// 契约来源：票面 `.scratch/rebuild/issues/19f-catch-argon-pieces.md`「裁定」A（Miss 不旋转）、B（Miss 继续下落）；
// 官方 `DrawableCatchHitObject.UpdateHitStateTransforms`（Hit = `FadeOut()` 零时长；Miss = `FadeOut(250)`，`RotateTo(Rotation*2)` 因外层
// `Rotation` 恒 0 是空操作）、`ConstantScrollAlgorithm`（位置不封顶）。
//
// 测量方法（19g 仪器不变式）：
//   * 期望值由本文件自己的公式算出（19h-a 起：落点 340 − 440·(t_obj − t)/T，T 由 AR 9 按官方公式算（`catch19f-argon.ts` 的 `fallParamsOfAr`，T = P = 600），
//     纯线性、不钳位；判定后 α = 1 − (t − J)/250），不 import 渲染器的 `catchFallY`/`hitStateAlpha`。
//   * 「命中后没有东西」用钩子 `__owCatchObjects().falling` 证明「不在下落层」；像素侧只做**正期望**：判定前圆盘在、颜色 = 连击色
//     （与背景帧之差 ≥ 阈值），判定后探针 = 背景，且**同一帧**里接盘白条仍是白的（对照：这一帧画出来了、不是整帧缺失）。
//   * 漏接：α 与位置都用「判定前一帧的同一像素 / 同一圆心」作 α=1 的参照量，逐通道量比例（灰 0x555555 与连击色在比例上不同，
//     所以变色会被同一个测量抓到）；圆心用背景差分的加权质心。
//   * 下落层单独成像：测量前 `__owCatchLayerVisible` 把掉落层 / 盘上层 / 爆炸层 / 残影层藏起来（它们在接盘位置叠在命中圆盘上，会污染探针）。
//   * 每张图配页内 readPixels 读回对照，不一致重拍并计数。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { hideHudForPixels } from './helpers/pauseMenu'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildFixtureCatch19fAllKindsOsz, buildFixtureCatch19fHitMissOsz, ALLKINDS, HITMISS } from './helpers/catch19f-fixtures'
import { FIXTURE_AR9, fallY as fallYOf, lifetimeStart } from './helpers/catch19f-argon'
import {
  clipAround,
  getStageBox,
  importOszAndStart,
  patchMean,
  pauseOnce,
  px,
  readJudged,
  readObjects,
  saveJson,
  seekPaused,
  shoot,
  showOnlyLayers,
  type CatchObjectsSnapshot,
  type Image,
  type StageBox,
} from './helpers/catch19f-page'

// ---------------------------------------------------------------------------
// 本文件自己的模型（独立于产品代码）
// ---------------------------------------------------------------------------

const DPR = 1
const MISS_FADE = 250
/** 官方 `CatchHitObject.OBJECT_RADIUS = 64`、`csScaleNoFudge(4) = (1 − 0.7·(4−5)/5)/2 = 0.57`（回落圆盘半径 = 64 · 0.57 个谱面单位）。 */
const FRUIT_RADIUS_OSU = 64 * 0.57

// 19h-b：垂直锚点 76.8 → 115.2（官方 `CatchPlayfieldAdjustmentContainer.cs:55`：`768·((1 − 0.8)/4·3)`；原值 76.8 是把 playfield 居中算出来的）。
function playfield(stage: StageBox): { scale: number; originX: number; originY: number } {
  const gameScale = Math.min(stage.width / 1024, stage.height / 768)
  return { scale: 1.6 * gameScale, originX: (stage.width - 1024 * gameScale) / 2 + 102.4 * gameScale, originY: (stage.height - 768 * gameScale) / 2 + 115.2 * gameScale }
}

/** 页面 CSS 坐标（含 stage 偏移）。 */
function toPage(stage: StageBox, x: number, yOsu: number): { x: number; y: number } {
  const p = playfield(stage)
  return { x: stage.left + p.originX + x * p.scale, y: stage.top + p.originY + yOsu * p.scale }
}

/** 下落纵坐标（谱面单位）：19f 夹具全是 AR 9（T = 600），`340 − 440·(S − t)/T`；纯线性、不钳位（19h 裁定 2：旧的「开头不足 600 的物件压缩下落时长、起点前钳位」已删）。 */
const fallY = (timeMs: number, t: number): number => fallYOf(timeMs, t, FIXTURE_AR9.T)

/** 漏接测试里「背景差分加权质心 − 模型圆心」的容差（css px）。
 *  19h-a 第二段回归里这一条在终版上红：J+60 质心误差 0.540 > 旧容差 0.5。同一条测试在**基线副本（HEAD 源码）**上的读数是 −0.187 / −0.212（判定前两帧）、
 *  −0.224 / −0.305 / −0.391 / −0.460（J+0 / 20 / 40 / 60）；终版是 −0.292 / −0.312 与 −0.329 / −0.403 / −0.477 / −0.540
 *  （`.scratch/rebuild/lane-reports-2026-10-01/19h-evidence/19h-a/seg2/regress-{base,final}-hitstate-miss.json`）。
 *  两棵树的形状一样：判定前每毫秒漂约 −0.0007 px，判定后（α 开始淡出）约 −0.004 px/ms，终版整体比基线再偏 −0.08 px 上下（blob 层转速的起点由 S − 600 改成 S − L，
 *  同一时刻的轮廓相位不同）。同一帧里钩子 canvasY = 模型位置到 3 位小数、两棵树都过，所以这是质心估计量的偏差，不是位置偏差。
 *  旧注释写的「判定前两帧偏差 ≤ 0.04 px」在基线上也已不成立（实测 0.19–0.21），旧容差 0.5 在基线上只剩 0.04 px 余量。
 *  新容差 1.0 px：高于两棵树实测最大值（0.540）近一倍；冻结在接盘线（J+20 起 ≥ 22 px）与 T 错成 450（J+60 差 22 px）都仍然远超它。 */
const CENTROID_TOL_PX = 1.0
/** 174：中心白点的正期望容差（色阶）。白点是普通混合的纯白圆（`ArgonFruitPiece.cs:33-39`：`new Circle { Size = new Vector2(20) }`，无 Colour、无 Blending 覆盖 ⇒ 白、Normal），
 *  整个果实容器带 α，所以中心像素 = 背景 + α·(255 − 背景)；其上三层 blob 是加法混合（`:46-70`），只会再变亮，所以这是下界。
 *  ±8 盖住 patchMean 的 3×3 取样、8 位量化和圆心位置 ≤ 1 px 的偏差（白点半径约 8.5 css px，3×3 取样完全落在平台内）。 */
const CENTRE_DOT_TOL = 8

/** 各通道「实测 − 白点预测下界」：下界 = 背景 + α·(255 − 背景)。 */
function centreDotMargin(centre: readonly number[], bg: readonly number[], alpha: number): number[] {
  return centre.map((v, c) => v - (bg[c]! + alpha * (255 - bg[c]!)))
}

const maxAbsDiff = (a: readonly number[], b: readonly number[]): number => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))

/** 以背景帧为底的加权质心（权重 = 三通道平均差 − 6 的正部分）；窗口 = 圆心预测位置 ± (r + 8)。返回 null ⇒ 窗口内没有足够的前景。 */
function centroid(img: Image, bg: Image, clip: { x: number; y: number }, xCss: number, yCss: number, halfCss: number): { x: number; y: number; mass: number } | null {
  let sx = 0
  let sy = 0
  let m = 0
  const i0 = Math.max(0, Math.floor((xCss - halfCss - clip.x) * DPR))
  const i1 = Math.min(img.width - 1, Math.ceil((xCss + halfCss - clip.x) * DPR))
  const j0 = Math.max(0, Math.floor((yCss - halfCss - clip.y) * DPR))
  const j1 = Math.min(img.height - 1, Math.ceil((yCss + halfCss - clip.y) * DPR))
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      let d = 0
      for (let c = 0; c < 3; c++) d += Math.abs(img.pixels[(j * img.width + i) * img.channels + c]! - bg.pixels[(j * bg.width + i) * bg.channels + c]!)
      const w = Math.max(0, d / 3 - 6)
      sx += w * (clip.x + (i + 0.5) / DPR)
      sy += w * (clip.y + (j + 0.5) / DPR)
      m += w
    }
  }
  return m > 0 ? { x: sx / m, y: sy / m, mass: m } : null
}

// ===========================================================================
// 1. 命中：判定瞬间消失
// ===========================================================================

test('D65 命中：判定瞬间果实从下落层消失（钩子不在列表里、圆盘像素回到背景），判定前一帧圆盘在、颜色 = 连击色', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fHitMissOsz(-19701), 'fixture-catch19f-hitmiss')
  await pauseOnce(page)
  const layersIsolated = await showOnlyLayers(page, ['catch-objects', 'catch-catcher'])
  const stage = await getStageBox(page)

  const c = toPage(stage, HITMISS.hitX, 340)
  const clip = clipAround(c.x, c.y, 90, 80, stage)
  // 圆盘探针（19f-b 订正，原值 → 新值）：
  //   原值：接盘线上方 25 / 40 px、左右 ±30 px 处（回落圆盘覆盖整个果实）。
  //   新值：判定前一帧由钩子读到的果实**中心**（真实 Pixi 位置）+ (0,0)、(±4,0)、(0,−4) px。
  //   理由：Argon 果实 = 中心白点（20 个本地单位 ≈ 17 css px 直径的平台，恒白）+ 三层带镂空的 blob；±30 px 处落进 blob 的空隙
  //   （实测 [44,22,21] 对背景 [9,9,11]，只差 35），原探针点是「回落圆盘处处实心」的产物。白点平台上的探针仍是正期望（白 255 对背景 ≈9），
  //   判定后同一批探针回到背景的断言不变。blob 层的像素由 19f-argon-pixels.spec.ts 逐点对独立模型测。
  await seekPaused(page, HITMISS.hitMs - 16)
  const preHook = await readObjects(page)
  const hFall = preHook?.falling.find((e) => e.timeMs === HITMISS.hitMs && e.x === HITMISS.hitX)
  expect(hFall, '前提：判定前一帧 H 在下落层（钩子）').toBeTruthy()
  const fx = stage.left + hFall!.canvasX
  const fy = stage.top + hFall!.canvasY
  const discProbes: [number, number][] = [
    [fx, fy],
    [fx - 4, fy],
    [fx + 4, fy],
    [fx, fy - 4],
  ]
  const pillProbe: [number, number] = [c.x, c.y]
  const allProbes = [...discProbes, pillProbe]

  // 背景帧：圆盘出现之前（存活起点 = 3000 − L = 3000 − 736.364 = 2263.636，19h 裁定 3；旧值 2400）。
  await seekPaused(page, 2000)
  const bg = await shoot(page, testInfo, 'hit-bg', clip, DPR, allProbes)
  const bgDisc = discProbes.map(([x, y]) => px(bg.img, clip, DPR, x, y))

  // 判定前一帧：圆盘在。
  await seekPaused(page, HITMISS.hitMs - 16)
  const pre = await shoot(page, testInfo, 'hit-pre', clip, DPR, allProbes)
  const preObjs = await readObjects(page)

  // 让它判定，读判定时刻 J（暂停态 seek 按 1000/60 ms 分步推进，J 是检测到它的那一步）。
  await seekPaused(page, HITMISS.hitMs + 20)
  const judged = await readJudged(page)
  const h = judged?.find((o) => o.time === HITMISS.hitMs)
  expect(h?.judged, '前提：H 已判定').toBe(true)
  expect(h?.result === h?.maxResult, '前提：H 是命中（x=256 接盘正中）').toBe(true)
  const J = h!.judgedAtMs!
  expect(J, 'J 应在 [3000, 3020] 内').toBeGreaterThanOrEqual(HITMISS.hitMs)

  await seekPaused(page, J)
  const atJ = await shoot(page, testInfo, 'hit-J', clip, DPR, allProbes)
  const objsJ = await readObjects(page)
  await seekPaused(page, J + 100)
  const atJ100 = await shoot(page, testInfo, 'hit-J+100', clip, DPR, allProbes)
  const objsJ100 = await readObjects(page)

  const measure = {
    layersIsolated,
    J,
    bgDisc,
    pre: pre.record,
    preProbe: discProbes.map(([x, y]) => px(pre.img, clip, DPR, x, y)),
    atJ: atJ.record,
    atJProbe: discProbes.map(([x, y]) => px(atJ.img, clip, DPR, x, y)),
    atJ100: atJ100.record,
    atJ100Probe: discProbes.map(([x, y]) => px(atJ100.img, clip, DPR, x, y)),
    pill: [pre, atJ, atJ100].map((f) => patchMean(f.img, clip, DPR, pillProbe[0], pillProbe[1])),
  }
  await saveJson(testInfo, 'hit-measurements.json', measure)

  expect.soft(layersIsolated, '钩子 __owCatchLayerVisible 应存在（缺失 = 本测试在基线上拿不到下落层单独成像）').toBe(true)
  for (const f of [bg, pre, atJ, atJ100]) {
    expect.soft(f.record.consistent, `${f.record.tag}：截图应与页内读回一致（重拍 ${f.record.retries} 次）`).toBe(true)
  }
  // 对照：每一帧里接盘白条中心都是白的（这一帧确实画出来了；Argon 板条与基线的回落矩形在这里都是纯白）。
  for (const [name, f] of [['pre', pre], ['J', atJ], ['J+100', atJ100]] as const) {
    const pill = patchMean(f.img, clip, DPR, pillProbe[0], pillProbe[1])
    expect.soft(Math.min(...pill), `${name} 帧：接盘白条中心应为白（≥ 235），实际 ${JSON.stringify(pill)}`).toBeGreaterThanOrEqual(235)
  }
  // 正期望：判定前一帧，圆盘探针比背景亮出 ≥ 60（连击色是明亮的 hsl(…, 70–85%, 55–65%)）。
  discProbes.forEach(([x, y], q) => {
    const p = px(pre.img, clip, DPR, x, y)
    expect.soft(maxAbsDiff(p, bgDisc[q]!), `pre 帧圆盘探针 ${q}：应明显不同于背景（≥ 60），实际 ${JSON.stringify(p)} 背景 ${JSON.stringify(bgDisc[q])}`).toBeGreaterThanOrEqual(60)
  })
  // 命中后：探针回到背景（±4），且钩子里没有 H。
  for (const [name, f] of [['J', atJ], ['J+100', atJ100]] as const) {
    discProbes.forEach(([x, y], q) => {
      const p = px(f.img, clip, DPR, x, y)
      expect.soft(maxAbsDiff(p, bgDisc[q]!), `${name} 帧圆盘探针 ${q}：命中后应回到背景（±4），实际 ${JSON.stringify(p)} 背景 ${JSON.stringify(bgDisc[q])}`).toBeLessThanOrEqual(4)
    })
  }
  // 钩子：判定前在、alpha 1、rotation 0；J 与 J+100 不在下落层。
  const inList = (o: CatchObjectsSnapshot | null): CatchObjectsSnapshot['falling'] => (o?.falling ?? []).filter((e) => e.timeMs === HITMISS.hitMs && e.x === HITMISS.hitX)
  expect.soft(preObjs, '钩子 __owCatchObjects 应存在').not.toBeNull()
  expect.soft(inList(preObjs).length, 'pre：H 应在下落层').toBe(1)
  expect.soft(inList(preObjs)[0]?.alpha, 'pre：H alpha = 1').toBe(1)
  expect.soft(inList(preObjs)[0]?.rotation, 'pre：H rotation = 0').toBe(0)
  expect.soft(objsJ, 'J 帧应读到钩子').not.toBeNull()
  expect.soft(inList(objsJ).length, `J 帧：命中的 H 不应在下落层，实际 ${JSON.stringify(inList(objsJ))}`).toBe(0)
  expect.soft(inList(objsJ100).length, `J+100 帧：命中的 H 不应在下落层，实际 ${JSON.stringify(inList(objsJ100))}`).toBe(0)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ===========================================================================
// 2. 漏接：250 ms 线性淡出、继续下落、不旋转、不变色
// ===========================================================================

test('D65 漏接：判定瞬间起 250 ms 线性淡出，圆心照常继续下落（越过接盘线），颜色不变灰，rotation 恒 0', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fHitMissOsz(-19702), 'fixture-catch19f-hitmiss')
  await pauseOnce(page)
  // 101：隐藏 DOM 的 HUD。底部居中的歌曲进度条（`hud-progress`）是 DOM，截图里有、画布读回里没有；19h-b 把接盘线降到 659 之后，J+40 的圆盘下缘（约 715）压到进度条（约 706–720）上，
  // 圆盘与进度条的重叠处在背景差分里权重掉了，质心被拉高 5.5 px（钩子 canvasY 与模型位置逐位一致，产品位置没错）。同 19h 的 `openAnchor`、19e 的像素用例，量玩法像素时不带 HUD。
  await hideHudForPixels(page)
  const layersIsolated = await showOnlyLayers(page, ['catch-objects'])
  const stage = await getStageBox(page)

  const r = FRUIT_RADIUS_OSU * playfield(stage).scale // 圆盘半径（页面 px）
  const cx = toPage(stage, HITMISS.missX, 340).x
  // 截图区：纵向从最早校准帧（t = 5950）圆盘顶再往上 10 px 到舞台底，横向 ±(r + 12)。
  const yTop = toPage(stage, 0, fallY(HITMISS.missMs, 5950)).y - r - 10
  const clip = clipAround(cx, (yTop + stage.top + stage.height) / 2, r + 12, (stage.top + stage.height - yTop) / 2 + 2, stage)
  const probe: [number, number] = [cx, toPage(stage, 0, 340).y - 40] // 仅用于读回对照（背景 / 圆盘都行，不作断言）

  await seekPaused(page, 5000) // 存活起点 = 6000 − 736.364 = 5263.636（旧值 5400），5000 仍在其前
  const bg = await shoot(page, testInfo, 'miss-bg', clip, DPR, [probe])

  // 校准：判定前两个不同位置的帧（α = 1，无判定），测「圆盘中心像素相对背景的差」与「质心 y − 模型 y」。
  const calib: { t: number; centre: [number, number, number]; centroidErr: number | null; mass: number }[] = []
  const calibFrames: { t: number; img: Image }[] = []
  for (const t of [5950, 5984]) {
    await seekPaused(page, t)
    const f = await shoot(page, testInfo, `miss-pre-${t}`, clip, DPR, [probe])
    expect.soft(f.record.consistent, `miss-pre-${t}：截图应与读回一致（重拍 ${f.record.retries} 次）`).toBe(true)
    const yModel = toPage(stage, 0, fallY(HITMISS.missMs, t)).y
    const cen = centroid(f.img, bg.img, clip, cx, yModel, r + 8)
    calib.push({ t, centre: patchMean(f.img, clip, DPR, cx, yModel), centroidErr: cen ? cen.y - yModel : null, mass: cen?.mass ?? 0 })
    calibFrames.push({ t, img: f.img })
    // 174：α = 1 的判定前帧，圆心应是白点（≥ 背景 + 255 − 背景 − 容差）。
    const bgCal = patchMean(bg.img, clip, DPR, cx, yModel)
    const centreCal = calib[calib.length - 1]!.centre
    expect.soft(Math.min(...centreDotMargin(centreCal, bgCal, 1)), `校准 t=${t}：圆心中心白点应画出来（相对下界的余量应 ≥ ${-CENTRE_DOT_TOL}），实测 ${JSON.stringify(centreCal)} 背景 ${JSON.stringify(bgCal)}`).toBeGreaterThanOrEqual(-CENTRE_DOT_TOL)
  }
  const ref = calib[1]!.centre // α = 1 的参照像素（判定前一帧，圆心）
  const bgAtCentre = (t: number): [number, number, number] => patchMean(bg.img, clip, DPR, cx, toPage(stage, 0, fallY(HITMISS.missMs, t)).y)
  const refBg = bgAtCentre(5984)
  const refDiff = ref.map((v, c) => v - refBg[c]!)

  // 判定时刻 J。
  await seekPaused(page, HITMISS.missMs + 20)
  const judged = await readJudged(page)
  const m = judged?.find((o) => o.time === HITMISS.missMs && o.x === HITMISS.missX)
  expect(m?.judged, '前提：M 已判定').toBe(true)
  expect(m?.result === m?.maxResult, '前提：M 是漏接').toBe(false)
  const J = m!.judgedAtMs!

  const rows: unknown[] = []
  for (const dt of [0, 20, 40, 60]) {
    const t = J + dt
    await seekPaused(page, t)
    const f = await shoot(page, testInfo, `miss-J+${dt}`, clip, DPR, [probe])
    const objs = await readObjects(page)
    const yPred = toPage(stage, 0, fallY(HITMISS.missMs, t)).y
    const alphaPred = Math.max(0, 1 - dt / MISS_FADE)
    const centre = patchMean(f.img, clip, DPR, cx, yPred)
    const bgC = bgAtCentre(t)
    // 174：判定之后（J+0 … J+60）中心白点仍应画出来，亮度 ≥ 背景 + α·(255 − 背景) − 容差。「白点从来不画」时圆心读到的是背景，差 ≥ 170，这里一定红；
    // 下面的比例量的是相对判定前一帧，前后都没有白点就看不出，所以补这条绝对下界。
    expect.soft(Math.min(...centreDotMargin(centre, bgC, alphaPred)), `J+${dt}：中心白点应画出来（α = ${alphaPred.toFixed(3)}，相对下界的余量应 ≥ ${-CENTRE_DOT_TOL}），圆心实测 ${JSON.stringify(centre)} 背景 ${JSON.stringify(bgC)}`).toBeGreaterThanOrEqual(-CENTRE_DOT_TOL)
    const ratio = centre.map((v, c) => (v - bgC[c]!) / refDiff[c]!)
    const cen = centroid(f.img, bg.img, clip, cx, yPred, r + 8)
    const entry = (objs?.falling ?? []).find((e) => e.timeMs === HITMISS.missMs && e.x === HITMISS.missX)
    rows.push({ dt, t, consistent: f.record.consistent, retries: f.record.retries, alphaPred, ratio, centroidErr: cen ? cen.y - yPred : null, mass: cen?.mass ?? 0, yPred, hook: entry })
    expect.soft(f.record.consistent, `J+${dt}：截图应与读回一致（重拍 ${f.record.retries} 次）`).toBe(true)
    // 位置：质心 − 模型圆心 ≤ CENTROID_TOL_PX（19h-a 第二段由 0.5 改 1.0 px，理由与实测见常量处）。真正钉位置的是下面钩子的 canvasY（3 位小数）；质心是像素侧的粗对照，
    // 它要分得开的错误是「冻结在接盘线」（J+20 起差 ≥ 22 px）或位置模型错（T 错成 450 时 J+60 差 22 px）。
    // 19h-b：圆盘下缘超出舞台底边（页面 y ≥ stage.height）时不量质心——被舞台裁掉一截的圆盘，质心天然偏向舞台内（19h-b 回归首跑 J+60：模型 684.7，圆盘下缘 739.4 > 720，实测 677.3，差 7.5 px）。
    //   垂直锚点 76.8 → 115.2 把接盘线降了 36 px，J+60 的圆盘从原来的下缘 703 变成 739；J+0 / 20 / 40 的下缘 673 / 695 / 717 都还在舞台内，照量。J+60 的位置仍由钩子 canvasY 钉到 3 位小数。
    expect.soft(cen, `J+${dt}：背景差分里应有圆盘（质量 > 0）`).not.toBeNull()
    const discInsideStage = yPred + r <= stage.top + stage.height
    if (cen && discInsideStage) expect.soft(Math.abs(cen.y - yPred), `J+${dt}：圆心应在模型位置 ${yPred.toFixed(1)}（继续下落，不在接盘线冻结），实测质心 ${cen.y.toFixed(1)}`).toBeLessThanOrEqual(CENTROID_TOL_PX)
    // α 与颜色：逐通道（参照差 ≥ 80 的通道）比例 = 1 − dt/250，±0.03（校准：α = 1 的判定前帧比例偏差实测 ≤ 0.016）；灰 0x555555 与连击色在比例上不同。
    ratio.forEach((q, c) => {
      if (refDiff[c]! < 80) return
      expect.soft(Math.abs(q - alphaPred), `J+${dt} 通道 ${c}：相对判定前一帧的比例应为 ${alphaPred.toFixed(3)}（线性淡出、颜色不变），实测 ${q.toFixed(3)}`).toBeLessThanOrEqual(0.03)
    })
    // 钩子：真实 Pixi 状态。
    expect.soft(objs, 'J+dt 帧应读到钩子').not.toBeNull()
    expect.soft(entry, `J+${dt}：M 仍在下落层`).toBeDefined()
    if (entry) {
      expect.soft(entry.alpha, `J+${dt}：alpha = 1 − dt/250`).toBeCloseTo(alphaPred, 9)
      expect.soft(entry.rotation, `J+${dt}：rotation 恒 0（裁定 A）`).toBe(0)
      expect.soft(entry.canvasY + stage.top, `J+${dt}：canvasY = 模型位置`).toBeCloseTo(yPred, 3)
    }
  }

  // 校准结论：判定前两帧（α = 1）的估计量偏差——质心误差 ≤ 0.5 px、中心像素比例 = 1 ± 0.03（同一测量路径量「已知 = 1」）。
  for (const k of calib) {
    expect.soft(k.centroidErr, `校准 t=${k.t}：质心应可算出`).not.toBeNull()
    if (k.centroidErr !== null) expect.soft(Math.abs(k.centroidErr), `校准 t=${k.t}：质心 − 模型圆心（已知位置）`).toBeLessThanOrEqual(0.5)
    const q = k.centre.map((v, c) => (v - bgAtCentre(k.t)[c]!) / refDiff[c]!)
    q.forEach((v, c) => {
      if (refDiff[c]! < 80) return
      expect.soft(Math.abs(v - 1), `校准 t=${k.t} 通道 ${c}：α=1 的比例应为 1`).toBeLessThanOrEqual(0.03)
    })
  }
  expect.soft(layersIsolated, '钩子 __owCatchLayerVisible 应存在').toBe(true)
  await saveJson(testInfo, 'miss-measurements.json', { layersIsolated, J, r, refDiff, calib, rows })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ===========================================================================
// 3. 全种类：fruit / droplet / tinyDroplet / banana，钩子对照独立模型（命中消失、漏接线性淡出、位置、旋转，含向后 seek）
// ===========================================================================

// 视觉循环第 2 批抓到的问题（19f-a）：清盘（连击结束时 plateEntries = []）只清了逻辑条目，没有归还盘上物件的
// Pixi 视觉——plateAssigned 里那条视觉再也没人删，整份谱面里一直留在盘上（实时游玩实测：F 判定清盘 1.2 s 后画面上
// 仍有一枚果实贴在接盘上，而钩子 __owCatchPlate().plate 已经是空数组）。19d 引入；纯基线（3b03893 的副本）上同样复现，
// 与 D65 / hyperdash 染色无关，19f-a 顺手修掉并在这里钉住。
test('盘上视觉随清盘归还：接住后盘上有一个物件；末件判定清盘后盘上层为空（钩子 + 只留盘上层的像素对照）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fHitMissOsz(-19805), 'fixture-catch19f-plate-release')
  await pauseOnce(page)

  // 先 seek 到 H 判定之后（H 已被接住、还没清盘）：盘上应恰好一个物件。
  await seekPaused(page, HITMISS.hitMs + 40)
  const before = await readObjects(page)
  expect(before, '钩子 __owCatchObjects 应存在').not.toBeNull()
  const plateBefore = before!.plate.filter((e) => e.visible)
  expect.soft(plateBefore.length, `H 判定后盘上应恰好 1 个物件，实际 ${JSON.stringify(before!.plate)}`).toBe(1)

  // 末件 F（3300）判定即清盘：seek 到它判定之后若干帧。
  await seekPaused(page, HITMISS.followMs + 30)
  const states = await readJudged(page)
  const follow = states?.find((x) => x.time === HITMISS.followMs)
  expect.soft(follow?.judged, '夹具前提：F 应已判定').toBe(true)
  const o = await readObjects(page)
  const plateAfter = o!.plate.filter((e) => e.visible)
  expect.soft(plateAfter.length, `清盘后盘上层的可见物件应为 0（19d 的旧实现把视觉留在盘上），实际 ${JSON.stringify(o!.plate)}`).toBe(0)
  // 正期望：确实发生了清盘动画（掉落层有起点 = F 判定时刻的条目），而不是「什么都没判」。
  const droppedStarts = o!.dropped.map((d) => d.startTimeMs)
  expect.soft(follow?.judgedAtMs != null && droppedStarts.some((t) => Math.abs(t - follow.judgedAtMs!) < 1e-6), `掉落层应有起点 = F 判定时刻 ${follow?.judgedAtMs} 的条目，实际 ${JSON.stringify(o!.dropped)}`).toBe(true)

  // 像素对照：同一时刻只留盘上层（其余五层隐藏）。清盘后盘上物件所在处应回到背景色。
  const stage = await getStageBox(page)
  const plateCentre = toPage(stage, HITMISS.hitX, 340 - 5)
  const clip = clipAround(plateCentre.x, plateCentre.y, 60, 30, stage)
  const hidden = await showOnlyLayers(page, ['catch-plateStack'])
  await waitForNextRenderFrame(page)
  const shot = await shoot(page, testInfo, 'plate-cleared', clip, DPR, [[plateCentre.x, plateCentre.y]])
  const centre = px(shot.img, clip, DPR, plateCentre.x, plateCentre.y)
  const bg = px(shot.img, clip, DPR, plateCentre.x - 55, plateCentre.y)
  expect.soft(hidden, '钩子 __owCatchLayerVisible 应存在').toBe(true)
  expect.soft(shot.record.consistent, '截图应与页内读回一致').toBe(true)
  expect.soft(Math.max(Math.abs(centre[0] - bg[0]), Math.abs(centre[1] - bg[1]), Math.abs(centre[2] - bg[2])), `清盘后盘上位置应为背景色（实测 ${JSON.stringify(centre)}，同帧背景 ${JSON.stringify(bg)}）——旧实现这里是一枚橙色果实`).toBeLessThanOrEqual(6)
  await saveJson(testInfo, 'plate-release-measurements.json', { plateBefore, plateAfter, dropped: o!.dropped, centre, bg, clip })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('D65 全种类：每个采样时刻，下落层 = 独立模型预测的集合；命中的不在、漏接的 α = 1 − (t − J)/250 且 rotation = 0（含向后 seek）', async ({ page }, testInfo) => {
  // 101：129 个采样时刻，每个都 seek + 等两帧 + 读两个钩子，本机约 28 s、远端约 30 s；默认 30 s 的用例上限会在循环中途把它掐掉（远端 ×3 全红，报错是 `Test timeout of 30000ms exceeded`，不是断言）。
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fAllKindsOsz(-19703), 'fixture-catch19f-allkinds')
  await pauseOnce(page)
  const stage = await getStageBox(page)
  const pf = playfield(stage)

  type Stat = { hitAbsent: number; missFade: number; unjudgedPresent: number; missGone: number }
  const stats: Record<string, Stat> = {}
  const stat = (k: string): Stat => (stats[k] ??= { hitAbsent: 0, missFade: 0, unjudgedPresent: 0, missGone: 0 })
  const problems: string[] = []
  const samples: number[] = []
  for (let t = 1000; t <= 7400; t += 50) samples.push(t)
  samples.push(5000, 2000, 6200) // 向后 seek

  let hookMissing = false
  for (const t of samples) {
    await seekPaused(page, t)
    const [objs, judged] = [await readObjects(page), await readJudged(page)]
    if (!objs || !judged) {
      hookMissing = true
      break
    }
    const now = objs.trackTimeMs
    const key = (k: string, time: number, x: number): string => `${k}@${time}@${x}`
    const present = new Map<string, CatchObjectsSnapshot['falling']>()
    for (const e of objs.falling) present.set(key(e.kind, e.timeMs, e.x), [...(present.get(key(e.kind, e.timeMs, e.x)) ?? []), e])
    const expectPresent = new Map<string, number>()
    for (const o of judged) {
      // 存活起点 = S − L（L = 736.364，`ScrollingHitObjectContainer.cs:237-242`；旧值 max(0, S − 600)）：19h-a 把采样点前移了 136.364 ms，下面的集合预测随之重算。
      const appear = lifetimeStart(o.time, FIXTURE_AR9.L)
      const k = key(o.kind, o.time, o.x)
      const isHit = o.judged && o.result === o.maxResult
      let should: boolean
      let alpha = 1
      if (!o.judged) {
        should = now >= appear && now <= o.time + MISS_FADE
        stat(o.kind).unjudgedPresent += should ? 1 : 0
      } else if (isHit) {
        should = now >= appear && now < o.judgedAtMs!
        if (!should && now >= o.judgedAtMs!) stat(o.kind).hitAbsent++
      } else {
        should = now >= appear && now < o.judgedAtMs! + MISS_FADE
        alpha = now >= o.judgedAtMs! ? Math.max(0, 1 - (now - o.judgedAtMs!) / MISS_FADE) : 1
        if (should && now >= o.judgedAtMs!) stat(o.kind).missFade++
        if (!should && now >= o.judgedAtMs!) stat(o.kind).missGone++
      }
      expectPresent.set(k, (expectPresent.get(k) ?? 0) + (should ? 1 : 0))
      if (should) {
        const got = present.get(k)
        if (!got) continue // 数量不一致在下面统一报
        for (const e of got) {
          if (Math.abs(e.alpha - alpha) > 1e-9) problems.push(`t=${now} ${k} alpha ${e.alpha} ≠ ${alpha}`)
          if (e.rotation !== 0) problems.push(`t=${now} ${k} rotation ${e.rotation} ≠ 0`)
          const yPage = stage.top + (e.canvasY - 0)
          const yPred = pf.originY + fallY(o.time, now) * pf.scale + stage.top
          if (Math.abs(yPage - yPred) > 1e-3) problems.push(`t=${now} ${k} y ${yPage} ≠ ${yPred}`)
        }
      }
    }
    for (const [k, n] of expectPresent) {
      const got = present.get(k)?.length ?? 0
      if (got !== n) problems.push(`t=${now} ${k}：下落层有 ${got} 个，模型预测 ${n} 个`)
    }
    for (const k of present.keys()) if (!expectPresent.has(k)) problems.push(`t=${now} ${k}：下落层里有模型里不存在的物件`)
  }
  await saveJson(testInfo, 'allkinds-measurements.json', { stats, problems: problems.slice(0, 60), problemCount: problems.length, samples: samples.length, hookMissing })
  expect(hookMissing, '钩子 __owCatchObjects 应存在').toBe(false)
  expect(problems, `下落层与独立模型不一致（共 ${problems.length} 处，前 20 条）：\n${problems.slice(0, 20).join('\n')}`).toEqual([])
  // 覆盖：命中后确实消失过（fruit / droplet）、漏接确实淡出过（fruit）、香蕉与 tinyDroplet 确实被采到。
  expect(stats['fruit']?.hitAbsent ?? 0, 'fruit 命中后「不在下落层」至少验证过 1 次').toBeGreaterThanOrEqual(1)
  expect(stats['droplet']?.hitAbsent ?? 0, 'droplet 命中后「不在下落层」至少验证过 1 次').toBeGreaterThanOrEqual(1)
  expect(stats['fruit']?.missFade ?? 0, 'fruit 漏接淡出期至少采到 3 个时刻').toBeGreaterThanOrEqual(3)
  expect((stats['banana']?.unjudgedPresent ?? 0) + (stats['banana']?.missFade ?? 0) + (stats['banana']?.hitAbsent ?? 0), '香蕉至少被采到 3 个时刻').toBeGreaterThanOrEqual(3)
  expect(stats['tinyDroplet']?.unjudgedPresent ?? 0, 'tinyDroplet 至少被采到 1 个时刻').toBeGreaterThanOrEqual(1)
  expect(ALLKINDS.missMs, '夹具常量自检').toBeGreaterThan(0)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
