# 46f：界面图标改用矢量图标，不再落到系统 emoji 与符号字体（追加票，46 的子票）

**Status:** done

**阻塞**：无。与 46c、46e 同改界面文件时串行。**性质**：观感 parity。**起因**：46d 2b 实现方报告第 8 节第 10 条，leader 审查时看截图核实（2026-10-23，DEBTS **D270**）。

## 现象

本仓的界面图标多是 Unicode 符号，由系统字体来画。46d 2b 的字形探针读到（Windows，D3D11）：
- 结算页脚的箭头：Cambria Math。
- 齿轮、播放三角：Segoe UI Symbol。
- 关闭用的 ×：Arial。

换到 macOS、Linux，这些字形都会变样；彩色 emoji 放在单色界面里也不搭。

## 官方

界面图标用 `SpriteIcon` 画字形图标：矢量、单色，颜色跟随所在元素。例如游玩中「按住返回」按钮的 × 是 `FontAwesome.Solid.Times`（`osu.Game/Screens/Play/HUD/HoldForMenuButton.cs:209-215`）。另有一套 `OsuIcon` 字形，在 `osu-resources` 里，不可抄。

## 要做

1. **普查**：列出本仓所有用作图标的字符与 emoji。每处写：位置（文件:行）、现在的字符、渲染它的字体、官方对应的图标名（`FontAwesome.*` 或 `OsuIcon.*`）。
2. **图标来源**：选一套许可兼容的矢量图标，定接入方式（内联 SVG 或图标字体），写进 `THIRD-PARTY-NOTICES.md`。
   - 候选例：Font Awesome Free（图标 CC BY 4.0，代码 MIT）。⛔ 不得是 GPL 系（见 `CLAUDE.md`「本项目自己的许可证」）。
   - `OsuIcon` 的字形不可抄；官方用 `OsuIcon` 的位置，从所选的那套里挑形状接近的图标，或原创绘制。
3. **替换**：逐处替换，图标颜色跟随文字颜色。

## 验收

1. 普查表逐处有着落：已替换，或写明不替换的理由。
2. 页面上不再有由系统 emoji 字体或符号字体画的图标。用 46d 2b 的字形探针法读渲染字体（`tests/46d2b-control-font.spec.ts` 的读法）；拔线必须红。
3. 视觉循环 ≥ 3 轮，覆盖 1280×720 与 1920×1080，换过图标的每一处都要截到。
4. `npm run check` 退出 0；改到的组件对应的 spec 回归。

## 第一阶段审查与裁定（2026-10-23，leader）

交付：[报告](../lane-reports-2026-10-01/46-impeccable/46f/seg1-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。普查找到 22 处图标，另有 130 处非图标符号，逐处判过。

**结论：普查接受，选型接受 Font Awesome Free 5.15.4。接入方式改为把 path 数据随源码入库，不加 npm 依赖。进第一阶段 b：实现，不开浏览器。**

### 接入方式

把用到的图标 path 数据抄进源码里的一个模块，模块头注明来源：包名、版本 5.15.4、每个图标的源文件名、许可证原句。由一个 `Icon.svelte` 组件渲染，写法照 `RulesetIcon.svelte`。

为什么不加 npm 依赖：
- 只用十几个图标，抄进来不到 6 KB。
- 加依赖要在主仓的 `node_modules` 里装包。各 worktree 都向上解析到主仓的 `node_modules`，同一天的 D276 就是这种布局出的事。
- CC BY 4.0 允许再分发，条件是署名，署名写进 `THIRD-PARTY-NOTICES.md` 与模块头。

逐图标核对：写一个脚本，拿抄进来的 path 与实现方已取到的 npm 包原件（`.tmp/46f/pack/`）逐个比对，读数入证据。

### leader 已核的官方事实（`pinned-b11b274d`）

- 通知的关闭钮默认用 `FontAwesome.Solid.Check`（`osu.Game/Overlays/Notifications/Notification.cs:89`）。
- 进度通知的关闭钮用 `Times`（`ProgressNotification.cs:78`）。

### 对报告 D1–D6 的裁定

| 编号 | 裁定 | 依据 |
| --- | --- | --- |
| D2 主菜单「开始游玩」 | 原创几何：实心圆加一圈环，比例自定 | 官方这一格是游戏标志 `OsuIcon.Logo`（`ButtonSystem.cs:178`），不可抄。本仓的标志也是圆形（`MenuLogo.svelte`），所以用原创的圆形标志，不用 play 三角 |
| D3 通知关闭钮 | 照官方分状态：进行中的进度通知用 times，其余用 check | 见上条 |
| D4 Intro 的四个模式 | 改用 `RulesetIcon.svelte` 的形状，与难度面板统一 | 官方在两处用同一套 `OsuIcon.Ruleset*` 字形，一个概念只用一种形状 |
| D5 排序方向 | FA arrow-up、arrow-down | 官方没有这个控件，是本仓自有的；与现在 ↑↓ 的含义一致 |

### 其余

- **许可证**：CC BY 4.0 与本项目 PolyForm Strict 并存，沿用 `THIRD-PARTY-NOTICES.md` 开头的写法：第三方组件保留它们各自的许可证。
- **钉住旧字符的测试**：报告第 3 节列出的测试由本票同改，断言的意图不变。这些测试钉的是「‹ 返回」「…★」与 `sortDirectionLabel`。
- **与 46e 的衔接**：46e 新加的结算页底栏如果用到图标，在 46f 并入之后改用 `Icon.svelte`，由 46e 第二阶段处理。
- **报告第 4 节对不上的两条读数**留到第二阶段，用逐屏探针读：结算页脚的 Cambria Math、设置页的 Segoe UI Symbol。

## 第一阶段 b 审查（2026-10-23，leader）

交付：[报告](../lane-reports-2026-10-01/46-impeccable/46f/seg1b-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。代码在工作树 `.claude/worktrees/46f` 里，还没提交。

- 22 处图标都按 D1–D6 换掉了。
- 抄进来的 12 条 path，由核对脚本逐条比对 npm 包原件，全部相同；把其中一位数字改掉，核对脚本就报错退出。
- 静态守卫单测 3/3，改回一个字符就红。
- 检查链退出 0，单测 4012/4012。

**结论：接受，等浏览器通道放行第二阶段。** 第二阶段要做的：
1. **补端到端覆盖**：现在的探针 spec 只覆盖主菜单与选歌页。还要覆盖过渡屏的返回钮、Intro 的四个模式图标、通知的关闭钮。
2. **收紧断言**：`song-select-difficulty-worker` 的断言从 `0.16★` 放宽成了 `toContain('0.16')`。改成两处都核：星级胶囊的文字恰好是 `0.16`，胶囊里有星形图标。
3. **D2 的原创圆标**（环 r=7、线宽 1.5，实心圆 r=4，16 单位的框）、星形与勾的尺寸，在视觉循环里定。
4. **回归**：`46a-a11y` 的 24×24 命中区与排序钮的焦点环，以及报告里改过断言的那些 spec。

**D3 的 times 分支现在走不到**：本仓进行中的进度通知不画关闭钮，因为导入没有取消入口，见 `notifications.ts` 头注释。
- 让它走得到是 [38h](38h-import-progress-notification.md) 的事（「进行中可取消」）。
- 图标的取法已经照官方接好，所以保留这个分支。
- 38h 票面已加一行。

## 第二阶段审查与关票（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/46-impeccable/46f/seg2-report.md)原样落盘。证据拷贝在 [seg2/](../lane-reports-2026-10-01/46-impeccable/46f/seg2/)：`final/` 是检查链、单测、检测器、拔线与逐 spec 回归的原件，`mut2/` 是 M2，`shots/r3/` 是第 3 轮截图（两种视口）。日志改名成 `.log.txt`，因为 `.gitignore` 忽略 `*.log`。报告里的路径指向工作树 `.claude/worktrees/46f/.tmp/`。代码由 leader 按路径提交在 `lane/46f`（`88f292e`）。

**leader 复核**
- 直接，读证据原件：
  - 检查链：单测 4109 条，4108 过、0 败、1 todo。todo 是 D277，归 20e（`final/npm-check.txt`）。
  - 16 个 spec 逐个的 JSON 计数与报告第 6 节一致；16 份日志都记着「本次用独显」。
  - 拔线：M1 红 2 条（主菜单、设置页），M3 红 3 条（选歌页、点唱机、通知），其余绿（`final/mut1/`、`final/mut3/`）。
  - 检测器输出 `[]`。
- 直接，亲眼看 PNG，第 0 轮与第 3 轮对照：
  - 主菜单圆标（1920）：环从细线变成与齿轮相当的分量。
  - 开场四个模式图标（1920）：第 0 轮水滴与柱状比 osu 的环矮，第 3 轮高度接近。实现方说 1920 的开场没看，这一张 leader 看过。
  - 选歌页全屏（1280、1920）、页脚、结算页星级、通知卡片：星与数字等高，页脚图标与文字配比。
- 间接，读 diff：`88f292e` 在 `src/` 里只改样式与图标标记，没碰选中、激活、开局的逻辑。

**裁定**
1. **接受，验收 1–4 都满足。** 验收 2 的拔线：
   - M1、M3 都红。
   - M2（排序箭头换回文字「↑」）在探针里绿。箭头由 Poppins 画，Poppins 是本仓自带的网页字体，不是系统 emoji 或符号字体，按验收 2 的判据本来就不算违规。
   - 「旧字符回来」这类回归由静态护栏挡（`src/shell/icons.test.mts`，锚点 `sort-direction` 与 `sortDirectionLabel`），改回就红。
2. **impeccable：接受。** 实现方加载了技能，照 polish 与 craft-floor 改，跑了检测器；没有起双 agent 的 critique。这一段只定图标的尺寸与分量，用不上。
3. **第一阶段报告第 4 节两条对不上的读数，查清了：**
   - 设置页的 Segoe UI Symbol 是主菜单齿轮 `⚙`：主菜单挂在设置页下面，仍在 DOM 里。
   - 「结算页脚的 Cambria Math」是归属错了。46d 2b 的这条读数在 `02-select` 屏（`46-impeccable/46d/seg2b/shots-v3/manifest.json:1373`、`:1891-1898`），是选歌页页脚 Mods 图标的 `↝`。D270 核销时一并订正。
4. **D3 的 times 分支**仍然走不到，归 38h（见上一节）。

**关票**：`lane/46f` 并进集成分支 `3f4a3cc`。集成态检查链退出 0：单测 4109 条，4108 过、0 败、1 todo（D277 → 20e）（`seg2/leader/check-chain-824ba92.txt`）。核销 D270。
