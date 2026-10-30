// 32c 第二阶段（第一阶段审查裁定 4）：设置抽屉搜索框的常驻焦点。DOM 的读取与 `focus()` 调用留在 `SettingsScreen.svelte`，
// 这里只放可以脱离浏览器测的判断。
//
// 官方：打开设置时搜索框 `TakeFocus()` 并 `HoldFocus = true`（`osu.Game/Overlays/SettingsPanel.cs:190-191`）；`FocusedTextBox.RequestsFocus => HoldFocus`
// （`osu.Game/Graphics/UserInterface/FocusedTextBox.cs:103`）；框架每帧在没有 drawable 持有焦点时把焦点交给第一个 `RequestsFocus` 的
// （`osu-framework/Input/InputManager.cs:506-507`、`:1085-1097`）。所以改键录完、点了不收焦点的地方之后，再打字仍进搜索框。
//
// 本仓没有每帧仲裁，只在两个离散时机交还焦点：打开时（`SettingsScreen.svelte` 的 `onMount`，已有）；之后每次按下可打印字符时——
// 焦点在 `document.body`（还没有任何元素持有焦点），或在抽屉里一个不收文字的控件上（按钮、复选框、滑块、下拉），就把焦点交给搜索框，字照常进去。
//
// 复用 `src/screens/songSelectSearchFocus.ts`（43l，选歌页已经这样做过）的 `shouldForwardKey`：转发判断本身，只看事件与目标
// （不转发输入法组合键、已被处理的键、Ctrl/Alt/Meta 组合、空格、文本框、触屏指针）；哪些键值得转发沿用它的 `isForwardableKey`。
// 不能照搬的是 ctx 里的两项，由抽屉自己给：
//   · `overlayOpen`：选歌页里指「任一浮层开着」，抽屉里要的正是「抽屉开着」，所以这里固定传 false（抽屉与通知托盘互斥，见 `App.svelte`；
//     点唱机浮层与抽屉同时开着的情形没有入口，不处理）；
//   · `targetInScope`：选歌页是 body 或选歌页根节点之内，抽屉是 body 或抽屉根节点（`settings-screen`）之内。贴左的工具栏「设置」按钮不在里面，
//     焦点停在那颗按钮上时不转发（它是打开抽屉的那颗，焦点只会在抽屉关闭之后才停在那里）。
// 不复用 `openOriginOfClick` / `focusDestinationAfterClose` / `shouldRestoreAfterClick`：抽屉关闭后焦点还给打开它的按钮（D236，票面验收），
// 没有「键盘打开 / 其它打开」的分支；点击之后也不收回，只在按键时交还。
// 改键录入期间不交还：`KeybindsPanel.svelte` 录入时在 window 捕获阶段 `preventDefault` 每一个键，本模块看到 `defaultPrevented` 就不转发。
// 确认框（`role="alertdialog"`）的 `onkeydown` 会 `stopPropagation`，冒泡到 window 之前就停了，同样不转发。

import { shouldForwardKey, type ForwardEventLike } from '../screens/songSelectSearchFocus.ts'
import { type KeyTargetKind } from '../screens/textBoxKeys.ts'

export interface DrawerSearchContext {
  /** 搜索框存在且连着文档。 */
  readonly searchAvailable: boolean
  /** `(pointer: coarse)`：触屏设备上官方也不常驻焦点（`FocusedTextBox.cs:22,29-35` 的 `allowImmediateFocus`）。 */
  readonly coarsePointer: boolean
  /** 键盘事件的目标是 `document.body` / `document.documentElement`，或抽屉根节点之内的元素。 */
  readonly targetInScope: boolean
  readonly targetIsSearch: boolean
  readonly targetKind: KeyTargetKind
}

/** 这次按键要不要把焦点交还搜索框（字随之进去）。调用方只在抽屉开着、并且 `settings-search` 存在时调用。 */
export function shouldHandBackToDrawerSearch(event: ForwardEventLike, ctx: DrawerSearchContext): boolean {
  return shouldForwardKey(event, { ...ctx, overlayOpen: false })
}
