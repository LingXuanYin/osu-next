# 复查 A：主菜单与外壳（2026-11-19）

基线：集成分支 `rebuild/lanes-2026-10-01` @ `2c308a56`。对照：11-16 审计基线 `3092b00f`（只用于流畅度成对读数）。
证据根目录：`<repo>/.tmp/recheck-2026-11-19/A/`（下文简写为 `$E/`）。一次性 spec 与分析脚本存档在 `$E/method/`。

结论：21 条里 20 条已修，A-04 部分修复，没有未修的，也没有按裁定保留的。新发现 1 条（N1，低）。

## 1. 复查表

| 编号 | 标题 | 状态 | 证据 | 说明 |
| --- | --- | --- | --- | --- |
| A-01 | 主菜单整块不随视口缩放 | 已修 | `$E/remote1/recheckA/R8-geo-{1920,1280,1024,800}.json`；`R8-initial-{1920,1280,1024,800}.png`、`R8-expanded-{1920,1280,1024,800}.png` | Initial 球径 = 432.4·s1（1920：607.7；1280：405.4；800：336.5）；展开按钮 160u×100u（1920：213.3×133.3；800：118.5×74），搁板与提示条也按 u 缩放；四档截图比例一致 |
| A-02 | logo 悬停、按下、拖动无反馈 | 已修 | `$E/remote1/recheckA/R1-logo-interaction.json`；`R1-logo-{hover,pressed,dragged}.png` | 悬停到 1.1，带弹性过冲（1.111→1.100）；按下约 1000 ms 缩到 0.9；拖 155 px 位移 20.7 px（= len^0.6），松开回弹。在 logo 上松开的拖动算一次点击，与官方 `OsuLogo.cs:436` `DragBlocksClick => false` 一致 |
| A-03 | Initial 态工具栏常驻、展开无延迟滑入、Ctrl+T 瞬切 | 已修 | `$E/remote1/recheckA/R1-logo-interaction.json`（initialGeo）；`R3-toolbar.json`（toggle）；`$E/remote4/recheckA2/R1b-0.json`；`$E/remote1/recheckA/R7-first-run.json` | Initial：工具栏 visibility hidden、opacity 0、`data-shown=false`；Ctrl+T：滑动 500 ms OutQuint，PopOut 淡出 InQuint（`Toolbar.cs:287-299`）；展开：点击后约 200 ms 起滑（`ButtonSystem.cs:504`）；收起时随 logo 的延迟回中一起隐藏；关向导后工具栏不出现 |
| A-04 | 选歌页返回主菜单头几帧发黑、选歌页瞬间卸掉 | 部分 | `$E/remote1/recheckA/R2-resume-beat-impact.json`；`R2-resume-t000.png`、`R2-resume-t040.png`、`R2-resume-t100.png`；`$E/remote4/recheckA2/R11-0.json` | 黑场已修：t0 背景 opacity 1，内容按 OutQuint 300 淡入（t40 = 0.511、t100 = 0.868，与公式一致）。没修的一半：Esc 和工具栏「主菜单」两条路径上，选歌页都在第一帧就离开 DOM（R11 两段从第一个采样起 `selectCount` 就是 0）。官方 `SongSelect.cs:701-703` `OnExiting` 是 `FadeOut(300, OutQuint)`。原因在 `src/App.svelte:1750` `selectInStack = false`，直接卸载，没有退场。117 把这半条转给了 129，129 的分诊写成「已由 120 B-04 修掉，该条可删」，但 B-04 只覆盖选歌→游玩，选歌→主菜单没有覆盖 |
| A-05 | 确认框无进出场动画、不压暗、尺寸偏小 | 已修 | `$E/remote1/recheckA/R5-confirm.json`；`R5-confirm-full.png`、`R5-confirm-dialog.png`；`$E/remote4/recheckA2/R12-0.json` | 框宽 468.8（= 500·s1），警示环 93.75（= 100·s1）；PopIn 弹性缩放 0.86→1.04→1，透明度 OutQuint；PopOut 缩到 0.70，500 ms 淡出；压暗层是 0.5 黑，500 ms 淡入淡出。冷打开有一个 105 ms 无脚本帧，按 142 的裁定只约束暖档；第二次打开无长帧 |
| A-06 | 通知无动效 | 已修 | `$E/remote1/recheckA/R4-notifications.json`；`R4-fling-mid.png`、`R4-tray-3.png`、`R4-tray-opening-mid.png` | 新卡从 +263 px 滑入，500 ms OutQuint，透明度 200 ms 线性；旧卡 28.9→126.7 滑行，不再跳位；关闭时带旋转甩出；托盘开合 600 ms OutQuint 滑动加淡入淡出 |
| A-07 | 点唱机浮层位置、尺寸、动效 | 已修 | `$E/remote1/recheckA/R3-toolbar.json`（jbOpen/jbClose）；`R3-jukebox-popover.png`、`R3-jukebox-full.png` | 位于右上，375×121.9（= 400×130·s1）；500 ms OutQuint 淡入淡出，淡出结束前保持挂载，与压暗层同步 |
| A-08 | 冲击环被裁在球里 | 已修 | `$E/remote1/recheckA/R2-impact-f3.png`、`R2-impact-f6.png`（f0–f7 全序列同目录）；`R2-resume-beat-impact.json` | 冲击环在球外，scale 0.94→1.098 边扩边淡出 |
| A-09 | 心跳看不见、曲线对称 | 已修 | `$E/remote1/recheckA/R2-resume-beat-impact.json`（beat 行） | beatScale 在 60–90 ms 内压到 0.982，约 1000 ms 回弹；可见 rect 403→397 |
| A-10 | 按钮转角露浅灰三角 | 已修 | `$E/remote4/recheckA2/R1b-0.json`（wedge）；`R1b-play-right-edge.png`、`R1b-settings-left-edge.png`、`R1b-button-row.png` | 按钮背景 `rgba(0,0,0,0)`、`appearance: none`；放大看转角没有灰色三角 |
| A-11 | Alt+Home 无效 | 已修 | `$E/remote1/recheckA/R9-logic.json`（altHomeFromSelect） | 从选歌页按 Alt+Home 回到主菜单展开态（TopLevel） |
| A-12 | 展开态无字母热键 | 已修 | `$E/remote1/recheckA/R9-logic.json` | P 进选歌页；O、S 开设置 |
| A-13 | 片头节奏与官方不同 | 已修 | `$E/remote1/recheckA/R6b-intro.json`；`R6-intro-{900,1550,1750,1950,2300,2850}.png` | 欢迎文字字距递增；模式图标行在 1450/1650/1850 ms 瞬切到 1/2/4 倍，间距 187.5/28.1/9.4 px（= 200/30/10·u）；外层缩放线性；lazer logo 从 1.44 起 InQuint 收缩；闪光 1000 ms 淡出 |
| A-14 | logo 球面无三角纹 | 已修 | `$E/remote1/recheckA/R1-logo-interaction.json`（triAnims）；`R2-resume-beat-impact.json`（trianglesVelocity）；`R1-logo-rest.png` | 球面 24 个三角形动画；无曲目时速度 0.5，有曲目时随拍跳到 3.5 左右，再衰减回 1.0，与官方 `OsuLogo.cs:346,375-379` 一致（+amplitude×3，阻尼回到 0.5×2） |
| A-15 | 工具栏结构、悬停、提示、闪光 | 已修 | `$E/remote1/recheckA/R3-toolbar.json`（hover）；`R3-toolbar-hover-{home,clock,notifications}.png`、`R3-toolbar-{left,right}-zoom.png` | 顺序：设置、主页 \| 点唱机、时钟、通知；悬停 300 ms OutQuint；提示 200 ms OutQuint，带热键（ALT-HOME、CTRL-N）；闪光 50 ms 进、800 ms OutQuint 出；按下不缩放 |
| A-16 | Esc 收起时 logo 不等 150 ms | 已修 | `$E/remote4/recheckA2/R1b-0.json`（collapse） | logo 在 0.5 停约 157 ms 后按 800 ms OutExpo 回中；按钮 OutExpo 500 收起；工具栏同时隐藏（`ButtonSystem.cs:455-480`） |
| A-17 | 点唱机按钮随拍闪烁、无音量条 | 已修 | `$E/remote1/recheckA/R5-confirm.json`（jb 行）；`R5-toolbar-right-music.png` | 有曲目时按钮 opacity 1，无 box-shadow；音量条 2.81×18.75（= 3×20·s1） |
| A-18 | 跑马灯淡出晚 400 ms | 已修 | `$E/remote1/recheckA/R9-logic.json`（nextTrack）；`R9-ticker.png` | 线性淡入约 400 ms；换曲后约 4010 ms 开始淡出，800 ms 线性 |
| A-20 | 焦点环是直角框、按钮长出前先画空框 | 已修 | `$E/remote4/recheckA2/R1b-focus-ring-1.png`、`R1b-focus-ring-2.png`、`R1b-reexpand-0..3.png`、`R1b-reexpand-final.png` | 焦点环沿斜切填充走；Esc 后鼠标点 logo，前 4 帧没有空框 |
| A-21 | 展开后 logo 第 4 帧才收缩（94） | 已修 | `$E/remote2/recheckA2/P2-expand-0..4.json` 对 `$E/remote3-oldbase/recheckA2/P2-expand-0..4.json`；`$E/remote6/` 对 `$E/remote5-oldbase/`（同时段并发） | logo 起缩时刻：新基线点击后 30–53 ms，旧基线 47–163 ms（两组成对、11 对 11 次）。94 已关，155 修了 favicon 光栅。点击后 1 s 里的长帧另记为 N1 |

## 2. 新发现

### N1（低 · animation-smoothness · 很可能）新浏览器第一次点 logo 展开，之后 1 s 只画出 17–24 帧，卡顿约 615–750 ms；11-16 审计基线同条件下是 36–46 帧、247–422 ms。暖浏览器是 60 帧、0 卡顿（与 142 的冷档裁定相关）

- **位置**：主菜单 Initial 态点 logo 展开，点击后 0–1000 ms。帧都是 long-animation-frame，`blockingDuration` 为 0，没有脚本归因；没有抓 trace，长帧落在哪个线程没有核实。
- **官方**：`osu.Game/Screens/Menu/ButtonSystem.cs:493-504`：点击当帧 logo 开始 `ScaleTo(0.5, 200, In)` 并跟踪移动，200 ms 后出工具栏；`osu.Game/Overlays/Toolbar/Toolbar.cs:287-290`：工具栏 `MoveToY(0, 500, OutQuint)`。这两段动效要逐帧画出来。
- **实测**（远端 60 Hz；口径：点击后 1000 ms 内的 rAF 帧数，间隔 > 25 ms 的帧数，以及卡顿总量 Σ(间隔 − 16.7)）：
  - 冷档：`--repeat-each` 每轮都是新 worker 和新浏览器（`tools/local/README.md`「量长帧先分冷暖」）。
    - 新基线 `2c308a56`：11 次中帧数 17–24，长帧 9–12 个，卡顿 615–749 ms，最长帧 134–212 ms。
    - 旧基线 `3092b00f`：11 次中帧数 36–46，长帧 5–8 个，卡顿 247–422 ms，最长帧 111–176 ms。
    - 其中一组新旧是同一时段并发跑的：recheck-A-6 在 05:02:55–05:04:11，recheck-A-5 在 05:03:29–05:04:44。新基线 615–686 ms，旧基线 247–407 ms，排除了机器负载造成差异的可能。
  - 暖档：同一浏览器里的第 2 次及以后。新基线 recheck-A-7 与 recheck-A-8 中不改样式的暖展开（base 与带逐帧几何读取的 baseProbe）共 9 次：6 次 60 帧、0 卡顿，3 次各有 1–2 个长帧，卡顿 17–50 ms。
  - 同一浏览器里只有第一条用例会卡：base 第 0 轮 616 ms（A-8）和 683 ms（A-7）。之后各轮的 base、去掉球面三角纹、去掉频谱、去掉 will-change、开或关逐帧几何读取，帧数都在 57–60，卡顿 ≤ 50 ms。所以这不是测量探针造成的。每个浏览器只有一次冷展开，而两次运行的第一条都是 base，所以冷档上没有做去掉某一层的对照，归不到具体某一层。
  - 画面后果（R1b 冷档逐帧几何）：logo 直径在一个 108 ms 的帧里从 405 跳到 310 px；工具栏 500 ms 的滑入，大半在一个 173 ms 的帧里走完。用户看到的是第一次展开时 logo 和工具栏跳着到位。
- **复现**：远端 gate 跑 `<repo>/.tmp/recheck-2026-11-19/A/method/recheck-a2.tmp.spec.ts` 的 P2，`--grep=P2 --repeat-each=6`，新旧两个提交同时段各跑一次，统计用 `node <repo>/.tmp/recheck-2026-11-19/A/method/cold.tmp.mjs <目录>`。要看冷暖对照，跑 `<repo>/.tmp/recheck-2026-11-19/A/method/recheck-a3b.tmp.spec.ts`（单 worker 交替 4 个变体 × 4 轮）。
- **判断**：真实用户的 Chromium 会把 GPU 程序缓存在磁盘上，所以这类冷开销主要落在第一次访问，或浏览器升级后的第一次。142 的 leader 裁定已经接受「新浏览器第一次」的代价，但当时记下的是主菜单展开最长帧多约 160 ms。这里的总卡顿比 11-16 审计基线多约 250–350 ms，超出了当时记账的量。建议：要么用 A-8 的冷档第一条用例在 `3092b00f..2c308a56` 之间二分，配一份 trace，确认是不是同一类首编；要么在 142 下补记新的代价，接受现状。
- **证据**：
  - 冷档：`<repo>/.tmp/recheck-2026-11-19/A/remote6/recheckA2/P2-expand-{0..5}.json`、`<repo>/.tmp/recheck-2026-11-19/A/remote6/gate.log`（新）；`<repo>/.tmp/recheck-2026-11-19/A/remote5-oldbase/recheckA2/P2-expand-{0..5}.json`、`<repo>/.tmp/recheck-2026-11-19/A/remote5-oldbase/gate.log`（旧，并发）；`<repo>/.tmp/recheck-2026-11-19/A/remote2/recheckA2/P2-expand-*.json`（新）；`<repo>/.tmp/recheck-2026-11-19/A/remote3-oldbase/recheckA2/P2-expand-*.json`（旧）。
  - 冷暖与变体对照：`<repo>/.tmp/recheck-2026-11-19/A/remote7/recheckA3/V-*.json`、`<repo>/.tmp/recheck-2026-11-19/A/remote8/recheckA3/V-*.json`、`<repo>/.tmp/recheck-2026-11-19/A/remote8/gate.log`。
  - 画面后果：`<repo>/.tmp/recheck-2026-11-19/A/remote4/recheckA2/R1b-0.json`（expand 段）。
- **已有票**：142（冷档裁定）、155（点击后首帧，已关）。

## 3. 覆盖与没查到

**覆盖**

- 方法：
  - 三份一次性 spec（`<repo>/.tmp/recheck-2026-11-19/A/method/recheck-a.tmp.spec.ts`、`recheck-a2.tmp.spec.ts`、`recheck-a3.tmp.spec.ts` 与第二版 `recheck-a3b.tmp.spec.ts`），全部在远端 gate 跑：recheck-A-1 到 A-8，其中 A-3、A-5 跑在旧基线 `3092b00f` 上。
  - 页内 rAF 采样器逐帧读计算样式、rect 与 `__owLogoFrame` 等钩子，同时记带脚本归因的 long-animation-frame。
  - 截图按模块 locator 或 clip 截，DPR 2，每张 PNG 都看过，转角和焦点环另做了放大裁切。
  - 流畅度结论都是成对读数（新旧基线，其中一组同时段并发），或者同一浏览器里交替变体的读数，并分冷档和暖档。
- A-01 到 A-21：都按原复现步骤重测，读数和截图见第 1 节。另外复核了 OSD 和音量浮层时序（F10 进约 370 ms；音量 100 / 1000 / 100），与 11-16 一致：`<repo>/.tmp/recheck-2026-11-19/A/remote1/recheckA/R10-osd-volume.json`、`R10-osd.png`、`R10-volume.png`。
- 首次运行向导：重截整屏和第 2 步，关闭后工具栏不出现：`<repo>/.tmp/recheck-2026-11-19/A/remote1/recheckA/R7-*.png`、`R7-first-run.json`。
- 通知在 Initial 态照常弹出：官方 MainMenu 在 Initial 态保持 `OverlayActivation.All`，符合。
- 版式四档：1920×1080、1280×720、1024×768、800×600，两种状态各截整屏并取几何。

**没查到**

- 背景入场滑动（135）：探针读的是 `transform`，而这段滑动用的是 CSS `translate` 属性，没有量到，只看了截图。
- kiai 侧翼闪光与星星喷泉：夹具没有 kiai 段，没触发。
- 真实鼠标驱动的视差：用例开着 `parallaxOffAtBoot`。
- `.osk` 皮肤替换后的主菜单；拖放导入遮罩。
- 本机帧率：本次全部用远端测，本机没有跑。60 Hz 以外的刷新率没有测。
- N1 的长帧落在哪个线程、是哪一层的首编：没有抓 trace；冷档的去层对照要每个变体各起一个新浏览器，这次没有做。
- 观察，不计为问题：片头切到主菜单的那一帧，冷档里新旧基线都是 800–1000 ms（`<repo>/.tmp/recheck-2026-11-19/A/remote2/recheckA2/P1-intro-*.json`、`<repo>/.tmp/recheck-2026-11-19/A/remote3-oldbase/recheckA2/P1-intro-*.json`），暖档 R6b 只有 80 ms。新旧一样，不是回归，属于 142 的冷档类。
- 观察，环境：远端 Linux 上向导语言列表里的「한국어」显示成方块，原因是缺字体，不是产品问题（`<repo>/.tmp/recheck-2026-11-19/A/remote1/recheckA/R7-wizard-full-1280.png`）。
- 通知中心没有历史面板：草稿 §2.5 有意采用单一堆叠队列，`src/shell/NotificationTray.svelte` 文件头已经写明，不计。

## 旁支

- 129 的分诊把「选歌页离开时没有退场动画」写成「已由 120 B-04 修掉，该条可删」。但 B-04 只覆盖选歌→游玩，选歌→主菜单（Esc 和工具栏「主菜单」）仍然一帧卸载，这就是 A-04 剩下的一半。证据：`<repo>/.tmp/recheck-2026-11-19/A/remote4/recheckA2/R11-0.json`；代码：`src/App.svelte:1750`。
- 远端 gate 槽位 2 在 recheck-A-8 拉 bundle 时报 `sha1 file '.git/objects/pack/tmp_pack_*' write error. Out of diskspace` 和 `failed to run repack`。这次运行本身完成了（16 passed），但远端磁盘已满，后续可能影响所有槽位。证据：`<repo>/.claude/worktrees/agent-<id>/.tmp/recheckA/rq8.out`，副本在 `<repo>/.tmp/recheck-2026-11-19/A/remote8/rq8.out`。
