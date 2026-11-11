// 19h-a：catch 下落时长按 AR——新 spec（钩子读数，不开像素）。
//
// 契约：官方 `DrawableCatchRuleset.cs:32,44` 的 `TimeRange = DifficultyRange(AR, 1800, 1200, 450)`（T，不取整，管位置）、`CatchHitObject.cs:153` 的 `TimePreempt`
// （P，`(int)` 截断，管香蕉缩放旋转与水滴自旋）、`ScrollingHitObjectContainer.cs:208-242` 的存活起点（`S − L`，`L = T + 100·T/440`，管出现时刻与香蕉光晕）。
// 票面「裁定（2026-10-17，leader，审第一阶段后）」第 1–3 条；规则表与预测数字见 `.scratch/rebuild/lane-reports-2026-10-01/19h-evidence/phase1-design.md` §1、§4.1。
//
// 分解（19g 仪器不变式）：
//   * 预测由本文件自己的公式算：AR → T / P / L 与位置、光晕窗口、外层变换全部来自 `helpers/catch19f-argon.ts`（`fallParamsOfAr`、`fallY`、`lifetimeStart`、
//     `bananaFlareWindow`、`outerModel`，只从官方公式写出），**不 import `catchFall.ts` / 渲染器 / `argonPieces.ts` / `catchOuterTransform.ts`**；
//   * 读的是钩子 `__owCatchObjects()` 里的真实 Pixi 状态（`falling[].canvasY` 读自 `ObjectVisual.container.position`，`alpha`、`scalerRotation`、`parts[].alpha`、
//     `parts[].rotation` 同理），预测用钩子回报的 `trackTimeMs`，不用请求的 t；`snap.fall`（渲染器本帧读到的模型）只当诊断记录，**不当预测值**；
//   * 位置容差 1e-3 css px（同 `19f-hit-state.spec.ts`）。位置的像素 → 谱面单位换算沿用 `playfield()`（垂直锚点 115.2，19h-b 由 76.8 改来，`PLAYFIELD_ORIGIN_Y_UNITS` 一处）。
//
// 每张图读什么（A = 主读数物件 S = 5000，x = 30，漏接；E = 早物件 S = 500，x = 60，漏接）：
//   读数 1  存活边界：S − L ± 25 时 A 不在 / 在 `falling`，在时的 Y；
//   读数 2  位置：t = S − T、S − T/2、S − 100、S − 16；
//   读数 3  漏接后继续下落：t = S + 100 的 Y 与 α = 1 − (t − J)/250；
//   读数 4  早物件 E 在 t = 0、250 的 Y（旧实现把它的下落时长压成 S 并在 t = 0 钳在 −100）；
//   读数 5  香蕉光晕 α：playfield Y = 0 处按 `bananaFlareWindow(S, t, L)`，且逐 AR 都是 0.46840（光晕窗口在屏上的位置与 AR 无关，Y ∈ [−38, 232]）；
//   读数 6  外层变换：香蕉缩放 / 旋转在 `S − P` 与 `S − P/2`、水滴自旋在同样两个时刻，对 `outerModel(…, P)`；blob 层转速的起点是 `S − L`（两个时刻的 角度 / (t − (S − L)) 相等）。
// HR / EZ / DT 各一条：mod 经选歌页点芯片、`applyModsToBeatmap` 烤进谱面，读数 1、2（HR 加读数 3）。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { CATCH19H, buildFixtureCatch19hFallOsz } from './helpers/catch19h-fixtures'
import { disableBreakLighten, getStageBox, importOszAndStart, pauseOnce, readObjects, saveJson, seekPaused, type CatchObjectsSnapshot, type StageBox } from './helpers/catch19f-page'
import { bananaFlareWindow, fallParamsOfAr, fallY, lifetimeStart, outerModel, type FallParams } from './helpers/catch19f-argon'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

type Falling = CatchObjectsSnapshot['falling'][number]

const RAD_TO_DEG = 180 / Math.PI
const MISS_FADE_MS = 250
/** 位置容差（css px），同 `19f-hit-state.spec.ts`。 */
const POS_TOL = 1e-3
/** 请求的 t 与钩子回报的 `trackTimeMs` 允许的最大差（ms）：超过它说明 seek 没落在请求的位置，这条读数不是它声称的那一个。 */
const SEEK_TOL_MS = 2

/** 垂直锚点（1024×768 基准下，playfield 原点相对基准画布顶边的位置，谱面单位 → 基准像素）：官方 `CatchPlayfieldAdjustmentContainer.cs:55` 的 `768·((1 − 0.8)/4·3)` = 115.2（19h-b；此前本仓是居中算出的 76.8）。 */
const PLAYFIELD_ORIGIN_Y_UNITS = 115.2

function playfield(stage: StageBox): { scale: number; originY: number } {
  const gameScale = Math.min(stage.width / 1024, stage.height / 768)
  return { scale: 1.6 * gameScale, originY: (stage.height - 768 * gameScale) / 2 + PLAYFIELD_ORIGIN_Y_UNITS * gameScale }
}

/** 与 `mods-bake-once.spec.ts` 同一套手法：导入、点选歌页的 mod 芯片、开局。 */
async function importOszWithModsAndStart(page: Page, osz: Buffer, fixtureName: string, chips: readonly string[]): Promise<void> {
  await disableBreakLighten(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${fixtureName}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  for (const chip of chips) {
    await openSongSelectMods(page)
    const el = page.getByTestId(`mod-chip-${chip}`)
    await el.click()
    await expect(el).toHaveClass(/active/)
  }
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
}

async function readAt(page: Page, requestedMs: number): Promise<CatchObjectsSnapshot> {
  await seekPaused(page, requestedMs)
  const snap = await readObjects(page)
  expect(snap, '钩子 __owCatchObjects 应存在').not.toBeNull()
  return snap!
}

const fruitAt = (snap: CatchObjectsSnapshot, timeMs: number): Falling | undefined => snap.falling.find((e) => e.timeMs === timeMs && e.kind === 'fruit')

interface Ctx {
  stage: StageBox
  /** 预测用的下落参数（本文件自己的公式，见头注释）。 */
  p: FallParams
  tag: string
  bad: string[]
  rec: Record<string, unknown>
}

/** 请求的 t 与钩子回报的 trackTimeMs 一致（否则这条读数不是它声称的那一个）。 */
function checkSeek(c: Ctx, label: string, requested: number, snap: CatchObjectsSnapshot): void {
  if (Math.abs(snap.trackTimeMs - requested) > SEEK_TOL_MS) c.bad.push(`${c.tag} ${label}：请求 t=${requested}，钩子回报 trackTimeMs=${snap.trackTimeMs}（seek 没落在请求的位置）`)
}

/** 读数点：物件 timeMs 在 trackTimeMs 的 canvasY 对预测（`pf.originY + fallY·scale`）。 */
function checkY(c: Ctx, label: string, e: Falling | undefined, timeMs: number, snap: CatchObjectsSnapshot): void {
  if (!e) {
    c.bad.push(`${c.tag} ${label}：S=${timeMs} 应在下落层（t=${snap.trackTimeMs}），实际不在`)
    return
  }
  const pf = playfield(c.stage)
  const yPlay = fallY(timeMs, snap.trackTimeMs, c.p.T)
  const want = pf.originY + yPlay * pf.scale
  const rows = (c.rec.rows ??= []) as unknown[]
  rows.push({ label, timeMs, trackTimeMs: snap.trackTimeMs, yPlayfield: yPlay, wantCanvasY: want, gotCanvasY: e.canvasY, diff: e.canvasY - want })
  if (Math.abs(e.canvasY - want) > POS_TOL) c.bad.push(`${c.tag} ${label}：S=${timeMs} t=${snap.trackTimeMs} 的 canvasY 应为 ${want}（playfield Y=${yPlay}，T=${c.p.T}），实际 ${e.canvasY}（差 ${e.canvasY - want}）`)
}

// ---------------------------------------------------------------------------
// 读数 1–4：存活边界、位置、漏接后继续下落、早物件
// ---------------------------------------------------------------------------

async function readAliveAndPositions(page: Page, c: Ctx, withMissFall: boolean): Promise<void> {
  const S = CATCH19H.mainMs
  const { T, L } = c.p

  // 读数 1：存活边界
  const start = lifetimeStart(S, L)
  for (const dt of [-25, 25]) {
    const snap = await readAt(page, start + dt)
    checkSeek(c, `读数1 S−L${dt > 0 ? '+' : ''}${dt}`, start + dt, snap)
    const alive = snap.trackTimeMs >= start
    const e = fruitAt(snap, S)
    if (Boolean(e) !== alive) c.bad.push(`${c.tag} 读数1 t=${snap.trackTimeMs}：A 应${alive ? '在' : '不在'}下落层（存活起点 S−L=${start}，L=${L}），实际${e ? '在' : '不在'}`)
    if (dt > 0) checkY(c, `读数1 S−L+${dt}`, e, S, snap)
  }

  // 读数 2：位置
  for (const [name, t] of [
    ['S−T', S - T],
    ['S−T/2', S - T / 2],
    ['S−100', S - 100],
    ['S−16', S - 16],
  ] as const) {
    const snap = await readAt(page, t)
    checkSeek(c, `读数2 ${name}`, t, snap)
    checkY(c, `读数2 ${name}`, fruitAt(snap, S), S, snap)
  }

  // 读数 3：漏接后继续下落（t = S + 100）
  if (withMissFall) {
    const snap = await readAt(page, S + 100)
    checkSeek(c, '读数3 S+100', S + 100, snap)
    const e = fruitAt(snap, S)
    checkY(c, '读数3 S+100', e, S, snap)
    if (e) {
      if (!e.judged || e.isHit) c.bad.push(`${c.tag} 读数3：A 应已判定且为漏接，实际 judged=${e.judged} isHit=${e.isHit}`)
      const J = e.judgedAtMs
      if (J === null) c.bad.push(`${c.tag} 读数3：A 的 judgedAtMs 应已有值`)
      else {
        const wantAlpha = Math.max(0, 1 - (snap.trackTimeMs - J) / MISS_FADE_MS)
        c.rec.missFall = { t: snap.trackTimeMs, J, wantAlpha, alpha: e.alpha }
        if (Math.abs(e.alpha - wantAlpha) > 1e-6) c.bad.push(`${c.tag} 读数3：漏接淡出 α 应为 ${wantAlpha}（t=${snap.trackTimeMs}，J=${J}），实际 ${e.alpha}`)
      }
    }
  }
}

async function readEarlyObject(page: Page, c: Ctx): Promise<void> {
  const E = CATCH19H.earlyMs
  for (const t of [0, 250]) {
    const snap = await readAt(page, t)
    checkSeek(c, `读数4 t=${t}`, t, snap)
    // E（S=500）的存活起点 500 − L 在 t = 0 之前（AR 3 / 5 / 9 / 10 的 L 都 > 500）⇒ 开头就存活
    const e = fruitAt(snap, E)
    if (c.p.L <= E) c.bad.push(`${c.tag} 读数4 前提：L=${c.p.L} 应大于 E 的时刻 ${E}`)
    checkY(c, `读数4 E t=${t}`, e, E, snap)
  }
}

// ---------------------------------------------------------------------------
// 读数 5、6：光晕 α、外层变换、blob 层转速起点
// ---------------------------------------------------------------------------

async function readFlareAndOuter(page: Page, c: Ctx): Promise<void> {
  const { T, P, L } = c.p
  const Sb = CATCH19H.spinnerMs
  const bananaAt = (snap: CatchObjectsSnapshot): Falling | undefined => snap.falling.find((e) => e.kind === 'banana' && e.timeMs === Sb)

  // 读数 5：playfield Y = 0 处（t = S − 0.7727·T）的光晕 α
  {
    const t = Sb - (340 / 440) * T
    const snap = await readAt(page, t)
    checkSeek(c, '读数5', t, snap)
    const b = bananaAt(snap)
    if (!b) c.bad.push(`${c.tag} 读数5：香蕉 ${Sb} 应在下落层（t=${snap.trackTimeMs}）`)
    else {
      checkY(c, '读数5 香蕉 Y=0', b, Sb, snap)
      const line = b.parts.find((q) => q.id === 'flare-line-right')
      const win = bananaFlareWindow(Sb, snap.trackTimeMs, L)
      c.rec.flare = { t: snap.trackTimeMs, win, lineAlpha: line?.alpha ?? null }
      if (!line || !line.visible) c.bad.push(`${c.tag} 读数5：未判定的下落香蕉应有光晕线`)
      else if (Math.abs(line.alpha - win) > 1e-6) c.bad.push(`${c.tag} 读数5：光晕线 α 应为窗口值 ${win}（L=${L}），实际 ${line.alpha}`)
      // 光晕窗口的屏上位置与 AR 无关：Y = 0 处的 α 在任何 AR 下都是 0.46840（窗口起点 Y = −38、终点 Y = 232，因为 L 与 T 成正比）
      if (Math.abs(win - 0.4684) > 5e-5) c.bad.push(`${c.tag} 读数5：Y=0 处的窗口值应是与 AR 无关的 0.46840，预测 ${win}`)
    }
  }

  // 读数 6a：外层变换。进度原点是 S − P（不是 S − L）、分母 P（水滴 P + 2000）
  const outerCheck = (label: string, e: Falling | undefined, kind: 'banana' | 'droplet', S: number, snap: CatchObjectsSnapshot): void => {
    if (!e) {
      c.bad.push(`${c.tag} ${label}：${kind} S=${S} 应在下落层（t=${snap.trackTimeMs}）`)
      return
    }
    const want = outerModel(kind, S, snap.trackTimeMs, false, P)
    const gotDeg = e.scalerRotation * RAD_TO_DEG
    const rows = (c.rec.outer ??= []) as unknown[]
    rows.push({ label, kind, S, t: snap.trackTimeMs, gotDeg, wantDeg: want.rotationDeg, gotScale: e.scalerScale, wantScale: want.scale })
    if (Math.abs(gotDeg - want.rotationDeg) > 1e-6 * Math.max(1, Math.abs(want.rotationDeg))) c.bad.push(`${c.tag} ${label}：${kind}@${S} 旋转应为 ${want.rotationDeg}°（P=${P}，原点 S−P），实际 ${gotDeg}°`)
    if (Math.abs(e.scalerScale - want.scale) > 1e-6 * Math.max(1, want.scale)) c.bad.push(`${c.tag} ${label}：${kind}@${S} 缩放应为 ${want.scale}，实际 ${e.scalerScale}`)
  }
  for (const [name, dt] of [
    ['S−P', P],
    ['S−P/2', P / 2],
  ] as const) {
    const tb = Sb - dt
    const snap = await readAt(page, tb)
    checkSeek(c, `读数6 香蕉 ${name}`, tb, snap)
    outerCheck(`读数6 香蕉 ${name}`, bananaAt(snap), 'banana', Sb, snap)
  }
  const Sd = CATCH19H.dropletMs[0]
  for (const [name, dt] of [
    ['S−P', P],
    ['S−P/2', P / 2],
  ] as const) {
    const td = Sd - dt
    const snap = await readAt(page, td)
    checkSeek(c, `读数6 水滴 ${name}`, td, snap)
    outerCheck(`读数6 水滴 ${name}`, snap.falling.find((e) => e.kind === 'droplet' && e.timeMs === Sd), 'droplet', Sd, snap)
  }

  // 读数 6b：blob 层转速的起点是存活起点 S − L（官方是池化实例，没有严格起点；19h Q5 取存活起点）。
  // 层角度 = 转速 × (t − 起点)：同一枚果实两个时刻的 角度 / (t − (S − L)) 必须相等；起点是 S − P 或别的值时两个比值不等。
  {
    const S = CATCH19H.mainMs
    const start = lifetimeStart(S, L)
    const ratios: number[] = []
    for (const f of [0.8, 0.3]) {
      const t = S - f * T
      const snap = await readAt(page, t)
      checkSeek(c, `读数6b A S−${f}T`, t, snap)
      const a = fruitAt(snap, S)
      const mid = a?.parts.find((q) => q.id === 'mid')
      if (!a || !mid) {
        c.bad.push(`${c.tag} 读数6b：A 或其 mid 层缺失（t=${snap.trackTimeMs}）`)
        continue
      }
      ratios.push((mid.rotation * RAD_TO_DEG) / (snap.trackTimeMs - start))
    }
    c.rec.layerRateRatios = ratios
    if (ratios.length === 2) {
      if (Math.abs(ratios[0]!) < 1e-9) c.bad.push(`${c.tag} 读数6b：mid 层转速应非 0，实际 ${ratios[0]}`)
      else if (Math.abs(ratios[0]! - ratios[1]!) > 1e-6 * Math.abs(ratios[0]!)) c.bad.push(`${c.tag} 读数6b：blob 层转速的起点应是存活起点 S−L=${start}：两个时刻的 角度/(t−起点) 应相等，实际 ${ratios[0]} vs ${ratios[1]}`)
    }
  }
}

// ---------------------------------------------------------------------------
// 用例
// ---------------------------------------------------------------------------

/** 钩子里的 `fall`（渲染器本帧读到的模型）只当诊断：与预测差得多时给一条 soft 失败信息，不参与读数判定。 */
function diagnoseFall(c: Ctx, snap: CatchObjectsSnapshot | null): void {
  c.rec.hookFall = snap?.fall ?? null
  const f = snap?.fall
  if (f && (Math.abs(f.timeRangeMs - c.p.T) > 1e-9 || f.timePreemptMs !== c.p.P || Math.abs(f.lifetimeLeadMs - c.p.L) > 1e-9)) {
    c.rec.hookFallMismatch = { hook: f, predicted: c.p }
  }
}

for (const ar of [3, 5, 9, 10]) {
  test(`AR ${ar}：存活边界 S−L、位置 340 − 440·(S−t)/T、漏接后继续下落、早物件不钳位、光晕窗口、外层变换原点 S−P、blob 层转速起点 S−L`, async ({ page }, testInfo) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importOszAndStart(page, buildFixtureCatch19hFallOsz(-19800 - ar, ar), 'fixture-catch19h-fall')
    await pauseOnce(page)
    const stage = await getStageBox(page)
    const p = fallParamsOfAr(ar)
    const c: Ctx = { stage, p, tag: `AR${ar}`, bad: [], rec: { ar, params: p } }
    // 预测表自检（报告 §4.1 的表）：AR 3 / 5 / 9 / 10 的 T = P，L = T·540/440
    const wantT: Record<number, number> = { 3: 1440, 5: 1200, 9: 600, 10: 450 }
    expect(p.T, `AR ${ar} 的 T`).toBe(wantT[ar])
    expect(p.P).toBe(p.T)

    await readAliveAndPositions(page, c, true)
    await readEarlyObject(page, c)
    await readFlareAndOuter(page, c)
    diagnoseFall(c, await readObjects(page))
    await saveJson(testInfo, `fall-AR${ar}.json`, c.rec)
    expect(c.bad, c.bad.join('\n')).toEqual([])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

test('HR：基础 AR 7 → 9.8000002，T = 479.99997、P = 479、L = 589.09：位置用 T（不是 P，差 0.46 谱面单位）、存活边界用 L', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszWithModsAndStart(page, buildFixtureCatch19hFallOsz(-19810, 7), 'fixture-catch19h-fall-hr', ['hr'])
  await pauseOnce(page)
  const stage = await getStageBox(page)
  // HR：`min(AR × 1.4f, 10)`，C# float 乘法（`CatchModHardRock.cs:19-26`、`ModHardRock.cs:23`）
  const hrAr = Math.min(Math.fround(Math.fround(7) * Math.fround(1.4)), 10)
  const p = fallParamsOfAr(hrAr)
  const c: Ctx = { stage, p, tag: 'HR', bad: [], rec: { baseAr: 7, hrAr, params: p } }
  // 预测自检：T 与 P 不同，且在 t = S − 240 处位置差 > 0.4 谱面单位（仪器分得出「用 T」与「用 P」；用旧的 600 差 44）
  expect(p.T).toBe(479.9999713897705)
  expect(p.P).toBe(479)
  const S = CATCH19H.mainMs
  expect(Math.abs(fallY(S, S - 240, p.T) - fallY(S, S - 240, p.P)), 'T 与 P 在 S−240 处的位置差（谱面单位）').toBeGreaterThan(0.4)
  expect(Math.abs(fallY(S, S - 240, p.T) - fallY(S, S - 240, 600)), '与旧 600 的位置差').toBeGreaterThan(40)

  await readAliveAndPositions(page, c, true)
  {
    // 读数 1b：存活边界（S−L = 4410.909；用 P 算则 4412.14——边界两侧各 0.6 ms 就分得开 L 与 P，前提是 seek 落点精确，由 checkSeek 守住）
    const start = lifetimeStart(S, p.L)
    for (const dt of [-0.6, 0.6]) {
      const snap = await readAt(page, start + dt)
      checkSeek(c, `HR 边界 ${dt}`, start + dt, snap)
      const alive = snap.trackTimeMs >= start
      if (Boolean(fruitAt(snap, S)) !== alive) c.bad.push(`HR 边界 t=${snap.trackTimeMs}：A 应${alive ? '在' : '不在'}下落层（存活起点 ${start}），实际${fruitAt(snap, S) ? '在' : '不在'}`)
    }
  }
  diagnoseFall(c, await readObjects(page))
  await saveJson(testInfo, 'fall-HR.json', c.rec)
  expect(c.bad, c.bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('EZ：基础 AR 7 → 3.5，T = P = 1380、L = 1693.64：t = S − 690 时 Y = 120，t = S − 100 时 Y = 308.116', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszWithModsAndStart(page, buildFixtureCatch19hFallOsz(-19811, 7), 'fixture-catch19h-fall-ez', ['ez'])
  await pauseOnce(page)
  const stage = await getStageBox(page)
  // EZ：`AR × 0.5f`（`ModEasy.cs:21,23-28`）
  const ezAr = Math.fround(Math.fround(7) * Math.fround(0.5))
  const p = fallParamsOfAr(ezAr)
  const c: Ctx = { stage, p, tag: 'EZ', bad: [], rec: { baseAr: 7, ezAr, params: p } }
  expect(ezAr).toBe(3.5)
  expect(p.T).toBe(1380)
  expect(p.P).toBe(1380)
  const S = CATCH19H.mainMs
  expect(fallY(S, S - 690, p.T)).toBeCloseTo(120, 9)
  expect(fallY(S, S - 100, p.T)).toBeCloseTo(308.116, 3)

  await readAliveAndPositions(page, c, true)
  diagnoseFall(c, await readObjects(page))
  await saveJson(testInfo, 'fall-EZ.json', c.rec)
  expect(c.bad, c.bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('DT 对照：AR 9 开 DT，同一个音轨时刻的位置与存活边界与不开 mod 的 AR 9 一致（变速 mod 不缩放 AR，不进烤谱；防双重缩放）', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszWithModsAndStart(page, buildFixtureCatch19hFallOsz(-19812, 9), 'fixture-catch19h-fall-dt', ['dt'])
  await pauseOnce(page)
  const stage = await getStageBox(page)
  const p = fallParamsOfAr(9)
  const c: Ctx = { stage, p, tag: 'DT(AR9)', bad: [], rec: { ar: 9, params: p } }
  // 与无 mod 的 AR 9 表一致（报告 §4.1）：S−T/2 → 120、S−100 → 266.667、S−L+25 → −181.667
  const S = CATCH19H.mainMs
  expect(fallY(S, S - 300, p.T)).toBeCloseTo(120, 9)
  expect(fallY(S, S - 100, p.T)).toBeCloseTo(266.667, 3)
  expect(fallY(S, lifetimeStart(S, p.L) + 25, p.T)).toBeCloseTo(-181.667, 3)

  await readAliveAndPositions(page, c, false)
  diagnoseFall(c, await readObjects(page))
  await saveJson(testInfo, 'fall-DT.json', c.rec)
  expect(c.bad, c.bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
