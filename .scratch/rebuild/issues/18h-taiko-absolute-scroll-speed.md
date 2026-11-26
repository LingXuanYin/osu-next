# 18h：taiko 的屏上滚速照官方 `Multiplier / timeRange`（现在对第一个物件归一化）（追加票）

**Status:** done

**阻塞**：**18e**（同改 `src/modes/taiko/TaikoPlayfieldRenderer.ts`；18g、25e 也改这个文件，几张票串行）。**性质**：数值 parity（屏上滚速、HD 的 preempt、出场时刻）。**起因**：leader 2026-10-19 复核 18f 时，在 18f spec 的头注释里读到「base 是第一个物件的滚速」，回官方与本仓源码核实，DEBTS **D258**。

## 现象

- **本仓**（18 号票 `6af6f4e` 起就是这样）：
  - `TaikoPlayfieldRenderer.ts:663` 把第一个物件的 `scrollPxPerMs` 记作基准，`:669` 的 `screenPxPerOsuPxMs = trackWidth / (基准 × timeRangeMs)`。第一个物件走完轨道恒用 `timeRangeMs`（1280×720 下 4952 ms），和它的 SV、拍长、SliderMultiplier 都无关；其余物件按它们和第一个物件的滚速之比走。
  - HD 的淡出起点与出场余量用同一个基准（`taikoPreempt.ts:24-29`、`:55-56`），Single Tap 判断下一个未判物件在不在场时也用它（渲染器 `:67-74`）。
  - `convert.ts` 的 `scrollPxPerMsAt` 头注释把「渲染只读滚速之比，绝对标度不影响任何输出」写成了前提；`src/mods/visibility.ts:109` 与 22h 票面「裁定」第 5 条把 preempt 记作「本仓绘制几何上的对应（推断）」。
- **官方**（leader 回源核过，`pinned-b11b274d`）：
  - 屏上位置 `PositionAt = (time − currentTime) / timeRange × Multiplier × scrollLength`（`OverlappingScrollAlgorithm.cs:36-37`）。
  - `Multiplier = Velocity × ScrollSpeed × BaseBeatLength / BeatLength`（`MultiplierControlPoint.cs:24`），`Velocity = Beatmap.Difficulty.SliderMultiplier`（`DrawableScrollingRuleset.cs:144`）。taiko 转谱不改 SliderMultiplier，`VELOCITY_MULTIPLIER` 只用在鼓卷长度与计分距离上（`TaikoBeatmapConverter.cs:189`、`:201`）。taiko 的 `BaseBeatLength` 是 1000。
  - `timeRange` 只随宽高比（`TaikoPlayfieldAdjustmentContainer.cs:62-90`；Overlapping 下 `DrawableTaikoRuleset.cs:85-92` 的 multiplier 是 1，那里的注释说滚速本来就是「BPM × base SV multiplier」）；taiko 不许用户调滚速（`:44`）。
  - HD：`preempt = TimeRange / Multiplier`（`TaikoModHidden.cs:51`）。
  - HR / EZ 改 SliderMultiplier：HR 乘 `1.4 × 4/3`（`TaikoModHardRock.cs:20`、`:27`），EZ 乘 0.8（`TaikoModEasy.cs:17`、`:24`），所以官方开 HR 后物件滚得快 1.87 倍。
- **差多少**：本仓的 `scrollPxPerMs`（18f 之后 = `SM × 100 × SV / 拍长`）乘 10，正好是官方的 Multiplier。归一化让本仓比官方慢「第一个物件的 Multiplier」倍。
  - **直接读数**：18f 夹具（SM 1.4、拍长 500、首物件 SV 0.5）在 1280×720 下，首物件的屏上速度是 0.21 px/ms（[leader 复核读数](../lane-reports-2026-10-01/18f-evidence/seg2/leader-recheck/t9000/readings-t9000.json)：Δt 1000 ms，距离 210 px）。按官方公式，Multiplier 1.4，应为 1.4 × 1040 / 4952 = 0.294 px/ms。
  - **推算**：SM 1.4、180 BPM、SV 1 的常见谱面，官方约 1.18 s 走完轨道，本仓 4.95 s，慢约 4.2 倍。
  - **推断（读码，未复现）**：HR / EZ 让所有物件的 `scrollPxPerMs` 同乘一个系数，基准也同乘，屏上滚速不变。

## 要做的

1. **先复现**：用自造谱面（纯 ASCII），同一时刻读 `window.__owVisibility()` 里物件的屏上 x。(a) 两张只差 BPM 的谱（如 120 与 240），屏上速度之比应为 2；(b) 同一张谱开 HR 与不开，之比应为 `1.4 × 4/3`。现状下 (a)(b) 应该都是 1，读数写进报告。
2. **改基准**：屏上速度 = `Multiplier_i × trackWidth / timeRangeMs`，去掉对第一个物件的依赖。`Multiplier_i = scrollPxPerMs_i × 10`：可以把 10 写成具名常量并注明出处（官方 `BaseBeatLength` 1000 对本仓的 100），也可以由 ruleset 直接给出 Multiplier。
   - `taikoPreempt.ts` 的 preempt 换成官方的 `timeRangeMs / Multiplier_i`（`TaikoModHidden.cs:51`），出场余量照 `GetDisplayStartTime`（`OverlappingScrollAlgorithm.cs:21-26`）跟着缩放；鼓卷长度、小节线用同一标度。
   - 把「只读比值」写成前提的三处一并改掉：`convert.ts` 的头注释、`visibility.ts:109`、18f spec 的头注释。22h 票面「裁定」第 5 条由本票取代（22h 票面末尾已注）。
3. **单测**：`taikoPreempt` 与屏上标度的期望值，在测试里由官方公式算出；拔线（恢复第一物件基准）必须红。
4. **端到端**：第 1 条的 (a)(b) 两个比值对照官方公式（不心算）；再读一个绝对值：1280×720 下首物件的屏上速度应为 `Multiplier × 1040 / 4952`，容差先用已知量校准再定。拔线必须红。
5. **回归**：全部 taiko spec 逐文件记通过数（18c、18d、18f、22h2、22h4-*、39d-taiko-*、24b、22c、gameplay-*，以及 grep 出来的其余 taiko spec）。物件出现得更晚、在场窗口更短，凡是按出现时刻或在场窗口写死数值的断言都会变：逐条写「原值 → 新值 + 理由」，判定的性质不放宽。
6. **视觉循环三轮**：用一张有真实感的自造谱（BPM 180、SM 1.4、SV 1），先按官方公式写下屏上同时能看到几拍（约 3.5 拍）和音符间距，再截图看。

## 验收

1–6 条全过；`npm run check` 退出 0。档位 sonnet xhigh（渲染标度与多份 spec 的期望值一起动）；开浏览器的部分排进浏览器通道。

## 派发（2026-10-27，leader）

- 第一阶段派出，不开浏览器：工作树 `.claude/worktrees/18h`，起点是带这份 brief 的集成分支提交（派发消息里写明），[brief](../lane-reports-2026-10-01/18h-evidence/brief.md)。
- **档位改用 haiku max**：上面「验收」写的 sonnet xhigh 早于所有者 2026-10-19 的成本要求（派出去的活默认用最便宜的档，没过验收再升档）。核心改动是把基准从「第一个物件」换成常数 0.1（官方 `BaseBeatLength` 1000 对本仓的 100），单测期望值由官方公式算。没过验收再升 sonnet xhigh，并写明没过在哪。
- 派发前 leader 回源复核了三处要写进单测的官方值（`pinned-b11b274d`）：HR 的 `slider_multiplier = 1.4 * 4 / 3`（`TaikoModHardRock.cs:20`、`:27`）；HD 的 `preempt = TimeRange / Multiplier`（`TaikoModHidden.cs:51`）；`BaseBeatLength` 缺省 1000（`MultiplierControlPoint.cs:30`、`TimingControlPoint.cs:60`），taiko 不覆写 `RelativeScaleBeatLengths`（`DrawableScrollingRuleset.cs:80`）。

## 第一阶段审查（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/18h-evidence/seg1-report.md)原样落盘，证据在 [seg1/](../lane-reports-2026-10-01/18h-evidence/seg1/)：逐文件单测读数、探针脚本、实现方的拔线摘要、leader 的复核（`leader/`）。两份全量单测日志各约 600 KB，只留末尾。代码由 leader 按路径提交在 `lane/18h`（`a0854dc`）。

**leader 复核**
- 直接：在工作树里逐文件重跑单测：`TaikoPlayfieldRenderer.scale` 7/7、`taikoPreempt` 13/13、`convert.scrollSpeed` 6/6。
- 直接：单测层拔线 leader 自己重做了一遍。副本 `.tmp/18h-ldrm1-mut` 里把 `TaikoPlayfieldRenderer.ts`、`taikoPreempt.ts` 换回 `HEAD`，`convert.ts` 与工作树相同。`scale` 7 条红 5 条：18f 夹具的绝对速度、BPM 之比、HR 之比、HD 的 preempt、鼓卷头的速度。不红的两条本来就不该红：一条是手算前提（timeRange 4952.38、轨道宽 1040），一条是 Multiplier 1 的物件，新旧两式在这一点相同。原始输出在 `seg1/leader/m1-scale.txt`。实现方的 `mutation-m1-unit.txt` 是手写摘要，不是运行输出。
- 间接（读 diff）：
  - 渲染器删掉了 `baseScrollPxPerMs`，`screenPxPerOsuPxMs = trackWidth / (0.1 × timeRange)`。屏上位置 `x = hitTargetX + Δt × s_i × screenPxPerOsuPxMs = hitTargetX + Δt × Multiplier_i × trackWidth / timeRange`，就是官方的 `OverlappingScrollAlgorithm.PositionAt`。鼓卷首尾、swell 用同一个量。
  - `taikoObjectPreemptMs = timeRange / (s_i / 0.1)`，与 `TaikoModHidden.cs:51` 逐字对应。出场时刻、Single Tap 的在场判断都走这一个函数。
  - 本仓 taiko 不画小节线：`TaikoPlayfieldRenderer.ts` 里没有，DEBTS D135 已记，18b 承接。票面「小节线用同一标度」这次没有东西可改。官方小节线 `BarLine : TaikoHitObject`，进 `BarLinePlayfield`（`TaikoPlayfield.cs:131`、`:226-227`），与物件同一套滚动。登记 **D294 → 18b**。
- 视觉预期（报告第 5 节），leader 复算：BPM 180、SM 1.4、SV 1 → Multiplier 4.2，速度 4.2 × 1040 / 4952.38 = 0.882 px/ms，音符间距 294 px，同时可见 3.54 拍。

**裁定**
1. **常数基准与 preempt：接受。** 单测夹具的滚速按绝对标度换算（0.35 → 0.1 等），也接受。
2. **(b) HR 的端到端不能留 `test.fixme`。** 实现方说「仓库里没有选 mod 的 helper」，这不成立：`tests/helpers/visibility22h4.ts:34` 的 `startWithMods(page, osz, fixtureName, chips)` 就是真实入口（导入、开 mod 面板点芯片、关面板、开局），22h4 的几份 spec 在用。修复轮改用它。
   - 先跑不开 mod 的一局，再跑开 HR 的一局。两局开局前都用 `activeChips(page)` 断言选中的集合，分别是 `[]` 与 `['HR']`。
   - 22m 并入后，选中的 mod 会跨局保留。这样写，在 22m 并入前后都成立。
3. **容差的「校准」不算数，第二阶段补做。** 头注释写「已知量 = 官方公式本身」，这是拿被测的公式校准它自己。第二阶段这样校准：
   - 在 `18h-m0` 副本（修复前）上跑 (c)。旧式下首物件的屏上速度在解析上就是 `trackWidth / timeRange` = 1040 / 4952.38 = 0.2100 px/ms，与 Multiplier 无关。这是同一条测量路径上的已知量，读数与它的残差就是仪器误差。
   - 在工作树上 `--repeat-each 3`，逐次读 (a)(b)(c) 的残差（annotations 或 `saveJson` 的文件）。
   - 容差要盖住这两处实测的残差，同时小于新旧两式之差的一半（(c) 是 0.588 对 0.210 px/ms）。读数与取值写进报告与头注释。
   - 另外：`measuredSpeed` 的 Δt 取的是两帧钩子回报的 `trackTimeMs` 之差，seek 落点的误差已经不在里面。现在的 `SPEED_TOL_PX_PER_MS` 再加一项 seek 落点，是重复计入，最后以实测为准。
4. **回归清单。** 报告只给了 grep 命令，没有列全，leader 补上：`grep -il taiko tests/*.spec.ts` 共 29 个，含本票的新 spec。另查了经 taiko 夹具 helper（`visibility22h*`、`hitch19c*`、`skin39d`）引入的 spec，多出来的只有 `39d-mania-legacy-texture-sizes`，它只跑 mania，不列入。清单在 `seg1/leader/taiko-specs.txt`。

**修复轮（不开浏览器）**
- a. 照裁定 2 改 (b)：用 `startWithMods`，去掉 `test.fixme`。
- b. 头注释与 `SPEED_TOL_PX_PER_MS` 旁边的注释，改成裁定 3 的校准计划。容差的数值留到第二阶段定。
- c. 检查链退出码 0。改过的 spec 只过 `tsc -p tsconfig.tests.json`，不跑。
- d. 以后拔线的证据存 `node --test` 的运行原文，不存手写摘要。

## 修复轮审查（2026-10-27，leader）

只改了 `tests/18h-taiko-absolute-scroll-speed.spec.ts`，由 leader 按路径提交在 `lane/18h`（`074bd08`）。实现方报告：检查链退出 0，全量单测 4118 过、1 todo。那条 todo 是 D277，它的分支还没并进 20e。

- **a、b、d 照做。** (b) 去掉了 `test.fixme`，比值的期望值是 `1.4 × 4/3`，出处 `TaikoModHardRock.cs:20`、`:27`。容差注释改成裁定 3 的计划，数值标为占位。
- **与裁定的两处偏差，leader 核过，接受：**
  1. 选中的芯片在关面板之前读，不在开局前读。mod 面板是 `{#if footerPanel === 'mods'}` 挂载的（`SongSelect.svelte:3241`，`lane/18h` 上的行号），关上以后芯片不在 DOM 里，再读会得到空集。
  2. 两局之间用 `gotoSongSelect` 回选歌页，不经暂停菜单退出。`pauseOnce` 用样式表把暂停菜单藏起来（`tests/helpers/catch19f-page.ts:47`），退出按钮点不到。`gotoSongSelect` 会重新 `page.goto('/')`；它装的加载时钟有防重入（`navigation.ts:40`、`:44`），39c、`shell-toolbar-jukebox` 也在一个用例里调用多次。
- 实现方顺带查出：(a) 原来在暂停的游玩屏上直接导入第二张谱，那时选歌页不可见，这条用例原样跑不通。现在也加了 `gotoSongSelect`。
- 第二阶段排在浏览器通道里（README），要做的是第一阶段审查「裁定」3 的校准、票面第 1、4、5、6 条，以及端到端拔线。

## 第二阶段审查（2026-10-28，leader）

[报告](../lane-reports-2026-10-01/18h-evidence/seg2-report.md)原样落盘。证据在 [seg2/](../lane-reports-2026-10-01/18h-evidence/seg2/)，从工作树 `.tmp/18h/evidence/seg2/` 原样拷入；被忽略的 `.log`、`.tmp.mjs` 加了 `.txt` 后缀。<agent-pool> 于 2026-10-27T21:33:31Z 崩溃，那时实现方已经跑完、正要交报告；接上后没有再跑测试。spec 的改动由 leader 按路径提交在 `lane/18h`（`25fc2bd`）。

**leader 复核**
- 直接（读运行 JSON 的 annotations）：
  - 修复前的副本（`m0-baseline-v2.json`）：3 条全红。(c) 读到 0.2099999964 px/ms，解析值 0.21，残差 3.6e-9；(a)(b) 的比值都是 1。
  - 修复后（`work-repeat3-final.json`）：×3 共 9 次全绿。(c) 读到 0.58799998998642，官方 0.5879999899864198；(a) 比值 2；(b) 读到 1.8666666666666656，官方 1.8666666666666665。
- 直接（回归 28 个 spec，逐文件计数见 `reg/summary.txt` 与改后重跑的 `reg/*-v*.json`）：
  - 首轮：18d 红 4 条，22h4-hd-alpha 红 2 条，其余 26 个绿。
  - 改后：18d 5/5（`-v4`，跑在最后一次改 18d 之后），22h4-hd-alpha 8/8，18c 3/3，22h2 1/1。
  - 每次的 LUID 都非空，`.tmp/local-gpu-adapter.json` 记的是 `0,86649`。
- 直接：三张截图 leader 亲眼看过。第 1 帧（T=6000）四个音符的中心在 240、534、828、1122，间距 294 px，与预期一致：Multiplier 4.2、0.882 px/ms、间距 294 px、同屏 3.54 拍。第 2、3 帧的间距相同。
- 间接（读 diff）：
  - 22h4-hd-alpha：读数时刻原来写死在 9000、11000、17200，现在由 `preempt = timeRange / 2.8` 推出。alpha 的期望公式和容差没动。nomod 对照用同一组时刻：c 时刻 HD 下 alpha 为 0.8，所以对照有判别力。
  - 18d：期望值改由 `officialMultiplier(sv)` 算（`MultiplierControlPoint.cs:24`）。首轮红的读数（右缘 578.53、出场 t=4072）正好等于新公式的预测，旧期望用的是旧标度。
  - 18d 的 HD 用例：前提门槛从 300 ms 改成 40 ms。出场与淡出起点之差 = preempt × 余量 / 轨道宽，SV 1 下为 159.7 ms。门槛 40 ms 时，中点采样离两端都至少 20 ms。如果淡出从出场就开始，中点的 alpha 至多 0.97，在 1e-6 的容差下照样红。
  - 18c、22h2 只改了注释。
  - 18h spec 的 (a)(b) 改为先按标题选中再开局，并断言详情面板的标题。原因见裁定 6。

**裁定**
1. **校准与容差：接受。** 1e-6 盖住两处实测残差，其中最大的是 3.6e-9；它也远小于新旧两式之差的一半（(c) 为 0.189 px/ms）。读数取自钩子里的 Pixi 位置与 `trackTimeMs`，与 GPU 无关。
2. **22h4-hd-alpha、18c、22h2 的改动：接受。**
3. **18d「带尾盖」那条把长鼓卷缩到 1200 ms：接受。** 这改的是夹具输入，字面上超出了 brief「只改期望值与注释」。理由是 2000 ms 的鼓卷在官方标度下尾心落在 x=1416，而画布只有 1280 宽，尾盖本来就在屏外看不见。测的性质没变：尾盖的左缘 = 主体的右缘 = 结束时刻。
4. **18d「缺尾盖」那条的像素负对照是空转的，修复轮 2 补上**（实现方自己查出的 (A)）。扫描区间是 [1418, 1279]，一个像素也没看，`toBeNull()` 白白通过。
   - 夹具同样改成 336。
   - 两条 D226 用例都在扫描之前加前提断言：扫描区间整个在画布内，否则红。
5. **18d HD 用例的两处旧注释，修复轮 2 改掉**：`appearAt`、`fadeStart` 旁边的 `≈ 8101.2`、`≈ 8547.6` 是旧标度的值。
6. **导入不切换选中：产品与官方一致。** 官方只在玩家点了导入完成的通知时才跳过去（`RealmArchiveModelImporter.cs:181-189`）。
   - 这暴露的是测试 helper 的隐患：`importOszAndStart`（`tests/helpers/catch19f-page.ts:24-33`）导入后直接点列表里的第一个开始入口。同一个用例里第二次导入之后，它开局开的是先前那张。
   - 哪些 spec 受影响，leader 另派了只读审计（[brief](../audits/2026-10-28-import-selection-brief.md)），结果另行登记。
7. **视觉循环第 3 帧里漏判音符的残影：不在本票范围，登记 D298 → 18b。** 本仓从物件时刻起淡出 260 ms，官方从判定时刻起 `FadeOut(100)`。

**修复轮 2（开浏览器，范围小）**：照裁定 4、5 改 18d，只跑 18d 这一份 spec，读 JSON 计数。[brief](../lane-reports-2026-10-01/18h-evidence/fix2-brief.md)。过了就关票。

## 修复轮 2 审查与关票（2026-10-28，leader）

[报告](../lane-reports-2026-10-01/18h-evidence/fix2-report.md)原样落盘，证据在 [fix2/](../lane-reports-2026-10-01/18h-evidence/fix2/)。只改了 `tests/18d-taiko-drumroll-entry.spec.ts`，由 leader 按路径提交在 `lane/18h`（`4767506`）。

**leader 复核**
- 直接（读运行 JSON）：18d 5/5（`fix2/18d-run.json`），LUID `0,86649`。
- 间接（读 diff）：
  - 两条 D226 用例加了前提断言，每条断言的区间与紧随其后的 `scanRow`、`scanCol` 调用逐个相同。纵向那条比的是画布高，接受。
  - 「缺尾盖」的负对照区间现在是 [947.6, 1030.13]，画布宽 1280。同一位置上，「带尾盖」那条的尾盖行扫到了 [946, 989]，说明颜色判据在这个位置认得出尾盖色，所以负对照读到 null 是有意义的。
  - `:638` 那句「旧值 446 ms 是 Multiplier 1 算的」是在解释门槛为什么改，不是还在用旧值，保留。
- 直接：`--no-build` 跑的产物与源码一致。`git diff <pruned> HEAD -- src tools` 为空：并入的集成分支提交只动了文档。

**关票**
- 票面 1–6 条：
  - 1 复现、4 端到端：修复前的副本上三条全红，修复后 ×3 全绿（第二阶段审查）。
  - 2 改基准、3 单测与拔线：第一阶段审查。
  - 5 回归：28 个 taiko spec 全绿（第二阶段审查）；18d 在修复轮 2 之后 5/5。
  - 6 视觉循环：三帧（第二阶段审查）。
  - 本仓不画小节线（D135 → 18b），小节线要用的标度由 D294 交给 18b。
- 检查链：第二阶段 CHAIN-EXIT=0（单测 4150 过）。修复轮 2 只改了 spec，`tsc -p tsconfig.tests.json` 退出 0。并入之后，leader 在集成分支上另跑了一遍（`leader-2026-10-28` 的 `chain-f36e22a.txt`，结果记在 README）。
- 核销 D258。本票登记的 D294、D298 归 18b；D299 归 32c。
- `lane/18h` 已并入集成分支（`17bb1b5`）。`TaikoPlayfieldRenderer.ts` 的归属放开：18g、39j、25e 原来排在本票之后，这一层先后解除；它们之间仍然同改这个文件，要串行。18b 仍阻塞于 32c。
