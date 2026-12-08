// #50：osu! 账号的浏览器单例（`OsuAccount` 接上真实的 fetch、IndexedDB、sessionStorage、地址栏与通知）。逻辑与单测在 `osuAccount.ts`。
//
// 什么时候探测（`GET /api/osu/status`）：工具栏挂上之后，浏览器空闲时发一次（`requestIdleCallback`，最多等 2 s）。
// 理由：入口就是工具栏上的用户按钮，它要在玩家可能去点之前就知道该不该出现；放到空闲时，不和启动（Intro、设置载入、片头预编译）抢主线程与网络。
// 只发这一次，失败不重试。例外：地址栏带着授权结果回来时（刚从 osu! 授权页跳回），立即开始——先抹掉 fragment，再换令牌。

import { createIdbStore } from '../storage/kvStore.ts'
import { CHANNEL_CAPS } from '../channel/platform.ts'
import { pushError, pushInfo } from '../shell/notifications.ts'
import { t } from '../i18n/index.ts'
import { AccountStrings } from '../i18n/strings/account.ts'
import { OsuAccount, readCallbackFragment, type AccountNotice } from './osuAccount.ts'
import { createPopupSignIn, relayChannel } from './oauthPopup.ts'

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
  // 玩家在授权页点了取消不是出错：提示一句已取消，不用错误样式（#199）。
  notify: (notice) => void (notice === 'denied' ? pushInfo(t(NOTICE_TEXT[notice])) : pushError(t(NOTICE_TEXT[notice]))),
  clearFragment: () => history.replaceState(history.state, '', `${location.pathname}${location.search}`),
  // 跟着站点根走（Pages 构建的 base 是 `/osu-next/`）：纯静态托管上落到构建里的静态「未启用」文件，不产生 404。
  statusUrl: `${import.meta.env.BASE_URL}api/osu/status`,
})

let scheduled = false

/** 工具栏挂上时调一次（再调是空操作）。 */
export function startOsuAccount(): void {
  // 小红书小工具版：不能联网，账号入口整个不出现（状态停在 unknown，与探测失败同一种表现）。
  if (!CHANNEL_CAPS.account) return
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

// #199：授权在居中的弹窗里进行，主窗口不跳走（整页跳转会打断 Web Audio 与漫游的播放）。弹窗被拦截时退回整页跳转。协议与校验见 `oauthPopup.ts`。
const popupSignIn = createPopupSignIn({
  open: (url, name, features) => window.open(url, name, features),
  assign: (url) => location.assign(url),
  metrics: () => ({ screenX: window.screenX, screenY: window.screenY, outerWidth: window.outerWidth, outerHeight: window.outerHeight }),
  origin: location.origin,
  channel: relayChannel(),
  addMessageListener: (listener) => {
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  },
  expectedState: () => osuAccount.pendingState(),
  complete: (fragment) => osuAccount.completeFromRelay(fragment),
  failed: () => void pushError(t(NOTICE_TEXT.exchangeFailed)),
})

/** 打开 osu! 授权页（弹窗；被拦截时整页跳转）。弹窗还开着时只把它提到前台。 */
export function beginOsuSignIn(): void {
  popupSignIn.begin(() => osuAccount.signInUrl())
}
