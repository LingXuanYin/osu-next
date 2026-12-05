// #50 D2：从工具栏以外的地方打开登录浮层（选歌页官方榜的「登录后才能看」占位，官方 `LoginPlaceholder` 点了就开 `LoginOverlay`，
// `Online/Placeholders/LoginPlaceholder.cs`）。浮层归工具栏管（`Toolbar.svelte`），这里只是一条信箱。

const listeners = new Set<() => void>()

/** 请工具栏打开登录浮层。 */
export function requestLoginOverlay(): void {
  for (const listener of [...listeners]) listener()
}

/** 工具栏挂上时登记，返回注销函数。 */
export function onLoginOverlayRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
