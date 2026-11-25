// 343：连击弹跳「此刻的缩放」从动画自己的进度算，不读样式。
//
// 原先 `ArgonComboCounter.svelte` 每次连击变化都 `getComputedStyle(el).transform` 读两次，取「此刻的缩放」作为下一次弹跳的起点（远端约 +0.4 ms）。
// 弹跳的关键帧只有 `scale(起点)` → `scale(1)`，缓动写在选项里，所以此刻作用在元素上的缩放 = 起点 + (1 − 起点) × 缓动后的进度。
// 进度取 `getComputedTiming().progress`（规范里它是缓动之后的值）。动画不再作用于元素（结束、取消）时 transform 回到 none，缩放为 1；
// 还没走、但 `backwards` 填充已经作用时进度为 0，缩放为起点。

/**
 * 弹跳动画此刻作用在元素上的缩放。`from`：这段弹跳的起始缩放（关键帧 `scale(from)` 缓到 1）；`animation` 为 null（从未弹过）时为 1。
 */
export function popScaleNow(animation: Animation | null, from: number): number {
  if (animation === null) return 1
  const progress = animation.effect?.getComputedTiming().progress
  if (progress === null || progress === undefined) return 1
  return from + (1 - from) * progress
}
