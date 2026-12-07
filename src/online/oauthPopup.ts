// #199：osu! 授权用弹窗打开，主窗口不跳走（整页跳转会打断 Web Audio 与漫游的播放）。逻辑与单测在这里，浏览器单例接线见 `appAccount.ts` 与 `main.ts`。
//
// 流程：
//   主窗口  `begin`：`window.open(授权地址, 'osu-oauth', 'popup,width=520,height=720,left=…,top=…')`，居中。返回 `null`（被拦截）→ 退回整页跳转（原来的行为）。
//   弹窗    osu! 授权页 → 中转的 `/api/osu/callback` 302 回站点根，`code` / `state` / `error` 在 fragment 里。回调页（同源）一加载就把 fragment 交回主窗口（`relayCallback`），
//           主窗口确认收下（ack）后弹窗自己关掉。
//   主窗口  收信、校验、交给账号层换令牌（`createPopupSignIn`）。
//
// 两条回传通道都用，主窗口两条都听：
//   · `window.opener.postMessage`：targetOrigin 钉本站；主窗口校验 `event.origin === location.origin`。
//   · 同源 `BroadcastChannel`：授权站点若带 COOP（`Cross-Origin-Opener-Policy`），弹窗在它那里换了浏览上下文组，回来之后 `window.opener` 是 `null`，只剩这一条。
//     它没有 origin 可查（同源才进得了同一个频道，天然满足）。
// 同一个结果可能两条各到一次：第一条被收下后 state 就用掉了，第二条按「state 对不上」丢弃。
//
// 校验只靠 `state`（256 bit 随机、发起时存进 `sessionStorage`、用一次即删，`osuAccount.ts`）：对不上、没有在等的 state、消息形状不对，一律静默丢弃，
// 不提示、不消耗正在等的 state（别的页面发来的杂讯不该把玩家正在做的登录搅黄）。
//
// 玩家直接关掉弹窗：轮询 `popup.closed`，发现后恢复（`onClosed`），不留「登录中」。窗口被 COOP 切断时多数浏览器的 `closed` 会读成 `true`，所以「已关」之后到达的结果，
// 只要 state 还对得上仍然收下（state 才是判据，不是窗口状态）。
//
// 弹窗里没有人 ack（主窗口没开、卡住、或这就是一次整页回来的登录）：`relayCallback` 返回 `false`，回调页自己按原来的整页流程处理。

import { readCallbackFragment, type CallbackFragment } from './osuAccount.ts'

export type OauthFragment = CallbackFragment

export const POPUP_NAME = 'osu-oauth'
export const POPUP_WIDTH = 520
export const POPUP_HEIGHT = 720
/** 固定的窗口特性（不含位置）；居中用的 `left`、`top` 由 `popupFeatures` 补。 */
export const POPUP_FEATURES = `popup,width=${POPUP_WIDTH},height=${POPUP_HEIGHT}`
export const RELAY_CHANNEL = 'osu-oauth-relay'
export const RESULT_TYPE = 'osu-oauth-result'
export const ACK_TYPE = 'osu-oauth-ack'
/** 轮询弹窗是否被关掉的间隔。 */
export const POPUP_POLL_MS = 500
/** 回调页等主窗口 ack 多久。主窗口在忙（载入、游玩）时回得慢，取得比一次长任务宽；超时就当没有主窗口。 */
export const ACK_TIMEOUT_MS = 2500

export interface WindowMetrics {
  screenX: number
  screenY: number
  outerWidth: number
  outerHeight: number
}

/** 在主窗口正中放一个 520×720 的弹窗；放不下（窗口比弹窗小）时夹到屏幕原点。 */
export function popupFeatures(m: WindowMetrics): string {
  const left = Math.max(0, Math.round(m.screenX + (m.outerWidth - POPUP_WIDTH) / 2))
  const top = Math.max(0, Math.round(m.screenY + (m.outerHeight - POPUP_HEIGHT) / 2))
  return `${POPUP_FEATURES},left=${left},top=${top}`
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const stringOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string'

/** 回传消息 → 授权结果；形状不对返回 `null`。 */
export function parseRelayMessage(data: unknown): OauthFragment | null {
  if (!isRecord(data) || data.type !== RESULT_TYPE || !isRecord(data.fragment)) return null
  const { code, state, error } = data.fragment
  if (!stringOrNull(code) || !stringOrNull(state) || !stringOrNull(error)) return null
  return { code, state, error }
}

/** ack 消息 → 它确认的 state；形状不对返回 `null`。 */
export function parseAck(data: unknown): string | null {
  return isRecord(data) && data.type === ACK_TYPE && typeof data.state === 'string' ? data.state : null
}

/** `BroadcastChannel` 的最小形状（单测注入假的）。 */
export interface ChannelLike {
  postMessage(data: unknown): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
}

let sharedChannel: ChannelLike | null | undefined
/**
 * 本页共用的那一个频道对象。收和发必须是同一个对象：`BroadcastChannel` 不把消息投给发出它的那个对象，
 * 但会投给同一页里同名的别的对象，回调页因此会收到自己发的结果。
 */
export function relayChannel(): ChannelLike | null {
  if (sharedChannel === undefined) sharedChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(RELAY_CHANNEL) : null
  return sharedChannel
}

// ---- 回调页（弹窗里）----

export interface CallbackRelayDeps {
  /** `window.opener`；没有（普通标签页、或被 COOP 切断）为 `null`。 */
  opener: { postMessage(data: unknown, targetOrigin: string): void } | null
  origin: string
  channel: ChannelLike | null
  ackTimeoutMs?: number
}

/**
 * 把授权结果交回主窗口。主窗口收下后回 ack，返回 `true`（调用方关窗）；没人 ack 返回 `false`（调用方按整页登录自己处理）。
 * 没有 `state` 的结果不回传：主窗口一定会丢弃它，等 ack 只是白等。
 */
export function relayCallback(fragment: OauthFragment, deps: CallbackRelayDeps): Promise<boolean> {
  const { state } = fragment
  if (state === null || (deps.opener === null && deps.channel === null)) return Promise.resolve(false)
  const message = { type: RESULT_TYPE, fragment }
  const { channel } = deps
  if (channel === null) {
    // 只有 opener 可用（没有 BroadcastChannel 的老浏览器）：没有 ack 可等，发出去就算交接。
    deps.opener?.postMessage(message, deps.origin)
    return Promise.resolve(true)
  }
  return new Promise<boolean>((resolve) => {
    const finish = (acked: boolean): void => {
      clearTimeout(timer)
      channel.removeEventListener('message', onMessage)
      resolve(acked)
    }
    const onMessage = (event: { data: unknown }): void => {
      if (parseAck(event.data) === state) finish(true)
    }
    const timer = setTimeout(() => finish(false), deps.ackTimeoutMs ?? ACK_TIMEOUT_MS)
    channel.addEventListener('message', onMessage)
    deps.opener?.postMessage(message, deps.origin)
    channel.postMessage(message)
  })
}

/** 浏览器里回调页的入口（`main.ts` 最先调）：地址栏没有授权结果返回 `false`；有就交回主窗口，主窗口收下返回 `true`。 */
export function handOffOAuthCallback(hash: string): Promise<boolean> {
  const fragment = readCallbackFragment(hash)
  if (fragment === null) return Promise.resolve(false)
  return relayCallback(fragment, { opener: window.opener as CallbackRelayDeps['opener'], origin: location.origin, channel: relayChannel() })
}

// ---- 主窗口 ----

export interface PopupLike {
  readonly closed: boolean
  focus(): void
}

export interface PopupSignInDeps {
  open(url: string, name: string, features: string): PopupLike | null
  /** 弹窗被拦截时的退路：整页跳转。 */
  assign(url: string): void
  metrics(): WindowMetrics
  origin: string
  channel: ChannelLike | null
  /** 订阅 `window` 的 `message` 事件，返回退订函数。 */
  addMessageListener(listener: (event: { origin: string; data: unknown }) => void): () => void
  /** 发起时存下、正在等的 `state`；没有为 `null`。 */
  expectedState(): string | null
  /** 收下的授权结果：交给账号层换令牌。 */
  complete(fragment: OauthFragment): Promise<void> | void
  /** `complete` 抛错时（账号层自己处理不了的）：写日志之后要落到用户看得见的地方。 */
  failed(error: unknown): void
  /** 玩家在拿到结果之前关掉了弹窗。 */
  onClosed?(): void
  pollMs?: number
}

export type BeginResult = 'popup' | 'redirect' | 'focused' | 'unavailable'

export interface PopupSignIn {
  /** `makeUrl` 生成授权地址（同时存下新的 state）；返回 `null` = 没有启用。弹窗还开着时不调它，只把弹窗提到前台。 */
  begin(makeUrl: () => string | null): BeginResult
  /** 弹窗开着、还在等结果。 */
  isOpen(): boolean
  dispose(): void
}

export function createPopupSignIn(deps: PopupSignInDeps): PopupSignIn {
  let popup: PopupLike | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  const stopPolling = (): void => {
    if (timer !== null) clearInterval(timer)
    timer = null
  }

  /** 收下返回 `true`。校验：有在等的 state，且结果里的 state 与它一致。 */
  const receive = (fragment: OauthFragment): boolean => {
    const expected = deps.expectedState()
    if (expected === null || fragment.state !== expected) return false
    deps.channel?.postMessage({ type: ACK_TYPE, state: expected })
    stopPolling()
    popup = null
    try {
      const done = deps.complete(fragment)
      if (done !== undefined) {
        done.catch((error: unknown) => {
          console.error('[oauth] completing the popup sign-in failed', error)
          deps.failed(error)
        })
      }
    } catch (error) {
      console.error('[oauth] completing the popup sign-in failed', error)
      deps.failed(error)
    }
    return true
  }

  const onChannel = (event: { data: unknown }): void => {
    const fragment = parseRelayMessage(event.data)
    if (fragment !== null) receive(fragment)
  }
  const removeWindowListener = deps.addMessageListener((event) => {
    if (event.origin !== deps.origin) return
    const fragment = parseRelayMessage(event.data)
    if (fragment !== null) receive(fragment)
  })
  deps.channel?.addEventListener('message', onChannel)

  return {
    begin(makeUrl) {
      if (popup !== null && !popup.closed) {
        popup.focus()
        return 'focused'
      }
      const url = makeUrl()
      if (url === null) return 'unavailable'
      stopPolling()
      popup = deps.open(url, POPUP_NAME, popupFeatures(deps.metrics()))
      if (popup === null) {
        deps.assign(url)
        return 'redirect'
      }
      timer = setInterval(() => {
        if (popup === null || !popup.closed) return
        stopPolling()
        popup = null
        deps.onClosed?.()
      }, deps.pollMs ?? POPUP_POLL_MS)
      return 'popup'
    },
    isOpen: () => popup !== null && !popup.closed,
    dispose() {
      stopPolling()
      removeWindowListener()
      deps.channel?.removeEventListener('message', onChannel)
    },
  }
}
