// 118 A-05：屏幕压暗的登记表。官方焦点浮层可见时登记为「挡住屏幕的浮层」（`OsuFocusedOverlayContainer.cs:144` `ShowBlockingOverlay`，隐藏时 `:154` 撤销），
// 只要还有一个，主内容 `ScreenContainer` 就 500 ms OutQuint 乘色到 `Gray(0.5)`（`OsuGame.cs:276-277`）。确认对话框（`DialogOverlay`）也是这样的浮层。
// 设置抽屉与点唱机浮层由 `App.svelte` 直接按自己的开关压暗（它们的状态本来就在那里）；挂在各屏幕里的确认框经这里告诉 `App.svelte`。

const tokens = new Set<symbol>()
const listeners = new Set<(any: boolean) => void>()

function notify(): void {
  const any = tokens.size > 0
  for (const l of listeners) l(any)
}

/** 登记一个挡住屏幕的浮层，返回撤销函数（重复调用是空操作）。 */
export function showBlockingOverlay(): () => void {
  const token = Symbol('blocking-overlay')
  const before = tokens.size
  tokens.add(token)
  if (before === 0) notify()
  return () => {
    if (!tokens.delete(token)) return
    if (tokens.size === 0) notify()
  }
}

export function anyBlockingOverlay(): boolean {
  return tokens.size > 0
}

export function subscribeBlockingOverlays(listener: (any: boolean) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 单测用。 */
export function resetBlockingOverlaysForTest(): void {
  tokens.clear()
  listeners.clear()
}
