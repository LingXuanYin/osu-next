// 51 R2 / P2-47：`pauseGameplay`（inGame 类，缺省鼠标中键）在实况游玩里的键位判断与落点。纯函数；`Gameplay.svelte` 接线。
//
// 出处（pinned-b11b274d）：
//   - 游玩中（`HoldForMenuButton.cs:320-332`，`OnPressed` 的 `PauseGameplay` 分支）：与 Back 同一套，重复键不处理、已装载回放时返回 false（交给回放播放器，
//     本仓是 `togglePauseReplay`），否则 Confirm → `PerformExit(true)` → `Pause()`。无菜单时请求暂停，与 `Gameplay.svelte` 的 `handleBackCommand` 无菜单分支同一条路。
//     13hm 起这条路经右下按钮的控制器（`Gameplay.svelte` 的 `pressHoldForMenu` → `hud/holdForMenuModel.ts`）：设置「必须按住键才能暂停游玩」开着时要按住满激活时长，关着时立即触发。
//   - 暂停层开着（`PauseOverlay.cs:25-33`）：触发第一个按钮（继续），与该层返回键的落点相同（`gameplayMenu.ts` 的 `backButtonIndex`）。
//   - 失败层：`FailOverlay` 不处理 `PauseGameplay`。

import { resolveGlobalBindings, slotMatchesExactModifiers, type GlobalShortcutOverrides, type PhysicalKey } from '../settings/keybinds.ts'
import type { GameplayMenuKind } from './gameplayPlayState.ts'

/** 这次按下是不是 `pauseGameplay`（改键面板写进 `globalShortcutOverrides`，传当前值；修饰键精确相等，同 `GlobalActionContainer.cs:22`）。 */
export function pauseGameplayKeyHit(trigger: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides): boolean {
  const slots = resolveGlobalBindings('inGame', overrides).get('pauseGameplay')
  return slots?.some((slot) => slotMatchesExactModifiers(slot, pressed, trigger)) ?? false
}

export type PauseGameplayAction = 'pause' | 'continue'

export function pauseGameplayAction(input: { readonly menuKind: GameplayMenuKind | null; readonly watching: boolean; readonly repeat: boolean }): PauseGameplayAction | null {
  if (input.watching || input.repeat) return null
  if (input.menuKind === null) return 'pause'
  return input.menuKind === 'pause' ? 'continue' : null
}
