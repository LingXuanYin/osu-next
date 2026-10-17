// 19f-a：Argon 接盘（`ArgonCatcher.cs`）与残影的几何——像素 + 钩子。
//
// 官方 `ArgonCatcher.cs`：全白、普通混合；
//   * 板条 `Circle`：宽 0.8·body（body = `Catcher.BASE_SIZE` = 106.75 本地单位），高 10，圆角 = 5；原点在 body 顶边中点、板条垂直居中 ⇒ y ∈ [−5, 5]；
//   * 两个 bumper `Circle`：宽 0.1·body，高 4（`CentreLeft` / `CentreRight`，紧贴板条两端，x ∈ ±[0.4B, 0.5B]）；
//   * 两条长线 `Box`：宽 20·body，高 1.8，α 0.25，从 ±0.5B 向外延伸；
//   * 全文不读 `AnimationState`。
// 1 个本地单位 = `catcherScale(CS)` 个谱面单位 × `transform.scale` 页面 px。
//
// 期望值（厚度随横向位置的函数）由本文件自己从上面的官方参数推出（`unitThickness`），不 import `argonCatcher.ts`。
// 测量：设备像素 ×2（deviceScaleFactor 2）；每一列的厚度 = Σ 覆盖率 / DPR，覆盖率 = (G − 背景)/(255 − 背景)（背景取该列顶部空白行），
// 即「正期望」：板条中心列必须量到 10·k 的厚度，bumper 列 4·k，长线列 0.25·1.8·k。
//
// 另有：持久几何（钩子读 `GraphicsContext.instructions[0]` 的对象身份，每帧不变；接盘移动 / 改朝向时只变 position、scale 符号）、
// 残影与接盘共用同一份几何、贴图接盘路径（导入皮肤提供接盘贴图）下 Argon 节点隐藏（贴图路径不动的对照）。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildFixtureCatch19fCatcherOnlyOsz, buildFixtureCatch19fCatcherTextureOsk } from './helpers/catch19f-fixtures'
import {
  at,
  clipAround,
  getStageBox,
  importOszAndStart,
  importSkinViaSettings,
  patchMean,
  pauseOnce,
  readObjects,
  saveJson,
  seekPaused,
  shoot,
  showOnlyLayers,
  type Image,
  type StageBox,
} from './helpers/catch19f-page'

test.use({ deviceScaleFactor: 2 })
const DPR = 2

const BODY = 106.75

// 19h-b：垂直锚点 76.8 → 115.2（官方 `CatchPlayfieldAdjustmentContainer.cs:55`：`768·((1 − 0.8)/4·3)`；原值 76.8 是把 playfield 居中算出来的）。
function playfield(stage: StageBox): { scale: number; originX: number; originY: number } {
  const gameScale = Math.min(stage.width / 1024, stage.height / 768)
  return { scale: 1.6 * gameScale, originX: (stage.width - 1024 * gameScale) / 2 + 102.4 * gameScale, originY: (stage.height - 768 * gameScale) / 2 + 115.2 * gameScale }
}

/** `catcherScale(CS) = 2 · (1 − 0.7·(CS − 5)/5)/2`。 */
const catcherUnit = (cs: number): number => 1 - (0.7 * (cs - 5)) / 5

/** 官方 ArgonCatcher 在本地横坐标 x（单位，原点 = 接盘中心）处白色的「厚度当量」（单位）：不透明部件取几何厚度，长线取 0.25 × 1.8。 */
function unitThickness(xUnits: number): number {
  const x = Math.abs(xUnits)
  const plateHalf = 0.4 * BODY // 42.7
  const bumperEnd = 0.5 * BODY // 53.375
  // 板条：以原点为中心、总长 2·plateHalf、高 10、圆角 5（左右对称）
  let t = 0
  if (x <= plateHalf) {
    const r = 5
    t = x <= plateHalf - r ? 10 : 2 * Math.sqrt(Math.max(0, r * r - (x - (plateHalf - r)) ** 2))
  }
  // bumper：x ∈ [plateHalf, bumperEnd]，高 4，圆角 2
  if (x >= plateHalf && x <= bumperEnd) {
    const r = 2
    let b: number
    if (x < plateHalf + r) b = 2 * Math.sqrt(Math.max(0, r * r - (plateHalf + r - x) ** 2))
    else if (x > bumperEnd - r) b = 2 * Math.sqrt(Math.max(0, r * r - (x - (bumperEnd - r)) ** 2))
    else b = 4
    t = Math.max(t, b)
  }
  // 长线：x > bumperEnd，α 0.25 × 高 1.8（覆盖率加权的厚度当量）
  if (x > bumperEnd) t = Math.max(t, 0.25 * 1.8)
  return t
}

/** 列厚度（页面 px）：该列所有设备像素行的覆盖率之和 / DPR，覆盖率 = (G − 同位置背景帧 G)/(255 − 背景 G)。背景帧是同一时刻、
 *  同一 clip、六层全部隐藏的截图（逐像素扣除，渐变背景不会漏进厚度）。 */
function columnThickness(img: Image, bg: Image, clip: { x: number }, xCss: number): number {
  const i = Math.floor((xCss - clip.x) * DPR)
  let sum = 0
  for (let j = 0; j < img.height; j++) {
    const b = at(bg, i, j, 1)
    sum += Math.min(1, Math.max(0, (at(img, i, j, 1) - b) / (255 - b)))
  }
  return sum / DPR
}

for (const cs of [4, 6]) {
  test(`Argon 接盘（CS${cs}）：板条 / bumper / 长线的列厚度与官方参数推出的值一致（无导入皮肤）`, async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importOszAndStart(page, buildFixtureCatch19fCatcherOnlyOsz(-19710 - cs, cs), `fixture-catch19f-catcher-cs${cs}`)
    await pauseOnce(page)
    await seekPaused(page, 1500) // 唯一的物件 9000 ms，此刻画面上只有接盘
    const stage = await getStageBox(page)
    const pf = playfield(stage)
    const k = catcherUnit(cs) * pf.scale // 页面 px / 本地单位
    const cx = stage.left + pf.originX + 256 * pf.scale
    const cy = stage.top + pf.originY + 340 * pf.scale

    // 截图区：横向 ±330 px（含长线），纵向从接盘线上方 40 px 到下方 40 px。
    const clip = clipAround(cx, cy, 330, 40, stage)
    const probes: [number, number][] = [
      [cx, cy],
      [cx + 250, cy],
      [cx, cy - 30],
    ]
    // 背景帧：同一时刻、六层全部隐藏（写入型钩子）。缺钩子（基线）时 hidden=false，下面的断言会在 bg 与 f 相同处失败。
    const hidden = await showOnlyLayers(page, [])
    await waitForNextRenderFrame(page)
    const bg = await shoot(page, testInfo, `catcher-cs${cs}-bg`, clip, DPR, probes)
    const shown = await showOnlyLayers(page, ['catch-catcher'])
    await waitForNextRenderFrame(page)
    const f = await shoot(page, testInfo, `catcher-cs${cs}`, clip, DPR, probes)
    expect.soft(hidden && shown, '钩子 __owCatchLayerVisible 应存在').toBe(true)
    expect.soft(bg.record.consistent && f.record.consistent, `截图应与页内读回一致（重拍 ${bg.record.retries}+${f.record.retries} 次）`).toBe(true)

    // 校准（已知量）：远离接盘的一列上方 40 px 的背景行：用同一函数量「背景帧自己 vs 背景帧」必为 0，量「接盘帧里没有长线以外内容的一列」
    // 取列 = 接盘中心 + 320 px（长线上，预测 0.77·k/1.71）见下面逐列比较，这里只量「背景帧 vs 背景帧」确认函数无偏。
    const calibCol = columnThickness(bg.img, bg.img, clip, cx + 300)
    const rows: Record<string, unknown>[] = []
    // 采样列（单位）：板条平段、板条圆角端、bumper 平段、两条长线上，左右各一。
    const probeUnits = [0, 20, 36, 40.5, 43.5, 48, 52, 90, 140, 200, 300].filter((u) => u * k < 325)
    for (const u of [...probeUnits, ...probeUnits.filter((v) => v > 0).map((v) => -v)]) {
      const xCss = cx + u * k
      const measured = columnThickness(f.img, bg.img, clip, xCss)
      const predicted = unitThickness(u) * k
      rows.push({ units: u, xCss, measuredPx: measured, predictedPx: predicted })
      // 容差：不透明部件 ±0.45 px、长线 ±0.12 px——校准：同一测量路径在 CS4 / CS6 的最大偏差实测 0.28 px（圆角端）/ 0.04 px（长线）；
      // 基线（18 px 厚的矩形，无 bumper 与长线）与预测的最小差：板条平段 0.9 px、bumper 11 px、长线 0.77 px，都大于对应容差。
      const tol = unitThickness(u) < 0.5 ? 0.12 : 0.45
      expect.soft(Math.abs(measured - predicted), `CS${cs} 本地横坐标 ${u} 单位（页面 x=${xCss.toFixed(1)}）：列厚度应为 ${predicted.toFixed(2)} px，实测 ${measured.toFixed(2)} px`).toBeLessThanOrEqual(tol)
    }
    // 长线中心行的绝对值：背景 + 0.25 · (255 − 背景)（正期望，与厚度测量独立）。
    const lineCentre = patchMean(f.img, clip, DPR, cx + 250, cy, 0)
    const bgNear = patchMean(bg.img, clip, DPR, cx + 250, cy, 0)
    const lineExpected = bgNear[1] + 0.25 * (255 - bgNear[1])
    expect.soft(Math.abs(lineCentre[1] - lineExpected), `长线中心行 G 应为 ${lineExpected.toFixed(1)}（背景 ${bgNear[1]} + 0.25·(255 − 背景)），实测 ${lineCentre[1]}`).toBeLessThanOrEqual(6)
    // 板条中心是白的。
    const centre = patchMean(f.img, clip, DPR, cx, cy, 1)
    expect.soft(Math.min(...centre), `板条中心应为白，实测 ${JSON.stringify(centre)}`).toBeGreaterThanOrEqual(250)
    expect.soft(Math.abs(calibCol), '校准：背景帧对背景帧的列厚度必为 0').toBeLessThanOrEqual(1e-9)
    await saveJson(testInfo, `catcher-cs${cs}-measurements.json`, { cs, k, cx, cy, clip, calibCol, rows, lineCentre, lineExpected, centre })
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

test('Argon 接盘的几何是持久的：移动 / 冲刺 / 换朝向只改 position、scale 符号，五个 Graphics 的几何身份每帧不变；残影与接盘共用同一份几何', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fCatcherOnlyOsz(-19720, 4), 'fixture-catch19f-persist')

  const sample = async (): Promise<NonNullable<Awaited<ReturnType<typeof readObjects>>>> => {
    const o = await readObjects(page)
    expect(o, '钩子 __owCatchObjects 应存在').not.toBeNull()
    return o!
  }
  const a = await sample()
  expect(a.catcher.argon, '无导入皮肤时接盘走 Argon 节点').toBe(true)
  expect(a.catcher.sprite, '无导入皮肤时接盘贴图精灵隐藏').toBe(false)
  const ids = a.catcher.node.geometryIds
  expect(ids.length).toBe(5)
  expect(ids.every((v) => v > 0), `五个 Graphics 都应已有几何，实际 ${JSON.stringify(ids)}`).toBe(true)
  expect(new Set(ids).size, '五块形状各自独立的几何').toBe(5)
  expect(a.catcher.node.tint, '静止时无染色').toBe(0xffffff)

  const trace: unknown[] = [{ phase: 'idle', x: a.catcher.node.x, scaleX: a.catcher.node.scaleX, ids }]
  // 向右走，再向左冲刺：每个阶段多次采样。
  await page.keyboard.down('ArrowRight')
  await page.waitForTimeout(250)
  const right = await sample()
  await page.keyboard.up('ArrowRight')
  await page.keyboard.down('Shift')
  await page.keyboard.down('ArrowLeft')
  await page.waitForTimeout(300)
  const left = await sample()
  await page.keyboard.up('ArrowLeft')
  await page.keyboard.up('Shift')
  trace.push({ phase: 'right', x: right.catcher.node.x, scaleX: right.catcher.node.scaleX, ids: right.catcher.node.geometryIds })
  trace.push({ phase: 'dash-left', x: left.catcher.node.x, scaleX: left.catcher.node.scaleX, ids: left.catcher.node.geometryIds, trails: left.trails.length })

  expect(right.catcher.node.x, '向右走后接盘 x 增大（只变 position）').toBeGreaterThan(a.catcher.node.x + 5)
  expect(left.catcher.node.x, '向左冲刺后接盘 x 回到更左').toBeLessThan(right.catcher.node.x - 5)
  expect(right.catcher.node.geometryIds, '走动后几何身份不变（没有 clear + 重画）').toEqual(ids)
  expect(left.catcher.node.geometryIds, '冲刺 / 换朝向后几何身份不变').toEqual(ids)
  expect(right.catcher.node.scaleX).toBeGreaterThan(0)
  expect(left.catcher.node.scaleX, '向左时朝向镜像：scale.x 取负、绝对值不变').toBeCloseTo(-right.catcher.node.scaleX, 9)
  expect(Math.abs(left.catcher.node.scaleY), 'scale.y 恒等于 |scale.x|（等比）').toBeCloseTo(Math.abs(left.catcher.node.scaleX), 9)

  // 残影：冲刺时生成的 dashing 残影用 Argon 节点，几何身份与接盘本体完全相同（共用 GraphicsContext）。
  expect(left.trails.length, '冲刺 300 ms 应有多条残影').toBeGreaterThan(5)
  for (const t of left.trails) {
    expect(t.argon, '残影走 Argon 节点').toBe(true)
    expect(t.sprite, '残影贴图精灵隐藏').toBe(false)
    expect(t.node.geometryIds, '残影与接盘共用同一份几何').toEqual(ids)
    expect(t.node.alpha, 'dashing 残影 alpha ∈ (0, 0.4]').toBeGreaterThan(0)
    expect(t.node.alpha).toBeLessThanOrEqual(0.4 + 1e-9)
    expect(Math.abs(t.node.scaleX), '残影 dashing 不缩放：|scale| = 接盘的 |scale|').toBeCloseTo(Math.abs(left.catcher.node.scaleX), 9)
  }
  await saveJson(testInfo, 'persist-trace.json', trace)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('对照（贴图路径不动）：导入皮肤提供接盘贴图时，Argon 节点隐藏、贴图精灵显示', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkinViaSettings(page, buildFixtureCatch19fCatcherTextureOsk(), 'fixture-19f-catcher-texture.osk')
  await importOszAndStart(page, buildFixtureCatch19fCatcherOnlyOsz(-19721, 4), 'fixture-catch19f-texture-control')
  const o = await readObjects(page)
  expect(o, '钩子 __owCatchObjects 应存在').not.toBeNull()
  expect(o!.catcher.sprite, '导入了接盘贴图 ⇒ 贴图精灵显示').toBe(true)
  expect(o!.catcher.argon, '导入了接盘贴图 ⇒ Argon 节点隐藏').toBe(false)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
