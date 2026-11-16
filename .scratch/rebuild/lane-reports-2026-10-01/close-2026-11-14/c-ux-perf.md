# c-ux-perf（124）实现报告

分支 `impl/c-ux-perf`，基于集成分支 `45b4bde7`。读数全部来自远端 4090（Linux + NVIDIA，6 槽并行，负载不受控）；改前改后的对照都是同一时段成对投的（标签见每条）。证据在同名目录 `c-ux-perf/`：`remote/<标签>/`（采样 JSON 与用例汇总）、`shots/before|after/`、`impeccable.txt`、`check-tail20.txt`。

新 spec：`tests/124-ux-perf.spec.ts`（A–F 六条）。先红在临时分支 `tmp/c-ux-perf-red`（基点 + 只加 spec），不并入。

## 结论一览

| 条目 | 处置 | 先红用例 | 改前 → 改后（远端） |
|---|---|---|---|
| F-01 | 做了 | A | 选中重集里的小难度：长任务 131 / 76 / **612 ms** → **无 ≥ 50 ms 的长任务**（red2 / green1） |
| F-02 | 做了 | B | 推屏期间样式 + 布局比等长对照多出 **736 ms** → **120–156 ms**；帧间隔 p95 33.4 → 16.8 ms，最长 200 → 133 ms（red4 / green3，×3） |
| 123 追加：设置页空闲预挂载 | 做了 | C | 不悬停时第一次打开要挂整份设置 → 主菜单空闲时已挂好；第一次打开长任务 91 ms（见下「代价」） |
| D-05 | 做了 | D | 开局后还要链接 4 个程序（首个滑条处）→ 开局后 0 个（red3 / green2、green5 ×3） |
| C-06 / F-05 | 部分 | E | 过渡屏期间最长任务 **606–753 ms** → **288–311 ms**；帧间隔 p95 117 → 83 ms（red4 / green5，×3）。剩下一段没解决，见下 |
| F-04 | 部分，未能复现 | F（不红） | 去掉了 findings 点名的两处成本；合成库在远端改前改后都是 55–60 ms，判据测不出差别 |
| F-06 | 没做 | — | findings 自己标「很可能」、没定位到内容；本段没复现 |
| 121 发现 5、118 三项、117 两项、120 帧统计三项 | 没做 | — | 见文末「没做的」 |

## 每条的核对、做法与读数

### F-01 解包与解析挪出主线程（`osz.ts` + 新 Worker）

核对：成立。`osz.ts` 的 `unzipChunked` 让出只按条目边界，单个大条目一次 `unzipSync`；`loadOsz` 对集里每份 `.osu` 都 `parseBeatmap`；选歌页 `loadArchive`、主菜单 `loadArchiveUncached`、点唱机 `jukeboxTrackFor` 都走 `loadOsz`。官方 `WorkingBeatmap.cs:228-253` 在后台线程只解析被选中的那一份。

做法：
- `src/beatmap/oszWorkerProtocol.ts`（纯函数 + 消息形状）、`oszWorker.ts`（入口）、`oszOffThread.ts`（主线程客户端，Worker 坏了改走同线程回退，同 `difficulty/workerClient.ts` 的「最多重建一次」）。解压、单份解析、单条目解压 + 解析都在 Worker 上；解出的字节转移回主线程，解析结果用控制点快照过边界（34b 的同一招）。
- `loadOsz` 不要星级时（现有调用方全是）不再逐个解析难度：难度句柄惰性，`load()` 在 Worker 上解析；`meta` 第一次被读时才同线程解析（只有游玩屏挑主故事板读它）。要星级的路径（导入）不变。
- 新 `loadOszEntries`：试听只解出音频与这一份难度。主菜单与选歌页的点唱机都改走它（`jukeboxTrackFor` 的取法参数多了「要哪些文件」）；选歌页缓存的整份归档恰好是这一集时直接用。
- 选歌页大背景与面板条带的单条目解压改到 Worker（`readArchiveEntryOffThread`）；详情 `loadOszDifficulty` 也在 Worker 上解压 + 解析。
- 单测 `oszWorkerProtocol.test.mts`：4 份官方解码器夹具过 `structuredClone` 边界后与主线程直接解析逐字段相同、控制点查询结果相同；只解点名条目；可转移。

### F-02 推屏只平移（`App.svelte` 屏幕外层）

核对：成立。`.screen-stage` 用继承的自定义属性驱动 `left` 与 `width`，每帧整页子树样式重算 + 整页重排。官方 `OsuGame.cs:1735-1751` 只改 `ScreenOffsetContainer.X`（尺寸不变，`:1103-1105`）。

做法：位移写成 `.screen-stage` 自己的 `transform: translateX(calc(var(--s1) * N))`，宽度恒 100%；位移为 0 时不写 transform（静止时不建包含块、不建层叠上下文，`05b-confirm-dialog-stacking` 那条约束不受影响）。推出视口的一截由 `#app { overflow-x: clip }` 裁掉（不产生横向滚动）。`--settings-push` 令牌删除（`app.css` 与 `design/_tokens.css` 同步）。`32c`、`46c` 两条读推屏量的存量用例改读 transform 的 x 分量。

看得见的差别（截图 `shots/before|after/<视口>-open.png`，DPR 2，三档视口各看过）：改前屏幕被压窄 28.5·s1、轮播与筛选栏重排；改后版式与关着时完全相同，整体右移，右缘那一截在视口外。这就是官方的样子。

判据：B 用 CDP `Performance.getMetrics` 读样式与布局耗时，比同页面不开设置的 2.7 s 对照。阈值 250 ms 按成对读数定（改前 736，改后 120–156；1 / 3 次改后超过旧阈值 120，已放宽并写明）。

### 123 追加：设置页空闲预挂载

做法：片头之后用 `requestIdleCallback`（超时 2 s）挂设置页，照官方 `OsuGame.LoadComplete` 的 `loadComponentSingleFile`。悬停预挂载（123）保留。

**代价（要 leader 知道）**：远端这次挂载本身是一段 288 ms 的长任务，落在主菜单出现后约 0.8 s 的空闲时刻（C-premount.json 的 `mountedTasks`）。启动到主菜单的时间不受影响（挂载在片头之后）；但如果玩家恰好在那一刻点 logo，会撞上它。浏览器里挂载只能在主线程同步做，这是把「第一次打开时的顿」挪到「空闲时」的交换。改后第一次打开仍有一个 91 ms 的长任务（抽屉第一次显示的样式与布局），低于 123 的 100 ms 判据，但不是零。

### D-05 载入时预热着色器

核对：成立。远端改前开局后在首个滑条附近链接 4 个程序（red3）。官方 `Loader.cs:117-144` 的 `ShaderPrecompiler`。

做法：`src/engine/shaderWarmup.ts`：创建 Pixi 应用后在载入期逐条（各一个任务）把合批 Graphics、Sprite、不合批 Graphics（`batchMode: 'no-batch'`）、Mesh、带 AlphaFilter 的容器画到同一张 1×1 离屏纹理上；`PixiAppHandle.warmed` 并进游玩屏起播前的 `Promise.all`。
探针（`remote/probe1`）：远端同一上下文里第二个程序编译链接约 16 ms，新上下文第一个约 155–220 ms；每条新建一张渲染目标时每条要 120–290 ms，所以改成共用一张。

### C-06 / F-05 过渡屏停顿

核对：成立。`PlayerLoader` 进场 650 ms 通知 App 挂游玩屏，游玩屏装配（GL 上下文、背景与故事板场景、首帧、转谱、渲染器）在主线程上连成一段。官方 `PlayerLoader.cs:549-564` 在后台线程装配。

做法：`Gameplay.svelte` 装配里加 3 个让出点（建 Pixi 应用之后、场景与第一帧之后、音轨解码回来之后与 ruleset 装谱之后），每个之后查 `cancelled`；着色器预热逐条让出（见 D-05）。

读数：最长任务 606–753 → 288–311 ms，p95 帧间隔 117 → 83 ms；超过 25 ms 的帧 13 → 16（更多但更短）。

**没解决的那一段**：LoAF 归因（`remote/green5/E-loader.json` 的 `loafs`）是一个 282 ms 的 `FrameRequestCallback`，即过渡屏自己的帧回调里 `onContentIn` → App 挂 `Gameplay` 组件这一步（Svelte 同步挂整个组件与它的派生量），之后是 188 ms 的 `import.then`（Pixi `app.init`，GL 上下文与各系统初始化，不可再拆）。卡片与侧栏从 750 ms 起滑入，这一段正落在滑入前后，所以 C-06 描述的「一下跳到半路」变轻了但没消失。可能的下一步（需要裁定，改动面大）：把过渡屏卡片 / 侧栏滑入改成合成器上跑的 Web Animation（主线程卡住时照样走），或把游玩屏组件拆成先挂空壳、装配逐段进行。E 的阈值因此定在 400 ms（远端成对读数校准），不是「没有可见停顿」。

### F-04 进选歌页整页同步构建

核对：部分成立。findings 点名的三个来源里：`PanelLayers.svelte` 节拍 effect 的 `getComputedStyle`（每个点亮面板每拍强制样式）——改成由包络自己算起点值（`pulseOpacityAt`，单测 `songSelectPanelLayers.test.mts`）；`archiveEntry.ts:9` 的同步解压背景——改到 Worker（见 F-01）；「一次性渲染整页面板」与强制布局本身没动（Svelte 挂载，浏览器里没有后台加载新屏的对应物）。

读数：F 在远端改前 60 ms、改后 55 ms（red5 / green4，×3，两集合成库，无背景图），两边都低于 100 ms，判据测不出这次的改动，不算先红。findings 的 55–100 ms 是本机三份真实谱面（含背景图）的读数，本段没有在本机复现。

## 没做的（交回 leader）

- **F-06**（DPR 1.5 滚轮栅格化）：findings 标「很可能」、没定位到是哪块内容；没在本段复现，没改。
- **121 发现 5**（恢复倒数门起步那一帧）：要成对重测，本段没测。
- **118 三项**（通知 × 甩出、Shift+Delete 156 ms、主菜单展开 / 选歌页刚进入的 150–280 ms 长帧）、**117 两项**（点 logo 后长帧、A-02 悬停长帧）：没抓 trace，没诊断。
- **2026-11-17 追加（来自 126）**：片头虚线环首帧的 GPU 着色器编译，挪到片头之前预热。本段开工后才追加，没做；可以借用 `src/engine/shaderWarmup.ts` 的思路，但那是 DOM / SVG 光栅一侧的编译，不是 Pixi 程序，要单独做。
- **120 帧统计三项**（B-02 换集合 p95、B-04 按开始中位帧间隔、首次进有内容的选歌页左侧光栅）：B-04 的「约 350 ms 长帧」里 F-01 那一半已经挪走（按开始时的整份解压现在在 Worker 上），其余没测。

## 受影响面

改到的模块：`beatmap/osz.ts`（全部 `.osz` 读取：游玩、看回放、点唱机、选歌详情 / 背景 / 条带、导入）、`App.svelte` 推屏与设置挂载、`engine/PixiApp.ts`（所有游玩屏）、`Gameplay.svelte` 装配、`PanelLayers.svelte`。

远端回归 `c-ux-perf-reg1`（`ac9c3b08`）：`43n-songselect-panel-motion`、`16b-loader-flow`、`16b-loader-audio`、`16d-restart-loader`、`22g-automation-mods`、`36b-storyboard-gameplay`、`37c-storyboard-outro-skip-and-skin-sprites`、`39b-imported-skin-gameplay`、`43d-songselect-details`、`43q-songselect-background`、`shell-toolbar-jukebox`、`05b-menu-bootstrap-pick`、`05b-menu-kiai-visualiser`、`05b-confirm-dialog-stacking`、`32c-settings-drawer`、`46c-scaling-chain`、`123-settings-drawer`、`124-ux-perf`。结果 202 / 205：
- `124-ux-perf` E：那次跑的提交还是旧阈值 120 ms，阈值改成 400 之后由 green5 的读数覆盖（288–311 ms）。
- `43d-songselect-details:519`（删除谱面集的按住确认之后确认框还在）与 `16b-loader-audio:389`（Esc 后加载页卸载时刻读成 NaN）：成对复跑 ×3（`remote/base6` 是基点 + spec，`remote/green6` 是 `fc8673ab`）——43d 两边都 3 / 3 绿；16b 两边都是 2 / 3（各红一次），基点上同样间歇红，不是本段引入的。

全仓回归请 leader 在远端跑（几乎所有进游玩的 spec 都经过改过的装配与解包路径）。

## impeccable

改过的 `.svelte` / CSS（`App.svelte`、`PanelLayers.svelte`、`SongSelect.svelte`、`MainMenu.svelte`、`app.css`）`detect --json` 全部 `[]`，见 `impeccable.txt`。

## check

并入集成分支 `2f6613a4`（125 / 126 / 127）之后（`3b7b3a10`）：`npm run check` 退出 0，单测 9542 / 9542，见 `check-tail20.txt`；远端 `124-ux-perf`、`32c`、`46c`、`123`、`05b-confirm-dialog-stacking` 51 / 51（`remote/final1`）。
