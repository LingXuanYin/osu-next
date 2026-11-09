// 选歌页背景的纯函数：按住揭示的状态机、面板图的中心条带、面板取哪份难度。不碰 DOM，不起计时器（200 ms 由调用方等）。
//
// 官方参照（`pinned-b11b274d`）：
//   - `osu.Game/Screens/Select/SongSelect.cs:944-1023`：按住揭示。触发条件 :951-966；200 ms 延迟 :987；
//     拖动取消 :970-974；揭示 :976-986；恢复 :1006-1020。
//   - `osu.Game/Beatmaps/BeatmapPanelBackgroundTextureLoaderStore.cs:21`（比例常量）、`:74-84`（条带高与居中裁切）。
//   - `osu.Game/Screens/Select/PanelBeatmapSet.cs:202`：面板取 `OnlineID` 最小的难度（`MinBy`）。
// 压暗、模糊与换图时长的数值在 `./background/backgroundVisuals.ts`。

import { BACKGROUND_FADE_DURATION_MS, type BackgroundEasing } from './background/backgroundVisuals.ts'

/** 按下到揭示之间的等待（`SongSelect.cs:987`）。调用方在这段时间后调用 `fire`。 */
export const REVEAL_DELAY_MS = 200
/** 揭示时主内容的宽与缩放倍数（`SongSelect.cs:976-977`；mainContent 与 skinnableContent 同样，:980-981）。 */
export const REVEAL_CONTENT_SCALE = 1.2
/** 揭示时主内容放大的时长（`SongSelect.cs:976-977`，600 ms OutQuint）。 */
export const REVEAL_CONTENT_SCALE_MS = 600
/** 揭示时主内容淡出的时长（`SongSelect.cs:978`，200 ms OutQuint）。 */
export const REVEAL_CONTENT_FADE_OUT_MS = 200
/** 松手后恢复的时长（`SongSelect.cs:1006-1012`，500 ms OutQuint）。 */
export const REVEAL_RESTORE_MS = 500

/** `idle` 没有按住；`pending` 按住、等 200 ms；`revealed` 已揭示。 */
export type RevealState = 'idle' | 'pending' | 'revealed'

/** 转移产生的视觉效果，由接线方执行；本模块不做动画。`blur` 只给出揭示态，模糊值交给 `selectBackgroundVisual` 算。 */
export type RevealEffect =
  | { kind: 'content'; widthRatio: number; scale: number; durationMs: number; easing: BackgroundEasing }
  | { kind: 'contentOpacity'; opacity: number; durationMs: number; easing: BackgroundEasing }
  | { kind: 'footer'; visible: boolean }
  | { kind: 'blur'; revealActive: boolean; durationMs: number; easing: BackgroundEasing }

export interface RevealDownInput {
  /** 命中的是屏幕本身；面板等子项抢到 hover 时为假（`SongSelect.cs:960`）。 */
  eligible: boolean
  /** 触屏合成的右键不算（`:964`）。 */
  isTouch: boolean
  /** 轮播正在绝对滚动（`:966`）。 */
  absoluteScrolling: boolean
}

export interface RevealMachine {
  readonly state: RevealState
  /** 按下。只有 idle 且可以揭示时进入 pending。 */
  down(input: RevealDownInput): RevealEffect[]
  /** 延迟到点时由调用方调用一次。拖动中则回 idle，否则进入 revealed。 */
  fire(input: { dragging: boolean }): RevealEffect[]
  /** 松手。revealed 回 idle 并给出恢复效果；pending 与 idle 直接回 idle，没有效果。 */
  up(): RevealEffect[]
}

function revealEffects(): RevealEffect[] {
  return [
    { kind: 'content', widthRatio: REVEAL_CONTENT_SCALE, scale: REVEAL_CONTENT_SCALE, durationMs: REVEAL_CONTENT_SCALE_MS, easing: 'outQuint' },
    { kind: 'contentOpacity', opacity: 0, durationMs: REVEAL_CONTENT_FADE_OUT_MS, easing: 'outQuint' },
    { kind: 'footer', visible: false },
    { kind: 'blur', revealActive: true, durationMs: BACKGROUND_FADE_DURATION_MS, easing: 'outQuint' },
  ]
}

function restoreEffects(): RevealEffect[] {
  return [
    { kind: 'content', widthRatio: 1, scale: 1, durationMs: REVEAL_RESTORE_MS, easing: 'outQuint' },
    { kind: 'contentOpacity', opacity: 1, durationMs: REVEAL_RESTORE_MS, easing: 'outQuint' },
    { kind: 'footer', visible: true },
    { kind: 'blur', revealActive: false, durationMs: BACKGROUND_FADE_DURATION_MS, easing: 'outQuint' },
  ]
}

/** 按住揭示的状态机（`SongSelect.cs:944-1023`）。每次调用返回新数组，调用方可以随便改。 */
export function createRevealMachine(): RevealMachine {
  let state: RevealState = 'idle'
  return {
    get state() {
      return state
    },
    down({ eligible, isTouch, absoluteScrolling }) {
      if (state === 'idle' && eligible && !isTouch && !absoluteScrolling) state = 'pending'
      return []
    },
    fire({ dragging }) {
      if (state !== 'pending') return []
      if (dragging) {
        state = 'idle'
        return []
      }
      state = 'revealed'
      return revealEffects()
    },
    up() {
      if (state === 'revealed') {
        state = 'idle'
        return restoreEffects()
      }
      state = 'idle'
      return []
    },
  }
}

/** 面板图的条带：宽不变，高取「图高」与「W × 80 / 512」中较小的，居中裁切。 */
export interface PanelStripRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * 官方 `minimum_display_ratio = 512 / 80f`（`BeatmapPanelBackgroundTextureLoaderStore.cs:21`），
 * `usableHeight = ceil(W / ratio)`（:74），`min(H, usable)`（:76），裁切 y = `(H - usable) / 2`（:81，C# 整数除法）。
 * 这里写成 `ceil(W × 80 / 512)`（精确有理数）。官方是 float 除法，两者 ceil 的结果在实际图宽下相同
 * （推断：float 误差远小于 1 个像素，未在 .NET 里跑）。
 */
export function panelStripRect(imageWidth: number, imageHeight: number): PanelStripRect {
  const usable = Math.min(imageHeight, Math.ceil((imageWidth * 80) / 512))
  return { x: 0, y: Math.floor((imageHeight - usable) / 2), width: imageWidth, height: usable }
}

/**
 * 面板背景取哪份难度：`MinBy(b => b.OnlineID)`（`PanelBeatmapSet.cs:202`）。本仓的 `beatmapId` 即 `OnlineID`；
 * 缺 id 按 -1 算（官方本地谱面的 `OnlineID` 就是 -1）；id 并列取顺序里的第一个（LINQ `MinBy` 的语义）；空数组返回 null。
 */
export function pickPanelBackgroundDifficulty<T extends { beatmapId: number }>(difficulties: readonly T[]): T | null {
  let best: T | null = null
  let bestKey = 0
  for (const difficulty of difficulties) {
    const key = Number.isFinite(difficulty.beatmapId) ? difficulty.beatmapId : -1
    if (best === null || key < bestKey) {
      best = difficulty
      bestKey = key
    }
  }
  return best
}
