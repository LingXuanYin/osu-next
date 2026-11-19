// 32c 第一阶段（D109、D236）：抽屉打开时焦点留在抽屉里。Tab 与 Shift+Tab 在抽屉内循环（`nextFocusIndex`），
// 焦点若落到抽屉外，就拉回抽屉里的第一个可聚焦元素（`App.svelte` 的 focusin 守卫）。纯函数在这里，DOM 读取在 `focusableWithin`。
//
// 出处：官方 `FocusedOverlayContainer`（framework）在打开时 `TriggerFocusContention`、关闭时 `ChangeFocus(null)`
// （`FocusedOverlayContainer.cs:23-29`）；`SettingsPanel.PopIn` 把焦点给搜索框（`SettingsPanel.cs:190-191`）。
// 官方浮层的焦点陷阱由框架的焦点管理器完成；我方是 DOM，用这里的循环与守卫近似（以 e2e 连按 Tab 验证，见 32c 报告）。

/** 可聚焦元素的选择器（不含 `tabindex="-1"` 与禁用的控件）。 */
export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/**
 * 在 `count` 个可聚焦元素里，按 Tab（`shift` 为假）或 Shift+Tab 之后应当落在哪一个下标上（循环）。
 * `currentIndex` 为 -1 表示焦点不在这组元素里：Tab 去第一个，Shift+Tab 去最后一个。返回 -1 表示没有可聚焦元素。
 */
export function nextFocusIndex(count: number, currentIndex: number, shift: boolean): number {
  if (count <= 0) return -1
  if (currentIndex < 0 || currentIndex >= count) return shift ? count - 1 : 0
  if (shift) return currentIndex === 0 ? count - 1 : currentIndex - 1
  return currentIndex === count - 1 ? 0 : currentIndex + 1
}

/** 不进循环的祖先：`hidden` 整块隐藏的分区与条目，以及 `inert` 子树（值在缺省时「恢复默认」按钮所在的槽位、关着的子面板、子面板开着时的主面板）。 */
export const EXCLUDED_ANCESTOR_SELECTOR = '[hidden], [inert]'

/**
 * 根元素之下当前可见、可聚焦的元素（跳过被 `hidden` 整块隐藏的分区与条目，以及 `inert` 子树）。
 * `inert` 必须排除：焦点循环（`nextFocusIndex`）选中的元素若落在 inert 子树里，`focus()` 静默无效，而 Tab 的默认行为已经被 `preventDefault` 吞掉，焦点就原地不动
 * （253 E-N1：Tab 到「语言」下拉后被后面一个 inert 的恢复默认按钮卡住，Shift+Tab 绕回末尾同样卡住）。
 */
export function focusableWithin(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter((el) => el.closest(EXCLUDED_ANCESTOR_SELECTOR) === null)
}
