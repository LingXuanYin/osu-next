# 05e：跨屏共享的 logo：主菜单 → 选歌页 → 过渡屏的交接（追加票）

**Status:** done

**阻塞**：**16b**（过渡屏与它标题上方的 logo 占位由它建）。改动落在 `App.svelte`（共享 logo 层）、`src/screens/menu/`（主菜单 logo）、`SongSelect.svelte`（页脚 logo 占位，选歌页串行链共用文件）与 `src/screens/loader/PlayerLoader.svelte`，开工时与持有这些文件的票串行。
**性质**：观感 parity。**起因**：DEBTS **D214**（2026-10-18 leader 审 16b 第一阶段时登记，见 16b 票面「裁定（审第一阶段报告后）」R10）。

## 现象

- **官方**（`pinned-b11b274d`）：
  - logo 是游戏里**同一个** `OsuLogo` 元素，由当前屏幕通过 `LogoArriving`、`LogoSuspending`、`LogoExiting` 接管（`osu.Game/Screens/OsuScreen.cs:270-312`）。
  - 主菜单：`osu.Game/Screens/Menu/MainMenu.cs:278,341,353`。
  - 选歌页：页脚跟踪 logo，进场 400 ms OutQuint 移过去（`osu.Game/Screens/Select/SongSelect.cs:768-812`）。
  - 过渡屏：移到屏心（300 ms OutQuint）、缩到 0.15、淡入 350 ms，250 ms 后用 500 ms InOutExpo 跟踪到标题上方的占位（`osu.Game/Screens/Play/PlayerLoader.cs:452-477`；占位见 `BeatmapMetadataDisplay.cs:111-115`）。
- **本仓**：
  - 每屏各画自己的 logo：主菜单的 `src/screens/menu/MenuLogo.svelte`、选歌页的 `ss-logo-facade`（`SongSelect.svelte`，位置偏离见 D52）、16b 过渡屏上的静态 logo。
  - 屏幕切换时 logo 瞬间换成另一个，没有移动与缩放的交接。

## 要建什么

1. **第一阶段只读设计**：
   - 规则表：每个屏幕的三个钩子在做什么（位置、缩放、淡入淡出、时长、缓动、延迟），以及前后两屏的交接顺序；
   - 本仓三个 logo 的现状地图；
   - 共享 logo 层的方案：放在 `App.svelte`，各屏只提供占位的位置与尺寸；
   - 既有 spec 的影响面：所有点 logo、读 logo 位置或像素的 spec。
   - leader 审过再实现。
2. **实现**：一个共享 logo，三个屏幕的交接都照规则表。点击与悬停的行为照各屏现状不变（选歌页点击开局、过渡屏悬停视同就绪）。

## 验收

1. 规则表逐条带出处。
2. 端到端：主菜单 → 选歌页、选歌页 → 过渡屏两次交接，按可注入时钟读 logo 的位置与缩放，关键帧与规则表一致；拔线必须红。
3. 回归：所有点 logo 或读 logo 的既有 spec（开工时 grep `song-select-logo`、`menu-logo`）。
4. 视觉循环至少 3 轮：两次交接的中间帧。
5. `npm run check` 退出 0。

## 范围追加（2026-10-28，leader 审 05f 第一阶段时）

都在 `MenuLogo.svelte` 与主菜单的 logo 占位上，本票要把它们改成共享 logo 层，一并照官方做。出处与现状见 DEBTS 各行。

- **D308**：主菜单按钮行的 logo 占位尺寸照官方。占位每帧跟着 logo 的流尺寸与当前缩放，放进按钮区时再缩到 0.74，所以按钮的内端藏在 logo 底下；本仓占位宽是布局直径 200，按钮与 logo 之间露出约 30 px 的色带。整行偏移（`ButtonSystem.cs:72`）照不照，由本票裁定。
- **D309**：logo 在 kiai 拍上的白色加法闪光层与可视化器透明度，替掉现在的强调色外发光。
- **D310**：logo 的点击闪光同帧起播，不再晚 1–2 帧。05f 在主菜单按钮上的同类改法（R7）可以照搬。

## 范围追加（2026-10-28，leader 审 05f 修复轮 1 时）：D319

- 主菜单进选歌页的退场照官方 `MainMenu.OnSuspending`（`MainMenu.cs:361-368`）：
  - 按钮系统切到 `EnteringMode`，两个按钮照 `ContractStyle = 1` 收起：宽 400 ms InSine，整体 `FadeOut(800)`（`MainMenuButton.cs:340-343`、`:387-389`）；
  - 整屏 400 ms InSine 淡出；按钮行 400 ms InSine 左移 800。
- 这一段与 logo 移向选歌页页脚是同一次切屏，要求主菜单在切屏期间还挂着；本仓现在是立即卸载（`App.svelte:800-802`）。
- `src/screens/menu/mainMenuState.ts:16` 那句「`EnteringMode` 没有对应物」一并改正。
- 验收：端到端读按钮的宽度与透明度、整屏透明度、按钮行的位移，在 0、200、400 ms 附近对照官方曲线；拔线必须红。

## 第一阶段派发（2026-10-29，leader）

- 阻塞的 16b 已关。第一阶段只读、不开浏览器（haiku max）：规则表（每屏三个钩子，推进与返回两个方向，含 D308–D310、D319 的数值）、本仓三个 logo 与切屏挂卸的现状、既有 spec 的影响面、共享层与占位登记的设计、时钟注入、分段建议。[brief](../lane-reports-2026-10-01/05e-evidence/seg1-brief.md)；借 leader 工作树只读，笔记写在它的 `.tmp/05e/`。
- 实现要等哪些在制分支并入（`App.svelte`、`MenuLogo.svelte`、`SongSelect.svelte`、`PlayerLoader.svelte`），审第一阶段时按实现方列的重叠定。

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里，笔记入库在 [05e-evidence/seg1/](../lane-reports-2026-10-01/05e-evidence/seg1/)：
- `notes-01-official.txt`、`notes-01b-official.txt`：规则表；
- `notes-02-local.txt`：本仓现状与 spec 影响面；
- `notes-03-design.txt`：设计、端到端、拔线、分段；
- `lane-overlap.txt`：与在制分支的重叠。

**leader 回源核过的**
- 主菜单 → 选歌页是**原地交接**，不是滑过去：
  - 主菜单 `LogoSuspending`：logo 300 ms InSine 淡出，并缩到 0.2（`MainMenu.cs:341-351`）。
  - 选歌页 `LogoArriving`：只有 resuming 且 logo 透明度 > 0.8 时，才 400 ms OutQuint 跟到页脚；否则先隐藏、缩到 0.2，再贴住页脚。两种情况最后都 240 ms OutQuint 淡入、放大（`SongSelect.cs:768-785`）。
  - 选歌页 `LogoSuspending`、`LogoExiting` 只停止跟踪（`:795-812`）。
  - 票面「现象」写的「进场 400 ms OutQuint 移过去」只在返回时成立，以本节为准。
- D319 的退场比票面多三样（`MainMenu.cs:361-378`）：侧翼闪光 64 ms OutQuint 淡出；底部元素组 1000 ms OutQuint 缩到 0.9、500 ms OutQuint 淡出；支持者显示 500 ms OutQuint 淡出。
- 主菜单按钮行的偏移：`buttonArea.Flow.Position = (WEDGE_WIDTH × 2 − (BUTTON_WIDTH + SizeForFlow / 4), 0)`（`ButtonSystem.cs:71`）。
- 票面与 DEBTS 写的 `App.svelte:800-802` 已过时，切屏的 `{#if}` 链现在在 `:939-1000` 一带。

**裁定**（编号对应实现方报告第 4 节）
1. **按钮行照官方偏移**（D308 留给本票定的那一条）：偏移的值与公式见上面那一条。段 B 在 05f 的按钮行上加这个偏移。
2. **D309 的「强调色外发光」**指 kiai 时的外发光，即 `MenuLogo.svelte:210-213` 的 `.menu-logo-pulse.kiai`，换成官方 kiai 拍上的白色加法闪光与可视化器透明度。常驻的那层外发光（`:176-179`）归 05f，改成暗色阴影。两件事不冲突。
3. **D319 期间主菜单照官方保持挂载**，直到最长的那段退场走完（约 1000 ms）。选歌页立即挂载，两屏并存。退场走完再卸载主菜单；返回主菜单时重新挂载，走 resuming 的到达。
4. **合并顺序**：
   - 46h 先并入 `App.svelte`；
   - 段 B 等 05f 与 46h；
   - 段 C 等 46c（`songSelectLayout` 的 `LOGO_*`）与 43q 段 2（页脚揭示）。
5. **kiai 闪光照官方**：logo 是全局的同一个，选歌页与过渡屏上也有。
6. **动画方法**：
   - 交接与退场用 rAF 加可注入时钟。目标位置每帧重读占位，端到端要能按时钟读。
   - 点击闪光（D310）照 05f 的 R7，在输入处理里同步起播。
   - 两者不冲突。
7. **返回方向也做**：过渡屏 → 选歌页、选歌页 → 主菜单。共享以后，只做推进的话，返回时 logo 就是错的。
8. **页脚移动时 logo 跟着走**（官方跟踪页脚）：共享层每帧重读占位，页脚的占位跟着页脚动就行。43q 段 2 做页脚隐藏时，要让 logo 的占位随页脚移动，已记在 43q 票面。
9. **片头 → 主菜单也进本票**：
   - 官方的片头用的是同一个 `OsuLogo`。只把主菜单、选歌页、过渡屏三屏接成共享的话，片头还是另一个 logo，正是本票要修的缺陷。
   - 段 A 先认清本仓 05b 做的是哪一种片头，再读它在官方的三个钩子。
10. **Impact 与 ripple 照官方，本票做**：Impact 要等 200 ms、缩放大于 0.6 才触发，透明度曲线是 In；ripple 只在拍上发。共享 logo 本来就要重写这一块。
11. **D319 照官方全做**：本仓主菜单上有的元素照官方动；没有的元素（实现方列出）不为它新建。
- **H2 的透明度**：同一属性上两段起点相同的 transform 谁生效，段 A 回 osu-framework 源码逐行核实，不等端到端实测。
- **只靠推断的几条**：H1 的位移、页脚弹出时 logo 跟着动、`plus-lighter` 被截断，由段 B、C 的端到端与视觉循环核实。

**分段**
- **段 A**（不开浏览器，现在派，haiku max）：只新建文件。[brief](../lane-reports-2026-10-01/05e-evidence/segA-brief.md)，工作树 `lane/05e`。
  - `logoHandoff.ts`：交接计划与逐帧值，含片头、返回两个方向；
  - `menuExitTimeline.ts`：D319；
  - `logoSlot.ts`：占位登记与点击门；
  - `handoffClock.ts`；
  - Impact 与 ripple 的规则；
  - 各带单测与拔线。
  - 已有常量 import，不复制。
- **段 B**（开浏览器，等 05f、46h 并入）：
  - 共享层挂进 `App.svelte`，`MenuLogo` 拆开；
  - 主菜单的占位与偏移，D308–D310、D319；
  - 片头 → 主菜单、主菜单 → 选歌页的端到端与拔线；
  - 顺手改正 `mainMenuState.ts:16` 的注释。
- **段 C**（开浏览器，等 46c、43q 段 2 并入）：
  - 选歌页、过渡屏的占位与悬停，`LOGO_*` 常量迁到一处；
  - 选歌页 → 过渡屏与两个返回方向的端到端与拔线。
- **段 D**（开浏览器）：受影响的约 17 个既有 spec 回归，视觉循环 ≥ 3 轮，检查链。

## 段 A 审查（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/05e`（`<pruned>`），只新建文件。证据入库在 [segA/](../lane-reports-2026-10-01/05e-evidence/segA/)。
- `src/screens/sharedLogo/logoHandoff.ts`：`planLogoHandoff`、`logoFrameAt`。
- `src/screens/sharedLogo/logoPulse.ts`：Impact 与 ripple。
- `src/screens/sharedLogo/logoSlot.ts`：`claimLogo`、`reportLogoFrame`、`acceptsLogoClick`。
- `src/screens/sharedLogo/handoffClock.ts`。
- `src/screens/menu/menuExitTimeline.ts`：`menuExitAt`。
- 各带单测。

**leader 核过的**
- 逐文件重跑单测：`menuExitTimeline` 8，`handoffClock` 4，`logoHandoff` 24，`logoPulse` 17，`logoSlot` 10，全过。
- 回源抽查：
  - 选歌页 `LogoArriving`（`osu.Game/Screens/Select/SongSelect.cs:768-785`）与 `logo_scale = 0.4f`（`:78`）与规则表一致；
  - 基类 `LogoArriving` 是 `FadeOut(300, OutQuint)`（`OsuScreen.cs:270-273`）。
- 实现方的检查链退出 0，单测 4738 全过；拔线 m1–m7 都红在对应用例上。

**实现方的结论**
- 本仓 05b 的片头是官方默认的 IntroTriangles。片头结束时 logo 在屏心、缩放 1、不透明，主菜单的到达是原地淡入。
- H2 的透明度：生效的是过渡屏的 `FadeIn`，起点取进入时的透明度（`TargetGroupingTransformTracker` 的 `:128-157`、`:225-256`）。非快速重开时进入时已是 1，没有可见的淡入。

**裁定**
1. 接受。
2. **片头要占位**：`planLogoHandoff(null, …)` 会抛错。段 B 让片头在结束时以 `intro` 的身份占位，并报告它最后一帧（屏心、缩放 1、透明度 1）。官方的片头用的就是同一个 logo（第一阶段裁定 9）。
3. **快速重开的前一屏不是选歌页**：
   - 官方是游玩屏（或结算页），它们走基类的 `LogoArriving`，已经把 logo 淡到 0。
   - 现在的 `select>loader:quickRestart` 从透明度 1 起，与官方不符。
   - 段 C 改成从游玩屏（结算页）出发，起点透明度取上一个占位者最后一帧的值，并用单测锁住。
4. 实现方列的接线注意点（按钮行左移约 494 px、页脚占位的真实几何、跟踪起点差一帧）由段 B、C 照官方核实。

## 范围追加（2026-10-30，leader 关 05f 时，DEBTS D402、D403）

05f 第二阶段的渲染态检测器与视觉循环查出两件，都在主菜单这一屏，并进本票。做法：用 impeccable，跑 46 号票 B 段的渲染态注入，主菜单三屏（初始、展开、悬停在开始游玩上）× 1280×720、1920×1080 清零。

- **D402**：logo 底色的紫色径向渐变（`src/screens/menu/MenuLogo.svelte:161-166`）被判为 `ai-color-palette`。
  - 官方 logo 是贴图，明暗烘在图里（`OsuLogo.cs:39-41`）。
  - 结构上保留球面的明暗，颜色与渐变的做法由 impeccable 定。
  - 证据：`lane-reports-2026-10-01/05f-evidence/seg2/detect-render/`。
- **D403**：「开始游玩」的文字是深色（`MainMenuButton.svelte` 的 `.mm-button-text`，`--surface-1`），官方是白色（`MainMenuButton.cs:139-151` 没设颜色）。
  - 改成白色之后看对比度。本仓的 `--accent` 比官方的 `Color4(102, 68, 204)`（`ButtonSystem.cs:152`）亮；对比度不够时，开始按钮的底色一起定。
  - `MainMenuButton.svelte` 在 05f 关票后空出来，本票可以改。
- 端到端：
  - D402：logo 取样的颜色读数照 impeccable 定下的新做法断言；
  - D403：文字的计算颜色是白色；
  - 各一根拔线。
- 关票时核销 D402、D403。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · enhancement
**依据**：官方 logo 是游戏里同一个 `OsuLogo`，由当前屏通过 `LogoArriving`、`LogoSuspending`、`LogoExiting` 接管（`osu.Game/Screens/OsuScreen.cs:270-314`）；Q14 裁定频谱环挂在 logo 上、主菜单与选歌页共用（故事 391），观感 parity 要求动效时序、缓动照官方，本仓每屏各画一个 logo，没有交接。核过 `OsuScreen.cs`、`MainMenu.cs:278-380`、`SongSelect.cs:768-815`、`PlayerLoader.cs:452-501`、`ButtonSystem.cs:60-74,126-136,476-520`、`MainMenuButton.cs:326-392`、`OsuLogo.cs:296-434`、`LogoTrackingContainer.cs`、`IntroTriangles.cs`、`IntroScreen.cs:321-345`。订正两处票面：选歌页 `LogoExiting` 不是「只停止跟踪」，还有 120 ms Out 缩到 0.2 并淡出（`SongSelect.cs:805-815`）；按钮行偏移在 `ButtonSystem.cs:72`。过渡屏「返回（resuming，如重开）」的交接与「快速重开」的 logo 起点透明度这两条依赖 16d：重开现在原地重建、不经过过渡屏，这两条路径要等 16d 落地后才存在，所以在 16d 之后做。

## Agent Brief

**Category:** enhancement
**Depends on:** 16d（重开经过渡屏）——过渡屏「返回（resuming，如重开）」的交接与「快速重开」的 logo 起点透明度两条在 16d 落地之后做，其余部分不依赖 16d。
**Summary:** 把 logo 做成跨屏共享的同一个元素，片头、主菜单、选歌页、过渡屏之间（推进与返回）按官方钩子交接；主菜单退场、按钮行占位、logo 的 kiai 与点击闪光、Impact 与 ripple、logo 底色与「开始游玩」文字色一并照官方。

**Current behavior:**
- 集成分支 `rebuild/lanes-2026-10-01`：没有共享 logo 层。
  - 每屏各画自己的 logo：主菜单用 `MenuLogo`；选歌页在页脚占位里放一个（`data-testid="song-select-logo"`）；过渡屏放一个静态的 `MenuLogo`（`interactive=false`）；片头还有一个。切屏时 logo 瞬间换成另一个，没有移动、缩放、淡入淡出的交接。
  - 主菜单进选歌页时立即卸载，没有官方的退场（D319）。
  - 主菜单按钮行的 logo 占位宽是布局直径 200，展开态按钮与 logo 之间露出约 30 px 色带（D308）。
  - kiai 拍上是强调色外发光（D309）；点击闪光先清类、下一个 `requestAnimationFrame` 才加回，比官方晚 1–2 帧（D310）。
  - logo 底色是 `--accent-h` 的三段紫色径向渐变，被渲染态检测器判为 `ai-color-palette`（D402）；「开始游玩」文字是深色（`--surface-1`），官方是白色（D403）。
- 05f 已关（并入 `35353847`）：主菜单按钮与 logo 的常驻外发光归它，本票不再碰。
- 集成分支上的选歌页没有页脚的隐藏与揭示（43q 的范围）。依赖页脚揭示的验收条目带「（页脚揭示并入后）」前缀，没并入时先不验。
- 分支 `lane/05e`（tip `<pruned>`，未并入集成分支），只含段 A 的纯函数与单测（63 条），**没有调用方**；接线要用到它们，取用方式（并入或取其内容）由实现方定：
  - `logoHandoff`：`planLogoHandoff`、`logoFrameAt`，交接计划与逐帧值，含片头与两个返回方向；`planLogoHandoff(null, …)` 会抛错，所以片头必须以 `intro` 身份占位；
  - `logoPulse`：Impact（等 200 ms、缩放大于 0.6 才触发，透明度曲线 In）与 ripple（只在拍上发）；
  - `logoSlot`：`claimLogo`、`reportLogoFrame`、`acceptsLogoClick`；
  - `handoffClock`（可注入时钟）、`menuExitAt`（D319 退场的逐帧值）；
  - 同一属性上两段起点相同的 transform 谁生效（H2）已按 osu-framework 源码定：过渡屏的 `FadeIn` 生效，起点取进入时的透明度，非快速重开时进入时已是 1，没有可见淡入。

**Desired behavior:**
全站只有一个 logo 元素，各屏只登记占位（位置与尺寸），共享层每帧重读占位；占位随所在容器（页脚等）移动，logo 跟着走。官方钩子（均 `pinned-b11b274d`）：
- **片头 → 主菜单**：官方片头用的是同一个 `OsuLogo`（`IntroScreen.cs:321-345`：屏心、缩放 1、先隐藏，由片头序列显示）。片头结束时 logo 在屏心、缩放 1、不透明，以 `intro` 身份占位并报告最后一帧；主菜单到达是原地 100 ms OutQuint 淡入（`MainMenu.cs:278-289`）。
- **主菜单 → 选歌页**是原地交接，不是滑过去：
  - 主菜单 `LogoSuspending`：logo 300 ms InSine 淡出并缩到 0.2（`MainMenu.cs:341-351`）。
  - 选歌页 `LogoArriving`：只有返回（resuming）且 logo 透明度大于 0.8 时，才 400 ms OutQuint 跟到页脚；否则先隐藏、缩到 0.2、贴住页脚；两种情况最后都 240 ms OutQuint 淡入并放大到 0.4（`SongSelect.cs:768-785`，`logo_scale = 0.4`）。
- **选歌页 → 过渡屏**（`PlayerLoader.cs:452-477`，基类先 `FadeOut(300, OutQuint)`）：
  - 非返回：300 ms OutQuint 移到屏心；缩到 0.15（300 ms OutQuint）；淡入 350 ms（快速重开延迟 500 ms）；250 ms 后用 500 ms InOutExpo 跟踪到标题上方的占位（`BeatmapMetadataDisplay.cs:111-115`）。
  - 返回（resuming，如重开；依赖 16d，在 16d 之后做）：不移到屏心，缩放同上，0 延迟、0 过渡直接跟踪占位。
  - 选歌页 `LogoSuspending`：只停止跟踪页脚。
- **过渡屏 → 游玩**（`PlayerLoader.cs:489-501`）：logo 150 ms OutQuint 淡出，缩放乘 0.8（600 ms OutQuint）。游玩屏走基类 `LogoArriving`，logo 淡到 0。
- **返回方向**：过渡屏 → 选歌页、选歌页 → 主菜单也做。选歌页 `LogoExiting`：停止跟踪，并 120 ms Out 缩到 0.2、120 ms Out 淡出（`SongSelect.cs:805-815`）；主菜单走 resuming 到达。
- **快速重开**（依赖 16d，在 16d 之后做）：logo 的起点透明度取上一个占位者最后一帧的值。官方前一屏是游玩屏或结算页，它们走基类 `LogoArriving`，logo 已淡到 0。
- **主菜单退场（D319，`MainMenu.OnSuspending`，`:361-380`）**：
  - 按钮系统切到 `EnteringMode`，两个按钮 `ContractStyle = 1`：宽 400 ms InSine 收到 0，整体 `FadeOut(800)`（`MainMenuButton.cs:340-343`、`:380-392`）；
  - 整屏 400 ms InSine 淡出，按钮行 400 ms InSine 左移 800；侧翼闪光 64 ms OutQuint 淡出；底部元素组 1000 ms OutQuint 缩到 0.9、500 ms OutQuint 淡出；支持者显示 500 ms OutQuint 淡出。本仓主菜单上有的元素照官方动，没有的不为它新建；
  - 切屏期间主菜单保持挂载，直到最长的一段（约 1000 ms）走完再卸载；选歌页立即挂载，两屏并存；返回主菜单时重新挂载。
- **D308 按钮行占位**：占位尺寸每帧 = logo 的流尺寸（含悬停与按下的缩放）× logo 当前缩放（`LogoTrackingContainer.cs:93-94`、`OsuLogo.cs:76`），放进按钮区时再缩 0.74（`ButtonSystem.cs:134`），按钮内端藏在 logo 底下，不露色带；按钮行偏移照官方 `Flow.Position = (WEDGE_WIDTH × 2 − (BUTTON_WIDTH + SizeForFlow / 4), 0)`（`ButtonSystem.cs:72`，WEDGE_WIDTH 20、BUTTON_WIDTH 140）。
- **D309 kiai**：logo 在 kiai 段每拍让白色加法层 `flashLayer` 用 `early_activation`（60 ms，Out）淡到 `0.2 × amplitudeAdjust`，再用一拍的时长淡出（层 Alpha 不到 0.4 才触发）；同时可视化器透明度升到 `0.5 × 1.8 × amplitudeAdjust` 再回到 0.5（`OsuLogo.cs:331-342`）。替掉强调色外发光。logo 是全局的同一个，选歌页与过渡屏上也有。
- **D310 点击闪光**：`OnClick` 里 `flashLayer.Alpha` 直接置 0.4，再 `FadeOut(1500, OutExpo)`（`OsuLogo.cs:400-404`）；在输入处理里同帧起播（05f 在主菜单按钮上的做法可照搬）。
- **Impact 与 ripple**：主菜单从初始态展开时，缩放大于 0.6 才 Impact；logo 200 ms In 缩到 0.5、跟踪占位，200 ms 后触发（`ButtonSystem.cs:486-505`）；Impact 是 250 ms In 淡出、缩放 1.12（`OsuLogo.cs:429-434`）；ripple 只在拍上发（`:325-329`）。
- **D402**：保留球面的明暗结构，颜色与渐变的做法由 impeccable 定（官方 logo 是贴图，明暗烘在图里，`OsuLogo.cs:39-41`）。
- **D403**：「开始游玩」文字改白色（官方 `MainMenuButton.cs:139-151` 没设颜色）；本仓 `--accent` 比官方 `Color4(102, 68, 204)`（`ButtonSystem.cs:152`）亮，对比度不够时开始按钮的底色一并定。
- 点击与悬停行为按各屏现状不变：主菜单点击 logo 展开，选歌页点击 logo 开局，过渡屏悬停 logo 视同就绪。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- 共享 logo 层（应用层的一个 logo）与各屏的占位登记：`claimLogo`、`reportLogoFrame`、`acceptsLogoClick`。
- `planLogoHandoff`、`logoFrameAt`、`menuExitAt`、`handoffClock`：`lane/05e` 上已有，交接与退场的逐帧值以它们为准；交接与退场用 rAF 加可注入时钟，目标位置每帧重读占位。
- `MenuLogo`：既有 `data-testid`（`menu-logo`、`song-select-logo`）保持可读。
- 频谱环是对页面做加法混合（`mix-blend-mode: plus-lighter`），共享层的祖先不得形成层叠上下文，选歌页 Mods 浮层打开时 logo 淡出的既有行为不变。

**Acceptance criteria:**
- [ ] 任意时刻全站只有一个 logo 元素；片头、主菜单、选歌页、过渡屏切换时 logo 不换新、不瞬移。
- [ ] 按可注入时钟读 logo 的位置、缩放、透明度：主菜单 → 选歌页（300 ms InSine 淡出缩到 0.2，随后 240 ms OutQuint 淡入放大到 0.4 并贴住页脚）、选歌页 → 过渡屏（300 ms 移屏心，缩到 0.15，350 ms 淡入，250 ms 后 500 ms InOutExpo 到标题上方）的关键帧与官方一致。
- [ ] 返回方向（过渡屏 → 选歌页、选歌页 → 主菜单）与片头 → 主菜单的关键帧与官方一致；选歌页返回时透明度大于 0.8 走 400 ms OutQuint 跟踪，否则先隐藏、缩到 0.2 再贴住页脚。
- [ ] （16d 落地后）快速重开时 logo 的起点透明度等于上一个占位者最后一帧（游玩屏、结算页为 0），有单测。
- [ ] （16d 落地后）重开回到过渡屏（resuming）时，logo 不移到屏心，缩放同上，0 延迟、0 过渡直接跟踪占位。
- [ ] 占位被移动时（例如视口尺寸变化后选歌页的页脚占位换了位置），logo 下一帧跟到新位置。
- [ ] （页脚揭示并入后）页脚占位随隐藏、揭示移动时，logo 跟着走。
- [ ] 主菜单 → 选歌页：在 0、200、400 ms 附近读按钮宽度与透明度、整屏透明度、按钮行位移，与官方曲线一致；主菜单挂载到约 1000 ms 后才卸载；返回主菜单重新挂载。
- [ ] 主菜单展开态按钮与 logo 之间没有色带；占位尺寸与按钮行偏移符合官方公式。
- [ ] kiai 拍上 logo 出现白色加法闪光，可视化器透明度按官方公式起伏，不再有强调色外发光；点击闪光在点击的同一帧开始。
- [ ] 每次从初始态展开主菜单，只要 logo 缩放大于 0.6 就触发 Impact，且在 200 ms 之后；闲置或返回使按钮系统回到初始态、logo 缩回 1 之后再次展开，照样触发（官方 `ButtonSystem.cs:270-277`、`:462-474`、`:486-505`，没有「首次」条件）；展开时 logo 缩放不大于 0.6 则不触发；ripple 只在拍上发。
- [ ] logo 底色不再是 `--accent-h` 的三段紫色径向渐变，仍保留球面明暗：在 logo 圆内按渲染像素取亮部与暗部两处，亮度不同；具体颜色与渐变做法由 impeccable 定，不在验收里写死色值。
- [ ] 「开始游玩」文字的计算颜色为白色；文字与按钮底色的对比度按渲染像素取样，不低于 4.5:1（WCAG 1.4.3，与 `46a-a11y` 的正文判据一致）。
- [ ] 点击行为不变：主菜单点击 logo 展开，选歌页点击 logo 开局，过渡屏悬停 logo 视同就绪；频谱环的加法混合仍生效。
- [ ] 读 logo 位置或像素的既有 spec（`menu-logo`、`song-select-logo` 相关）仍通过，或按新结构改写并写明理由。
- [ ] 界面改动按 spec「视觉验证不是自动化门禁」走至少三轮截图读图：两次交接的中间帧、主菜单三屏。
- [ ] `npm run check` 退出 0。

**Out of scope:**
- 官方有而本仓主菜单没有的元素（D319 里列的支持者显示等），不为它新建。
- 主菜单按钮的外观与常驻外发光（05f 已做）。
- 编辑器、多人等本仓没有的屏幕上的 logo 钩子。
- 频谱环本身的算法与参数（Q14 已定，照现有）。
- 触屏（Q1）。

注：界面的活用 impeccable（所有者规则）

承接 DEBTS：D214、D308、D309、D310、D319、D402、D403

- 2026-11-11 leader 关票：并入集成分支 `57374ffa`。impl/05e b2454720；leader 在合并树上 npm run check 8409/8409。实现方：05e spec 13/13（--gpu），片头 → 主菜单原地交接端到端先红（去掉片头占位得 ["menu"]）后绿；主菜单 ↔ 选歌页 ↔ 过渡屏交接按可注入时钟逐帧对照 logoFrameAt；视觉三轮（第 3 轮 13 张）；impeccable 9 个 svelte []。leader 审查退回一次：段 B 明写的片头 → 主菜单端到端补上。快速重开起点透明度与 resuming 按段 A 审查裁定 3 由单测锁住。实现方在自己工作树里临时改 Intro.svelte 取先红后撤回（应在副本里做，已提醒）。新加测试钩子 window.__owLogoClaims。范围外列入待开 needs-triage：菜单光标拖动被原生 dragstart 打断（17e R1 远端间歇）、选歌页回主菜单落 Initial（官方 TopLevel）。logoSlot.ts 默认注册表几个导出无调用方，留给收尾 code-review。
