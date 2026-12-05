// 镜像客户端：失败回退、超时、取消、下载进度。`fetch` 全部注入，没有真实网络。夹具是手写的合成数据。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMirrorClient, type FetchLike } from './mirrorClient.ts'
import type { SessionPick } from './policy.ts'
import { AllMirrorsFailedError, MirrorError, type ListingCard, type ListingQuery } from './types.ts'

const query: ListingQuery = { text: 'demo', ruleset: 'any', category: 'leaderboard', offset: 0, limit: 30 }
const v2 = (id: number) => ({ id, title: `T${id}`, artist: 'A', creator: 'C', ranked: 1, video: false, beatmaps: [{ version: 'v', mode_int: 0, difficulty_rating: 2 }] })
const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

/** 按主机名路由的假 fetch；记录每次请求的地址与 init。 */
function fakeFetch(handlers: Record<string, (url: URL, init: RequestInit | undefined) => Response | Promise<Response>>) {
  const calls: { url: string; init: RequestInit | undefined }[] = []
  const f: FetchLike = async (url, init) => {
    calls.push({ url, init })
    const u = new URL(url)
    const h = handlers[u.host]
    if (!h) throw new TypeError('Failed to fetch')
    return h(u, init)
  }
  return { f, calls }
}

const noRandom = () => 0.1 // 会话首选 Mino

test('搜索：自动模式用会话首选的镜像，结果带上镜像名；请求只带 signal，没有自定义头、referrerPolicy', async () => {
  const { f, calls } = fakeFetch({ 'catboy.best': () => json([v2(1), v2(2)]) })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const out = await client.search(query, { setting: 'auto' })
  assert.equal(out.mirror, 'mino')
  assert.deepEqual(out.cards.map((c) => c.setId), [1, 2])
  assert.deepEqual(out.failures, [])
  assert.equal(calls.length, 1)
  assert.deepEqual(Object.keys(calls[0]!.init ?? {}), ['signal'])
})

test('搜索：首选失败换另一个，并在回调里说清失败了谁、接着试谁；之后的搜索直接用成功的那一个', async () => {
  const { f, calls } = fakeFetch({
    'catboy.best': () => new Response('x', { status: 500 }),
    'osu.direct': () => json([v2(3)]),
  })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const events: string[] = []
  const out = await client.search(query, {
    setting: 'auto',
    onAttempt: (e) => events.push(`${e.mirror}:${e.failures.map((x) => `${x.mirror}/${x.kind}`).join(',')}`),
  })
  assert.equal(out.mirror, 'osudirect')
  assert.deepEqual(events, ['mino:', 'osudirect:mino/http'])
  assert.equal(out.failures.length, 1)
  assert.equal(out.failures[0]!.mirror, 'mino')
  await client.search(query, { setting: 'auto' })
  assert.deepEqual(
    calls.map((c) => new URL(c.url).host),
    ['catboy.best', 'osu.direct', 'osu.direct'],
  )
})

test('搜索：浏览器里的 TypeError（没有 CORS 头的错误响应、断网）算 network 失败，照样回退', async () => {
  const { f } = fakeFetch({ 'osu.direct': () => json([v2(4)]) }) // Mino 没登记 => 假 fetch 抛 TypeError
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const out = await client.search(query, { setting: 'auto' })
  assert.equal(out.mirror, 'osudirect')
  assert.equal(out.failures[0]!.kind, 'network')
})

test('搜索：两个都失败退到 SayoBot 的最小搜索（没有难度）；SayoBot 的 HTTP 200 加 status -1 算失败', async () => {
  const { f } = fakeFetch({
    'api.sayobot.cn': () => json({ status: 0, data: [{ sid: 9, title: 'S', artist: 'A', creator: 'C', approved: 1 }] }),
  })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const out = await client.search(query, { setting: 'auto' })
  assert.equal(out.mirror, 'sayobot')
  assert.equal(out.cards[0]!.difficulties, null)
  assert.deepEqual(
    out.failures.map((x) => x.mirror),
    ['mino', 'osudirect'],
  )

  const bad = fakeFetch({ 'api.sayobot.cn': () => json({ status: -1 }) })
  const client2 = createMirrorClient({ fetch: bad.f, random: noRandom })
  await assert.rejects(client2.search(query, { setting: 'auto' }), (e: unknown) => e instanceof AllMirrorsFailedError && e.failures.length === 3 && e.failures[2]!.kind === 'parse')
})

test('搜索：锁定一个镜像时失败不换', async () => {
  const { f, calls } = fakeFetch({ 'osu.direct': () => json([v2(5)]) })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  await assert.rejects(client.search(query, { setting: 'mino' }), (e: unknown) => e instanceof AllMirrorsFailedError && e.failures.length === 1)
  assert.equal(calls.length, 1)
})

test('搜索：锁定时搜索成功不改会话首选，解除锁定后的「随机」仍按抽到的结果走', async () => {
  const { f, calls } = fakeFetch({ 'catboy.best': () => json([v2(1)]), 'osu.direct': () => json([v2(2)]) })
  const client = createMirrorClient({ fetch: f, random: noRandom }) // 抽到 Mino
  await client.search(query, { setting: 'osudirect' })
  await client.search(query, { setting: 'auto' })
  assert.deepEqual(
    calls.map((c) => new URL(c.url).host),
    ['osu.direct', 'catboy.best'],
  )
})

test('搜索：超时算 timeout，换下一个；用户取消不换，抛 AbortError', async () => {
  const hang = (_u: URL, init: RequestInit | undefined) =>
    new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(init.signal!.reason ?? new DOMException('aborted', 'AbortError'))))
  const { f, calls } = fakeFetch({ 'catboy.best': hang, 'osu.direct': () => json([v2(6)]) })
  const client = createMirrorClient({ fetch: f, random: noRandom, searchTimeoutMs: 20 })
  const out = await client.search(query, { setting: 'auto' })
  assert.equal(out.mirror, 'osudirect')
  assert.equal(out.failures[0]!.kind, 'timeout')

  const ctl = new AbortController()
  const client2 = createMirrorClient({ fetch: fakeFetch({ 'catboy.best': hang, 'osu.direct': hang }).f, random: noRandom, searchTimeoutMs: 5000 })
  const p = client2.search(query, { setting: 'auto', signal: ctl.signal })
  setTimeout(() => ctl.abort(), 10)
  await assert.rejects(p, (e: unknown) => e instanceof DOMException && e.name === 'AbortError')
  assert.equal(calls.length, 2)
})

// ---- #133：官方搜索源（经中转的已认证请求；这里注入假的 `official`）----

const apiSet = (id: number) => ({ id, title: `T${id}`, artist: 'A', creator: 'C', status: 'ranked', video: false, beatmaps: [{ mode_int: 0, version: 'v', difficulty_rating: 2 }] })

test('#133 已登录自动：先官方，拿到官方结果与下一页游标，不碰镜像；请求的是 beatmapsets/search 路径', async () => {
  const { f, calls } = fakeFetch({ 'catboy.best': () => json([v2(1)]) })
  const paths: string[] = []
  const client = createMirrorClient({ fetch: f, random: noRandom, official: async (path) => (paths.push(path), { beatmapsets: [apiSet(11), apiSet(12)], cursor: { id: 12 }, total: 2 }) })
  const out = await client.search(query, { setting: 'auto', signedIn: true })
  assert.equal(out.mirror, 'official')
  assert.deepEqual(out.cards.map((c) => c.setId), [11, 12])
  assert.deepEqual(out.officialCursor, { id: '12' })
  assert.equal(calls.length, 0)
  assert.equal(paths.length, 1)
  assert.ok(paths[0]!.startsWith('beatmapsets/search?'))
})

test('#133 已登录自动：官方失败（各种原因）都回退镜像链，并在回调里说清失败了谁', async () => {
  const reasons: [string, () => Promise<unknown>][] = [
    ['signedOut', () => Promise.reject(new MirrorError('official', 'signedOut', 'x'))],
    ['throttled', () => Promise.reject(new MirrorError('official', 'throttled', 'x'))],
    ['http', () => Promise.reject(new MirrorError('official', 'http', 'x', 503))],
    ['network', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['parse', async () => ({ nope: true })],
  ]
  for (const [kind, official] of reasons) {
    const { f } = fakeFetch({ 'catboy.best': () => json([v2(1)]) })
    const client = createMirrorClient({ fetch: f, random: noRandom, official })
    const events: string[] = []
    const out = await client.search(query, { setting: 'auto', signedIn: true, onAttempt: (e) => events.push(e.mirror) })
    assert.equal(out.mirror, 'mino', kind)
    assert.deepEqual(events, ['official', 'mino'], kind)
    assert.equal(out.failures[0]!.mirror, 'official', kind)
    assert.equal(out.failures[0]!.kind, kind, kind)
    assert.equal(out.officialCursor, undefined, kind)
  }
})

test('#133 官方挂住按搜索超时算，换镜像', async () => {
  const { f } = fakeFetch({ 'catboy.best': () => json([v2(1)]) })
  const client = createMirrorClient({ fetch: f, random: noRandom, searchTimeoutMs: 20, official: () => new Promise(() => {}) })
  const out = await client.search(query, { setting: 'auto', signedIn: true })
  assert.equal(out.mirror, 'mino')
  assert.equal(out.failures[0]!.kind, 'timeout')
})

test('#133 未登录自动：不调官方，直接镜像链', async () => {
  const { f } = fakeFetch({ 'catboy.best': () => json([v2(1)]) })
  let officialCalls = 0
  const client = createMirrorClient({ fetch: f, random: noRandom, official: async () => (officialCalls++, { beatmapsets: [], cursor: null }) })
  const out = await client.search(query, { setting: 'auto', signedIn: false })
  assert.equal(out.mirror, 'mino')
  assert.equal(officialCalls, 0)
})

test('#133 锁定官方：失败不换镜像，抛 AllMirrorsFailedError（只有官方一条失败）', async () => {
  const { f, calls } = fakeFetch({ 'catboy.best': () => json([v2(1)]) })
  const client = createMirrorClient({ fetch: f, random: noRandom, official: () => Promise.reject(new MirrorError('official', 'http', 'x', 500)) })
  await assert.rejects(client.search(query, { setting: 'official', signedIn: true }), (e: unknown) => e instanceof AllMirrorsFailedError && e.failures.length === 1 && e.failures[0]!.mirror === 'official')
  assert.equal(calls.length, 0)
})

test('#133 翻页跳过官方（第一页来自镜像时，续页不回到官方的第一页）', async () => {
  const { f } = fakeFetch({ 'catboy.best': () => json([v2(1)]) })
  let officialCalls = 0
  const client = createMirrorClient({ fetch: f, random: noRandom, official: async () => (officialCalls++, { beatmapsets: [], cursor: null }) })
  const out = await client.search({ ...query, offset: 30 }, { setting: 'auto', signedIn: true, skipOfficial: true })
  assert.equal(out.mirror, 'mino')
  assert.equal(officialCalls, 0)
})

test('#133 没接官方（deps 里没有 official）时官方算未登录失败，不发任何请求', async () => {
  const { f, calls } = fakeFetch({})
  const client = createMirrorClient({ fetch: f, random: noRandom })
  await assert.rejects(client.search(query, { setting: 'official', signedIn: true }), (e: unknown) => e instanceof AllMirrorsFailedError && e.failures[0]!.kind === 'signedOut')
  assert.equal(calls.length, 0)
})

// ---- 下载 ----

const zipBytes = (n: number): Uint8Array => {
  const b = new Uint8Array(n)
  b[0] = 0x50
  b[1] = 0x4b
  return b
}
function streamOf(chunks: Uint8Array[], opts: { length?: number | null; failAfter?: boolean } = {}): Response {
  let i = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(chunks[i++]!)
      else if (opts.failAfter) controller.error(new TypeError('network error'))
      else controller.close()
    },
  })
  const headers = new Headers()
  if (opts.length !== null) headers.set('content-length', String(opts.length ?? chunks.reduce((a, c) => a + c.length, 0)))
  return new Response(body, { status: 200, headers })
}

const card = (over: Partial<ListingCard> = {}): ListingCard => ({
  setId: 321,
  title: 'Demo',
  titleUnicode: 'Demo',
  artist: 'Art',
  artistUnicode: 'Art',
  creator: 'C',
  status: 'ranked',
  hasVideo: true,
  difficulties: [],
  coverUrl: '',
  previewUrl: '',
  ...over,
})

test('下载：按 Content-Length 报进度，得到 File，名字是「集合号 艺术家 - 标题.osz」', async () => {
  const { f, calls } = fakeFetch({ 'catboy.best': () => streamOf([zipBytes(40), new Uint8Array(60)]) })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const seen: [number, number | null][] = []
  const out = await client.download(card(), { setting: 'auto', noVideo: true, onProgress: (got, total) => seen.push([got, total]) })
  assert.equal(out.mirror, 'mino')
  assert.equal(calls[0]!.url, 'https://catboy.best/d/321n')
  assert.equal(out.file.name, '321 Art - Demo.osz')
  assert.equal(out.file.size, 100)
  assert.deepEqual(seen, [
    [40, 100],
    [100, 100],
  ])
})

test('下载：没有 Content-Length 时 total 是 null', async () => {
  const { f } = fakeFetch({ 'catboy.best': () => streamOf([zipBytes(10)], { length: null }) })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const seen: [number, number | null][] = []
  await client.download(card(), { setting: 'mino', noVideo: false, onProgress: (g, t) => seen.push([g, t]) })
  assert.deepEqual(seen, [[10, null]])
})

test('下载：有视频且无视频开着，Mino 失败后换 osu.direct 并带「含视频」说明，再失败换 SayoBot 带「很慢」说明', async () => {
  const { f, calls } = fakeFetch({
    'catboy.best': () => new Response('', { status: 403 }),
    'osu.direct': () => new Response('nope', { status: 404 }),
    'dl.sayobot.cn': () => streamOf([zipBytes(8)]),
  })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const events: string[] = []
  const out = await client.download(card(), {
    setting: 'auto',
    noVideo: true,
    onAttempt: (e) => events.push(`${e.mirror}[${e.notes.join('+')}]<-${e.failures.map((x) => x.mirror).join(',')}`),
  })
  assert.equal(out.mirror, 'sayobot')
  assert.deepEqual(events, ['mino[]<-', 'osudirect[includesVideo]<-mino', 'sayobot[verySlow]<-mino,osudirect'])
  assert.deepEqual(
    calls.map((c) => c.url),
    ['https://catboy.best/d/321n', 'https://osu.direct/api/d/321', 'https://dl.sayobot.cn/beatmaps/download/novideo/321'],
  )
})

test('下载：没有视频的集合，两个镜像都失败就失败，不去 SayoBot', async () => {
  const { f, calls } = fakeFetch({})
  const client = createMirrorClient({ fetch: f, random: noRandom })
  await assert.rejects(client.download(card({ hasVideo: false }), { setting: 'auto', noVideo: true }), (e: unknown) => e instanceof AllMirrorsFailedError && e.failures.length === 2)
  assert.equal(calls.length, 2)
})

test('下载：返回的不是 zip（200 的错误页）算失败；半截流中断算失败，都会换下一个', async () => {
  const { f } = fakeFetch({
    'catboy.best': () => new Response('<html>blocked</html>', { status: 200 }),
    'osu.direct': () => streamOf([zipBytes(10)]),
  })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const out = await client.download(card({ hasVideo: false }), { setting: 'auto', noVideo: false })
  assert.equal(out.mirror, 'osudirect')
  assert.equal(out.failures[0]!.kind, 'parse')

  const broken = fakeFetch({ 'catboy.best': () => streamOf([zipBytes(10)], { failAfter: true, length: 99 }), 'osu.direct': () => streamOf([zipBytes(10)]) })
  const client2 = createMirrorClient({ fetch: broken.f, random: noRandom })
  const out2 = await client2.download(card({ hasVideo: false }), { setting: 'auto', noVideo: false })
  assert.equal(out2.mirror, 'osudirect')
  assert.equal(out2.failures[0]!.kind, 'network')
})

test('下载：中途取消抛 AbortError，不换镜像', async () => {
  const ctl = new AbortController()
  const slow = (_u: URL, init: RequestInit | undefined) => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(zipBytes(10))
        init?.signal?.addEventListener('abort', () => c.error(init.signal!.reason ?? new DOMException('aborted', 'AbortError')))
      },
    })
    return new Response(body, { status: 200 })
  }
  const { f, calls } = fakeFetch({ 'catboy.best': slow, 'osu.direct': slow })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const p = client.download(card({ hasVideo: false }), { setting: 'auto', noVideo: false, signal: ctl.signal, onProgress: () => ctl.abort() })
  await assert.rejects(p, (e: unknown) => e instanceof DOMException && e.name === 'AbortError')
  assert.equal(calls.length, 1)
})

test('下载：长时间没有收到数据算 timeout（停滞超时），整个下载没有总时限', async () => {
  const stall = (_u: URL, init: RequestInit | undefined) => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(zipBytes(10))
        init?.signal?.addEventListener('abort', () => c.error(init.signal!.reason ?? new DOMException('aborted', 'AbortError')))
      },
    })
    return new Response(body, { status: 200 })
  }
  const { f } = fakeFetch({ 'catboy.best': stall })
  const client = createMirrorClient({ fetch: f, random: noRandom, stallTimeoutMs: 30 })
  await assert.rejects(client.download(card({ hasVideo: false }), { setting: 'mino', noVideo: false }), (e: unknown) => e instanceof AllMirrorsFailedError && e.failures[0]!.kind === 'timeout')
})

test('MirrorError 带镜像名与类别', () => {
  const e = new MirrorError('mino', 'http', 'x', 500)
  assert.equal(e.mirror, 'mino')
  assert.equal(e.status, 500)
})

// ---- #87 searchWith：search 的通用形式（谱面漫游用）----


const rows = (body: unknown): number[] => (Array.isArray(body) ? body.map((r: { id: number }) => r.id) : [])

test('searchWith：计划由调用方给（两家，不含 SayoBot）；每家用自己的地址；结果是调用方解析出的类型，带镜像名与失败记录', async () => {
  const { f, calls } = fakeFetch({ 'osu.direct': () => json([v2(7), v2(8)]) }) // Mino 没登记 => TypeError
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const out = await client.searchWith<number[]>({
    mirrors: (pick) => (pick.current() === 'mino' ? ['mino', 'osudirect'] : ['osudirect', 'mino']),
    urlOf: (mirror) => (mirror === 'mino' ? 'https://catboy.best/x?offset=100' : 'https://osu.direct/y?offset=300'),
    parse: (_mirror, body) => rows(body),
    rememberPreferred: true,
  })
  assert.deepEqual(out.result, [7, 8])
  assert.equal(out.mirror, 'osudirect')
  assert.deepEqual(out.failures.map((x) => `${x.mirror}/${x.kind}`), ['mino/network'])
  assert.deepEqual(calls.map((c) => c.url), ['https://catboy.best/x?offset=100', 'https://osu.direct/y?offset=300'])
  assert.deepEqual(Object.keys(calls[0]!.init ?? {}), ['signal'])
})

test('searchWith：两家都失败抛 AllMirrorsFailedError（SayoBot 不在计划里就不会被试）', async () => {
  const { f, calls } = fakeFetch({ 'api.sayobot.cn': () => json({ status: 0, data: [] }) })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  await assert.rejects(
    client.searchWith({ mirrors: () => ['mino', 'osudirect'], urlOf: (m) => `https://${m === 'mino' ? 'catboy.best' : 'osu.direct'}/s`, parse: () => 1, rememberPreferred: true }),
    (e: unknown) => e instanceof AllMirrorsFailedError && e.failures.length === 2,
  )
  assert.equal(calls.length, 2)
})

test('searchWith：parse 抛的 MirrorError 算这一家失败并回退；响应不是 JSON 算 parse 失败', async () => {
  const { f } = fakeFetch({ 'catboy.best': () => new Response('<html>', { status: 200 }), 'osu.direct': () => json([v2(1)]) })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const out = await client.searchWith({
    mirrors: () => ['mino', 'osudirect'],
    urlOf: (m) => `https://${m === 'mino' ? 'catboy.best' : 'osu.direct'}/s`,
    parse: (_m, body) => rows(body),
    rememberPreferred: false,
  })
  assert.equal(out.mirror, 'osudirect')
  assert.equal(out.failures[0]!.kind, 'parse')
})

test('searchWith：onAttempt 每次尝试前回调，带此前的失败', async () => {
  const { f } = fakeFetch({ 'catboy.best': () => new Response('x', { status: 503 }), 'osu.direct': () => json([]) })
  const client = createMirrorClient({ fetch: f, random: noRandom })
  const events: string[] = []
  await client.searchWith({
    mirrors: () => ['mino', 'osudirect'],
    urlOf: (m) => `https://${m === 'mino' ? 'catboy.best' : 'osu.direct'}/s`,
    parse: () => 0,
    rememberPreferred: false,
    onAttempt: (e) => events.push(`${e.mirror}:${e.failures.map((x) => `${x.mirror}/${x.kind}`).join(',')}`),
  })
  assert.deepEqual(events, ['mino:', 'osudirect:mino/http'])
})

test('searchWith：rememberPreferred 为真时成功的镜像成为会话首选（计划函数下次看到它），为假时不记', async () => {
  const seen: string[] = []
  const plan = (pick: SessionPick) => {
    seen.push(pick.current())
    return ['mino', 'osudirect'] as const
  }
  for (const remember of [true, false]) {
    seen.length = 0
    const { f } = fakeFetch({ 'osu.direct': () => json([]) })
    const client = createMirrorClient({ fetch: f, random: noRandom }) // 抽到 Mino
    const request = { mirrors: plan, urlOf: (m: string) => `https://${m === 'mino' ? 'catboy.best' : 'osu.direct'}/s`, parse: () => 0, rememberPreferred: remember }
    await client.searchWith(request)
    await client.searchWith(request)
    assert.deepEqual(seen, remember ? ['mino', 'osudirect'] : ['mino', 'mino'], `remember=${remember}`)
  }
})

test('searchWith：超时算 timeout 换下一个；用户取消不换，抛 AbortError', async () => {
  const hang = (_u: URL, init: RequestInit | undefined) =>
    new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(init.signal!.reason ?? new DOMException('aborted', 'AbortError'))))
  const urlOf = (m: string) => `https://${m === 'mino' ? 'catboy.best' : 'osu.direct'}/s`
  const { f } = fakeFetch({ 'catboy.best': hang, 'osu.direct': () => json([]) })
  const client = createMirrorClient({ fetch: f, random: noRandom, searchTimeoutMs: 20 })
  const out = await client.searchWith({ mirrors: () => ['mino', 'osudirect'], urlOf, parse: () => 0, rememberPreferred: false })
  assert.equal(out.failures[0]!.kind, 'timeout')

  const ctl = new AbortController()
  const hung = fakeFetch({ 'catboy.best': hang, 'osu.direct': hang })
  const client2 = createMirrorClient({ fetch: hung.f, random: noRandom, searchTimeoutMs: 5000 })
  const p = client2.searchWith({ mirrors: () => ['mino', 'osudirect'], urlOf, parse: () => 0, rememberPreferred: false, signal: ctl.signal })
  setTimeout(() => ctl.abort(), 10)
  await assert.rejects(p, (e: unknown) => e instanceof DOMException && e.name === 'AbortError')
  assert.equal(hung.calls.length, 1)
})

for (const status of [429, 503] as const) {
  test(`下载：自动下主源 HTTP ${status}（带 CORS 头、读得到状态码）算这一家失败，换下一个`, async () => {
    const { f, calls } = fakeFetch({
      'catboy.best': () => new Response('busy', { status, headers: { 'retry-after': '30' } }),
      'osu.direct': () => streamOf([zipBytes(10)]),
    })
    const client = createMirrorClient({ fetch: f, random: noRandom })
    const out = await client.download(card({ hasVideo: false }), { setting: 'auto', noVideo: true })
    assert.equal(out.mirror, 'osudirect')
    assert.equal(out.failures.length, 1)
    assert.equal(out.failures[0]!.kind, 'http')
    assert.equal(out.failures[0]!.status, status)
    assert.deepEqual(
      calls.map((c) => new URL(c.url).host),
      ['catboy.best', 'osu.direct'],
    )
  })
}
