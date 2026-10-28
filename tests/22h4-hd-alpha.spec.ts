// 22h-4：E1（osu! / taiko / catch 的 HD：物件真实 alpha 随时间按官方曲线下降）与 E1b（catch HD 时盘上不堆叠、打击发光仍在）。
//
// 契约（票面「裁定」第 1、3 条；设计报告 §4.2 E1、E1b；官方出处写在 `helpers/visibility22h4.ts` 每个预测函数上）：
//   * osu!：圆圈（含滑条头）淡入 0.4P、自 S−0.6P 起淡出 0.3P；滑条本体默认淡入、自 S−P+F 起到终点按 Easing.Out 淡出；tick 用自己的 preempt；
//     第一个物件（`IncreaseFirstObjectVisibility` 默认真）保留 approach circle，其余在 HD 下不显示 approach circle；
//   * taiko：自 S−preempt 起淡出，时长 0.375·preempt；第一个物件不淡出；
//   * catch：自 S−0.6P 起淡出，时长 0.16P（`0.6P − 0.44P`）；
//   * catch 的 HD 让盘上不留果实（`CatchFruitOnPlate = false`），打击发光仍在（官方 `CatchModHidden.cs:28`、`DrawableCatchHitObject`）。
//
// 测量（19g 仪器不变式；与 `19h-catch-fall-time.spec.ts`、`22h2-taiko-preempt.spec.ts` 同一套做法）：
//   * 真实面板点 `mod-chip-hd`；读的是钩子 `window.__owVisibility()` 里物件容器 / 精灵的真实 Pixi `alpha`，**预测值用 `helpers/visibility22h4.ts` 自己的公式，
//     不 import 产品里的计算函数**；预测用钩子回报的 `trackTimeMs`，不用请求的 t；
//   * 全部在暂停态 seek 后读（`seekPaused`），读数时刻按**升序**排（不依赖向后 seek 回滚判定状态）；
//   * taiko 的 preempt = 官方 `ComputeTimeRange`（`TaikoPlayfieldAdjustmentContainer.cs`）按画布宽高比算出的 timeRange（夹具全程 SV 1，没有绿线），
//     淡出起点取 `S − preempt`（票面与 18d 的约定），**不用「第一次可见的时刻」**，也不依赖物件从哪里进场——18d 会把进场边缘外移，
//     `S − preempt` 不变。几何量（`hitTargetX`、`trackRightEdgePx`）只当诊断记录从钩子读，不进断言，不写死（18c / 18d 仍在改 taiko 的轨道几何）；
//   * 「钩子里没有这个物件」只在预测 alpha 为 0 时当作 alpha 0 接受，其余时刻缺席算失败；
//   * 每个 HD 用例各配一个 nomod 对照，证明读到的下降是 HD 造成的、不是夹具本身。
//
// 拔线（第二段做，见 `.tmp/22h4-tmp/unplug.tmp.mjs`）：E1(a) registry 不传 options；(b) Gameplay 传空 mods；(c) 改 0.3 / 0.4 / 0.375 常量；E1b 去掉 catchFruitOnPlate 门。

import { test, expect, type TestInfo } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import {
  CATCH,
  OSU,
  TAIKO,
  beginPlay,
  catchMap,
  catchPreemptMs,
  expectCatchHd,
  expectOsuHdCircle,
  expectOsuHdSliderBody,
  expectOsuHdTick,
  expectTaikoHd,
  findObject,
  osuMap,
  osuPreemptMs,
  readAt,
  readCatchPlate,
  stageBox,
  taikoMap,
  taikoTimeRangeMs,
  type TaikoVisibilitySnapshot,
  type VisibilitySnapshot,
} from './helpers/visibility22h4'

/** 钩子读到的 alpha 与预测的容差：同一个 `trackTimeMs` 的同一条曲线，只剩浮点误差。 */
const ALPHA_TOL = 1e-4
/** taiko：预测只依赖 preempt 公式与钩子回报的 trackTimeMs（和 pixi 的 float 存储），取 1e-3。 */
const TAIKO_ALPHA_TOL = 1e-3
/** taiko HD 夹具的官方 Multiplier：`taikoMap` 的 SM 1.4（mapText 默认）、拍长 500、全程 SV 1 ⇒ SM × SV × 1000 / 拍长 = 2.8（`MultiplierControlPoint.cs:24`）。 */
const TAIKO_MULTIPLIER = (1.4 * 1 * 1000) / 500
/** 两条 taiko HD 用例共用的读数时刻（按 preempt 算，不写死）：a 在第一个物件（S=12000）的轨道上（测速用）；b、c 在 S=13000、S=21000 的淡出 20% 处，二者都在场。 */
function taikoReadTimes(pre: number): { a: number; b: number; c: number } {
  const fadeAt = (S: number): number => Math.round(S - pre + 0.2 * 0.375 * pre)
  return { a: Math.round(TAIKO.firstMs - 0.6 * pre), b: fadeAt(13000), c: fadeAt(21000) }
}

interface Row {
  readonly label: string
  readonly requestedMs: number
  readonly trackTimeMs: number
  readonly want: number
  readonly got: number | null
  readonly note?: string
}

/** 物件的有效 alpha：不可见算 0；缺席只有在预测为 0 时才被接受（返回 0），否则返回 null。 */
function effectiveAlpha(snap: VisibilitySnapshot, kind: string, time: number, want: number): number | null {
  const o = findObject(snap, kind, time)
  if (!o) return want === 0 ? 0 : null
  return o.visible ? o.alpha : 0
}

function judge(bad: string[], rows: Row[], row: Row, tol: number): void {
  rows.push(row)
  if (row.got === null) {
    bad.push(`${row.label}：t=${row.trackTimeMs} 时钩子里没有这个物件，预测 alpha=${row.want}`)
    return
  }
  if (Math.abs(row.got - row.want) > tol) bad.push(`${row.label}：t=${row.trackTimeMs} 的 alpha 应为 ${row.want}，实际 ${row.got}（差 ${row.got - row.want}，容差 ${tol}）`)
}

function record(testInfo: TestInfo, type: string, rows: readonly Row[], extra: Record<string, unknown> = {}): void {
  testInfo.annotations.push({ type, description: JSON.stringify({ ...extra, rows }) })
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// E1：osu!
// ───────────────────────────────────────────────────────────────────────────────────────────

test('E1 osu! HD：圆圈、滑条头、滑条本体、tick 的 alpha 随时间按官方曲线下降；第一个物件保留 approach circle', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  const m = osuMap(-22401)
  await beginPlay(page, m.osz, m.name, ['hd'])
  const P = osuPreemptMs(OSU.ar)
  const bad: string[] = []
  const rows: Row[] = []

  // 读数 1：第一个物件（S=12000，增强可见）：HD 曲线照常，approach circle 保留。
  {
    const snap = await readAt(page, 11700)
    expect(snap.hidden, '钩子回报 hidden 应为真（HD 真的传进了渲染器）').toBe(true)
    const S = OSU.firstMs
    const want = expectOsuHdCircle(snap.trackTimeMs, S, P)
    const got = effectiveAlpha(snap, 'circle', S, want)
    judge(bad, rows, { label: '第一个圆 S=12000', requestedMs: 11700, trackTimeMs: snap.trackTimeMs, want, got }, ALPHA_TOL)
    const o = findObject(snap, 'circle', S)
    if (!o || o.approachVisible !== true) bad.push(`第一个物件应保留 approach circle（增强可见），t=${snap.trackTimeMs} 读到 approachVisible=${o?.approachVisible}`)
  }

  // 读数 2：第二个圆（S=13000）的淡入与淡出各段；非第一个物件不显示 approach circle。
  for (const t of [12460, 12520, 12580, 12610, 12700, 12760, 12800, 12900]) {
    const snap = await readAt(page, t)
    const S = 13000
    const want = expectOsuHdCircle(snap.trackTimeMs, S, P)
    const got = effectiveAlpha(snap, 'circle', S, want)
    judge(bad, rows, { label: `圆 S=13000`, requestedMs: t, trackTimeMs: snap.trackTimeMs, want, got }, ALPHA_TOL)
    const o = findObject(snap, 'circle', S)
    if (o && o.approachVisible === true) bad.push(`圆 S=13000 在 t=${snap.trackTimeMs} 不应显示 approach circle（HD 非第一个物件）`)
  }

  // 读数 3：第三个圆（S=21000），再取四个点。
  for (const t of [20480, 20600, 20700, 20780]) {
    const snap = await readAt(page, t)
    const S = 21000
    const want = expectOsuHdCircle(snap.trackTimeMs, S, P)
    judge(bad, rows, { label: `圆 S=21000`, requestedMs: t, trackTimeMs: snap.trackTimeMs, want, got: effectiveAlpha(snap, 'circle', S, want) }, ALPHA_TOL)
  }

  // 读数 4：滑条（S=23000，终点 24000，一个 tick 在 23500）：头、本体、tick。
  const S = OSU.sliderMs
  const E = OSU.sliderEndMs
  const T = OSU.sliderTickMs
  for (const t of [22700, 22780, 22900, 23000, 23100, 23300, 23450]) {
    const snap = await readAt(page, t)
    const tt = snap.trackTimeMs
    const wantHead = expectOsuHdCircle(tt, S, P)
    judge(bad, rows, { label: '滑条头 S=23000', requestedMs: t, trackTimeMs: tt, want: wantHead, got: effectiveAlpha(snap, 'sliderHead', S, wantHead) }, ALPHA_TOL)
    const wantBody = expectOsuHdSliderBody(tt, S, P, E)
    judge(bad, rows, { label: '滑条本体 S=23000', requestedMs: t, trackTimeMs: tt, want: wantBody, got: effectiveAlpha(snap, 'slider', S, wantBody) }, ALPHA_TOL)
    const body = findObject(snap, 'slider', S)
    if (tt < T && body?.tickAlphas) {
      if (body.tickAlphas.length !== 1) bad.push(`滑条 S=23000 应恰有 1 个未判定 tick（夹具：SV 1.4、tick 速率 1、长 280 px），t=${tt} 读到 ${body.tickAlphas.length} 个`)
      else {
        const wantTick = expectOsuHdTick(tt, T, S, P).alpha
        judge(bad, rows, { label: 'tick T=23500', requestedMs: t, trackTimeMs: tt, want: wantTick, got: body.tickAlphas[0]! }, ALPHA_TOL)
      }
    }
  }

  record(testInfo, '22h4-e1-osu', rows, { P })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E1 osu! nomod 对照：同一批读数时刻，圆圈 alpha 已满（1）、approach circle 在场——下降来自 HD', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  const m = osuMap(-22411)
  await beginPlay(page, m.osz, m.name, [])
  const bad: string[] = []
  // 非 HD 的淡入走 `fadeInMs` = 400·min(1, P/450) = 400：S=13000 在 12800 之后恒为 1；HD 在 12820 之后为 0。
  for (const t of [12900, 12960]) {
    const snap = await readAt(page, t)
    expect(snap.hidden, 'nomod：hidden 应为假').toBe(false)
    const o = findObject(snap, 'circle', 13000)
    if (!o) bad.push(`nomod t=${snap.trackTimeMs}：S=13000 的圆应在场`)
    else {
      if (Math.abs(o.alpha - 1) > ALPHA_TOL) bad.push(`nomod t=${snap.trackTimeMs}：S=13000 的圆 alpha 应为 1，实际 ${o.alpha}`)
      if (o.approachVisible !== true) bad.push(`nomod t=${snap.trackTimeMs}：S=13000 的圆应显示 approach circle`)
    }
  }
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E1：taiko
// ───────────────────────────────────────────────────────────────────────────────────────────

test('E1 taiko HD：自 S−preempt 起淡出、时长 0.375·preempt；第一个物件不淡出', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  const m = taikoMap(-22402)
  await beginPlay(page, m.osz, m.name, ['hd'])
  const bad: string[] = []
  const rows: Row[] = []

  // 读数时刻按官方 preempt 算（见 `taikoReadTimes`），不写死。
  const stage = await stageBox(page)
  const preempt = taikoTimeRangeMs(stage.width, stage.height) / TAIKO_MULTIPLIER
  const times = taikoReadTimes(preempt)
  // 诊断：第一个物件（不淡出，一直可读）在两个已知时刻的位置，量出它的屏上速度与「轨道右缘到判定线」的走时；只记录，不进断言。
  const a = await readAt<TaikoVisibilitySnapshot>(page, times.a)
  const b = await readAt<TaikoVisibilitySnapshot>(page, times.b)
  expect(a.hidden, '钩子回报 hidden 应为真').toBe(true)
  const oa = findObject(a, 'hit', TAIKO.firstMs)
  const ob = findObject(b, 'hit', TAIKO.firstMs)
  expect(oa && ob, `第一个物件应在 t=${a.trackTimeMs} 与 t=${b.trackTimeMs} 都在场`).toBeTruthy()
  const speed = (oa!.x - ob!.x) / (b.trackTimeMs - a.trackTimeMs) // px/ms，物件向左走
  const trackWidth = b.trackRightEdgePx - b.hitTargetX
  expect(speed, '物件应向判定线运动').toBeGreaterThan(0)
  const edgeTravelMs = trackWidth / speed // 诊断：右缘到判定线的走时，应等于 preempt（= timeRange / Multiplier）

  // 读数 1：第一个物件 alpha 恒 1（增强可见）；第二个物件（S=13000）在 times.b（淡出 20% 处）的预测值由公式给。
  const first = effectiveAlpha(b, 'hit', TAIKO.firstMs, 1)
  judge(bad, rows, { label: '第一个物件 S=12000', requestedMs: times.b, trackTimeMs: b.trackTimeMs, want: 1, got: first }, 1e-9)
  const wantSecond = expectTaikoHd(b.trackTimeMs, 13000, preempt)
  judge(bad, rows, { label: '第二个物件 S=13000', requestedMs: times.b, trackTimeMs: b.trackTimeMs, want: wantSecond, got: effectiveAlpha(b, 'hit', 13000, wantSecond) }, TAIKO_ALPHA_TOL)

  // 读数 2：S=21000、S=23000 各取 4 点：淡出区间 [S−preempt, S−preempt+0.375·preempt] 的 10% / 40% / 70% / 95%。升序。
  for (const S of [21000, 23000] as const) {
    for (const f of [0.1, 0.4, 0.7, 0.95]) {
      const t = Math.round(S - preempt + f * 0.375 * preempt)
      const snap = await readAt<TaikoVisibilitySnapshot>(page, t)
      const want = expectTaikoHd(snap.trackTimeMs, S, preempt)
      judge(bad, rows, { label: `物件 S=${S}（淡出 ${Math.round(f * 100)}%）`, requestedMs: t, trackTimeMs: snap.trackTimeMs, want, got: effectiveAlpha(snap, 'hit', S, want) }, TAIKO_ALPHA_TOL)
    }
  }

  record(testInfo, '22h4-e1-taiko', rows, { preemptMs: preempt, edgeTravelMs, speedPxPerMs: speed, hitTargetX: b.hitTargetX, trackRightEdgePx: b.trackRightEdgePx, stage })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E1 taiko nomod 对照：同样的读数时刻物件 alpha 恒为 1', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  const m = taikoMap(-22412)
  await beginPlay(page, m.osz, m.name, [])
  const bad: string[] = []
  // 读数时刻与 HD 用例同一套（`taikoReadTimes`）：times.c 在 S=21000 的淡出 20% 处，HD 时 alpha < 1；nomod 必须是 1。
  const stage = await stageBox(page)
  const times = taikoReadTimes(taikoTimeRangeMs(stage.width, stage.height) / TAIKO_MULTIPLIER)
  for (const [t, target] of [
    [times.b, 13000],
    [times.c, 21000],
  ] as const) {
    const snap = await readAt(page, t)
    expect(snap.hidden, 'nomod：hidden 应为假').toBe(false)
    const o = findObject(snap, 'hit', target)
    if (!o) bad.push(`nomod t=${snap.trackTimeMs}：S=${target} 的物件应在场`)
    else if (Math.abs(o.alpha - 1) > ALPHA_TOL) bad.push(`nomod t=${snap.trackTimeMs}：S=${target} 的 alpha 应为 1，实际 ${o.alpha}`)
  }
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E1：catch；E1b：盘上不堆叠
// ───────────────────────────────────────────────────────────────────────────────────────────

test('E1 catch HD：自 S−0.6P 起淡出、时长 0.16P（P = AR 9 的 preempt）', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  const m = catchMap(-22403)
  await beginPlay(page, m.osz, m.name, ['hd'])
  const P = catchPreemptMs(CATCH.ar)
  const bad: string[] = []
  const rows: Row[] = []
  // (请求时刻, 物件 S)：淡出区间 [S−0.6P, S−0.44P] = [S−360, S−264]。升序。
  const probes: readonly (readonly [number, number])[] = [
    [20500, 21000], // 淡出之前：1
    [20664, 21000], // 25%
    [21688, 22000], // 50%
    [22712, 23000], // 75%
    [23740, 24000], // 淡出之后：0
  ]
  for (const [t, S] of probes) {
    const snap = await readAt(page, t)
    expect(snap.hidden, '钩子回报 hidden 应为真').toBe(true)
    const want = expectCatchHd(snap.trackTimeMs, S, P)
    judge(bad, rows, { label: `果实 S=${S}`, requestedMs: t, trackTimeMs: snap.trackTimeMs, want, got: effectiveAlpha(snap, 'fruit', S, want) }, ALPHA_TOL)
  }
  record(testInfo, '22h4-e1-catch', rows, { P })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E1 catch nomod 对照：同样的读数时刻果实 alpha 恒为 1', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  const m = catchMap(-22413)
  await beginPlay(page, m.osz, m.name, [])
  const bad: string[] = []
  for (const [t, S] of [
    [20664, 21000],
    [21688, 22000],
  ] as const) {
    const snap = await readAt(page, t)
    expect(snap.hidden, 'nomod：hidden 应为假').toBe(false)
    const o = findObject(snap, 'fruit', S)
    if (!o) bad.push(`nomod t=${snap.trackTimeMs}：S=${S} 的果实应在场`)
    else if (Math.abs(o.alpha - 1) > ALPHA_TOL) bad.push(`nomod t=${snap.trackTimeMs}：S=${S} 的 alpha 应为 1，实际 ${o.alpha}`)
  }
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

/**
 * E1b：12000 与 12400 两颗果实是同一连击组、都在接盘 x=256 被接住；12800 是组尾（接住时清盘）。t=12600 时盘上应有 2 颗（nomod）/ 0 颗（HD），
 * 12400 的打击发光（窗口 400 ms，12400 → 12800）此刻仍在——HD 只去掉盘上的堆叠，不去掉发光。
 */
test('E1b catch HD：盘上没有堆叠，打击发光仍在', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  const m = catchMap(-22404)
  await beginPlay(page, m.osz, m.name, ['hd'])
  const hd = await readAt(page, 12600)
  const plate = await readCatchPlate(page)
  testInfo.annotations.push({ type: '22h4-e1b-hd', description: JSON.stringify({ trackTimeMs: hd.trackTimeMs, plate: plate.plate, hitLighting: plate.hitLighting }) })
  expect(plate.plate, `HD t=${hd.trackTimeMs}：盘上应没有堆叠的果实`).toEqual([])
  expect(plate.hitLighting.length, `HD t=${hd.trackTimeMs}：打击发光应仍在（接住 12400 的那一颗，窗口 400 ms）`).toBeGreaterThanOrEqual(1)
  expect(
    plate.hitLighting.some((e) => Math.abs(e.startTimeMs - 12400) <= 20),
    '其中应有 12400 附近（±20 ms，判定检测步长 1000/60 ms）起的那一条',
  ).toBe(true)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E1b catch nomod 对照：盘上有堆叠（HD 对照的前提：同一时刻、同一夹具，接住的果实会留在盘上）', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  const m = catchMap(-22414)
  await beginPlay(page, m.osz, m.name, [])
  const no = await readAt(page, 12600)
  const plate = await readCatchPlate(page)
  testInfo.annotations.push({ type: '22h4-e1b-nomod', description: JSON.stringify({ trackTimeMs: no.trackTimeMs, plate: plate.plate, hitLighting: plate.hitLighting }) })
  expect(plate.plate.length, `nomod t=${no.trackTimeMs}：盘上应有堆叠（12000、12400 两颗）`).toBeGreaterThanOrEqual(1)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
