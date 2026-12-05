// 07b：血条（官方 `ArgonHealthDisplay.cs`，`pinned-b11b274d`）的显示状态机。逻辑出处见 `healthDisplayModel.test.mts` 头注释；画面在 `ArgonHealthDisplay.svelte`。
// 122：补上官方 `HealthDisplay.cs` 的开局逐步充满、命中 / 开局每步的光晕闪、失误时损伤段与光晕的颜色曲线（出处见 `healthDisplayModel.initial.test.mts` 头注释）。

/** `Interpolation.DampContinuously`：`Lerp(当前, 目标, 1 − 0.5^(经过 / 半衰期))`；半衰期 ≤ 0 时一步到位。 */
export function dampContinuously(current: number, target: number, halfTimeMs: number, elapsedMs: number): number {
  if (halfTimeMs <= 0) return target
  return current + (target - current) * (1 - Math.pow(0.5, elapsedMs / halfTimeMs))
}

const outQuint = (p: number): number => 1 - Math.pow(1 - p, 5)
/** `Easing.In`：二次。 */
const easeIn = (p: number): number => p * p
const linear = (p: number): number => p

type Ease = (p: number) => number

/** `triggerMissDisplay`：`Delay(500)` 之后才收回发光值（`:205`）。 */
const MISS_HOLD_MS = 500
/** `HealthDisplay.startInitialAnimation`：`increase_delay`、每步增量。 */
const INITIAL_STEP_MS = 150
const INITIAL_STEP_VALUE = 0.05

/** 一段补间：从 `from` 到 `to`，`start` 起 `dur` 毫秒，曲线 `ease`（`dur` 0 = 立刻）。 */
interface Segment<V> {
  from: V
  to: V
  start: number
  dur: number
  ease: Ease
}

/** 数值 / 向量补间轨道：新补间从「此刻的值」起（官方 `TransformTo` 的起点是变换开始时成员的当前值），顺序接上一串。 */
class Track<V extends number | readonly number[]> {
  private segs: Segment<V>[] = []
  private base: V
  constructor(base: V) {
    this.base = base
  }

  value(nowMs: number): V {
    let v = this.base
    for (const s of this.segs) {
      if (nowMs < s.start) break
      const p = s.dur <= 0 ? 1 : Math.min((nowMs - s.start) / s.dur, 1)
      v = lerpValue(s.from, s.to, s.ease(p))
    }
    return v
  }

  /** 以此刻的值为起点，顺序播一串；顶替正在播的。 */
  play(nowMs: number, steps: readonly { to: V; dur: number; ease: Ease }[]): void {
    let from = this.value(nowMs)
    this.base = from
    this.segs = []
    let start = nowMs
    for (const step of steps) {
      this.segs.push({ from, to: step.to, start, dur: step.dur, ease: step.ease })
      from = step.to
      start += step.dur
    }
  }

  /** 播完了就折叠成基值，免得段表无限增长。 */
  settle(nowMs: number): void {
    const last = this.segs[this.segs.length - 1]
    if (last && nowMs >= last.start + last.dur) {
      this.base = last.to
      this.segs = []
    }
  }

  get playing(): boolean {
    return this.segs.length > 0
  }
}

function lerpValue<V extends number | readonly number[]>(a: V, b: V, t: number): V {
  if (typeof a === 'number') return (a + ((b as number) - a) * t) as V
  const av = a as readonly number[]
  const bv = b as readonly number[]
  return av.map((x, i) => x + (bv[i]! - x) * t) as unknown as V
}

/** 光晕色（官方 `GlowColour`）：三个锚点的权重——基色（`#7ED7FD` α0.5 的本仓版）、白（闪光，`Colour4.White`）、红（失误，`(253,0,0)`）；三者之和恒为 1，alpha = 0.5 × 基 + 1 × (白 + 红)。 */
export interface GlowWeights {
  base: number
  white: number
  red: number
}

const GLOW_BASE = [1, 0, 0] as const
const GLOW_WHITE = [0, 1, 0] as const
const GLOW_RED = [0, 0, 1] as const
const BAR_WHITE = [255, 255, 255] as const
const BAR_PINK = [255, 147, 147] as const
const BAR_RED = [255, 93, 93] as const

export interface HealthDisplayState {
  /** 官方 `HealthDisplay.Current`：开局充满时是逐步涨的值，否则就是血量。 */
  current: number
  /** 主条的显示值 0–1。 */
  healthBar: number
  /** 发光条的显示值：失误时停在失误前的位置。损伤段 = [healthBar, glowBar]。 */
  glowBar: number
  mainAlpha: number
  glowAlpha: number
  /** 官方 `displayingMiss`：失误的损伤段正在显示。 */
  missing: boolean
  /** 失误开始的时刻；非 `missing` 时无意义。 */
  missStartMs: number
  /** 到目前为止闪过几次（命中的 + 开局每步的；测试读它）。 */
  flashes: number
  /** 光晕色权重（`Flash`、`triggerMissDisplay`、`finishMissDisplay` 驱动）。 */
  glow: GlowWeights
  /** 损伤段颜色（官方发光条的 `BarColour`），RGB 0–255。 */
  damageColour: readonly [number, number, number]

  // ---- 内部 ----
  initial: { startMs: number; stepIndex: number; from: number; to: number; stepStartMs: number; initialHealth: number } | null
  barTween: Track<number> | null
  glowTween: Track<number> | null
  glowTrack: Track<readonly number[]>
  damageTrack: Track<readonly number[]>
}

export function createHealthDisplay(initialHealth: number): HealthDisplayState {
  return {
    current: initialHealth,
    healthBar: initialHealth,
    glowBar: initialHealth,
    mainAlpha: initialHealth > 0 ? 1 : 0,
    glowAlpha: initialHealth > 0 ? 1 : 0,
    missing: false,
    missStartMs: 0,
    flashes: 0,
    glow: { base: 1, white: 0, red: 0 },
    damageColour: BAR_WHITE,
    initial: null,
    barTween: null,
    glowTween: null,
    glowTrack: new Track<readonly number[]>(GLOW_BASE),
    damageTrack: new Track<readonly number[]>(BAR_WHITE),
  }
}

/**
 * `HealthDisplay.startInitialAnimation`（`:105-123`）：`Current` 低于血量时，每 150 ms 加 0.05（150 ms 线性过渡）并闪一次；没有可涨的（`Current ≥ 血量`，如 taiko 从 0 起）就不演。
 * 起点 `nowMs` 是 `LoadComplete` 的那一刻；`health` 是此刻的血量（官方 `initialHealthValue`：血量第一次偏离它就结束动画）。
 */
export function startInitialAnimation(s: HealthDisplayState, nowMs: number, health: number): void {
  if (s.current >= health) return
  s.initial = { startMs: nowMs, stepIndex: 0, from: s.current, to: s.current, stepStartMs: nowMs, initialHealth: health }
}

/** `HealthDisplay.FinishInitialAnimation` + `ArgonHealthDisplay.FinishInitialAnimation`（`:181-186`）。 */
function finishInitialAnimation(s: HealthDisplayState, value: number, nowMs: number): void {
  s.initial = null
  s.current = value
  const bar = new Track<number>(s.healthBar)
  bar.play(nowMs, [{ to: value, dur: 500, ease: outQuint }])
  s.barTween = bar
  const glow = new Track<number>(s.glowBar)
  glow.play(nowMs, [{ to: value, dur: 250, ease: outQuint }])
  s.glowTween = glow
}

function flash(s: HealthDisplayState, nowMs: number): void {
  if (s.missing) return // `Flash`：失误显示期间不闪（`:190`）
  s.flashes++
  s.glowTrack.play(nowMs, [
    { to: GLOW_WHITE, dur: 30, ease: outQuint },
    { to: GLOW_BASE, dur: 300, ease: outQuint },
  ])
}

/** `finishMissDisplay`（`:218-232`）。 */
function finishMiss(s: HealthDisplayState, nowMs: number): void {
  if (!s.missing) return
  s.missing = false
  if (s.current > 0) {
    s.damageTrack.play(nowMs, [{ to: BAR_WHITE, dur: 300, ease: easeIn }])
    s.glowTrack.play(nowMs, [{ to: GLOW_BASE, dur: 300, ease: easeIn }])
  }
}

/**
 * #121：判定被撤销（往回 seek、漫游实况局的 Backspace 回退，失误计数变小）：收掉失误显示，光晕与损伤段当场回到平常的颜色。
 * 官方没有这一步：失败是终局，血量归零时 `finishMissDisplay` 不放回光晕（`ArgonHealthDisplay.cs:218-232` 的 `Current.Value > 0`）。有意偏离官方，见 #121。
 */
export function revertHealthDisplay(s: HealthDisplayState, nowMs: number): void {
  s.missing = false
  s.glowTrack.play(nowMs, [{ to: GLOW_BASE, dur: 0, ease: linear }])
  s.damageTrack.play(nowMs, [{ to: BAR_WHITE, dur: 0, ease: linear }])
}

/**
 * 推进一步（`HealthDisplay.Update`，`:79-99`；`ArgonHealthDisplay.Update`，`:154-165`；`HealthChanged`，`:167-178`）。
 * `missed`：这一步里有一次「命中判定但血量减少」的失误（`onNewJudgement`，`:141-145`）。
 * `hits`：这一步里成功命中的判定数（`HealthDisplay.onNewJudgement`：`IsHit` 且不是 `IgnoreHit`，同一帧内去抖成一次闪，`Scheduler.AddOnce`）。
 */
export function stepHealthDisplay(s: HealthDisplayState, input: { health: number; nowMs: number; dtMs: number; missed: boolean; hits?: number }): void {
  const { health, nowMs, dtMs } = input
  let flashDue = (input.hits ?? 0) > 0

  // ---- HealthDisplay：开局的逐步充满 ----
  const init = s.initial
  if (init) {
    if (health !== init.initialHealth) {
      // 血量第一次变化（`:84-86`）：`Current` 取血量，动画结束
      s.current = health
      finishInitialAnimation(s, health, nowMs)
    } else {
      // 调度的步：每 150 ms 一次（`Scheduler.AddDelayed(..., 150, repeat)`），按调度时刻而不是帧时刻算，所以步长稳定
      let due = init.startMs + INITIAL_STEP_MS * (init.stepIndex + 1)
      while (s.initial && nowMs >= due) {
        const at = due
        const prev = init.to
        const next = Math.min(prev + INITIAL_STEP_VALUE, health)
        init.stepIndex++
        init.from = prev
        init.to = next
        init.stepStartMs = at
        flashDue = false
        flash(s, at)
        if (next >= health) {
          finishInitialAnimation(s, health, at)
          break
        }
        due += INITIAL_STEP_MS
      }
      if (s.initial) {
        const p = Math.min((nowMs - init.stepStartMs) / INITIAL_STEP_MS, 1)
        s.current = init.stepIndex === 0 ? init.from : init.from + (init.to - init.from) * linear(p)
      }
    }
  } else {
    s.current = health
  }

  // ---- ArgonHealthDisplay.HealthChanged：先于阻尼 ----
  if (s.missing && s.current >= s.glowBar) finishMiss(s, nowMs)
  if (input.missed) {
    // `triggerMissDisplay`（`:200-216`）：500 ms 之后收回；损伤段颜色 100 ms → 粉、800 ms → 红；光晕立刻变红
    s.missing = true
    s.missStartMs = nowMs
    s.damageTrack.play(nowMs, [
      { to: BAR_PINK, dur: 100, ease: outQuint },
      { to: BAR_RED, dur: 800, ease: outQuint },
    ])
    s.glowTrack.play(nowMs, [{ to: GLOW_RED, dur: 0, ease: linear }])
  }
  if (flashDue) flash(s, nowMs)

  // ---- ArgonHealthDisplay.Update：变换先写值，阻尼后追 ----
  if (s.barTween) {
    s.healthBar = s.barTween.value(nowMs)
    s.barTween.settle(nowMs)
    if (!s.barTween.playing) s.barTween = null
  }
  s.healthBar = dampContinuously(s.healthBar, s.current, 50, dtMs)
  if (s.glowTween) {
    s.glowBar = s.glowTween.value(nowMs)
    s.glowTween.settle(nowMs)
    if (!s.glowTween.playing) s.glowTween = null
  }
  if (!s.missing) s.glowBar = dampContinuously(s.glowBar, s.current, 50, dtMs)
  s.mainAlpha = dampContinuously(s.mainAlpha, s.current > 0 ? 1 : 0, 40, dtMs)
  s.glowAlpha = dampContinuously(s.glowAlpha, s.glowBar > 0 ? 1 : 0, 40, dtMs)

  // 500 ms 之后收回（`Delay(500)`）：发光值 300 ms OutQuint 走回当前值，随后照常追血量；颜色走 `finishMissDisplay`。
  if (s.missing && nowMs - s.missStartMs >= MISS_HOLD_MS) {
    const glow = new Track<number>(s.glowBar)
    glow.play(nowMs, [{ to: s.current, dur: 300, ease: outQuint }])
    s.glowTween = glow
    finishMiss(s, nowMs)
  }

  // ---- 读数 ----
  const g = s.glowTrack.value(nowMs)
  s.glowTrack.settle(nowMs)
  s.glow = { base: g[0]!, white: g[1]!, red: g[2]! }
  const d = s.damageTrack.value(nowMs)
  s.damageTrack.settle(nowMs)
  s.damageColour = [d[0]!, d[1]!, d[2]!]
}
