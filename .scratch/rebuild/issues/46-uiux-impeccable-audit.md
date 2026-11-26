# 46：全站 UI/UX 的 Impeccable 体检与优化（追加票）

**Status:** done

**阻塞**：无。**性质**：UI/UX 质量、无障碍、实现一致性。**起因**：所有者 2026-10-19 指示（经会话 <session> 转达）：「所有有关uiux、设计等，全部用这个优化」；同日经 <session> 追加：「你来跑，全部force，并让对应session的leader和协调者自行开优化需求/工单等」，并说明这是**常设授权**——本项目 UI/UX 的优化需求与工单由 leader 自己开、自己推进。

**产品事实**：[`PRODUCT.md`](../../../PRODUCT.md)（2026-10-19 建，每条事实都指到仓库内已有的所有者裁定）。设计判断的权威顺序：`PRODUCT.md` 的原则与官方源码（`../ppy-osu-ref`，`pinned-b11b274d` / `pinned-framework-2026.629.0`）在前，Impeccable 的通用审美建议在后。

## 现状（2026-10-19，leader 摸底）

- **`impeccable context`**：仓库此前没有 `PRODUCT.md`（`NO_PRODUCT_MD`），已有可参考的视觉实现（`EXISTING_VISUAL_SYSTEM`）。按 `init` 写出 `PRODUCT.md`；产品事实全部取自 `CLAUDE.md`、`docs/SPEC.md` §0、`.scratch/rebuild/spec.md` 与许可证裁定，没有一处是推断或补写。
- **静态 `detect` 不能当基线**：对 29 个 git 跟踪的 `.svelte` 跑 `detect --json` 零命中；但用一个故意写坏的文件（缺 alt、`div` 上挂 `onclick`、`h1`→`h4` 跳级、硬编码色、`Inter` 字体）探测，它只报了 `overused-font` 一条。`.svelte` 走正则模式、不渲染页面，覆盖的只是静态规则的一个子集。**真正的检查要用渲染态**：`detect --cdp <port>`（对着 `--remote-debugging-port` 起的 Chromium 跑）或页面里的 `detect.js`。
- **Impeccable 的使用边界**（所有者经 <session> 给的约束）：`component-review` 要加 `--store ~/.claude/plugins/data/impeccable-impeccable/component-reviews`；不跑 `telemetry on|off`，不跑 `npx impeccable install/update`。

## 要做的

1. **渲染态的确定性扫描**（Assessment B 的 CLI 部分）：起一份 `vite build` 的静态服务，Chromium 开 `--remote-debugging-port`，对下列屏幕逐个 `detect --cdp`：主菜单、选歌页、游玩屏（osu! 模式 + taiko）、结算页、设置面板、（补）暂停菜单与过渡屏。每屏 1280×720 与 1920×1080 两个视口。
2. **设计评审**（Assessment A）：同一组屏幕各截一张，用具备读图能力的模型逐张看，按 Impeccable `critique` 的方法出「设计具体性判断、Nielsen 十项评分、认知负荷、情绪曲线、3–5 条优先问题、人物画像红旗」。
3. **技术审计**（`/impeccable audit`）：五维度（无障碍、性能、主题令牌、响应式、实现一致性），代码级部分已派（`lane-reports-2026-10-01/46-impeccable/audit-report.md`），渲染态部分与第 1 条一起做。
4. **合成与开单**：两份评审合成一份报告，把发现按三层分出处置：
   - **产物已照官方、只是与 Impeccable 的通用建议相反** → 判「不是问题」，报告里点名官方 `file:line`；
   - **我们自有的部分**（自绘视觉语言、无官方对照的界面：导入流程、web 版特有的设置、通知、加载态）→ 按 `PRODUCT.md` 的原则修，开票；
   - **与官方不一致处**（结构、层次、动效时序）→ 直接开票照官方修。
   每张新票写清四件事：问题、证据（命令输出或截图）、用哪个 Impeccable 命令修（`polish` / `layout` / `typeset` / `clarify` / `harden` / `adapt` / `optimize` / `animate`）、验收标准（该规则在 `detect` 里清零，或复评分数到多少）。按影响排优先级。
5. **推进**：按本仓已有流程（brief → 实现方 → leader 审查 → 入库）推进，不需要所有者逐张放行。

## 排期约束

浏览器通道是串行的，当前排着 43m-b → 18d → 22h-4 → 16c S3 → leader 全量门禁 → 16c S4b / 02g 第三阶段 / 05d 第二段。第 1、2 条要起浏览器，插在**全量门禁之前或之后**的空档，且不与跑 e2e 的道并行（计时敏感的用例会被抢 CPU 假红）。代码级审计（第 3 条的前半）不占通道，已派。

## 验收

1. 渲染态 `detect` 对上面每屏每视口各跑一次，原始 JSON 入库。
2. 一份合成报告，含两端评审的分数、优先问题、每条发现的处置（修 / 不是问题 + 官方依据 / 开票）。
3. 新开的票在 `README.md` 票表里有一行，指出处的报告。
4. 报告里如实写：哪些结论是渲染态直读、哪些是代码推断、哪些没验。

## 三份评估与分拣（2026-10-19，leader）

三份评估都已落盘在 [lane-reports-2026-10-01/46-impeccable/](../lane-reports-2026-10-01/46-impeccable/)：

| 段 | 做了什么 | 结论 | 报告 |
| --- | --- | --- | --- |
| 代码级审计（`/impeccable audit`） | 五维度逐条读源码，每条带 `file:line` | **10/20**（Acceptable）；P0 = 0、P1 = 4、P2 = 10、P3 = 6。P1 四条：确认框键盘无法完成、五个 `<select>` 无程序化标签、4 个令牌从未定义、强调色作正文只有 3.56:1 / 2.45:1 | [audit-report.md](../lane-reports-2026-10-01/46-impeccable/audit-report.md) |
| A 段（设计评审，第一段） | 不开浏览器：读源码与官方对照，写好截图脚本（两视口各 19 张，每张同时落一份读数）并离屏自检 | 只有读码初判与官方结构对照表；**评分与优先问题要等第二段看图后出**。对照表里「官方设置是贴右抽屉」有误：官方从左侧滑入（`SettingsPanel.cs:92` `X = -WIDTH + ExpandedPosition`，与 32c 票面一致），第二段放行时订正 | [A-seg1-report.md](../lane-reports-2026-10-01/46-impeccable/A-seg1-report.md) |
| B 段（渲染态扫描） | `live-server` 起静态服务 + 注入 `detect.js` 跑 `window.impeccableDetectAsync()`，逐屏逐视口 | 73 条命中；按元素去重后 9 条真阳性、6 条误报或已解释，逐条对照了官方源码。其中「官方退出按钮约 2.5:1」一句前提有误：官方是白字压红色块，不是红字（见 16f 的范围追加） | [B-seg2-report.md](../lane-reports-2026-10-01/46-impeccable/B-seg2-report.md) |

**工具的边界（两条，都会影响后来的人）**：

- **本机的 `impeccable` 二进制（engine 0.1.15）不支持 `detect --cdp`**，第 1 条原写的跑法跑不了（`Warning: cannot access 9333`）。B 段的替代路径是 `live-server --background --port=<p>` + `page.addScriptTag({ url: '/detect.js' })` + `window.impeccableDetectAsync()` + `live-server stop --keep-inject`，已在报告里如实写明。
- **静态 `detect` 对 `.svelte` 只覆盖规则子集**（探测见「现状」），零命中不能当基线。

**分拣结果**（发现 → 处置；已在 `README.md` 票表里各占一行）：

| 发现 | 处置 |
| --- | --- |
| 五个 `<select>` 无名称、7 个令牌未定义、强调色作文字不达 AA、无全局焦点环、读屏可读性、`lang` 值、颜色令牌化 | **46a** |
| `attachBeatSync` / `LogoVisualiser` 逐帧写入、`prefers-reduced-motion` 与隐藏标签页无降级 | **46b**（阻塞于 46a、32c） |
| 结算 / 设置 / 暂停 / 过渡屏不在官方缩放链上；字面字阶 52 处 | **46c**（阻塞于 32c、16c S4b） |
| 字族是占位、无 `@font-face` | **46d**（候选交 leader 定） |
| 暂停菜单的键盘语义与官方不同 | **16f**（阻塞于 16c S4b） |
| 确认框键盘路径（D231） | 并入 **42**（与 D184、D190 同一张票） |
| 设置浮层背景无 `inert`、焦点不陷阱（D236） | 并入 **32c** |
| 主菜单按钮的竖向渐变、logo 的彩色外发光（B） | **05f**（D237） |
| 展开谱面集的强调色叠底（B） | 并入 **43q**（D238） |
| 暂停菜单「退出」对比度与按钮外观（B；A 的读码初判同指） | 并入 **16f**（D239） |
| 改键标签页、Mods 搜索占位文字、Miss 标签、F 级字母的对比度（B） | 并入 **46a**（票面「范围追加」） |

**判「不是问题」**（各带官方出处）：

- 选歌页每条难度行的横向渐变：照官方 `PanelBeatmap.cs:274` 的 `GradientHorizontal`。
- `overused-font` 报的 Inter：官方 `OsuFont.cs:79` 的同名字族，是选用它的依据（字族本身是占位，另见 46d）。
- 工具栏点唱机按钮的节拍光晕：spec 故事 421（装饰元素按真实节拍脉动），减少动效时关闭。
- logo 里 8.83px 的「osu!」是图形；过渡屏那 3 条是透过来的主菜单 DOM。
- 游玩屏两档 0 命中，是因为内容画在画布里、检测器看不到，**不能读成游玩屏干净**。

属于在制票文件的（`LeaderboardPanel.svelte` 有 22h-4 未提交的改动、`Gameplay.svelte` 的串行链）不另开票，写进对应票的排期。

**未做**：A 段的截图评审与合成报告（`critique` 的持久化快照）要重占浏览器通道，等当前串行链走完再插。

## A 段第二段、合成报告与关票（2026-10-19，leader）

A 段第二段已收（[报告](../lane-reports-2026-10-01/46-impeccable/A-seg2-report.md)）。合成报告：[critique-report.md](../lane-reports-2026-10-01/46-impeccable/critique-report.md)。**结论：验收四条都满足，关票。** 剩下的修复都在下表各票里推进（「要做的」第 5 条）。

- **A 段**：
  - 基线 `d6c9769`，两种视口各 20 张，外加键盘探针 `keys.json`；Nielsen 26/40（可接受）。
  - 它推翻了自己第一段「全局焦点环不可见」的读码初判：UA 默认的白环在暗色界面上看得见，真正的缺陷是焦点落点。
- **leader 合成时做的**：
  - 亲眼看了 `04-settings-top`、`08-select-detail`、`17b-results-full`；
  - 回源核了报告「证据与边界」里列的官方出处；
  - A 把暂停菜单配色与键盘的两处行号写反了（`GameplayMenuOverlay.cs:143-150` 是配色，`:209-231` 是键盘），报告里已订正。
- **A 段发现的处置**：

| 发现 | 分类 | 处置 |
| --- | --- | --- |
| 设置浮层的焦点、Esc、`role` | 与官方不一致 | **32c**（D109、D236 早已登记） |
| 改键行显示内部 id；设置控件是原生的 | 与官方不一致 | **32c**，新登记 **D254** |
| 暂停菜单键盘失效、按钮配色 | 与官方不一致 | **16f**（D234、D239 早已登记） |
| 结算页不写谱面与 mods，操作在折叠线下，判定明细缺滑条尾 | 与官方不一致 | 新开 **46e**（**D253**），票 43 的 Q2 一并裁定 |
| 首次打开无引导、空库的出路远 | 本仓自有 | **41**，新登记 **D256** |
| 暂停态 toast 又冒出来 | 与官方不一致 | **38h**（D251，22h-4 验收时已登记） |
| 1920×1080 下 HUD、暂停、结算、设置偏小 | 与官方不一致 | **46c**（D233 早已登记） |
| Mods 面板两列、无类型分栏 | 已声明偏离 | 43d 的范围锁，不另开 |
| 恢复光标离鼠标远 | 照官方 | 不是问题（`OsuResumeOverlay.cs:79`） |
| 首次导入后谱面集折叠 | 未核官方 | 记作观察 |

- **评审快照**：用 `impeccable critique-storage write` 写进 `.impeccable/critique/`（`.gitignore` 第 69 行写明它要入库），供之后的 `/impeccable polish` 读取优先问题。
- **验收逐条**：
  1. 渲染态 `detect` 的原始 JSON 在 `46-impeccable/B-raw/`（B 段）。
  2. 合成报告含 A 的 26/40、B 的 73 条命中与 9 条真阳性、审计的 10/20；每条发现的处置见上表与上一节「三份评估与分拣」。
  3. 新开的票在 README 票表里各有一行，指向出处的报告：46a、46b、46c、46d、05f、16f 是分拣时开的，46e 是这次开的。
  4. 直读、读码与没验的部分见报告「证据与边界」一节。
- **Questions skipped**：优先问题有 5 条，critique 流程本应向所有者提问。所有者的常设授权（README 交付规则第 4 条：「你来跑，全部force，并让对应session的leader和协调者自行开优化需求/工单等。」）已经把方向、范围与开票交给 leader，所以按授权直接分派。
