// 133：外壳的「当前有模态浮层」状态——对话框、设置抽屉、点唱机浮层、谱面列表浮层（#31）、通知面板（#76）任一开着为真；处在关闭动画里的不算。
//
// 此前选歌页靠 DOM 里有没有 `[role="alertdialog"]` / 设置抽屉 / 点唱机节点来判断（`SongSelect.svelte` 四处）：118 让对话框在收起的 500 ms 里仍挂在 DOM 上、
// 123 让设置抽屉常驻挂载，探节点的判断各被打破过一次。这里读的是登记的状态，不看节点：
//   · 确认框 —— `blockingOverlays.ts`（`ConfirmDialog` 的 `open` 为真时登记、转为收起的那一刻撤销，不等 500 ms 动画播完）；
//   · 手机的 Bottom Sheet（#192）—— `overlayGate.ts` 的 `'sheet'`（`src/shell/mobile/sheetGate.ts` 计数登记）；
//   · 设置抽屉、点唱机浮层、通知面板 —— `overlayGate.ts` 的 `'settings'` / `'jukebox'` / `'notifications'`（`App.svelte` 按 `settingsOpen` / `jukeboxOpen` 登记，同样在开关翻转的那一刻变）。
// 官方对应的是 `OsuFocusedOverlayContainer` 的 `BlockNonPositionalInput`（`OsuFocusedOverlayContainer.cs:26`）与 `PopupDialog` 收起后不再处理输入。
// 右键菜单、下拉、弹层不算：它们归浮层门管热键（`screenHotkeysEnabled()`），不是「对话框开着」。

import { anyBlockingOverlay, subscribeBlockingOverlays } from './blockingOverlays.ts'
import { isOverlayOpen, subscribeOverlayGate } from './overlayGate.ts'

export function modalOverlayOpen(): boolean {
  return anyBlockingOverlay() || isOverlayOpen('settings') || isOverlayOpen('jukebox') || isOverlayOpen('listing') || isOverlayOpen('notifications') || isOverlayOpen('sheet')
}

/** 订阅「有无模态浮层」的变化（只在有无翻转时通知）。返回退订函数。 */
export function subscribeModalOverlay(listener: (open: boolean) => void): () => void {
  let last = modalOverlayOpen()
  const recheck = (): void => {
    const now = modalOverlayOpen()
    if (now === last) return
    last = now
    listener(now)
  }
  const offBlocking = subscribeBlockingOverlays(recheck)
  const offGate = subscribeOverlayGate(recheck)
  return () => {
    offBlocking()
    offGate()
  }
}
