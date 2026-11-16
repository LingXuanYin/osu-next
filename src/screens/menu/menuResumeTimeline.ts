// 主菜单从其它屏返回（官方 `LogoArriving(logo, resuming: true)`）的进场时间轴（49x）：给定时刻，返回各个量的值（纯函数，不读时钟）。
//
// 出处（pinned-b11b274d，`osu.Game/Screens/Menu/MainMenu.cs`）：
//   - `:289-297`：`Buttons.State = TopLevel`（状态本身在 `mainMenuState.ts` 的 `initialMenuState`）；`this.FadeIn(FADE_IN_DURATION, OutQuint)`；
//     `buttonsContainer.MoveTo((0, 0), FADE_IN_DURATION, OutQuint)`；`sideFlashes.Delay(FADE_IN_DURATION).FadeIn(64, InQuint)`。
//   - `:52`：`FADE_IN_DURATION = 300`。
//   - 起点：官方的屏幕对象在离开时（`OnSuspending`，`:361-370`）已经被淡到 0、按钮行移到 −800、侧翼闪光淡到 0，返回时从那里接着走；
//     本仓主菜单每次返回都是新挂载的实例（`App.svelte` 的 `menuInstance`），所以从同一个起点开始。
//
// 与 `menuExitTimeline.ts` 对称：退场逐帧值在那边，进场的在这里；`MainMenu.svelte` 用同一条可注入的交接时钟（`handoffNow()`）驱动。
// 静止值：整屏 1、按钮行 0、侧翼闪光 1、背景 x 0。
//
// 没做的（官方 `OnResuming`，`:382-402`，与按钮系统状态无关）：底部元素组 1000 ms 缩放回 1 并淡入（本仓的对应物 `MenuTipDisplay` 没有整组缩放与淡出，见 `menuExitTimeline.ts` 头注释）。

import { Easing, applyEasing } from '../../storyboard/easing.ts'

/** 官方 `FADE_IN_DURATION`（`MainMenu.cs:52`）。整屏淡入与按钮行回位的时长，也是侧翼闪光的延迟。 */
const FADE_IN_DURATION_MS = 300
/** 官方 `sideFlashes.Delay(FADE_IN_DURATION).FadeIn(64, InQuint)`（`MainMenu.cs:296`）。 */
const SIDE_FLASH_FADE_IN_MS = 64
/** 按钮行进场前所在的 x（官方 `OnSuspending` 的 `MoveTo(new Vector2(-800, 0))`，`MainMenu.cs:368`；`menuExitTimeline.ts` 的 `ROW_TRAVEL_X`）。 */
const ROW_START_X = -800
/** 135：默认背景返回的位移（官方 `BackgroundScreen`：`x_movement_amount = 50`、`TRANSITION_LENGTH = 500`，`BackgroundScreen.cs:16-18`）。
 *  主菜单去选歌页时背景屏幕栈把默认背景挂起（`OnSuspending`：`MoveToX(-50, 500, InOutQuart)`，`:66-70`），返回时 `OnResuming`：`MoveToX(0, 500, OutExpo)`（`:83-87`）。
 *  本仓主菜单每次返回是新挂载的实例，所以从挂起留下的 −50 起。单位是屏幕单位（背景屏幕栈在屏幕层里）。 */
const BACKGROUND_START_X = -50
const BACKGROUND_RESUME_MS = 500

/** 进场总时长：最长的一段（背景 500 ms）走完之后所有量都不再变化。 */
export const MENU_RESUME_MS = Math.max(FADE_IN_DURATION_MS + SIDE_FLASH_FADE_IN_MS, BACKGROUND_RESUME_MS)

export interface MenuResumeFrame {
  /** 整屏 alpha：FadeIn(300, OutQuint)。 */
  readonly screenAlpha: number
  /** 按钮行的 x（相对静止位置，CSS px）：从 −800 MoveTo(0, 300, OutQuint)。 */
  readonly buttonRowX: number
  /** 侧翼闪光的整体透明度（乘在闪光自己的包络上）：Delay(300) 之后 FadeIn(64, InQuint)。 */
  readonly sideFlashAlpha: number
  /** 135：默认背景的 x（屏幕单位，相对静止位置）：从 −50 MoveToX(0, 500, OutExpo)。 */
  readonly backgroundX: number
}

/** 进度 p = clamp(t / 时长, 0, 1)；时长 0 即 1。 */
function progress(tMs: number, durationMs: number): number {
  if (durationMs <= 0) return 1
  return Math.min(1, Math.max(0, tMs / durationMs))
}

/** 主菜单返回进场在 tMs（自进场开始起的毫秒数）的各个量。tMs 小于 0 按 0 算。 */
export function menuResumeAt(tMs: number): MenuResumeFrame {
  const k = applyEasing(Easing.OutQuint, progress(tMs, FADE_IN_DURATION_MS))
  return {
    screenAlpha: k,
    buttonRowX: ROW_START_X * (1 - k),
    sideFlashAlpha: applyEasing(Easing.InQuint, progress(tMs - FADE_IN_DURATION_MS, SIDE_FLASH_FADE_IN_MS)),
    backgroundX: BACKGROUND_START_X * (1 - applyEasing(Easing.OutExpo, progress(tMs, BACKGROUND_RESUME_MS))),
  }
}
