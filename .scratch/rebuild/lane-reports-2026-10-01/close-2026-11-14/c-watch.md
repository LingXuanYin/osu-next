# 收尾批 c-watch 段报告（2026-11-14）

分支 `impl/c-watch`（基底 9fd43737），五张票按 47r → 47t → 47u → 50a → 50b 逐张提交。证据在同名目录 `c-watch/<票号>/`，顶层有 `final-batch.txt`（最终批全文）、`regression.txt`（受影响既有 spec 的逐条结果）、`check-tail.txt`。

| 票 | 处置 | 先红的用例 |
| --- | --- | --- |
| 47r | 做完 | `tests/47r-exit-window-pageerror.spec.ts` 两条（暂停层 / 失败层退出），改前各 2 条 pageerror「Cannot read properties of undefined (reading 'general')」 |
| 47t | 做完 | `tests/47t-watch-checkbox-keys.spec.ts` 第 1 条：点过复选框后 Space 不继续回放（期望 playing，读到 replayPaused） |
| 47u | 判据 1 做完；判据 2、3、4 基线已满足，没改 | `tests/47u-replay-overlay-layout.spec.ts` 两个过渡屏入口：放行之前 watch-cog 可见 |
| 50a | 做完 | `tests/50a-watch-ui-scale.spec.ts` 两条：面板在 1280×720 读 290 px（应为 271.9）；失败指示器面板 1280×720 读 220 px、折成单位 234.7（1024×768 上是 220） |
| 50b | 做完 | `tests/50b-analysis-revert.spec.ts`：分析组里没有恢复钮（`watch-analysis-click-markers-revert` 数量 0） |

## 47r（提交 02c785d1）

核实：票面机制与代码一致。`GameplayMenu` 的 `transition:fade|global` 200 ms 让游玩屏在离场窗口里仍挂着，而 `beatmap={screen.beatmap}` 是惰性取值，读到选歌状态得到 undefined，ArgonHud 的 ResizeObserver 回调读 `mode` 抛错。
改动：`Gameplay.svelte` 把十个取自 screen 的 props（beatmap、audioBytes、backgroundBytes、archive、difficultyFilename、mods、modSettings、replay、autoplay、playedAtMs）在挂载时 `untrack` 读一次，组件内读的是这一局自己的值。`App.svelte` 与菜单的 200 ms 淡出没动。
测试：Enter 退出的同时错开发 8 次视口改尺寸，页内 resize 监听证明改尺寸落在离场窗口里（选歌页已在、游玩屏与菜单未卸载），并断言菜单从 Enter 到卸载 ≥ 150 ms。

## 47t

核实：票面一致。回放键的键盘处理对任何 `HTMLInputElement` 一律让路，鼠标点过的复选框留着焦点。官方：framework `Checkbox` 不取键盘焦点，回放键在 `ReplayPlayer.cs:167-200`、`HUD/ReplayOverlay.cs:62-72`。
改动：`WatchControls.svelte` 根节点记最后一次输入是指针还是键盘，指针点的复选框在 `change` 之后 blur；键盘 Tab / focus 进去再按 Space 仍切换它；滑块有焦点时方向键归滑块照旧。
测试：各复选框逐个点，各验 Space 暂停 / 继续而勾选不变、→ seek 5 s、Ctrl+H 开关面板；键盘用户一条；滑块一条。

## 47u

核实（三个视口读 DOM 盒子，图与读数在 `c-watch/47u/`）：
- 判据 1 基线不满足：重看 / 自动游玩入口的过渡屏放行之前，游玩屏的齿轮、横幅透出来（`before-loader-*-waiting.png`）。官方回放浮层属于 `ReplayPlayer`，放行才进场，`ReplayOverlay.cs:54-60` FadeIn 200 ms OutQuint。
- 判据 2、3、4 基线已满足，没改：基线 dist 上同一条几何用例三个视口全过（`47u/base-geometry.txt`）。齿轮 / 面板 / 横幅互不相交；横幅顶 96·u、占满整宽；按键计数器底边 66·u、右边距 36·u，进度条在 −10、宽 0.9，展开到 35·u 的进度条本身不与按键计数器相交。
改动：`Gameplay.svelte` 的观看浮层在 `playState === 'loading'` 时 `data-visible=false`，横幅不挂；放行之后按原来的 200 ms 显隐过渡出现。
几何用例里展开面板后只等宽度动画走完，不断言面板宽（面板宽是 50a 的事）；最初写了 280·u 的断言，所以 `47u/red.txt` 里几何用例死在 1920×1080 的面板宽上而不是判据 2–4，解耦后在基线 dist 重跑三个视口全过。

需要你知道的一条读数（没改，决定权在 leader）：悬停展开的进度条整块（含上面的时间行）顶在 70–74 单位，高过按键计数器底边 66，时间行右端的剩余时间会和按键计数器的底沿碰到约 7 单位（`47u/final-geometry-1280x720-3-progress-hover.png`：「0:13」压在 K2 的 0 上）。这是官方的算术：`ArgonSongProgress.cs:128` 的 `content.Height = bar.Height + bar_height + info.Height`，`ArgonSkin.cs:228-242` 只给展开的条留了 36 + 10。我把判据 4 的「进度条」读作条本身并断言了它；若要连时间行也避开，是偏离官方的改动（比如回放里把按键计数器再抬一个时间行的高度），请裁定。

## 50a

改动：
- `.watch-overlay` 自己做容器并定义 `--hud-u`（与 HUD 同一个量）；`ReplayFailIndicator` 不在浮层里，自己做容器自己定义。
- `WatchControls`：展开宽 290 单位（270 + 10 × 2，`ReplaySettingsOverlay.cs:24-28`）、组宽 270、标题栏 30、圆角 5（`SettingsToolboxGroup.cs:26-30`）、组间距、内边距、字号全部乘 `--hud-u`；面板上把 `--loader-u` 接到 `--hud-u`，并把 nub 与轨道的全局 px 令牌在面板内改写成单位倍数，视觉 / 音频组的 nub 与恢复钮随之等比。1 px 描边不乘。
- `WatchBanner`：顶 96 单位（`ReplayPlayer.cs:122-127`，原来是高度的 12.5%，竖屏窄视口会偏）、字号按单位。`WatchIconButton`、`ReplayFailIndicator`：尺寸、圆角、字号按单位。`watchOverlay.ts` 的 `EXPANDED_WIDTH_PX` 名字不变，注释写明现在是官方单位数。
- 测试辅助：`tests/helpers/watch27.ts` 的 `expandWatchPanel` 与 `tests/16e-loader-settings.spec.ts` 的回放面板用例改按单位的预期值。
- 依赖：票面写「在 49z 之后做」，49z 不在本分支基底里。这里不读 49z 的改动，在回放面板上自己改写令牌，49z 并入后只会被面板里的改写盖住，不冲突；但 49z 若改了 `RevertToDefaultButton` 的单位读法，合并时要看一眼面板里恢复钮的槽宽。
测试（`tests/50a-watch-ui-scale.spec.ts`，四个视口 1024×768 / 1280×720 / 1920×1080 / 2560×1440）：面板 290u、组宽 270u、标题栏 30u、圆角 5u、横幅顶 96u 且占满整宽、图标钮 30u、nub 50u；失败指示器面板宽、标题字号、按钮内边距 / 字号 / 圆角按单位数不随视口变。失败指示器按钮整块高度不是单位整倍数（1 px 描边 + `line-height: normal` 取整），所以只记读数。

## 50b

核实：官方 `ReplayAnalysisSettings.cs:17-34` 用 `PlayerCheckbox` / `PlayerSliderBar`（`PlayerCheckbox.cs:12`、`PlayerSliderBar.cs:13`），都是 `SettingsItem`，自带恢复钮；本仓分析组没有，视觉 / 音频组有。
改动：分析组五个条目各挂一个 player 变体 `RevertToDefaultButton`（四个开关默认 false，显示长度默认 800、精度 200，沿用 `atDefaultOf` / `revertSetting`），版式同视觉 / 音频组（条目左右各让 20 单位，左边那格是恢复钮的槽）；鼠标按在恢复钮上不取焦点。四个开关的状态合并成一张表。
测试：回放一局 → 五个钮都挂着且隐藏 → 逐个改值对应的钮出现 → 手动改回默认钮隐藏 → 全改 → 刷新，值与钮都在 → 逐个点钮，值回默认、钮隐藏、点击标记的叠层读数随之关掉 → 再刷新仍是默认。设置写回 IndexedDB 按键防抖 300 ms、卸载不冲刷，用例刷新前多等 500 ms（用例注释写明）。

## 视觉验证（47u、50a、50b）

三轮，每轮的图我都打开看了：
- 第一轮（第一批，旧用例版本）：47u 的过渡屏两个入口、三个视口的折叠 / 展开 / 悬停；50a 的面板在三个视口折叠与展开、改过值的分析组、失败指示器三个视口。读图结论：面板与 HUD 等比，横幅顶位置对，过渡屏干净；失败指示器随视口等比。没有要改的视觉问题。
- 第二轮：加了 1920×1080 下分析组的放大图与悬停恢复钮：恢复钮在左槽、与标签行居中对齐，悬停态可见；改过值的行 / 没改的行一眼能分。无改动。
- 第三轮（最终源码上新构建）：同上全套重拍，与前两轮一致。
每轮之间的改动都是用例（持久化等待、容差、面板宽解耦）与一处注释顺序，源码的视觉行为没变。

impeccable：对改过的五个 .svelte（`WatchControls`、`Gameplay`、`WatchBanner`、`WatchIconButton`、`ReplayFailIndicator`）逐个跑 `detect --json`，最终版与各票的阶段版本都是 `[]`，见各票目录的 `impeccable.txt`。静态模式只覆盖一部分规则。

## 验证命令与结果

- `npm run check`：见 `check-tail.txt`（最后 20 行）。
- 本机 e2e（槽位 c-watch，`--gpu`）：
  - 最终批（最终源码新构建）：`node tools/local/e2e.mjs c-watch 42618 --gpu tests/47r-… tests/47t-… tests/47u-… tests/50a-… tests/50b-…`，11 条（外加 2 条临时截图用例）全过。
  - 回归（受影响的既有 spec，见 `regression.txt`）：两批合计 82 条通过、0 失败，另有 1 条是 21b-2 里本来就 skip 的视觉取证。两批里各有的新用例红灯（50a 失败指示器的按钮高容差、50b 刷新前没等防抖）都是用例自己的问题，已修，最终批全过。
  - 基线对照：基线 dist 上 47u 两条过渡屏用例红、50b 红、50a 两条红；47t、47r 的红在各自目录。
- 合并集成分支最新提交之后重跑 check 与本段 spec：见下方「合并后」。

## 合并后

提示里说集成分支是 <pruned>，我合并时它已经前进到 8f29908c（c-taiko 段并入：taiko / 旧版皮肤源码与文档，没有碰 replay、Gameplay、HUD）。`impl/c-watch` 合并它得到 0d0c6da1，ort 策略无冲突。
- `npm run check`：退出 0，9057/9057（`check-tail.txt`；合并前是 9043/9043，`check-tail-before-sync.txt`）。
- 本机 e2e（合并后新构建，`post-merge-batch.txt`）：我的五个 spec 共 11 条全过；外加 `27-3-watch-controls` 14 条里 13 条过，`:100`（按住「前进 1 秒」的连发间隔照官方）有 1 条差了 0.8 ms（读到 15.8 ms，容差 15 ms）。这条是计时敏感用例，同一份 `src/replay`、`Gameplay` 在第一批里是过的，合并带进来的又都是 taiko 的文件；在合并后的同一份构建上单独重跑，通过（`post-merge-rerun-27-3.txt`），所以那 0.8 ms 是计时抖动，不是回归。

## 受影响的 spec（供 leader 远端全量回归时对照）

直接相关：`47r-exit-window-pageerror`、`47t-watch-checkbox-keys`、`47u-replay-overlay-layout`、`50a-watch-ui-scale`、`50b-analysis-revert`（新）；`16b-loader-flow:303`、`16d-restart-loader:689/:710`、`16e-loader-settings:778`（改了预期值）、`21b-2-save-failed-score`、`21e-fail-visuals:377`、`22g-automation-mods`、`25d-replay-analysis`、`25e-playback-input-feedback`、`27-2-replay-fail`、`27-3-watch-controls`、`27-3-seek-budget`、`27-3d-catch-up`、`32f-settings-revert`、`33d-i18n:274`、`44d-ui-sounds-play:588/:670`。
只经 `openWatch` 间接用到、没单独跑：`20b-mania-scroll-settings`、`40-gameplay-leaderboard`（不碰改过的元素，只受「装配期浮层不显示」影响，放行之后一切照旧）。
已知本机环境红（本段没碰）：`42-confirm-dialog` 按住时长、`17e-menu-cursor` R1。

## 范围外发现（没改）

1. 回放里悬停进度条时，时间行与按键计数器、连击计数器相碰：右侧剩余时间压在 K2 计数上（`src/screens/hud/hudLayout.ts:71`、`:73`；官方 `ArgonSongProgress.cs:128`、`ArgonSkin.cs:228-242`，官方同样的算术）；左下「−0:02」与连击「0x」也相碰。见 47u 一节，是否偏离官方抬高按键计数器请裁定。
2. `src/replay/WatchBanner.svelte:5-6`、`:27-37`（步长在 `src/replay/watchBanner.ts` 的 `bannerScrollStep`）横幅文字滚动速度（0.05 px/ms）与出生偏移（右缘外 10 px）仍是屏幕像素，没随 `--hud-u` 缩放（官方 `ScrollingMessage.cs:29-41` 在屏幕层单位里，随缩放链等比）。票面范围外（47u 与 50a 都写了「滚动速度不动」）。
3. `src/settings/store.ts:113`、`:128-134`：设置写回防抖 300 ms，卸载时不冲刷，改完 300 ms 内刷新页面会丢最后一次改动（`tests/05b-menu-tips.spec.ts:34`、`tests/39c-catch-gameplay.spec.ts:1124` 也为此绕过）。浏览器载体的问题，官方没有对应物；加一个 `pagehide` 冲刷即可。
4. 回放面板的设置组头部：官方 `SettingsToolboxGroup.cs` 的头是标题（`title.ToUpper()`）加展开钮，本仓回放面板的视觉 / 音频组头部（1280×720 截图）没看到展开钮，分析组悬停才出现一个图标；英文标题是否大写没有核对。这是面板内部版式，47u、50a 都划在范围外，仅记一笔。
5. 工作树里 `.claude/settings.local.json` 是未跟踪文件，不是本段产生的，没有提交。
