// 48j：整份 HUD 的显隐（官方 `HUDOverlay.updateVisibility()`，`HUDOverlay.cs:333-359`）与「切换游戏内界面」的轮换（`:400-416`）。出处逐行见 `hudVisibility.test.mts` 头注释。
//
// 观看回放时 `LocalUserPlayingState` 恒为 notPlaying（`localPlayingState.ts`），所以 HideDuringGameplay 分支里官方的 `replayLoaded ||` 不用另判。

import type { HudVisibilityMode } from '../../settings/schema.ts'
import type { LocalUserPlayingState } from '../localPlayingState.ts'

export interface HudVisibilityInput {
  /** 官方 `ShowHud.Disabled`：本仓只有 Cinema 置它（`ModCinema.cs:37-38`）。锁定时 HUD 恒隐藏，任何键都叫不回。 */
  readonly disabled: boolean
  /** 官方 `holdingForHUD`（`GlobalAction.HoldForHUD`，缺省单按 Control）。 */
  readonly holdingForHud: boolean
  readonly mode: HudVisibilityMode
  readonly playingState: LocalUserPlayingState
}

export function hudShown(input: HudVisibilityInput): boolean {
  if (input.disabled) return false
  if (input.holdingForHud) return true
  switch (input.mode) {
    case 'never':
      return false
    case 'hideDuringGameplay':
      return input.playingState !== 'playing'
    case 'always':
      return true
  }
}

/** `ToggleInGameInterface`：Never → HideDuringGameplay → Always → Never。 */
export function nextHudVisibilityMode(mode: HudVisibilityMode): HudVisibilityMode {
  switch (mode) {
    case 'never':
      return 'hideDuringGameplay'
    case 'hideDuringGameplay':
      return 'always'
    case 'always':
      return 'never'
  }
}
