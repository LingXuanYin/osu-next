// #199 弹窗登录：主窗口的开窗 / 收信 / 校验 / 关窗恢复，回调页的回传。窗口、频道、计时器全部注入或用假时钟，没有真实浏览器。
import test, { afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import {
  ACK_TYPE,
  POPUP_FEATURES,
  POPUP_NAME,
  RESULT_TYPE,
  createPopupSignIn,
  parseAck,
  parseRelayMessage,
  popupFeatures,
  relayCallback,
  type ChannelLike,
  type OauthFragment,
  type PopupLike,
  type PopupSignInDeps,
} from './oauthPopup.ts'

const ORIGIN = 'https://site.example'
const STATE = 'state-1'
const AUTH_URL = 'https://osu.ppy.sh/oauth/authorize?state=state-1'
const live: { dispose(): void }[] = []
// 真计时器的轮询不拆掉会让 node 进程挂着不退出。
afterEach(() => {
  for (const s of live.splice(0)) s.dispose()
})
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const frag = (over: Partial<OauthFragment> = {}): OauthFragment => ({ code: 'c1', state: STATE, error: null, ...over })

/** 同一频道名下的若干端点：发出的消息投给其余端点（同一端点不收自己发的，同 `BroadcastChannel`）。 */
function channelPair(): [ChannelLike, ChannelLike] {
  const listeners: [Set<(e: { data: unknown }) => void>, Set<(e: { data: unknown }) => void>] = [new Set(), new Set()]
  const end = (me: 0 | 1): ChannelLike => ({
    postMessage: (data) => queueMicrotask(() => listeners[me === 0 ? 1 : 0].forEach((l) => l({ data: structuredClone(data) }))),
    addEventListener: (_t, l) => void listeners[me].add(l),
    removeEventListener: (_t, l) => void listeners[me].delete(l),
  })
  return [end(0), end(1)]
}

function setup(opts: { popup?: PopupLike | null; expected?: string | null } = {}) {
  const [mainEnd, popupEnd] = channelPair()
  let focusCalls = 0
  const popup: PopupLike | null = opts.popup === undefined ? { closed: false, focus: () => void focusCalls++ } : opts.popup
  const opened: { url: string; name: string; features: string }[] = []
  const assigned: string[] = []
  const completed: OauthFragment[] = []
  const errors: unknown[] = []
  let closedNotices = 0
  const windowListeners = new Set<(e: { origin: string; data: unknown }) => void>()
  let expected: string | null = opts.expected === undefined ? STATE : opts.expected
  const deps: PopupSignInDeps = {
    open: (url, name, features) => {
      opened.push({ url, name, features })
      return popup
    },
    assign: (url) => void assigned.push(url),
    metrics: () => ({ screenX: 100, screenY: 50, outerWidth: 1280, outerHeight: 800 }),
    origin: ORIGIN,
    channel: mainEnd,
    addMessageListener: (l) => {
      windowListeners.add(l)
      return () => void windowListeners.delete(l)
    },
    expectedState: () => expected,
    complete: async (fragment) => {
      completed.push(fragment)
      expected = null // 同 `OsuAccount`：state 一次即删
    },
    failed: (error) => void errors.push(error),
    onClosed: () => void closedNotices++,
    pollMs: 500,
  }
  const signIn = createPopupSignIn(deps)
  live.push(signIn)
  return {
    signIn,
    popup,
    focusCalls: () => focusCalls,
    popupEnd,
    opened,
    assigned,
    completed,
    errors,
    closedNotices: () => closedNotices,
    postWindowMessage: (origin: string, data: unknown) => windowListeners.forEach((l) => l({ origin, data })),
    setExpected: (s: string | null) => void (expected = s),
  }
}

const resultMessage = (fragment: OauthFragment) => ({ type: RESULT_TYPE, fragment })

test('开窗：固定窗口名与尺寸，居中；返回 popup', () => {
  const s = setup()
  assert.equal(s.signIn.begin(() => AUTH_URL), 'popup')
  assert.deepEqual(s.opened, [{ url: AUTH_URL, name: POPUP_NAME, features: popupFeatures({ screenX: 100, screenY: 50, outerWidth: 1280, outerHeight: 800 }) }])
  assert.equal(POPUP_NAME, 'osu-oauth')
  assert.ok(POPUP_FEATURES.startsWith('popup,width=520,height=720'))
  assert.equal(popupFeatures({ screenX: 100, screenY: 50, outerWidth: 1280, outerHeight: 800 }), 'popup,width=520,height=720,left=480,top=90')
  assert.equal(s.assigned.length, 0)
})

test('开窗：窗口放不下（负的居中位置）时夹到 0', () => {
  assert.equal(popupFeatures({ screenX: 0, screenY: 0, outerWidth: 400, outerHeight: 400 }), 'popup,width=520,height=720,left=0,top=0')
})

test('弹窗被拦截（open 返回 null）：退回整页跳转，不留监听等待', () => {
  const s = setup({ popup: null })
  assert.equal(s.signIn.begin(() => AUTH_URL), 'redirect')
  assert.deepEqual(s.assigned, [AUTH_URL])
  assert.equal(s.signIn.isOpen(), false)
})

test('未启用（没有授权地址）：什么都不做', () => {
  const s = setup()
  assert.equal(s.signIn.begin(() => null), 'unavailable')
  assert.deepEqual(s.opened, [])
  assert.deepEqual(s.assigned, [])
})

test('弹窗还开着时再点登录：把它提到前台，不再开新窗、不重新生成 state', () => {
  const s = setup()
  let made = 0
  const make = (): string => (made++, AUTH_URL)
  s.signIn.begin(make)
  assert.equal(s.signIn.begin(make), 'focused')
  assert.equal(made, 1)
  assert.equal(s.opened.length, 1)
  assert.equal(s.focusCalls(), 1)
})

test('窗口消息：同源且 state 对得上，转给 complete，并经频道回 ack', async () => {
  const s = setup()
  s.signIn.begin(() => AUTH_URL)
  const acks: unknown[] = []
  s.popupEnd.addEventListener('message', (e) => acks.push(e.data))
  s.postWindowMessage(ORIGIN, resultMessage(frag()))
  await flush()
  assert.deepEqual(s.completed, [frag()])
  assert.deepEqual(acks, [{ type: ACK_TYPE, state: STATE }])
})

test('窗口消息：origin 不是本站的，丢弃（不完成、不 ack）', async () => {
  const s = setup()
  s.signIn.begin(() => AUTH_URL)
  const acks: unknown[] = []
  s.popupEnd.addEventListener('message', (e) => acks.push(e.data))
  for (const origin of ['https://evil.example', 'https://site.example.evil.example', 'http://site.example', 'null', '']) s.postWindowMessage(origin, resultMessage(frag()))
  await flush()
  assert.deepEqual(s.completed, [])
  assert.deepEqual(acks, [])
})

test('窗口消息：state 与自己发起时的不一致、缺失，丢弃，不消耗正在等的 state（之后正确的那条还能完成）', async () => {
  const s = setup()
  s.signIn.begin(() => AUTH_URL)
  s.postWindowMessage(ORIGIN, resultMessage(frag({ state: 'other' })))
  s.postWindowMessage(ORIGIN, resultMessage(frag({ state: null })))
  s.popupEnd.postMessage(resultMessage(frag({ state: 'other' })))
  await flush()
  assert.deepEqual(s.completed, [])
  s.postWindowMessage(ORIGIN, resultMessage(frag()))
  await flush()
  assert.deepEqual(s.completed, [frag()])
})

test('没有在等的 state（没点过登录，或已经用掉）：一律丢弃', async () => {
  const s = setup({ expected: null })
  s.signIn.begin(() => AUTH_URL)
  s.postWindowMessage(ORIGIN, resultMessage(frag()))
  await flush()
  assert.deepEqual(s.completed, [])
})

test('格式不对的消息一律丢弃：不是对象、type 不对、fragment 缺字段或类型不对', async () => {
  const s = setup()
  s.signIn.begin(() => AUTH_URL)
  for (const data of [null, 'x', 7, [], {}, { type: 'other', fragment: frag() }, { type: RESULT_TYPE }, { type: RESULT_TYPE, fragment: null }, { type: RESULT_TYPE, fragment: { code: 1, state: STATE, error: null } }, { type: RESULT_TYPE, fragment: { state: STATE } }]) {
    s.postWindowMessage(ORIGIN, data)
    s.popupEnd.postMessage(data)
  }
  await flush()
  assert.deepEqual(s.completed, [])
})

test('频道消息（窗口被 COOP 切断、opener 为空时走它）：同样校验 state，对得上就完成并 ack', async () => {
  const s = setup()
  s.signIn.begin(() => AUTH_URL)
  const acks: unknown[] = []
  s.popupEnd.addEventListener('message', (e) => acks.push(e.data))
  s.popupEnd.postMessage(resultMessage(frag()))
  await flush()
  assert.deepEqual(s.completed, [frag()])
  assert.deepEqual(acks, [{ type: ACK_TYPE, state: STATE }])
})

test('同一结果经窗口消息与频道各到一次：只完成一次（state 用掉以后第二条被丢）', async () => {
  const s = setup()
  s.signIn.begin(() => AUTH_URL)
  s.postWindowMessage(ORIGIN, resultMessage(frag()))
  s.popupEnd.postMessage(resultMessage(frag()))
  await flush()
  assert.equal(s.completed.length, 1)
})

test('授权站点回的是 osu_error（玩家点了取消）：照样转给 complete，由账号层按「已取消」处理', async () => {
  const s = setup()
  s.signIn.begin(() => AUTH_URL)
  s.postWindowMessage(ORIGIN, resultMessage(frag({ code: null, error: 'access_denied' })))
  await flush()
  assert.deepEqual(s.completed, [frag({ code: null, error: 'access_denied' })])
})

test('complete 抛错：交给 failed（用户看得见的出口），不是未处理的拒绝', async () => {
  const s = setup()
  const boom = new Error('store down')
  const failing = createPopupSignIn({
    open: () => s.popup,
    assign: () => undefined,
    metrics: () => ({ screenX: 0, screenY: 0, outerWidth: 1000, outerHeight: 1000 }),
    origin: ORIGIN,
    channel: null,
    addMessageListener: (l) => {
      setTimeout(() => l({ origin: ORIGIN, data: resultMessage(frag()) }), 0)
      return () => undefined
    },
    expectedState: () => STATE,
    complete: () => Promise.reject(boom),
    failed: (error) => void s.errors.push(error),
    pollMs: 500,
  })
  live.push(failing)
  failing.begin(() => AUTH_URL)
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(s.errors, [boom])
})

test('玩家直接关掉弹窗：轮询发现后恢复（不再算开着，下次点登录开新窗），通知一次，之后不再轮询', () => {
  mock.timers.enable({ apis: ['setInterval'] })
  try {
    const popup: PopupLike = { closed: false, focus() {} }
    const s = setup({ popup })
    s.signIn.begin(() => AUTH_URL)
    assert.equal(s.signIn.isOpen(), true)
    mock.timers.tick(1500)
    assert.equal(s.closedNotices(), 0, '开着时不通知')
    ;(popup as { closed: boolean }).closed = true
    mock.timers.tick(499)
    assert.equal(s.closedNotices(), 0)
    mock.timers.tick(1)
    assert.equal(s.closedNotices(), 1)
    assert.equal(s.signIn.isOpen(), false)
    mock.timers.tick(5000)
    assert.equal(s.closedNotices(), 1, '只通知一次')
    assert.equal(s.signIn.begin(() => AUTH_URL), 'popup')
    assert.equal(s.opened.length, 2)
  } finally {
    mock.timers.reset()
  }
})

test('弹窗被判「已关」之后到达的结果（窗口被 COOP 切断时 closed 读出来是 true）：state 对得上仍然完成', async () => {
  mock.timers.enable({ apis: ['setInterval'] })
  try {
    const popup: PopupLike = { closed: true, focus() {} }
    const s = setup({ popup })
    s.signIn.begin(() => AUTH_URL)
    mock.timers.tick(500)
    assert.equal(s.closedNotices(), 1)
    s.popupEnd.postMessage(resultMessage(frag()))
    await flush()
    assert.deepEqual(s.completed, [frag()])
  } finally {
    mock.timers.reset()
  }
})

test('结果到达后不再轮询弹窗，也不会再发「已关闭」', async () => {
  mock.timers.enable({ apis: ['setInterval'] })
  try {
    const popup: PopupLike = { closed: false, focus() {} }
    const s = setup({ popup })
    s.signIn.begin(() => AUTH_URL)
    s.postWindowMessage(ORIGIN, resultMessage(frag()))
    await flush()
    ;(popup as { closed: boolean }).closed = true
    mock.timers.tick(5000)
    assert.equal(s.closedNotices(), 0)
    assert.equal(s.signIn.isOpen(), false)
  } finally {
    mock.timers.reset()
  }
})

// ---- 回调页（弹窗里）----

function callbackSetup(opts: { opener?: boolean; channel?: boolean; ackTimeoutMs?: number } = {}) {
  const [mainEnd, popupEnd] = channelPair()
  const posted: { data: unknown; target: string }[] = []
  const received: unknown[] = []
  mainEnd.addEventListener('message', (e) => received.push(e.data))
  const run = (fragment: OauthFragment) =>
    relayCallback(fragment, {
      opener: opts.opener === false ? null : { postMessage: (data, target) => void posted.push({ data, target }) },
      origin: ORIGIN,
      channel: opts.channel === false ? null : popupEnd,
      ackTimeoutMs: opts.ackTimeoutMs ?? 2500,
    })
  return { run, posted, received, mainEnd }
}

test('回调页：有 opener 时 postMessage 给它（targetOrigin 钉本站），同时走频道；主窗口 ack 后返回 true（调用方关窗）', async () => {
  const c = callbackSetup()
  const done = c.run(frag())
  await flush()
  assert.deepEqual(c.posted, [{ data: resultMessage(frag()), target: ORIGIN }])
  assert.deepEqual(c.received, [resultMessage(frag())])
  c.mainEnd.postMessage({ type: ACK_TYPE, state: STATE })
  assert.equal(await done, true)
})

test('回调页：opener 为空（COOP）时只走频道，照样等 ack', async () => {
  const c = callbackSetup({ opener: false })
  const done = c.run(frag())
  await flush()
  assert.deepEqual(c.posted, [])
  assert.deepEqual(c.received, [resultMessage(frag())])
  c.mainEnd.postMessage({ type: ACK_TYPE, state: STATE })
  assert.equal(await done, true)
})

test('回调页：别的 state 的 ack、格式不对的消息不算；超时没有 ack 返回 false（整页登录，由本页自己处理）', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const c = callbackSetup({ ackTimeoutMs: 2500 })
    const done = c.run(frag())
    await flush()
    c.mainEnd.postMessage({ type: ACK_TYPE, state: 'someone-else' })
    c.mainEnd.postMessage({ type: 'other' })
    await flush()
    mock.timers.tick(2499)
    await flush()
    mock.timers.tick(1)
    assert.equal(await done, false)
  } finally {
    mock.timers.reset()
  }
})

test('回调页：没有频道也没有 opener，直接返回 false，不等', async () => {
  const c = callbackSetup({ opener: false, channel: false })
  assert.equal(await c.run(frag()), false)
})

test('回调页：没有 state 的结果不回传（主窗口一定会丢弃），直接返回 false', async () => {
  const c = callbackSetup()
  assert.equal(await c.run(frag({ state: null })), false)
  assert.deepEqual(c.posted, [])
  assert.deepEqual(c.received, [])
})

test('parseRelayMessage / parseAck：只认约定的形状', () => {
  assert.deepEqual(parseRelayMessage(resultMessage(frag())), frag())
  assert.deepEqual(parseRelayMessage(resultMessage(frag({ code: null, error: 'access_denied' }))), frag({ code: null, error: 'access_denied' }))
  assert.equal(parseRelayMessage({ type: ACK_TYPE, state: 's' }), null)
  assert.equal(parseRelayMessage(undefined), null)
  assert.equal(parseAck({ type: ACK_TYPE, state: 's' }), 's')
  assert.equal(parseAck({ type: ACK_TYPE }), null)
  assert.equal(parseAck(resultMessage(frag())), null)
})
