// #87 焦点：鼠标点过的按钮不留焦点。漫游台与结算页把 Enter 当成「开始游玩 / 下一张」，焦点在别的按钮上时 Enter 让给那颗按钮（原生激活）；
// 鼠标点完焦点还留在按钮上，下一次 Enter 就成了再点一次它。指针产生的 click 的 `detail` > 0，键盘 Enter / Space 与辅助技术的激活是 0：
// 只在指针点击时放掉焦点，Tab 过去再按 Enter 的键盘路径照旧。

/** 指针点击后放掉按钮的焦点（键盘激活不动）。在按钮的 `onclick` 里调。 */
export function releasePointerFocus(e: MouseEvent): void {
  if (e.detail > 0 && e.currentTarget instanceof HTMLElement) e.currentTarget.blur()
}

/** 此刻有焦点的元素是 `root` 里的按钮时放掉它（漫游台的 → 换卡之前：换了卡，按钮上的焦点不该留着接下一次 Enter）。 */
export function releaseButtonFocusWithin(root: ParentNode | null): void {
  const active = document.activeElement
  if (active instanceof HTMLButtonElement && root !== null && root.contains(active)) active.blur()
}
