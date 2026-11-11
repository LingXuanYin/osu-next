// 22h-4：E3（mania 遮罩：CO 默认 0.5、HD 随连击与休息的覆盖量、FI 的方向）与 E3b（遮罩区内 / 区外音符的真实像素）。
//
// 契约（票面「裁定」第 1、7 条；设计报告 §4.2 E3、E3b；官方 `PlayfieldCoveringWrapper.cs`、`ManiaModHidden.cs:26-65,94-103`、`ManiaModFadeIn.cs`、`ManiaModCover.cs`）：
//   * HD / FI：覆盖量 = `min(400, 160 + 0.5·combo) / 768`，休息时段为 0；`GetHeight` 把它换成占容器高度的比例 `覆盖量 × 768 / |768 − hitPosition|`；
//     HD 向 `AgainstScroll`（实心贴判定线侧）展开，FI 向 `AlongScroll`（实心贴出生侧）；
//   * CO：覆盖量 = 设置值（默认 0.5，范围 [0.2, 0.8]，本 spec 只覆盖默认），方向默认 `AlongScroll`；`GetHeight` 恒等；
//   * 渐变段高度 = 容器高度的 0.25，紧贴实心段外侧，渐变 alpha 在覆盖量 > 0 时为 1、否则为 0（阻尼 25 ms 半衰，seek 之后收敛）；
//   * 容器 = 本仓的音符路径 `[scrollTopPx, scrollTopPx + scrollLengthPx]`（票面裁定第 7 条接受的对应，不是像素等价）。
//
// 测量（19g 仪器不变式）：
//   * 几何读钩子 `__owVisibility().cover`（遮罩精灵的真实 y 与纵向缩放换算出的渐变上 / 下边、实心边）；预测用 `helpers/visibility22h4.ts` 与本文件自己的公式，
//     不 import 产品里的计算函数；`hitPosition` 取官方回落值 `Stage.HIT_TARGET_POSITION` = 110（`ManiaModHidden.cs:97`，内置外观没有皮肤的 HitPosition；判定线 = 钩子的 `scrollTopPx + scrollLengthPx`）；
//   * 音符位置（钩子 `objects[].y`）按判定线与滚动长度换算成「距判定线占路径的比例」，用来把遮罩区与音符的真实位置对上；
//     夹具把 4 个音符放在距判定线 `S − t = 75 / 150 / 1200 / 1350` ms 处；默认滚动窗口 20b 起读设置（速度 8；内置外观 20j 起判定线位置取官方回落 110）：11485 / 8 × 658 / 643.2 = 1468.659 ms，
//     所以名义占路径 0.051 / 0.102 / 0.817 / 0.919（20b 之前窗口写死 1500 ms，是 0.05 / 0.10 / 0.80 / 0.90）；读数用钩子量到的比例、不用这几个名义值；
//     量到的比例与名义值差 > 0.01 时前提不成立，报出来而不是照名义值断言；
//   * 像素（E3b）：对 WebGL 默认帧缓冲 `readPixels`，不含 DOM HUD。音符视觉中心点的颜色对「同一列、离音符 126 个逻辑单位之外的一行（这一行没有音符）」的颜色：
//     内置外观（20j，Argon）每列有自己的列背景色，所以参照取同一列的另一行，不再取另一列；音符锚在时刻所在的底边上、高 42，钩子的 y 是底边，中心 = y 往上 21 个逻辑单位。
//     完全被遮住的音符应与参照一致（逐通道和 ≤ 12），完全在遮罩外的音符应与参照明显不同（逐通道和 ≥ 60）；渐变段内的音符不断言。
//     可见音符与参照的差本身是读回有效的对照（读回全 0 时可见音符与参照无差，会红）；
//   * 全部在暂停态 seek 后读，读数时刻升序。
//
// 拔线（第二段做）：去掉 setMask → E3b 里被遮住的音符仍是音符色；改方向 → 位置断言；改 160 / 400 / 0.5 常量 → 数值断言；去掉 CO / FI 的 mask 构造 → `cover` 为 null。

import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import {
  DENSE,
  MANIA,
  MANIA_KEY_CODES,
  beginPlay,
  denseTimes,
  gameScale,
  maniaDenseMap,
  maniaMap,
  readAt,
  readGlPixels,
  stageBox,
  stepThrough,
  type Stage,
  type Step,
  type VisibilitySnapshot,
} from './helpers/visibility22h4'

type Kind = 'hd' | 'fi' | 'co'
const DIRECTION: Record<Kind, 'against' | 'along'> = { hd: 'against', fi: 'along', co: 'along' }
const CO_COVERAGE = 0.5
const GEOM_TOL_PX = 0.5
const COVERAGE_TOL = 1e-6
/** 渐变段高度占容器高度的比例（`PlayfieldCoveringWrapper.cs:82`，`Height = 0.25f`）。 */
const GRADIENT_FRACTION = 0.25

interface Expected {
  readonly coverageRel: number
  readonly gradientAlpha: number
  /** 实心段占路径长度的比例。 */
  readonly filledFraction: number
}

/**
 * HD / FI 的 `GetHeight` 取的 `hitPosition`（官方 `ManiaModHidden.cs:97`：可用高度 = |768 − (皮肤的 HitPosition ?? `Stage.HIT_TARGET_POSITION`)|）。
 * 内置外观（20j，Argon）没有皮肤的 HitPosition，取 `Stage.HIT_TARGET_POSITION` = 110——它量的是判定线到舞台内容框底边的距离，不是到 768 画布底边的距离
 * （判定线在 768 − 30 − 110 = 628，20j 之前是 768 − 150 = 618，那时这个值只能由判定线像素反推出 150）。
 */
const HIT_TARGET_POSITION = 110

/** HD / FI / CO 此刻的预测（`ManiaModHidden.cs:26-30,60-65,94-103`，`PlayfieldCoveringWrapper.cs`）。 */
function expected(kind: Kind, combo: number, isBreak: boolean, hitPos: number): Expected {
  if (kind === 'co') return { coverageRel: CO_COVERAGE, gradientAlpha: 1, filledFraction: CO_COVERAGE }
  const coverageRel = isBreak ? 0 : Math.min(400, 160 + combo * 0.5) / 768
  const avail = Math.abs(768 - hitPos)
  const filledFraction = avail === 0 ? coverageRel : (coverageRel * 768) / avail
  return { coverageRel, gradientAlpha: coverageRel > 0 ? 1 : 0, filledFraction }
}

function checkCover(bad: string[], kind: Kind, label: string, snap: VisibilitySnapshot, stage: Stage, combo: number, isBreak: boolean): { hitLinePx: number; topPx: number; lengthPx: number; filledFraction: number } | null {
  const c = snap.cover
  if (!c) {
    bad.push(`${kind} ${label}：钩子 cover 为 null（遮罩没有构造）`)
    return null
  }
  const lengthPx = c.scrollLengthPx
  const topPx = c.scrollTopPx
  const hitLinePx = topPx + lengthPx
  const want = expected(kind, combo, isBreak, HIT_TARGET_POSITION)
  const filledPx = want.filledFraction * lengthPx
  const gradPx = GRADIENT_FRACTION * lengthPx
  if (!c.mounted) bad.push(`${kind} ${label}：遮罩应挂在音符层上（mounted）`)
  if (c.direction !== DIRECTION[kind]) bad.push(`${kind} ${label}：方向应为 ${DIRECTION[kind]}，实际 ${c.direction}`)
  if (Math.abs(c.coverage - want.coverageRel) > COVERAGE_TOL) bad.push(`${kind} ${label}：t=${snap.trackTimeMs} 的覆盖量应为 ${want.coverageRel}（combo ${combo}${isBreak ? '，休息' : ''}），实际 ${c.coverage}`)
  if (Math.abs(c.gradientAlpha - want.gradientAlpha) > COVERAGE_TOL) bad.push(`${kind} ${label}：渐变 alpha 应为 ${want.gradientAlpha}，实际 ${c.gradientAlpha}`)
  // 实心边：along 在 top + filledPx（渐变上边），against 在判定线 − filledPx（渐变下边）。
  const wantEdge = DIRECTION[kind] === 'along' ? topPx + filledPx : hitLinePx - filledPx
  if (Math.abs(c.filledEdgePx - wantEdge) > GEOM_TOL_PX) bad.push(`${kind} ${label}：实心段边缘应在 ${wantEdge} px（占路径 ${want.filledFraction}，路径 [${topPx}, ${hitLinePx}]），实际 ${c.filledEdgePx}（差 ${c.filledEdgePx - wantEdge}）`)
  if (Math.abs(c.gradientBottomPx - c.gradientTopPx - gradPx) > GEOM_TOL_PX) bad.push(`${kind} ${label}：渐变段高度应为 ${gradPx} px（路径的 0.25），实际 ${c.gradientBottomPx - c.gradientTopPx}`)
  const wantGradEdge = DIRECTION[kind] === 'along' ? c.gradientTopPx : c.gradientBottomPx
  if (Math.abs(wantGradEdge - c.filledEdgePx) > GEOM_TOL_PX) bad.push(`${kind} ${label}：渐变段应紧贴实心段（${DIRECTION[kind] === 'along' ? '上边' : '下边'} ${wantGradEdge} 对实心边 ${c.filledEdgePx}）`)
  return { hitLinePx, topPx, lengthPx, filledFraction: want.filledFraction }
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// E3 + E3b：CO / HD / FI 各一局（静态夹具）
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 钩子里按列取一个音符（时间对得上的那个）。 */
function tapAt(snap: VisibilitySnapshot, column: number, time: number) {
  return snap.objects.find((o) => o.kind === 'tap' && o.column === column && o.time === time)
}

/** 默认滚动窗口（20b 起读设置）：速度 8 → 11485 / 8，乘 (768 − 判定线位置 110) / (768 − 124.8) = 658 / 643.2（官方 `DrawableManiaRuleset.cs:168-176`、`:183`；内置外观判定线位置取 `Stage.HIT_TARGET_POSITION` = 110），手算写死。 */
const DEFAULT_WINDOW_MS = (11485 / 8) * (658 / 643.2)

/** 内置外观（20j，Argon）音符高 42 个逻辑单位（`ArgonNotePiece`）。 */
const NOTE_HEIGHT_LOGICAL = 42

/** 参照点的纵坐标（舞台内像素）：同一列、离音符中心 ≥ 126 个逻辑单位、落在 [60, 560]（舞台内容框之内，判定条与键区之上）里的一行——列背景纵向均匀，这一行没有音符。 */
function refYFor(stage: Stage, centreY: number): number {
  const gs = gameScale(stage)
  const offY = (stage.height - 768 * gs) / 2
  const logical = (centreY - offY) / gs
  const pick = logical - 126 >= 60 ? logical - 126 : logical + 126
  return offY + pick * gs
}

interface PlacedNote {
  readonly column: number
  readonly time: number
  readonly x: number
  readonly y: number
  /** 夹具名义值（`(S − t) / 默认滚动窗口`），只用来核对前提。 */
  readonly nominal: number
}

/** 遮罩对「距判定线 r」处音符的覆盖：covered = 完全被实心段盖住（含音符自身的半高），clear = 完全在遮罩外，其余在渐变段（不断言）。 */
function coverClass(kind: Kind, filledFraction: number, r: number, halfNoteFraction: number): 'covered' | 'clear' | 'gradient' {
  // 沿路径量：against 从判定线起算（距离 = r），along 从出生侧起算（距离 = 1 − r）。
  const d = DIRECTION[kind] === 'against' ? r : 1 - r
  const lo = d - halfNoteFraction
  const hi = d + halfNoteFraction
  if (hi <= filledFraction) return 'covered'
  if (lo >= filledFraction + GRADIENT_FRACTION) return 'clear'
  return 'gradient'
}

/** t = 40000：四个音符在路径的 0.05 / 0.10 / 0.80 / 0.90；读遮罩几何（combo 0）与音符中心点的真实像素。 */
async function readPlacement(page: Page, stage: Stage, kind: Kind, bad: string[], testInfo: TestInfo): Promise<void> {
  const snap = await readAt(page, MANIA.placementReadMs)
  const placed: PlacedNote[] = []
  for (const [column, off] of MANIA.placement) {
    const o = tapAt(snap, column, MANIA.placementReadMs + off)
    if (!o) bad.push(`前提不成立：t=${snap.trackTimeMs} 时 列 ${column} 的音符（S=${MANIA.placementReadMs + off}）不在钩子里`)
    else placed.push({ column, time: o.time, x: o.x, y: o.y, nominal: off / DEFAULT_WINDOW_MS })
  }
  if (placed.length !== MANIA.placement.length) return
  const filled = checkCover(bad, kind, `t=${MANIA.placementReadMs}（combo 0）`, snap, stage, 0, false)
  const cover = snap.cover
  if (!filled || !cover) return
  const L = cover.scrollLengthPx
  const hitLinePx = cover.scrollTopPx + L
  const rOf = (p: PlacedNote): number => (hitLinePx - p.y) / L
  for (const p of placed) {
    if (Math.abs(rOf(p) - p.nominal) > 0.01) bad.push(`前提不成立：列 ${p.column} 的音符距判定线应占路径 ${p.nominal}（S−t 与 ${DEFAULT_WINDOW_MS.toFixed(1)} ms 窗口），钩子量到 ${rOf(p)}；夹具与滚动窗口不再对应，像素断言不可信`)
  }

  // 像素：音符中心点 vs 同一行、另一列的颜色。
  const halfNotePx = (NOTE_HEIGHT_LOGICAL * gameScale(stage)) / 2 // 音符半高（像素）
  const halfNote = halfNotePx / L // 音符半高占路径的比例（只用来留余量，不是被测量）
  const margin = halfNote + 0.01
  const pts: [number, number][] = []
  for (const p of placed) pts.push([stage.left + p.x, stage.top + p.y - halfNotePx], [stage.left + p.x, stage.top + refYFor(stage, p.y - halfNotePx)])
  const px = await readGlPixels(page, pts)
  const rows: unknown[] = []
  placed.forEach((p, i) => {
    const note = px[2 * i]
    const ref = px[2 * i + 1]
    if (!note || !ref) {
      bad.push(`列 ${p.column}：读不到 WebGL 像素`)
      return
    }
    const r = rOf(p) + halfNote // 音符视觉中心距判定线占路径的比例
    const diff = Math.abs(note[0] - ref[0]) + Math.abs(note[1] - ref[1]) + Math.abs(note[2] - ref[2])
    const cls = coverClass(kind, filled.filledFraction, r, margin)
    rows.push({ column: p.column, r, cls, note, ref, diff })
    if (cls === 'covered' && diff > 12) bad.push(`列 ${p.column} 的音符（距判定线 ${r.toFixed(3)}）应被 ${kind} 完全遮住（像素与参照一致），实际音符 ${note} 对参照 ${ref}，差 ${diff}`)
    if (cls === 'clear' && diff < 60) bad.push(`列 ${p.column} 的音符（距判定线 ${r.toFixed(3)}）应在遮罩外、与参照明显不同，实际音符 ${note} 对参照 ${ref}，差 ${diff}`)
  })
  const coveredCount = rows.filter((row) => (row as { cls: string }).cls === 'covered').length
  const clearCount = rows.filter((row) => (row as { cls: string }).cls === 'clear').length
  if (coveredCount < 2 || clearCount < 2) bad.push(`前提不成立：4 个音符里应有 ≥2 个完全被遮住、≥2 个完全在遮罩外，实际 ${coveredCount} / ${clearCount}（夹具的位置与覆盖量不再对应）`)
  testInfo.annotations.push({ type: `22h4-e3b-${kind}`, description: JSON.stringify({ trackTimeMs: snap.trackTimeMs, filledFraction: filled.filledFraction, rows }) })
}

for (const kind of ['co', 'hd', 'fi'] as const) {
  test(`E3 mania ${kind.toUpperCase()}：遮罩几何与覆盖量（combo 0、休息、休息后）+ E3b 遮罩内外音符的真实像素`, async ({ page }, testInfo) => {
    test.setTimeout(300_000)
    const errors = collectPageErrors(page)
    const m = maniaMap(-22451 - ['co', 'hd', 'fi'].indexOf(kind))
    await beginPlay(page, m.osz, m.name, [kind])
    const stage = await stageBox(page)
    const bad: string[] = []
    const rec: Record<string, unknown> = { kind, stage }

    // 三个读数时刻升序。夹具的前 4 个音符（12000–13500）全不按 ⇒ combo 恒为 0。游玩开始时刻 10000，休息 [15000, 20000]。
    for (const r of [
      { label: 't=14000 combo 0、非休息', t: 14000, isBreak: false },
      { label: 't=17000 休息', t: 17000, isBreak: true },
      { label: 't=25000 休息之后', t: 25000, isBreak: false },
    ] as const) {
      const snap = await readAt(page, r.t)
      expect(snap.hidden, kind === 'co' ? 'CO 不是 HD：hidden 应为假' : `${kind.toUpperCase()}：hidden 应为真`).toBe(kind !== 'co')
      // CO 的覆盖量是设置值，休息时段不为 0（官方 `ManiaModCover` 不读 break）。
      checkCover(bad, kind, r.label, snap, stage, 0, kind === 'co' ? false : r.isBreak)
      rec[r.label] = { trackTimeMs: snap.trackTimeMs, cover: snap.cover }
    }
    await readPlacement(page, stage, kind, bad, testInfo)
    testInfo.annotations.push({ type: `22h4-e3-${kind}`, description: JSON.stringify(rec) })
    expect(bad, bad.join('\n')).toEqual([])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

test('E3b mania nomod 对照：没有遮罩（cover 为 null），四个音符的像素都与同一列另一行明显不同', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  const m = maniaMap(-22455)
  await beginPlay(page, m.osz, m.name, [])
  const stage = await stageBox(page)
  const snap = await readAt(page, MANIA.placementReadMs)
  expect(snap.cover, 'nomod：不应有遮罩').toBeNull()
  const bad: string[] = []
  const notes = MANIA.placement.map(([column, off]) => ({ column, o: tapAt(snap, column, MANIA.placementReadMs + off) }))
  for (const n of notes) if (!n.o) bad.push(`前提不成立：列 ${n.column} 的音符不在钩子里`)
  if (bad.length === 0) {
    const pts: [number, number][] = []
    const halfNotePx = (NOTE_HEIGHT_LOGICAL * gameScale(stage)) / 2
    for (const n of notes) pts.push([stage.left + n.o!.x, stage.top + n.o!.y - halfNotePx], [stage.left + n.o!.x, stage.top + refYFor(stage, n.o!.y - halfNotePx)])
    const px = await readGlPixels(page, pts)
    const rows: unknown[] = []
    notes.forEach((n, i) => {
      const a = px[2 * i]
      const b = px[2 * i + 1]
      if (!a || !b) {
        bad.push(`列 ${n.column}：读不到 WebGL 像素`)
        return
      }
      const diff = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])
      rows.push({ column: n.column, note: a, ref: b, diff })
      if (diff < 60) bad.push(`nomod：列 ${n.column} 的音符像素 ${a} 与参照 ${b} 应明显不同（差 ${diff}），读回或参照点无效`)
    })
    testInfo.annotations.push({ type: '22h4-e3b-nomod', description: JSON.stringify({ trackTimeMs: snap.trackTimeMs, rows }) })
  }
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E3：HD 的覆盖量随连击（密集夹具 + 脚本按键）
// ───────────────────────────────────────────────────────────────────────────────────────────

test('E3 mania HD：覆盖量随连击从 160 增到 400（combo 100 / 200 / 260 的实心段边缘）', async ({ page }, testInfo) => {
  test.setTimeout(420_000)
  const errors = collectPageErrors(page)
  const m = maniaDenseMap(-22456)
  await beginPlay(page, m.osz, m.name, ['hd'], false) // 不暂停：暂停态下按键不进 ruleset
  const stage = await stageBox(page)
  const times = denseTimes()
  const points = [100, 200, 260] as const
  const steps: Step[] = []
  const order: number[] = []
  for (let i = 0; i < times.length; i++) {
    const count = i + 1
    const isReading = (points as readonly number[]).includes(count)
    const column = i % 4
    steps.push({ timeMs: times[i]!, action: { kind: 'key', code: MANIA_KEY_CODES[column]!, key: ['d', 'f', 'j', 'k'][column]! }, read: isReading })
    if (isReading) order.push(count)
    if (count === points[points.length - 1]) break
  }
  const { readings, maxAbsOvershootMs } = await stepThrough(page, steps)
  const bad: string[] = []
  if (!(maxAbsOvershootMs <= DENSE.stepMs / 3)) bad.push(`仪器无效：派发时刻与名义时刻最大相差 ${maxAbsOvershootMs} ms（上限 ${DENSE.stepMs / 3} ms）`)
  expect(readings.length).toBe(order.length)
  const rows: unknown[] = []
  readings.forEach((r, i) => {
    const count = order[i]!
    rows.push({ count, combo: r.combo, trackTimeMs: r.trackTimeMs, cover: r.cover })
    if (r.combo !== count) {
      bad.push(`前提不成立：第 ${count} 个音符之后 ruleset 的连击应为 ${count}，实际 ${r.combo}（有漏判或多判）`)
      return
    }
    const c = r.cover
    if (!c) {
      bad.push(`连击 ${count}：钩子 cover 为 null`)
      return
    }
    const hitLinePx = c.scrollTopPx + c.scrollLengthPx
    const want = expected('hd', count, false, HIT_TARGET_POSITION)
    const wantEdge = hitLinePx - want.filledFraction * c.scrollLengthPx
    if (Math.abs(c.coverage - want.coverageRel) > COVERAGE_TOL) bad.push(`连击 ${count}：覆盖量应为 ${want.coverageRel}（min(400, 160 + 0.5·${count}) / 768），实际 ${c.coverage}`)
    if (Math.abs(c.filledEdgePx - wantEdge) > GEOM_TOL_PX) bad.push(`连击 ${count}：HD 实心段边缘应在 ${wantEdge} px（占路径 ${want.filledFraction}），实际 ${c.filledEdgePx}（差 ${c.filledEdgePx - wantEdge}）`)
  })
  testInfo.annotations.push({ type: '22h4-e3-hd-combo', description: JSON.stringify({ stage, maxAbsOvershootMs, rows }) })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
