// 全站唯一的共享 logo 层：各屏只通过这里认领占位；DOM 与逐帧循环在 `SharedLogo.svelte`。
// 层本身（交接、释放、点击门）是 `logoLayer.ts` 的纯逻辑；这里只绑上交接时钟，并给键盘焦点留一个出口。

import { createLogoLayer } from './logoLayer.ts'
import { handoffNow } from './handoffClock.ts'
import type { LogoFrame, LogoOwner } from './logoHandoff.ts'
import type { LogoClaim, LogoSlot } from './logoSlot.ts'

export const logoLayer = createLogoLayer({ now: handoffNow })

/** 端到端读认领顺序的钩子（`window.__owLogoClaims`，同本仓 `window.__ow*` 的惯例，无条件暴露）：每次认领追加一条。 */
export interface LogoClaimRecord {
  readonly owner: LogoOwner
  /** 认领时上一个持有者交来的最后一帧；没有上一个持有者为 null。 */
  readonly from: { readonly owner: LogoOwner; readonly last: LogoFrame } | null
}

/** 认领 logo 的占位；返回的 `release()` 在屏幕卸载时调用。 */
export function claimSharedLogo(slot: LogoSlot): LogoClaim {
  const claim = logoLayer.claim(slot)
  const hook = window as unknown as { __owLogoClaims?: LogoClaimRecord[] }
  if (__OW_TEST_HOOKS__) {
    ;(hook.__owLogoClaims ??= []).push({
      owner: claim.owner,
      from: claim.handoffFrom === null ? null : { owner: claim.handoffFrom.owner, last: claim.handoffFrom.last },
    })
  }
  return claim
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
