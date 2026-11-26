# 02i：门禁的页面错误收集器把第三方内嵌资源的加载失败也算成页面错误（追加票）

**Status:** done

**阻塞**：无。**性质**：测试地基 / 门禁可靠性。**起因**：DEBTS **D199**（2026-10-17 leader 审 43o 2b 的 72 份回归时登记）。

## 现象（2026-10-17 实测）

- 一条内嵌 YouTube 播放器的用例在 43o 的终稿回归里翻红，报的是：
  - `console.error: Failed to load resource: net::ERR_CONNECTION_CLOSED @ https://static.doubleclick.net/instream/ad_status.js:0`
  - `console.error: Failed to load resource: net::ERR_CONNECTION_CLOSED @ https://googleads.g.doubleclick.net/pagead/id:0`
- 断言是 `expect(errors).toEqual([])`（`:196`），`errors` 来自 `tests/helpers/pageErrors.ts` 的 `collectPageErrors`。
- 同一条用例在**基线（`13be3e5` 的副本）**上通过、在**终稿工作树**上红；而实现方把 HEAD 构建拿来单独跑 ×3，3/3 同样红，消息相同。leader 在新构建上复跑 A 段，这条同样红，消息相同（`43o-evidence/leader/rerun-A.log.txt`）。⇒ 与 43o 的改动无关，是外部网络状态变了。
- 那两条错误来自用例里内嵌的 YouTube 播放器：广告 / 统计脚本是第三方资源，我们既不控制也测不到，它们的加载失败被当成了被测页面的错误。
- 影响面：`collectPageErrors` **被 77 份 spec 使用**。只要本机到 doubleclick 的连通性变化，任何内嵌第三方播放器的用例都可能整片翻红——门禁的绿取决于外部网站的广告接口。

## 要建什么

任选其一，写清选的是哪一种和理由；两条都要满足下面的**共同要求**：

1. **在收集器里区分第一方与第三方**：`collectPageErrors` 收到的 console 消息若来自与我们不同源的资源（`msg.location().url` 的 origin 与预览实例不同源），或其来源是第三方 iframe，则不计入 `errors`。
   - 注意 `ConsoleMessage` 不直接给 frame 信息，实现时以资源 URL 的来源为准，并写下这个近似。
2. **让用例不依赖外部网络**：内嵌播放器的资源请求在本机被拦掉或指向本地桩，该用例只在「我们自己的页面有没有报错」这件事上断言。

**共同要求**：
- 我们自己页面（同源 / `blob:` / `data:`）的 console error 与 `pageerror` 必须仍然计入。
- 反证：在副本里让产品发一条同源 `console.error`，该用例必须继续红。
- 影响面回归：`collectPageErrors` 被 77 份 spec 使用。改完至少重跑内嵌了第三方播放器的用例，以及 43c 那条靠来源 URL 定位 `ERR_FILE_NOT_FOUND` 的用例（D91 的 URL 依赖这一点）。

## 验收

1. 规则写清：哪些来源计入、哪些不计入，各自一句理由。
2. 那条内嵌播放器的用例在断网、通网两种本机网络状态下都绿（第三种：把 doubleclick 指向 127.0.0.1）。
3. 反证一条：同源 `console.error` 仍然让用例红。
4. 回归：上面列的 spec 全部重跑，逐文件对照；`npm run check` 退出 0。

## 裁定（2026-10-17，leader，派出前）

**选方案 1：在收集器里区分第一方与第三方。**

- **理由**：暴露面在共享的收集器上，85 份 spec 都经过它。方案 2 只修那一条用例，别的内嵌第三方播放器的用例照样会因外部网络翻红。
- **方向**：
  - console 消息的来源 URL 是 http(s)、并且与预览实例不同源时，不计入。
  - 其余一律计入：没有 URL、同源、`blob:`、`data:` 或其他 scheme、URL 解析不了、预览实例的 origin 还不知道。拿不准就计入，宁可多报。
  - `pageerror` 默认全部计入。
  - 预览实例的 origin 取每个测试固定的 baseURL，不在消息到达时读 `page.url()`：导航前那里是 `about:blank`，会把第一方消息全当成跨源丢掉。
  - 消息格式（D91）和返回类型不变，85 份 spec 不改。
- **网络状态只在浏览器里模拟**（`--host-resolver-rules` 或 route），不碰 hosts、防火墙、代理这类系统设置。

## 验收与关票（2026-10-17，leader）

实现方交付原文：[`02i-evidence/delivery-report.md`](../lane-reports-2026-10-01/02i-evidence/delivery-report.md)，证据在同一目录。

**结论：接受，提交，关票。D199 核销。**

**leader 复核**：
- **读 diff**：
  - `tests/helpers/pageErrors.ts` 与新增的纯函数 `tests/helpers/pageErrorSource.ts`，规则顺序符合上面「裁定」：没有 URL、解析不了、非 http(s)、回环、第一方、第一方集合为空，这几类都计入；只有 http(s) 且跨源的不计入。
  - 第一方 origin 取 `test.info().project.use.baseURL`，加上消息到达时的 http(s) `page.url()`；导航前读不到 `page.url()` 也不会误丢。
  - 返回类型与 D91 的文本格式没变，85 份 spec 没有改动。
  - `tools/`、两份 Playwright 配置一个字节没动。
- **依赖「收集到错误」的 spec**：只有新 spec 和 19c。19c 过滤的是自己注入的同源消息，仍然计入，不受影响。
- **leader 复跑**：
  - 构建来源：HEAD 前端（`git archive HEAD`，`src` 708 个文件，与 HEAD 一致）加 02i 的测试文件，新构建、通网。复跑的是 `02i-page-errors-third-party`、`43c-layout-seams` 与内嵌第三方播放器的用例，与本票相关的全部通过；另有 2 条失败与本票无关，实现方的基线和终稿上也一样。日志在 `02i-evidence/leader/`。
  - 实现方回归时的工作树里带着 19h-a 第一段尚未提交的 catch 改动。所以 leader 改用 HEAD 前端构建来复跑，这次提交里的东西因此被单独验证过。

**裁定**：
1. **偏离 1 接受**：回环主机一律计入。这比原规则更严，多计入不会漏掉我们自己的错误。
2. **偏离 2 接受**：`pageerror` 不分来源，全部计入。实现方用探针证明了 `Error` 里没有可靠的来源可供分辨。代价是第三方 iframe 里的未捕获异常仍会让门禁变红；D199 的现象里没有这一类，这一点照实写着，不另登记。
3. **网络状态的注入工具只留作证据**：在 `02i-evidence/` 下，经 `NODE_OPTIONS` 预加载，依赖 Playwright 的内部字段 `_defaultLaunchOptions`。不放进共享文件。以后真需要常设开关，再放进 `tools/local/chromium-gpu-args.mjs`。
4. **doubleclick 状态用的是本地桩**（`www.youtube.com/embed/**` 由本地桩应答），不是真的 YouTube：
   - 本机出网时只有 `--proxy-server=direct://` 能让 `--host-resolver-rules` 生效；可一旦设成直连，真 YouTube 就连不上。
   - 桩发出的是 D199 里那两个 URL，失败方式与 D199 相同（`ERR_CONNECTION_REFUSED`）。基线 ×3 全红，终稿 ×3 全绿。
   - 断网状态在基线上也是绿的：iframe 导航失败不产生 console 消息。所以这一项区分不了改动前后，只证明终稿在断网时不会变红。
