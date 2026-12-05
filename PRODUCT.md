# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

玩家：在本机浏览器里玩 osu!，自备谱面与皮肤，或从谱面列表里的第三方镜像站下载谱面（#31）。没有本站账号、没有联机对战、没有上传——成绩、回放、皮肤、设置全部留在浏览器本地的 IndexedDB。部署了登录转发的站点上，玩家可以选择用 osu! 账号登录（#50），只用来读自己的公开资料。

来源：`CLAUDE.md`「项目定位」；`docs/ALGORITHMS.md`、`docs/FORMATS.md`（长期有效的格式与公式底稿）。

## Product Purpose

把 osu!lazer（ppy/osu，MIT）的代码逻辑与算法移植到浏览器，做成一个可直接静态托管的纯前端站点；四个模式（osu!standard / taiko / catch / mania）全覆盖。成功 = 三层 parity 都成立，产物是可以直接静态托管的静态站。

来源：`CLAUDE.md`「项目定位」；`docs/asset-rules.md`（旧 `docs/SPEC.md` §0 里仍然有效的规则）。

## Positioning

**照官方，不照搬像素。** 用户任何时候都能拿官方客户端逐项对照：判定的常数、掉血、计分、难度、皮肤查表的键、动效时序、版式与层次——这些都对照官方源码（`../ppy-osu-ref`，钉在 `b11b274d` / `framework 2026.629.0`）。像素、素材、具体色值自绘。玩家自备 `.osk` 作为原味出口。

三层 parity 是三件独立的事，都算数：功能 parity（官方有的我们有没有）、数值 parity（常数是否一致，由 ppy 自己的测试向量验证）、观感 parity（照结构不照像素）。

来源：`CLAUDE.md`「项目定位」的后半段。

## Operating Context

- **交付形态**：`vite build` 的静态产物，可直接静态托管；另有一个可选的无状态同源转发（`worker/`，Cloudflare Worker，与静态资源同一个部署，只有 `/api/osu/*` 进脚本），只为 osu! 账号登录（#50）：替浏览器带 `client_secret` 换 / 续令牌，转发白名单内的 osu! API（目前只有 `me`、`me/<mode>`）。它不建数据库、不落盘、不记日志。没有转发的部署（GitHub Pages 镜像、`vite dev`）没有登录入口，其余一切照常：构建里带一份静态的 `api/osu/status`（`{"enabled":false}`），纯静态托管上探测拿到的是它；部署了转发时这个地址先进 Worker。没有本站账号系统、没有联机对战。
- **网络边界（#31，所有者 2026-12-01 裁定；#87 加漫游）**：除本站自己之外，联网出口只有玩家主动打开的谱面列表与漫游（`src/mirror/`、`src/roam/`，同一个镜像客户端）：搜索与下载直接从浏览器发往第三方镜像站（Mino、osu.direct，兜底 SayoBot），封面与试听取自官方域名的 `<img>` / `<audio>`；官方封面加载失败时换 osu.direct 按集合号给的背景图再试一次，再失败就不显示封面（#122，每张最多两次请求）。镜像站会看到玩家的搜索词和 IP，官方的封面与试听域名（`assets.ppy.sh`、`b.ppy.sh`）看到 IP；这些请求都带浏览器默认的 `Referer`（写明本站来源）。列表顶部有常驻提示条点名搜索和下载用的镜像；漫游台把同一段提示放在「漫游调谐」抽屉底部。不带自定义请求头（页面也不得设 `no-referrer`），不联系镜像站运营者，不上传任何数据。启动、选歌、游玩、回放不向第三方发任何请求，本地游玩完全离线可用。唯一的例外是漫游（#87）：进了漫游台就在后台预下载推荐列表的前几张（优先无视频版，进漫游缓存不进曲库）——在播的那张上台立即下，第 2 张在第 1 张下好或在播满 3 s 时下，第 3 张在在播满 10 s 或按了开始游玩时下，最多 3 张且不超过漫游缓存上限；漫游的局在跑时这些下载照常进行，导入仍等游玩闸门放到结算页。在播的那张还没下好时，漫游电台用官方试听（`b.ppy.sh`）顶着。离开漫游（漫游台返回主菜单、从漫游开的局或结算页转去主菜单或选歌页）时，在途的漫游下载与还在翻页的漫游搜索一并取消；刷新页面同样结束漫游。之后非漫游的游玩仍是零请求。
- **osu! 账号登录（#50，可选，所有者裁定「薄的无状态 Cloudflare Worker + 官方 OAuth」）**：新增的外连只有三条——浏览器 → 本站 `/api/osu/*`（工具栏挂上后空闲时发一次状态探测；登录后换 / 续令牌、读自己的资料，资料缓存 10 分钟）；Worker → `osu.ppy.sh`（OAuth 换令牌与白名单内的 API）；头像 `<img>` 直连官方头像域名 `a.ppy.sh`。登录时浏览器跳到 `osu.ppy.sh` 的授权页，授权结果经本站回调放进地址栏 fragment 再立即抹掉。令牌只存在浏览器的 IndexedDB，退出即清；转发只认同源请求、不发 CORS 头、不带浏览器的 Cookie / Referer；托管平台（Cloudflare）能看到经过转发的请求。浮层里有一句同样意思的隐私说明。谱面搜索、漫游、`.osz` 下载不经过转发。
- **验证环境**：在本地跑单测、构建与 Playwright（headless Chromium）；UI/动效改动必须走「改 → 截图 → 亲眼看 PNG → 再改」，最少三轮。
- **对照方法**：任何一处观感或行为与官方的差异，都以官方 `file:line` 为依据讨论，不用「感觉更像」。
- **工单体系**：GitHub Issues（`docs/agents/issue-tracker.md`）。2026-12-01 之前的工单、spec 与欠账表在只读分支 `archive/pre-cleanup-2026-12`。

来源：`tools/local/README.md`；`CLAUDE.md`「视觉验证与界面」「工单：GitHub Issues」。

## Capabilities and Constraints

- **已确认能力**：四模式可玩；谱面由用户本地导入 `.osz`，或经谱面列表从镜像站下载后走同一条导入；成绩 / 回放 / 皮肤 / 设置全部落在 IndexedDB。
- **硬约束——素材版权**：官方 `osu-resources`（默认皮肤图片 / 音效 / 字体）不是 MIT，**永不可抄**。判据是机械的一层：值写在 `osu.Game/*.cs` 里（常数、公式、时长、`OsuColour` 色值）→ 可照用；值是指向 `ppy.osu.Game.Resources` 的字符串名（贴图名 / 着色器名 / 字族名）→ 永不可用。默认皮肤的纹理由运行期生成的 SVG data URI 提供，打击音是手写合成的 PCM WAV。
- **硬约束——本仓许可证**：MIT，开源项目。为与 MIT 和上游 ppy/osu 的宽松授权保持一致，**禁止引入任何 copyleft 依赖**（GPL / LGPL / AGPL / SSPL）。
- **硬约束——谱面**：真实社区谱面不可提交（ppy 随 MIT 分发的测试夹具原样使用除外）；其余夹具自造、纯 ASCII。
- **行为基准**：没导入皮肤时目标皮肤是 **Argon**（不是 Default / Triangles）。
- **未决**：全站性的无障碍标准（WCAG 目标等级）没有由所有者定过，本记录不替所有者定。

来源：`CLAUDE.md`「素材版权边界」「本项目自己的许可证」；`docs/asset-rules.md`；Argon 一条见归档 spec 故事 309、473（[`.scratch/rebuild/spec.md`](https://github.com/LingXuanYin/suwebo/blob/archive/pre-cleanup-2026-12/.scratch/rebuild/spec.md)）。

## Brand Commitments

- **颜色**：具体色值原创选取，不精确复制官方任何已知蓝色系 hex（`docs/asset-rules.md`「色值」）。这条是设计规则，不是版权规则。
- **声音与图像**：官方素材不用；默认皮肤与打击音自绘 / 合成。

来源：`docs/asset-rules.md`；`CLAUDE.md`「素材版权边界」。

## Evidence on Hand

- 官方参照树：`../ppy-osu-ref/osu`（`pinned-b11b274d`）、`../ppy-osu-ref/osu-framework`（`pinned-framework-2026.629.0`），只读。
- 进行中的工作：GitHub Issues。
- 历史功能范围与工单（只作背景）：归档分支的 [`.scratch/rebuild/spec.md`](https://github.com/LingXuanYin/suwebo/blob/archive/pre-cleanup-2026-12/.scratch/rebuild/spec.md)（528 条用户故事）、[`.scratch/rebuild/issues/`](https://github.com/LingXuanYin/suwebo/tree/archive/pre-cleanup-2026-12/.scratch/rebuild/issues)。
- 设计令牌：`design/_tokens.css` 与 `src/app.css`（两份要同步，见 `designTokensSync` 单测）。
- **不存在的**：没有用户研究、没有真实用户测试记录、没有社区谱面、没有任何官方素材。未来工作不得虚构这几样。

来源：仓库内路径。

## Product Principles

1. **官方是设计权威。** 已经照官方做过的部分（版式、层次、动效时序、缓动、键位、流程）不因「更好看」而改；要改先拿出官方源码里的依据。
2. **结构优先于像素。** 问「官方这里是几个元素、什么层次、什么比例、什么时候动」，而不是「颜色像不像」。像素与素材是我们自己的。
3. **自绘是硬边界，不是偏好。** 纹理、声音、色值、字族名，凡是官方的资源一律重做；能在源码里读到数值的，照数值。
4. **每一处偏离都要能被指出来。** 判「保留」的偏离写进代码注释并指向 issue 号与官方 `file:line`；不写等于没做。已登记的偏离：谱面列表（#31）官方对应物是 `BeatmapListingOverlay`，但数据源是第三方镜像站而不是 osu! 官方 API，去掉了官方要求的登录门槛，没有排序条，新增常驻提示条、镜像与「无视频」偏好（镜像分浏览源与下载源两项，#122），封面加载失败时换镜像的背景图（#122），「无视频」缺省开（官方 `PreferNoVideo` 缺省关）。漫游（#87）官方没有：主菜单 Play 照官方展开成 Solo / Roam / Back（`ButtonSystemState.Play`），Roam 占官方 Multi 的位置；漫游台（`screen.name = 'roam'`，选歌页的同级全屏：当前卡封面铺满、左下编辑式信息、开始游玩下载完直接进过渡屏而不经选歌页、右侧调谐与巡航记录抽屉、精简的 Mods 抽屉）、从漫游开的局结算后回到漫游台、结算页「下一张漫游谱面」（结算页第一帧起 Enter 即开下一张；电台自动在手时结束的一局，按钮上走 2.5 s 倒数后自动开下一张、下一局电台自动照开，普通键立即开（全局快捷键、组合键、功能键停掉倒数、照原意）、在页面上点一下就取消留下，标签页隐藏时等回到前台；真人打完的一局默认不自动推进，漫游调谐抽屉的「手打结算后自动下一首」打开后同样倒数（这时游玩键既不开也不停，只有 Enter / Space 开）。官方结算页从不自动离开）；电台自动接过手的一局不进成绩库、不进本趟平均（仍算本趟一首）（官方 Autoplay 的成绩不入库，`ReplayPlayer.cs:158`），结算页的准确率、判定计数、连击、命中统计只算手打的判定（页头「手打 X / 总 Y 物件（仅计手打段）」，评级灰牌、不比个人最佳），整局都是自动的标「电台 · 自动」，巡航记录分别记「电台辅助」（带手打段）与「电台自动」，手打段统计官方没有对应物、漫游台上的预下载窗口都是新增；漫游电台：漫游台期间工具栏点唱机的队列换成漫游的流（在播那张放整首，放完记「听过」换下一张，上一首 = 从头放，没有随机），离开漫游换回整座库（官方队列永远是整座库，`MusicController.cs:459-464`）；推荐算法移植自 lEttEr93/OsuRoam（MIT）。osu! 账号登录（#50）：工具栏用户按钮与登录浮层照官方结构（`ToolbarUserButton`、`LoginOverlay`、`LoginPanel`），但官方的账号密码表单（`LoginForm.cs:65-129`，官方客户端专用的授权方式，第三方用不了）换成一个「用 osu! 账号登录」按钮，跳 osu! 授权页走 OAuth 授权码流程（令牌经本站无状态转发换取）；没有注册、记住用户名、保持登录、忘记密码；已登录时官方的在线状态下拉框（`LoginPanel.cs:174-202`）只留「退出」；浮层里加一句隐私说明；用户按钮只在部署了转发的站点上出现。
5. **验证靠眼睛与读数。** 界面改动的完成定义是「截图看过、读数对过」，不是「代码写完了」。
6. **这是游戏的界面，动态很重要。** 所有者原话「这是游戏uiux，动态很重要」（2026-07-21，见 `docs/asset-rules.md`「视觉验证」）。动效的时序与缓动照官方；不要把界面往「静止、安静」的方向优化。
