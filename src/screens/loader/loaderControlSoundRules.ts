// 44 段 D（C3 / C4）：加载设置组（`LoaderSettingsGroups.svelte`）与回放设置面板（`WatchControls.svelte`）里的复选框、滑条的音效规则。纯函数，不碰 DOM。
// 出处（pinned-b11b274d）：
//   · 滑条刻度音 `OsuSliderBar.cs:52-84`（`PlayerSliderBar` ← `SettingsSlider` ← `OsuSliderBar`）：用户改值才响（`OnUserChange`）；`Clock.CurrentTime - lastSampleTime <= 30` 不播（`:66`，
//     严格大于才播）；值没变不播（`:69`）；音高 `0.99 + RNG(0.02) + NormalizedValue × 0.2`，`NormalizedValue` 为 0 或 1 时再 −0.5（`:77-81`，故意压低）；
//   · 滑条的悬停加点击 `RoundedSliderBar.cs:120`（`HoverClickSounds`，缺省样本集）；点击在拖动之后不响：滑条处理 `DragStart`，`DragBlocksClick` 为真，
//     框架在按住后移出按下位置超过 `ClickDragDistance` = 10 就开始拖动（`MouseButtonEventManager.cs:58`、`:92`、`:130`）；
//   · 复选框 `OsuCheckbox.cs:63`（`HoverSounds`，只悬停）、`:94-95`（载入 `check-on` / `check-off`）、`:110-121`（`OnUserChange`：用户改值才响，勾选 on、取消 off）。
// 官方 `PlayerCheckbox` 在 `OsuCheckbox` 之上只改颜色（`PlayerCheckbox.cs:12-25`），`PlayerSliderBar` 只改颜色（`PlayerSliderBar.cs:27-34`），音效不变。

/** 滑条刻度音的节流（`OsuSliderBar.cs:66`），毫秒；严格大于才播。 */
export const SLIDER_TICK_DEBOUNCE_MS = 30
/** 框架 `ClickDragDistance`（`MouseButtonEventManager.cs:58`），像素。 */
export const CLICK_DRAG_DISTANCE_PX = 10

/** 滑条刻度音的音高倍率：`random` 取 [0, 1)（官方 `RNG.NextDouble(0.02f)`）。 */
export function sliderTickPitch(normalized: number, random: number): number {
  let pitch = 0.99 + random * 0.02 + normalized * 0.2
  if (normalized === 0 || normalized === 1) pitch -= 0.5
  return pitch
}

/** 复选框用户改值的那一声。 */
export function checkToggleSample(checked: boolean): 'checkOn' | 'checkOff' {
  return checked ? 'checkOn' : 'checkOff'
}

/** 按下位置到当前位置超过 10 px（严格大于，`MouseButtonEventManager.cs:92`）即开始拖动，之后的点击被挡掉。 */
export function dragBlocksClick(downX: number, downY: number, x: number, y: number): boolean {
  return Math.hypot(x - downX, y - downY) > CLICK_DRAG_DISTANCE_PX
}
