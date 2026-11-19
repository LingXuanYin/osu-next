// 265：收掉启动等待期的加载圈（`index.html` 的 `#ow-boot-spinner`，外观与官方出处写在那里的样式注释里）。
//
// 官方 `osu.Game/Screens/Loader.cs:89-104`：准备好时撤掉还没到点的 `spinner.Show`（等待不到 200 ms 的不出现）；已经出现的 `Hide()`
// （`LoadingSpinner.cs:192-196`：整块缩到 0.6 500 ms OutQuint、透明度 250 ms OutQuint 到 0）。
// 已知偏差：官方等 `Hide()` 走完 500 ms 才推片头；这里不等，片头照常立即挂上，加载圈在它上面（`z-index` 高于片头）收掉。
// 理由：247 起冷启动片头已经比原来晚 1.7 s，不再往后推（leader 2026-11-19）；且挂载不能等定时器——装了假时钟的 spec（119、125）里定时器不走（见 `main.ts` 247 的注释）。

/** 出现前的延时（ms），与 `index.html` 里 `ow-bs-fade` 的 `animation-delay` 同一个数（官方 `Loader.cs:83` 的 200）。 */
export const BOOT_SPINNER_SHOW_DELAY_MS = 200
const OUT_QUINT = 'cubic-bezier(0.23, 1, 0.32, 1)'

/** 应用挂上之前调：没到出现时刻的直接摘掉；已经出现的照官方 `PopOut` 收掉，走完再摘。 */
export function dismissBootSpinner(doc: Document = document): void {
  const el = doc.getElementById('ow-boot-spinner')
  if (!el) return
  const fade = el.getAnimations().find((a) => (a as CSSAnimation).animationName === 'ow-bs-fade')
  const t = fade?.currentTime
  // CSS 动画的 currentTime 从动画开始（含延时）起算：小于延时就是还没出现。读不到（不支持 / 已结束被移除）按已出现处理。
  if (typeof t === 'number' && t < BOOT_SPINNER_SHOW_DELAY_MS) {
    el.remove()
    return
  }
  const box = el.querySelector<HTMLElement>('.ow-bs-box')
  const alpha = getComputedStyle(el).opacity
  const scale = box ? getComputedStyle(box).scale : '1'
  el.animate([{ opacity: alpha }, { opacity: 0 }], { duration: 250, easing: OUT_QUINT, fill: 'forwards' })
  const shrink = box?.animate([{ scale: scale === 'none' ? '1' : scale }, { scale: '0.6' }], { duration: 500, easing: OUT_QUINT, fill: 'forwards' })
  const remove = (): void => el.remove()
  if (shrink) void shrink.finished.then(remove, remove)
  else remove()
}
