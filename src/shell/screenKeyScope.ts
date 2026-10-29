// 32c 第二阶段 H3（2a 审查裁定 2）：屏幕热键的作用域把工具栏算进来。
//
// 选歌页（`SongSelect.svelte`）与主菜单（`MainMenu.svelte`）的热键挂在 window 上，各自先问「这次按键的目标属不属于我」。
// 以前这个判断只认屏幕自己的根节点（外加 body）。设置抽屉关掉之后，焦点按 D236 的规则还给打开它的「设置」按钮，那个按钮在
// 根节点之外，方向键与打字于是被当成不归屏幕管：选歌页不切换、主菜单不展开，直到玩家点别处。
//
// 官方不会遇到这一条：工具栏按钮不可聚焦（`Drawable.AcceptsFocus => false`，framework `Drawable.cs:2408`；`ToolbarButton` 没有覆盖），
// 焦点关掉浮层之后清空，键回到屏幕（`FocusedOverlayContainer.cs:23-26`）。我方为无障碍保留了 Tab 可达工具栏（46a），所以在作用域里补上这一条：
//   · 工具栏（`data-testid="toolbar"` 的子树）里的按钮算屏幕的作用域：方向键、打字回到屏幕；
//   · 按钮自己处理的键交给按钮：Enter 与空格，浏览器把它们翻译成按钮的 click（判据同 `songSelectKeys.ts` 的 `isNativeActivationTarget`）；
//   · 工具栏里的非按钮、工具栏外的其它控件（通知托盘、设置抽屉……）不算。
// 两个屏幕共用这一个判断，规则只写在这里；各屏幕自己的「在不在根节点之内」仍由各自的判断给出，作为 `inScreen` 传进来。

/** 一次键盘事件的目标归属。DOM 读取在 `keyTargetPlaceOf`，判断只看这几个字段（纯函数，单测直接构造）。 */
export interface KeyTargetPlace {
  /** 屏幕自己的判断：目标在屏幕根节点之内（或屏幕认定的「没有元素持有焦点」落点）。 */
  readonly inScreen: boolean
  /** 目标在工具栏（`[data-testid="toolbar"]`）的子树之内。 */
  readonly inToolbar: boolean
  /** 目标是按钮（`<button>`）。 */
  readonly isButton: boolean
}

/** 按钮自己处理的键：浏览器把 Enter、空格翻译成按钮的 click。 */
const BUTTON_ACTIVATION_KEYS: ReadonlySet<string> = new Set(['Enter', ' '])

/** 纯判断：这次按键归不归屏幕的热键。 */
export function keyInScreenScope(place: KeyTargetPlace, key: string): boolean {
  if (place.inScreen) return true
  if (place.inToolbar && place.isButton) return !BUTTON_ACTIVATION_KEYS.has(key)
  return false
}

/** DOM 读取：把键盘事件的目标归类成 `KeyTargetPlace`。`inScreen` 由调用方给，它与各屏幕根节点的关系只在那边定义。 */
export function keyTargetPlaceOf(target: EventTarget | null, inScreen: boolean): KeyTargetPlace {
  const el = target instanceof Element ? target : null
  return {
    inScreen,
    inToolbar: el !== null && el.closest('[data-testid="toolbar"]') !== null,
    isButton: el instanceof HTMLButtonElement,
  }
}
