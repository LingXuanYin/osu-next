// 主菜单进选歌页时的退场（D319）的纯时间轴：给定时刻，返回各个量的值（纯函数，不读时钟）。
//
// 出处（pinned-b11b274d）：
//   - MainMenu.cs:361-377（OnSuspending）：整屏 FadeOut(400, InSine)；按钮行 MoveTo(-800, 0, 400, InSine)；
//     侧翼闪光 FadeOut(64, OutQuint)；底部元素组 ScaleTo(0.9, 1000, OutQuint) 与 FadeOut(500, OutQuint)；
//     支持者显示 FadeOut(500, OutQuint)。
//   - MainMenuButton.cs:340-343（ContractStyle = 1）：宽度 ResizeTo(0, 400, InSine)，透明度 FadeOut(800) 无缓动即线性；
//     ContractStyle 在 :387-389 由 EnteringMode 设置。
//
// 本仓主菜单上对应的元素（段 A 只读核过，接线在段 B）：整屏与按钮行没有退场（App.svelte:940-1000 的 `{#if screen.name}` 链切屏，
// 主菜单在切到选歌页时立即卸载）；侧翼闪光有包络（menuKiai.ts），没有 64 ms 退场；按钮收起是 CSS 过渡（MainMenuButton.svelte:67-74，
// ease-out-expo），不是 ContractStyle 的 400 ms InSine 与 800 ms 线性；底部元素组的对应物是 MenuTipDisplay（MainMenu.svelte:741，见同文件 :684 注释），
// 没有整组缩放与淡出；supporterDisplay 没有对应元素（全仓 grep 无 supporter）。这些量照算，接线时再决定用不用。
// 静止值：整屏 1、按钮宽 1、按钮 alpha 1、侧翼 1、底部缩放 1、底部与支持者 alpha 1，按钮行 0。

import { Easing, applyEasing } from '../../storyboard/easing.ts'

/** 整屏 400 ms（MainMenu.cs:367 的 FADE_OUT_DURATION 在 :54）。 */
const SCREEN_MS = 400
/** 按钮行左移与宽度收缩（MainMenu.cs:368；MainMenuButton.cs:341）。 */
const ROW_AND_WIDTH_MS = 400
/** 按钮 alpha（MainMenuButton.cs:342）。 */
const BUTTON_ALPHA_MS = 800
/** 按钮行左移的距离（MainMenu.cs:368 MoveTo(new Vector2(-800, 0))）。 */
const ROW_TRAVEL_X = -800
/** 侧翼闪光（MainMenu.cs:370）。 */
const SIDE_FLASH_MS = 64
/** 底部元素组的缩放（MainMenu.cs:372-373）。 */
const BOTTOM_SCALE_MS = 1000
const BOTTOM_SCALE_TO = 0.9
/** 底部元素组与支持者显示的淡出（MainMenu.cs:374、:376-377）。 */
const FADE_OUT_500_MS = 500
/** 151：默认背景被挂起（主菜单的背景屏 `BackgroundScreenDefault` 在背景屏幕栈里被选歌页的背景压下）：`OnSuspending` → `MoveToX(-50, 500, InOutQuart)`
 *  （`osu.Game/Screens/BackgroundScreen.cs:16-18` 的 `x_movement_amount`、`TRANSITION_LENGTH`，`:66-70`）。单位是屏幕单位，与 135 的返回同一轴。 */
const BACKGROUND_SUSPEND_X = -50
const BACKGROUND_SUSPEND_MS = 500

/** 退场总时长：最长的一段（底部元素组缩放 1000 ms）走完之后所有量都不再变化，主菜单这时才可以卸载。 */
export const MENU_EXIT_MS = Math.max(
  SCREEN_MS,
  ROW_AND_WIDTH_MS,
  BUTTON_ALPHA_MS,
  SIDE_FLASH_MS,
  BOTTOM_SCALE_MS,
  FADE_OUT_500_MS,
  BACKGROUND_SUSPEND_MS,
)

export interface MenuExitFrame {
  /** 整屏 alpha：FadeOut(400, InSine)。 */
  readonly screenAlpha: number
  /** 按钮行的 x（相对静止位置，CSS px）：MoveTo(-800, 400, InSine)。 */
  readonly buttonRowX: number
  /** 按钮宽度系数（0..1，乘 initialSize.X）：ResizeTo(0, 400, InSine)，ContractStyle = 1。 */
  readonly buttonWidthFactor: number
  /** 按钮 alpha：FadeOut(800)，线性。 */
  readonly buttonAlpha: number
  /** 侧翼闪光 alpha：FadeOut(64, OutQuint)。 */
  readonly sideFlashAlpha: number
  /** 底部元素组缩放：ScaleTo(0.9, 1000, OutQuint)。 */
  readonly bottomElementsScale: number
  /** 底部元素组 alpha：FadeOut(500, OutQuint)。 */
  readonly bottomElementsAlpha: number
  /** 支持者显示 alpha：FadeOut(500, OutQuint)。 */
  readonly supporterAlpha: number
  /** 151：默认背景的 x（屏幕单位，相对静止位置）：MoveToX(-50, 500, InOutQuart)。 */
  readonly backgroundX: number
}

/** 进度 p = clamp(t / 时长, 0, 1)；时长 0 即 1。 */
function progress(tMs: number, durationMs: number): number {
  if (durationMs <= 0) return 1
  return Math.min(1, Math.max(0, tMs / durationMs))
}

/** D319 的主菜单退场在 tMs（自退场开始起的毫秒数）的各个量。tMs 小于 0 按 0 算。 */
export function menuExitAt(tMs: number): MenuExitFrame {
  const rowAndWidth = applyEasing(Easing.InSine, progress(tMs, ROW_AND_WIDTH_MS))
  return {
    screenAlpha: 1 - applyEasing(Easing.InSine, progress(tMs, SCREEN_MS)),
    buttonRowX: ROW_TRAVEL_X * rowAndWidth,
    buttonWidthFactor: 1 - rowAndWidth,
    buttonAlpha: 1 - applyEasing(Easing.None, progress(tMs, BUTTON_ALPHA_MS)),
    sideFlashAlpha: 1 - applyEasing(Easing.OutQuint, progress(tMs, SIDE_FLASH_MS)),
    bottomElementsScale: 1 + (BOTTOM_SCALE_TO - 1) * applyEasing(Easing.OutQuint, progress(tMs, BOTTOM_SCALE_MS)),
    bottomElementsAlpha: 1 - applyEasing(Easing.OutQuint, progress(tMs, FADE_OUT_500_MS)),
    supporterAlpha: 1 - applyEasing(Easing.OutQuint, progress(tMs, FADE_OUT_500_MS)),
    backgroundX: BACKGROUND_SUSPEND_X * applyEasing(Easing.InOutQuart, progress(tMs, BACKGROUND_SUSPEND_MS)),
  }
}
