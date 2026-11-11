// 全站唯一的共享 logo 层：各屏只通过这里认领占位；DOM 与逐帧循环在 `SharedLogo.svelte`。
// 层本身（交接、释放、点击门）是 `logoLayer.ts` 的纯逻辑；这里只绑上交接时钟，并给键盘焦点留一个出口。

import { createLogoLayer } from './logoLayer.ts'
import { handoffNow } from './handoffClock.ts'
import type { LogoClaim, LogoSlot } from './logoSlot.ts'

export const logoLayer = createLogoLayer({ now: handoffNow })

/** 认领 logo 的占位；返回的 `release()` 在屏幕卸载时调用。 */
export function claimSharedLogo(slot: LogoSlot): LogoClaim {
  return logoLayer.claim(slot)
}

let focusImpl: (() => void) | null = null

/** `SharedLogo.svelte` 挂载时登记它的按钮焦点函数，卸载时传 null。 */
export function registerSharedLogoFocus(fn: (() => void) | null): void {
  focusImpl = fn
}

/** 把键盘焦点送回 logo 按钮（主菜单 Esc / 闲置收起之后，logo 是唯一恒可交互的焦点落点）。 */
export function focusSharedLogo(): void {
  focusImpl?.()
}
