// #158：Flow 按键计数器（官方 `FlowKeyCounter.cs`、`FlowKeyCounterDisplay.cs`，b1419e36 / ppy/osu #38760）的模型：常数、布局 JSON 设置、流动条、暂停时停走的时钟。
// 画面在 `FlowKeyCounter.svelte`；这里是纯逻辑，时间由调用方传（毫秒），不读时钟。
//
// 官方：一排竖条，每个按键一列（宽同 Argon 按键 52.5、间距 2、整排高 200）。按下时从列底长出一根条，按住多久长多高（流动时长内长满一列，线性）；
// 松开后这根条高度定住、整根以同样的速度往上流走（流动时长内上移一列高），同时 250 ms OutQuart 淡到 0.8，流出顶部后摘掉。
// 列顶 60 渐隐（条流出时淡掉）；列底留 14 放键名（可关）。条的颜色 = 设置的颜色（整列再乘一次同一个颜色，`:155-159`、`:180`）。
// 条的动画用自己的秒表（真实时间，不随速率 mod 变），游玩暂停时停（`:147-153`）。

import { outQuart } from '../../design/officialEasing.ts'
import { ARGON_KEY_COUNTER } from './hudLayout.ts'

export const FLOW_KEY_COUNTER = {
  /** 整排高（`FlowKeyCounterDisplay.cs:38`）。 */
  height: 200,
  /** 键间距（`:45`）。 */
  spacing: ARGON_KEY_COUNTER.spacing,
  /** 每列宽 = `ArgonKeyCounter.WIDTH`（`FlowKeyCounter.cs:60`）。 */
  keyWidth: ARGON_KEY_COUNTER.width,
  /** 显示键名时列底留出的高（`:68`、`:166`）。 */
  labelPadding: 14,
  /** 列顶的渐隐高（`:76-91`：一块高 60 的竖向渐变把目标透明度从 1 乘到 0）。 */
  fadeHeight: 60,
  /** 条的圆角 = `ArgonKeyCounter.LINE_HEIGHT / 2`（`:207`）。 */
  cornerRadius: ARGON_KEY_COUNTER.lineHeight / 2,
  /** 键名字号 = `ArgonKeyCounter.LABEL_FONT_SIZE`（`:135`）。 */
  labelFontSize: ARGON_KEY_COUNTER.labelFontSize,
  /** 松开后淡到 0.8、用时 250 ms、OutQuart（「与 ArgonKeyCounter 的淡出一致」，`:232-233`）。 */
  releaseAlpha: 0.8,
  releaseFadeMs: 250,
  /** 键名显隐与列底留白的过渡 200 ms OutQuint（`:161-173`）。 */
  labelToggleMs: 200,
  /** 流动时长（`FlowKeyCounterDisplay.cs:20-25`）：缺省 500，250–4000，精度 1。 */
  duration: { default: 500, min: 250, max: 4000 },
} as const

export interface FlowColour {
  readonly r: number
  readonly g: number
  readonly b: number
  /** 0–1。 */
  readonly a: number
}

export interface FlowKeyCounterSettings {
  /** `ShowTriggerName`（缺省是）。 */
  readonly showTriggerName: boolean
  /** `FlowDuration`：一次输入流过整列的时长（毫秒）。 */
  readonly flowDurationMs: number
  /** `AccentColour`（缺省白）。 */
  readonly accent: FlowColour
}

const WHITE: FlowColour = { r: 255, g: 255, b: 255, a: 1 }

/** `Colour4` 的序列化（`#RRGGBB` / `#RRGGBBAA`）；读不出返回 null。 */
function parseHexColour(value: unknown): FlowColour | null {
  if (typeof value !== 'string') return null
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value.trim())
  if (!m) return null
  const rgb = parseInt(m[1]!, 16)
  return { r: (rgb >> 16) & 255, g: (rgb >> 8) & 255, b: rgb & 255, a: m[2] === undefined ? 1 : parseInt(m[2], 16) / 255 }
}

/**
 * 布局 JSON 里 `FlowKeyCounterDisplay` 条目的 `Settings`（键：`show_trigger_name`、`flow_duration`、`accent_colour`，官方测试皮肤 `modified-argon-20260904.osk` 的写法）。
 * 缺的、类型不对的取官方缺省；流动时长按 `BindableDouble` 的范围与精度收（夹到 250–4000、取整）。
 */
export function flowKeyCounterSettings(settings: Readonly<Record<string, unknown>>): FlowKeyCounterSettings {
  const d = FLOW_KEY_COUNTER.duration
  const rawDuration = settings.flow_duration
  const flowDurationMs = typeof rawDuration === 'number' && Number.isFinite(rawDuration) ? Math.min(d.max, Math.max(d.min, Math.round(rawDuration))) : d.default
  const showTriggerName = typeof settings.show_trigger_name === 'boolean' ? settings.show_trigger_name : true
  return { showTriggerName, flowDurationMs, accent: parseHexColour(settings.accent_colour) ?? WHITE }
}

/** 一根条此刻的样子：`bottom`、`height` 都是列高（不含键名留白）的比例，`bottom` 从列底往上量。 */
export interface FlowBarState {
  readonly id: number
  readonly bottom: number
  readonly height: number
  readonly alpha: number
}

interface FlowBar {
  readonly id: number
  readonly pressMs: number
  readonly growMs: number
  releaseMs?: number
  flowMs?: number
}

/** 一列（一个按键）的流动条。`press` / `release` 的时刻与 `at` 的时刻都是同一个 `FlowClock` 的读数。 */
export class FlowBars {
  private bars: FlowBar[] = []
  private active: FlowBar | null = null
  private nextId = 1

  /** `Activate` → `FlowBar.Begin`（`:176-185`、`:216-225`）：新条从列底、高 0 开始，`durationMs` 内线性长到满列。 */
  press(timeMs: number, durationMs: number): void {
    const bar: FlowBar = { id: this.nextId++, pressMs: timeMs, growMs: durationMs }
    this.bars.push(bar)
    this.active = bar
  }

  /** `Deactivate` → `FlowBar.Release`（`:187-192`、`:227-235`）：停止长高，`durationMs` 内线性上移一列高。没有按住的条时不动。 */
  release(timeMs: number, durationMs: number): void {
    const bar = this.active
    if (bar === null) return
    bar.releaseMs = timeMs
    bar.flowMs = durationMs
    this.active = null
  }

  /** 此刻各条的样子（按按下的先后）；动画走完的条在这里摘掉（`Expire`）。 */
  at(timeMs: number): FlowBarState[] {
    this.bars = this.bars.filter((b) => b.releaseMs === undefined || timeMs < b.releaseMs + Math.max(b.flowMs!, FLOW_KEY_COUNTER.releaseFadeMs))
    return this.bars.map((b) => {
      const grownUntil = b.releaseMs === undefined ? timeMs : Math.min(timeMs, b.releaseMs)
      const height = Math.min(1, Math.max(0, (grownUntil - b.pressMs) / b.growMs))
      if (b.releaseMs === undefined) return { id: b.id, bottom: 0, height, alpha: 1 }
      const since = Math.max(0, timeMs - b.releaseMs)
      const bottom = Math.min(1, since / b.flowMs!)
      const fade = outQuart(Math.min(1, since / FLOW_KEY_COUNTER.releaseFadeMs))
      return { id: b.id, bottom, height, alpha: 1 - (1 - FLOW_KEY_COUNTER.releaseAlpha) * fade }
    })
  }

  /** 还有条在画（要接着出帧）。 */
  get size(): number {
    return this.bars.length
  }

  /** 一局重开：全部摘掉。 */
  clear(): void {
    this.bars = []
    this.active = null
  }
}

/** 条用的秒表（`FlowKeyCounter.cs:49`、`:147-153`）：真实时间，暂停时停走、继续时接着走。`perfMs` 是 `performance.now()` 一类的单调时刻。 */
export class FlowClock {
  private elapsed = 0
  private startedAt: number | null = null

  start(perfMs: number): void {
    if (this.startedAt === null) this.startedAt = perfMs
  }

  stop(perfMs: number): void {
    if (this.startedAt === null) return
    this.elapsed += perfMs - this.startedAt
    this.startedAt = null
  }

  get running(): boolean {
    return this.startedAt !== null
  }

  now(perfMs: number): number {
    return this.startedAt === null ? this.elapsed : this.elapsed + (perfMs - this.startedAt)
  }
}
