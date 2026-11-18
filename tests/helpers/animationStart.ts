// 202 / 208 / 216：WAAPI 轨「创建后第几帧 currentTime > 0」与「头几帧的取值在曲线上」的记录器（原在 202 用例里，208 起抽成共用）。
//
// 页内包 `Element.prototype.animate`，记每条动画创建时的 `document.timeline.currentTime`（帧内共用）、目标元素、属性（含 `pseudoElement`）；
// 此后每个 rAF 记每条动画的 `currentTime` 与 `pending`。从创建那一帧往后数：WAAPI 在主线程上最好是第 2 帧 `currentTime > 0`（第 1 帧定起点），
// 所以判据是 `currentTime > 0 且不 pending` 最晚出现在创建之后的第 2 帧。
//
// 216：只看 `currentTime` 抓不到「第一帧先以起点之外的值闪一下」（208 首版的恢复门光标先以 1 倍闪一帧再跳到 4 倍：起点定在「此刻」、下一帧的帧时间比它早时，
// 动画在起点之前、没有向前填充就不套关键帧，露出基础样式；`currentTime > 0` 的判据对它没有任何反应）。所以创建之后的头 `VALUE_FRAMES` 帧里，
// 每帧在 rAF 里读被动画属性的计算值（`actual`），再用同一份关键帧与时序另起一条暂停的对照动画、拨到这一帧的 `currentTime`（负值按 0）读它的计算值（`expected`），
// 两者要一致：创建那一帧起，元素上看到的就是第一个关键帧的值（或已沿曲线前进的值），不得出现关键帧之外的值。
// 同一元素同一属性上有更晚创建的轨时，这一帧的值是那条轨的，不比较。
import type { Page } from '@playwright/test'

export interface AnimationFrame {
  now: number
  ct: number | null
  pending: boolean
  /** 这一帧里目标元素上该属性的计算值（只在创建之后的头几帧读）。 */
  actual?: string
  /** 同一份关键帧与时序、拨到这一帧 `currentTime`（负值按 0）的对照动画的计算值。 */
  expected?: string
}

export interface AnimationRec {
  readonly step: string
  /** 目标：`data-testid`，没有就取第一个 class（`.xxx`）；伪元素动画后面接 `::after` 之类。 */
  readonly target: string
  readonly prop: string
  readonly created: number
  readonly frames: AnimationFrame[]
}

/** 记录的属性：第一帧关键帧里有其中之一就记（`transform` 走合成器，`backgroundColor` 与 `color` 在主线程上）。一条动画的关键帧里有几个就各记一条。 */
const TRACKED_PROPS = ['translate', 'opacity', 'scale', 'rotate', 'transform', 'backgroundColor', 'color'] as const

/** 逐帧取值比较覆盖创建之后的头几帧（旧写法 pending 的几帧、没有向前填充的那一帧都在里面）。 */
const VALUE_FRAMES = 4

export async function installRecorder(page: Page): Promise<void> {
  await page.evaluate(
    ({ props, valueFrames }) => {
      type Frame = { now: number; ct: number | null; pending: boolean; actual?: string; expected?: string }
      type R = { step: string; target: string; prop: string; created: number; frames: Frame[]; anim: Animation; el: Element; pseudo: string }
      const w = window as unknown as { __r202?: { step: string; list: R[]; all: number[]; stop: boolean } }
      const state = { step: '', list: [] as R[], all: [] as number[], stop: false }
      w.__r202 = state
      const original = Element.prototype.animate
      Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions): Animation {
        const anim = original.call(this, keyframes, options)
        if (Array.isArray(keyframes) && keyframes.length > 0) {
          const id = this.getAttribute('data-testid')
          const cls = typeof (this as HTMLElement).className === 'string' ? (this as HTMLElement).className.split(' ')[0] : ''
          const pseudo = typeof options === 'object' && options !== null && options.pseudoElement ? options.pseudoElement : ''
          for (const prop of props) {
            if (!keyframes.some((k) => prop in k)) continue
            state.list.push({ step: state.step, target: `${id ?? `.${cls}`}${pseudo}`, prop, created: Number(document.timeline.currentTime), frames: [], anim, el: this, pseudo })
          }
        }
        return anim
      }
      /** 对照动画：同一份关键帧与时序，暂停在 `at` 毫秒，读目标上该属性的计算值。它比被测动画晚创建，在同一属性上盖过它。 */
      const expectedAt = (r: R, at: number): string | undefined => {
        const effect = r.anim.effect as KeyframeEffect | null
        if (!effect) return undefined
        const timing = effect.getTiming()
        const probe = original.call(r.el, effect.getKeyframes(), { duration: timing.duration, easing: timing.easing, fill: 'both', ...(r.pseudo ? { pseudoElement: r.pseudo } : {}) })
        try {
          probe.pause()
          probe.currentTime = Math.min(Math.max(at, 0), Number(timing.duration))
          return (getComputedStyle(r.el, r.pseudo || null) as unknown as Record<string, string>)[r.prop]
        } finally {
          probe.cancel()
        }
      }
      const frame = (now: number): void => {
        if (state.stop) return
        state.all.push(now)
        for (const [index, r] of state.list.entries()) {
          if (r.frames.length >= 12) continue
          const ct = r.anim.currentTime
          const rec: Frame = { now, ct: ct === null ? null : Number(ct), pending: r.anim.pending }
          const superseded = state.list.some((o, i) => i > index && o.el === r.el && o.pseudo === r.pseudo && o.prop === r.prop && o.created <= now)
          if (now > r.created && r.frames.length < valueFrames && ct !== null && r.el.isConnected && !superseded) {
            rec.actual = (getComputedStyle(r.el, r.pseudo || null) as unknown as Record<string, string>)[r.prop]
            rec.expected = expectedAt(r, Number(ct))
          }
          r.frames.push(rec)
        }
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    },
    { props: TRACKED_PROPS, valueFrames: VALUE_FRAMES },
  )
}

export async function resetRecorder(page: Page, step: string): Promise<void> {
  await page.evaluate((s) => {
    const st = (window as unknown as { __r202: { step: string; list: unknown[] } }).__r202
    st.step = s
  }, step)
}

export async function clearRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const st = (window as unknown as { __r202: { list: unknown[] } }).__r202
    st.list.length = 0
  })
}

export async function readRecorder(page: Page): Promise<{ recs: AnimationRec[]; all: number[] }> {
  return page.evaluate(() => {
    const st = (window as unknown as { __r202: { list: AnimationRec[]; all: number[]; stop: boolean } }).__r202
    st.stop = true
    return { recs: st.list.map(({ step, target, prop, created, frames }) => ({ step, target, prop, created, frames })), all: st.all }
  })
}

/** 创建之后第几帧才 `currentTime > 0` 且不 pending；12 帧内没等到记 `Infinity`。 */
export function framesToStart(r: AnimationRec): number {
  const after = r.frames.filter((f) => f.now > r.created)
  const idx = after.findIndex((f) => f.ct !== null && f.ct > 0 && !f.pending)
  return idx < 0 ? Infinity : idx + 1
}

/** 一串数（含科学计数法）逐个取出来比较；颜色、矩阵、`calc` 算完的长度都是数串。 */
function numbersOf(value: string): number[] {
  return (value.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number)
}

function sameValue(actual: string, expected: string): boolean {
  const a = numbersOf(actual)
  const b = numbersOf(expected)
  if (a.length !== b.length) return false
  if (a.length === 0) return actual === expected
  return a.every((x, i) => Math.abs(x - b[i]!) <= 0.002 * (1 + Math.abs(b[i]!)))
}

/** 头几帧里元素上的值与「这一帧该有的值」不一致的帧（创建之后第几帧、实测、期望）。没读到对照的帧（被后来的轨替掉、元素已卸载）不算。 */
export function offCurveFrames(r: AnimationRec): Array<{ frame: number; actual: string; expected: string }> {
  const out: Array<{ frame: number; actual: string; expected: string }> = []
  const after = r.frames.filter((f) => f.now > r.created)
  for (const [i, f] of after.entries()) {
    if (f.actual === undefined || f.expected === undefined) continue
    if (!sameValue(f.actual, f.expected)) out.push({ frame: i + 1, actual: f.actual, expected: f.expected })
  }
  return out
}
