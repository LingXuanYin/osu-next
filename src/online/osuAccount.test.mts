// #50：osu! 账号登录闭环的逻辑（`osuAccount.ts`）。fetch、存储、sessionStorage、时钟、随机数全部注入。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  OsuAccount,
  STATE_SESSION_KEY,
  TOKEN_REFRESH_MARGIN_MS,
  USER_CACHE_TTL_MS,
  buildAuthorizeUrl,
  generateState,
  parseUser,
  probeRelayStatus,
  readCallbackFragment,
  trustedAvatarUrl,
  type AccountDeps,
  type AccountNotice,
  type StoredToken,
} from './osuAccount.ts'
import type { KvStore } from '../storage/kvStore.ts'

const ORIGIN = 'https://site.example'

function memoryStore(): KvStore<unknown> & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>()
  return {
    map,
    get: async (k) => structuredClone(map.get(k)),
    set: async (k, v) => void map.set(k, structuredClone(v)),
    del: async (k) => void map.delete(k),
    keys: async () => [...map.keys()],
    values: async () => [...map.values()],
  }
}

function memorySession(): AccountDeps['session'] & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) }
}

interface Call {
  url: string
  method: string
  auth: string | null
  body: string | null
}

type Handler = (call: Call) => Response | Promise<Response>

/** 按路径分发的假中转。每条路径的处理器可以在用例里换掉；所有调用记在 `calls` 里。 */
function fakeRelay(routes: Record<string, Handler>) {
  const calls: Call[] = []
  const fetch: AccountDeps['fetch'] = async (input, init) => {
    const headers = new Headers(init?.headers)
    const call: Call = { url: input, method: init?.method ?? 'GET', auth: headers.get('Authorization'), body: typeof init?.body === 'string' ? init.body : null }
    calls.push(call)
    const handler = routes[input.split('?')[0]!]
    if (!handler) return new Response('not found', { status: 404 })
    return handler(call)
  }
  return { fetch, calls, routes }
}

const ME = { id: 7, username: 'peppy-like', avatar_url: 'https://a.ppy.sh/7?123.jpeg', statistics: { global_rank: 1234 } }

function tokenJson(access: string, refresh: string, expiresIn = 86400) {
  return { token_type: 'Bearer', expires_in: expiresIn, access_token: access, refresh_token: refresh }
}

function setup(routes: Record<string, Handler> = {}, opts: { now?: number; statusUrl?: string } = {}) {
  let now = opts.now ?? 1_000_000
  const store = memoryStore()
  const session = memorySession()
  const notices: AccountNotice[] = []
  let cleared = 0
  const relay = fakeRelay({
    '/api/osu/status': () => Response.json({ enabled: true, clientId: '4242' }),
    '/api/osu/token': () => Response.json(tokenJson('acc-1', 'ref-1')),
    '/api/osu/v2/me': () => Response.json(ME),
    ...routes,
  })
  const deps: AccountDeps = {
    fetch: relay.fetch,
    store,
    session,
    now: () => now,
    randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 0xff),
    origin: ORIGIN,
    notify: (n) => void notices.push(n),
    clearFragment: () => void cleared++,
    ...(opts.statusUrl !== undefined ? { statusUrl: opts.statusUrl } : {}),
  }
  const account = new OsuAccount(deps)
  return {
    account,
    store,
    session,
    relay,
    notices,
    cleared: () => cleared,
    advance: (ms: number) => void (now += ms),
    now: () => now,
  }
}

test('readCallbackFragment：只认带 osu_ 前缀的键，没有就返回 null', () => {
  assert.equal(readCallbackFragment(''), null)
  assert.equal(readCallbackFragment('#'), null)
  assert.equal(readCallbackFragment('#foo=1'), null)
  assert.deepEqual(readCallbackFragment('#osu_code=c1&osu_state=s1'), { code: 'c1', state: 's1', error: null })
  assert.deepEqual(readCallbackFragment('#osu_error=access_denied&osu_state=s1'), { code: null, state: 's1', error: 'access_denied' })
  assert.deepEqual(readCallbackFragment('#osu_code=c1'), { code: 'c1', state: null, error: null })
})

test('generateState 至少 128 bit 随机（这里 256 bit，十六进制）', () => {
  let asked = 0
  const s = generateState((n) => {
    asked = n
    return new Uint8Array(n).fill(0xab)
  })
  assert.ok(asked >= 16)
  assert.match(s, /^[0-9a-f]+$/)
  assert.ok(s.length * 4 >= 128)
})

test('buildAuthorizeUrl：client_id、固定回调、code、scope、state', () => {
  const url = new URL(buildAuthorizeUrl('4242', ORIGIN, 'st'))
  assert.equal(url.origin + url.pathname, 'https://osu.ppy.sh/oauth/authorize')
  assert.equal(url.searchParams.get('client_id'), '4242')
  assert.equal(url.searchParams.get('redirect_uri'), `${ORIGIN}/api/osu/callback`)
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('scope'), 'identify public')
  assert.equal(url.searchParams.get('state'), 'st')
})

test('trustedAvatarUrl：只认 https://a.ppy.sh 的地址', () => {
  assert.equal(trustedAvatarUrl('https://a.ppy.sh/7?1.jpeg'), 'https://a.ppy.sh/7?1.jpeg')
  for (const bad of ['http://a.ppy.sh/7', 'https://a.ppy.sh.evil.example/7', 'https://evil.example/a.ppy.sh', 'https://a.ppy.sh:444/7', 'https://u:p@a.ppy.sh/7', 'javascript:alert(1)', 'https://osu.ppy.sh/images/layout/avatar-guest.png', '', 7, null])
    assert.equal(trustedAvatarUrl(bad), null, String(bad))
})

test('probeRelayStatus：失败、404、非 JSON、enabled:false、缺 clientId 都当未启用；不抛', async () => {
  const cases: (() => Response | Promise<Response>)[] = [
    () => new Response('nope', { status: 404 }),
    () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    () => Response.json({ enabled: false }),
    () => Response.json({ enabled: true }),
    () => Response.json({ enabled: true, clientId: '' }),
    () => Response.json(null),
    () => {
      throw new TypeError('Failed to fetch')
    },
  ]
  for (const reply of cases) assert.equal(await probeRelayStatus(async () => reply()), null)
  assert.deepEqual(await probeRelayStatus(async () => Response.json({ enabled: true, clientId: '9' })), { clientId: '9' })
})

test('探测地址可注入（站点挂在子路径下时，探测跟着站点根走，落到构建里的静态「未启用」文件）', async () => {
  const seen: string[] = []
  await probeRelayStatus(async (input) => {
    seen.push(input)
    return Response.json({ enabled: false })
  }, '/sub/api/osu/status')
  assert.deepEqual(seen, ['/sub/api/osu/status'])
  const t = setup({ '/sub/api/osu/status': () => Response.json({ enabled: false }) }, { statusUrl: '/sub/api/osu/status' })
  await t.account.start('')
  assert.deepEqual(t.relay.calls.map((c) => c.url), ['/sub/api/osu/status'])
  assert.equal(t.account.snapshot.phase, 'disabled')
})

test('未启用：start 后 phase=disabled，只发一次 status，不读令牌', async () => {
  const t = setup({ '/api/osu/status': () => Response.json({ enabled: false }) })
  await t.store.set('token', { accessToken: 'a', refreshToken: 'r', expiresAt: t.now() + 1e9 } satisfies StoredToken)
  await t.account.start('')
  assert.equal(t.account.snapshot.phase, 'disabled')
  assert.deepEqual(t.relay.calls.map((c) => c.url), ['/api/osu/status'])
})

test('启用、没有令牌：signedOut；signInUrl 存 state 进 sessionStorage 并返回授权地址', async () => {
  const t = setup()
  await t.account.start('')
  assert.equal(t.account.snapshot.phase, 'signedOut')
  const url = new URL(t.account.signInUrl()!)
  const state = url.searchParams.get('state')!
  assert.equal(t.session.getItem(STATE_SESSION_KEY), state)
  assert.equal(url.searchParams.get('client_id'), '4242')
})

test('回调：state 对上 → 先抹 fragment，再换令牌、存令牌、取 me、显示用户；state 用一次即删', async () => {
  const t = setup()
  t.session.setItem(STATE_SESSION_KEY, 's-good')
  let clearedBeforeTokenPost = false
  t.relay.routes['/api/osu/token'] = () => {
    clearedBeforeTokenPost = t.cleared() === 1
    return Response.json(tokenJson('acc-1', 'ref-1'))
  }
  await t.account.start('#osu_code=c-1&osu_state=s-good')
  assert.ok(clearedBeforeTokenPost, 'POST 之前 fragment 已抹掉')
  assert.equal(t.session.getItem(STATE_SESSION_KEY), null)
  const tokenCall = t.relay.calls.find((c) => c.url === '/api/osu/token')!
  assert.equal(tokenCall.method, 'POST')
  assert.deepEqual(JSON.parse(tokenCall.body!), { code: 'c-1' })
  assert.equal(t.account.snapshot.phase, 'signedIn')
  assert.deepEqual(t.account.snapshot.user, { id: 7, username: 'peppy-like', avatarUrl: 'https://a.ppy.sh/7?123.jpeg', globalRank: 1234, isSupporter: false })
  const stored = (await t.store.get('token')) as StoredToken
  assert.equal(stored.accessToken, 'acc-1')
  assert.equal(stored.refreshToken, 'ref-1')
  assert.equal(stored.expiresAt, t.now() + 86400 * 1000)
  assert.equal(t.relay.calls.find((c) => c.url === '/api/osu/v2/me')!.auth, 'Bearer acc-1')
  assert.deepEqual(t.notices, [])
})

test('回调：state 不对或缺失 → 不换令牌、提示失败、fragment 照样抹掉', async () => {
  for (const [stored, hash] of [
    ['s-good', '#osu_code=c-1&osu_state=s-bad'],
    ['s-good', '#osu_code=c-1'],
    [null, '#osu_code=c-1&osu_state=s-good'],
  ] as const) {
    const t = setup()
    if (stored) t.session.setItem(STATE_SESSION_KEY, stored)
    await t.account.start(hash)
    assert.equal(t.cleared(), 1)
    assert.equal(t.relay.calls.filter((c) => c.url === '/api/osu/token').length, 0)
    assert.deepEqual(t.notices, ['stateMismatch'])
    assert.equal(t.account.snapshot.phase, 'signedOut')
    assert.equal(t.session.getItem(STATE_SESSION_KEY), null)
  }
})

test('回调：osu! 回传 error（玩家拒绝授权）→ 不换令牌，提示 denied', async () => {
  const t = setup()
  t.session.setItem(STATE_SESSION_KEY, 's1')
  await t.account.start('#osu_error=access_denied&osu_state=s1')
  assert.equal(t.relay.calls.filter((c) => c.url === '/api/osu/token').length, 0)
  assert.deepEqual(t.notices, ['denied'])
  assert.equal(t.account.snapshot.phase, 'signedOut')
})

test('回调：换令牌失败 → 提示失败，回未登录，不存令牌', async () => {
  const t = setup({ '/api/osu/token': () => Response.json({ error: 'invalid_grant' }, { status: 400 }) })
  t.session.setItem(STATE_SESSION_KEY, 's1')
  await t.account.start('#osu_code=c&osu_state=s1')
  assert.deepEqual(t.notices, ['exchangeFailed'])
  assert.equal(t.account.snapshot.phase, 'signedOut')
  assert.equal(await t.store.get('token'), undefined)
})

test('恢复：已有令牌与新鲜的用户缓存 → 直接 signedIn，不请求 me（TTL 内不重复请求）', async () => {
  const t = setup()
  await t.store.set('token', { accessToken: 'a', refreshToken: 'r', expiresAt: t.now() + 3_600_000 } satisfies StoredToken)
  await t.store.set('me', { user: { id: 7, username: 'cached', avatarUrl: null, globalRank: null }, fetchedAt: t.now() - 1000 })
  await t.account.start('')
  assert.equal(t.account.snapshot.phase, 'signedIn')
  assert.equal(t.account.snapshot.user?.username, 'cached')
  await t.account.ensureUser()
  assert.equal(t.relay.calls.filter((c) => c.url === '/api/osu/v2/me').length, 0)
  t.advance(USER_CACHE_TTL_MS + 1)
  await t.account.ensureUser()
  assert.equal(t.relay.calls.filter((c) => c.url === '/api/osu/v2/me').length, 1)
  assert.equal(t.account.snapshot.user?.username, 'peppy-like')
})

test('快过期（余量内）→ 请求前先续一次，用新令牌请求', async () => {
  const t = setup({ '/api/osu/token': () => Response.json(tokenJson('acc-2', 'ref-2')) })
  await t.store.set('token', { accessToken: 'acc-old', refreshToken: 'ref-old', expiresAt: t.now() + TOKEN_REFRESH_MARGIN_MS - 1 } satisfies StoredToken)
  await t.account.start('')
  const tokenCalls = t.relay.calls.filter((c) => c.url === '/api/osu/token')
  assert.equal(tokenCalls.length, 1)
  assert.deepEqual(JSON.parse(tokenCalls[0]!.body!), { refresh_token: 'ref-old' })
  assert.equal(t.relay.calls.find((c) => c.url === '/api/osu/v2/me')!.auth, 'Bearer acc-2')
  assert.equal(((await t.store.get('token')) as StoredToken).refreshToken, 'ref-2')
  assert.equal(t.account.snapshot.phase, 'signedIn')
})

test('收到 401 → 续一次再重试一次；并发请求共用同一次续期', async () => {
  let refreshes = 0
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => (release = r))
  const t = setup({
    '/api/osu/token': async () => {
      refreshes++
      await gate
      return Response.json(tokenJson('acc-new', 'ref-new'))
    },
    '/api/osu/v2/me': (c) => (c.auth === 'Bearer acc-new' ? Response.json(ME) : new Response('{}', { status: 401 })),
    '/api/osu/v2/me/osu': (c) => (c.auth === 'Bearer acc-new' ? Response.json({ ok: 1 }) : new Response('{}', { status: 401 })),
  })
  await t.store.set('token', { accessToken: 'acc-old', refreshToken: 'ref-old', expiresAt: t.now() + 3_600_000 } satisfies StoredToken)
  await t.store.set('me', { user: { id: 7, username: 'cached', avatarUrl: null, globalRank: null }, fetchedAt: t.now() })
  await t.account.start('')
  const a = t.account.apiGet('me')
  const b = t.account.apiGet('me/osu')
  await new Promise((r) => setTimeout(r, 0))
  release()
  assert.deepEqual(await a, ME)
  assert.deepEqual(await b, { ok: 1 })
  assert.equal(refreshes, 1)
})

test('迟到的 401：别的请求已经续完，这个请求直接用新令牌重试，不再续第二次', async () => {
  let refreshes = 0
  let releaseSlow: () => void = () => {}
  const slowGate = new Promise<void>((r) => (releaseSlow = r))
  const t = setup({
    '/api/osu/token': () => {
      refreshes++
      return Response.json(tokenJson(`acc-new-${refreshes}`, `ref-new-${refreshes}`))
    },
    '/api/osu/v2/me': (c) => (c.auth === 'Bearer acc-old' ? new Response('{}', { status: 401 }) : Response.json(ME)),
    '/api/osu/v2/me/osu': async (c) => {
      if (c.auth !== 'Bearer acc-old') return Response.json({ ok: c.auth })
      await slowGate
      return new Response('{}', { status: 401 })
    },
  })
  await t.store.set('token', { accessToken: 'acc-old', refreshToken: 'ref-old', expiresAt: t.now() + 3_600_000 } satisfies StoredToken)
  await t.store.set('me', { user: { id: 7, username: 'cached', avatarUrl: null, globalRank: null }, fetchedAt: t.now() })
  await t.account.start('')
  const slow = t.account.apiGet('me/osu')
  await t.account.apiGet('me')
  releaseSlow()
  assert.deepEqual(await slow, { ok: 'Bearer acc-new-1' })
  assert.equal(refreshes, 1)
})

test('续期被拒（4xx）→ 清令牌与用户缓存、回未登录、只提示一次', async () => {
  const t = setup({
    '/api/osu/token': () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
    '/api/osu/v2/me': () => new Response('{}', { status: 401 }),
  })
  await t.store.set('token', { accessToken: 'acc-old', refreshToken: 'ref-old', expiresAt: t.now() + 3_600_000 } satisfies StoredToken)
  await t.store.set('me', { user: { id: 7, username: 'cached', avatarUrl: null, globalRank: null }, fetchedAt: t.now() - USER_CACHE_TTL_MS - 1 })
  await t.account.start('')
  await Promise.allSettled([t.account.apiGet('me'), t.account.apiGet('me/osu')])
  assert.equal(t.account.snapshot.phase, 'signedOut')
  assert.equal(t.account.snapshot.user, null)
  assert.equal(await t.store.get('token'), undefined)
  assert.equal(await t.store.get('me'), undefined)
  assert.deepEqual(t.notices, ['sessionExpired'])
})

test('续期时中转不通（网络错误或 5xx）→ 不算被拒：保留令牌，不提示，请求失败', async () => {
  for (const reply of [
    () => {
      throw new TypeError('Failed to fetch')
    },
    () => Response.json({ error: 'upstream_unavailable' }, { status: 502 }),
  ]) {
    const t = setup({ '/api/osu/token': reply })
    await t.store.set('token', { accessToken: 'acc-old', refreshToken: 'ref-old', expiresAt: t.now() + 1000 } satisfies StoredToken)
    await t.store.set('me', { user: { id: 7, username: 'cached', avatarUrl: null, globalRank: null }, fetchedAt: t.now() })
    await t.account.start('')
    await assert.rejects(t.account.apiGet('me'))
    assert.equal(t.account.snapshot.phase, 'signedIn')
    assert.equal(((await t.store.get('token')) as StoredToken).refreshToken, 'ref-old')
    assert.deepEqual(t.notices, [])
  }
})

test('退出：清 IndexedDB 里的令牌与用户缓存、清 sessionStorage 残留的 state；不调 osu!', async () => {
  const t = setup()
  t.session.setItem(STATE_SESSION_KEY, 's1')
  await t.account.start('#osu_code=c&osu_state=s1')
  t.session.setItem(STATE_SESSION_KEY, 'leftover')
  const before = t.relay.calls.length
  await t.account.signOut()
  assert.equal(t.account.snapshot.phase, 'signedOut')
  assert.equal(t.account.snapshot.user, null)
  assert.deepEqual([...t.store.map.keys()], [])
  assert.equal(t.session.getItem(STATE_SESSION_KEY), null)
  assert.equal(t.relay.calls.length, before)
})

test('退出时在途的续期结果不复活会话', async () => {
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => (release = r))
  const t = setup({
    '/api/osu/token': async () => {
      await gate
      return Response.json(tokenJson('acc-new', 'ref-new'))
    },
  })
  await t.store.set('token', { accessToken: 'acc-old', refreshToken: 'ref-old', expiresAt: t.now() + 1000 } satisfies StoredToken)
  await t.store.set('me', { user: { id: 7, username: 'cached', avatarUrl: null, globalRank: null }, fetchedAt: t.now() })
  await t.account.start('')
  const pending = t.account.apiGet('me')
  await t.account.signOut()
  release()
  await assert.rejects(pending)
  assert.equal(t.account.snapshot.phase, 'signedOut')
  assert.deepEqual([...t.store.map.keys()], [])
})

test('subscribe 立即推一次当前快照，状态变化时再推', async () => {
  const t = setup()
  const seen: string[] = []
  const off = t.account.subscribe((s) => seen.push(s.phase))
  await t.account.start('')
  off()
  assert.equal(seen[0], 'unknown')
  assert.equal(seen.at(-1), 'signedOut')
})

test('用户资料里的头像不在官方头像域名 → avatarUrl 为 null（界面用占位）', async () => {
  const t = setup({ '/api/osu/v2/me': () => Response.json({ ...ME, avatar_url: 'https://evil.example/x.png' }) })
  t.session.setItem(STATE_SESSION_KEY, 's1')
  await t.account.start('#osu_code=c&osu_state=s1')
  assert.equal(t.account.snapshot.user?.avatarUrl, null)
})

test('#50 D2：parseUser 读 is_supporter（官方 `APIUser.IsSupporter`）；缺失或不是 true 都当 false', () => {
  assert.equal(parseUser({ ...ME, is_supporter: true })?.isSupporter, true)
  assert.equal(parseUser({ ...ME, is_supporter: 'yes' })?.isSupporter, false)
  assert.equal(parseUser(ME)?.isSupporter, false)
})

test('#50 D2：reloadUser 无视 TTL 重取 me（登录浮层的「刷新」）', async () => {
  const t = setup()
  await t.store.set('token', { accessToken: 'acc-1', refreshToken: 'ref-1', expiresAt: t.now() + 86_400_000 })
  await t.store.set('me', { user: { id: 7, username: 'cached', avatarUrl: null, globalRank: null }, fetchedAt: t.now() })
  await t.account.start('')
  const before = t.relay.calls.filter((c) => c.url === '/api/osu/v2/me').length
  await t.account.reloadUser()
  assert.equal(t.relay.calls.filter((c) => c.url === '/api/osu/v2/me').length, before + 1)
  assert.equal(t.account.snapshot.user?.username, 'peppy-like')
})

// ---- #199 弹窗登录：主窗口收到弹窗回传的授权结果，走与整页回来同一套的换令牌流程 ----

test('弹窗回传：pendingState 读发起时存的 state，不消耗它；对上之后 completeFromRelay 换令牌、登录，state 用一次即删', async () => {
  const t = setup()
  await t.account.start('')
  const state = new URL(t.account.signInUrl()!).searchParams.get('state')!
  assert.equal(t.account.pendingState(), state)
  assert.equal(t.account.pendingState(), state, '读不消耗')
  await t.account.completeFromRelay({ code: 'c-popup', state, error: null })
  assert.deepEqual(JSON.parse(t.relay.calls.find((c) => c.url === '/api/osu/token')!.body!), { code: 'c-popup' })
  assert.equal(t.account.snapshot.phase, 'signedIn')
  assert.equal(t.account.snapshot.user?.username, 'peppy-like')
  assert.equal(t.account.pendingState(), null)
  assert.equal(t.cleared(), 0, '弹窗回传不碰主窗口的地址栏')
  assert.deepEqual(t.notices, [])
})

test('弹窗回传：授权站点回 error（玩家点了取消）→ 不换令牌，提示 denied（界面上是「已取消」，不是错误），保持未登录', async () => {
  const t = setup()
  await t.account.start('')
  const state = new URL(t.account.signInUrl()!).searchParams.get('state')!
  await t.account.completeFromRelay({ code: null, state, error: 'access_denied' })
  assert.equal(t.relay.calls.filter((c) => c.url === '/api/osu/token').length, 0)
  assert.deepEqual(t.notices, ['denied'])
  assert.equal(t.account.snapshot.phase, 'signedOut')
})
