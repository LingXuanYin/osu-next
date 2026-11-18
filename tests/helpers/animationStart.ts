// 202 / 208：WAAPI 轨「创建后第几帧 currentTime > 0」的记录器（原在 202 用例里，208 起抽成共用）。
//
// 页内包 `Element.prototype.animate`，记每条动画创建时的 `document.timeline.currentTime`（帧内共用）、目标元素、属性（含 `pseudoElement`）；
// 此后每个 rAF 记每条动画的 `currentTime` 与 `pending`。从创建那一帧往后数：WAAPI 在主线程上最好是第 2 帧 `currentTime > 0`（第 1 帧定起点），
// 所以判据是 `currentTime > 0 且不 pending` 最晚出现在创建之后的第 2 帧。
import type { Page } from '@playwright/test'

export interface AnimationRec {
  readonly step: string
  /** 目标：`data-testid`，没有就取第一个 class（`.xxx`）；伪元素动画后面接 `::after` 之类。 */
  readonly target: string
  readonly prop: string
  readonly created: number
  readonly frames: { now: number; ct: number | null; pending: boolean }[]
}

/** 记录的属性：第一帧关键帧里有其中之一就记（`transform` 走合成器，`backgroundColor` 在主线程上）。 */
const TRACKED_PROPS = ['translate', 'opacity', 'scale', 'rotate', 'transform', 'backgroundColor'] as const

export async function installRecorder(page: Page): Promise<void> {
  await page.evaluate((props) => {
    type R = { step: string; target: string; prop: string; created: number; frames: { now: number; ct: number | null; pending: boolean }[]; anim: Animation }
    const w = window as unknown as { __r202?: { step: string; list: R[]; all: number[]; stop: boolean } }
    const state = { step: '', list: [] as R[], all: [] as number[], stop: false }
    w.__r202 = state
    const original = Element.prototype.animate
    Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions): Animation {
      const anim = original.call(this, keyframes, options)
      if (Array.isArray(keyframes) && keyframes.length > 0) {
        const prop = props.find((p) => p in keyframes[0]!)
        if (prop !== undefined) {
          const id = this.getAttribute('data-testid')
          const cls = typeof (this as HTMLElement).className === 'string' ? (this as HTMLElement).className.split(' ')[0] : ''
          const pseudo = typeof options === 'object' && options !== null && options.pseudoElement ? options.pseudoElement : ''
          state.list.push({ step: state.step, target: `${id ?? `.${cls}`}${pseudo}`, prop, created: Number(document.timeline.currentTime), frames: [], anim })
        }
      }
      return anim
    }
    const frame = (now: number): void => {
      if (state.stop) return
      state.all.push(now)
      for (const r of state.list) {
        if (r.frames.length >= 12) continue
        const ct = r.anim.currentTime
        r.frames.push({ now, ct: ct === null ? null : Number(ct), pending: r.anim.pending })
      }
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }, TRACKED_PROPS)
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
