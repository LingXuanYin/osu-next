// #159：service worker 的注册条件（serviceWorker.ts）与 `public/sw.js` 的缓存规则。
// sw.js 是不经构建的手写脚本，这里在 vm 里用假的 `self` / `caches` / `fetch` 跑它，按 fetch 事件逐条核对：拦不拦、走缓存还是走网络。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { registerServiceWorker, serviceWorkerLocation, shouldRegisterServiceWorker } from './serviceWorker.ts'

test('只在生产构建、没有测试钩子、浏览器有 serviceWorker 时注册', () => {
  assert.equal(shouldRegisterServiceWorker({ production: true, testHooks: false, hasServiceWorker: true }), true)
  assert.equal(shouldRegisterServiceWorker({ production: false, testHooks: true, hasServiceWorker: true }), false, 'vite dev')
  assert.equal(shouldRegisterServiceWorker({ production: true, testHooks: true, hasServiceWorker: true }), false, 'e2e 构建')
  assert.equal(shouldRegisterServiceWorker({ production: true, testHooks: false, hasServiceWorker: false }), false, '非安全上下文')
})

test('注册地址与作用域照 Vite 的 base：根域 / 与 Pages 的 /osu-next/', () => {
  assert.deepEqual(serviceWorkerLocation('/'), { scriptUrl: '/sw.js', scope: '/' })
  assert.deepEqual(serviceWorkerLocation('/osu-next/'), { scriptUrl: '/osu-next/sw.js', scope: '/osu-next/' })
  assert.deepEqual(serviceWorkerLocation('/osu-next'), { scriptUrl: '/osu-next/sw.js', scope: '/osu-next/' })
})

test('registerServiceWorker：条件不满足不调 register；满足时按 base 注册，被拒只记告警', async () => {
  const calls: unknown[] = []
  const ok = { register: async (url: string, opts: { scope: string }) => void calls.push([url, opts]) }
  assert.equal(registerServiceWorker({ production: false, testHooks: false, hasServiceWorker: true }, '/', ok), false)
  assert.equal(registerServiceWorker({ production: true, testHooks: false, hasServiceWorker: true }, '/osu-next/', ok), true)
  assert.deepEqual(calls, [['/osu-next/sw.js', { scope: '/osu-next/' }]])
  const warn = console.warn
  const warned: unknown[] = []
  console.warn = (...args: unknown[]) => void warned.push(args)
  try {
    registerServiceWorker({ production: true, testHooks: false, hasServiceWorker: true }, '/', { register: () => Promise.reject(new Error('denied')) })
    await new Promise((r) => setTimeout(r, 0))
  } finally {
    console.warn = warn
  }
  assert.equal(warned.length, 1)
})

// ---- sw.js ----

const SW_SOURCE = readFileSync(fileURLToPath(new URL('../../public/sw.js', import.meta.url)), 'utf8')
const ORIGIN = 'https://site.test'

interface FakeResponse {
  readonly ok: boolean
  readonly type: string
  readonly redirected: boolean
  readonly headers: Headers
  readonly tag: string
  clone(): FakeResponse
}

function response(tag: string, opts: Partial<Pick<FakeResponse, 'ok' | 'type' | 'redirected'>> & { contentType?: string } = {}): FakeResponse {
  const headers = new Headers({ 'content-type': opts.contentType ?? 'text/html; charset=utf-8' })
  const r: FakeResponse = { ok: opts.ok ?? true, type: opts.type ?? 'basic', redirected: opts.redirected ?? false, headers, tag, clone: () => r }
  return r
}

/** 假网络按路径给的 content-type：站点根下的纯文本文件（许可证、第三方声明）是 text/plain，其余是 HTML。 */
function contentTypeOf(path: string): string {
  return ['LICENSE', '.md', '.txt'].some((end) => path.endsWith(end)) ? 'text/plain; charset=utf-8' : 'text/html; charset=utf-8'
}

interface FakeRequest {
  readonly url: string
  readonly method: string
  readonly mode: string
  readonly headers: Headers
}

function request(path: string, opts: { method?: string; mode?: string; headers?: Record<string, string>; origin?: string } = {}): FakeRequest {
  return { url: `${opts.origin ?? ORIGIN}${path}`, method: opts.method ?? 'GET', mode: opts.mode ?? 'cors', headers: new Headers(opts.headers ?? {}) }
}

const keyOf = (k: string | FakeRequest): string => (typeof k === 'string' ? new URL(k, ORIGIN).href : k.url)

/** `respond` 给了就用它当网络（每次返回它给的响应），否则是按路径回显的假网络（可切离线）。 */
function loadWorker(scope: string, respond?: () => FakeResponse) {
  const listeners = new Map<string, (e: unknown) => void>()
  const stores = new Map<string, Map<string, FakeResponse>>()
  const network = { offline: false, hang: false, fetched: [] as string[], version: '' }
  const cacheFor = (name: string) => {
    let m = stores.get(name)
    if (!m) stores.set(name, (m = new Map()))
    const store = m
    return {
      match: async (k: string | FakeRequest) => store.get(keyOf(k)),
      put: async (k: string | FakeRequest, r: FakeResponse) => void store.set(keyOf(k), r),
      keys: async () => [...store.keys()].map((url) => ({ url })),
      delete: async (k: string | { url: string }) => store.delete(typeof k === 'string' ? keyOf(k) : k.url),
    }
  }
  const context = vm.createContext({
    self: {
      registration: { scope: `${ORIGIN}${scope}` },
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: (e: unknown) => void) => void listeners.set(type, fn),
      skipWaiting: () => undefined,
      clients: { claim: async () => undefined },
    },
    caches: {
      open: async (name: string) => cacheFor(name),
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    },
    fetch: (req: FakeRequest) => {
      network.fetched.push(req.url)
      if (respond) return Promise.resolve(respond())
      if (network.offline) return Promise.reject(new TypeError('offline'))
      if (network.hang) return new Promise(() => undefined)
      const path = new URL(req.url).pathname
      return Promise.resolve(response(`net:${path}${network.version}`, { contentType: contentTypeOf(path) }))
    },
    URL,
    setTimeout,
    clearTimeout,
  })
  vm.runInContext(SW_SOURCE, context)
  /** 派一个 fetch 事件；没调 respondWith（交给浏览器）时返回 null。 */
  const dispatch = async (req: FakeRequest): Promise<FakeResponse | null> => {
    let responded: Promise<FakeResponse> | null = null
    listeners.get('fetch')!({ request: req, respondWith: (p: Promise<FakeResponse>) => void (responded = p) })
    return responded === null ? null : await responded
  }
  return { dispatch, network, stores, listeners }
}

for (const scope of ['/', '/osu-next/']) {
  test(`sw.js（作用域 ${scope}）：/api/、跨域、非 GET、range 请求、作用域外的路径都不拦`, async () => {
    const sw = loadWorker(scope)
    assert.equal(await sw.dispatch(request(`${scope}api/osu/status`)), null)
    assert.equal(await sw.dispatch(request('/api/osu/me')), null)
    assert.equal(await sw.dispatch(request('/x.osz', { origin: 'https://mirror.test' })), null)
    assert.equal(await sw.dispatch(request(`${scope}assets/a-1.js`, { method: 'POST' })), null)
    assert.equal(await sw.dispatch(request(`${scope}assets/v-1.mp4`, { headers: { range: 'bytes=0-' } })), null)
    if (scope !== '/') assert.equal(await sw.dispatch(request('/other/page')), null)
    assert.equal(sw.network.fetched.length, 0)
    assert.equal(sw.stores.size, 0, '没有任何缓存被写')
  })

  test(`sw.js（作用域 ${scope}）：带哈希的资源 cache-first——第二次不走网络，离线照样返回`, async () => {
    const sw = loadWorker(scope)
    const first = await sw.dispatch(request(`${scope}assets/index-abc123.js`))
    assert.equal(first?.tag, `net:${scope}assets/index-abc123.js`)
    sw.network.offline = true
    const second = await sw.dispatch(request(`${scope}assets/index-abc123.js`))
    assert.equal(second?.tag, first?.tag)
    assert.equal(sw.network.fetched.length, 1)
  })

  test(`sw.js（作用域 ${scope}）：页面导航 network-first，离线时回落到上一次的页面`, async () => {
    const sw = loadWorker(scope)
    const online = await sw.dispatch(request(scope, { mode: 'navigate' }))
    assert.equal(online?.tag, `net:${scope}`)
    sw.network.offline = true
    const offline = await sw.dispatch(request(`${scope}?from=homescreen`, { mode: 'navigate' }))
    assert.equal(offline?.tag, `net:${scope}`, '离线时给缓存的页面')
    sw.network.offline = false
    const again = await sw.dispatch(request(`${scope}?v=2`, { mode: 'navigate' }))
    assert.equal(again?.tag, `net:${scope}`, '在线时取网络（新版本在下一次加载就生效）')
    assert.equal(sw.network.fetched.at(-1), `${ORIGIN}${scope}?v=2`)
  })
}

for (const scope of ['/', '/osu-next/']) {
  test(`sw.js（作用域 ${scope}）：导航到纯文本地址（LICENSE、第三方声明）不覆盖首页的缓存；首页导航照常更新`, async () => {
    const sw = loadWorker(scope)
    await sw.dispatch(request(scope, { mode: 'navigate' }))
    const license = await sw.dispatch(request(`${scope}LICENSE`, { mode: 'navigate' }))
    assert.equal(license?.tag, `net:${scope}LICENSE`, '在线时照常给许可证原文')
    await sw.dispatch(request(`${scope}THIRD-PARTY-NOTICES.md`, { mode: 'navigate' }))
    const homeKey = `${ORIGIN}${scope}`
    const pages = (): Map<string, FakeResponse> | undefined => [...sw.stores.entries()].find(([name]) => name.startsWith('suwebo-pages-'))?.[1]
    assert.equal(pages()?.get(homeKey)?.tag, `net:${scope}`, '首页键里仍是 HTML')

    sw.network.version = '#2'
    await sw.dispatch(request(`${scope}index.html`, { mode: 'navigate' }))
    assert.equal(pages()?.get(homeKey)?.tag, `net:${scope}index.html#2`, 'index.html 也算首页，更新首页键')

    sw.network.offline = true
    const offlineHome = await sw.dispatch(request(scope, { mode: 'navigate' }))
    assert.equal(offlineHome?.tag, `net:${scope}index.html#2`, '离线打开首页给 HTML')
    const offlineLicense = await sw.dispatch(request(`${scope}LICENSE`, { mode: 'navigate' }))
    assert.equal(offlineLicense?.tag, `net:${scope}LICENSE`, '离线打开看过的许可证给它自己的副本，不是首页')
    await assert.rejects(sw.dispatch(request(`${scope}never-seen.txt`, { mode: 'navigate' })), '没缓存过的非首页地址离线时不回落到首页')
  })

  test(`sw.js（作用域 ${scope}）：首页地址返回的不是 HTML（服务端出错页之类）时不写进首页键`, async () => {
    let next = response('html-1')
    const sw = loadWorker(scope, () => next)
    await sw.dispatch(request(scope, { mode: 'navigate' }))
    next = response('plain', { contentType: 'text/plain' })
    await sw.dispatch(request(scope, { mode: 'navigate' }))
    const pages = [...sw.stores.entries()].find(([name]) => name.startsWith('suwebo-pages-'))?.[1]
    assert.equal(pages?.get(`${ORIGIN}${scope}`)?.tag, 'html-1')
  })
}

test('sw.js：首页键里已经是纯文本（旧版本写坏的）时，离线也不把它当首页给出去', async () => {
  const sw = loadWorker('/')
  await sw.dispatch(request('/favicon.svg'))
  const pages = [...sw.stores.entries()].find(([name]) => name.startsWith('suwebo-pages-'))![1]
  pages.set(`${ORIGIN}/`, response('poisoned', { contentType: 'text/plain' }))
  sw.network.offline = true
  await assert.rejects(sw.dispatch(request('/', { mode: 'navigate' })))
})

test('sw.js：网络迟迟不回（弱网）时，导航在超时后给缓存的页面', async () => {
  const sw = loadWorker('/')
  await sw.dispatch(request('/', { mode: 'navigate' }))
  sw.network.hang = true
  const started = Date.now()
  const slow = await sw.dispatch(request('/', { mode: 'navigate' }))
  assert.equal(slow?.tag, 'net:/')
  assert.ok(Date.now() - started >= 3900, '等满超时才回落')
})

test('sw.js：不缓存失败的、跨域不透明的、重定向来的响应', async () => {
  let next: FakeResponse = response('bad', { ok: false })
  const sw = loadWorker('/', () => next)
  await sw.dispatch(request('/assets/a-1.js'))
  next = response('redir', { redirected: true })
  await sw.dispatch(request('/', { mode: 'navigate' }))
  next = response('opaque', { type: 'opaque' })
  await sw.dispatch(request('/favicon.svg'))
  for (const store of sw.stores.values()) assert.equal(store.size, 0)
})

test('sw.js：激活时删掉旧版本的缓存，别的应用的缓存不动', async () => {
  const sw = loadWorker('/')
  sw.stores.set('suwebo-assets-v0', new Map())
  sw.stores.set('other-app', new Map())
  let done: Promise<unknown> = Promise.resolve()
  sw.listeners.get('activate')!({ waitUntil: (p: Promise<unknown>) => void (done = p) })
  await done
  assert.deepEqual([...sw.stores.keys()].sort(), ['other-app'])
})
