// #192：从工具栏以外的地方打开模式选择（手机竖屏主菜单的模式胶囊）。选择器归工具栏管（`Toolbar.svelte` 的模式抽屉），这里只是一条信箱，
// 写法同 `loginOverlayRequest.ts`。调用方不复制选择器，只请工具栏打开它；工具栏挡着（游玩等）或模式选择被禁用时不开。

const listeners = new Set<() => void>()

/** 请工具栏打开模式选择抽屉。 */
export function requestModePicker(): void {
  for (const listener of [...listeners]) listener()
}

/** 工具栏挂上时登记，返回注销函数。 */
export function onModePickerRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
