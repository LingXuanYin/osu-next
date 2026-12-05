// #50：osu! 账号登录（工具栏用户按钮 `Toolbar.svelte`、登录浮层 `LoginOverlay.svelte`、`src/online/`）的文案。
// 官方有同名界面元素的照官方英文（出处写在条目上），其余自写。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/account.ts'
import ko from '../locales/ko/account.ts'
import zh from '../locales/zh/account.ts'

export const AccountStrings = {
  /** 未登录时工具栏用户按钮上的名字（官方未登录时 `LocalUser` 是访客，`APIAccess.cs:722` 的 `Username = "Guest"`）。 */
  guest: msg('account.guest', 'Guest'),
  /** 用户按钮的读屏名（官方没有，用户按钮不带悬停说明）。 */
  buttonLabel: msg('account.button_label', 'osu! account'),
  /** 登录浮层的标题（官方 `LoginPanelStrings.Account`，显示为大写）。 */
  heading: msg('account.heading', 'Account'),
  /** 唯一的登录按钮（官方是账号密码表单 + `UsersStrings.LoginButton`；这里换成跳 osu! 授权页，#50）。 */
  signIn: msg('account.sign_in', 'Sign in with osu!'),
  /** 官方 `LoginPanelStrings.SignedIn`。 */
  signedIn: msg('account.signed_in', 'Signed in'),
  /** 官方 `LoginPanelStrings.SignOut`。 */
  signOut: msg('account.sign_out', 'Sign out'),
  /** 官方 `ToolbarStrings.Connecting`。 */
  connecting: msg('account.connecting', 'Connecting...'),
  /** 全球排名（官方 `UserRankPanel` 的 `UsersStrings.ShowRankGlobalSimple`）。 */
  globalRank: msg('account.global_rank', 'Global Ranking'),
  /** 隐私说明（自写）。 */
  privacy: msg(
    'account.privacy',
    'Your sign-in is kept only in this browser. Requests to osu! go through a relay on this site that stores nothing; the hosting provider can see the requests that pass through it.',
  ),
  /** #50 D2：登录浮层里重拉 osu! 资料与官方 Best 的按钮（官方没有，自写）。 */
  refresh: msg('account.refresh', 'Refresh my osu! data'),
  noticeStateMismatch: msg('account.notice.state_mismatch', 'Sign-in failed: the reply from osu! did not match this browser. Please try again.'),
  noticeDenied: msg('account.notice.denied', 'Sign-in was cancelled on osu!.'),
  noticeExchangeFailed: msg('account.notice.exchange_failed', 'Sign-in failed: could not finish signing in with osu!. Please try again.'),
  noticeSessionExpired: msg('account.notice.session_expired', 'Your osu! sign-in has expired. Please sign in again.'),
}

registerTranslations({ zh, ja, ko })
