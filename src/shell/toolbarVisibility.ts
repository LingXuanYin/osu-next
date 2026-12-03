// 118 A-03：工具栏显隐的状态机（纯函数）。官方出处（`pinned-b11b274d`）：
//   · `Toolbar.cs:274-285`：`hiddenByUser`（用户用 ToggleToolbar 收起过）时，自动的 Show 不生效；
//   · `Toolbar.cs:308-310`：ToggleToolbar = 先记 `hiddenByUser = 此刻是否可见`，再翻转可见性；
//   · `MainMenu.cs:56` `HideOverlaysOnEnter => Buttons.State == Initial`，进屏时 `OsuGame.cs:1812-1815` 据此 `CloseAllOverlays()`（连带 `Toolbar.Hide()`，`:339`）或 `Toolbar.Show()`；
//   · `ButtonSystem.cs:462-475`：回到 Initial，`buttonArea.Alpha × 150` ms 后 Hide；`:488-505`：从 Initial 展开，200 ms 后（与 logo Impact 同时）Show。
// 游玩中、intro、重开前、向导等另外几种「工具栏不出现」由 `App.svelte` 叠在这份状态外面（它们各有自己的官方依据，见那里的注释）。

export interface ToolbarVisibility {
  /** 官方 `State.Value == Visible`。 */
  readonly visible: boolean
  /** 官方 `hiddenByUser`。 */
  readonly hiddenByUser: boolean
}

export const INITIAL_TOOLBAR_VISIBILITY: ToolbarVisibility = { visible: false, hiddenByUser: false }

/** 自动的 Show（进屏、主菜单展开）。用户收起过就不生效。 */
export function showToolbar(state: ToolbarVisibility): ToolbarVisibility {
  if (state.hiddenByUser || state.visible) return state
  return { ...state, visible: true }
}

export function hideToolbar(state: ToolbarVisibility): ToolbarVisibility {
  if (!state.visible) return state
  return { ...state, visible: false }
}

/** Ctrl+T。 */
export function toggleToolbarByUser(state: ToolbarVisibility): ToolbarVisibility {
  return { visible: !state.visible, hiddenByUser: state.visible }
}

export type MenuStage = 'initial' | 'topLevel' | 'play'

export interface ToolbarStep {
  readonly action: 'show' | 'hide'
  readonly delayMs: number
}

/** TopLevel 时按钮区的不透明度（官方 `buttonArea.Alpha`），用于收起时的延迟。 */
const TOP_LEVEL_BUTTON_AREA_ALPHA = 1
const COLLAPSE_HIDE_DELAY_PER_ALPHA_MS = 150
const EXPAND_SHOW_DELAY_MS = 200

/** 主菜单按钮系统从 `from`（`null` = 这一屏刚到达）变到 `to` 时，工具栏要做什么、延迟多久；没变化返回 null。 */
export function menuStageToolbarStep(from: MenuStage | null, to: MenuStage): ToolbarStep | null {
  if (from === null) return { action: to === 'initial' ? 'hide' : 'show', delayMs: 0 }
  // #87：TopLevel 与 Play 之间互换不动工具栏（官方 `updateLogoState` 只在进出 Initial 时 Show / Hide，`ButtonSystem.cs:462-505`）。
  if (from === to || (from !== 'initial' && to !== 'initial')) return null
  if (to !== 'initial') return { action: 'show', delayMs: EXPAND_SHOW_DELAY_MS }
  return { action: 'hide', delayMs: TOP_LEVEL_BUTTON_AREA_ALPHA * COLLAPSE_HIDE_DELAY_PER_ALPHA_MS }
}
