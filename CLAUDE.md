# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 执行环境：本机（2026-10-12 所有者裁定）

- 所有开发在本机（Windows 11 + RTX 4060 Laptop + Intel iGPU）。`npm run check`、`tsc`、`vite build/dev/preview`、Playwright 一律在本机跑，不需要任何远端服务。
- **集成分支是 `rebuild/lanes-2026-10-01`**。`master` 只是它的快进镜像，让新会话克隆到的默认分支不过期。
- **分支、合并、推送由 leader（Claude）自己管理，不交给所有者**（2026-10-07 所有者裁定；2026-10-13 重申「你是leader，分支你自己管好」）：
  - 串行推进时直接在集成分支上提交，提交信息以票号开头（`git log --grep '^<票号>'` 可追溯）；
  - 并行的票在各自 worktree 的分支上做，合并回集成分支后删掉；
  - 推送前先 `git fetch`，确认远端集成分支是本地的祖先，只做快进推送，再把 `master` 快进到同一提交（不 force）。
- **写代码交给 Claude 子 agent，档位按所有者 2026-10-13 的裁定**（原话：「写代码之类的确定性全部用haiku 5.5 max，如果比较复杂那就sonnet5.5 xhigh 或者opus 5.5 xhigh」）；**2026-11-16 起 sonnet / opus 一律用 `high`**（所有者 2026-11-16：「effort都改到high」，并确认以后都用 high）。
- mattpocock/skills 装在 `.claude/skills/`（来源与版本见 `.claude/skills/README.md`）。不确定走哪个流程，用 `/ask-matt`。

## 现状：按票重建中

`src/` 是按票重建的实现，不是归档。**归档实现已于 2026-09-08 移除**（01 号票），因为留着它，实现方会把它读成「要保留的设计」。

- 归档实现不在本仓。
- 允许从归档搬运，但每次搬运都必须是写进 spec 的显式决定。判「照搬」也不等于跳过验收：归档对计分 / HP 的 parity 改动没有任何数值夹具验证过。

## 计划与流程

spec 与票都已开出，这是一次多会话构建，走 matt 主流程的 `/implement-spec`（或逐票 `/implement`）：

- 每张票交一个实现方，在自己的 worktree 里用 `/tdd` 做；测试只写在 spec「Testing Decisions」定的接缝上；交之前把集成分支最新提交并进自己的分支，再并入集成分支。
- 所有票做完后，在集成分支上跑一次 `/code-review`。
- 新发现（缺口、缺陷、本票范围外的事）开成 `needs-triage` 的票，用 `/triage` 定。
- 票面正文里的分段、修复轮、leader 分段审查等流程安排，以本节为准。票面与 brief 里写的「拔线即红」，由 `/tdd` 的先红后绿满足：用例先写，接线之前是红的，不另建变异副本。

| 文件 | 是什么 |
| --- | --- |
| `.scratch/rebuild/issues/NN-*.md` | 逐票。**状态只看票面的 `**Status:**` 行**（约定见 `docs/agents/issue-tracker.md`）。分诊过的票，文末「Comments」里的 agent brief 是合同，正文是背景 |
| `.scratch/rebuild/README.md` | 票的索引与依赖表；状态列是 2026-11-09 之前的历史 |
| `.scratch/rebuild/spec.md` | 功能范围 spec：528 条用户故事（编号 1–540，保留空号）+ 实现决策 + 测试决策 |
| `.scratch/rebuild/drafts/` | 15 份区域草稿与接缝论证 |
| `.scratch/restart-2026-09/` | 决策地图：40 题裁定（`decision-sheet.md`）与事实底稿 |
| `.out-of-scope/` | 分诊时拒绝的需求与理由 |
| `.scratch/DEBTS.md` | 2026-11-09 之前的欠账登记表，只保留给现有 brief 引用的行；不再加新行 |
| `.scratch/handoff-2026-11-02/README.md` | 最近一次停工交接；更早的交接都是历史记录 |

**冲突时的优先级**：票（含文末 agent brief）> spec > 草稿 > 决策地图。地图记录的是**为什么**，票记录的是**做什么**。

## 项目定位

纯前端静态站：把 osu!lazer（ppy/osu，MIT）的**代码逻辑与算法**移植到浏览器，`vite build` 产物可直接静态托管，**无后端、无账号、无联机**。四模式（osu!standard / taiko / catch / mania）全覆盖；谱面由用户本地导入 `.osz`，成绩 / 回放 / 皮肤 / 设置全部落在 IndexedDB，不上传、不分发。
技术栈：Svelte 5（runes）+ TypeScript + Vite / PixiJS 8（WebGL）/ Web Audio / fflate / idb-keyval。

**三层 parity 全部算数，且是三件独立的事**：功能 parity（官方有的我们有没有）、数值 parity（判定窗 / 难度 / 掉血 / 计分的常数是否一致，**由 ppy 自己的测试向量验证**）、观感 parity（**照结构不照像素**：版式、比例、间距、动效时序、层次、缓动曲线照官方，具体像素与素材自绘；玩家自备 `.osk` 作为原味出口）。

**范围判据**：决策地图 Q8（所有者裁定）的默认立场「官方有的先做到，官方没有的不做（要做需另有明确决定）」；排除项见 spec「Out of Scope」与 `.out-of-scope/`。改变产品形态的决定归所有者（spec「裁定的三种归属」）；怎样照官方做，由 leader 按三层 parity 裁定并写进票面。

## 参照实现

两棵只读参照树在仓库旁的 `../ppy-osu-ref`（`$OW_REF_ROOT`），由 `tools/ref/fetch-ref-trees.sh` 取到。都是 MIT。

| 树 | 钉在 | 里面有什么 |
| --- | --- | --- |
| `$OW_REF_ROOT/osu` | `b11b274d`（2026-07-17），tag `pinned-b11b274d` | ruleset、难度计算、计分、HP、皮肤、UI，绝大多数移植对象 |
| `$OW_REF_ROOT/osu-framework` | `2026.629.0`（= `osu.Game.csproj` 锁的版本），tag `pinned-framework-2026.629.0` | `PathApproximator`（贝塞尔细分 / Catmull / 圆弧拟合）、`Easing`、绘制基建 |

`osu` 树另有 tag `fetched-fc819e0`（晚 5 天，功能面差 26 文件，四模式 golden 难度值逐字节相同）。

**参照树是 detached HEAD，多个 agent 同时在读**：不跑 `git checkout` / `switch` / `reset` / `stash`，它们会把树从其余 agent 脚下抽走。看文件用 `git show pinned-b11b274d:<path>`，找文件用 `git ls-files | grep`，比较用不移动 HEAD 的 `git diff pinned-b11b274d fetched-fc819e0 -- <path>`。

## 素材版权边界（硬约束）

官方 `osu-resources`（默认皮肤图片 / 音效 / 字体）**不是 MIT**。

- `src/skin/` 下**不得出现任何二进制资源**（`src/skin/noBinaryAssets.test.mts` 会查）：所有纹理是运行期生成的 SVG data URI，所有打击音是手写合成的 16-bit PCM WAV。
- **版权判据只有一层，且是机械的**：值写在 `osu.Game/*.cs` 里（hex、常量、公式、时长）→ **可抄**；值是指向 `ppy.osu.Game.Resources` 的字符串名（贴图名 / 着色器名 / 字族名）→ **永不可抄**。
- SPEC §0「具体色值原创选取、不精确复制官方任何已知蓝色系 hex」仍然有效，但它是设计规则不是版权规则。
- `svgDataUri()` 用 `btoa()`，生成的 SVG **必须保持纯 ASCII**，加一个中文标签就会在运行期抛错。
- 会被 ruleset `.tint` 的元素**必须画成无彩色**（烘进去的色相与 tint 相乘会发浑；共享的无彩色底图也是把所有 note 批成一个 draw call 的前提）。
- **真实社区谱面不可提交**（与已 gitignore 的 `test_map/` 同类）。例外：ppy 随 MIT 分发的测试夹具（含其中几份真实谱面的极小片段）可原样使用，不得加入其他真实谱面；自造的合成夹具随仓库提交。

### 本项目自己的许可证：MIT（2026-11-19 所有者裁定，转为开源项目；此前为 PolyForm Strict 1.0.0）

根目录 `LICENSE`（MIT，`Copyright (c) 2026 LingXuanYin`）+ `THIRD-PARTY-NOTICES.md`；`package.json` 写 `"license": "MIT"`。

- 本项目是开源项目（MIT）：允许使用、修改、再分发，含商业用途，条件是保留版权与许可声明。仓库保留完整迭代历史。
- ⛔ **禁止引入任何 copyleft 依赖（GPL / LGPL / AGPL / SSPL）**：保持与 MIT 和上游 ppy/osu 一致的宽松授权，不给下游带来 copyleft 义务。加依赖前先看它的 license 字段。
- 移植 ppy/osu 合法：上游是 MIT，衍生作品保留版权声明即可。声明在 `THIRD-PARTY-NOTICES.md` 里，保留它；新增第三方代码或素材时在同一文件补一条。

## 常用命令

```
npm run dev            # vite dev server :5173（HMR）
npm run build          # → dist/
npm run check          # 检查链，组成见 package.json 的 check 脚本
node tools/local/e2e.mjs <槽位> <端口> [--gpu] tests/<spec>   # 实现方只跑自己票的 spec；槽位用票号，端口 42000-42999
```

**跑浏览器测试、截图、全量门禁，或引用本机帧率之前，先读 `tools/local/README.md`。**

- `playwright.config.ts` 的 `workers: 1` 与 `--host 0.0.0.0` 保持原样：前者防计时敏感用例在多个 headless Chromium 抢 CPU 时假失败，后者防测试把局域网验收实例挤下线。
- 不经 `tools/local/` 直接跑 node 或 npm（单测、`npm run check`、一次性脚本）时，在同一条命令开头把 `TEMP`、`TMP`、`TMPDIR` 指进 `.tmp/<槽位>-tmp`。
- 跑门禁一律 `set -o pipefail`，或把命令与截断分开跑：`cmd | tail` 的退出码是 `tail` 的，本仓已因此两次把失败读成成功。

## 视觉验证与界面

- **视觉验证循环（硬性）**：任何 UI / 动效改动必须走 改 → 截图 → **用具备读图能力的模型亲眼看 PNG** → 再改，**最少三轮**（`docs/SPEC.md` §0.1，spec「视觉验证不是自动化门禁」；截图用 `tools/local/shot.mjs`，§0.1 里的 `tools/uishot.mjs` 已删）。只写代码不截图、或截了图不看就宣称完成，一律视为未完成。所有者不进这个循环，只在批次末抽查。
- **界面相关的活用 impeccable**（所有者 2026-10-19：「所有有关uiux、设计等，全部用这个优化」）。改到 `.svelte`、CSS、版式、动效、文案的票，做完后对改过的文件跑 impeccable 的 `detect --json`，每条发现要么修掉、要么确认为误报、要么写明保留理由；不跑它的 telemetry、install、update 子命令。
  - **观感 parity 优先**：照官方版式、时序、缓动的做法被检测器提出时，保留本仓做法，写明依据的官方 `file:line`。
  - 静态模式只覆盖一部分规则，「零发现」不等于通过了无障碍或版式检查；渲染态检查用 `detect --cdp`。
- **不得把用户可见的 bug 归因于 GPU / 渲染引擎**。
- 不给 `app.init()` 加 `powerPreference: 'high-performance'`（历史回退两次）。

## 协作与工具

- **leader 编排，不写产品代码**：按工作前沿派票，派活只给指针（票面路径、spec、相关提交），合并、跑全量验收、提交与推送。parity 上怎样照官方做由 leader 裁定，裁定连同依据写进票面，除非有所有者原话，否则不写「要所有者拍板」。
- **每个子 agent 调用都显式写 `model` 与 `effort`**（所有者 2026-10-13）：确定性的写代码、机械改动用 `haiku` + `max`；比较复杂的实现、诊断、对抗性核实用 `sonnet` 或 `opus` + `high`（2026-11-16 起，原为 `xhigh`）。不写 `model` 会静默继承主会话的模型。
- 并行的子 agent 之间文件所有权互不重叠。浏览器整台机器同一时刻只跑一个（计时敏感的用例会互相抢 CPU 假红）：`e2e.mjs`、`shot.mjs` 起浏览器前拿全机共用的锁，拿不到时退出码 75，45 秒后重跑，按排队先后轮到（`tools/local/README.md`）。
- 判断一个 agent 有没有在干活，看工作树（`git status` / `git diff --stat`），不看它在 `ListAgents` 里的状态。为「疑似卡住」的活另起 agent 之前，先看那些文件动没动。
- 多行提交信息用 `git commit -F <file>`；`git add` 逐文件点名，不用目录通配（曾把别的 agent 的在制文件扫进提交）。
- 证据入库后核一遍有没有被忽略：`git ls-files -o -i --exclude-standard -- <证据目录>` 必须为空。`.gitignore` 会忽略任何叫 `logs` 的目录，证据子目录别用这个名字。
- 一次性脚本写成 `*.tmp.mjs` / `*.tmp.ts` 或放 `.tmp/`，放在工作区内。
- ⛔ **`.tmp/` 是所有 agent 共用的**：需要临时目录就建 `.tmp/<你的票号>-<用途>/`，收尾时只删它；不删 `.tmp` 整个目录（2026-09-13 有 agent 这样清掉了别的票的基线与截图）。

## 文档的时效

范围与设计的权威是 `.scratch/rebuild/`，不是 `docs/`。`docs/` 下仍然有效的只有 `docs/ALGORITHMS.md`、`docs/FORMATS.md`（格式与公式底稿）、`docs/SPEC.md` §0 的素材边界、色值规则与 §0.1 的视觉三轮（§0.2 的无 GPU 前提已被 2026-10-12 本机裁定取代）与 `docs/agents/`；其余归档时期的文档描述的是已删除的归档实现，未随公开仓发布。

## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature-slug>/` in this repo.
See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles, used verbatim as label strings. See `docs/agents/triage-labels.md`.

### Agent briefs

Repo conventions on top of the triage skill's `AGENT-BRIEF.md` (official-class contract, known deviations, cross-ticket wiring). See `docs/agents/agent-brief.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
（两者目前均未创建；按 `docs/agents/domain.md` 的要求，缺失时静默继续，不要提示、不要预先补建。）
