第一段完成。没有开浏览器，没有跑 `impeccable detect`，没有读到 B 的任何产物，没有 git 写操作，仓库文件一个没改（`git status` 里那些 M/?? 都是别的票的在制改动）。

## 截图脚本

`.tmp/46-a/shot-critique.tmp.mjs`（调用：`node tools/local/shot.mjs 46-a 42252 .tmp/46-a/shot-critique.tmp.mjs --gpu --from <放行给的副本>`）

- **干跑通过**：`node --check` 退出 0；我内联的画布坐标换算与产品 `src/engine/PlayfieldTransform.ts` 的 `createOsuPlayfieldTransform` 在 1280×720 / 1920×1080 / 1024×768 三个尺寸上逐点一致（1e-6）；页内探针能编译成函数。自检不读 `OW_BASE_URL`、不起 Chromium。
- **一跑覆盖两视口**（`OW_SHOT_VIEWPORTS=1280x720` 可只跑一个），每视口 19 张、共 38 张，一次构建一次 preview：intro / 主菜单初始 / 主菜单展开 / 设置顶 / 设置底 / 设置焦点环 / 选歌空库 / 选歌详情 / 排行榜 / Mods 浮层 / 选项浮层 / 键盘选中 / 过渡屏定格 / osu! HUD / 暂停菜单 / 恢复确认门 / 结算 / 结算整页 / taiko HUD。
- **进屏方案全部走既有入口**，不造快捷键：`goto('/')` → Intro 播完 → `main-menu`；展开点 `menu-logo`；设置走 `menu-button-settings`；选歌走 `menu-button-play`；过渡屏用产品自己的可注入时钟 `window.__owLoaderClock` 定格在 t≈1700 ms；游玩用 `window.__owRequestSeek`（`Gameplay.svelte:1305` 无条件安装）跳到每个物件的名义时刻再派发真实 pointerdown/up（osu!）或 keydown/up（taiko，don=`KeyF`、kat=`KeyD`，按 hitsound bit 2 分），HUD 截图落在"下一批物件正在接近"的那一帧；暂定用手写 Escape、恢复门点 `resume-cursor`；打完剩下的物件走通关路径进结算。
- **每张图同时落一条读数**（`facts.json`）：可见/可用可交互元素数、无名控件、< 12 px 文本、< 24×24 触控目标、低对比文本（源色对，保守，背景取最近不透明祖先）、焦点环（`outlineWidth`/`boxShadow`/`:focus-visible`）、各决策组的可见控件数；另记设置浮层与结算页的滚动/裁剪读数（`measure()`：`scrollHeight` vs `clientHeight` 且 `overflow-y` 为 clip/hidden）。这些是旁证，不当结论用。
- 一处刻意的抓取手法：结算**整页**图先临时在 DOM 上解除 `main` 的 `height: 100vh` + `overflow: clip` 再截（只改 DOM、不落盘、截完还原），并把裁剪本身记进 metrics——这样"内容有没有超出视口、返回钮还在不在屏内"和"完整内容长什么样"两件事都有证据。

## 读过的源码

`PRODUCT.md`、`CLAUDE.md`、Impeccable `critique.md`（Assessment A / 认知负荷 / Nielsen 评分 / 人物画像四节）；本仓 `src/app.css`、`src/App.svelte`、`src/screens/menu/*`（MainMenu、MainMenuButton、MenuLogo、MenuTipDisplay）、`src/screens/SongSelect.svelte` 与 `songSelectLayout.ts` / `songSelectCarousel.ts`、`src/screens/loader/PlayerLoader.svelte` 与 `loaderCards.ts` / `loaderClock.ts`、`src/screens/Gameplay.svelte` 与 `gameplayPlayState.ts`、`PauseMenu.svelte`、`ResumeGate.svelte`、`Results.svelte`、`src/settings/SettingsScreen.svelte`、`src/shell/Toolbar.svelte`；测试侧 `tests/helpers/navigation.ts`、`gameplayReady.ts`、`gameplay-pause-fail.spec.ts`、`gameplay-four-modes.spec.ts`、`results-screen.spec.ts`、`43m-*`、`05b-menu-tips.spec.ts`。票面状态核对过 `README.md` 票表：32c（设置抽屉）、07b（Argon HUD）、43q、34d 已开票未开工，第二段要按它们的边界写，避免把已开票的事重复算成新问题。

## 官方对照（全部 `git -C ../ppy-osu-ref/osu show pinned-b11b274d:<path>`，只读）

| 屏幕 | 官方文件 | 与本仓的结构差异（初判，待第二段看图定案） |
|---|---|---|
| 主菜单 | `Screens/Menu/ButtonSystem.cs:112,152-193` | 顶层 4 按钮 + Settings 独占 + Play 二级（Solo/Multi/Playlists/Daily）；本仓只有 设置/开始游玩 两个（05 号票已登记的范围裁定） |
| 主菜单提示条 | `MenuTipDisplay.cs`（600 宽、TopCentre） | 本仓 520 宽（注释里自认偏离） |
| 暂停 | `Screens/Play/GameplayMenuOverlay.cs:117,144-150,190-206` | 官方按钮按角色着色（继续绿/重开黄/退出红）+ `SelectionCycleFillFlowContainer` 键盘选择 + 重开计数；本仓 `PauseMenu.svelte:22-24` 三个同款灰底按钮 |
| 结算 | `Screens/Ranking/ResultsScreen.cs:55,132,148-166,198-213`、`Containers/ScorePanel/AccuracyCircle.cs` | 官方 ScorePanelList（AccuracyCircle 揭晓动画、等级徽章、背景压暗 0.4/0.5）+ 全宽底部条与居中按钮组（Retry 300 宽、回放下载）；本仓是居中的一列数字 + 一个大字母 rank + 一个「返回选歌」按钮 |
| 设置 | `Overlays/SettingsOverlay.cs`、`SettingsPanel.cs:81-93`、`SettingsSidebar.cs` | 官方贴右抽屉 + 侧栏分区 + 搜索（32c 票面已裁定照做，未开工）；本仓单列长页 |
| 选歌 | `Screens/Select/SongSelect.cs:183-299,409-416`、`Graphics/Carousel/Carousel.cs` | 三列/页脚/轮播几何已逐行对齐（`songSelectLayout.ts` 头注释） |

读码阶段先记下、第二段要用截图证伪或证实的几条（不下结论）：

1. **焦点环**：`app.css` 没有全局 `:focus-visible`，各组件用 UA 默认。设置页 Tab 一下、选歌页 ↓ 之后各有一张图，探针也直接读 outline/boxShadow。
2. **暂停菜单**缺官方的颜色语义与键盘选择。
3. **结算页**结构与官方不同（上面表里那行）。
5. **`--surface-0` 未定义**（`SettingsScreen.svelte:367`、`App.svelte:783` 回退 `#08080a`）。
6. 按令牌值算出的对比度（源色对，非像素读数）：Play 按钮文字 `--surface-1` 压在渐变最暗端 `accent-strong` 上只有 **2.45:1**（中段 4.53、上段 6.68）；`--text-disabled` 在 `surface-1` 上 2.46:1；结算热力图两个颜色互相只有 1.47:1、只靠色相区分。这些第二段用像素与 facts 复核后才会写成发现。

## 第二段开跑前要知道的

- 一旦某一步失败会记进 `manifest.json` 的 `errors` 并以非零退出，已截的图与读数都保留（每张图后即时落盘），但该趟后续步骤不再跑——所以第二段如果某屏红了，我会先看 manifest 再决定补跑。
- 我建的东西现在只有 `.tmp/46-a/shot-critique.tmp.mjs` 与 `.tmp/46-a/tmp/`（临时目录）；中间脚本已按名删掉。

已就绪
