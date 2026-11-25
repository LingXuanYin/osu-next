# 343 命中帧强制样式重算，加上每局第一次 kiai 的卡顿

（本报告由 leader 根据实现方的返回存入。）

## 交付状态

- 第二轮（工单 `prompt-c-style343-r2`，leader 复核后的小改在其后）：分支 `impl/c-style343`，代码头 `b186b6fd1`（小改后的代码提交，`tickHitInert` 按元素 memo；小改见文末「第二轮」下的「小改」）；集成头 `<pruned>` 已是它的祖先，未再并。报告与证据定稿于提交 `c9c0fcabe866e12fce7839eec2cdaec442e650dd`；分支末次提交是紧随它的一个只改本段的提交。提交的内容写不进它自己的 SHA，这一处是偏离，末次提交的完整 SHA 在交付消息里给出。工作区干净，未推送。第二轮的内容见文末「第二轮」一节。
- 第一轮（历史）：头 `af7a539d4`（并入集成头 `<pruned>`，无冲突）。
- `npm run check`（`af7a539d4`）：rc 0；svelte-check 0 错误、0 警告；单测 9868 项，9867 过、0 失败、1 跳过（既有）。

## 第 1 处：hoverWatch 在命中帧上读样式（方案 b）

- 标记在 `src/screens/hud/ArgonHud.svelte` 的 `.hud-root` 上：`data-hit-inert={songProgress.interactive ? undefined : ''}`。只在实况标：回放观看时进度条可交互（`pointer-events: auto`）且在根下面，无条件标会让「整棵子树不可点」不成立。回放路径与改前逐条判断一致。
- `tests/343-hit-style-reads.spec.ts`：不变量对所有 `[data-hit-inert]` 根的后代做通用检查，不写死判定线的 DOM。
- 改前（红）：hud-root 子树里 `getComputedStyle` 5415 次，9 次命中（约 602 次/命中）。改后（绿）：0 次。文档其余 11 次不在 hud-root 里（`createArgonCircle`、`acquire`），只做诊断记录。
- 静态核对：`src/screens/hud` 下的 `pointer-events` 全是 `none`；HUD 子元素只有 `GameplayLeaderboard`（`pointer-events: none`）；`SkipOverlay` 挂在 HUD 外。
- hoverWatch 注释：去掉 `span.line` 与判定线 DOM 的描述，并改了文件头第 8、15、18 行里过时的例子。
- 官方：`GlobalCursorDisplay.cs:60,76` 每帧从输入管理器取 `HoveredDrawables`，不读样式。

## 第 2 处：连击计数不读样式

- 弹跳起点改由动画进度算，连击盒子树上 `getComputedStyle` 0 次（改前 transform 读 14 次）。三种情形（连续增、断连、动画中途再增）逐帧采样与改前一致。官方 `ArgonComboCounter.cs:48,54`。
- 等价用例容差 1e-6 → 1e-5。理由：远端实测最大差 5.012e-6，来自 `transform` 矩阵串 6 位有效数字的序列化。

## 第 3 处：kiai 首帧卡顿

- 同一 AudioContext 只合成、解码一次，加载页预热，解码失败不留缓存。官方 `StarFountainSounds.cs:26-32`。
- 验收按原因：边界用本局开始的时刻（游玩在走后再过 1.2 s），不用进 kiai 那一帧，因为 10 次远端运行里有 4 次首发早于进 kiai 那一帧（偏移 −4、−12、−13、−13 ms）。
- 主断言（计数，10/10 满足）：本局开始之前解码 2 次；本局开始之后两局都是 0；整页总数 2。预热余量：到本局开始 1.96–2.71 s，到进 kiai 5.11–5.86 s。
- 辅助（第一局首发前后最长帧间隔，上限 50 ms）：10 次都是 16.7 或 16.8 ms。早先版本的一组五次里出现过一次 33.4 ms（一个 60 Hz 掉帧），本版本 10 次没有再出现，成因未解释。

## 成本（成对，3 轮，无 tracing）

| 对照 | 谱 | 命中帧 JS 均值 改前 → 改后 | 成对差 | 全帧 JS 均值（成对差） |
|---|---|---|---|---|
| 基 `3c871832e`（+成本 spec）→ `af7a539d4` | mania 7K | 4.13 → 3.39 | −0.74（−18%） | 3.59 → 2.97（−0.62） |
| | taiko 密集 | 4.88 → 4.07 | −0.81（−17%） | 3.82 → 3.23（−0.60） |
| 集成头 `<pruned>`（+成本 spec）→ `af7a539d4` | mania 7K | 4.35 → 3.31 | −1.04（−24%） | 3.66 → 2.94（−0.72） |
| | taiko 密集 | 5.07 → 4.07 | −1.00（−20%） | 3.95 → 3.24（−0.71） |

12 对的差全部为负。掉帧占比这一组远端负载高、读数互相矛盾，不作依据。

## 回归

批次 27 个 spec（头 `af7a539d4`）：139 过、2 失败、1 跳过。两个失败（05c 星幕粒子、247-2 加载屏长帧）重跑 `c-style343-rerun-1`、`-rerun-2` 各 11 过。268 按票 338 排除（集成头上同样红）。

## 未定和旁支

- 05c 星幕粒子用例 8 次里 2 次读到空串，猜是粒子在读样式前被回收（没验证），不属于 343，没动。
- 247-2 5 次里 1 次超阈，同时段远端负载高，猜是负载，没有对照。
- 回放观看的命中帧样式读取和成本没有覆盖（标记在回放里是关的）。
- 342 落地时，标记根下不能有 `pointer-events: auto` 的元素（画布要是 `none`）。
- 命中帧还有 11 次 `getComputedStyle` 在 hud-root 之外（`createArgonCircle` / `acquire`），342 合入后要再看。

## 第二轮（工单 `prompt-c-style343-r2`）

代码头 `<pruned>`。第一轮的三处改动不动。本轮动的文件：`src/shell/hoverWatch.ts` 与它的单测、`tests/274-cursor-hit-test-static-pointer.spec.ts`（只加用例）、`src/screens/loader/PlayerLoader.svelte` 的预热那几行。误差线、判定、计分未动，`tests/327-*` 未动。

### 总览

- `npm run check`（拿 check 锁。第一次在代码头 `<pruned>`，之后工作树里代码未改；小改后在 `b186b6fd1` 又跑一次，见「小改」）：rc 0；svelte-check 1615 个文件，0 错误、0 警告；单测 9876 项，9875 过、0 失败、1 跳过（既有，第一轮同一项）；tools 测试 9 过。汇总：`c-style343/r2-check-summary.txt`。
- 远端（RTX 4090 D）：kiai 计数在代码头上通过；274 变异红在新用例；247 成对见第 2 项；回归见「回归」。

### 1. 327 C 偶发：方案 A

- 判据在 `src/shell/hoverWatch.ts` 的 `tickHitInert`（`:188` 起；本节行号均为代码头 `b186b6fd1` 的），依次是：标记根（`isInsideMarkedHitInert`，只做 `closest`）、inert 叶子（`isHitInertLeaf`）、受限祖先（`confinedToHitInert`，`:143`）。受限祖先的口径就是 mutation 路径（`:325`、`:349`）用的那个函数：目标限在一个脱离文档流（absolute / fixed）、自己与子树都不可点的祖先里，就不算在动。tick 里每帧新建一个（`:411`）。
- 没有用裸的「整棵不可点」：在流、`pointer-events: none` 的元素做 `width` 动画会推动旁边可点的元素，单测有一条专门守这个。
- 成本：同一次 tick 里，样式按元素 memo（`tickHitInert` 里一处，`:188` 起，小改后），每个元素的 `getComputedStyle` 只读一次；结论与脱流祖先的子树扫描各只做一次；子树扫描遇到标记根不往里读（组件断言它不可点，`descendantsHitInert`，`:125`）。
- 动完之后 `motionActive` 落回 false。没有动画在动、也没有新的变动（`needMotionCheck`）时，tick 在 `:404` 直接返回，不调 `getAnimations`；终态那一次重报（`was`）没变。
- 单测（`src/shell/hoverWatch.test.mts`，新增 8 条，文件共 18 条，全过）：
  - 先红（只做提取，tick 上还没接线）：两条红。「343 / 327（方案 A）：受限在脱离文档流、整棵不可点的祖先里的 transform 动画（连击计数器那样）：tick 上判为不动」断言 `true !== false`；「343（方案 A）：受限的脱流祖先里包着标记根：扫描不进标记根的子树」同样红（`c-style343/r2-unit-hoverwatch-stage1-red.txt`）。
  - 接线之后、缓存与标记根跳过还没加：上面那条 transform 转绿，红的是「同一次 tick 里，同一个元素只读一次样式」、「同一次 tick 里，同一个脱流祖先的子树只扫一次」、「扫描不进标记根的子树」三条（`r2-unit-hoverwatch-stage2-red.txt`）。
  - 加缓存与跳过后全部绿（`r2-unit-hoverwatch-final-green.txt`）。
  - 其余：在流 width 判为在动；脱流祖先里有可点元素判为在动；伪元素判为在动；标记根里不读样式。
- 327 C 的 `getAnimations` 次数（诊断用的临时提交只多一行注释，不并入；每个提交 ×5，2 s 窗口）：交付 `<pruned>` 为 1、0、0、0、0（117–121 帧，上限 46–48）；基点 `<pruned>`（集成头，已含第一轮 343 的改动，不是改前）为 0、0、0、0、0（111–121 帧，上限 44–48）。两边都远低于上限。偶发这次没有复现，所以这组数只说明稳态的计数没有变差，证明不了偶发已经修好。证据：`c-style343/r2-327-counts.txt`。

### 2. 247-2：预热挪出挂载那一帧

- 改动：`src/screens/loader/PlayerLoader.svelte` 的 `schedulePrewarm`（`:538`）。挂载只排一个 `requestIdleCallback`（超时 300 ms，`:532`；没有该 API 时退到 `setTimeout`），两段音源的合成与解码不再在挂载那一帧同步做。不取消：预热只写全应用的缓存。超时 300 ms 早于 `PlayerLoader.svelte:35` 说的「进场后 650 ms 才开始挂」的装配。
- 数据（远端，各 `--repeat-each=5`，相邻时段）：三行由解析脚本读 JSON 的 `247` 注释得出，脚本先在 leader 的两份基线 JSON 上复现了 leader 量的数字，逐字一致。两对：先基点后交付（工单要的那一对），再反序（交付先跑、基点后跑）。

| 行 | 基点 `<pruned>`（先跑） | 交付 `<pruned>`（先跑） | 交付（反序，后跑） | 基点（反序，后跑） |
| --- | --- | --- | --- | --- |
| ≥ 200 ms 的帧数（每次运行，上限 3） | 2 2 2 3 3 | 2 2 3 1 2 | 2 1 1 1 2 | 2 1 1 2 1 |
| 过渡屏第一个 ≥ 50 ms 的帧（ms） | 50 100 100 317 233 | 83 67 217 83 50 | 100 83 50 100 67 | 217 83 67 100 67 |
| ≥ 50 ms 的帧总数（五次合计） | 49 | 45 | 46 | 45 |

leader 前一对的读数（工单末尾，基点 `<pruned>` 对分支 `0457ddf92`）是：≥200 ms 的帧 2 2 1 2 2 / 1 3 2 3 2；第一个长帧 83 50 100 83 317 / 150 217 200 300 350；总数 44 / 55。这次的基点和它能对上（第一个长帧中位数 83 与 100，总数 44 与 49、45）。`0457ddf92` 到 `ec14ba38f` 之间 `src/screens/loader` 没有改动（`git diff` 为空），所以下面的同步两段是对 leader 那一侧的近似复测：多了第一项和 4a 在 `hoverWatch` 里的改动，loader 一样。同步的首个长帧中位数是 133，leader 那次是 217：同方向，幅度小一些。

同一份代码、只差预热位置的干净对照（同步 `ec14ba38f` 是 `<pruned>` 的父提交，只差预热同步还是进 idle；顺序同步、idle、idle、同步，各五次）：

| 行 | 同步 `ec14ba38f`（两段） | idle `<pruned>`（两段） |
| --- | --- | --- |
| ≥ 200 ms 的帧数（每次运行） | 2 1 0 1 1 / 2 1 2 1 4 | 2 0 1 0 0 / 2 2 1 2 2 |
| 第一个 ≥ 50 ms 的帧（ms） | 167 100 117 117 100 / 150 150 100 150 200 | 100 50 67 83 83 / 100 100 83 83 67 |
| ≥ 50 ms 的帧总数（每次运行） | 6 9 9 6 10 / 9 7 8 10 11 | 8 10 9 8 5 / 7 10 9 10 7 |

同步那一段里有一次（标签 `c-style343-rd2-itm2sync2`，第 5 次）4 个 ≥ 200 ms 的帧，超过了上限 3，这次 247-2 没过（那次的静止中位数也是 150 ms）；idle 的 10 次全过。交付提交上的 247-2 共 20 次成对运行（工单那一对、反序、idle 两段）全过。

- 读法：
  - 同一份代码、只差预热位置（同步对 idle，各十次）：第一个长帧的中位数 133 对 83 ms，两侧分布几乎不重叠（同步 100–200 ms，idle 50–100 ms，只在 100 处相接），差约 50 ms，与审查估的 40–70 ms 相符。挪走之后回到基点的水平（基点两对各自的中位数是 100 和 83，两对合起来是 100）。每次运行 ≥ 50 ms 的帧总数 8.5 对 8.3，没有可测差别；≥ 200 ms 的帧 1.5 对 1.2 也不显著。
  - 交付对基点（两对共十次）：≥ 200 ms 的帧 1.7 对 1.9 次，第一个长帧中位数 83 对 100 ms，总数 9.1 对 9.4，没有可测差别。
  - 结论：挪动去掉了预热造成的那一下首帧拉长（中位数约 50 ms），这是这项改动真正的效果。它没有让 200–330 ms 的长帧消失：挪走之后每次运行仍有约 1.2 个。预热的合成按审查估计是 40–70 ms，单靠它解释不了这些长帧，所以 247-2 的主要长帧来源不在预热里。
  - 没有直接测的：idle 回调里是不是还有一段 40–70 ms 的同步块。要确认得看 Long Task 记录，本段没做。合成本身切碎或搬进 worker 是 `src/audio/starFountainSoundOutput.ts:83` 的事，不在本段。
- 证据：`c-style343/r2-247-readings.txt`（基点对交付，工单那一对）、`c-style343/r2-247-abba-readings.txt`（反序）、`c-style343/r2-247-prewarm-compare-readings.txt`（同步对 idle）、`c-style343/r2-247-base.json`、`c-style343/r2-247-new.json`（工单那一对的原始报告）、`c-style343/r2-247-calm-ab-readings.txt`（静止中位数的 A/B，见「未定和旁支」）。

### 3. kiai 计数主断言：改前红日志

- 改前红：临时提交 `8041fa737`（基点 `3c871832e` 叠现行 `tests/343-kiai-first-shoot.spec.ts`，不并入，分支用完已删）。远端 `c-style343-rd2-kiaired`：红在 `tests/343-kiai-first-shoot.spec.ts:186`，`Expected 2, Received 0`，即「第一局开始之前两段音源已合成解码」这一条计数。读数：`decodesBeforeLegStartLeg1` 0，`decodesFromLegStartLeg1` 1，`decodesFromLegStartLeg2` 1，`decodesTotal` 2；`shootMinusKiaiMs` 72、68；`firstShootMaxGapMs` 49.9、66.7。帧间隔辅助断言（`:193`）没有执行到。证据：`r2-kiai-red-base-run.txt`、`r2-kiai-red-base-reading.json`。
- 代码头上：`c-style343-rd2-kcount` 通过。`decodesBeforeLegStartLeg1` 2（本局开始前 2523 ms 已解码），`decodesFromLegStartLeg1` 0，`decodesFromLegStartLeg2` 0，`decodesTotal` 2；`shootMinusKiaiMs` 11、4；`firstShootMaxGapMs` 16.8、16.8。证据：`r2-kiai-count-new-run.txt`、`r2-kiai-count-new-reading.json`。

### 4. 审查的低优先级项

- 第 2 项（伪元素口径，`f7c931c88`）：`onMotionEvent`（`:359`）先判伪元素，伪元素的事件照报；宿主元素的事件仍按标记根与 inert 叶子排除。静态查 `src/screens/hud` 下没有 `::before` / `::after`，HUD 里没有伪元素动画，所以现行 HUD 上这一处不改变行为。远端 `343-hit-style-reads`、`343-combo-pop-style-reads` 结果见「回归」。
- 第 3 项（274 新用例，`ec14ba38f`）：`tests/274-cursor-hit-test-static-pointer.spec.ts:149` 起「标记根自己的样式变了，指针不动也要重算」。先断言 `hud-root` 带 `data-hit-inert`；指针停在舞台上，只改根的 `pointer-events`，4 帧之内菜单光标 alpha 须大于 0.05。变异（临时提交 `55539f112`：属性分支改成跳过根，远端 `c-style343-rd2-274mut`）：红在 `:169`，`Expected > 0.05, Received 0`。代码头上的绿见「回归」。证据：`r2-274-mutation-run.txt`。
- 第 4 项（主断言只数 hud-root 子树）：不改代码，如实写。`tests/343-hit-style-reads.spec.ts` 的主断言只数 `hud-root` 子树里的 `getComputedStyle`。「hoverWatch 不再读样式」在 HUD 之外仍是推断，只在 HUD 里有证据。
- 第 5 项（先红靠远端日志）：不改代码，如实写。kiai 计数的红靠远端日志（`r2-kiai-red-base-run.txt`）；274 变异的红靠远端日志（`r2-274-mutation-run.txt`）；hoverWatch 判据的先红靠本机 node 单测输出（`r2-unit-hoverwatch-stage1-red.txt`），不是远端。
- 第 6 项（报告首行的头）：「交付状态」第一条已写代码头，本报告提交在其后。

### 回归（代码头 `<pruned>`）

- 远端 `c-style343-rd2-reg`，9 行清单：`tests/274-cursor-hit-test-static-pointer.spec.ts`、`tests/327-seek-catchup-hud.spec.ts`、`tests/327-seek-catchup-perf.spec.ts`、`tests/247-loader-frames.spec.ts`（整文件）、`tests/05c-gameplay-kiai-fountains.spec.ts`、`tests/343-kiai-first-shoot.spec.ts`、`tests/343-hit-style-reads.spec.ts`、`tests/343-combo-pop-style-reads.spec.ts`、`tests/343-cost-dense-pair.spec.ts`。
- 结果：27 个用例全过，0 失败、0 flaky、0 跳过。逐文件：05c 9，247 2（247-1、247-2），274 3（含新增的标记根用例），327 hud 6，327 perf 1，343-kiai 1，343-hit-style-reads 1，343-combo-pop-style-reads 2，343-cost-dense-pair 2。证据：`r2-regression-summary.txt`（逐文件计数与 247 注释）、`r2-regression-run.txt`（门禁日志）。
- 4a 的停止规则没有触发：`343-hit-style-reads` 与 `343-combo-pop-style-reads` 都绿，所以没有回退 `f7c931c88`。
- 光标相关补跑（代码头，`17c`、`17e`、`128`、`146`、`237`、`238`，一次）：32 过、0 失败、0 flaky，1 跳过。跳过的是 `146-resume-gate-skip.spec.ts:132` 的条件守卫（游玩区铺满视口时没有区外的点），spec 原有，不是本段引入。逐文件：17c 9，17e 12，128 4，146 4（1 跳过），237 1，238 2。证据：`c-style343/r2-cursor-regression-summary.txt`、`c-style343/r2-cursor-regression-run.txt`。
- 这一轮回归里 247 的两条也有一组读数（同一提交，不成对，只作参考）：照常加载（247-1）静止中位数 16.7 ms，加载拖长（247-2）33.3 ms，都在正常范围；对静止中位数的讨论见「未定和旁支」。

### 受影响的面与未跑的

- 本段跑过：上面 9 个文件（回归，27 个用例）；247-2 的三组成对（工单那一对、反序、同步对 idle）与静止中位数的 A/B，每段各五次；327 C 的诊断两段（各五次）；kiai 计数（代码头上）与改前红；274 变异；`npm run check`（拿锁）。远端日志名按标签 `c-style343-rd2-*` 可查。超出工单的远端运行：反序 247 一对、静止中位数的 A/B 一对、同步对 idle 两段、327 诊断两段、光标相关的六个 spec（结果见「回归」下的补跑）。327 诊断的两个临时提交改了 `tests/327-*`，只在临时提交里，引用已删，没有进分支。
- 未在本段跑的：按 hoverWatch / cursorDisplay / `data-hit-inert` / 菜单光标 / 预热 / 星幕音源的关键词在 HEAD 上扫出 28 个 spec（不含 helper）；本段跑了其中 6 个（274、247、05c、343 三个）加光标的六个（见「回归」下的补跑）。没跑的有：`05b-menu-kiai-visualiser`、`230-settings-drawer-cold-open`、`253-settings-recheck`、`260-boot-precompile`、`272-gameplay-start-forced-layout`、`278-drawer-raster-prewarm`、`280-drawer-prewarm-focus-and-screen`、`283-drawer-ghost-keybinds`、`39d-osu-legacy-texture-sizes`、`39f-legacy-spinner`、`44a-ui-sounds-shell`、`47o-no-select-no-native-drag`、`49v-fountain-particles-recycled`。关键词是宽的（`prewarm` 也命中抽屉的预热），没有逐个核对是否走 hoverWatch 的判据；全仓回归由 leader 跑。
- 用户看得见的改动：无（判据、事件排除、预热时机与测试）。没有截图。`src/screens/loader/PlayerLoader.svelte` 的 impeccable `detect --json` 无发现（`r2-impeccable-detect-playerloader.json` 为 `[]`）。

### 小改（leader 复核后，代码头 `b186b6fd1`）

- 改动一（一处 memo）：`tickHitInert`（`src/shell/hoverWatch.ts:188` 起）把 `styleOf` 按元素 memo：同一次 tick 里每个元素的 `getComputedStyle` 只读一次。叶子判断（`isHitInertLeaf`）、祖先链上的 `position`（`confinedToHitInert`）、子树扫描里的 `pointerEvents` 共用这一份。结论与子树扫描的两层缓存保留。mutation 路径与属性路径不经过这里，不变。本节上面第 1 节的行号已按 `b186b6fd1` 更新。
- 改动二（单测读数收紧）：新增 `assertReadsAtMostOnce`（每个元素每 tick 最多读一次样式），接到六条用例上（`src/shell/hoverWatch.test.mts` 第 223、234、245、256、276、291 行起，行号按代码头 `b186b6fd1`）。文件共 18 条，全过（`c-style343/r3-unit-final-green.txt`）。
- 变异证明（临时提交挂在代码头上，每个只改 `hoverWatch.ts` 一处，单测从临时提交导出后跑；临时引用已删，没进分支）：
  - 裸的「整棵不可点」（不要求脱流祖先：`confinedToHitInert` 换成「自己 `pointer-events: none` 且子树不可点」）：红的有「343 / 327（方案 A）：同一个 pointer-events:none 目标，在流、旁边有可点的元素，做 width 动画：判为在动」（要求红的那条），另外红了「脱流祖先里还有可点的元素：目标做 transform 动画不算受限，判为在动」「同一次 tick 里，同一个脱流祖先的子树只扫一次」。输出：`c-style343/r3-mut-bare-red.txt`。
  - 去掉伪元素豁免（`animationMovesHitArea` 里的 `pseudoElement === null` 去掉，伪元素也按宿主判断）：红的有「327（方案 A）：伪元素的动画判为在动（…宿主在受限祖先里也不排除）」（要求红的那条），另外红了「327 伪元素的动画不排除（…与宿主不一定相同）」。输出：`c-style343/r3-mut-pseudo-red.txt`。
  - 对照（去掉 memo，`styleOf` 直接用原始读取）：红 5 条（第 223、234、245、276、291 行起的用例），报的是 `bar` 读 2 次、`counter` 读 2 或 3 次、`c1` 读 3 次。说明收紧后的读数断言确实能抓到重复读取。输出：`c-style343/r3-mut-memo-red.txt`。
- 检查：`npm run check`（拿锁，代码头 `b186b6fd1`）rc 0：svelte-check 1615 个文件，0 错误、0 警告；单测 9876 项，9875 过、0 失败、1 跳过（既有）；tools 测试 9 过。证据：`c-style343/r3-check-summary.txt`。
- 远端（`c-style343-rd3-s4`，四个 spec 各一次，代码头 `b186b6fd1`）：12 过、0 失败、0 flaky。`274` 三条（含标记根用例）、`327-seek-catchup-hud` 六条（含 C 的 `getAnimations` 断言）、`343-combo-pop-style-reads` 两条、`343-hit-style-reads` 一条。证据：`c-style343/r3-s4-regression-summary.txt`、`c-style343/r3-s4-regression-run.txt`。

### 未定和旁支

- 327 C 的 ×20 留给 342 段（两段合入后做）。本段的诊断只是每个提交各跑五次。
- `onMotionEvent` 对受限祖先里的目标仍照报（裁定只覆盖 tick 路径）。这意味着每个动画的起止多一次检查，不是每帧。是否也排除，要 leader 定。
- 选歌页静止中位数（247 里的 `calm`）的尖峰，按时间顺序：09:26 基点一次 117；09:29 交付四次约 100；09:32–09:40 回归里是 16.7 与 33.3；09:42 交付 117 与 100；09:44 基点一次 183；10:01 第一项单独的 `d791101e0` 五次 16.7；10:04 基点五次 16.7；10:08 同步五次 16.7；10:10 idle 五次 16.7；10:14 idle 两次（50、83）；10:17 同步一次 150。尖峰集中在 09:26–09:46，两侧都有；之后的三次高值也是两侧都有。同一个提交 `<pruned>` 在 09:29、09:42 有尖峰，在回归与 10:10 却是 16.7，所以跟时段走，不跟提交走。没有证据指向第一项；这一点没有再测（没有在选歌页上对 tick 计时）。证据：`c-style343/r2-247-calm-ab-readings.txt`、`c-style343/r2-247-readings.txt`、`c-style343/r2-247-abba-readings.txt`。
- 247-2 的判据是 `limit = max(400, 12 × 静止中位数)`（`tests/247-loader-frames.spec.ts:116`）：静止中位数高时，最长帧的上限随之放宽（本段有一次上限到 1800 ms）。这是测试设计的问题，不是官方依据；要不要收紧，leader 定。
- 200–330 ms 的过渡屏长帧（247-2，`tests/247-loader-frames.spec.ts:130`）挪走预热后仍在，来源未知。要找来源需要过渡屏上的 trace，不在本段。
