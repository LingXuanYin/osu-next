// 121（C-08）：结算页底栏按钮的按下与点击反馈，照官方 `OsuAnimatedButton`（pinned-b11b274d，`osu.Game/Graphics/UserInterface/OsuAnimatedButton.cs`）：
//   - 悬停：白 0.1 的加色层 500 ms OutQuint 淡入淡出（`:101-111`）——纯 CSS（`Results.svelte` 的 `.bb-hover`）；
//   - 点击：加色层闪到白 0.3、800 ms OutQuint 回到 0.1；不是鼠标悬停着点的（键盘 / `TriggerClick`）另外从 1 起 1600 ms 淡出（`:113-120`）；
//   - 按下：内容 2000 ms OutQuint 缩到 0.75，松开 1000 ms OutElastic 回到 1（`:123-136`）——这里只切 `pressed` 类，过渡写在 CSS。
// 只认鼠标主键的按下（官方 `OnMouseDown`）；键盘激活没有缩放。

import { animateNow } from '../../design/animateNow.ts'
import { linearEasingCss, outQuint } from '../../design/officialEasing.ts'

const OUT_QUINT = linearEasingCss(outQuint, 20)

export function osuAnimatedButton(node: HTMLButtonElement): { destroy(): void } {
  const layer = (): HTMLElement | null => node.querySelector<HTMLElement>('.bb-hover')

  function onClick(): void {
    const el = layer()
    if (!el || node.disabled) return
    animateNow(el, [{ backgroundColor: 'rgb(255 255 255 / 0.3)' }, { backgroundColor: 'rgb(255 255 255 / 0.1)' }], { duration: 800, easing: OUT_QUINT })
    if (!node.matches(':hover')) animateNow(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 1600 })
  }

  function release(): void {
    node.classList.remove('pressed')
    window.removeEventListener('pointerup', release, true)
    window.removeEventListener('pointercancel', release, true)
  }

  function onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || node.disabled) return
    node.classList.add('pressed')
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
  }

  node.addEventListener('click', onClick)
  node.addEventListener('pointerdown', onPointerDown)
  return {
    destroy() {
      node.removeEventListener('click', onClick)
      node.removeEventListener('pointerdown', onPointerDown)
      release()
    },
  }
}
