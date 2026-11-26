# c-start：202 报告

分支 `impl/c-start`。证据在同名子目录 `c-start/`（`readings/`、`shots/`、`impeccable.json`）。

## 202：外壳合成器轨创建即定起点

### 核对

- 199 的结论仍成立：走合成器的 WAAPI 动画创建后 pending，暖档 `currentTime` 要到创建后第 3–4 帧才 > 0。改前读数（远端 ×3，`readings/red2-green1-framesToStart-max.txt`）：工具栏收起 translate / opacity 4 帧，悬停层、说明、渐变、闪光、托盘、点唱机浮层 opacity / scale 3–4 帧，时钟指针 rotate 3 帧。
- 官方出处：变换一律在调度那次 `Update` 起步（`Toolbar.cs:287-298` 的 `PopIn` / `PopOut`、`ToolbarButton.cs:73-115` 悬停与 `:176` 闪光）。
- 范围：`git grep` 列出的轨绝大多数经 `overlayMotion.animateProp` / `tweenTo`（Toolbar、ToolbarClock、JukeboxPopover、NotificationTray、Marquee 的收尾回弹、ConfirmDialog）。直接 `element.animate` 的合成器轨不在 `src/shell/overlayMotion.ts` 及其调用点之内，没动（见范围外发现）。

### 改

`overlayMotion.animateProp` 创建后一律 `animation.startTime = performance.now()`，撤掉 199 加的 `startNow` 参数（没有例外：延迟轨的延迟照旧从这个起点数；被打断的轨起点读 `currentTime`，起点早定只有好处）。`Toolbar.svelte` 出现的两条轨不再传参。时长、缓动不变。`Marquee` 里无限循环的跑马灯用的是直接 `element.animate`，起点无意义，没动。

### 先红后绿

- 新用例 `tests/202-compositor-tracks-start.spec.ts`：song select 上做 悬停设置钮 / 点通知钮（闪光 + 托盘）/ 点唱机开关（浮层）/ Ctrl+T 收起再出现，预热一遍清记录再做一遍，暖档断言每条轨创建后 2 帧内 `currentTime > 0` 且不 pending；11 组轨，软断言列全。判据与 131 的 199 用例同源。
- 先红：`<pruned>`（只有用例）远端 ×3：3 红，11 组全部 3–4 帧。
- 改后：`b37181f8` 远端 ×3：3 绿。每组最大帧数：收起 1–2，悬停 / 闪光 / 托盘 / 浮层 1–2，时钟指针 1。读数里 `screen-dim` 仍是 3 帧（不在 overlayMotion，见范围外发现）。

### 起点预算（读起点的采样 spec）

- `tests/118-shell-overlays.spec.ts:302`（确认框 PopIn）：改后首跑红一次，「内容 PopIn 缩放」起点偏移 −30 ms（拟合提前搜索的边界）。原因：该用例用「第一帧采到对话框」当原点；动画现在创建即起步，挂上后若紧跟 266 ms 的长帧（读数 `stallMs` 266，首个采样 opacity 已 0.272），第一个能采到的帧已落在曲线中段。原来能过是因为 pending 把长帧吞了（晚 3 帧起步）。改：原点读动画创建时刻（`recordAnimations`），即官方起点；断言（`expectFit` 的 −20 / 上限 / 误差 5%）不动。远端 ×8 全绿。
- `tests/131-toolbar-offset-follow.spec.ts` 主菜单展开的 90 ms 搜索半宽（`TOOLBAR_COMPOSITOR_START_MS`）：尝试撤掉，远端 ×6 暖档起点读到 33 / 42 / 42 / 57 / 59 / 59 ms，压在默认预算 66 ms 附近，撤掉没有余量，**保留**并把核对读数写进注释。
- 118 其余用例（Ctrl+T 收起起点、闪光、点唱机、托盘）、119、120、121、132、148、163、169、170、182 ×2、183 以及 05b 确认框 / 通知卡 / 提示 / 导入进度 / 删除确认 / 跑马灯、117、124、190、38c、43s、05b 路由、05e 都不需要改预算。

### 回归（远端，b37181f8 与 8b3a8f0e）

- reg-a（118 / 119 / 120 / 121 / 131 / 132 / 148 / 163 / 169 / 170）：b37181f8 74 passed 3 skipped 1 failed（即上面 A-05）；8b3a8f0e 75 passed 3 skipped。
- reg-b（182 ×2、183、05b-confirm-dialog-stacking、49u、38b、38h、194、shell-toolbar-jukebox、05b-marquee-next-track）：63 passed。
- reg-c（117、124、190、42-confirm-dialog、38c、43s、05b-main-menu-routing、05e）：74 passed（42 的按住时长这次没红）。
- 131 ×6：36 passed；118:302 ×8：8 passed。
- 并入集成分支最新（d3db3717）后 `npm run check`：见 `c-start/check-tail.txt`。

### 视觉

**三轮，每轮都亲眼看了 PNG。**「改前」= 把 `overlayMotion.ts`、`Toolbar.svelte` 临时换回 `d3db3717` 的版本构建、拍完立即换回（已核工作树干净）；「改后」= 本分支。

量法：动画一出现就暂停、`currentTime` 拨到指定时刻拍。所以同一时刻的静帧改前改后本就应该一样，这几轮验的是「起步提前之后，曲线、版式、停稳态没有变形、没有错位、没有残影」，起步早了 1–2 帧这件事本身看不出来，证据是上面的逐帧读数。

- 第 2 轮（`shots-r2r3/`，DPR 1，1280×720）：悬停层（设置钮，中途 40 / 110 ms + 停稳）、点击闪光（通知钮，中途 25 / 160 ms + 停稳）、通知卡进场与托盘（导入坏文件造一条通知，中途 40 / 150 ms + 停稳；再点通知钮，卡片收走的中途 40 / 150 ms + 停稳）。改前改后逐帧对照：悬停层中途两帧像素逐字节相同；闪光、卡片进场、托盘的中途与停稳目测一致，差别只有时钟秒数、运行时长、点唱机音量条在跳。
- 第 3 轮（DPR 2）：点唱机浮层（中途 50 / 180 ms + 停稳）：宽高、位置、缩放中途的形状（OutElasticHalf 的过冲）、停稳态都一致；确认框 PopIn（中途 60 / 220 ms + 停稳）：缩放 0.7 起、环从小到大、按钮淡入、停稳尺寸（宽 500·s1）都一致。两次运行被删的谱面集不是同一份（`43l-874702` / `874703`，导入顺序随机）、点唱机里的播放进度不同，是环境噪声，不是改动造成的。
- 结论：三类外壳轨（工具栏 / 悬停 / 闪光）、托盘、点唱机、确认框，改前改后的曲线形状与停稳态没有可见差别，没发现需要回头改的视觉问题。
- 第 1 轮：`shots/`，DPR 2 元件级，悬停停稳（设置钮悬停层 + 说明）、收起动画暂停后拨到 16 / 60 / 150 / 300 / 500 ms、收起态、再出现停稳。版式、悬停层、说明文字与改前一致；收起 60 ms 时已滑出大半（OutQuint 起步快），150 ms 起只剩顶边一条线，与曲线一致。起步提前约 1–2 帧的「手感」只有 所有者 的眼睛能定。

### impeccable

`Toolbar.svelte`：`[]`，零发现（`c-start/impeccable.json`）。`overlayMotion.ts` 不是 UI 文件。

## 范围外发现

- `src/App.svelte` 的 `screen-dim`（Svelte `transition:`，c-trans 的范围）创建后仍 3 帧才起步（`readings/red2-green1-framesToStart-max.txt` 中 `jukebox|screen-dim|opacity=3`），官方同样在调度那次 Update 起步。
- 其他直接 `element.animate` 的合成器轨没有改（不在本段文件范围）：`src/screens/PanelLayers.svelte:66/91/99/109`、`src/screens/SongSelect.svelte:1196/3539/4074/4100/4114`、`src/settings/drawerAnimator.ts:47-48`、`src/screens/ResumeGate.svelte:126/166`、`src/screens/menu/MainMenuButton.svelte:490`、`src/screens/results/osuAnimatedButton.ts:17-18`、`src/replay/WatchIconButton.svelte:45` 等，大概率同样 pending 3 帧；要推广可以把「创建即 `startTime = performance.now()`」做成一个小函数。注意 `SongSelect.svelte:3539` / `Results.svelte:233` 已是 139 / 186 的专门写法，不要套。
- 131 主菜单展开暖档起点晚 33–59 ms（工具栏 translate，相对 click + 200 ms）：合成器等待已去掉，剩下这段来源没查，可能是 200 ms 定时器到轨创建之间的相位。

---

# c-start：243 报告（起播头 500 ms 的两个长帧）

分支 `impl/c-start`（基于 `0b5fa826`，交付前两次并入集成分支（`21a9ef71`、`6241d85b`））。证据在 `c-start/243/`。诊断 spec 与临时核对只在临时分支上，不并入：`tmp/c-start-diag`（`719e5b3d` / `00c9cd4f`，原型 `55768ad5` `83cbfb99` `6aefc622`）、`tmp/c-start-diag3`（`aaed0b48`）、`tmp/c-start-red`（`6e4c6c37` = 基线 + 本票 spec）、`tmp/c-start-invis`；副本在 `c-start/243/tools/`。

## 结论

两个长帧都是**起播第一帧才挂 HUD**（`{#if scoreState}` 下的 `ArgonHud` + 排行榜；`scoreState` 要等游戏循环第一帧才写）付的「第一次」成本：

1. **第一帧（远端 133–200 ms）是主线程脚本**：Svelte 在这一帧的刷新里挂 HUD、休息段覆盖层、低血红边。CPU profile（不压缩构建，`243/diag1-attribution.txt`）里这一帧 160 ms：`BreakOverlay` 挂载 58 ms，其中 `breakShadowTextureUrl` 51 ms（GPU canvas 的 `putImageData` + `toDataURL` 41 ms，主线程在 `CommandBufferProxyImpl::WaitForGetOffset` 等 GPU 36 ms，GPU 那边正在为这次 `WritePixels` 编 Skia 程序）；`ArgonHud` 挂载 21 ms；`measurePlayfield` 的 `getBoundingClientRect` 强制排版 37 ms；游戏循环本身 12 ms。
2. **第二帧（远端 216–267 ms）在 GPU 进程主线程**：`driver_link_program` 187 ms。逐个往上追（`243/diag1-gpu-compile-ancestry.txt`）全是 `RendererRasterWorker → DoEndRasterCHROMIUM::Flush → GrGLProgramBuilder::finalize → cache_miss`，即**第一次光栅刚挂上的 HUD 时现编 Skia 程序**（与 142 / 231 同类）。起播后 0.5 s 里共 7 次编译约 330 ms，后面几次就是 408 / 491 ms 处的 66 ms 帧。
   - 逐层藏（每个变体一个新浏览器，`243/variants-and-protos.txt`）：藏 HUD → 编译 7 → 1（剩下的是休息段阴影的 `WritePixels`），最长帧 133（只剩脚本帧）；只藏排行榜 → 7 → 3；藏跳过按钮、休息段、低血红边 → 不变。**HUD 占 6 个程序，排行榜一项占其中 4 个。**

## 修法（`src/screens/Gameplay.svelte`）

装配时（建模式渲染器之前）按 ruleset 的初值分数**挂一份 HUD 预热副本**，等 3 个渲染帧（最多 1 s）后在放行前那个 `Promise.all` 里落定并卸掉；休息段阴影位图也在这里先生成一次（模块级缓存）。真 HUD 照旧在起播第一帧挂。

- 副本与真 HUD 共用一个 snippet（`hudContent`），盖在过渡屏下面，透明度 0.001、`inert`、`aria-hidden`，子树的 `data-testid` 去掉（MutationObserver 跟着去）；放行之前就卸掉，两份不会同时在。
- **为什么不是 0**：透明度恰为 0 的层浏览器不光栅，GPU 程序就编不到。`will-change: opacity` 不改变这一点（原型 B 远端实测：编译仍在起播后，最长帧 233–367 ms）。0.001 在 8 位输出里不可见（255 × 0.001 ≈ 0.26，舍入为 0），且整个被过渡屏盖住（`243/loader-with-hud-at-0.001.png`：HUD 在 0.001 时的过渡屏画面）。
- **为什么不把真 HUD 整块提前挂**（第一版 `<pruned>` 这样做，帧读数也达标）：血条开局逐步充满、排行榜的动效、`Playfield.json` 的量取都以挂载为起点，对应官方 `LoadComplete`——Player 被推上屏幕栈时才发生（`HealthDisplay.cs:53-73`，`pinned-b11b274d`）。提前挂之后 `122-ux-hud:158`（开局 3 s 逐步充满）与 `39i-legacy-hud-skin:541`（Playfield 层量取落在入场缩放 0.7 下）远端红。改成预热副本后两条都绿。
- 游玩时序、判定都没动；`.hud` 的入场写法不变。代价：装配多等最多 3 帧（与 `Promise.all` 里的其它预热并行；冷启动时那 3 帧里含 GPU 编译）。

## 先红 / 改后

新 spec `tests/243-gameplay-start-frames.spec.ts`：每条用例自己起一个新浏览器（冷启动；`--repeat-each` 与用例顺序都不影响），36c 用例 8b 的谱面，两种场景（照常加载 / 主音轨解码拖 2.5 s），判据「跨过起播后 500 ms 的帧间隔最大值 ≤ max(120 ms, 4 × 开局前选歌页静止时的帧间隔中位数)」。

- 基准不用起播前的加载期：照常加载时那 1 s 正是装配期，帧本来就稀（远端 83–216 ms）。第一版判据拿它当基准，243-1 的上限被抬到 333–866 ms、改前也「过」（`c-start-red243-2`），已改。
- 上限依据（远端 RTX 4090 D，60 Hz，`243/red-green.txt`）：

| 读数 | 提交 | 照常加载 最长帧（ms） | 解码拖 2.5 s 最长帧（ms） | 结果 |
| --- | --- | --- | --- | --- |
| 改前 ×5 | `c5af1bac`（基线 + spec） | 233 / 250 / 267 / 250 / 233 | 233 / 217 / 150 / 250 / 267 | 10 failed |
| 改前 ×5 | `6e4c6c37`（基线 + 定稿 spec） | 233 / 233 / 167 / 250 / 250 | 250 / 267 / 217 / 183 / 233 | 10 failed |
| 定稿 ×5 | `<pruned>` | 67 / 50 / 67 / 83 / 50 | 67 / 50 / 50 / 50 / 50 | 10 passed |
| 第一版 ×5（参考） | `f1cdfd5e` / `8c80f566` | 50–83 | 33–67 | 各 10 passed |

  改前 20 次最小 150，改后最大 83，取 120（两边各约两帧）。
- 过渡屏期间（开始游玩到起播）的最长帧只记不判：改前 300–617 ms，定稿 300–533 ms。HUD 预热那笔落在过渡屏里，没有把过渡屏的最长帧拉长；**过渡屏本来就有 300–600 ms 的长帧**，见范围外发现。
- 定稿的诊断读数（`aaed0b48`，×3）：起播后 Skia 程序编译 0 次，第一帧 51 ms（Svelte 挂真 HUD 28 ms，其中强制排版 16 ms；循环 10 ms），之后没有超过 50 ms 的帧。
- 本机（RTX 4060，D3D11，rAF 31.3 ms）：`node tools/local/e2e.mjs c-start 42791 --gpu tests/243-gameplay-start-frames.spec.ts` 2 passed，最长帧 63 / 94 ms（上限 125）。

## 回归（远端）

- `c-start-regA-2`（`c8f22ba9`）：36c、141、213、16b-loader-flow / audio / footer-stars / s4-shared-parts、16d，80 passed（220 是 141 那张票，随 141 跑）。
- `c-start-regB-2`（`<pruned>`，产品代码与定稿相同）：05c、07b、09b、100、21e、32b、39i、40、47x、48j、122-ux-hud，92 passed。第一版（`<pruned>`）同一组红 2 条，即上面说的 122:158 与 39i:541。
- `c-start-regC-1`（`c8f22ba9`）：16e、46a、24d、24b、16c ×2、121、146、39e、22m（拿 `hud-health` 当就绪信号、或过渡屏期间读 DOM 的存量 spec）：122 passed、5 skipped（用例自带的 skip）。
- `npm run check` 退出 0（并入集成分支 `6241d85b` 之后 9851 / 9851，`243/check-tail.txt`）。并入后 243 远端 ×5（`8c3ba056`，`c-start-green243-6`）10 passed，最长帧 50–67 ms。impeccable `detect --json src/screens/Gameplay.svelte`：`[]`（`243/impeccable-Gameplay.json`）。
- 视觉：没有用户看得见的改动（副本在过渡屏下、0.001；真 HUD 与入场写法不变），没做截图三轮；不可见的依据见上。

## 范围外发现

- **过渡屏期间本来就有 300–617 ms 的长帧**（远端冷启动，改前改后同量级；243 spec annotation 的 `loaderMaxMs`）。没有归因（不在本票）；可能是 Pixi 应用初始化 / 着色器预热 / 场景首帧。过渡屏上的加载圈、logo 会在这一段停顿。
- **`ArgonHud.measurePlayfield`（`src/screens/hud/ArgonHud.svelte:187-210`）在祖先有缩放时量错**：它用 `getBoundingClientRect` 的比值，根节点在 `.hud` 的入场缩放（0.7）下时，`Playfield.json` 层宽高差 1 / 0.7（第一版远端 39i:541 读到偏 329 px）。现在不出错只是因为挂载时机；注释说的「入场动画（缩放）不影响」不成立。建议先除掉根节点自身的缩放（`r.width / root.offsetWidth`）再算。
- 休息段阴影位图（`src/screens/breakOverlay/shadowTexture.ts:19`）用 GPU canvas，`toDataURL` 要同步等 GPU 回读；`getContext('2d', { willReadFrequently: true })` 能让它留在 CPU、不编 GPU 程序。本票已把它挪进装配、不再落在游玩帧里，所以没改。
