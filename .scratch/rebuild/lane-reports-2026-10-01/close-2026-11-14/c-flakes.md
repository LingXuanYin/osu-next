# c-flakes：269 → 275 → 279（三条远端偶发红，三条都是测试仪器的问题）

分支 `impl/c-flakes`，基于集成分支 `9ee6b9e0`，交付前并入 `0a249389`。证据在 `c-flakes/`。三张票都只改了 `tests/`，没有动 `src/`。

## 269：`05b-menu-kiai-visualiser.spec.ts:780` 偶发红

### 原因

`waitForLogoSettled` 只数「圆心、直径、透明度连续 8 帧不变」。官方主菜单收起（TopLevel → Initial）时 logo 先原地等 150 ms 才开始缩放（`ButtonSystem.cs:462-475`，本仓 `MainMenu.svelte:94` `LOGO_COLLAPSE_DELAY_MS = 150`，补间经 `logoLayer.ts:217`、`stateTween.delayMs`）。这 150 ms 里 logo 一帧都不变；8 帧在 60 Hz 只要 133 ms，所以 Esc 之后马上去等「停稳」，会在 logo 还停在收起前尺寸（TopLevel，选歌页大小）时放行。读到的 2.41–2.73 px 正是那个尺寸下的条宽（期望 6.37 px 是 Initial 的 405 px 球径）。

本机 rAF 约 32 Hz，8 帧 = 250 ms 盖过了 150 ms，所以本机不会红；远端 60 Hz 才会。`holdLogoMotion` 与 `collapseMainMenu` 不涉及。产品没有错，等待条件有洞。

### 先红

`tests/269-logo-settled-collapse-hold.spec.ts`：冻结交接时钟再按 Esc，把 150 ms 停留期做成确定的；墙钟走 2.5 s、交接时钟不动时 `waitForLogoSettled` 不应放行，推进时钟走完缩放后放行时直径要等于 Initial 的 405.38。旧写法本机红两次（`269/red-local-1-wait600.txt`：放行时直径 87.3，Initial 应为 405.38；`red-local.txt`：冻结时钟下 2.5 s 后就放行在直径 94.37）。

### 改后

`tests/helpers/sharedLogo05e.ts`：`waitForLogoSettled(page, frames = 8, minStableMs = 250)`，「不变」还要在交接时钟（`__owHandoffClock`，缺省 `performance.now()`）上持续 `minStableMs`。250 ms 盖过最长的原地停留 150 ms；用例自己冻结了时钟时，时钟不走就不算停稳，要在冻结时钟上判停稳的传 0（存量 spec 里没有这种调用：冻结后它们用 `readLogoFrame` 逐帧读，不用 `waitForLogoSettled`）。判据（`< 0.001 px`、`< 1e-6`）不动。

### 读数

- 本机：269 spec 1 passed（`269/green-local.txt`）；05b 整份 + 223 + 119 本机 21 passed（`local-e2e-05b-223-119.txt`）。
- 远端 RTX 4090 D：基线 `9ee6b9e0` 单跑 `05b:780` ×30，30 passed（`remote-base30-396af55a.txt`）；也就是单跑复现不了，只有排在前序 spec 之后才红（同票面）。
- 改后 `bd182ad2`：269 spec、05b:780、05b:370、05b:657、05b-main-menu-overlay-gating 三条（用 `waitForLogoSettled` 的），各 ×10，70 passed（`remote-fix10-223442f6.txt`）。
- 会触发问题的顺序：见下面「顺序回归」。

## 275：`223:317` 光栅帧上限 8 没有余量

### 原因（逐帧找第 9 帧）

加了一份临时诊断 spec（`f59cd5bf`，临时分支，已不在 `impl/c-flakes` 上），在 223 的主菜单 → 选歌页那条里按 rAF 逐帧记 `__owLogoFrame`、按钮 / 频谱环 `<svg>` 的变换、`--logo-*` 自定义属性，并把每个非蒙版光栅任务的帧号、毫秒、层 id 全记下（`275/framelog.cjs.txt` 是读法）。

- 事件是固定的几件：交接开始（球、Impact）、频谱环、ripple 圆盘从 0 起跳、交接结束换基准（`SharedLogo.svelte:195` `place()` 的 rebase）、窗口末尾的节拍效果。它们落在时间轴上的位置在不同次读数之间基本不变：按 100 ms 时间格数是 5–6 格。
- 同一批事件落进多少个 trace 帧取决于帧率：光栅任务是异步的，一次变换开始、换基准或节拍重画常常拖到后一两帧才露面，帧越密拆得越开。
- 远端全部 117 次读数（含各段历史回归）里，窗口 ≥ 130 帧（浏览器已暖、满 60 fps）的 14 次光栅帧数是 7 / 8 / 9 = 2 / 7 / 5 次；窗口 50–130 帧（冷启动后第一次，约 40 fps）的 90 次是 4–8，没有 9（`275/raster-frames-all-remote-readings.txt`、`buckets-all-remote-readings.txt`）。「排在 05e、117、134 之后读到 9」就是这个：前面的 spec 把浏览器烘暖，帧率到满 60 fps。
- 所以不是交接多画了一帧，也不是前序 spec 留下的状态；基线自己就读到 8（c-loader2 的单跑 ×10：6 6 5 7 7 7 8 7 5 8）。我没有拿到「第 9 帧是官方行为」的证据，也不需要：上限的单位选错了。

### 改后

主菜单 → 选歌页这条的光栅判据从「有光栅的帧数 ≤ 8」改为「有光栅的 100 ms 时间格数 ≤ 12」（`tests/223-shared-logo-handoff-raster.spec.ts` 的 `RASTER_BUCKET_MS`、`MAX_RASTER_BUCKETS`）。限值依据：正常读数 5–7 格（最多 7）；逐帧诊断的 3 次是 7–8 格；改前逐帧光栅的读数（`c-logo-red3b`，窗口 2.5 s）是 17–18 格。12 比读到的最大值高 4，比逐帧低 5。帧数仍写进注解。

结算页那条仍按帧数、上限 8 不变：70 次读数光栅帧数都是 2–4，不受帧率影响；窗口只有 1 s，逐帧光栅在格数上只占 3 格（见下），格数分不出。

三角形层（`MAX_SHAPE_RASTER_FRAMES`）是 234 的裁定，没有动。

### 拔线

人为改回 223 之前的写法（临时分支 `83407d79`，`place()` 每帧写 `left / top / width / height`）：远端 223 两条都红（`remote-mutant-83407d79*.txt`），但先红在原有的布局判据上（`styleFrames` 68 / 12，上限 3；它排在光栅判据之前，所以格数判据没被执行）。注解里的读数：主菜单光栅 68 帧 / 17 格（> 12，新判据也抓得到），结算页 12 帧 / 3 格（格数分不出，所以结算页保留帧数判据，12 > 8）。

### 顺序回归（上面「顺序回归」一节：最终版 10 轮全绿，基线 5 轮红 4 轮）


## 279：`119-intro-rhythm.spec.ts:132` 在远端时红时绿

### 原因

第一步：把采样器从「`goto` 之后 `evaluate` 起采」改成 `goto` 之前 `addInitScript` 装进页面、`intro-screen` 一出现就采（`c3abc587`）。假设是 `goto` 返回得晚，采样才从片头中途开始。**这个假设被证伪**：改后 ×20 仍红 3 次（`remote-sampler-only-x20-8adf7645.txt`），且 `goto-timing` 注解显示 `goto` 返回（页内 0.6–1.7 s）总是早于片头第一次出现（2.1–3.0 s）。

第二步：给采样器加主线程长任务记录与每次运行的样本文件，远端 ×30（`67ceabae`）。红的几次，片头第一帧的 `el` 是 0，第二帧还是 0，第三帧 `el` 直接是 1350（`diag30-welcome-frames-per-run.txt`）：

```
t=2694 el=0   t=2873 el=0   t=2906 el=1350   t=2924 el=1417 ...
```

即片头时间轴（`data-elapsed`）按真实时钟走，片头挂上之后有 1.0–1.35 s 页面一帧都没画（冷启动：合成器 / GPU 进程在首次着色器编译；`c-boot.md` 写过首访启动期编 80+ 个程序、合计 2–2.6 s），欢迎文字（0–1450 ms，字距从 900 ms 才开始涨）大半没有任何帧可采。30 次里欢迎帧数从 3 到 26 不等，红的 4 次是帧数 3、10（红在「帧数 > 10」）与 13、13（帧数够，红在「字距涨幅 > 3u」，涨幅 2.25）（`diag30-welcome-frames-per-run.txt` 按帧数排序）。读数分布是连续的：3 / 10 / 13 / 13 / 18 / 19 …，所以红不红看这次冷启动堵了多久。`ec6a3537` 全绿、`da6767de`（只改文档）全红是同一个分布的两端，与代码无关。

产品时间轴没有错：el 是按墙钟走的，逐帧对模型的相等判据在所有红的运行里都是通过的。错在两条判据假设了「欢迎段一定有 > 10 帧、字距涨幅 > 3u」，而这是帧能不能出来的函数，不是时间轴的函数。

### 改后

`tests/119-intro-rhythm.spec.ts`：
- 采样器改成 `goto` 之前装进页面（保留：它不再依赖 Playwright 往返，而且能多记一份长任务和首帧时刻）。
- 欢迎段两条判据跟着实际采到的那段时间轴走（同 183 的做法）：帧数要求 = 采到的欢迎段时长 ÷ 本次最大帧间隔（下限 2、上限 11）；字距涨幅要求 = 模型在采到的第一帧与最后一帧之间的涨幅（`< 0.05` 的差），采到的欢迎段一直到 1400 ms 之后且从 900 ms 之前开始时，仍要求涨幅 > 3u。逐帧对模型的相等判据（字距、字号 `< 0.02`）一字不改，采到的每一帧都照样要对上。
- 加了一条「读采样晚于片头开始 1.5 s」的用例（同一套判据）：它在原判据下会红，在新判据下应绿，当作新判据在 goto 之后才读时的对照。

### 拔线

临时分支 `ec3a62bb`：`Intro.svelte:163` 字距冻在 5。远端 2 次都红，红在逐帧对模型的相等判据（`el=999.9 字距，差 0.84`、`el=1066.7，差 1.41`），说明放宽的两条没有放走「字距不涨」（`remote-mutant-ec3a62bb.txt`）。

### 读数

- 先红 `5e330caa`（只加晚读用例）：×3 两条，5 failed 1 passed（`remote-red-d41d9233.txt`）。
- 终版 `b770141c` ×20 两条各 20 次，40 passed（`remote-final-x20-f82dc516.txt`）。
- 本机：119 两条 passed。

## 顺序回归（最终提交 `1b6b0830`，已并入集成分支 `0a249389`）
清单：05e → 117 → 134 → 05b 整份 → 223 整份 → 269，按整份清单循环 ×5，两轮同时跑（合计 ×10）：`c-flakes-order-fin1` 230 passed，`c-flakes-order-fin2` 230 passed，0 failed（`remote-order-x5-final-a/b-ed4a4da6.txt`）。其中 05b:780、223:317、269 每个都跑了 10 遍。更早的 `753a811c` 同顺序 ×3（不含 269）135 passed（`269/remote-order-x3-be598f47.txt`）。

基线对照（`9ee6b9e0`，同样顺序 ×5，无 269 spec）：221 passed，4 failed，全部是 223:317，5 轮里红 4 轮，光栅帧数读到 12 / 9 / 11 / 9，窗口 142–147 帧（满 60 fps）（`remote-order-x5-baseline-396af55a.txt`）。这一轮 05b:780 没红（它在票面里也是偶发），所以 269 的「顺序下 ×10 全绿」本身没有基线红可对照，269 的先红靠冻结交接时钟的确定性用例。


## 其他

- `npm run check` 退出 0（末尾 20 行 `check-tail.txt`）。
- impeccable：没有改 `.svelte` / CSS，不适用。
- 本机 e2e：`node tools/local/e2e.mjs c-flakes 42810 --gpu --trace off tests/269-logo-settled-collapse-hold.spec.ts`，1 passed；`--no-build` 跑 05b + 223 + 119:271 + 119:276，21 passed（dist 是并入集成分支之前构建的，测试文件是并入之后的；只改了 tests/，不受影响）。
- 临时分支 `tmp/c-flakes-diag`（f59cd5bf）、`tmp/c-flakes-223-mut`（83407d79）、`tmp/c-flakes-119-mut`（ec3a62bb）只留作证据来源，可删。

## 旁支

- 远端冷启动时片头挂上之后偶发 1.0–1.35 s 不出帧（`279/diag30-welcome-frames-per-run.txt`，30 次里 4 次欢迎段不足 10 帧）：是玩家首访真会看到的片头卡顿，与 c-boot（260）的启动期着色器编译同源。260 的预编只在「第一次打开本构建」时跑，而 e2e 预置了回访记录所以不跑，但远端仍读到这段停顿，说明 e2e 的「回访」档在远端的 GPU 程序缓存仍是冷的（无痕浏览器）。要不要为远端冷启动造一个暖档，或把这段 1.3 s 的原因再查一次，归 leader 裁定。
