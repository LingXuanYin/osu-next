// #50：同源中转的单测。全部用注入的 fetch，不碰真实的 osu!。
import test from 'node:test'
import assert from 'node:assert/strict'
import { handleOsuRelay, type RelayEnv } from './osuRelay.ts'
import { OSU_API_VERSION } from '../src/online/osuRelayProtocol.ts'

const SITE = 'https://site.example'
const ENV: RelayEnv = { OSU_CLIENT_ID: '4242', OSU_CLIENT_SECRET: 'sekrit-value-xyz' }
const TOKEN = 'tok-access-abc'
const REFRESH = 'tok-refresh-def'
const CODE = 'auth-code-123'

interface Captured {
  url: string
  method: string
  headers: Record<string, string>
  body: string
  redirect: string | undefined
}

/** 记下上游请求的假 fetch；`reply` 决定上游返回什么。 */
function fakeFetch(reply: () => Response = () => Response.json({ ok: true })) {
  const calls: Captured[] = []
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init)
    calls.push({ url: req.url, method: req.method, headers: Object.fromEntries(req.headers), body: await req.text(), redirect: init?.redirect })
    return reply()
  }
  return { fn, calls }
}

function sameOrigin(path: string, init: RequestInit & { headers?: Record<string, string> } = {}): Request {
  return new Request(`${SITE}${path}`, { ...init, headers: { 'Sec-Fetch-Site': 'same-origin', ...(init.headers ?? {}) } })
}

function postJson(body: unknown, headers: Record<string, string> = {}): Request {
  return sameOrigin('/api/osu/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: SITE, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function assertNoCors(res: Response): void {
  for (const [name] of res.headers) assert.ok(!name.toLowerCase().startsWith('access-control-'), `不该带 ${name}`)
}

test('不在 /api/osu/ 下的请求不归中转管（返回 null，交给静态资源）', async () => {
  const f = fakeFetch()
  assert.equal(await handleOsuRelay(new Request(`${SITE}/`), ENV, f.fn), null)
  assert.equal(await handleOsuRelay(new Request(`${SITE}/api/osux/status`), ENV, f.fn), null)
  assert.equal(f.calls.length, 0)
})

test('未启用：缺 id 或 secret 时 status 只回 enabled:false，其余路由 404，不发上游请求', async () => {
  for (const env of [{}, { OSU_CLIENT_ID: '1' }, { OSU_CLIENT_SECRET: 's' }, { OSU_CLIENT_ID: '', OSU_CLIENT_SECRET: 's' }] as RelayEnv[]) {
    const f = fakeFetch()
    const status = await handleOsuRelay(sameOrigin('/api/osu/status'), env, f.fn)
    assert.equal(status?.status, 200)
    assert.deepEqual(await status?.json(), { enabled: false })
    assert.equal(status?.headers.get('cache-control'), 'no-store')
    for (const req of [sameOrigin('/api/osu/callback?code=a&state=b'), postJson({ code: CODE }), sameOrigin('/api/osu/v2/me', { headers: { Authorization: `Bearer ${TOKEN}` } })]) {
      const res = await handleOsuRelay(req, env, f.fn)
      assert.equal(res?.status, 404, req.url)
    }
    assert.equal(f.calls.length, 0)
  }
})

test('启用：status 回 enabled 与 clientId，不带 secret', async () => {
  const res = await handleOsuRelay(sameOrigin('/api/osu/status'), ENV, fakeFetch().fn)
  assert.equal(res?.status, 200)
  const body = await res!.json()
  assert.deepEqual(body, { enabled: true, clientId: '4242' })
  assert.ok(!JSON.stringify(body).includes(ENV.OSU_CLIENT_SECRET!))
  assertNoCors(res!)
})

test('跨源 Origin 与 Sec-Fetch-Site: cross-site / same-site / none 都拒绝（403），不发上游', async () => {
  const f = fakeFetch()
  const cases: Request[] = [
    new Request(`${SITE}/api/osu/status`, { headers: { Origin: 'https://evil.example' } }),
    new Request(`${SITE}/api/osu/status`, { headers: { 'Sec-Fetch-Site': 'cross-site' } }),
    new Request(`${SITE}/api/osu/status`, { headers: { 'Sec-Fetch-Site': 'same-site' } }),
    new Request(`${SITE}/api/osu/v2/me`, { headers: { 'Sec-Fetch-Site': 'none', Authorization: `Bearer ${TOKEN}` } }),
    postJson({ code: CODE }, { Origin: 'https://evil.example' }),
    postJson({ code: CODE }, { 'Sec-Fetch-Site': 'cross-site' }),
  ]
  for (const req of cases) {
    const res = await handleOsuRelay(req, ENV, f.fn)
    assert.equal(res?.status, 403, `${req.method} ${req.url}`)
    assertNoCors(res!)
  }
  assert.equal(f.calls.length, 0)
})

test('方法不对 405：status/callback/v2 只收 GET，token 只收 POST', async () => {
  const f = fakeFetch()
  const cases: Request[] = [
    sameOrigin('/api/osu/status', { method: 'POST' }),
    sameOrigin('/api/osu/callback?code=a&state=b', { method: 'POST' }),
    sameOrigin('/api/osu/token'),
    sameOrigin('/api/osu/v2/me', { method: 'PUT', headers: { Authorization: `Bearer ${TOKEN}` } }),
    sameOrigin('/api/osu/v2/me', { method: 'OPTIONS' }),
  ]
  for (const req of cases) {
    const res = await handleOsuRelay(req, ENV, f.fn)
    assert.equal(res?.status, 405, `${req.method} ${req.url}`)
    assertNoCors(res!)
  }
  assert.equal(f.calls.length, 0)
})

test('callback：不换令牌，302 回站点根，code/state 放进 fragment；只认请求自身的 origin', async () => {
  const f = fakeFetch()
  // 从 osu! 授权页跳回来是跨站的顶层导航，callback 不做同源检查（它只是把参数挪进 fragment）。
  const req = new Request(`${SITE}/api/osu/callback?code=${CODE}&state=st%2Fate&redirect_uri=https://evil.example/x`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })
  const res = await handleOsuRelay(req, ENV, f.fn)
  assert.equal(res?.status, 302)
  const location = new URL(res!.headers.get('location')!)
  assert.equal(location.origin, SITE)
  assert.equal(location.pathname, '/')
  assert.equal(location.search, '')
  const frag = new URLSearchParams(location.hash.slice(1))
  assert.equal(frag.get('osu_code'), CODE)
  assert.equal(frag.get('osu_state'), 'st/ate')
  assert.equal([...frag.keys()].length, 2, '只带白名单里的键')
  assert.equal(res!.headers.get('cache-control'), 'no-store')
  assert.equal(f.calls.length, 0, 'callback 不发上游请求')
})

test('callback：osu! 回传 error 时同样带回 fragment', async () => {
  const res = await handleOsuRelay(new Request(`${SITE}/api/osu/callback?error=access_denied&state=s1`), ENV, fakeFetch().fn)
  assert.equal(res?.status, 302)
  const frag = new URLSearchParams(new URL(res!.headers.get('location')!).hash.slice(1))
  assert.equal(frag.get('osu_error'), 'access_denied')
  assert.equal(frag.get('osu_state'), 's1')
  assert.equal(frag.get('osu_code'), null)
})

test('token（code）：带 secret 与固定 redirect_uri 换令牌，原样返回 osu! 的 JSON 与状态码', async () => {
  const upstreamBody = { token_type: 'Bearer', expires_in: 86400, access_token: TOKEN, refresh_token: REFRESH }
  const f = fakeFetch(() => Response.json(upstreamBody, { status: 200, headers: { 'Set-Cookie': 'osu_session=abc', 'Access-Control-Allow-Origin': '*' } }))
  const res = await handleOsuRelay(postJson({ code: CODE }, { Cookie: 'mine=1', Referer: `${SITE}/`, 'CF-Connecting-IP': '1.2.3.4' }), ENV, f.fn)
  assert.equal(res?.status, 200)
  assert.deepEqual(await res!.json(), upstreamBody)
  assert.equal(res!.headers.get('set-cookie'), null, 'Set-Cookie 被剥')
  assert.equal(res!.headers.get('cache-control'), 'no-store')
  assertNoCors(res!)
  assert.equal(f.calls.length, 1)
  const up = f.calls[0]!
  assert.equal(up.url, 'https://osu.ppy.sh/oauth/token')
  assert.equal(up.method, 'POST')
  const form = new URLSearchParams(up.body)
  assert.equal(form.get('grant_type'), 'authorization_code')
  assert.equal(form.get('code'), CODE)
  assert.equal(form.get('client_id'), '4242')
  assert.equal(form.get('client_secret'), ENV.OSU_CLIENT_SECRET)
  assert.equal(form.get('redirect_uri'), `${SITE}/api/osu/callback`)
  // 上游只带必要的头：没有 Cookie、Referer、CF-*、Origin。
  assert.deepEqual(Object.keys(up.headers).sort(), ['accept', 'content-type'])
})

test('token（refresh_token）：grant_type 与 scope 由服务端定，上游错误码原样回给浏览器', async () => {
  const f = fakeFetch(() => Response.json({ error: 'invalid_grant' }, { status: 400 }))
  const res = await handleOsuRelay(postJson({ refresh_token: REFRESH }), ENV, f.fn)
  assert.equal(res?.status, 400)
  assert.deepEqual(await res!.json(), { error: 'invalid_grant' })
  const form = new URLSearchParams(f.calls[0]!.body)
  assert.equal(form.get('grant_type'), 'refresh_token')
  assert.equal(form.get('refresh_token'), REFRESH)
  assert.equal(form.get('scope'), 'identify public')
  assert.equal(form.get('code'), null)
})

test('token：体不合法一律 400（或 415），不发上游；调用方改不了 redirect_uri / grant_type', async () => {
  const f = fakeFetch()
  const bad: Request[] = [
    postJson('not json'),
    postJson([CODE]),
    postJson({}),
    postJson({ code: '' }),
    postJson({ code: 7 }),
    postJson({ code: CODE, refresh_token: REFRESH }),
    postJson({ code: CODE, redirect_uri: 'https://evil.example/cb' }),
    postJson({ refresh_token: REFRESH, grant_type: 'client_credentials' }),
    postJson({ code: 'x'.repeat(20_000) }),
  ]
  for (const [i, req] of bad.entries()) {
    const res = await handleOsuRelay(req, ENV, f.fn)
    assert.equal(res?.status, 400, `bad body #${i}`)
  }
  const wrongType = await handleOsuRelay(postJson({ code: CODE }, { 'Content-Type': 'text/plain' }), ENV, f.fn)
  assert.equal(wrongType?.status, 415)
  const formType = await handleOsuRelay(postJson({ code: CODE }, { 'Content-Type': 'application/x-www-form-urlencoded' }), ENV, f.fn)
  assert.equal(formType?.status, 415)
  assert.equal(f.calls.length, 0)
  // application/json 带 charset 参数照样收。
  const ok = await handleOsuRelay(postJson({ code: CODE }, { 'Content-Type': 'application/json; charset=utf-8' }), ENV, fakeFetch().fn)
  assert.equal(ok?.status, 200)
})

test('v2 白名单：me 与 me/<mode> 转发，原样透传 Bearer；查询串丢弃；上游头被剥、Set-Cookie 被剥', async () => {
  for (const path of ['me', 'me/osu', 'me/taiko', 'me/fruits', 'me/mania']) {
    const f = fakeFetch(() => Response.json({ id: 1, username: 'x' }, { headers: { 'Set-Cookie': 'a=b' } }))
    const req = sameOrigin(`/api/osu/v2/${path}?key=leak&limit=5`, {
      headers: { Authorization: `Bearer ${TOKEN}`, Cookie: 'mine=1', Referer: `${SITE}/`, 'CF-Connecting-IP': '1.2.3.4', 'CF-Ray': 'r', 'X-Forwarded-For': '1.2.3.4', 'User-Agent': 'ua' },
    })
    const res = await handleOsuRelay(req, ENV, f.fn)
    assert.equal(res?.status, 200, path)
    assert.equal(res!.headers.get('set-cookie'), null)
    assert.equal(res!.headers.get('cache-control'), 'no-store')
    assertNoCors(res!)
    const up = f.calls[0]!
    assert.equal(up.url, `https://osu.ppy.sh/api/v2/${path}`)
    assert.equal(up.method, 'GET')
    assert.equal(up.redirect, 'manual', '不跟随上游的跳转')
    assert.deepEqual(Object.keys(up.headers).sort(), ['accept', 'authorization', 'x-api-version'])
    assert.equal(up.headers.authorization, `Bearer ${TOKEN}`)
    assert.equal(up.headers['x-api-version'], OSU_API_VERSION)
  }
})

test('v2 白名单外一律 404，不做通用代理', async () => {
  const f = fakeFetch()
  for (const path of ['', 'users/2', 'me/', 'me/catch', 'me/osu/extra', 'me%2Fosu', 'beatmaps/1/scores/extra', 'beatmaps/1', 'users/2/scores/firsts', 'users/2/scores/pinned', 'users/2/scores', 'users/me/scores/best', 'me/../users/2', 'ME', 'me/fruits/../../friends']) {
    const res = await handleOsuRelay(sameOrigin(`/api/osu/v2/${path}`, { headers: { Authorization: `Bearer ${TOKEN}` } }), ENV, f.fn)
    assert.equal(res?.status, 404, path)
  }
  const unknown = await handleOsuRelay(sameOrigin('/api/osu/whatever'), ENV, f.fn)
  assert.equal(unknown?.status, 404)
  assert.equal(f.calls.length, 0)
})

test('v2：没有或不是 Bearer 的 Authorization 回 401，不发上游', async () => {
  const f = fakeFetch()
  for (const headers of [{}, { Authorization: 'Basic abc' }, { Authorization: 'Bearer ' }, { Authorization: 'Bearer a b' }] as Record<string, string>[]) {
    const res = await handleOsuRelay(sameOrigin('/api/osu/v2/me', { headers }), ENV, f.fn)
    assert.equal(res?.status, 401, JSON.stringify(headers))
  }
  assert.equal(f.calls.length, 0)
})

test('上游跳转不转给浏览器（502），上游失败回 502', async () => {
  const redirect = await handleOsuRelay(
    sameOrigin('/api/osu/v2/me', { headers: { Authorization: `Bearer ${TOKEN}` } }),
    ENV,
    fakeFetch(() => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example/' } })).fn,
  )
  assert.equal(redirect?.status, 502)
  assert.equal(redirect!.headers.get('location'), null)
  const failing = async (): Promise<Response> => {
    throw new Error('network down')
  }
  const originalError = console.error
  console.error = () => {}
  try {
    const res = await handleOsuRelay(postJson({ code: CODE }), ENV, failing)
    assert.equal(res?.status, 502)
  } finally {
    console.error = originalError
  }
})

test('令牌、授权码、secret 不出现在任何日志调用里', async () => {
  const logged: string[] = []
  const methods = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const
  const saved = methods.map((m) => console[m])
  for (const m of methods) console[m] = (...args: unknown[]) => void logged.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
  try {
    const failing = async (): Promise<Response> => {
      throw new Error(`boom ${TOKEN} ${CODE}`)
    }
    const ok = fakeFetch(() => Response.json({ access_token: TOKEN, refresh_token: REFRESH }))
    const reqs = (): Request[] => [
      sameOrigin('/api/osu/status'),
      new Request(`${SITE}/api/osu/callback?code=${CODE}&state=s`),
      postJson({ code: CODE }),
      postJson({ refresh_token: REFRESH }),
      postJson({ code: CODE, extra: TOKEN }),
      sameOrigin('/api/osu/v2/me', { headers: { Authorization: `Bearer ${TOKEN}` } }),
      sameOrigin('/api/osu/v2/users/1', { headers: { Authorization: `Bearer ${TOKEN}` } }),
    ]
    for (const req of reqs()) await handleOsuRelay(req, ENV, ok.fn)
    for (const req of reqs()) await handleOsuRelay(req, ENV, failing)
  } finally {
    methods.forEach((m, i) => (console[m] = saved[i]!))
  }
  const all = logged.join('\n')
  for (const secret of [TOKEN, REFRESH, CODE, ENV.OSU_CLIENT_SECRET!]) assert.ok(!all.includes(secret), `日志里出现了 ${secret}`)
})

// ---- #50 D2：成绩路由（`users/{id}/scores/best|recent`、`beatmaps/{id}/scores`）。id 与查询值逐项校验，不合法的整请求 400。----

async function apiCall(pathAndQuery: string, f = fakeFetch(() => Response.json({ scores: [] }))): Promise<{ res: Response | null; f: ReturnType<typeof fakeFetch> }> {
  const res = await handleOsuRelay(sameOrigin(`/api/osu/v2/${pathAndQuery}`, { headers: { Authorization: `Bearer ${TOKEN}` } }), ENV, f.fn)
  return { res, f }
}

test('成绩路由：合法的路径与查询原样转给上游（只带放行的参数），带服务端固定的 x-api-version', async () => {
  const cases: [string, string][] = [
    ['users/2/scores/best?mode=osu&limit=100', 'https://osu.ppy.sh/api/v2/users/2/scores/best?mode=osu&limit=100'],
    ['users/12345/scores/best?mode=mania&limit=1&offset=0&legacy_only=0', 'https://osu.ppy.sh/api/v2/users/12345/scores/best?mode=mania&limit=1&offset=0&legacy_only=0'],
    ['users/7/scores/recent?mode=fruits&limit=50&include_fails=1', 'https://osu.ppy.sh/api/v2/users/7/scores/recent?mode=fruits&limit=50&include_fails=1'],
    ['users/7/scores/recent', 'https://osu.ppy.sh/api/v2/users/7/scores/recent'],
    ['beatmaps/75/scores?mode=taiko&type=global', 'https://osu.ppy.sh/api/v2/beatmaps/75/scores?mode=taiko&type=global'],
    ['beatmaps/75/scores?mode=osu&type=global&mods[]=HD&mods[]=DT&legacy_only=1', 'https://osu.ppy.sh/api/v2/beatmaps/75/scores?mode=osu&type=global&mods%5B%5D=HD&mods%5B%5D=DT&legacy_only=1'],
    ['beatmaps/75/scores?mode=mania&mods%5B%5D=4K&mods%5B%5D=NM', 'https://osu.ppy.sh/api/v2/beatmaps/75/scores?mode=mania&mods%5B%5D=4K&mods%5B%5D=NM'],
    // 官方三位的缩写：`ManiaModKey10`（10K）、`ModScoreV2`（SV2）。
    ['beatmaps/75/scores?mode=mania&mods[]=10K&mods[]=SV2', 'https://osu.ppy.sh/api/v2/beatmaps/75/scores?mode=mania&mods%5B%5D=10K&mods%5B%5D=SV2'],
  ]
  for (const [path, upstream] of cases) {
    const { res, f } = await apiCall(path)
    assert.equal(res?.status, 200, path)
    assert.equal(f.calls.length, 1, path)
    assert.equal(f.calls[0]!.url, upstream, path)
    assert.equal(f.calls[0]!.headers['x-api-version'], OSU_API_VERSION)
  }
})

test('x-api-version 由服务端固定：浏览器传来的值不认，上游只看到中转自己的', async () => {
  const f = fakeFetch(() => Response.json({ scores: [] }))
  const req = sameOrigin('/api/osu/v2/beatmaps/75/scores?mode=osu', { headers: { Authorization: `Bearer ${TOKEN}`, 'x-api-version': '20190101' } })
  const res = await handleOsuRelay(req, ENV, f.fn)
  assert.equal(res?.status, 200)
  assert.equal(f.calls[0]!.headers['x-api-version'], OSU_API_VERSION)
  assert.match(OSU_API_VERSION, /^\d{8}$/)
})

test('成绩路由的 id：只认不带前导零、符号、编码的十进制正整数，否则 404，不发上游', async () => {
  for (const id of ['0', '01', '-1', '+1', '1.0', '1e3', '%31', '0x10', '%201', 'abc', '99999999999999999999', '']) {
    for (const path of [`users/${id}/scores/best`, `beatmaps/${id}/scores`]) {
      const { res, f } = await apiCall(path)
      assert.equal(res?.status, 404, path)
      assert.equal(f.calls.length, 0, path)
    }
  }
})

test('成绩路由的查询值逐项校验：不合法、重复、未知参数的整请求 400，不悄悄丢掉，不发上游', async () => {
  const bad = [
    'users/2/scores/best?mode=catch',
    'users/2/scores/best?mode=OSU',
    'users/2/scores/best?mode=',
    'users/2/scores/best?limit=0',
    'users/2/scores/best?limit=101',
    'users/2/scores/best?limit=1.5',
    'users/2/scores/best?limit=010',
    'users/2/scores/best?limit=-1',
    'users/2/scores/best?offset=-1',
    'users/2/scores/best?offset=01',
    'users/2/scores/best?offset=x',
    'users/2/scores/best?legacy_only=2',
    'users/2/scores/best?legacy_only=true',
    'users/2/scores/best?include_fails=1',
    'users/2/scores/best?mode=osu&mode=taiko',
    'users/2/scores/best?key=leak',
    'users/2/scores/recent?include_fails=yes',
    'users/2/scores/recent?type=global',
    'beatmaps/75/scores?type=country',
    'beatmaps/75/scores?type=friend',
    'beatmaps/75/scores?limit=50',
    'beatmaps/75/scores?offset=0',
    'beatmaps/75/scores?mods[]=hd',
    'beatmaps/75/scores?mods[]=HDDT',
    'beatmaps/75/scores?mods[]=H',
    // 解码后是字面的 `%48D`（`%25` 是 `%`）：百分号不在缩写字符里。直接写 `%48D` 会被 URLSearchParams 解成 `HD`，那是合法的 HD。
    'beatmaps/75/scores?mods[]=%2548D',
    'beatmaps/75/scores?mods[]=hd1',
    'beatmaps/75/scores?mods[]=10KK',
    'beatmaps/75/scores?mods[]=',
    'beatmaps/75/scores?mods[]=HD&mods[]=HD',
    'beatmaps/75/scores?mods=HD',
    `beatmaps/75/scores?${Array.from({ length: 17 }, (_, i) => `mods[]=${String.fromCharCode(65 + i)}A`).join('&')}`,
  ]
  for (const path of bad) {
    const { res, f } = await apiCall(path)
    assert.equal(res?.status, 400, path)
    assert.deepEqual(await res!.json(), { error: 'invalid_query' }, path)
    assert.equal(f.calls.length, 0, path)
  }
})

test('成绩路由的上游 429 / 5xx 原样回给浏览器（客户端据此显示「暂时不可用」）', async () => {
  for (const status of [429, 500, 503]) {
    const { res } = await apiCall('beatmaps/75/scores?mode=osu', fakeFetch(() => Response.json({ error: 'x' }, { status })))
    assert.equal(res?.status, status)
  }
})

// ---- #133：谱面搜索 `beatmapsets/search`（参数照 `SearchBeatmapSetsRequest.cs:84-115`，游标照 `WebRequestExtensions.cs:17-23`）----

test('#133 谱面搜索：合法的查询逐项放行、原样转给上游，带服务端固定的 x-api-version', async () => {
  const cases: [string, string][] = [
    ['beatmapsets/search', 'https://osu.ppy.sh/api/v2/beatmapsets/search'],
    ['beatmapsets/search?q=&s=leaderboard&sort=ranked_desc&nsfw=false', 'https://osu.ppy.sh/api/v2/beatmapsets/search?q=&s=leaderboard&sort=ranked_desc&nsfw=false'],
    ['beatmapsets/search?q=synthetic%20words&m=3&s=any&sort=relevance_desc&nsfw=true', 'https://osu.ppy.sh/api/v2/beatmapsets/search?q=synthetic+words&m=3&s=any&sort=relevance_desc&nsfw=true'],
    ['beatmapsets/search?q=stars%3E%3D4%20length%3C%3D300%20keys%3D4&m=0&s=ranked&sort=plays_asc', 'https://osu.ppy.sh/api/v2/beatmapsets/search?q=stars%3E%3D4+length%3C%3D300+keys%3D4&m=0&s=ranked&sort=plays_asc'],
    ['beatmapsets/search?c=recommended.converts.featured_artists&e=video.storyboard&g=14&l=1', 'https://osu.ppy.sh/api/v2/beatmapsets/search?c=recommended.converts.featured_artists&e=video.storyboard&g=14&l=1'],
    ['beatmapsets/search?s=favourites&sort=nominations_desc', 'https://osu.ppy.sh/api/v2/beatmapsets/search?s=favourites&sort=nominations_desc'],
    ['beatmapsets/search?s=mine&sort=updated_asc&g=1&l=14', 'https://osu.ppy.sh/api/v2/beatmapsets/search?s=mine&sort=updated_asc&g=1&l=14'],
    ['beatmapsets/search?s=ranked&cursor[approved_date]=1700000000000&cursor[id]=123', 'https://osu.ppy.sh/api/v2/beatmapsets/search?s=ranked&cursor%5Bapproved_date%5D=1700000000000&cursor%5Bid%5D=123'],
    ['beatmapsets/search?cursor%5B_score%5D=12.5&cursor%5Bid%5D=9', 'https://osu.ppy.sh/api/v2/beatmapsets/search?cursor%5B_score%5D=12.5&cursor%5Bid%5D=9'],
  ]
  for (const [path, upstream] of cases) {
    const { res, f } = await apiCall(path, fakeFetch(() => Response.json({ beatmapsets: [], cursor: null })))
    assert.equal(res?.status, 200, path)
    assert.equal(f.calls.length, 1, path)
    assert.equal(f.calls[0]!.url, upstream, path)
    assert.equal(f.calls[0]!.headers['x-api-version'], OSU_API_VERSION, path)
    assert.equal(f.calls[0]!.method, 'GET', path)
  }
})

test('#133 谱面搜索：每一类不合法（未知参数、重复、越界、大小写、要 supporter 的 r / played、坏游标）整请求 400，不发上游', async () => {
  const bad = [
    // q：超长、控制字符、重复
    `beatmapsets/search?q=${'a'.repeat(201)}`,
    'beatmapsets/search?q=a%00b',
    'beatmapsets/search?q=a%0Ab',
    'beatmapsets/search?q=a&q=b',
    // m：只有 0–3
    'beatmapsets/search?m=4',
    'beatmapsets/search?m=-1',
    'beatmapsets/search?m=01',
    'beatmapsets/search?m=',
    'beatmapsets/search?m=osu',
    // s：官方 SearchCategory 的小写名
    'beatmapsets/search?s=Ranked',
    'beatmapsets/search?s=approved',
    'beatmapsets/search?s=',
    // sort：criteria_asc / criteria_desc
    'beatmapsets/search?sort=ranked',
    'beatmapsets/search?sort=ranked_up',
    'beatmapsets/search?sort=Ranked_desc',
    'beatmapsets/search?sort=stars_desc',
    // nsfw
    'beatmapsets/search?nsfw=1',
    'beatmapsets/search?nsfw=TRUE',
    // c / e：点分隔、官方枚举、不重复、不空
    'beatmapsets/search?c=recommended.recommended',
    'beatmapsets/search?c=featuredartists',
    'beatmapsets/search?c=',
    'beatmapsets/search?c=converts.',
    'beatmapsets/search?e=video.video',
    'beatmapsets/search?e=Video',
    'beatmapsets/search?e=nsfw',
    // g / l：官方枚举的整数值（Any 不发）
    'beatmapsets/search?g=0',
    'beatmapsets/search?g=8',
    'beatmapsets/search?g=15',
    'beatmapsets/search?l=0',
    'beatmapsets/search?l=15',
    'beatmapsets/search?l=en',
    // 要 supporter 的筛选本 PR 不放
    'beatmapsets/search?r=XH',
    'beatmapsets/search?played=played',
    // 未知参数
    'beatmapsets/search?limit=50',
    'beatmapsets/search?cursor_string=abc',
    'beatmapsets/search?page=2',
    // 游标：键与值的字符集、长度、个数、重复
    'beatmapsets/search?cursor[ID]=1',
    'beatmapsets/search?cursor[]=1',
    'beatmapsets/search?cursor[id]=',
    'beatmapsets/search?cursor[id]=1&cursor[id]=2',
    'beatmapsets/search?cursor[id]=a%20b',
    'beatmapsets/search?cursor[id]=a%2Fb',
    `beatmapsets/search?cursor[id]=${'9'.repeat(65)}`,
    `beatmapsets/search?cursor[${'k'.repeat(33)}]=1`,
    'beatmapsets/search?cursor[a]=1&cursor[b]=1&cursor[c]=1&cursor[d]=1&cursor[e]=1',
    'beatmapsets/search?cursor=1',
  ]
  for (const path of bad) {
    const { res, f } = await apiCall(path)
    assert.equal(res?.status, 400, path)
    assert.deepEqual(await res!.json(), { error: 'invalid_query' }, path)
    assert.equal(f.calls.length, 0, path)
  }
})

test('#133 谱面搜索：只有 GET；路径多一段或换个名字都是 404；上游 429 / 5xx 原样回', async () => {
  for (const path of ['beatmapsets/search/1', 'beatmapsets/searches', 'beatmapsets/1/download', 'beatmapsets/1']) {
    const { res, f } = await apiCall(path)
    assert.equal(res?.status, 404, path)
    assert.equal(f.calls.length, 0, path)
  }
  const post = await handleOsuRelay(sameOrigin('/api/osu/v2/beatmapsets/search', { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` } }), ENV, fakeFetch().fn)
  assert.equal(post?.status, 405)
  for (const status of [429, 503]) {
    const { res } = await apiCall('beatmapsets/search?s=any', fakeFetch(() => Response.json({ error: 'x' }, { status })))
    assert.equal(res?.status, status)
  }
})
