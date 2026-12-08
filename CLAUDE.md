# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 仓库与分支（2026-12-01 起单仓）

本仓 `LingXuanYin/suwebo` 是唯一的开发仓。分支约定写在 `CONTRIBUTING.md`「Branches」，要点：

- `master`：唯一长期分支，随时可发布。不直接在上面做功能，不 force push。
- 工作分支：`fix/<issue号>-<短名>`、`feat/…`、`perf/…`、`docs/…`、`test/…`，从最新 `master` 切出，经 PR squash 合并，合并后删除。
- `gh-pages`：只放站点构建产物，由发布流程写入，不手改。
- `archive/pre-cleanup-2026-12`：只读归档（已锁定）。2026-12-01 之前的工单、spec、草稿、车道报告、审计、交接都在它的 `.scratch/` 与 `docs/SPEC.md` 里。
- 站点只在所有者明确说「发」时才更新，日常合并不触发发布。

## 工单：GitHub Issues

- 工单、新发现、分诊全部用本仓的 GitHub Issues，约定见 `docs/agents/issue-tracker.md`，标签见 `docs/agents/triage-labels.md`。
- **不要再建 `.scratch/` 或任何本地 markdown 工单**（`.gitignore` 已忽略 `.scratch/`）。`.claude/skills/` 里提到 `.scratch/`、本地 tracker 的步骤（`/to-tickets`、`/implement-spec`、wayfinder 等），一律按 `docs/agents/issue-tracker.md` 改用 GitHub Issues。
- 代码与测试注释里的三位数或「数字+字母」编号（如 `332`、`46b`、`D28`）是历史工单与欠账，原文在归档分支：`https://github.com/LingXuanYin/suwebo/tree/archive/pre-cleanup-2026-12/.scratch/rebuild/issues`。读它们只为了解背景；新的引用写 issue 号（`#4`）。
- 提交信息写清做了什么，关联 issue 时带 `#号`（`Fixes #30`）。

## 项目定位

纯前端静态站：把 osu!lazer（ppy/osu，MIT）的**代码逻辑与算法**移植到浏览器，`vite build` 产物可直接静态托管，**无本站账号、无联机对战**，可选配同源无状态转发（`worker/`，仅处理 `/api/osu/*` 供 #50 osu! OAuth 换 / 续令牌与只读白名单 API，不建库不落盘；纯静态托管回退静态 `api/osu/status` 隐藏入口）；网络例外是玩家主动打开的谱面列表（#31，`src/mirror/`）、漫游模式（#87，`src/roam/`）与可选的 osu! 账号登录（#50，`src/online/` + `worker/`，工具栏挂载后向本站 `api/osu/status` 探测一次，登录后经本站 `/api/osu/*` 换续令牌与读白名单 API（资料 `me`、个人 `scores/best` 与 `recent`、谱面榜 `beatmaps/*/scores`、#133 谱面搜索 `beatmapsets/search`，固定带 `x-api-version: 20260717`）、头像直连 `a.ppy.sh`）：浏览器直接向第三方镜像站（Mino、osu.direct，兜底 SayoBot）下载谱面，未登录时搜索也走镜像；登录后谱面列表与漫游搜索优先经本站中转查官方 `beatmapsets/search`、失败退回镜像（搜索来源设置含「官方」，下载源不含官方、下载始终走镜像），官方封面加载失败时换 osu.direct 集合背景图重试一次（每张最多两次请求），不带自定义请求头、页面不得设 `no-referrer`（这些请求都带默认 Referer，镜像站与官方封面 / 试听域名会看到 IP 与来源站点），其余新增网络请求须先开 issue；启动、选歌（默认本地范围）、非漫游游玩与回放不向第三方发任何请求（启动仅向本站发一次 `api/osu/status` 探测；登录后选歌页切「全球」范围时经本站请求官方榜、漫游建画像时按 24h 缓存拉官方 Best；仅在玩家进入漫游台或漫游会话存活期间，允许按窗口后台预下载推荐列表前几张谱面进漫游缓存，最多 3 张且不超过漫游缓存上限，游玩中下载照常进行、导入仍等游玩闸门放到结算页，离开漫游时取消在途下载与搜索）。四模式（osu!standard / taiko / catch / mania）全覆盖；谱面由用户本地导入 `.osz`，成绩 / 回放 / 皮肤 / 设置全部落在 IndexedDB，不上传、不分发。
技术栈：Svelte 5（runes）+ TypeScript + Vite / PixiJS 8（WebGL）/ Web Audio / fflate / idb-keyval。

**三层 parity 全部算数，且是三件独立的事**：功能 parity（官方有的我们有没有）、数值 parity（判定窗 / 难度 / 掉血 / 计分的常数是否一致，**由 ppy 自己的测试向量验证**）、观感 parity（**照结构不照像素**：版式、比例、间距、动效时序、层次、缓动曲线照官方，具体像素与素材自绘；玩家自备 `.osk` 作为原味出口）。

**范围判据**：「官方有的先做到，官方没有的不做（要做需另有明确决定）」。已拒绝的需求与理由在 `.out-of-scope/`。改变产品形态的决定归所有者；怎样照官方做，按三层 parity 裁定并写进 issue。产品定位与原则见 `PRODUCT.md`。

`src/` 是 2026-09 起按票重建的实现。更早的「归档实现」已删除且不在本仓；不要把它当成要保留的设计。

## 参照实现

两棵只读参照树在仓库旁的 `../ppy-osu-ref`（`$OW_REF_ROOT`），由 `tools/ref/fetch-ref-trees.sh` 取到。都是 MIT。

| 树 | 钉在 | 里面有什么 |
| --- | --- | --- |
| `$OW_REF_ROOT/osu` | `2026.1117.0-lazer`（`078f5a22`，当前难度/解析/oracle 对齐基线）；另保留历史 tag `pinned-b11b274d`（2026-07-17） | ruleset、难度计算、计分、HP、皮肤、UI，绝大多数移植对象 |
| `$OW_REF_ROOT/osu-framework` | `2026.629.0`（= `osu.Game.csproj` 锁的版本），tag `pinned-framework-2026.629.0` | `PathApproximator`（贝塞尔细分 / Catmull / 圆弧拟合）、`Easing`、绘制基建 |

`osu` 树另有历史 tag `fetched-fc819e0`。

**参照树是 detached HEAD，多个 agent 同时在读**：不跑 `git checkout` / `switch` / `reset` / `stash`，它们会把树从其余 agent 脚下抽走。看文件用 `git show 2026.1117.0-lazer:<path>`（或 `pinned-b11b274d:<path>`），找文件用 `git ls-files | grep`，比较用不移动 HEAD 的 `git diff pinned-b11b274d 2026.1117.0-lazer -- <path>`。

## 素材版权边界（硬约束）

完整规则见 `docs/asset-rules.md`。要点：

- 官方 `osu-resources`（默认皮肤图片 / 音效 / 字体）**不是 MIT**，永不可抄。
- `src/skin/` 下**不得出现任何二进制资源**（`src/skin/noBinaryAssets.test.mts` 会查）：纹理是运行期生成的 SVG data URI，打击音是手写合成的 16-bit PCM WAV。
- **版权判据只有一层，且是机械的**：值写在 `osu.Game/*.cs` 里（hex、常量、公式、时长）→ **可抄**；值是指向 `ppy.osu.Game.Resources` 的字符串名（贴图名 / 着色器名 / 字族名）→ **永不可抄**。
- `svgDataUri()` 用 `btoa()`，生成的 SVG **必须保持纯 ASCII**，加一个中文标签就会在运行期抛错。
- 会被 ruleset `.tint` 的元素**必须画成无彩色**（烘进去的色相与 tint 相乘会发浑；共享的无彩色底图也是把所有 note 批成一个 draw call 的前提）。
- **真实社区谱面不可提交**（`.osz` / `.osu` / 音频）。例外：ppy 随 MIT 分发的测试夹具可原样使用；自造的合成夹具随仓库提交。

### 本项目自己的许可证：su!webo 自定义源代码许可协议

根目录 `LICENSE`（自定义中英双语协议，`Copyright (c) 2026 LingXuanYin`，限非商业用途，强制首屏第一眼原样保留 4 条归属链接及漫游上游 `lEttEr93/OsuRoam`，禁止删改与换皮重命名；第三方商店/小游戏平台上架须公示全部收益，扣除税费与平台费用后全额用于支持 ppy）+ `THIRD-PARTY-NOTICES.md`；`package.json` 写 `"license": "SEE LICENSE IN LICENSE"`。

- ⛔ **禁止引入任何 copyleft 依赖（GPL / LGPL / AGPL / SSPL）**。加依赖前先看它的 license 字段。
- 移植 ppy/osu 合法：上游是 MIT，衍生作品保留版权声明即可。新增第三方代码或素材时在 `THIRD-PARTY-NOTICES.md` 补一条。

## 常用命令

```
npm run dev            # vite dev server :5173（HMR）
npm run build          # → dist/
npm run build:e2e      # → dist/（带测试钩子，--mode e2e）；e2e 与 test:smoke 用它
npm run build:pages    # GitHub Pages 构建（base /suwebo/），再跑 node tools/check-pages-dist.mjs
npm run check          # 检查链，组成见 package.json 的 check 脚本
node tools/local/e2e.mjs <槽位> <端口> [--gpu] tests/<spec>   # 只跑相关的 spec；端口 42000-42999
npm run e2e:core       # 主链路门禁：只跑打了 @core 的用例
npm run e2e:full       # 全量端测：除 @gpu 以外全部
npm run e2e:gpu        # 要真 GPU、60 Hz 才稳的用例（@gpu）：发布前在有显卡的机器上跑
```

**跑浏览器测试、截图、全量门禁，或引用本机帧率之前，先读 `tools/local/README.md`。**

- `playwright.config.ts` 的 `workers: 1` 与 `--host 0.0.0.0` 保持原样：前者防计时敏感用例在多个 headless Chromium 抢 CPU 时假失败，后者防测试把局域网验收实例挤下线。
- 不经 `tools/local/` 直接跑 node 或 npm（单测、`npm run check`、一次性脚本）时，在同一条命令开头把 `TEMP`、`TMP`、`TMPDIR` 指进 `.tmp/<槽位>-tmp`。
- 端测分三层（issue #38）：新用例默认进 full，不打 tag；只有主链路上每个点的代表用例打 `{ tag: '@core' }`，要真 GPU、60 Hz 才稳的用例打 `{ tag: '@gpu' }`：帧时序、像素，以及游玩中的实时行为（真实按键判定、暂停后继续、故事板与视频同步、回放逐 tick 对比），这些在 GitHub Actions 的软件渲染 runner 上不稳。core 与 full 在 Actions 上跑，gpu 层发布前在有显卡的机器上跑。纯逻辑断言写成 `src/**/*.test.mts` / `worker/**/*.test.mts` 单测，不写 e2e。
- 跑门禁一律 `set -o pipefail`，或把命令与截断分开跑：`cmd | tail` 的退出码是 `tail` 的，本仓已因此两次把失败读成成功。
- 新 spec 的 `test` 一律从 `tests/helpers/seededTest.ts` 导入，不直接从 `@playwright/test` 导入（`expect`、`Page` 等照旧）：它的 `page` 夹具在用例开始前核对 `storageState` 预置的 IndexedDB 设置记录读得到，读不到就报「种子丢了」，免得首次运行向导因种子丢失压在点击上（issue #44）。`npm run check` 里的 `tools/check-spec-test-import.mjs` 会拦直接导入。
- 测试钩子（`window.__ow*`）必须写在 `if (__OW_TEST_HOOKS__) { … }` 之内（issue #4）：默认构建与 Pages 构建里这个开关是 false，钩子整段剥掉，`node tools/check-pages-dist.mjs` 查产物里的 `__ow`；要跑 e2e 的构建一律用 `--mode e2e`（即 `npm run build:e2e`）。

### 高速迭代与端测纪律

- **单测优先、严控新 spec**：纯逻辑、状态机、布局计算、常量与公式优先写 `src/**/*.test.mts` / `worker/**/*.test.mts`（`npm run test:unit`）；常规功能与修复**默认不新增 `.spec.ts` 文件**，需要端到端校验时优先把断言并入已有相关 spec。
- **单 PR 轻门禁 + 发布前全量**：单 PR 合并门禁只跑 `npm run check` + `@core` + 本次改动直接相关的定向用例；Preview 批次以 `E2E core` 绿即推，全量 `full`（6-shard）端测留到正式发布（「发」）前统一跑一次，不在日常小 PR 或 Preview 上重复慢跑。
- **提交前自查收口**：涉及 UI/动效的 PR，开 PR 前须完成关键分辨率/边界状态的截图自查并修完明显瑕疵，控制单 PR 审改 ≤ 1 轮。
- **硬件分层**：需要真 GPU / 60 Hz 帧时序的验证（`@gpu`）不在无独显开发机本地跑游玩端测，统一安排在有独显或云端 GPU 环境执行。

## 视觉验证与界面

- **视觉验证循环（硬性）**：任何 UI / 动效改动必须走 改 → 截图 → **用具备读图能力的模型亲眼看 PNG** → 再改，**最少三轮**（`docs/asset-rules.md`「视觉验证」；截图用 `tools/local/shot.mjs`）。只写代码不截图、或截了图不看就宣称完成，一律视为未完成。
- **界面相关的活用 impeccable**。改到 `.svelte`、CSS、版式、动效、文案的，做完后对改过的文件跑 impeccable 的 `detect --json`，每条发现要么修掉、要么确认为误报、要么写明保留理由；不跑它的 telemetry、install、update 子命令。
  - **观感 parity 优先**：照官方版式、时序、缓动的做法被检测器提出时，保留本仓做法，写明依据的官方 `file:line`。
  - 静态模式只覆盖一部分规则，「零发现」不等于通过了无障碍或版式检查；渲染态检查用 `detect --cdp`。
- **不得把用户可见的 bug 归因于 GPU / 渲染引擎**。
- 不给 `app.init()` 加 `powerPreference: 'high-performance'`（历史回退两次）。

## 协作与工具

- **每个子 agent 调用都显式写 `model` 与 `effort`**：确定性的写代码、机械改动用 `haiku` + `max`；比较复杂的实现、诊断、对抗性核实用 `sonnet` 或 `opus` + `high`。不写 `model` 会静默继承主会话的模型。
- 实现用 `/tdd`：用例先写，接线之前是红的。测试写在模块的公开接缝上。
- 并行的子 agent 之间文件所有权互不重叠，各在自己的工作分支或 worktree 里做。浏览器整台机器同一时刻只跑一个（计时敏感的用例会互相抢 CPU 假红）：`e2e.mjs`、`shot.mjs` 起浏览器前拿全机共用的锁，拿不到时退出码 75，45 秒后重跑（`tools/local/README.md`）。
- 判断一个 agent 有没有在干活，看工作树（`git status` / `git diff --stat`），不看它在 `ListAgents` 里的状态。
- 多行提交信息用 `git commit -F <file>`；`git add` 逐文件点名，不用目录通配（曾把别的 agent 的在制文件扫进提交）。
- 一次性脚本写成 `*.tmp.mjs` / `*.tmp.ts` 或放 `.tmp/`，放在工作区内。
- ⛔ **`.tmp/` 是所有 agent 共用的**：需要临时目录就建 `.tmp/<issue号>-<用途>/`，收尾时只删它；不删 `.tmp` 整个目录。

## 文档

`docs/` 下有效的：`docs/ALGORITHMS.md`、`docs/FORMATS.md`（格式与公式底稿）、`docs/research/`、`docs/asset-rules.md`、`docs/agents/`。设计令牌在 `design/`（`design/_tokens.css` 与 `src/app.css` 要同步）。历史 spec（528 条用户故事、实现与测试决策）在归档分支的 `.scratch/rebuild/spec.md`，只作背景，不再维护。

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles, used verbatim as label strings. See `docs/agents/triage-labels.md`.

### Agent briefs

Repo conventions on top of the triage skill's `AGENT-BRIEF.md` (official-class contract, known deviations, cross-ticket wiring). See `docs/agents/agent-brief.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
（两者目前均未创建；按 `docs/agents/domain.md` 的要求，缺失时静默继续，不要提示、不要预先补建。）
