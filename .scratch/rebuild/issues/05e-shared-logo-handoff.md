# 05e：跨屏共享的 logo：主菜单 → 选歌页 → 过渡屏的交接（追加票）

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
