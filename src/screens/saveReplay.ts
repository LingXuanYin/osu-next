// 21b-2 号票：失败层「保存成绩」钮的状态逻辑，以及 `saveReplay`（缺省 F1）动作的键位判断。纯函数，不碰 DOM、时钟、存储；
// `FailMenu.svelte` 只画，`Gameplay.svelte` 接线，`Results.svelte` 在结算页上消费同一个动作。
//
// 出处（pinned-b11b274d）：
//   - 四态（`osu.Game/Screens/Play/SaveFailedScoreButton.cs:75-107`）：下载状态 NotDownloaded / Importing / LocallyAvailable，外加「没有保存回调」：
//     已入库 → 已保存（可点、观看回放）；否则有回调 → 未保存（可点、保存成绩）、没有回调 → 回放不可用（禁用）；导入中禁用。
//     导入失败时官方回到 NotDownloaded（`:63-64`），与「未保存」同一格。
//   - 点击（`:48-68`）：LocallyAvailable 观看，NotDownloaded 开始导入，Importing 什么也不做；禁用的按钮点不动。
//   - 热键（`:117-125`、`ReplayDownloadButton.cs:114-123`）：`if (e.Repeat) return false`，`SaveReplay` 触发按钮点击；
//     结算页的 `ReplayDownloadButton` 同一套，按钮不可用时（`:155-160` 的 `Enabled = false`）点不动。
//   - 文案：英文原文照官方 tooltip（`SaveFailedScoreButton.cs:89-106`，MIT），zh / ja / ko 自译（官方译文不抄）。

import { resolveGlobalBindings, slotMatchesExactModifiers, type GlobalShortcutOverrides, type PhysicalKey } from '../settings/keybinds.ts'
import { t } from '../i18n/index.ts'
import { GameplayStrings } from '../i18n/strings/gameplay.ts'

export type SaveButtonState = 'unsaved' | 'importing' | 'saved' | 'unavailable'

export function initialSaveButtonState(input: { readonly canSave: boolean; readonly alreadySaved: boolean }): SaveButtonState {
  if (input.alreadySaved) return 'saved'
  return input.canSave ? 'unsaved' : 'unavailable'
}

export function saveButtonView(state: SaveButtonState): { readonly label: string; readonly disabled: boolean } {
  switch (state) {
    case 'unsaved':
      return { label: t(GameplayStrings.saveScore), disabled: false }
    case 'importing':
      return { label: t(GameplayStrings.saveImporting), disabled: true }
    case 'saved':
      return { label: t(GameplayStrings.saveWatchReplay), disabled: false }
    case 'unavailable':
      return { label: t(GameplayStrings.saveUnavailable), disabled: true }
  }
}

export type SaveButtonAction = 'save' | 'watch'

export function saveButtonClickAction(state: SaveButtonState): SaveButtonAction | null {
  if (state === 'unsaved') return 'save'
  if (state === 'saved') return 'watch'
  return null
}

export function saveButtonHotkeyAction(state: SaveButtonState, repeat: boolean): SaveButtonAction | null {
  return repeat ? null : saveButtonClickAction(state)
}

/** 结算页上的 `saveReplay`：等于点底栏「回放」钮，按钮可用才响应，按键重复忽略。 */
export function resultsReplayHotkeyFires(canWatchReplay: boolean, repeat: boolean): boolean {
  return canWatchReplay && !repeat
}

/** 这次按下是不是 `saveReplay`（改键面板写进 `globalShortcutOverrides`，传当前值；修饰键精确相等，同 `GlobalActionContainer.cs:22`）。 */
export function saveReplayKeyHit(trigger: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides): boolean {
  const slots = resolveGlobalBindings('inGame', overrides).get('saveReplay')
  return slots?.some((slot) => slotMatchesExactModifiers(slot, pressed, trigger)) ?? false
}
