// 应用级光标层的单例与浏览器宿主（17e）。逻辑在 `cursorDisplay.ts`，画光标与事件监听在 `MenuCursor.svelte`；
// 这里只做两件事：把 DOM 接成 `CursorDisplayHost`，并让 App（挂光标层、按屏幕开关）与游玩屏（登记提供者）共用同一个实例。
// 单例在模块加载时构造，但构造不碰 DOM 以外的东西；`document` 只在宿主方法里与初始的窗口聚焦状态里读。
import { CursorDisplay, type CursorDisplayHost } from './cursorDisplay.ts'
import { uiSounds } from '../audio/ui/uiSounds.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { getSetting } from '../settings/store.ts'

/** 会占着输入焦点的 `<input>` 类型（点在这些上面时键盘输入归它，官方 `FocusedDrawable != null` 的对应）；复选框、滑块、按钮不算。 */
const TEXT_ENTRY_INPUT_TYPES: ReadonlySet<string> = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number'])

/** 有文本输入元素占着焦点（文本框、文本域、可编辑区域）。 */
export function textEntryFocused(): boolean {
  const el = document.activeElement
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable || el instanceof HTMLTextAreaElement) return true
  return el instanceof HTMLInputElement && TEXT_ENTRY_INPUT_TYPES.has(el.type)
}

const domHost: CursorDisplayHost = {
  elementFromPoint: (x, y) => document.elementFromPoint(x, y),
  inputFocused: textEntryFocused,
}

// 44 E12：菜单光标的按下 / 松开点击音（官方 `MenuCursorContainer.playTapSample`）。样本 `cursorTap`；音量与音高随基准，声像随光标横向位置，见 `cursorDisplay.ts`。
export const cursorDisplay = new CursorDisplay(domHost, {
  windowActive: typeof document === 'undefined' ? true : document.hasFocus(),
  playTap: (tap) => uiSounds.play({ sample: 'cursorTap', pitch: tap.pitch, volume: tap.volume, pan: tap.pan, tag: 'cursor-tap' }),
  // #159：触屏来源时菜单光标是否仍显示（官方 `GameplayCursorDuringTouch`，`GlobalCursorDisplay.cs:60`）。
  showDuringTouch: () => getSetting(SETTINGS_SCHEMA.gameplayCursorDuringTouch),
})
