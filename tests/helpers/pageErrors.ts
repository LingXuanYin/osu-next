import { test } from '@playwright/test'
import type { ConsoleMessage, Page, TestInfo } from '@playwright/test'
import { classifyConsoleSource, httpOrigin } from './pageErrorSource'

// 唯一一处「打开页面的测试必须收集 console error / pageerror」的实现（.scratch/rebuild/spec.md ·
// Testing Decisions：「凡是打开页面的测试都必须收集…并断言为空」）。归档把这个收集器就地散抄在
// 38 个 spec 里，22 个会打开页面的里只有 16 个真的装了——这里收成一份，其余全部 import 它。
//
// 第一方 / 第三方（DEBTS D199、票 02i）：内嵌的 YouTube 播放器会向 doubleclick 发广告 / 统计请求，本机到它的连通性
// 一变，`Failed to load resource: net::ERR_CONNECTION_CLOSED` 就会让所有内嵌播放器的用例翻红，而那是我们既不控制也测不到的外部网络。
// 所以 **console error 按它的来源 URL 分流**：来自第三方（http(s) 且 origin 与我们的页面不同源）的不计入返回的数组，
// 只在 `test.info().annotations` 里留痕（type `third-party-console-error-skipped`，同文同址的合并成 `×N`，最多 50 条，其后合并成一条溢出计数）。
// 判定规则、每一类的理由、拿不准一律计入的 fail-safe，全部写在 ./pageErrorSource.ts 的表里，纯函数，tests/02i-page-errors-third-party.spec.ts 不开页面直接测它。
//
// **`pageerror` 一律计入，不分来源。** 探针（`.scratch/rebuild/lane-reports-2026-10-01/02i-evidence/probe-pageerror-cross-origin.log.txt`）
// 证明 Playwright 会把跨站 iframe 里的未捕获异常也发成 `pageerror`，但 `Error` 里没有可靠的来源：抛字符串时 `stack` 是空串；
// 第三方脚本直接跑在我们页面里时 stack 指向第三方 URL；第三方 postMessage 触发我们自己的处理器抛错时 stack 又是第一方 URL。
// 靠 stack 分流会在空 stack 时只能计入、在别的情形里可能误丢，所以不分流（代价：第三方 iframe 的未捕获异常仍会让门禁红，
// 本次 D199 的现象只有资源加载失败，没有 pageerror）。
//
// 「第一方」的 origin 取自两处，合起来是一个集合，**不能只在消息到达时读 `page.url()`**（导航前它是 `about:blank`，
// 第一方的消息会全被当成跨源丢掉）：
//   1. 每个测试固定的预览实例来源：`test.info().project.use.baseURL`，即配置里的 `use.baseURL`
//      （playwright.isolated.config.ts：`http://localhost:${port}`；playwright.config.ts：`http://localhost:4173`），
//      与 `page` 夹具的 baseURL 同一来源。spec 自己 `test.use({ baseURL })` 不会反映到这里（现有 spec 没有这种用法，grep 过），
//      那种情形下第 2 项在导航之后补上。
//   2. 页面**此刻**的 http(s) 主框架 origin（`page.url()`）：测试把页面导航到别的第一方来源时，该来源自动成为第一方。
// 取不到 `test.info()`（不在测试里调用）时第 1 项为空，导航前集合为空，规则按「预览实例的 origin 还不知道」计入一切。
//
// 核查产品自己有没有从别的源取资源（决定哪些失败必须计入）：`src/` 与 `index.html`、`vite.config.ts` 里没有任何绝对 URL 的
// fetch / import / `<script>` / `<link>` / CSS `url()` / 字体 / CDN / iframe；仅有的绝对 URL 是代码注释与外链按钮的目标地址
// （不自动加载）。

const SKIPPED_ANNOTATION = 'third-party-console-error-skipped'
const MAX_SKIPPED_ANNOTATIONS = 50

/** 不在测试里时 `test.info()` 会抛；这里是「取不到就退回 fail-safe（不留痕、不知道预览来源）」，不是吞掉故障。 */
function currentTestInfo(): TestInfo | undefined {
  try {
    return test.info()
  } catch {
    return undefined
  }
}

/** 每个测试固定的第一方 origin（上面第 1 项）。 */
function fixedFirstPartyOrigins(info: TestInfo | undefined): string[] {
  const origins: string[] = []
  const baseURL = (info?.project.use as { baseURL?: string } | undefined)?.baseURL
  const preview = httpOrigin(baseURL)
  if (preview !== undefined) origins.push(preview)
  return origins
}

/**
 * 订阅一个页面的 console error 与 pageerror，返回随时读随时最新的错误文本数组。
 *
 * console error 有来源 URL 时，文本形如 `console.error: <文本> @ <url>:<lineNumber>`（DEBTS D91）；pageerror 不变。
 * 第三方来源的 console error 不进数组（见文件头注释），只在 `test.info().annotations` 里留痕。
 *
 * 用法：在 `page.goto` **之前**调用（这样才不会漏掉导航期间抛出的错误），断言阶段
 * `expect(errors).toEqual([])`。
 */
export function collectPageErrors(page: Page): string[] {
  const errors: string[] = []
  const info = currentTestInfo()
  const fixedOrigins = fixedFirstPartyOrigins(info)

  const skipped = new Map<string, { count: number; annotation: { type: string; description: string } }>()
  let overflow: { count: number; annotation: { type: string; description: string } } | undefined
  const recordSkipped = (text: string): void => {
    if (info === undefined) return
    const hit = skipped.get(text)
    if (hit !== undefined) {
      hit.count += 1
      hit.annotation.description = `${text} ×${hit.count}`
      return
    }
    if (skipped.size >= MAX_SKIPPED_ANNOTATIONS) {
      if (overflow === undefined) {
        overflow = { count: 0, annotation: { type: `${SKIPPED_ANNOTATION}-overflow`, description: '' } }
        info.annotations.push(overflow.annotation)
      }
      overflow.count += 1
      overflow.annotation.description = `另有 ${overflow.count} 条（同文同址的合并后超过 ${MAX_SKIPPED_ANNOTATIONS} 种）`
      return
    }
    const annotation = { type: SKIPPED_ANNOTATION, description: text }
    skipped.set(text, { count: 1, annotation })
    info.annotations.push(annotation)
  }

  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() !== 'error') return
    // 来源（DEBTS D91）：Playwright 给出 URL 时拼上 ` @ url:lineNumber`，02c 查 43c 的 ERR_FILE_NOT_FOUND 时靠它直接
    // 看出是哪个请求。lineNumber 是 0 基（ConsoleMessage.location 的文档如此）；资源级错误没有行号，显示 0。
    const { url, lineNumber } = msg.location()
    const text = `console.error: ${msg.text()}${url ? ` @ ${url}:${lineNumber}` : ''}`
    const pageOrigin = httpOrigin(page.url())
    const verdict = classifyConsoleSource(url, pageOrigin === undefined ? fixedOrigins : [...fixedOrigins, pageOrigin])
    if (verdict.count) errors.push(text)
    else recordSkipped(text)
  })
  page.on('pageerror', (err: Error) => {
    errors.push(`pageerror: ${err.message}`)
  })
  return errors
}
