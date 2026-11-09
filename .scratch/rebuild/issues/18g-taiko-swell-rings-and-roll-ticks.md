# 18g：taiko 摇铃的目标环与扩张环、鼓卷上的 tick（追加票）

**Status:** done

**阻塞**：18e（同一个文件 `src/modes/taiko/TaikoPlayfieldRenderer.ts`，串行）。与 18b（D240 鼓卷颜色）同改这个文件，谁先开工另一张等它入库。**性质**：功能与观感 parity。**起因**：18e 第一段实现方「没做的」第 4 条，leader 2026-10-19 回源核实，DEBTS **D245**、**D246**。

## 现象与官方（leader 已核，`pinned-b11b274d`）

- **摇铃**（D245，spec 故事 505）：本仓是一个自绘的进度环加图标，18e 起本体缩到 `DEFAULT_SIZE`。官方 Argon 摇铃 `ArgonSwell : DefaultSwell` 有三层：
  - 本体（与打击音符同尺寸）；
  - 目标环：到达判定位置后 `Delay(100).ScaleTo(5, 400, Easing.OutQuint)`（`DefaultSwell.cs:25`、`:164-166`），粗细两层边框 1.4 / 1（`:23-24`），边框色 `YellowDark.Opacity(0.25)`（`:119`）；
  - 扩张环：颜色 `YellowLight`（`:118`）；每次命中 alpha 增加 `clamp(completion / 16, 0.1, 0.6)`（`:136`），每帧尺度按 `DampContinuously` 趋向 `1 + min(4, 4 · completion · 1.3)`（半衰期 35，`:147-148`），alpha 趋向 `completion / 16`（半衰期 250，`:149`）；`completion = numHits / RequiredHits`；
  - 判定后本体 `FadeOut(300, OutQuad)`、`ScaleTo(1.4, 300)`，中心圆同时淡出（`:169-175`）。
- **鼓卷 tick**（D246，spec 故事 62 的 HD 后半句）：本仓不画。官方每个 tick 是 `DrawableDrumRollTick`，尺寸 `DEFAULT_SIZE`（强鼓卷 `DEFAULT_STRONG_SIZE`，`DrawableDrumRollTick.cs:51`），Argon 外观 `ArgonTickPiece`（`tick_size = ICON_SIZE / DEFAULT_SIZE`，`ArgonTickPiece.cs:23-30`，`ICON_SIZE = 20 / 70`，`ArgonCirclePiece.cs:20`）；命中时 `ScaleTo(1.4, 200, OutQuint)` 并 `FadeOut(200, OutQuint)`（`DrawableDrumRollTick.cs:77-83`）。HD 下 tick 与 don/kat 一样淡出（22h 的 taiko HD 规则）。

## 要做的

1. 开工时把 `DefaultSwell`、`ArgonSwell`、`ArgonTickPiece`、`DrawableDrumRollTick`、`DrawableSwell` 读全（层序、颜色、阻尼函数的定义 `Interpolation.DampContinuously`），写成规则表，每行带 `file:line`。
2. 摇铃三层照表实现；阻尼按游玩时间的帧间增量算（与 22h-4 的光斑跟随同一做法，暂停时不走）。
3. 鼓卷 tick 照表实现：池化，与鼓卷同生命周期；命中变换读判定结果；HD 下的淡出接 22h 的现有规则。
4. 钩子 `window.__owVisibility()` 补摇铃两环的尺度 / alpha 与 tick 的位置 / alpha（只增不改既有字段）。

## 验收

1. 端到端：摇铃到达判定位置 100 ms 后目标环开始放大，500 ms 时尺度为 5；连打过程中扩张环尺度随完成度单调增、不超过 5；判定后本体 300 ms 内淡出。鼓卷 tick 的间距与 ruleset 的 tick 时刻一致，命中的 tick 200 ms 内放大到 1.4 并淡出；HD 下 tick 照 22h 的规则淡出。每条一根拔线，必须红。
2. 视觉循环三轮（摇铃连打中、完成瞬间；长鼓卷带 tick；HD 下的鼓卷）。
3. 回归：`18c`、`18d`、`18e`、两个 39d、`22h2`、22h-4 的 taiko HD 用例、`gameplay-four-modes`，逐文件记通过数；`npm run check` 退出 0。

档位 sonnet xhigh；开浏览器，排进浏览器通道。关票时核销 D245、D246。

## 派发（2026-10-28，leader）

- 第一阶段派出，不开浏览器：工作树 `.claude/worktrees/18g`（分支 `lane/18g`），起点是带这份 brief 的集成分支提交（派发消息里写明），[brief](../lane-reports-2026-10-01/18g-evidence/seg1-brief.md)。第二阶段开浏览器：跑新 spec、端到端拔线、视觉循环、回归。
- 档位 haiku max，不照上面写的 sonnet xhigh：所有者 2026-10-19 要求派出去的活先用最便宜的档，审查不过再升档。17d、20f 也是这样派的。
- 与 17d 修复轮、21b-1 b1 段同时进行，文件不重叠：本票改 `TaikoPlayfieldRenderer.ts` 与 `visibilityHook.ts`；17d 改 `OsuRuleset.ts`；21b-1 改 `GameplayMenu.svelte`、`Gameplay.svelte`。
- 阻尼直接用 `src/engine/clockInterpolation.ts` 的 `dampContinuously`（已逐字对应官方 `Interpolation.DampContinuously`），不另写一份。
- 同改 `TaikoPlayfieldRenderer.ts` 的 39j、25e、18b 排在本票入库之后。

## 第一阶段审查（2026-10-28，leader）

[报告](../lane-reports-2026-10-01/18g-evidence/seg1-report.md)原样落盘，证据在 [seg1/](../lane-reports-2026-10-01/18g-evidence/seg1/)：逐文件的单测原文、拔线的改法与运行原文、检查链。代码与新 spec 由 leader 按路径提交在 `lane/18g`（`e1f77b5`）。

**leader 复核**
- 直接：在工作树里逐文件重跑单测（`seg1/leader/`）：`swellRings` 30/30、`drumRollTick` 6/6、`TaikoPlayfieldRenderer.swellRings` 5/5、`TaikoPlayfieldRenderer.drumRollTicks` 8/8，旁边的 `drumRoll` 19/19、`size` 31/31。
- 直接（读运行原文）：
  - m1（半衰期 35 改 70）：两个文件各红 1；
  - m2（去掉 100 ms 延迟）：红 2、红 1；
  - m3（去掉命中变换）：纯函数那份红 3，渲染器那份全绿。渲染器还没接命中变换，见裁定 2。
- 回源（`pinned-b11b274d`）：
  - `DefaultSwell.cs:131-150`：命中时加 alpha；每帧阻尼扩张环的尺度、alpha，**以及中心圆的旋转**。
  - `DefaultSwell.cs:152-176`：目标环的时间线、判定后本体淡出放大。
  - `ArgonSwell.cs:11-18` 只换中心圆；`ArgonSwellCirclePiece.cs:13-32`：继承 `ArgonCirclePiece`，强调色是竖直渐变 (240, 201, 0) → (167, 139, 0)，图标是 `FontAwesome.Solid.Asterisk`，大小 `ICON_SIZE`，缩放 (0.8, 1)。
  - `DrawableDrumRollTick.cs:51`（尺寸）、`:54-67`（判定）、`:77-86`（只有命中分支：`ScaleTo(1.4, 200, OutQuint)`、`FadeOut(200, OutQuint)`）。
  - `ArgonTickPiece.cs:21-66`：第一个 tick 画实心圆，其余是 `FontAwesome.Solid.AngleLeft`，缩放 (0.8, 1)。
  - `TaikoModHidden.cs:45-70`：tick 与打击音符从 `StartTime − preempt` 起淡出，时长 `0.375 × preempt`。判完之后生命期止于 `HitStateUpdateTime + 30`。

**裁定**
1. **两环、本体淡出放大、tick 的位置与尺寸、未命中隐藏、HD 淡出、钩子：接受。** 实现方的推断 4、5、6、9 接受。
   - 4：失败的摇铃以 endTime 为判定时刻，与官方最多差一帧。
   - 5：阻尼用游玩时间的帧间增量，与官方的 `Time.Elapsed` 等价；暂停时增量为 0；倒回、跳转直接到目标。
   - 6：可见的结束时刻由本体的 300 ms 决定。
   - 9：每次命中加的 alpha 恒为 0.1，是公式的下限。
2. **命中的 tick 没有判定时刻（阻塞 1）：放开 `TaikoRuleset.ts`，在修复轮做。**
   - `TaikoDrumRollTickState` 加判定时刻，判定处写入，倒回时照这份文件现有的做法清掉。
   - 渲染器接上 `tickHitTransform`，渲染器那份单测的 m3 要红。
   - 现在没有别的票在改 `TaikoRuleset.ts`。
3. **摇铃的中心圆照官方 Argon 做，并进本票。**
   - `DefaultSwell` 的本体有三个子层：扩张环、目标环、中心圆，本票「三层」说的就是它们。本仓自绘的进度弧，官方没有对应的东西，去掉。
   - 中心圆：照官方 `ArgonCirclePiece` 的画法，强调色用摇铃的竖直渐变，中间画星号图标。
   - 中心圆每帧阻尼旋转，趋向 `completion × Duration / 8` 度，半衰期 500（`DefaultSwell.cs:145-146`）。
4. **tick 与星号的字形用 Font Awesome 的原 path（阻塞 3）。**
   - 46f 已定：图标用 Font Awesome Free 5.15.4 的 path，随源码入库（`src/shell/icons.ts` 头注释）。
   - `angle-left` 与 `asterisk` 照同样的出处逐字抄进 `icons.ts`，渲染器从那里取。折线的近似不再用。
5. **HD 下命中的 tick（推断 7、8）**：照官方，tick 在它的时刻之前已经淡到 0（淡出止于 `time − 0.625 × preempt`），命中之后的放大淡出是从 0 开始的，看不见。端到端 T8 断言：命中之后 alpha 始终为 0。
6. **第二阶段的回归清单：接受。** 两份 39d 与 `22h4-hd-alpha` 都跑。

**修复轮（不开浏览器）**：裁定 2–5，[brief](../lane-reports-2026-10-01/18g-evidence/fix1-brief.md)。

## 蓝屏后接手（2026-10-28，leader）

- 机器 2026-10-28T01:36:39Z、02:02:42Z 两次蓝屏重启（System 日志 Kernel-Power 41），修复轮的实现方停在取 Font Awesome 包之后（01:59:42Z `npm pack` 进 `.tmp/18g/fa/`），还没改代码，`lane/18g` 工作树干净。
- 接不回原来的实现方，派了新的（haiku max，同一份 [brief](../lane-reports-2026-10-01/18g-evidence/fix1-brief.md)）。先核那个包：`tar -tzf` 完整、两个字形文件非空无 NUL、tgz 的 sha512 等于 npm 登记的 integrity；不对就重取。
- 上一个实现方读材料的记录压成摘要，放在 `.tmp/18g/evidence/fix1/prior-agent-digest.txt`（不入库）。

## 修复轮中途裁定（2026-10-28，leader）

实现方报了三处要 leader 定的（`.tmp/18g/evidence/fix1/progress.txt`）。

1. **`src/modes/taiko/size.test.mts:127-128`**：它断言图标直径 = 环半径 × 1.1，这是我方自绘图标的比例。中心圆照官方 Argon 改了以后它会按设计变红。允许改，断言的用意保留，数值换成官方的，逐个写出处：`ArgonSwellCirclePiece.cs:23-31` 的 `ICON_SIZE` 与缩放 (0.8, 1)，`ICON_SIZE` 的定义处也写上。
2. **`tests/18e-*.spec.ts:316-317`**：同理，按官方改断言，这一轮只过类型检查，第二阶段跑。
3. **39d 的 spec、渲染器预加载的 `taiko-swell` 纹理**：这一轮不动。报告里写清改完之后这张纹理还被哪条路径用到，删不删留给 39j（导入皮肤的摇铃归它）。

## 修复轮审查（2026-10-28，leader）

**接受。** 代码提交在 `lane/18g` = `d57478e`。[报告](../lane-reports-2026-10-01/18g-evidence/fix1-report.md)原样落盘，证据在 [`fix1/`](../lane-reports-2026-10-01/18g-evidence/fix1/)（含 Font Awesome 字形的比对脚本 `icon-compare.mjs.txt` 与两次运行的原文；包本身留在工作树的 `.tmp/18g/fa/`，不入库）。

leader 核了什么：

- **检查链**：`check-chain-run1.txt` 写于 03:49:27Z，退出 0，单测 4220/4220。源码最后一次改动是 03:45:08Z，早于这一轮，所以读数覆盖终态。
- **`ICON_SIZE = 20 / 70`**：回源核了 `ArgonCirclePiece.cs:20`。
- **星号图标**：`ArgonSwellCirclePiece.cs:23-31` 里图标相对中心圆铺满，大小 `ICON_SIZE`、缩放 (0.8, 1)，与 size.test 的新断言一致。

裁定：

1. **导入皮肤的摇铃贴图这一轮被去掉了，39d 会红：这是本轮引入的回归，进修复轮 2。**
   - 改法：只有内置皮肤画 Argon 中心圆。导入的皮肤提供了 `taiko-swell` 贴图（`getSkinTextureScale('taiko-swell') !== undefined`，与 `legacyRoll` 的判法相同）时，照修复轮之前（`8de7182`）的样子画它。
   - 进度弧哪种皮肤都不画。
   - 39d 不改，第二阶段跑，要绿。
   - 官方导入皮肤的摇铃是 `LegacySwell`，按 `spinner-circle` 判（`TaikoLegacySkinTransformer.cs:140-144`），归 39j，已写进 39j 票面。
2. **`swellRings.centre.test.mts` 的「两段与一段」那条**：期望值写的是字面 500，所以 m5 把它弄红是为了错的理由。改用模块常量，让它只测「阻尼可以分段相加」，进修复轮 2。
3. **HD 下判定后生命周期 +30 ms**（`TaikoModHidden.cs:61-65`）没有建模：不登记。HD 下 tick 在判定前就已淡到 alpha 0，生命周期早结束 30 ms 与否在画面上没有差别。T8 断言的是画面上的性质（命中前后 alpha 都是 0），不受它影响。
4. **T7 的判定时刻与按键时刻对齐**、T9 拔线会红：都是推断，第二阶段跑了再定。
5. 实现方自己查出并修掉了 T7 读一个不存在的全局量（`__owTrackTimeMs`）、判定时刻断言因此被静默跳过的问题。第二阶段跑 T7 时核一遍：这条断言确实执行了。

## 修复轮 2 审查（2026-10-28，leader）

**接受。** 代码提交在 `lane/18g` = `dab6e74`。[报告](../lane-reports-2026-10-01/18g-evidence/fix2-report.md)原样落盘，证据在 [`fix2/`](../lane-reports-2026-10-01/18g-evidence/fix2/)。

leader 核了什么：

- **改动面**：工作树里只有四个文件：渲染器、两份改过的单测、一份新单测。读了 diff。
- **导入皮肤的摇铃照修复轮之前画**：逐项对了 `git show 8de7182:src/modes/taiko/TaikoPlayfieldRenderer.ts`。
  - 直径 = 本体半径 × 1.1（`:219`、`:1414`）；
  - 每 250 ms 转一圈（`:1413`）；
  - tint `0xffe066`（`:1515`）；
  - 读数的 `iconDiameter` 取贴图的显示宽（`:924`）。
  - 判法 `getSkinTextureScale('taiko-swell') !== undefined` 与 `legacyRoll` 同一套，构造时定。
- **新单测读的是真实状态**：导入那条读渲染器里摇铃的子节点、贴图、tint、尺寸、旋转与钩子读数；内置那条反过来。
- **拔线**（两根都核了「改到了」的记录 `mut-m5-all-applied.txt`、`mut-m6-all-applied.txt`，红的条数按运行原文数过）：
  - m5（半衰期 500 改 250）红 4 条，都是钉官方 500 的；「两段与一段」那条在 m5 下仍绿，裁定 2 要的就是这个。
  - m6（`legacySwell` 恒 false）红导入那条。
- **检查链**：svelte-check 04:12:08Z 开跑，逐文件单测 04:11:20Z 起，都晚于源码最后一次改动（04:10:53Z），读数覆盖终态。检查链退出 0，单测 4222/4222；逐文件 24 个，271/271。
- **39d 摇铃那条的推断**：读了 `tests/39d-taiko-legacy-texture-sizes.spec.ts:651-720`。
  - 它算的图标直径（`:680`）与中心（`:681-682`）和渲染器一致；两个采样点（中心、0.45 倍图标直径处）都落在贴图里。
  - tint 之后两种颜色仍过它的主导通道判据（`:689-690`；`:684-685` 的注释里自己算过）。
  - 两环画在贴图之前，贴图不透明，盖得住。
  - 推断成立，第二阶段照样要跑。

裁定：

1. **第二阶段的回归加四份**：`18f-taiko-scroll-speed`、`18h-taiko-absolute-scroll-speed`、`22c-mod-composition`、`22h4-flashlight`。它们都读摇铃或鼓卷的状态；第一阶段报告的清单只按票面「验收」3 列，没有它们。
2. **第二阶段加一根端到端拔线**：`legacySwell` 恒 false，39d 摇铃那条要红，证明导入皮肤的摇铃贴图接在真实入口上。m6 只在单测层红过。
3. **不跑 Impeccable 检测器**：本票只改 Pixi 绘制，不在交付规则 3 的适用范围内（README「从 4.5 批起的交付规则」3）。视觉循环照票面「验收」2 与 CLAUDE.md 做。

**第二阶段**：开浏览器，排在浏览器通道里，[brief](../lane-reports-2026-10-01/18g-evidence/seg2-brief.md)。

## 第二阶段派发（2026-10-29，leader）

- 浏览器通道在 17d 关票后放行。
- leader 先把集成分支并进 `lane/18g`，两次都没有冲突：
  - `<pruned>` 并入后是 `e4e9a88`；
  - 17d 关票后再并 `ef8644b`，得到 `8ba9e56`。17d 只改 osu 的文件，与本票不重叠。
- 在 `8ba9e56` 上跑过检查链，退出 0，单测 4329 全过。
- 派出 haiku max，[brief](../lane-reports-2026-10-01/18g-evidence/seg2-brief.md)。对照用的集成分支提交是 `ef8644b`。
- brief 订正一处：可改清单里 visibilityHook 的路径原写成 `src/modes/taiko/`。实际在 `src/modes/shared/`，四个模式共用，所以只许改 taiko 读数的类型与字段。

## 第二阶段审查（2026-10-29，leader）

两位实现方先后中途中断，第二位从 `progress.txt` 接手，做到复跑 18d 为止，报告没取回。leader 按工作树、`progress.txt` 与证据复核。证据在 `lane/18g` 工作树的 `.tmp/18g/evidence/seg2/`，截图在 `.tmp/18g-shots/`。spec 的改动由 leader 按路径提交在 `lane/18g`（`3203bda1`）。

**leader 复核**
- 直接，读运行的 JSON：
  - 新 spec 最后一次 9 过；`--repeat-each 3` 27 过。
  - T7 每次的判定时刻减按键前的时刻：−3.17、−0.82、+7.26、+1.81 ms，容差 ±15。
  - 拔线 e1–e11 每根只改一行，各跑对应用例，11 根都红。抽看了 e6、e7、e10 的 diff，与 spec 头注释写的改法一致。
  - 回归 13 份：12 份全过；18d 红 1 条，复跑一次照样红，是确定性的。
  - 检查链退出 0，单测 4329 全过。
- 读 spec 的 diff：
  - T2 的第二个探测从 endTime + 302 挪到 + 298。移除时刻是 + 300，过了它读数里就没有摇铃了。
  - 本体淡出在 150 ms 时 alpha 约 0.25，即 (1 − t)²。判定最多晚一帧（31 ms），+ 298 处 alpha 不超过 0.013，断言 < 0.02 站得住。
  - T7 的按键改用 setTimeout 轮询音频时钟，不随 32 Hz 的帧走。
- 亲眼看图：三轮视觉里看了 r3 的内置摇铃（1920×1080）、内置鼓卷命中后 100 ms（1280×720）、导入皮肤摇铃三张，未见缺陷。另看了 18d 的失败截图。
- **18d 红的原因**（leader 读失败截图中线那一行的像素）：
  - 鼓卷色在 196–213，214–265 是第一个 tick 的实心圆，266–292 又是鼓卷色。左缘 196 与期望 195.47 一致，产品画得对。
  - 第一个 tick 画成实心圆、叠在本体之上，都照官方：`ArgonTickPiece.cs:45-53`，`DrawableDrumRoll.cs:60-64`（tick 容器 `Depth = -1`）。
  - 18d 的扫描取窗口里最长的一段（`tests/helpers/skin39d.ts:193`）。实心圆把这一行切成两段，右段更长，左缘就读成了 266。同一个用例后面的端头采样和头心那一列也会被切开，只是没跑到。

**裁定**
1. **18d 的鼓卷形状用例改用外沿扫描（修复轮 1，开浏览器）。** 行取从左数第一段的起点，列取第一段的起点和最后一段的终点。断言、期望值、容差都不改，只改 D224 那个用例的四处调用，共用的 helper 不动。拔线两根：端头半径改成 0、鼓卷往下挪 10 px，各自要红。
2. **导入皮肤下头圆盖住第一个 tick、命中后头圆不淡出：照官方，不是缺陷。** 实现方报来请 leader 定。头圆 `Depth = -2`，在 tick 容器之上（`DrawableDrumRoll.cs:129-136`），而且它不是 tick，tick 命中时它不变。不登记欠账。
3. 导入皮肤下钩子读到的摇铃中心旋转恒为 0，是读数口径：导入皮肤的旋转照修复轮 2 画在图标上，`centreRotationDeg` 只在内置路径更新。不改。
4. spec 的两处改动与头注释接受。

**修复轮 1**（开浏览器，现在派）：[brief](../lane-reports-2026-10-01/18g-evidence/seg2-fix1-brief.md)。第一阶段修复轮的 brief 叫 `fix1-brief.md`，这一轮另起名字，证据放 `seg2-fix1/`。

## 修复轮 1 审查与关票（2026-10-29，leader）

实现方的报告写在返回文本里；证据入库在 [`18g-evidence/seg2-fix1/`](../lane-reports-2026-10-01/18g-evidence/seg2-fix1/)，第二阶段的证据在 [`seg2/`](../lane-reports-2026-10-01/18g-evidence/seg2/)（round 3 截图在 `seg2/visual-r3/`）。spec 的改动由 leader 按路径提交在 `lane/18g`（`89952e3c`）。

**leader 复核**
- 读 diff：只改 `tests/18d-taiko-drumroll-entry.spec.ts`，加两个外沿扫描函数，D224 用例的四处调用换成它们，断言、期望、容差不变；导入皮肤用例照旧用最长段。
- 直接，读运行的 JSON：18d 整份三次各 5 过；拔线 f1（端头半径改 0）、f2（鼓卷下挪 10 px）各 1 条红。
- 实测值三次一致：中线左缘 196，期望 195.47；头心那一列 252–340，期望 251.72–340.78；端头采样最大偏差约 1.5 px，容差 2.5。
- 实现方补查到：头心那一列也被实心圆切成上下两段，老的扫描取第一段，下缘读成 269，这条原来也会红。

**裁定**
1. 接受。
2. f2 先红在钩子读的竖直位置（硬断言），像素的上下外沿没被单独拔到。竖直位置已有钩子与像素两条证据里的一条红，够用，不另加拔线。
3. **关票**。`lane/18g` 并进集成分支（`a02c0cf2`）。`ef8644b` 之后集成分支上没有代码改动，并入后的代码与本道跑过回归的代码相同；集成态检查链见下。核销 D245、D246。
- 集成态检查链（`a02c0cf2`）：退出 0，单测 4329 全过。
