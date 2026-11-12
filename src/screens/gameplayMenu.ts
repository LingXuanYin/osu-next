// 21b-1 号票（失败层与失败后的流程）：游戏内菜单（暂停层、失败层）的纯逻辑。`GameplayMenu.svelte` 只负责画，
// 按钮集合、键盘选择、返回键落点、重试计数、歌曲进度都在这里，node 里可以穷举；`Gameplay.svelte` 只做接线。
//
// 出处（pinned-b11b274d，`osu.Game/Screens/Play/`）：
//   - 按钮与顺序：暂停层 Continue / Retry / Quit（`Player.cs:522-525`）；失败层 Retry / Quit（`Player.cs:323-325`）。
//     官方 Retry 只在 `AllowUserInteraction` 时挂，本仓没有这个开关，两层的按钮恒在。
//   - 键盘（`GameplayMenuOverlay.cs:209-231`）：SelectPrevious / SelectNext 循环；Select 触发选中项（`SelectAction`，
//     `:66`，`InternalButtons.Selected?.TriggerClick()`）；Back 触发 `BackAction`。
//   - 无选中时的起点（`SelectionCycleFillFlowContainer.cs:23-37`）：SelectNext 落到第一个，SelectPrevious 落到最后一个。
//   - 返回键（`GameplayMenuOverlay.cs:53-61`）：基类 `Buttons.Last()`，即失败层的退出；暂停层覆写为 `Buttons.First()`，
//     即继续（`PauseOverlay.cs:17-23`）。
//   - 点击：`AddButton` 的 `action?.Invoke(); Hide();`（`GameplayMenuOverlay.cs:199-203`）。
//   - 重试次数（`PlayerLoader.cs:554-556`）：第一局是 0，之后每重开一次加一。
//   - 歌曲进度（`GameplayMenuOverlay.cs:270-279`，`getSongProgress()`）：(时钟 − 第一个物件的开始) / (最后一个物件的结束
//     − 第一个物件的开始) × 100，`(int)` 截断后钳到 0..100；区间长为 0 时为 0。
//   - 键位：读 `keybinds.ts` 的 general 槽（selectPrevious、selectNext、select、back，`keybinds.ts` 缺省表），修饰键精确相等。
//     同一个键同时落在多个槽时，按 previous → next → back → select 的顺序取第一个（返回键必须总能暂停或退出）。

import { slotMatchesExactModifiers, type PhysicalKey, type Slot } from '../settings/keybinds.ts'
import type { GameplayMenuKind } from './gameplayPlayState.ts'
import { t } from '../i18n/index.ts'
import { GameplayStrings } from '../i18n/strings/gameplay.ts'

export type MenuButtonId = 'continue' | 'retry' | 'quit'

export interface MenuButtonSpec {
  readonly id: MenuButtonId
  readonly label: string
  /** 沿用 `PauseMenu` 的 testid；失败层的 testid 是 21b-1 新定的（票面「失败层用 `fail-menu`、`fail-retry`、`fail-quit`」）。 */
  readonly testid: string
}

// 文案：英文原文照官方 `GameplayMenuOverlayStrings`（MIT），zh / ja / ko 自译（官方译文不抄）。`label` 用 getter：模板读它时才取词，语言切换后随之更新。
const PAUSE_BUTTONS: readonly MenuButtonSpec[] = [
  { id: 'continue', get label() { return t(GameplayStrings.menuContinue) }, testid: 'pause-resume' },
  { id: 'retry', get label() { return t(GameplayStrings.menuRetry) }, testid: 'pause-restart' },
  { id: 'quit', get label() { return t(GameplayStrings.menuQuit) }, testid: 'pause-quit' },
]

const FAIL_BUTTONS: readonly MenuButtonSpec[] = [
  { id: 'retry', get label() { return t(GameplayStrings.menuRetry) }, testid: 'fail-retry' },
  { id: 'quit', get label() { return t(GameplayStrings.menuQuit) }, testid: 'fail-quit' },
]

export function menuButtonsFor(kind: GameplayMenuKind): readonly MenuButtonSpec[] {
  return kind === 'pause' ? PAUSE_BUTTONS : FAIL_BUTTONS
}

/** 键盘选择的下一个位置（`null` = 还没有选中）。两端循环；无选中时，下键落到第一个、上键落到最后一个。 */
export function nextMenuSelection(current: number | null, count: number, direction: 'next' | 'previous'): number | null {
  if (count <= 0) return null
  if (current === null || current < 0 || current >= count) return direction === 'next' ? 0 : count - 1
  if (direction === 'next') return current + 1 === count ? 0 : current + 1
  return current === 0 ? count - 1 : current - 1
}

/** 确认键在露出中的菜单里的结果（裁定 g：Space、Enter 不能让同一个按钮触发两次）。
 *  有选中：触发选中项，并吞掉这次按下——焦点在按钮上时，不吞就会再由浏览器发一次原生点击（Enter 的 keydown 默认动作、Space 的 keyup 点击）。
 *  自动重复（按住不放）：吞掉，但不触发。没有选中：什么都不做，也不吞（原生行为照旧）。 */
export function menuSelectOutcome(selection: number | null, repeat: boolean): { readonly activate: number | null; readonly preventDefault: boolean } {
  if (selection === null) return { activate: null, preventDefault: false }
  return { activate: repeat ? null : selection, preventDefault: true }
}

/** 返回键落在哪个按钮上（索引）：暂停层是第一个（继续），失败层是最后一个（退出）。 */
export function backButtonIndex(kind: GameplayMenuKind, count: number): number {
  return kind === 'pause' ? 0 : count - 1
}

export type MenuCommand = 'previous' | 'next' | 'select' | 'back'

/** `keybinds.ts` general 槽里与菜单相关的四条（`resolveGlobalBindings('general', …)` 的结果）。 */
export interface MenuBindings {
  readonly selectPrevious: readonly Slot[]
  readonly selectNext: readonly Slot[]
  readonly select: readonly Slot[]
  readonly back: readonly Slot[]
}

/** 一次按下对应的菜单命令；没有命中任何槽时为 null。`pressedKeys` 是按下时的全部键（修饰键精确相等要用）。
 *  侧键（缺省 back 槽里的 `mouseback`）与键盘走同一套匹配（裁定 f）：`Gameplay.svelte` 的 `onGlobalPointerdown` 直接调它。 */
export function menuCommandFor(key: PhysicalKey, pressedKeys: ReadonlySet<PhysicalKey>, bindings: MenuBindings): MenuCommand | null {
  const hit = (slots: readonly Slot[]): boolean => slots.some((slot) => slotMatchesExactModifiers(slot, pressedKeys, key))
  if (hit(bindings.selectPrevious)) return 'previous'
  if (hit(bindings.selectNext)) return 'next'
  if (hit(bindings.back)) return 'back'
  if (hit(bindings.select)) return 'select'
  return null
}

/** 同一张谱面重开一次加一（`PlayerLoader.cs:554-556`）：第一局是 0。 */
export function retryCountAfterRestart(retries: number): number {
  return retries + 1
}

/** 游玩范围的两端（毫秒）：第一个物件的开始、所有物件结束时刻的最大值（`IBeatmap.cs:199-208`，`CalculatePlayableBounds`）。 */
export interface PlayableBounds {
  readonly startMs: number
  readonly endMs: number
}

/** 歌曲进度（整数百分比），照官方 `getSongProgress()`：区间长为 0 时为 0；否则 `(int)Math.Clamp(…, 0, 100)`。 */
export function songProgressPercent(trackTimeMs: number, bounds: PlayableBounds): number {
  const length = bounds.endMs - bounds.startMs
  if (length === 0) return 0
  const raw = ((trackTimeMs - bounds.startMs) / length) * 100
  return Math.trunc(Math.min(100, Math.max(0, raw)))
}
