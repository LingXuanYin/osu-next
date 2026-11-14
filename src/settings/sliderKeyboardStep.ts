// 48v：滑条聚焦时 ←/→ 每次走 (Max − Min) / 20，即 5%。
//
// 官方 `SliderBar.OnKeyDown`（osu-framework `SliderBar.cs:185-211`）：没设 `KeyboardStep` 的滑条，步长 = (最大值 − 最小值) / 20（`:193`），加减后由 `BindableNumber`
// 夹在范围内、按精度取整（精度 0.01：37% + 5% = 42%，不对齐到 5 的倍数）。过渡屏右栏与回放设置面板的压暗、模糊、连击色归一化（`VisualSettings.cs:25-44`）、
// 设置页的连击色归一化（`BeatmapSettings.cs:53-58`）都没设 `KeyboardStep`，所以用这一个。设置页的背景压暗、模糊官方显式 `KeyboardStep = 0.01`（`BackgroundSettings.cs:26`、`:33`），不挂它。
//
// 原生 `<input type="range">` 的方向键只走一格 `step`，而鼠标拖动要保持 1% 的精度（`step` 仍是 1），所以方向键在这里接管：算出新值写回 `value`，
// 再派发 `input`、`change` 两个事件（原生用键盘改值时同样先后派发这两个），挂在这个元素上的 `oninput`（写存储）、刻度音（`input`）、恢复默认钮的状态都照常走，不另起路径。
// 官方悬停但没聚焦时也接方向键（`:190` 的 `IsHovered`），本仓滑条只在聚焦时接，那一支不做。

/** 官方未设 `KeyboardStep` 时的分母（`SliderBar.cs:193`）。 */
export const KEYBOARD_STEP_DIVISIONS = 20

/** 走一步之后的值：加减 (max − min) / 20，夹在 [min, max]（`BindableNumber.Add` 的夹取）。 */
export function keyboardSteppedValue(current: number, direction: -1 | 1, min: number, max: number): number {
  const step = (max - min) / KEYBOARD_STEP_DIVISIONS
  return Math.min(max, Math.max(min, current + direction * step))
}

/** Svelte action：挂在 `<input type="range">` 上。 */
export function sliderKeyboardStep(node: HTMLInputElement): { destroy(): void } {
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    // Ctrl / Alt / Meta + 方向键是浏览器与系统的组合键（Alt+← 后退），交还给它们。
    if (e.ctrlKey || e.altKey || e.metaKey) return
    e.preventDefault()
    const min = Number(node.min === '' ? 0 : node.min)
    const max = Number(node.max === '' ? 100 : node.max)
    const current = Number(node.value)
    const next = keyboardSteppedValue(current, e.key === 'ArrowRight' ? 1 : -1, min, max)
    if (next === current) return
    node.value = String(next)
    node.dispatchEvent(new Event('input', { bubbles: true }))
    node.dispatchEvent(new Event('change', { bubbles: true }))
  }
  node.addEventListener('keydown', onKeyDown)
  return {
    destroy() {
      node.removeEventListener('keydown', onKeyDown)
    },
  }
}
