// 16b S2：Player 入场动画（官方 `Player.OnEntering`，`Player.cs:1113-1163`）里**不在 S1 `loaderTimeline.ts` 里**的那一半：
// 背景从加载页的压暗回到白，以及「整屏」与「游玩内容」两层 alpha 的合成。
//
// 官方层级（回源读 `Player.cs:222-330`，`pinned-b11b274d`）：
//   - `Player`（屏幕）整个 `ScaleTo(0.7) → ScaleTo(1, 750, OutQuint)`，`Alpha = 0` 然后 `Delay(250).FadeIn(250)`（`:1120-1125`）。
//   - 它唯一的子元素是 `GameplayClockContainer`（`:296-299`），**所有**东西都挂在它下面：玩法、HUD、故事板垫层 / 覆盖层、
//     暂停 / 失败 / 退出覆盖层（`:251,322,333,349`）。它自己 `FadeInFromZero(750, OutQuint)`（`:1159`）。
//   - 所以有效 alpha = 整屏 alpha × 游玩内容 alpha（框架 alpha 逐层相乘，推断，见 `loaderTimeline.ts`），缩放只来自整屏一层。
//   - **背景不在 Player 里**：它在 Player 下面的背景屏幕栈里，不缩放、不跟着淡入（`b.FadeColour(Color4.White, 250)`，`:1127-1131`，
//     只是把加载页压下去的 0.8 亮度线性回到白）。
//
// 本仓对应（`Gameplay.svelte`）：背景与故事板、玩法画进同一块 Pixi 画布（36c）。「Player 屏」= 故事板两层 + 玩法根，
// 重新挂到一个入场层下面整体缩放 / 淡入（`playerEntryLayers.ts`）；背景留在入场层之外，亮度回升走本文件的曲线。
// HUD 是 DOM，用同一组数值写 `opacity` / `transform`。

import { playerEntryVisualAt, BACKGROUND_DIM_BRIGHTNESS, type PlayerEntryVisual } from './loaderTimeline.ts'

/** `Player.cs:1129`：背景回到白的时长（线性，缺省 easing）。 */
export const PLAYER_ENTRY_BACKGROUND_MS = 250

/** 整个入场序列的长度：缩放与游玩内容淡入都是 750 ms（`:1123,1159`）。 */
export const PLAYER_ENTRY_TOTAL_MS = 750

/**
 * 放行那一刻起 `tMs` 毫秒，背景的亮度乘数：从放行那一刻的值线性回到 1。`tMs <= 0` 是放行时的值。
 * 缺省的起点是加载页的 0.8；悬停预览时放行（16e），起点是预览时的 1，新过渡从当前值起步（框架 `TransformTo` 语义）。
 */
export function playerEntryBackgroundBrightness(tMs: number, fromBrightness: number = BACKGROUND_DIM_BRIGHTNESS): number {
  if (!(tMs > 0)) return fromBrightness
  if (tMs >= PLAYER_ENTRY_BACKGROUND_MS) return 1
  return fromBrightness + (1 - fromBrightness) * (tMs / PLAYER_ENTRY_BACKGROUND_MS)
}

/** 一帧入场量：缩放、有效 alpha（整屏 × 游玩内容）、背景亮度。 */
export interface PlayerEntryFrame {
  scale: number
  alpha: number
  backgroundBrightness: number
  /** 整个序列是否已经走完（之后入场层回到恒等变换，不再每帧写）。 */
  done: boolean
}

/**
 * `tMs`（放行那一刻为 0）这一刻的入场量。`tMs < 0` 是「还在加载页后面等放行」：整屏不可见（alpha 0）、缩放 0.7、背景是压暗的 0.8。
 */
export function playerEntryFrameAt(tMs: number, preReleaseBrightness: number = BACKGROUND_DIM_BRIGHTNESS): PlayerEntryFrame {
  const visual: PlayerEntryVisual = playerEntryVisualAt(tMs)
  return {
    scale: visual.scale,
    alpha: visual.alpha * visual.contentAlpha,
    backgroundBrightness: playerEntryBackgroundBrightness(tMs, preReleaseBrightness),
    done: tMs >= PLAYER_ENTRY_TOTAL_MS,
  }
}
