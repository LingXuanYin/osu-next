// 22h-4：E2（四模式 FL：光斑形状与半径、休息 ×2.5）、E2b（FL 随连击缩放的 100 / 200 阈值）、E2c（osu! FL 的初始位置、跟随滞后、滑条跟踪变暗与多条滑条的 dim 取舍）。
//
// 契约（票面「裁定」第 1、2 条、「22h-4 回源核对」；设计报告 §4.2 E2、E2b、E2c；官方 `ModFlashlight.cs`、`OsuModFlashlight.cs` 与四个 `*ModFlashlight.cs`）：
//   * 光斑大小 = 默认尺寸 × (休息 ? 2.5 : 连击缩放)：osu! 125、taiko 200、catch 203.125（连击 ≥100 / ≥200：×0.885 / ×0.77）、mania 50（`ComboBasedSize` 默认关）；
//     osu! 与 taiko 的连击缩放是 ×0.8125 / ×0.625；
//   * 半径语义（票面裁定第 2 条，自写、未回源）：圆斑半径 = size × playfield 缩放，mania 光带总高 = size × gameScale；
//   * osu! 光斑：没有任何指针样本时在覆盖层左上角（官方 `Flashlight.FlashlightPosition` 初值 `(0,0)`，22h-4 回源改正）；第一个样本也从 (0,0) 起按公式走第一步，没有「首样本落位」（官方 `OnMouseMove` 对每个样本同一个公式，22h-4 第一段审查）；
//     每帧 `pos += (dest − pos)·Out(min(|帧间隔|, 120)/120)`，帧间隔是**游玩时间**（`trackTimeMs`）的帧间增量：随倍速缩放、暂停为 0（`FrameStabilityContainer.cs:104,134-139,195-205`）；
//     滑条已开始且被跟踪时 dim = 0.8；
//   * 多条滑条同时存活：每条滑条每帧写一次 dim，后写的覆盖先写的，官方的更新顺序是「开始更晚的先更新」，所以**开始最早**的那条说了算（22h-4 回源改正）。
//
// 测量（19g 仪器不变式）：
//   * 读钩子 `window.__owVisibility().flashlight` 里洞精灵 / dim 精灵的真实 Pixi 状态（`cx cy radiusPx dim`，`targetSizeUnits` 是驱动器的目标，只当对照）；
//     预测用 `helpers/visibility22h4.ts` 自己的公式，不 import 产品里的计算函数；
//   * E2：暂停态 seek，读数时刻升序（连击 0 → 休息中 → 休息后）。尺寸驱动器在 seek（|Δt| > 500 ms）时直接落在目标值，所以这三点读到的是稳态；
//   * E2b：夹具是 270 个物件（osu! 每 100 ms、catch 每 200 ms，读到第 212 个为止；多出来的让 E3 的 combo 260 读数不在最后一个物件上——官方 `BreakTracker.cs:66` 在 `ScoreProcessor.HasCompleted` 时算休息）；osu! 用脚本点击、catch 用被动接盘（接盘停在 x=256，果实都在 x=256）。
//     「每步 seek 到物件名义时刻再派发」的写法同 `playCirclesPreciselyUntilTimedIn`；连击读数点之间的 seek 跨度 > 500 ms，驱动器落在目标值（稳态），
//     连击恰为 99 / 100、199 / 200 的读数用 `targetSizeUnits` 读阈值本身（≥100 / ≥200 立即生效，不等 800 ms 的线性过渡）；
//     我没有用 `tests/24c-replay-fidelity.spec.ts` 的回放夹具：它只有一条滑条的单物件夹具，没有 ≥200 连击的回放（读过该文件）；
//   * E2c 的跟随用例用真实时间（暂停时指针事件不进 ruleset）：每个 rAF 在同一个同步调用里读钩子的 `trackTimeMs` 与洞心（两者属于同一次 render 之后的同一状态），
//     相邻两次读数之间洞心走过的比例有精确的上下界（见 `stepBand`），Δ = 0 时必须一动不动；帧间隔读 `trackTimeMs`，不读 rAF 时间戳，不注入时钟；
//     暂停用例：飞行途中用 Escape 暂停（页面任务里派发，延迟一帧），洞心冻在途中（墙钟的话会走完）；暂停期间再移动光标仍不动；点「继续」之后从原处继续；
//     dim 用例用向前 seek 把时刻精确落在滑条上。
//
// 拔线（第二段做）：E2 不传 options → 钩子为 null；改 combo 阈值 → E2b 的数值断言；拔掉 cursorPositionAt → E2c 阶段 1 的洞心不动；
// 首样本直接落位 → E2c 阶段 1 的「首步上界」；帧间隔改回墙钟 → E2c 暂停用例的冻结；dim 取舍改回「最后一条」→ E2c dim 用例的三处读数。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import {
  CATCH,
  DENSE,
  MANIA,
  OSU,
  OSU_FOLLOW,
  TIMELINE,
  beginPlay,
  catchDenseMap,
  catchDenseTimes,
  catchMap,
  denseTimes,
  expectFlSize,
  flRadiusPerUnitPx,
  maniaMap,
  osuDenseMap,
  osuFollowMap,
  osuMap,
  osuToCanvas,
  readAt,
  readVisibility,
  stageBox,
  stepThrough,
  taikoMap,
  type Mode,
  type Stage,
  type Step,
  type StepReading,
  type VisibilitySnapshot,
} from './helpers/visibility22h4'

/** 半径与目标尺寸的容差：同一份几何的两次读取，只剩浮点与纹素换算误差。 */
const RADIUS_TOL_PX = 0.05
const SIZE_TOL_UNITS = 1e-6

const FIXTURES: Record<Mode, (setId: number) => { osz: Buffer; name: string }> = {
  osu: osuMap,
  taiko: taikoMap,
  catch: catchMap,
  mania: maniaMap,
}
const SHAPE: Record<Mode, 'circle' | 'band'> = { osu: 'circle', taiko: 'circle', catch: 'circle', mania: 'band' }
const SET_IDS: Record<Mode, number> = { osu: -22421, taiko: -22422, catch: -22423, mania: -22424 }

function checkFl(bad: string[], mode: Mode, label: string, snap: VisibilitySnapshot, stage: Stage, combo: number, isBreak: boolean): void {
  const fl = snap.flashlight
  if (!fl) {
    bad.push(`${mode} ${label}：钩子 flashlight 为 null（FL 没有传进渲染器）`)
    return
  }
  const wantUnits = expectFlSize(mode, combo, isBreak)
  const wantRadius = wantUnits * flRadiusPerUnitPx(mode, stage)
  if (fl.shape !== SHAPE[mode]) bad.push(`${mode} ${label}：形状应为 ${SHAPE[mode]}，实际 ${fl.shape}`)
  if (Math.abs(fl.targetSizeUnits - wantUnits) > SIZE_TOL_UNITS) bad.push(`${mode} ${label}：t=${snap.trackTimeMs} 的目标尺寸应为 ${wantUnits}（默认 × ${isBreak ? '2.5（休息）' : '连击缩放'}），实际 ${fl.targetSizeUnits}`)
  if (Math.abs(fl.radiusPx - wantRadius) > RADIUS_TOL_PX) bad.push(`${mode} ${label}：t=${snap.trackTimeMs} 的半径应为 ${wantRadius} px（${wantUnits} 单位 × ${flRadiusPerUnitPx(mode, stage)}），实际 ${fl.radiusPx}（差 ${fl.radiusPx - wantRadius}）`)
  if (mode !== 'osu' && Math.abs(fl.dim) > 1e-9) bad.push(`${mode} ${label}：dim 应为 0，实际 ${fl.dim}`)
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// E2：四模式 FL 的形状、半径、休息 ×2.5
// ───────────────────────────────────────────────────────────────────────────────────────────

for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
  test(`E2 ${mode} FL：${SHAPE[mode] === 'circle' ? '圆斑' : '光带'}的半径 = 默认尺寸 × 单位；休息段 ×2.5；休息结束回到 ×1`, async ({ page }, testInfo) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    const m = FIXTURES[mode](SET_IDS[mode])
    await beginPlay(page, m.osz, m.name, ['fl'])
    const stage = await stageBox(page)
    const bad: string[] = []
    const rec: Record<string, unknown> = { mode, stage }

    // 三个读数时刻升序：连击 0、不在休息（游玩开始时刻 10000 之后、休息 [15000, 20000] 之前）→ 休息内部 → 休息之后。
    // catch 的连击在 14000 时是 3（接住 12000 / 12400 / 12800），在 25000 时是更大，但都 < 100，连击缩放仍是 ×1。
    const readings: readonly { label: string; t: number; isBreak: boolean }[] = [
      { label: '连击 < 100、非休息', t: 14000, isBreak: false },
      { label: '休息内部', t: 17000, isBreak: true },
      { label: '休息之后', t: 25000, isBreak: false },
    ]
    for (const r of readings) {
      const snap = await readAt(page, r.t)
      checkFl(bad, mode, r.label, snap, stage, 0, r.isBreak)
      rec[r.label] = { trackTimeMs: snap.trackTimeMs, flashlight: snap.flashlight }
      if (mode === 'mania' && snap.flashlight) {
        // 光带全宽、洞心在画布垂直中心（`ManiaModFlashlight.cs:51`，覆盖层中心）。
        if (Math.abs(snap.flashlight.cx - stage.width / 2) > 0.5) bad.push(`mania ${r.label}：光带水平中心应为 ${stage.width / 2}，实际 ${snap.flashlight.cx}`)
        if (Math.abs(snap.flashlight.cy - stage.height / 2) > 0.5) bad.push(`mania ${r.label}：光带垂直中心应为 ${stage.height / 2}，实际 ${snap.flashlight.cy}`)
        if (Math.abs(snap.flashlight.holeWidthPx - stage.width) > 0.5) bad.push(`mania ${r.label}：光带应横向铺满画布（宽 ${stage.width}），实际 ${snap.flashlight.holeWidthPx}`)
      }
    }
    testInfo.annotations.push({ type: `22h4-e2-${mode}`, description: JSON.stringify(rec) })
    expect(bad, bad.join('\n')).toEqual([])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

test('E2 nomod 对照：不开 FL 时钩子的 flashlight 为 null（osu!）', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  const m = osuMap(-22425)
  await beginPlay(page, m.osz, m.name, [])
  const snap = await readAt(page, 14000)
  expect(snap.flashlight, 'nomod：不应有 FL').toBeNull()
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E2b：FL 随连击缩放（≥100、≥200）
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 一个连击读数点：该点之前（含）已处理的物件个数 = 连击数（每个物件都命中 / 接住，没有漏）。 */
const COMBO_POINTS = [99, 100, 112, 199, 200, 212] as const
/** 连击恰在阈值上的读数点：尺寸在做 800 ms 线性过渡，读 `targetSizeUnits`（目标）与「半径已离开旧尺寸、尚未到新尺寸」。 */
const THRESHOLD_POINTS: ReadonlySet<number> = new Set([100, 200])

function buildComboSteps(mode: 'osu' | 'catch', stage: Stage): { steps: Step[]; order: number[] } {
  const times = mode === 'osu' ? denseTimes() : catchDenseTimes() // catch 间隔 200 ms：被动接住的果实要给读数的两个 rAF 留足余量
  const click = osuToCanvas(stage, 256, 192)
  const steps: Step[] = []
  const order: number[] = []
  for (let i = 0; i < DENSE.count; i++) {
    const count = i + 1
    const isReading = (COMBO_POINTS as readonly number[]).includes(count)
    const timeMs = mode === 'osu' ? times[i]! : times[i]! + 16 // catch：seek 过名义时刻才会被检测为接住，多走 16 ms（< 一步的 200 ms）
    steps.push({
      timeMs,
      action: mode === 'osu' ? { kind: 'click', clientX: stage.left + click.x, clientY: stage.top + click.y } : { kind: 'none' },
      read: isReading,
    })
    if (isReading) order.push(count)
    if (count === COMBO_POINTS[COMBO_POINTS.length - 1]) break
  }
  return { steps, order }
}

for (const mode of ['osu', 'catch'] as const) {
  test(`E2b ${mode} FL 连击阈值：连击 99 → 125/203.125 的 ×1，100 与 200 处各降一档（密集夹具 + ${mode === 'osu' ? '脚本点击' : '被动接盘'}）`, async ({ page }, testInfo) => {
    test.setTimeout(420_000)
    const errors = collectPageErrors(page)
    const m = mode === 'osu' ? osuDenseMap(-22431) : catchDenseMap(-22432)
    await beginPlay(page, m.osz, m.name, ['fl'], false) // 不暂停：暂停态下指针事件不进 ruleset
    const stage = await stageBox(page)
    const { steps, order } = buildComboSteps(mode, stage)
    const { readings, maxAbsOvershootMs } = await stepThrough(page, steps)
    const bad: string[] = []
    // 仪器有效性：派发时刻离名义时刻不超过一个物件间距的三分之一（33 ms）；超过则这次调度无效。
    if (!(maxAbsOvershootMs <= DENSE.stepMs / 3)) bad.push(`仪器无效：派发时刻与名义时刻最大相差 ${maxAbsOvershootMs} ms（上限 ${DENSE.stepMs / 3} ms）；这一轮读到的连击不能算数，重跑`)
    expect(readings.length, '读数点个数').toBe(order.length)
    const perUnit = flRadiusPerUnitPx(mode, stage)
    const rows: unknown[] = []
    let previousSettledUnits: number | null = null
    readings.forEach((r: StepReading, i) => {
      const count = order[i]!
      const wantUnits = expectFlSize(mode, count, false)
      const fl = r.fl
      rows.push({ count, combo: r.combo, trackTimeMs: r.trackTimeMs, fl })
      if (r.combo !== count) {
        bad.push(`前提不成立：第 ${count} 个物件之后 ruleset 的连击应为 ${count}，实际 ${r.combo}（有漏判或多判）`)
        return
      }
      if (!fl) {
        bad.push(`连击 ${count}：钩子 flashlight 为 null`)
        return
      }
      if (Math.abs(fl.targetSizeUnits - wantUnits) > SIZE_TOL_UNITS) bad.push(`连击 ${count}：目标尺寸应为 ${wantUnits}，实际 ${fl.targetSizeUnits}（阈值 ≥100 / ≥200）`)
      const wantRadius = wantUnits * perUnit
      if (THRESHOLD_POINTS.has(count)) {
        // 过渡中：已经离开旧尺寸（严格小于上一个稳态半径）、不低于新尺寸（线性过渡，不会越过目标）。
        const prev = previousSettledUnits! * perUnit
        if (!(fl.radiusPx < prev - 1e-6)) bad.push(`连击 ${count}：半径应已从 ${prev} px 起向 ${wantRadius} px 过渡（严格小于 ${prev}），实际 ${fl.radiusPx}`)
        if (!(fl.radiusPx >= wantRadius - RADIUS_TOL_PX)) bad.push(`连击 ${count}：半径不应低于目标 ${wantRadius} px，实际 ${fl.radiusPx}`)
      } else {
        if (Math.abs(fl.radiusPx - wantRadius) > RADIUS_TOL_PX) bad.push(`连击 ${count}：稳态半径应为 ${wantRadius} px（${wantUnits} 单位），实际 ${fl.radiusPx}（差 ${fl.radiusPx - wantRadius}）`)
        previousSettledUnits = wantUnits
      }
    })
    testInfo.annotations.push({ type: `22h4-e2b-${mode}`, description: JSON.stringify({ stage, maxAbsOvershootMs, rows }) })
    expect(bad, bad.join('\n')).toEqual([])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// E2c：osu! FL 的初始位置、跟随、dim
// ───────────────────────────────────────────────────────────────────────────────────────────

/** 官方 `Easing.Out`：`t(2 − t)`（`DefaultEasingFunction.cs:50-52`）。 */
const outQuad = (t: number): number => t * (2 - t)
const FOLLOW_DELAY_MS = 120

// 跟随模型（22h-4 第一段审查）：官方 `OsuFlashlight.OnMouseMove`（`OsuModFlashlight.cs:74-83`）对**每个**样本都做
//   pos += (dest − pos) · Out(min(|ElapsedFrameTime|, delay) / delay)，
// 第一次也一样，从覆盖层左上角 (0,0) 起步，没有「第一个样本直接落位」的分支；`ElapsedFrameTime` 是**游玩时间**的帧间增量
// （`FrameStabilityContainer.cs:104,134-139,195-205`）：随倍速缩放、暂停为 0。所以这里的帧间隔读钩子回报的 `trackTimeMs`，不读 rAF 时间戳。
//
// 钩子里的 `trackTimeMs`（渲染器 `lastTrackTimeMs`，render 开头写入）与洞心（`field.place`，render 末尾写入）在同一次同步调用里读到，
// 一定属于同一次 render 之后的同一个状态，所以相邻两次读数 (T₁, pos₁) → (T₂, pos₂) 之间，洞心走过的比例有精确的上下界：
//   两次读数之间做了 n ≥ 1 次 render，每次的增量 dᵢ 之和 = T₂ − T₁ = Δ。每次 `1 − Out(dᵢ/120) = (1 − dᵢ/120)²`，
//   n = 1 时剩余最少（走得最多）：走过 `Out(min(Δ, 120)/120)`；拆得越细剩余越多（走得最少），极限 `1 − e^(−2Δ/120)`。
//   Δ = 0（暂停、或同一帧读了两次）时洞心必须一动不动。
interface FlFrame {
  readonly t: number
  readonly cx: number
  readonly cy: number
}

/** 一对相邻读数之间洞心走过的比例（占「上一次读数到目标的距离」）的上下界。 */
function stepBand(deltaMs: number): { min: number; max: number } {
  const d = Math.abs(deltaMs)
  if (d === 0) return { min: 0, max: 0 }
  return { min: 1 - Math.exp((-2 * d) / FOLLOW_DELAY_MS), max: outQuad(Math.min(d, FOLLOW_DELAY_MS) / FOLLOW_DELAY_MS) }
}

const BAND_TOL = 0.03

/**
 * 逐对核对跟随模型。`before` 是第一个样本之前（或上一阶段末尾）的读数。
 *   * Δ = 0：洞心不动（暂停 / 同一帧读两次）；
 *   * 走过的比例（沿「上一读数 → 目标」方向的投影）≤ 单次 render 的上界（直接落位、或用了墙钟，都会越过它）；
 *   * 洞心已经开始动之后，比例还要 ≥ 无限细分的下界（洞心停住或走得比公式慢）；第一次动之前的几对只查上界——样本是在哪一帧被 ruleset 收到的，读数这一侧看不见。
 * 返回洞心第一次离开 `before` 的那一对的上界（用来判断「首步」读数有没有区分力），没有离开则为 null。
 */
function checkFollowPairs(bad: string[], label: string, before: FlFrame, frames: readonly FlFrame[], dest: { x: number; y: number }): { firstMoveMaxFraction: number | null } {
  let prev = before
  let started = false
  let firstMoveMaxFraction: number | null = null
  frames.forEach((f, k) => {
    const dT = f.t - prev.t
    const gx = dest.x - prev.cx
    const gy = dest.y - prev.cy
    const gap = Math.hypot(gx, gy)
    const mx = f.cx - prev.cx
    const my = f.cy - prev.cy
    const moved = Math.hypot(mx, my)
    const band = stepBand(dT)
    if (Math.abs(dT) < 1e-9) {
      if (moved > 1e-6) bad.push(`${label} 第 ${k + 1} 次读数：游玩时间没有前进（T=${f.t}），洞心却移动了 ${moved} px（暂停时、或同一帧里，洞心必须不动）`)
    } else if (gap > 2) {
      const frac = (mx * gx + my * gy) / (gap * gap)
      if (frac > band.max + BAND_TOL) {
        bad.push(`${label} 第 ${k + 1} 次读数：游玩时间前进 ${dT.toFixed(2)} ms，洞心沿目标方向走过 ${frac.toFixed(3)}，一次 render 最多走 ${band.max.toFixed(3)}（直接落位、或帧间隔不是游玩时间）`)
      } else if (started && frac < band.min - BAND_TOL) {
        bad.push(`${label} 第 ${k + 1} 次读数：游玩时间前进 ${dT.toFixed(2)} ms，洞心只走过 ${frac.toFixed(3)}，无限细分的下界是 ${band.min.toFixed(3)}（洞心停住、或比公式慢）`)
      }
      if (!started && moved > 0.5) {
        started = true
        firstMoveMaxFraction = band.max
      }
    }
    prev = f
  })
  return { firstMoveMaxFraction }
}

/**
 * 页面里：先读一次，再（可选）向舞台元素派发一次 `pointermove`，之后每个 rAF 读一次 `{trackTimeMs, 洞心}`，直到真实时间过了 `maxMs`，
 * 或洞心已落进 `stopWithin`（画布像素的圆）。
 */
async function flFrames(page: Page, to: { x: number; y: number } | null, maxMs: number, stopWithin: { x: number; y: number; px: number } | null = null): Promise<{ before: FlFrame | null; frames: FlFrame[] }> {
  return page.evaluate(
    async ({ to, maxMs, stopWithin }) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const w = window as unknown as { __owVisibility: () => { trackTimeMs: number; flashlight: { cx: number; cy: number } | null } }
      const raf = () => new Promise<number>((resolve) => requestAnimationFrame((ts) => resolve(ts)))
      const read = (): FlFrame | null => {
        const s = w.__owVisibility()
        return s.flashlight ? { t: s.trackTimeMs, cx: s.flashlight.cx, cy: s.flashlight.cy } : null
      }
      const before = read()
      if (to) stageEl.dispatchEvent(new PointerEvent('pointermove', { clientX: to.x, clientY: to.y, button: -1, buttons: 0, bubbles: true, cancelable: true }))
      const t0 = performance.now()
      const frames: FlFrame[] = []
      for (;;) {
        await raf()
        const f = read()
        if (f) frames.push(f)
        if (performance.now() - t0 > maxMs) break
        if (f && stopWithin && Math.hypot(f.cx - stopWithin.x, f.cy - stopWithin.y) < stopWithin.px) break
      }
      return { before, frames }
    },
    { to, maxMs, stopWithin },
  )
}

test('E2c osu! FL：没有光标时洞心在画布左上角；第一个样本从左上角起按公式走第一步（不落位）；之后滞后跟随；帧间隔取游玩时间', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  const m = osuFollowMap(-22441)
  await beginPlay(page, m.osz, m.name, ['fl'], false) // 真实时间：暂停态下指针事件不进 ruleset
  const stage = await stageBox(page)
  const bad: string[] = []
  const rec: Record<string, unknown> = { stage }

  // 阶段 0：还没有任何指针事件。官方 `FlashlightPosition` 初值 (0,0)，覆盖层左上角。
  const s0 = await readVisibility(page)
  expect(s0?.flashlight, '钩子 flashlight 应存在').toBeTruthy()
  rec.initial = { cx: s0!.flashlight!.cx, cy: s0!.flashlight!.cy, trackTimeMs: s0!.trackTimeMs }
  if (Math.abs(s0!.flashlight!.cx) > 0.5 || Math.abs(s0!.flashlight!.cy) > 0.5) {
    bad.push(`阶段 0：没有指针样本时洞心应在画布左上角 (0, 0)，实际 (${s0!.flashlight!.cx}, ${s0!.flashlight!.cy})（t=${s0!.trackTimeMs}）；若这里读到的是难度行的位置，说明浏览器在布局变化后补发了指针事件`)
  }

  // 阶段 1：第一个样本。P0 离左上角很远；第一次动的那一对读数，走过的比例必须不超过单次 render 的上界（落位 = 1，会越界）。
  const p0c = osuToCanvas(stage, 256, 192)
  const p1c = osuToCanvas(stage, 406, 192)
  const p0 = { x: stage.left + p0c.x, y: stage.top + p0c.y }
  const p1 = { x: stage.left + p1c.x, y: stage.top + p1c.y }
  expect(Math.hypot(p0c.x, p0c.y), '前提：P0 应离左上角足够远').toBeGreaterThan(300)
  const first = await flFrames(page, p0, 3000, { ...p0c, px: 1 })
  rec.firstFrames = first.frames.length
  expect(first.before, '钩子读数').toBeTruthy()
  const r1 = checkFollowPairs(bad, '阶段 1', first.before!, first.frames, p0c)
  rec.firstMoveMaxFraction = r1.firstMoveMaxFraction
  if (r1.firstMoveMaxFraction === null) bad.push('阶段 1：派发第一个指针样本之后洞心始终没有离开左上角（光标没有传进 FL，或事件没到 ruleset）')
  else if (!(r1.firstMoveMaxFraction < 0.95)) {
    bad.push(`阶段 1：洞心第一次动的那一对读数间隔太长（单次 render 上界 ${r1.firstMoveMaxFraction.toFixed(3)} ≥ 0.95），这次读数分不出「落位」和「走第一步」，前提不成立；重跑（多半是帧间隔抖动）`)
  }
  const last1 = first.frames[first.frames.length - 1]
  if (!last1 || Math.hypot(last1.cx - p0c.x, last1.cy - p0c.y) >= 1) bad.push(`阶段 1：洞心最终应收敛到光标 (${p0c.x}, ${p0c.y})，实际 (${last1?.cx}, ${last1?.cy})`)

  // 阶段 2：已经落在 P0，向 P1 移动，逐对核对公式（含下界）。
  const second = await flFrames(page, p1, 600)
  rec.secondFrames = second.frames.length
  const settled = first.frames[first.frames.length - 1]!
  checkFollowPairs(bad, '阶段 2', settled, second.frames, p1c)
  const endX = second.frames[second.frames.length - 1]!.cx
  if (!(Math.abs(endX - p1c.x) < Math.abs(p0c.x - p1c.x) * 0.5)) bad.push(`阶段 2：${600} ms 之后洞心应已走过一半以上，实际 cx=${endX}（P0 ${p0c.x} → P1 ${p1c.x}）`)
  const firstOfSecond = second.frames[0]!
  if (!(Math.abs(firstOfSecond.cx - p1c.x) > 1)) bad.push(`阶段 2：派发之后第一次读数洞心就已经在 P1 上（落位）：cx=${firstOfSecond.cx}`)

  testInfo.annotations.push({ type: '22h4-e2c-follow', description: JSON.stringify(rec) })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('E2c osu! FL：暂停时洞心不动（游玩时间不前进），暂停期间光标移动也不动，恢复后从原处继续走', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  const m = osuFollowMap(-22443)
  await beginPlay(page, m.osz, m.name, ['fl'], false)
  const stage = await stageBox(page)
  const bad: string[] = []
  const rec: Record<string, unknown> = { stage }
  const toPage = (o: { x: number; y: number }) => {
    const c = osuToCanvas(stage, o.x, o.y)
    return { canvas: c, page: { x: stage.left + c.x, y: stage.top + c.y } }
  }
  const P0 = toPage({ x: 256, y: 192 })
  const P1 = toPage({ x: 60, y: 60 })
  const P2 = toPage({ x: 450, y: 330 })
  const flight = Math.hypot(P1.canvas.x - P0.canvas.x, P1.canvas.y - P0.canvas.y)

  // 1) 先落在 P0（真实时间），收敛后才开始本用例要量的东西。
  const settle = await flFrames(page, P0.page, 3000, { ...P0.canvas, px: 1 })
  const settled = settle.frames[settle.frames.length - 1]
  if (!settled || Math.hypot(settled.cx - P0.canvas.x, settled.cy - P0.canvas.y) >= 1) {
    bad.push(`前提不成立：洞心没有收敛到 P0 (${P0.canvas.x}, ${P0.canvas.y})，实际 (${settled?.cx}, ${settled?.cy})`)
  }

  // 2) 向 P1 派发一次移动，下一帧之后（同一个页面任务里）用 Escape 暂停：洞心正在飞行途中。暂停之后继续逐帧读 800 ms。
  const mid = await page.evaluate(
    async ({ to, holdMs }) => {
      const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const gameplay = document.querySelector('[data-testid="gameplay"]') as HTMLElement
      const w = window as unknown as { __owVisibility: () => { trackTimeMs: number; flashlight: { cx: number; cy: number } | null } }
      const raf = () => new Promise<number>((resolve) => requestAnimationFrame((ts) => resolve(ts)))
      const read = (): FlFrame | null => {
        const s = w.__owVisibility()
        return s.flashlight ? { t: s.trackTimeMs, cx: s.flashlight.cx, cy: s.flashlight.cy } : null
      }
      const before = read()
      stageEl.dispatchEvent(new PointerEvent('pointermove', { clientX: to.x, clientY: to.y, button: -1, buttons: 0, bubbles: true, cancelable: true }))
      const frames: FlFrame[] = []
      await raf()
      const f0 = read()
      if (f0) frames.push(f0)
      // 产品的暂停入口：`Gameplay.svelte` 的 window keydown 里 `e.key === 'Escape'` → `requestPause('key')`。同一个页面任务里派发，延迟只有一帧。
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
      let pausedAtIndex = -1
      const t0 = performance.now()
      for (;;) {
        await raf()
        const f = read()
        if (f) frames.push(f)
        if (pausedAtIndex < 0 && gameplay.getAttribute('data-play-state') === 'paused') pausedAtIndex = frames.length - 1
        if (pausedAtIndex >= 0 && performance.now() - t0 > holdMs) break
        if (performance.now() - t0 > holdMs + 3000) break
      }
      return { before, frames, pausedAtIndex }
    },
    { to: P1.page, holdMs: 800 },
  )
  rec.mid = { frames: mid.frames.length, pausedAtIndex: mid.pausedAtIndex }
  if (mid.pausedAtIndex < 0) bad.push('前提不成立：派发 Escape 之后 data-play-state 没有变成 paused')
  expect(mid.before, '钩子读数').toBeTruthy()
  // 整段（飞行 + 暂停）逐对核对：飞行段按公式走、暂停段（Δ = 0）一动不动。
  checkFollowPairs(bad, '暂停前后', mid.before!, mid.frames, P1.canvas)
  const finalFrame = mid.frames[mid.frames.length - 1]!
  const frozen = mid.frames.filter((f) => Math.abs(f.t - finalFrame.t) < 1e-6)
  rec.frozenFrames = frozen.length
  if (frozen.length < 15) bad.push(`前提不成立：暂停之后游玩时间应不再前进，却只有 ${frozen.length} 帧读到最终的 T=${finalFrame.t}（共 ${mid.frames.length} 帧）`)
  const remainingFraction = Math.hypot(finalFrame.cx - P1.canvas.x, finalFrame.cy - P1.canvas.y) / flight
  rec.remainingFractionAtFreeze = remainingFraction
  // 判别力：飞行中途冻住。若帧间隔用墙钟，暂停的 800 ms 里洞心早就走到 P1（剩余 < 0.001）。
  if (!(remainingFraction > 0.05 && remainingFraction < 0.95)) {
    bad.push(`前提不成立：暂停时洞心应在飞行途中（离 P1 还剩 ${remainingFraction.toFixed(3)} 的路程，要求在 0.05 ~ 0.95 之间）；太近说明暂停来得太晚或洞心没有按游玩时间停住`)
  }

  // 3) 暂停期间光标移动：派发到 P2，再读 400 ms。游玩时间不前进、洞心不动（暂停期间输入也不进 ruleset）。
  const during = await flFrames(page, P2.page, 400)
  rec.duringFrames = during.frames.length
  const lastBefore = finalFrame
  for (const f of during.frames) {
    if (Math.abs(f.t - lastBefore.t) > 1e-6 || Math.abs(f.cx - lastBefore.cx) > 1e-6 || Math.abs(f.cy - lastBefore.cy) > 1e-6) {
      bad.push(`暂停期间光标移动：读数 (T=${f.t}, ${f.cx}, ${f.cy}) 与冻结时 (T=${lastBefore.t}, ${lastBefore.cx}, ${lastBefore.cy}) 不同，洞心必须不动`)
      break
    }
  }

  // 4) 恢复（产品流程：暂停菜单「继续」→ resume-gate 点击门 → 点 resume-cursor），之后从冻结处继续飞向 P1（暂停前最后被 ruleset 收到的样本）。
  await page.getByTestId('pause-resume').click()
  await expect(page.getByTestId('resume-gate')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('resume-cursor').click()
  await expect(page.getByTestId('resume-gate')).toBeHidden()
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 10000 })
  const resumed = await flFrames(page, null, 1500, { ...P1.canvas, px: 1 })
  rec.resumedFrames = resumed.frames.length
  checkFollowPairs(bad, '恢复后', { t: lastBefore.t, cx: lastBefore.cx, cy: lastBefore.cy }, resumed.frames, P1.canvas)
  const moved = Math.hypot(resumed.frames[resumed.frames.length - 1]!.cx - lastBefore.cx, resumed.frames[resumed.frames.length - 1]!.cy - lastBefore.cy)
  if (!(moved > 1)) bad.push(`恢复之后洞心应继续向 P1 走，实际只动了 ${moved} px`)
  const endFrame = resumed.frames[resumed.frames.length - 1]!
  if (Math.hypot(endFrame.cx - P1.canvas.x, endFrame.cy - P1.canvas.y) >= 1.5) {
    bad.push(`恢复之后洞心应收敛到暂停前最后一个样本 P1 (${P1.canvas.x}, ${P1.canvas.y})，实际 (${endFrame.cx}, ${endFrame.cy})（若落在 P2 (${P2.canvas.x}, ${P2.canvas.y}) 附近，说明暂停期间的指针移动被 ruleset 收了）`)
  }

  testInfo.annotations.push({ type: '22h4-e2c-pause', description: JSON.stringify(rec) })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

/** 滑条在 t 时刻的球位置（osu!pixel）：单段直线，匀速。 */
function ballAt(slider: { startMs: number; endMs: number; fromX: number; toX: number; y: number }, t: number): { x: number; y: number } {
  const u = Math.min(1, Math.max(0, (t - slider.startMs) / (slider.endMs - slider.startMs)))
  return { x: slider.fromX + (slider.toX - slider.fromX) * u, y: slider.y }
}

test('E2c osu! FL dim：滑条被跟踪时 0.8；两条滑条同时存活时最早开始的那条说了算', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  const m = osuFollowMap(-22442)
  await beginPlay(page, m.osz, m.name, ['fl'], false)
  const stage = await stageBox(page)
  const A = OSU_FOLLOW.sliderA
  const B = OSU_FOLLOW.sliderB
  const at = (p: { x: number; y: number }) => {
    const c = osuToCanvas(stage, p.x, p.y)
    return { clientX: stage.left + c.x, clientY: stage.top + c.y }
  }
  const move = (p: { x: number; y: number }, buttons: number): Step['action'] => ({ kind: 'pointer', type: 'pointermove', ...at(p), buttons })
  const down = (p: { x: number; y: number }): Step['action'] => ({ kind: 'pointer', type: 'pointerdown', ...at(p), buttons: 1 })

  // 只向前 seek。S1：滑条 A 开始之前，指针在 A 的头上，没有按键。S2：A 开始时按下。S3：A 单独被跟踪。
  // S4：B 已经出现（A 开始 + 1400 ≥ B 出现 10000）但还没开始，A 被跟踪。S5：B 已开始、没被跟踪，A 被跟踪。S6：指针瞬移到 B 的球上，A 不再被跟踪、B 被跟踪。
  const plan: readonly { label: string; step: Step; wantTracking: readonly [boolean, boolean]; wantDim: number; why: string }[] = [
    { label: 'S1 开始之前', step: { timeMs: 8900, action: move({ x: A.fromX, y: A.y }, 0) }, wantTracking: [false, false], wantDim: 0, why: '没有滑条开始' },
    { label: 'S2 A 开始、按下', step: { timeMs: 9000, action: down({ x: A.fromX, y: A.y }) }, wantTracking: [true, false], wantDim: 0.8, why: 'A 已开始且被跟踪' },
    { label: 'S3 A 单独被跟踪', step: { timeMs: 9500, action: move(ballAt(A, 9500), 1) }, wantTracking: [true, false], wantDim: 0.8, why: 'A 被跟踪；B 还没出现' },
    { label: 'S4 B 已出现未开始', step: { timeMs: 10400, action: move(ballAt(A, 10400), 1) }, wantTracking: [true, false], wantDim: 0.8, why: 'A 最早，A 说了算（B 写 0 但被 A 覆盖）' },
    { label: 'S5 B 已开始未被跟踪', step: { timeMs: 10800, action: move(ballAt(A, 10800), 1) }, wantTracking: [true, false], wantDim: 0.8, why: 'A 最早，A 说了算' },
    { label: 'S6 只有 B 被跟踪', step: { timeMs: 10850, action: move(ballAt(B, 10850), 1) }, wantTracking: [false, true], wantDim: 0, why: 'A 最早、已开始但没被跟踪，写 0；B 的 0.8 被覆盖' },
  ]
  const { readings, maxAbsOvershootMs } = await stepThrough(
    page,
    plan.map((p) => p.step),
  )
  const bad: string[] = []
  if (!(maxAbsOvershootMs <= 40)) bad.push(`仪器无效：派发时刻与名义时刻最大相差 ${maxAbsOvershootMs} ms（上限 40 ms）`)
  expect(readings.length).toBe(plan.length)
  const rows: unknown[] = []
  readings.forEach((r, i) => {
    const p = plan[i]!
    rows.push({ label: p.label, trackTimeMs: r.trackTimeMs, tracking: r.tracking, dim: r.fl?.dim })
    const tr = r.tracking
    if (!tr || tr.length < 2 || tr[0] !== p.wantTracking[0] || tr[1] !== p.wantTracking[1]) {
      bad.push(`${p.label} 前提不成立：两条滑条的 tracking 应为 [${p.wantTracking.join(', ')}]，实际 [${(tr ?? []).join(', ')}]（t=${r.trackTimeMs}）；这一步的 dim 读数不能算数`)
      return
    }
    if (!r.fl) {
      bad.push(`${p.label}：钩子 flashlight 为 null`)
      return
    }
    if (Math.abs(r.fl.dim - p.wantDim) > 1e-6) bad.push(`${p.label}：t=${r.trackTimeMs} 的 dim 应为 ${p.wantDim}（${p.why}），实际 ${r.fl.dim}`)
  })
  testInfo.annotations.push({ type: '22h4-e2c-dim', description: JSON.stringify({ maxAbsOvershootMs, rows }) })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// 让类型检查确认这些符号被用到（夹具常量在注释里引用）。
void [CATCH, MANIA, OSU, TIMELINE]
