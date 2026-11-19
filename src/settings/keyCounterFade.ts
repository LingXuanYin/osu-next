// 255：按键计数器的显隐淡入淡出（官方 `KeyCounterDisplay.cs:41`、`:70-80`，pinned-b11b274d）。
//
// 官方 `UpdateVisibility`：`Content.FadeTo(visible ? 1 : 0, duration)`，`duration = 100`，缺省缓动 `Easing.None`（线性）；
// 新的 FadeTo 替换未完成的旧变换、从当前值起算（框架 `TargetGroupingTransformTracker.cs:121-157`，同 `modes/mania/argonCurves.ts` 的说明）；
// `AlwaysPresent = visible`：隐藏后不再占位、不再绘制。
//
// 挂在根元素上的 `use:keyCounterFade` 用一条线性的 Web Animation 把根元素的不透明度走到目标：
//   - 挂上时可见：从 0 淡入（官方 `Content` 的初值是 `Alpha = 0`，`LoadComplete` 里 FadeTo(1, 100)）；
//   - 可见变了：从此刻的不透明度线性走到目标，中途改向接着走，不从 0 重来；
//   - 淡出走完：调 `onHidden`，挂载方摘掉 DOM（对应官方 `AlwaysPresent` 为假）。
// 不用 Svelte 的 `in:` / `out:`：旧的 `{#if}` + `in:` / `out:` 在出场中途重开会从 0 重播（见 `App.svelte` 设置抽屉的说明）。
// 起点用 `animateNow`（208）定在创建那一刻；淡出用 `fill: forwards`，在摘掉之前不跳回 1。

import { animateNow } from '../design/animateNow.ts'

/** 官方 `KeyCounterDisplay.cs:41`（`duration = 100`）。 */
export const KEY_COUNTER_FADE_MS = 100

export interface KeyCounterFadeParams {
  /** 此刻应显示（官方 `visible` = `AlwaysVisible || ConfigVisibility`，`:72`）。 */
  visible: boolean
  /** 淡出走完（不透明度到 0）时调用；挂载方在这里摘掉 DOM。 */
  onHidden: () => void
}

interface ActionResult {
  update(params: KeyCounterFadeParams): void
  destroy(): void
}

interface Track {
  from: number
  to: number
  startMs: number
}

/** 记录的淡入淡出在此刻的不透明度（线性，夹在 [0, 1] 的进度里；走完保持终点，与 `fill: forwards` 一致）。 */
function alphaNow(t: Track): number {
  const p = Math.min(1, Math.max(0, (performance.now() - t.startMs) / KEY_COUNTER_FADE_MS))
  return t.from + (t.to - t.from) * p
}

export function keyCounterFade(node: HTMLElement, initial: KeyCounterFadeParams): ActionResult {
  let animation: Animation | null = null
  let target: 0 | 1 | null = null
  /** 最近一条淡入淡出的记录（线性，起点是 `animateNow` 定下的那一刻）。 */
  let track: Track | null = null
  let onHidden = initial.onHidden

  function apply(params: KeyCounterFadeParams): void {
    onHidden = params.onHidden
    const next: 0 | 1 = params.visible ? 1 : 0
    if (next === target) return
    // 起点：取自己记着的此刻不透明度，不读计算样式（官方 `FadeTo` 从 drawable 自己的 Alpha 起，不查渲染结果）。读计算样式会强制样式与排版，
    // 首挂正好落在起播那几帧里（272，20–44 ms）。淡入淡出都是线性，此刻值由记下的起点、终点、起始时刻直接算出；
    // 节点刚挂上时没有记录：显示从 0 起，隐藏从 1 起。
    const from = track ? alphaNow(track) : next === 1 ? 0 : 1
    animation?.cancel()
    target = next
    const fade = animateNow(node, [{ opacity: from }, { opacity: next }], { duration: KEY_COUNTER_FADE_MS, easing: 'linear', fill: 'forwards' })
    animation = fade
    track = { from, to: next, startMs: performance.now() }
    if (next === 0) {
      fade.onfinish = () => {
        if (animation === fade) onHidden()
      }
    }
  }

  apply(initial)
  return {
    update: apply,
    destroy() {
      animation?.cancel()
      animation = null
    },
  }
}
