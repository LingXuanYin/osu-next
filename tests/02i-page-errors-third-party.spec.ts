// 02i 号票（DEBTS D199）：页面错误收集器 `collectPageErrors` 区分第一方与第三方。
//
// 两部分：
//  A. 不开页面：`classifyConsoleSource` / `httpOrigin`（tests/helpers/pageErrorSource.ts）的规则表，逐类一行。
//  B. 开页面（真实 Chromium + 真实的 collectPageErrors）：页面全由 page.route 喂——第一方文档挂在预览实例的 origin 下，
//     「第三方」是一个不出网的假来源 https://third-party.test——所以这份 spec 不依赖任何外部网络，
//     正是它要保护的那件事。验证：第三方 iframe / 资源的 console error 不进数组且留痕；第一方的（页内脚本、
//     被撤销的 blob: 取流（43c / D88 / D91 的形态）、data: 文档、没有来源的）一律仍在；pageerror 不分来源；
//     页面导航到别的第一方来源时（page.url() 并集）它的消息仍在。

import { test, expect } from '@playwright/test'
import { classifyConsoleSource, httpOrigin } from './helpers/pageErrorSource'
import { collectPageErrors } from './helpers/pageErrors'

const SKIPPED = 'third-party-console-error-skipped'

// --- A. 规则表（不开页面） ---

const PREVIEW = 'http://localhost:42150'
const APP = 'https://app.example.test'

type Row = { name: string; url: string | undefined | null; first: readonly string[]; count: boolean; reason: string }
const ROWS: Row[] = [
  { name: '同源（非回环的第一方来源）', url: `${APP}/assets/x.js`, first: [APP], count: true, reason: 'first-party-origin' },
  { name: '同源，host 大小写不同', url: 'HTTPS://APP.EXAMPLE.TEST/assets/x.js', first: [APP], count: true, reason: 'first-party-origin' },
  { name: '预览实例自己（回环）', url: `${PREVIEW}/assets/x.js`, first: [PREVIEW], count: true, reason: 'loopback' },
  { name: '回环别名：127.0.0.1', url: 'http://127.0.0.1:42150/assets/x.js', first: [PREVIEW], count: true, reason: 'loopback' },
  { name: '回环别名：端口不同的 localhost', url: 'http://localhost:9999/x', first: [PREVIEW], count: true, reason: 'loopback' },
  { name: '回环：[::1]', url: 'http://[::1]:42150/x', first: [PREVIEW], count: true, reason: 'loopback' },
  { name: '回环：*.localhost', url: 'http://foo.localhost/x', first: [PREVIEW], count: true, reason: 'loopback' },
  { name: '第三方：D199 的 ad_status.js', url: 'https://static.doubleclick.net/instream/ad_status.js', first: [PREVIEW], count: false, reason: 'cross-origin' },
  { name: '第三方：D199 的 pagead/id', url: 'https://googleads.g.doubleclick.net/pagead/id', first: [PREVIEW], count: false, reason: 'cross-origin' },
  { name: '第三方：同主机不同 scheme', url: 'http://app.example.test/x', first: [APP], count: false, reason: 'cross-origin' },
  { name: '第三方：同主机不同端口', url: 'https://app.example.test:8443/x', first: [APP], count: false, reason: 'cross-origin' },
  { name: '长得像回环的第三方：localhost.evil', url: 'https://localhost.evil.example/x', first: [PREVIEW], count: false, reason: 'cross-origin' },
  { name: '长得像回环的第三方：127.0.0.1.evil', url: 'http://127.0.0.1.evil.example/x', first: [PREVIEW], count: false, reason: 'cross-origin' },
  { name: 'blob:（页面自己造的 URL）', url: 'blob:http://localhost:42150/0a1b2c3d-0000-4000-8000-000000000000', first: [PREVIEW], count: true, reason: 'non-http-scheme' },
  { name: 'blob: 内嵌第三方 origin 也计入（fail-safe）', url: 'blob:https://static.doubleclick.net/0a1b2c3d', first: [PREVIEW], count: true, reason: 'non-http-scheme' },
  { name: 'data:', url: 'data:text/html,<script>console.error(1)</script>', first: [PREVIEW], count: true, reason: 'non-http-scheme' },
  { name: 'file:', url: 'file:///C:/x.js', first: [PREVIEW], count: true, reason: 'non-http-scheme' },
  { name: 'about:blank', url: 'about:blank', first: [PREVIEW], count: true, reason: 'non-http-scheme' },
  { name: 'chrome-error:', url: 'chrome-error://chromewebdata/', first: [PREVIEW], count: true, reason: 'non-http-scheme' },
  { name: 'wss:（不是 http(s)）', url: 'wss://third-party.test/socket', first: [PREVIEW], count: true, reason: 'non-http-scheme' },
  { name: '空 URL', url: '', first: [PREVIEW], count: true, reason: 'no-source' },
  { name: 'URL 缺失（undefined）', url: undefined, first: [PREVIEW], count: true, reason: 'no-source' },
  { name: 'URL 缺失（null）', url: null, first: [PREVIEW], count: true, reason: 'no-source' },
  { name: '解析失败：不是 URL', url: 'not a url', first: [PREVIEW], count: true, reason: 'unparsable' },
  { name: '解析失败：方括号不成对', url: 'http://[bad', first: [PREVIEW], count: true, reason: 'unparsable' },
  { name: '预览实例的 origin 还不知道（第一方集合为空）', url: 'https://static.doubleclick.net/x.js', first: [], count: true, reason: 'origin-unknown' },
]

for (const row of ROWS) {
  test(`规则表：${row.name} → ${row.count ? '计入' : '不计入'}（${row.reason}）`, () => {
    expect(classifyConsoleSource(row.url, row.first)).toEqual({ count: row.count, reason: row.reason })
  })
}

test('规则表：httpOrigin 只认 http(s)，其余（空、解析不了、其他 scheme）都是 undefined', () => {
  expect(httpOrigin('https://App.Example.test:443/a?b#c')).toBe('https://app.example.test')
  expect(httpOrigin('http://localhost:42150/x')).toBe('http://localhost:42150')
  for (const raw of ['', undefined, null, 'about:blank', 'blob:http://localhost:1/x', 'data:,x', 'not a url', 'ws://x.test/']) {
    expect(httpOrigin(raw), String(raw)).toBeUndefined()
  }
})

// --- B. 真实浏览器 ---

const THIRD = 'https://third-party.test'

function skippedAnnotations(): string[] {
  return test
    .info()
    .annotations.filter((a) => a.type === SKIPPED)
    .map((a) => a.description ?? '')
}

test('第三方 iframe 与第三方资源的 console error 不计入且留痕；同一页里第一方的（页内脚本、同源资源失败）一个不少', async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? '').origin
  const errors = collectPageErrors(page)

  await page.route(`${THIRD}/**`, (route) => {
    const url = route.request().url()
    if (url.endsWith('/ad.js') || url.endsWith('/gone.png')) return route.abort('connectionclosed')
    if (url.endsWith('/frame')) {
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><title>tp</title><script>console.error("tp-inline")</script><img src="/gone.png" alt="">',
      })
    }
    return route.fulfill({ status: 404, body: '' })
  })
  await page.route(`${origin}/__02i__/gone.png`, (route) => route.abort('connectionrefused'))
  await page.route(`${origin}/__02i__/first.html`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body:
        '<!doctype html><title>fp</title><body>' +
        `<script src="${THIRD}/ad.js"></script>` +
        '<script>console.error("fp-inline")</script>' +
        '<img src="/__02i__/gone.png" alt="">' +
        `<iframe src="${THIRD}/frame"></iframe></body>`,
    }),
  )
  await page.goto('/__02i__/first.html')

  // 先等第三方的痕迹到齐（正向信号），再断言数组：否则「数组是空的」可能只是消息还没到。
  await expect
    .poll(skippedAnnotations)
    .toEqual(
      expect.arrayContaining([
        `console.error: Failed to load resource: net::ERR_CONNECTION_CLOSED @ ${THIRD}/ad.js:0`,
        `console.error: Failed to load resource: net::ERR_CONNECTION_CLOSED @ ${THIRD}/gone.png:0`,
        expect.stringContaining(`console.error: tp-inline @ ${THIRD}/frame:`),
      ]),
    )
  await expect.poll(() => errors.length).toBe(2)
  expect(errors).toEqual(
    expect.arrayContaining([
      expect.stringMatching(new RegExp(`^console\\.error: fp-inline @ ${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/__02i__/first\\.html:\\d+$`)),
      `console.error: Failed to load resource: net::ERR_CONNECTION_REFUSED @ ${origin}/__02i__/gone.png:0`,
    ]),
  )
  expect(skippedAnnotations()).toHaveLength(3)
})

test('被撤销的 blob: 取流（43c / D88 / D91 的 ERR_FILE_NOT_FOUND 形态）与 blob: 脚本里的 console.error 仍计入', async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? '').origin
  const errors = collectPageErrors(page)
  await page.route(`${origin}/__02i__/blob.html`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>blob</title><body>blob' }))
  await page.goto('/__02i__/blob.html')
  await page.evaluate(() => {
    const wav = URL.createObjectURL(new Blob([new Uint8Array(64)], { type: 'audio/wav' }))
    URL.revokeObjectURL(wav)
    const audio = new Audio()
    audio.src = wav
    audio.load()
    const script = document.createElement('script')
    script.src = URL.createObjectURL(new Blob(['console.error("blob-script")'], { type: 'text/javascript' }))
    document.body.appendChild(script)
  })
  await expect.poll(() => errors.length, { message: JSON.stringify(errors) }).toBeGreaterThanOrEqual(2)
  expect(errors).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/^console\.error: Failed to load resource: net::ERR_FILE_NOT_FOUND @ blob:http:\/\/localhost:\d+\/[0-9a-f-]+:0$/),
      expect.stringMatching(/^console\.error: blob-script @ blob:http:\/\/localhost:\d+\/[0-9a-f-]+:\d+$/),
    ]),
  )
  expect(skippedAnnotations()).toEqual([])
})

test('data: 文档里的 console.error 与没有来源的 console.error 仍计入', async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? '').origin
  const errors = collectPageErrors(page)
  await page.route(`${origin}/__02i__/data.html`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>data</title><body><iframe src="data:text/html,%3Cscript%3Econsole.error(%22data-frame%22)%3C%2Fscript%3E"></iframe></body>',
    }),
  )
  await page.goto('/__02i__/data.html')
  await page.evaluate(() => console.error('evaluate-no-source'))
  await expect.poll(() => errors.length, { message: JSON.stringify(errors) }).toBe(2)
  expect(errors).toEqual(
    expect.arrayContaining([expect.stringMatching(/^console\.error: data-frame/), expect.stringMatching(/^console\.error: evaluate-no-source/)]),
  )
  expect(skippedAnnotations()).toEqual([])
})

test('pageerror 不分来源：第三方 iframe 里的未捕获异常仍计入', async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? '').origin
  const errors = collectPageErrors(page)
  await page.route(`${THIRD}/frame`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>tp</title><script>setTimeout(() => { throw new Error("tp-uncaught") }, 50)</script>' }),
  )
  await page.route(`${origin}/__02i__/pageerror.html`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>fp</title><body><iframe src="${THIRD}/frame"></iframe></body>` }),
  )
  await page.goto('/__02i__/pageerror.html')
  await expect.poll(() => errors, { message: JSON.stringify(errors) }).toEqual(['pageerror: tp-uncaught'])
})

test('页面导航到别的第一方来源（非回环、不是 baseURL）时，它的 console error 仍计入，第三方的照旧不计入', async ({ page }) => {
  const errors = collectPageErrors(page)
  const fp2 = 'https://fake-first-party.test'
  await page.route(`${THIRD}/frame`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>tp</title><script>console.error("tp-inline-2")</script>' }),
  )
  await page.route(`${fp2}/page.html`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><title>fp2</title><body><script>console.error("fp2-inline")</script><iframe src="${THIRD}/frame"></iframe></body>`,
    }),
  )
  await page.goto(`${fp2}/page.html`)
  await expect.poll(skippedAnnotations).toEqual([expect.stringContaining(`console.error: tp-inline-2 @ ${THIRD}/frame:`)])
  expect(errors).toEqual([expect.stringMatching(/^console\.error: fp2-inline @ https:\/\/fake-first-party\.test\/page\.html:\d+$/)])
})
