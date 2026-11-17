// 170：固定定位的浮层（通知托盘、点唱机浮层）的顶边跟着工具栏让位。
//
// 官方每帧按工具栏此刻的位置写 `overlayOffsetContainer` 的上内边距（`OsuGame.cs:1720-1723`，`Toolbar.Position.Y + DrawHeight`），浮层只是跟着它走，自己没有第二条补间。
// 本仓以前给每个浮层各起一条 500 ms OutQuint 的 WAAPI `top` 补间：`top` 要走主线程布局，WAAPI 在每帧渲染更新的最前面（rAF 回调之前）走一步，
// 把布局弄脏，随后「读取段」（`frameReads`）里的第一次读几何就得把布局提前算一遍；`App.stepToolbarTween` 接着写舞台与抽屉，帧末又算一遍——
// 工具栏滑动的 500 ms 里每帧布局两遍。现在这些偏移都由 `App.stepToolbarTween` 在读取段之后的 rAF 里按同一个比例（`toolbarShownFraction`）写，
// 与抽屉的顶边（`applyToolbarOffset`）同一个来源，一帧只剩帧末那一遍布局；曲线与时长就是工具栏自己的（比例取自它的位移动画进度，500 ms OutQuint）。

import { subscribeToolbarShownFraction, toolbarShownFraction } from '../design/screenUnits.ts'

/** 工具栏显示比例为 `fraction` 时浮层的 `top`（CSS 值）；`extra` 是工具栏以下再留的间距（如点唱机浮层的 `calc(var(--s1) * 10)`）。 */
export function toolbarFollowTop(fraction: number, extra: string | null = null): string {
  const f = Math.min(Math.max(fraction, 0), 1)
  const bar = f >= 1 ? 'var(--toolbar-height)' : f <= 0 ? '0px' : `calc(var(--toolbar-height) * ${f})`
  if (extra === null) return bar
  if (f <= 0) return extra
  return `calc(${f >= 1 ? 'var(--toolbar-height)' : `var(--toolbar-height) * ${f}`} + ${extra})`
}

/** 让 `el` 的 `top` 跟着工具栏此刻的显示比例（挂上时先落一次，之后每次比例变化同步写）。返回退订函数。 */
export function followToolbarTop(el: HTMLElement, extra: string | null = null): () => void {
  const apply = (f: number): void => {
    el.style.top = toolbarFollowTop(f, extra)
  }
  apply(toolbarShownFraction())
  return subscribeToolbarShownFraction(apply)
}
