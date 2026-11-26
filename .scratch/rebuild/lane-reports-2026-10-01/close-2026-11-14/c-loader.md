# c-loader 实现报告

本段两轮：88、144（第一部分）；247（第二部分，在文末）。

## 第一部分：88、144

分支 `impl/c-loader`，起点 `12705094`，交付前并入集成分支 `ce46698a`（合并提交 + `<pruned>` 登记令牌）。证据在同名目录 `c-loader/`。

### 结论

| 票 | 处置 | 先红 | 改后 |
|---|---|---|---|
| 88 窄而矮视口内容压到 0 | 做了，brief 成立 | `<pruned>`，本机 480×360：thumbnail 与 side 压住（`red-local-c9e9d7ce.txt`） | 480×360 / 640×360 绿 |
| 144 360×640 右栏与谱师重叠 | 做了，brief 成立（两票同根，一起修） | 同上，360×640：side 与 back 压住 | 绿 |

### 核对

两票说法与当前代码相符：`PlayerLoader.svelte` 窄视口 `.loader-content { flex:1 1 auto; min-height:0 }` 可被压扁，右栏 `max-height:40%`。
144 的先红在本机 360×640 只红在 `side` 与 `back`（返回钮）：改前内容区 366 高刚好够，票面说的「side 与 stats / lines 重叠」在当前代码、本机读不到（可能是 140 之前的状态或字体差异的读数）。但改前右栏下缘 622.4 压到返回钮（y 618–636），是真实重叠，票成立。互斥集合扩到 brief 要求的全集并加上 back。

### 做法

- `PlayerLoader.svelte`：新增 `.loader-scroll`（`data-testid="loader-scroll"`）包住提示卡、内容层、右栏。宽视口 `display: contents`（官方绝对定位版式不动）；窄视口是工具栏（151 的逐帧高度）与返回钮上缘之间的绝对定位盒，`overflow-y:auto`、纵向 flex、`pointer-events:auto`（放行后随既有 `[data-loader-phase='released'] *` 规则不拦）。页脚留在滚动层外，不随内容滚走。
- `.loader-content` 改 `flex: 1 0 auto`：有余量居中，不足不压缩。进场 scale 动画仍作用在 `.loader-content`，未改动画。
- 滚动层底边让到返回钮上缘（`--loader-footer-edge` = 屏边距，回放入口为 0）：返回钮比页脚条高出一个屏边距，先红 144 抓到的就是这里。该令牌登记进 `src/designTokenUsage.test.mts`。
- `LoaderSettingsColumn.svelte`：窄视口右栏 `min-height: 120px`（原 0），40% 封顶保留。
- 没动 `loaderSideTracks.ts` 的动画。

### 测试

- `tests/49z-loader-right-column-scale.spec.ts`：竖屏用例改为全集两两不重叠 + 返回钮 + 栏内可滚到底；新增 NARROW_SHORT（480×360、640×360）用例：不重叠、滚动层 `overflow-y:auto` 且可滚、页脚在滚动层外、每项 scrollIntoView 后落在可视区（容差 1 px，滚动偏移取整）、滚到底右栏在页脚之上。
- `tests/16e-loader-settings.spec.ts` 两条窄视口用例（480×360）：右栏现在在滚动层里，先 `scrollIntoView` 再量（改前红在「滚动条上：不就绪」）。

### 截图（DPR 2，亲眼看过）

脚本 `shots/shot.mjs.txt`。r1：改后第一轮，发现返回钮压住右栏底（与 144 先红同一处）；改滚动层底边后 r2：360×640、390×844、480×360 顶、640×360 滚到底、1280×720 全部干净，宽视口版式不变；r1 / r2 对比与滚到底各看一遍作第三轮。
390×844 下内容区与右栏之间有一段空隙（内容区 flex 居中占满余量），属原版式。

### impeccable

`PlayerLoader.svelte`、`LoaderSettingsColumn.svelte`：`detect --json` 均为 `[]`（`impeccable.txt`）。

### 门禁与回归

- `npm run check`：并入后 rc 0，9681/9681（`check-tail.txt`）。
- 本机 `--gpu`：`792b6422` 之前的工作树上 49z 4/5、16e 窄视口 2/2；剩 480×360 一项滚进视野的像素容差 0.17，已把容差放到 1 px（已在 `792b6422` 里），未再在本机重跑，由远端验证（`green-local-c272c0db-partial.txt` 是容差修改之前的那次）。
- 远端 `c-loader-88-144-aff-1`（`792b6422`，15 份，`remote/*.txt`）：162/163 绿，含 49z 三条（宽视口、竖屏全集、矮视口）、16e 全部、46c、16b / 16d / 151 / 140 / 48m / 120 / 43q / 46f。唯一红是 `16b-loader-audio.spec.ts:389`（Esc 之后加载页卸载观察，`lateMs` 为 NaN）。
  该条在改前 `12705094` 上同样红：`c-loader-16b-base-1`（`--repeat-each=6`）2 红 4 绿，与本票无关（已有的计时 / 观察器间歇红）。同条在改后版本上的 ×6 对照我停掉了没等，结论只依据基线读数。

### 受影响的 spec 面

用到 `.player-loader` 及其子元素、`loader-*` testid 的 spec：16b-loader-flow / -audio / -footer-stars、16b-s4-shared-parts、16d、16e、46a、46c、46f、49z、120、140、151、43q、48m（均已在远端跑过）。

## 第二部分：247 过渡屏长帧

分支 `impl/c-loader`，起点 `2c308a56`，途中并入集成分支 `f1f30101`（合并提交 `beafeea2`，带进 248），之后陆续并入 `a5a15a0b`（`51426153`，带进 249、250、232）、`46cfb785`（`fe9ca175`，带进 255）、`bd60d7a5`（`cb8c2ac3`，带进 256）、`<pruned>`（带进 252）、`f50a5ac5`（`01ee02bf`，带进 251、257）、`ec63bd0c`（`5b0aaa6e`，带进 254；`src/main.ts` 的冲突是两边各加一个启动期初始化，两者都保留）、`<pruned>`（交付版 `0711f47f`，带进 262，只动设置页）。程序链接的终版是 `f29df76b`；远端终版读数在 `cb8c2ac3`（= `f29df76b` + 256）与 `ff019af4`（再并入 252，加上 ≥ 9 星胶囊字色，见文末附带一节）上。证据在 `c-loader/247/`。远端都是 RTX 4090 D（`PASS-NVIDIA-WEBGL`）；冷读数是每条用例自己起一个新浏览器。

### 结论

| 票 | 处置 | 先红 | 改后 |
|---|---|---|---|
| 247 过渡屏 300–617 ms 长帧 | 做了。渲染器与游玩程序挪到启动期、挂载之前（片头等它们，同官方 `Loader`）；过渡屏上主线程的长任务基本清掉（最长单任务 ≤ 约 100 ms）。剩下的 200–330 ms 帧在 GPU 进程里（Skia 第一次光栅时现编程序），JS 挪不动，记在「旁支」 | `e8c42e4c` 的 `tests/247-loader-frames.spec.ts`，远端 ×5：10/10 红，最长帧 466–533 ms，≥ 200 ms 的帧每次 6–9 个 | 见「先红与改后」表 |

- 装载语义与放行条件没动：`PlayerLoader` 的 ready 判据不变，`app.warmed` 仍在放行前的 `Promise.all` 里。审计 L1 读到的放行时刻（过渡屏 t）改前 2810–2831，改后 2811–2832。
- **要 leader 知道的代价**：冷浏览器第一次打开时，片头晚起约 1.8 s。
  - 远端 126 读到的片头第一帧：改前 1.09–1.19 s，终版 2.73–2.82 s（`intro-menu-final-e0963f63.txt`）。
  - 这段时间是黑屏：`index.html` 本来就没有加载画面。
  - 浏览器程序缓存热了之后，链接只要几毫秒；但第一个 WebGL 上下文每次启动浏览器都要付，约 0.8 s。
  - 这是照官方「片头等渲染器与着色器」的做法。不愿付这笔的话，另一条路见「程序链接放在哪」最后一段。
- **途中试过三种放法，远端都读到回归，已改掉**，见「程序链接放在哪」。

### 逐项归因（改前）

来源：`c-loader-diag1`，即 `2c308a56` + 不压缩构建，采 trace、CPU profile、LoAF。证据：

- `diag-before-frames-attribution.txt`：逐帧的各线程忙时、GPU 主线程自耗时；
- `diag-before-main-task-profile.txt`：主线程 ≥ 100 ms 任务的调用栈。

过渡屏期间的长帧几乎都是主线程任务，主线程在等 GPU 进程。

| 过渡屏时刻 | 任务 | 是什么 |
|---|---|---|
| 约 190 ms | 300 ms | `acquirePixiApp → autoDetectRenderer → isWebGLSupported`：这个浏览器的第一个 WebGL 上下文（试探用）。GPU 进程同时 `CommandBufferService:PutChanged` 207 ms |
| 约 540 ms | 462 ms | 正式上下文的 `getContext` 264 ms、`getExtensions` 162 ms、`getTestContext`（精度试探，又一个上下文）241 ms，三项有重叠 |
| 1030 / 1650 / 2263 / 2922 / 3206 ms | 244 / 221 / 513 / 181 / 172 ms | `warmGameplayShaders` 逐条同步链接程序：`generateProgram` 之后马上 `getUniformData` / `getProgramParameter`，主线程等 GPU 链接完 |
| 约 1310 ms | 298 ms | 背景模糊滤镜第一次 `apply` 时的同步链接 |
| 约 2020 ms | 206 ms | 合成音（`synthSoundDataUri` / `warmFailSound`）、休息段阴影 `toDataURL`、HUD 预热副本挂载，挤在一个任务里 |

官方怎么做：

- 渲染器与着色器在启动的 `Loader` 里备好，片头等它：`osu.Game/Screens/Loader.cs:65-71`，`:117-144` 的 `ShaderPrecompiler`。
- Player 在后台线程装配：`osu.Game/Screens/Play/PlayerLoader.cs:549-564`。
- 所以过渡屏期间 UI 线程不做这些事。

### 做法

- **渲染器启动期预建**（`src/main.ts`；`src/engine/PixiApp.ts` 的 `prewarm` / `prewarmPixiApp`）
  - 挂载之前、与设置载入并行，建好游玩用的 Pixi 应用，放进 141 的池里（不借出，canvas 不进 DOM）。
  - 按启动时的视口尺寸建。若按 1×1 建，第一局 resize 要重新分配绘制缓冲，diag5 读到过一次 102 ms。
  - 挂载等它（连同下面的程序链接）。4 s 上限只管建上下文那一段；链接是同步的，开始了就做完。
  - 第一局 `acquire` 直接复用，141 的复用路径不变。
  - 失败不抛；游玩屏照旧自己建，照旧报错。
- **游玩程序在启动期同步链完**（新文件 `src/engine/shaderPrelink.ts`；`shaderWarmup.ts` 的 `linkGameplayPrograms`；`PixiApp.ts` 的 `prewarm`）
  - 预建的应用建好后，用 Pixi 之后会用的同一份源码，把程序全部发出去编译、链接，再逐个收（查 `LINK_STATUS`），然后 `prewarm` 才落定。有 `KHR_parallel_shader_compile` 时驱动可以并行编；没有也照样做。
  - 收的时候照 Pixi `generateProgram` 的后半段读出属性、uniform、UBO 信息，装进 Pixi 的程序表（`GlShaderSystem._programDataHash`，键是 `GlProgram._key`）。Pixi 之后取用时不再链接。
  - 覆盖的程序：批处理（取 `DefaultBatcher` 实际用的那一个）、Graphics、Mesh、AlphaFilter、平滑路径 ×2、抗锯齿图元 ×3、官方模糊。
  - 为什么不只靠浏览器的程序缓存：同一份源码再链一次，probe d 读到 10 个里有 2–3 个没命中（100–235 ms）；而且 `new DefaultShader` 建出的批处理程序和 Pixi 实际用的不是同一个（hash 不同）。所以改为直接装进程序表。
  - 为什么同步、不等计时器或 rAF：装了假时钟的 spec（119、125 用 `page.clock.install` + `pauseAt`）里计时器和 rAF 都不走，挂载前的任何异步等待都会把应用卡死（`e5247c1a` 就是这样红的，见下一节）。
  - 游玩屏自己建的应用（预建失败、池里的被毁掉之后）不预链接：那时同步链接会停在过渡屏上。它照旧在第一次借出时逐条渲染预热，与改前一样。
  - 逐条渲染的预热（124 的 `warm`）仍在第一次借出时做；程序已在表里，它只剩建缓冲、绑定之类的小活。
- **装配期分任务**（`Gameplay.svelte`，243 的 HUD 预热那一段）：合成音、休息段阴影位图、HUD 预热副本挂载各占一个任务，各自前面让出一次。

### 程序链接放在哪（三次回归与终版）

起初以为 `KHR_parallel_shader_compile` 会让链接在后台做、不占时间，只要不同步等就行。远端读数说不是：

- 一个程序在 GPU 进程里照样停 100–200 ms，合成跟着停帧；
- 这期间主线程的任何查询也要等它。

所以链接放在哪个阶段，那个阶段就掉帧。逐个试过：

| 版本 | 链接放在 | 远端读到的回归 | 证据 |
|---|---|---|---|
| `873d0a3b` | 启动期起，与片头重叠，每帧问完成状态 | 126 ×3 有 2 次红：片头出现 92–160 ms 的帧，> 25 ms 的帧每轮 6–9 个（改前 0–2 个）；140 C 红 | `intro-cold-frames-base-vs-d32b1600.txt` |
| `8510c775` / `51426153` | 片头放完才起（主菜单期间） | 126、140 C 回绿；140 B 红 1/3：主菜单出现后 17 ms 出现一个 125 ms 长任务（暖档）；冷档有 150–210 ms 的长任务 ×2（`873d0a3b` 冷档只有 68 ms） | `intro-menu-51426153-deferred-prelink.txt` |
| `a0183bfc` | 建应用时只发不问，第一次借出时才收 | 更差：247 ×5 全红，过渡屏一帧 700–930 ms（十个程序的链接在收的时候一并落下）；140 A、140 C 红 | `rejected-039d5674-issue-only.txt` |
| `e5247c1a` | 启动期、挂载之前链完，片头等它；等法是每帧问完成状态（rAF / 50 ms 定时器） | 帧数全绿（247 ×5、126、140），但 119 ×3 与 125 红：片头元素找不到。它们装了假时钟（`page.clock.install` + `pauseAt`），rAF 与定时器都不走，挂载永远等不到 | `intro-menu-final-b1347fe2.txt`（帧数）；119 / 125 的失败在 `remote-c-loader-reg2f.txt` |
| 终版 `f29df76b` | 同上，但链接同步做完：全部发出、立刻逐个收，不等计时器 / rAF | 无。247 ×5 绿；126 ×3 每轮 > 25 ms 的帧 0–2 个（最长 30 ms）；140 全绿，B 冷档最差 66–68 ms、暖档 0；119、125 绿 | `intro-menu-final-e0963f63.txt`、`remote-c-loader-g7-*.txt` |

终版的代价是片头晚起，见「结论」。

另一条路是不在启动期链，留在过渡屏里，但只链游玩第一帧真正用到的那几个，其余等游玩中第一次用到时再链（原来的做法）。这样过渡屏的长帧会少一部分，但游玩里第一次出现滑条、转盘时会顿一下，官方没有这种顿挫。

我选了终版这条：它和官方一致，而且这笔开销只在冷浏览器第一次打开时付。

### 先红与改后

用例：`tests/247-loader-frames.spec.ts`，`e8c42e4c` 先红，门槛在 `989e89f5` 按读数定。

- 做法：新浏览器第一次从选歌页开始游玩，记开始到 `playing` 之间每帧的 rAF 间隔。两种场景：照常加载；主音轨解码拖 2.5 s。
- 判据一：最长帧 ≤ max(400 ms, 12 × 选歌页静止时帧间隔的中位数)。
- 判据二：≥ 200 ms 的帧 ≤ 3 个。用意是防止把一个长任务切成几段就算达标，即模块 C 复查 N2 的意思。

| 树 | 次数 | 最长帧 | ≥ 200 ms 帧 | ≥ 50 ms 帧合计 | 点击到起播（照常 / 拖长） |
|---|---|---|---|---|---|
| 改前 `e8c42e4c` | 10（两场景 ×5） | 466–533 ms | 6–9 | 2750–3250 ms | 3.1–3.5 s / 6.7–6.8 s |
| `beafeea2` | 10 | 233–317 ms | 1–2 | 867–1017 ms | 1.0–1.1 s / 5.4–5.5 s |
| `989e89f5` | 10 | 217–333 ms | 1–2 | 800–1067 ms | 0.97–1.04 s / 5.41–5.44 s |
| `873d0a3b` | 10 | 217–283 ms | 1–2 | 783–1050 ms | 0.95–1.02 s / 5.42–5.49 s |
| `e5247c1a` | 10 | 233–317 ms | 1–2 | 717–1033 ms | 0.83–1.05 s / 5.37–5.45 s |
| 终版 `cb8c2ac3` | 10 | 217–283 ms | 1–2 | 733–1033 ms | 0.90–1.04 s / 5.41–5.48 s |

- 门槛取 400 ms：改前最小 466，改后最大 333，两边各留约 4 帧。
- 「点击到起播」在照常加载时缩短约 2 s。原先这 2 s 是主线程在同步链接程序，而放行要等 `app.warmed`。
- 本机 `--gpu`：247 两条、126、140、119、125 全部绿，见 `local-e2e-final.txt`。
- 汇总：`247-spec-stats-red-and-green.txt`；终版 `247-spec-stats-final-e0963f63.txt`。

### 改后剩下的长帧：都在 GPU 进程里

来源：`c-loader-diag4`、`diag5`。证据：`diag-after-13fc3bba-frames-attribution.txt`、`diag5-auditflow-after-frames-attribution.txt`。

改后过渡屏期间那些 200–330 ms 的帧，主线程只忙 20–90 ms，GPU 主线程忙满整帧，其中 `driver_link_program` 占 140–220 ms。祖先链是 `RendererRasterWorker → RasterDecoderImpl::DoEndRasterCHROMIUM → GrGLProgramBuilder::finalize ← cache_miss`，即 Skia 第一次光栅某类 DOM 内容时现编 GL 程序。有两处：

1. 过渡屏刚出现时的第一次光栅，约 200–220 ms；
2. 243 的 HUD 预热副本（不透明度 0.001）挂上后的第一次光栅，约 250–280 ms。

这两处的编译时机 JS 改不了，只能改「第一次光栅发生在什么时候」，见旁支。

主线程上剩下的 45–75 ms 任务：

- 点击后 `claimSharedLogo` 量几何，加上 `writeListScrollTop`，约 60–70 ms；
- 合成音，约 50–65 ms；
- `measurePlayfield` 读 `offsetLeft`，强制布局，所在任务约 70 ms；
- 菜单 logo 可视化每帧的 `dftAmplitudes`，8–18 ms。

### 模块 C 复查 N1、N2 的核对

做法：用复查自己的 L1 用例（`audit-C-loader.tmp.spec.ts`，取自 `<repo>/.tmp/recheck-2026-11-19/C/method/`），在远端成对跑。

- 改前：`46602882`（= `2c308a56` + 用例）。
- 改后：`<pruned>`（= `beafeea2` + 用例）；`<pruned>`（= `e5247c1a` + 用例）；终版 `74658918`（= `cb8c2ac3` + 用例）。
- 用例两种：L1 开截屏流，L1n 不开。
- 读数脚本 `n12.tmp.mjs.txt`；结果在 `auditC-*.txt`。

**N2：装配期主线程长任务的总时长，与 > 50 ms 的帧数**

| | 长任务数 / 总时长（点击到起播） | 最长单任务 | > 50 ms 帧（全程） | 装配完成（过渡屏 t） | 放行（过渡屏 t） |
|---|---|---|---|---|---|
| 改前 L1n ×6 + ×3 | 14–15 / 2397–3027 ms | 404–516 ms | 15–21 | 3190–3845 | 3789–4398 |
| 改前 L1 ×3 | 6–7 / 692–821 ms | 159–265 ms | 11–15 | 1775–1912 | 2810–2831 |
| `<pruned>` L1n ×3 | 4–5 / 270–376 ms | 85–103 ms | 12–15 | 1196–1437 | 2811–2832 |
| `<pruned>` L1 ×3 | 2–3 / 126–205 ms | 76–92 ms | 7–8 | 1139–1163 | 2821–2829 |
| `<pruned>` L1n ×6 | 3–6 / 209–449 ms | 94–112 ms | 10–16 | 1252–1548 | 2803–2824 |
| 终版 `74658918` L1n ×6 | 3–5 / 253–396 ms | 104–114 ms | 12–16 | 1403–1588 | 2805–2837 |

- 主线程长任务的总时长降到原来的约 1/8–1/6，最长单任务从 160–516 ms 降到 ≤ 114 ms，装配完成提前约 0.2–2.4 s。
- 改前 L1n（冷）的放行比最短停留晚：装配本身就超过了最短停留。改后回到 2811–2832。
- > 50 ms 帧数只少了 1/4–1/2。剩下的是上一节说的 GPU 进程 Skia 编译：它让 rAF 停住，但不占主线程。
- 结论：复查 N2 说的「主线程长任务总时长翻倍」已经不在了。「> 50 ms 帧数」要等 Skia 那两处处理掉才会明显下降。

**N1：卡片已经滑到位，元数据块还没出现**

- 判据：相邻两帧主线程采样之间停了 > 50 ms；停之前元数据 alpha < 0.5，停之后卡片 alpha > 0.05。意思是这段时间里卡片在合成器上照走，元数据冻住。
- 复查原现场 `remote-1` 用同一判据能读出来：lt 381 → 663，元数据 0，卡片 0.67。
- 改前 L1n ×6（`46602882`，`auditC-L1n-x6-base-46602882.txt`）：6 次中 3 次读到，lt 372–413 → 667–747，元数据 0，卡片 0.56–0.83。
- `<pruned>` L1n ×6（`auditC-L1n-x6-final-db154d51.txt`）：命中 1 次（r2：lt 443 → 735，元数据 0，卡片 0.19）。两次采样之间主线程没有长任务（前后最长 61–77 ms），是 GPU 进程停住造成的 rAF 空档。
- 终版 `74658918` L1n ×6（`auditC-L1n-x6-final-e0963f63.txt`）：命中 1 次（r3：lt 419 → 745，元数据 0，卡片 0.29）。这次空档里有一个 76 ms 的主线程任务，叠在 GPU 进程停顿上。
- 截屏流（`<pruned>` L1 ×4，`auditC-L1sc-x4-db154d51.txt`）：4 次都没有倒置，元数据开始出现（lt 508–661）都在卡片之前（lt 713–839）。最后一轮的截屏 `auditC-L1sc-db154d51-*.jpg`：t1252 中间的元数据块已经完整，左右两侧的卡片还没出来；t1369 卡片才滑进来。截屏流对时序有影响，所以它只证明「多数情况下屏幕上是对的」。
- 结论：命中从改前的 3/6 降到 1/6。根因是主线程长任务，已经基本去掉，但没有归零：元数据块的淡入由主线程 rAF 推，两侧卡片是合成器动画。过渡屏 400–800 ms 之间只要主线程或 GPU 进程停 100 ms 以上，就还会错位一次。
- **建议另开一张小票**，把元数据块的出场也挪上合成器动画，做法照 `loaderSideTracks.ts`。官方两者在同一个时钟上（`PlayerLoader.cs` 的 `contentIn`），挪上去就不会再错位。这张票不改动画曲线或时长，只改由谁来推动画。本票没有做，因为它超出了本票的范围。

### 门禁与回归

- `npm run check`：交付版 `5b0aaa6e`（已并入集成分支 `ec63bd0c`）上 rc 0，9902/9902（`check-tail-50101c78.txt`）；`01ee02bf` 上 9900/9900，`ff019af4` 上 9898/9898。
- 本机 `--gpu`（`cb8c2ac3` 的工作树）：`node tools/local/e2e.mjs c-loader 42746 --gpu tests/247-loader-frames.spec.ts tests/126-intro-cold-frames.spec.ts tests/140-perf-round3.spec.ts tests/119-intro-rhythm.spec.ts tests/125-intro-logo-flash.spec.ts`，13/13 绿（`local-e2e-final.txt`）；`tests/16b-loader-footer-stars.spec.ts` 12/12 绿。
- 远端，终版 `cb8c2ac3`（证据 `remote-c-loader-g7-*.txt`）：
  - `g7-247`：247 ×5，10 passed；
  - `g7-intro`：126 ×3 + 140 ×3，15 passed；
  - `g7-reg1`：247、16b ×4、16d、141、213、243、36c，84 passed；
  - `g7-reg2`：124、119、125、248、173、100、154、17f、39i、122，47 passed；
  - `g7-reg3`：22h4、16e、37b、255，57 passed。
- 远端，`ff019af4`（再并入 252，加 ≥ 9 星字色；证据 `remote-c-loader-g8-*.txt`）：
  - `g8-247`：247 ×5，10 passed，最长帧 183–317 ms，≥ 200 ms 的帧 0–2 个（`247-spec-stats-final-a422c1f5.txt`）；
  - `g8-star`：16b-loader-footer-stars ×3，36 passed；
  - `g8-reg`：252、16b-loader-flow、126、140、119、125、141，33 passed。
- 远端，交付版 `01ee02bf`（证据 `remote-c-loader-g9-*.txt`）：
  - `g9-247`：247 ×5，10 passed；
  - `g9-reg`：257、251、243、16b-loader-flow、16b-loader-footer-stars、141、213、119、125、126，48 passed；
  - `g9-140`：140 ×3，12 passed，B 暖档 0，冷档最差 66–89 ms。
- 远端，交付版 `5b0aaa6e`（证据 `remote-c-loader-g10-*.txt`）：
  - `g10-247`：247 ×5，10 passed，最长帧 217–333 ms；
  - `g10-reg`：254、251、177、16b-loader-flow、16b-loader-footer-stars、141、243、119、125、126，46 passed、1 skipped（254 自带的 skip）；
  - `g10-140`：140 ×3，12 passed，B 暖档 0。
  - 254 把 `new AudioContext()` 也挪到了启动期。`5b0aaa6e` 上 126 读到的片头第一帧是 2.75–3.06 s。
- 交付版 `0711f47f`（再并入 262，只动设置页）：check 9902/9902；远端 `c-loader-g11b`（247 + 140 + 253，×3）39 passed（`remote-c-loader-g11b.txt`）。
- 本机 `--gpu`，`01ee02bf`：247、126、140、119、125、16b-loader-footer-stars，第一次 24/25。红的是 140 B 暖档：主菜单出现后约 500 ms 有一个 103 ms 的长任务，门槛是 < 100。
  - 再跑 140 ×3 全绿，暖档最差 65–95 ms（`local-e2e-2361555e.txt`）。
  - 远端暖档 0。这个时段是设置页空闲预挂载，不是程序链接（链接在挂载之前已经做完）。
  - 本机笔记本上这条余量很薄；没有在集成分支上单独复现，所以没法确定是不是 251 / 257 带进来的。
- 远端，早先几版（证据 `remote-*.txt`）：
  - `873d0a3b`：`c-loader-reg1b`（16b ×4、16d、141、213、243、36c）82 passed；`c-loader-reg2b` 32 passed、2 failed（126、140 C，就是上面那次片头回归）。
  - `989e89f5`：`c-loader-reg3`（39i、122、22h4、16e、37b）74 passed。

### impeccable

- `src/screens/Gameplay.svelte`：本票唯一改到的 `.svelte`，只加了两处让出。`detect --json` 为 `[]`（`impeccable-Gameplay.svelte.json.txt`）。
- 中途版本改过 `App.svelte`，终版已还原成集成分支的样子。
- 没有用户可见的版式或动效改动，所以不走截图三轮。

### 受影响的 spec 面

- 所有经过 `main.ts` 启动的 spec：挂载前要等渲染器预建与程序链接，上限 4 s（远端冷浏览器约 1.8 s）。
- 用到游玩 Pixi 应用的：141 池复用、16b / 16d 过渡屏、213 卸载、243 起播帧、36c 帧缓冲、248。
- 等片头出现的 spec（`gotoMainMenuInitial` 之类的 helper）：冷浏览器上片头晚起约 1.8 s，各自的超时（20–30 s）够用。
- 冷启动计帧的：124、126、140、119、125。
- 装了假时钟、等片头的（119、125）：链接必须同步，挂载前不能等计时器或 rAF（见「程序链接放在哪」）。
- 附带一节：`16b-loader-footer-stars`（新用例）、252（选歌页楔形同一规则，当作对照）。
- 以上都在远端清单里。

### 附带：过渡屏星级胶囊 ≥ 9 星的字色（模块复查 B-N4 的过渡屏一侧）

- 问题：`src/screens/loader/PlayerLoader.svelte` 的胶囊字色只按 `starTextBand` 取黑 / 白，≥ 9 星仍是白字。官方 `StarRatingDisplay.cs:162-165` 星形与数字都用 `ForStarDifficultyText`，原值 ≥ 9.0 时在文字谱上取色（`OsuColour.cs:67-76`，位置列 `:50-57`）。
- 改法（`ff019af4`）：照 252 在选歌页楔形上的做法，`starTextCss(stars)` 不为 null 时用 `style:color` 盖过两档的类规则。星形图标是 `currentColor`，一并变。低于 9 星的路径不动。
- 先红：`tests/16b-loader-footer-stars.spec.ts` 新增「≥ 9 星（10.89★）」。期望值在用例里独立算：浏览器解析出的 `--star-text-2`、`--star-text-3` → 线性 RGB 里按 (10.89 − 10.6) / (11.5 − 10.6) 混 → 编回 sRGB，容差 2.5；再与选歌页楔形胶囊的字色比对，容差 1。
  - 本机改前红：读到 `rgb(255, 255, 255)`（`star9-red-local.txt`）。
  - 本机改后整份 12/12 绿（`star9-green-local.txt`）；远端 ×3 36/36 绿（`remote-c-loader-g8-star.txt`）。
- 视觉：DPR 2，三轮，都亲眼看过。证据是 `star9-*.png`。
  - 第一轮：1280×720，入场完成后。截了 8.91 / 9.86 / 10.89 / 12.50 四档的过渡屏胶囊与选歌页楔形。8.91 仍是白字；9.86 琥珀、10.89 珊瑚、12.50 淡紫，与楔形同色，在深紫底上清楚可读。
  - 第二轮：1024×768。
  - 第三轮：入场进行到 700 ms，内容层还在淡入。
  - 三轮里颜色都对，没有看到要改的地方。
- impeccable：`detect --json src/screens/loader/PlayerLoader.svelte` 为 `[]`（`impeccable-PlayerLoader.svelte.json.txt`）。

### 旁支

- **N1 残余 1/6：元数据块的淡入由主线程推，两侧卡片是合成器动画**：详见「模块 C 复查 N1、N2 的核对」。建议另开一张小票，把元数据块的淡入照 `src/screens/loader/loaderSideTracks.ts` 的做法挪上合成器；官方两者在同一个时钟上。

- **过渡屏第一次光栅的 Skia 编译，约 200 ms，在 GPU 进程**：证据是 `diag5-auditflow-after-frames-attribution.txt` 里的 `cache_miss` 链。可以照 140 的 `index.html` 预热环，在启动期把过渡屏用到的图元（圆角卡片、模糊、渐变）各画一次。官方没有对应物（官方不跑在浏览器里）。
- **243 的 HUD 预热副本光栅，约 250–280 ms，在 GPU 进程**：位置 `src/screens/Gameplay.svelte:2929-2941`。这个副本让 HUD 的 Skia 程序在过渡屏期间编好，代价是过渡屏上掉这一帧。可以把它挪到启动期（同上），或挪到过渡屏开头的静止段。
- **开始游玩那一帧 60–70 ms**：`src/screens/SongSelect.svelte` 的 `claimSharedLogo`，其中 `getBoundingClientRect` 强制布局约 21–26 ms，`writeListScrollTop` 约 10 ms。
- **`measurePlayfield` 每次读 `offsetLeft` 都强制布局，约 20 ms**：`src/screens/hud/playfieldFrame.ts`（248 新加）。起播前后各有一个约 70 ms 的任务，这一项占其中 20 ms。
- **菜单 logo 可视化每帧自己做 DFT，8–18 ms**：`src/screens/menu/logoVisualiser.ts:198`，过渡屏上也在跑。官方读的是音轨现成的频谱：`osu.Game/Screens/Menu/LogoVisualisation.cs:153` 的 `CurrentAmplitudes.FrequencyAmplitudes`。
- **启动等待期间是黑屏**：冷浏览器上现在要等约 2.9 s 片头才出来（改前约 1.1 s）。官方的 `Loader` 在等 `ShaderPrecompiler` 期间，200 ms 后在右下角显示 `LoadingSpinner`（`osu.Game/Screens/Loader.cs:75-84`，判据在 `:89-104`）。本仓 `index.html` 没有对应的东西。功能 parity 缺口，建议另开票。
