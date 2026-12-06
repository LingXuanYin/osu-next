// #50：osu! 账号的浏览器单例（`OsuAccount` 接上真实的 fetch、IndexedDB、sessionStorage、地址栏与通知）。逻辑与单测在 `osuAccount.ts`。
//
// 什么时候探测（`GET /api/osu/status`）：工具栏挂上之后，浏览器空闲时发一次（`requestIdleCallback`，最多等 2 s）。
// 理由：入口就是工具栏上的用户按钮，它要在玩家可能去点之前就知道该不该出现；放到空闲时，不和启动（Intro、设置载入、片头预编译）抢主线程与网络。
// 只发这一次，失败不重试。例外：地址栏带着授权结果回来时（刚从 osu! 授权页跳回），立即开始——先抹掉 fragment，再换令牌。

import { createIdbStore } from '../storage/kvStore.ts'
import { IS_OFFLINE_CHANNEL } from '../channel/platform.ts'
import { pushError } from '../shell/notifications.ts'
import { t } from '../i18n/index.ts'
import { AccountStrings } from '../i18n/strings/account.ts'
import { OsuAccount, readCallbackFragment, type AccountNotice } from './osuAccount.ts'

const NOTICE_TEXT = {
  stateMismatch: AccountStrings.noticeStateMismatch,
  denied: AccountStrings.noticeDenied,
  exchangeFailed: AccountStrings.noticeExchangeFailed,
  sessionExpired: AccountStrings.noticeSessionExpired,
} satisfies Record<AccountNotice, unknown>

export const osuAccount = new OsuAccount({
  fetch: (input, init) => fetch(input, init),
  store: createIdbStore<unknown>('osu-web-account', 'auth'),
  session: window.sessionStorage,
  now: () => Date.now(),
  randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
  origin: window.location.origin,
  notify: (notice) => void pushError(t(NOTICE_TEXT[notice])),
  clearFragment: () => history.replaceState(history.state, '', `${location.pathname}${location.search}`),
  // 跟着站点根走（Pages 构建的 base 是 `/suwebo/`）：纯静态托管上落到构建里的静态「未启用」文件，不产生 404。
  statusUrl: `${import.meta.env.BASE_URL}api/osu/status`,
})

let scheduled = false

/** 工具栏挂上时调一次（再调是空操作）。 */
export function startOsuAccount(): void {
  // 小红书小工具版：不能联网，账号入口整个不出现（状态停在 unknown，与探测失败同一种表现）。
  if (IS_OFFLINE_CHANNEL) return
  if (scheduled) return
  scheduled = true
  const hash = location.hash
  if (readCallbackFragment(hash) !== null) {
    void osuAccount.start(hash)
    return
  }
  const run = (): void => void osuAccount.start('')
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2000 })
  else setTimeout(run, 0)
}

/** 跳 osu! 授权页。 */
export function beginOsuSignIn(): void {
  const url = osuAccount.signInUrl()
  if (url !== null) location.assign(url)
}
