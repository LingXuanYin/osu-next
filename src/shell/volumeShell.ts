// 38f：壳层的音量控制器单例（官方全局只有一个 `VolumeOverlay`，`OsuGame.cs` 持有它）。
// `App.svelte` 挂浮层并接键盘与全局滚轮；`Gameplay.svelte`（游玩屏自己的滚轮）与 `Toolbar.svelte`（音乐按钮上的滚轮）共用这一个。
// 逻辑在 `volumeControl.ts`，这里只是把控制器创建一次、再给 DOM 滚轮事件一个入口。

import { BLOCK_ALT_SCROLL_VOLUME_ATTRIBUTE, createVolumeController, decideWheelVolume, settingsVolumeBus, wheelScrollDelta, type VolumeController, type WheelScreen } from './volumeControl.ts'

export const volumeController: VolumeController = createVolumeController(settingsVolumeBus())

/** `WheelEvent` 里这里要用的几个字段（单测直接构造）。 */
export interface WheelEventLike {
  readonly deltaY: number
  readonly deltaMode: number
  readonly altKey: boolean
  preventDefault(): void
}

/**
 * 一次滚轮事件按所在屏幕的规则决定调不调音量（`decideWheelVolume`），调就交给控制器、并 `preventDefault`（官方 `OnScroll` 返回 true）。
 * 返回是否处理。`isPaused`、`locksVolume` 只对游玩屏有意义。
 */
export function applyVolumeWheel(
  controller: VolumeController,
  e: WheelEventLike,
  screen: WheelScreen,
  flags: { readonly isPaused: boolean; readonly locksVolume: boolean },
  nowMs: number,
): boolean {
  const { scrollDeltaY, isPrecise } = wheelScrollDelta(e.deltaY, e.deltaMode)
  const decision = decideWheelVolume({ screen, altKey: e.altKey, isPaused: flags.isPaused, locksVolume: flags.locksVolume, scrollDeltaY, isPrecise })
  if (!decision.adjust) return false
  const handled = controller.adjustFromWheel(decision.delta, decision.isPrecise, nowMs)
  if (handled) e.preventDefault()
  return handled
}

/** 指针下的元素或它的祖先带 `data-block-alt-scroll-volume`（官方 `hoveredDrawables.Any(d => d is IBlockGlobalAltScrollVolume)`，`ScrollAdjustsVolume.cs`）。只在 DOM 里有意义。 */
export function altScrollVolumeBlockedAt(target: EventTarget | null): boolean {
  return typeof Element !== 'undefined' && target instanceof Element && target.closest(`[${BLOCK_ALT_SCROLL_VOLUME_ATTRIBUTE}]`) !== null
}

/**
 * 目标到根之间有没有「自己真的能滚」的元素（`overflow-y: auto|scroll` 且内容比盒子高）。官方 `OsuScrollContainer.OnScroll`（`OsuScrollContainer.cs:60-66`）：
 * 非 Alt 时自己先收滚轮（框架的 `ScrollContainer.OnScroll` 有内容就收、到了边界也返回真），Alt 放行给音量。
 * 75 起结算页不再走这里：官方 `ResultsScreen.OnScroll`（`:524-531`）整屏收下非 Alt 滚轮，`decideWheelVolume` 的结算页分支直接只认 Alt（此前这里要求「真的能滚」，
 * 统计面板展开时内容没溢出，滚轮就落到音量上）。仍走这里的是 intro / 菜单 / 过渡屏：那里「有内容就收」与「真的能滚」在本仓只差没溢出的容器，暂未对齐。
 * 只在 DOM 里有意义，没有单测。
 */
export function hasScrollableAncestor(target: EventTarget | null): boolean {
  for (let el: Element | null = target instanceof Element ? target : null; el && el !== document.body; el = el.parentElement) {
    if (!(el instanceof HTMLElement) || el.scrollHeight <= el.clientHeight) continue
    const overflowY = getComputedStyle(el).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll') return true
  }
  return false
}

/** 工具栏音乐按钮上的滚轮（官方 `ToolbarMusicButton.OnScroll`，:105-110）：先选中 Master（`FocusMasterVolume`），再调主音量。任何屏幕、不看 Alt。 */
export function applyMusicButtonWheel(controller: VolumeController, e: WheelEventLike, nowMs: number): boolean {
  const { scrollDeltaY, isPrecise } = wheelScrollDelta(e.deltaY, e.deltaMode)
  if (scrollDeltaY === 0) return false
  controller.selectMeter('master')
  const handled = controller.adjustFromWheel(scrollDeltaY, isPrecise, nowMs)
  if (handled) e.preventDefault()
  return handled
}
