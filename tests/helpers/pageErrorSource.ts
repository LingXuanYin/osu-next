// pageErrors.ts 的纯规则部分：一条 console 消息的来源算「我们自己的页面」还是「第三方」。
// 不 import Playwright，所以 tests/02i-page-errors-third-party.spec.ts 能不开页面直接测它。
//
// 规则的出处与理由（DEBTS D199 / 票 02i）：门禁断言「被测页面没有 console error / pageerror」，
// 内嵌的第三方播放器（YouTube 的 doubleclick 广告脚本）加载失败是我们既不控制也测不到的外部网络状态，
// 不该让门禁变红；但**拿不准的一律计入**——漏计一条自己的错误，比多计一条第三方的错误代价大得多。
//
//   | 来源（`ConsoleMessage.location().url`）                       | 判定   | 理由                                               |
//   | ------------------------------------------------------------ | ------ | -------------------------------------------------- |
//   | 空 / 缺失                                                     | 计入   | 不知道是谁发的（页内脚本的 evaluate、引擎级消息）      |
//   | 解析不了                                                      | 计入   | 同上，不能把看不懂的当成第三方                        |
//   | 非 http(s)：`blob:` `data:` `file:` `about:` `ws:` 等        | 计入   | 是页面自己造出来的资源（点唱机的 blob URL 取流失败就是这一类，D88/D91） |
//   | http(s)，主机是回环（`localhost`、`127.*`、`[::1]`、`*.localhost`） | 计入   | 被测的这台机器本身，不是第三方；也挡住 localhost / 127.0.0.1 别名与端口不同的写法 |
//   | http(s)，origin 在第一方集合里                                | 计入   | 同源                                                 |
//   | http(s)，第一方集合是空的（预览实例的 origin 还不知道）          | 计入   | fail-safe：没有参照就不丢任何东西                       |
//   | http(s)，origin 不在第一方集合里                               | 不计入 | 第三方资源：我们只能证明「我们的页面」没报错              |
//
// 「第一方集合」由调用方给（pageErrors.ts 里写明各来源）；这里只判定。
// 近似：`ConsoleMessage` 不给 frame 信息，来源只能靠资源 URL 的 origin 判断。第三方 iframe 里**我们自己的**代码不存在
// （iframe 是别人的文档），所以以 URL 判定在 iframe 内外都不会误丢第一方的消息；反过来，第三方脚本被直接 `<script src>`
// 进我们自己的页面时，它的消息按 URL 也算第三方（本产品没有这种用法，见 pageErrors.ts 头注释的核查）。

export type CountReason = 'no-source' | 'unparsable' | 'non-http-scheme' | 'loopback' | 'first-party-origin' | 'origin-unknown'

export type SourceVerdict = { readonly count: true; readonly reason: CountReason } | { readonly count: false; readonly reason: 'cross-origin' }

/** `raw` 是 http(s) URL 就返回它的 origin，否则 undefined（空、解析不了、其他 scheme 都是）。 */
export function httpOrigin(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return undefined
  }
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : undefined
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || /^127(\.\d{1,3}){3}$/.test(hostname)
}

export function classifyConsoleSource(url: string | undefined | null, firstPartyOrigins: readonly string[]): SourceVerdict {
  if (!url) return { count: true, reason: 'no-source' }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { count: true, reason: 'unparsable' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { count: true, reason: 'non-http-scheme' }
  if (isLoopbackHost(parsed.hostname)) return { count: true, reason: 'loopback' }
  if (firstPartyOrigins.includes(parsed.origin)) return { count: true, reason: 'first-party-origin' }
  if (firstPartyOrigins.length === 0) return { count: true, reason: 'origin-unknown' }
  return { count: false, reason: 'cross-origin' }
}
