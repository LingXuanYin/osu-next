// #192 Bottom Sheet 在浮层门（`overlayGate.ts`）里的登记。门里每个种类只有「开 / 关」一位；抽屉可能叠开不止一个，
// 所以在这里按实例计数（同 `blockingOverlays.ts` 的令牌集合）：至少一个开着时 `'sheet'` 开，最后一个撤销时关。
// 登记之后 `screenHotkeysEnabled()` 为假、`modalOverlayOpen()` 为真。

import { setOverlayOpen } from '../overlayGate.ts'

const tokens = new Set<symbol>()

/** 登记一个开着的抽屉，返回撤销函数（重复调用是空操作）。 */
export function registerOpenSheet(): () => void {
  const token = Symbol('sheet')
  tokens.add(token)
  setOverlayOpen('sheet', true)
  return () => {
    if (!tokens.delete(token)) return
    if (tokens.size === 0) setOverlayOpen('sheet', false)
  }
}

/** 单测用。不动浮层门本身（单测另调 `resetOverlayGateForTest`）。 */
export function resetSheetGateForTest(): void {
  tokens.clear()
}
