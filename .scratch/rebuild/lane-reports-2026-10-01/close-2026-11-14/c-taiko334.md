# 334 报告：被动判定的投递键取检测时刻（残留已修；osu、mania、catch 同款一并修）

**分支与提交**：`impl/c-taiko334`，当前代码头 `fb1f5f7af`（第三轮并入 `<pruned>` 的合并提交，门禁跑在它上面；其后只有证据和注释提交）。前几轮提交保留：`97c5de74c`、`5f00c66a5`、`239aaae9d`、`0ddc4648e`（taiko）、`0d806c3f1`（osu、mania、catch）、`e12de658d`、`a54b08058`、`<pruned>`、`e5f451ce5`、`02d908ff5`、`9945d45de`。第二轮：`f92b55c58`（mania 计时量）、`87b21a5c2`（catch `o.judgedAtMs`）、`8f40aeba5`（taiko 松开后的按下）、`c25d7b618`（osu 前置条件）、`1065bc73b`（catch seekTo(T)）、`fda4ed40a`（39m 钳位）、`33b7abdda`（并入 `4acdc89e2`，no-ff，只一次）、`6c546a018`（合并后 tsc 类型修正）。证据提交 `<pruned>` 至 `<pruned>`，逐文件。未 push。

**结论**：
- 被动判定的投递键改为检测时刻 T，不再取 `time + (T − time)`。改前抛「JudgementStack monotonicity violated」的同款路径，改后全部不抛：taiko 的漏判、强击、鼓卷；osu 的转盘、转盘刻度、滑条嵌套 tick；mania 的点、长条头、嵌套尾；catch 的 advance。catch 的输入扫除不可达（`CatchRuleset.ts:383`）。
- 场景探针 `gt` 94/94 → 0，`lt` 96 个全部不抛。
- 判定与计分不变：328 矩阵与基线逐行相同；验收探针在合并头上重跑，判定与计分哈希与记录逐条相同。
- 第二轮六项：
  - mania 长条的计时量保持旧式子：基线走完的 12621 个运行逐位相同（另 4 个运行基线抛错，改后不抛）；被动判定的记账键 225 条由 T+1ulp 变为 T（按条目计）。
  - catch 的 `o.judgedAtMs` 取 `trackTimeMs`，seekTo 的重放守卫与直播守卫一致。
  - taiko 490 行保留，删掉即红。
  - 39m 的根因是未钳位到 `s1.t`，修后远端 10/10。第三轮加了下界 `press > s1.t − 60`，启动前窗口只对画出来的读数断言；`fb1f5f7af` 上 39m ×10 为 110/110。
  - osu 判定文字在 T 当帧出现，早一帧。
- 视觉上的 1ulp 变化（osu 18 个字段、mania 栈键、catch 的 `o.judgedAtMs`）按裁定接受。
- 票面「偏大 0 次」不成立，测量见「票面数字」。
- 合并后门禁：`npm run check`（`6c546a018`）退出 0；55 个 spec 远端门禁（合并头 `33b7abdda`）279 条中 1 条间歇失败（`20h:431`），其余通过。

## 修法

规则：被动判定（漏判、强制 Miss、被动到期）的投递键 = 检测时刻（advance 里是 `trackTimeMs`，输入扫除里是输入时刻）。主动判定不变。判定结果、计分、`timeOffsetMs` 不变，只改入栈的键。

- taiko（`src/modes/taiko/TaikoRuleset.ts`）：`resolveHit` 收 `detectedAtMs`，`resolveStrong` 收 `keyAtMs`，鼓卷容器取 `trackTimeMs`；`sweepPassiveBefore` 在输入扫除里先推投递键（490 行）。
- osu（`src/modes/osu/OsuRuleset.ts`）：`judgeCircle`、`judgeSliderNested`、`judgeSpinnerTick`、`judgeSpinner` 收 `detectedAtMs`。
- mania（`src/modes/mania/ManiaRuleset.ts`）：`judgeTap`、`judgeHead`、`judgeTailAndBody`（经 `finishTailForcefully`）收 `detectedAtMs`。`judgeTailAndBody` 的计时量（831、886 行）仍是 `tailTime + rawOffset`；`applyBodyJudgement`、`applyHoldJudgement` 新增可选的 `detectedAtMs`，只用于记账键。
- catch（`src/modes/catch/CatchRuleset.ts`）：advance 入栈的键与 `o.judgedAtMs`（961 行）都取 `trackTimeMs`。

## 同款路径排查

排查用三种构造：定向构造（固定小谱面，跑 T 的网格，数改前抛错次数）；随机谱批（seed 4242，每模式 1500 张，每张 5 个随机 T，advance 与扫除各一次，共 7500 次）；站点还原（把该处改回 `time + (T − time)`，看随机批与用例是否变红）。还原后的计数不可加，只用来判断可达。

| 模式 | 站点 | 改前抛错（定向） | 还原该站点（随机批 7500 次） | 还原后变红的用例 | 结论 |
|---|---|---|---|---|---|
| taiko | 漏判 `resolveHit` | 判定栈探针 992 次（五个夹具合计，改后 0） | 未跑随机批 | tB：2 | 已修 |
| taiko | 强击 `resolveStrong` | 同上 | 未跑随机批 | tC：1 | 已修 |
| taiko | 鼓卷容器 | 同上 | 未跑随机批 | tA：3 | 已修 |
| osu | 转盘 `judgeSpinner` | 474（advance 与扫除各一） | 1 | 2 | 已修 |
| osu | 转盘刻度 `judgeSpinnerTick` | 定向构造 1 张谱在 T=2020.7 抛 | 6 | 4（含既有转盘用例） | 已修 |
| osu | 滑条嵌套 tick `judgeSliderNested` | 定向 16/120 组抛（头、圆圈、tick 同批） | 0（随机批未出现） | mOsS：新增用例红，其余 4 条绿 | 已修，已加回归用例 `a54b08058` |
| osu | 圆圈 `judgeCircle` | 0 抛（定向 1001 个 T） | 0 抛；键偏离（定向）：8/260、16/100、16/120 组 | mOsC：既有 tick 用例 2 条键断言红，新用例绿 | 键可达，抛错未复现（见下） |
| mania | 点 `judgeTap` | 94（外层整数尾之后的分数点） | 20 | 2 | 已修 |
| mania | 长条头 `judgeHead` | 94（分数长条头） | 12 | 1 | 已修 |
| mania | 嵌套长条的尾 | 188（内尾为分数时刻） | 0（随机谱很少生成嵌套长条） | 2 | 已修 |
| catch | advance 入栈 | 94（分数果子 1000.4 先于整数 1001） | 211（与改前一致） | 1 | 已修 |
| catch | 输入扫除 | 不可达：`applyInput`（`CatchRuleset.ts:383`）只记录位置与按键，不经过 `sweepPassiveBefore` | — | — | 不适用 |

- osu 嵌套节点站点：键偏离与抛错都可达。构造形状：滑条头 500.3、圆圈 520.8、滑条长 400 px、节拍 100.1 ms，tick 在 600.4。tick 被前面的头卡住，规范时刻取头的 650.3，早于圆圈的 670.8，所以 tick 先出批。在 T=2001.2 等处还原后抛（`mOsS`，16/120 组）。改后 0 抛。新增用例即这组夹具。
- osu 圆圈站点：还原后键偏离可达（定向转储中的偏离全部为 +1ulp，向上），但 3 种形状共 480 组都没有抛错。圆圈与节点之间的倒序只在节点站点还原时出现。这个站点保留改后的写法，推荐保留。
- mania 尾的随机批为 0，是因为随机谱很少生成「外层整数尾、内层分数尾」的嵌套长条，定向构造已经能抛。
- taiko 没有跑随机批，三个站点由定向构造覆盖，还原后各自变红。

## 验收（对照裁定第 3 条）

- 场景探针：`scenario-probe.txt` 末尾的 post-clamp 段。`gt` 94 个，改前抛 94，改后 0；`lt` 96 个，改后全部不抛。taiko 的产品代码自 `0ddc4648e` 起未改，这段结果仍然有效。
- 大跳单测：taiko「分数时刻的一次大跳」改前红、改后绿；mania、osu、catch 各有对应用例（见「测试与证据」）。
- 一次大跳与逐 1 ms 步进一致（`accept-post.txt`，改前 `accept-pre2.txt`）：6 个夹具的判定与计分 sha1 全部相同（A==B 6/6）。合并头上重跑的结果与此逐条相同（`accept-final.txt`）。
- 回退 seek 后再向前播放：C 与 B 的判定 sha1 在 mania、catch 上相同；catch 的 D（全新实例直接 seekTo T）与 B 相同；osu 两个夹具只有 `healthAtJudgement` 末位不同（差 ≤ 2.2e-16，改前即有，记入旁支）。taiko 的既有回退单测改前红、改后绿。catch 的新用例（推到 T 再推到更晚、回退到 T、再前进）改后绿。
- mania 长条的计时量（第三轮探针 `probe-r3-mania.tmp.mts.txt`，结果 `mania-tail-cmp-r3.txt`）：覆盖被动、按住到期、松手、强制判、NR、嵌套，共 12625 次运行、22437 步。基线走完的 12621 个运行里，计时、计分、状态逐位相同，改后不抛错。键差按条目计 225 条，全部在被动路径，各 1 ulp，全部向下，新键全部等于检测时刻 T。第二轮写的 2041 含 372 次重复计数，按条目计是 1669，两轮的网格不同，数字不能直接比。
- mania 嵌套长条（第三轮新发现）：4 个运行在改前抛 `JudgementStack monotonicity`（T = 1630.45）。同一次推进里列 1 的长条判定键为 T+1ulp，随后列 0 的键为 T。改后全部为 T，不抛。这 4 个运行不做逐位比较。
- 探针的限制：NR 只陈述测量结果（3600 个运行，T 超过尾的两倍，键相同）；FORCEMISS 的 8 个运行只证明路径和计时。
- 判定与计分：osu/mania/catch 探针、taiko 判定栈探针、分数时刻矩阵，都在 `a54b08058` 与 `e12de658d` 头上跑的；此后 mania 与 catch 的改动由上面两项覆盖。改前改后都不抛的行，sha1 全部相同。
- 328 矩阵：`post-clamp-matrix.txt` 与 `baseline-matrix.txt` 字节相同。

## 视觉时刻

- taiko：渲染读的对象字段由 `visualJudgedAtMs` 与 `tick.judgedAtMs` 写入，不经过入栈键，本票没改。逐位不变（代码为证）。
- catch：`o.judgedAtMs` 改为 `trackTimeMs`（961 行）。渲染器直接读它：`hitStateVisible`（`CatchPlayfieldRenderer.ts:1739`）、命中态 alpha（约 2047 行）、清盘、掉落和发光条目的 `startTimeMs`（2292、2321、2344 行）、`originMs`（2524 行）。改前是 `o.time + (trackTimeMs − o.time)`；只有 `o.time < trackTimeMs/2` 或 `o.time > 2·trackTimeMs` 时才可能差 1 ulp（Sterbenz 条件），也就是跳转和 seek。改后逐位等于 `trackTimeMs`。旧值为 T+1ulp 时，命中的果子在检测帧多画一帧，这一下的发光也会被同帧的后缀弹出删掉；改后这两种情形都消失。这一条是代码推出的，没有逐帧比对画面。`CatchPlayfieldRenderer.ts:575–584` 的注释已改为现状。
- osu：`circle.judgedAtMs` 与 `n.judgedAtMs` 由入栈键写入。转储（`visual-cmp.txt`）：可比的 22 组中，18 个对象字段与 33 处入栈键变化，全部是 T+1ulp → T，最大 2.27e-13 ms。
  - 判定文字的显示帧（第二轮第 6 项）：`writeJudgementText`（`osuFeedbackCurves.ts:502`）在 `tMs < hitMs` 时不画，`osuJudgementLayer.ts:205` 在 `dt < 0` 时跳过。检测那一帧的 `tMs` 就是 T。键为 T+1ulp 时文字被挡到下一帧；键恰为 T 后，T 当帧就画出，比以前早一帧。动画起点仍是同一判定时刻（相差 1ulp），曲线不变。这条是代码推出的，未做逐帧画面比对。
- mania：长条尾、身体、长条本身的计时量与基线逐位相同（第三轮探针：基线走完的 12621/12621）。变化只在被动判定的记账键（225 条，T+1ulp → T）。入栈键被 `ManiaPlayfieldRenderer.ts:1222–1225` 的爆炸窗口检查读取，窗口边界最多移动 1ulp。判定文字选择只读 `result` 与 `judgementProcessedTimeMs`。

结论：三处都是 1ulp 量级，mania 与 osu 实测方向都是 T+1ulp → T。按裁定接受。逐位不变需要为视觉字段另保留一条旧的运行最大值链，两条链会分叉，代价较高，不推荐。

## 票面数字（票面文件未改）

票面「偏小 20–30 次/百万、偏大 0 次」与测量不符。测量：随机十进制 (a, T)，比较 `a + (T − a)` 与 T。T ∈ [2a, 4a) 时偏小 38601 次/百万、偏大 38598 次/百万；T < 2a 时为零。所以「偏大 0 次」不成立，「偏小 20–30 次」无法复现。

## 39j（门禁与本机 24 像素）

- 合并头 `33b7abdda` 的 55 spec 门禁：39j 的 12 条全部通过，其中 `:214` 通过。
- 前几轮：`239aaae9d` 68 条通过（含 :214）；`e12de658d` 127 条通过（含 :214）；`a54b08058` 的 39j 12 条全部通过。
- 本机（`--gpu --trace off`）：67 通过，39j:214 失败，播放场带（y 190–402）有 24 个像素与内置外观不同。测试结果目录里只有 error-context.md，没有截图或差异图，位置无法得知。
- 判断：与本票无关，把握较高。依据：播放场读取的 taiko 对象字段本票未改；taiko 渲染器不读判定栈键；同一提交远端通过。原因未定位。要确认，在本机用 `f351ff71d` 复跑 `tests/39j-taiko-legacy-playfield.spec.ts:214`。

## 门禁

- `npm run check`：
  - 合并后第一次（`33b7abdda`）：退出非零。svelte-check 0 错误 0 警告；`tsc -p tsconfig.tests.json` 报 `src/modes/taiko/TaikoRuleset.passiveScan.test.mts:269` 的 TS2339（`judged` 不在联合类型上）。这是我新增的 taiko 用例的前置条件写法。之后的步骤没有执行。
  - 修复（`6c546a018`）：改为 `(objectsOf(r)[0] as { judged: boolean }).judged`，运行时不变。
  - `6c546a018` 上的完整 `npm run check`：退出 0。svelte-check 0 错误 0 警告；tsc 三个工程通过；单测 9765 条，9764 通过，0 失败，1 跳过（默认跳过的联网用例）；工具测试 9/9。
- 55 个 spec 远端 GPU 门禁（合并头 `fb1f5f7af`，标签 `c-taiko334-final2-8c368c3`）：280 条全部通过，flaky 0；`npm run check` 退出 0；20h ×10 为 90/90；39m ×10 为 110/110。
- 第二轮合并头 `33b7abdda` 上曾有 1 条失败（`tests/20h-mania-judgements.spec.ts:431`，读数 1.5000015），第三轮已修根因，见「旁支」第 8 条。
  - 20h:431 复跑：`6c546a018` 上 `tests/20h-mania-judgements.spec.ts` ×5，45 条全部通过，431 五次全过。该用例在 a54b08058 与 e12de658d 的全量门禁中也通过过。判定为间歇时序容差问题，不是本票回归：该用例的 Perfect 是主动按下，Miss 是被动的普通物件，这份夹具没有长条。
  - `6c546a018` 与 `33b7abdda` 之间只改了一个单测文件的类型标注，应用代码与 spec 文件相同。未对最终头整套重跑 55 spec。
- 39m 远端（修法头 `fda4ed40a`，整个 39m 文件 `--repeat-each=10`，标签 `c-taiko334-alone-39m-c066729-x10`）：110 条，110 通过，0 失败，0 flaky；「跟随圈（旧版）」10/10 通过。第三轮在 `fb1f5f7af` 上 39m ×10 为 110/110。

**39m 跟随圈（间歇失败，已修）**。

- 根因：测试的 `press` 取自 ruleset 处理按下的那一帧，可能比 `s1.t` 早几毫秒。渲染器（`OsuPlayfieldRenderer.ts:2629`）取 `max(tr.timeMs, s.startTime)`，动画从 `s1.t` 起算；测试的曲线却从 `press` 起算。在 `press` 与 `s1.t` 之间的采样点上，期望 alpha 比渲染的高约 0.05（容差 0.04）。17b 已有同样的钳位（`tests/17b-osu-play-feedback.spec.ts:648`），39m 没有。第三轮：启动前窗口 `[press, pressFx−1)` 不再跳过，画出来的样本断言 scale 1、alpha 0，没画出来的不断言。实测窗口宽 1.40、0、1.65 ms，窗口内样本数 0，所以这条断言只在窗口恰好有样本时执行，这几次运行没有执行到（leader 裁定保留，不为它改规格）。
- 修法（`fda4ed40a`）：测试里 `pressFx = Math.max(press, s1.t)`，过滤与 `dt` 都用它。
- 这不是采样时钟对齐的问题，前一版的说法已撤回。判定键也不是原因：对照头 `f9e0e3aeb`（osu 键还原为基线）上同一签名的失败出现过一次。

| 提交 | 运行 | 结果 |
|---|---|---|
| `f351ff71d`（基线） | 单独 ×4（整个 39m 文件） | 4/4 次通过 |
| `f9e0e3aeb`（对照） | 单独 ×5 | 4/5 次通过，1 失败（`S1 t=1503`） |
| `e12de658d` | 分块 ×1，单独 ×1 | 0/2 次通过（`S1 t=1510`、`S1 t=1502`） |
| `a54b08058` | 单独 ×5，全量 ×1 | 单独 4/5（1 失败，`S1 t=1511`），全量通过 |
| `fda4ed40a`（修法） | 单独 ×10 | 10/10 次通过 |

334 头上此前 7 次运行中 3 次失败，修后 10 次全部通过。

## 测试与证据

- 用例：
  - taiko `TaikoRuleset.passiveScan.test.mts` 共 9 条（新增「松开之后时刻更早的按下」，删掉 `TaikoRuleset.ts:490` 即红）。
  - osu `OsuRuleset.passiveKey.test.mts` 5 条（两条转盘刻度用例加了前置条件）。
  - mania `ManiaRuleset.passiveKey.test.mts` 5 条（未改）。
  - catch `CatchRuleset.passiveKey.test.mts` 2 条（新增 seekTo(T) 用例，基线红、改后绿）。
  - 39m：跟随圈的曲线用 `pressFx`。
- 红绿：taiko 松开用例的变异红（`red-green-taiko-release-mut.txt`）；catch 新用例（`red-green-catch-seek-{post,base}.txt`；基线在 `advance(T)` 处就抛）；osu 与 mania passiveKey 改后 5/5 与 5/5（`pk-osu-ticks-post.txt`）。
- 证据目录（相对本报告）：第二轮新增 `probe-mania-tail.tmp.mts.txt`、`probe-cmp-mania.tmp.mjs.txt`、`mania-tail-cmp.txt`、`accept-final.txt`（合并头重跑）、`red-green-taiko-release-mut.txt`、`red-green-catch-seek-{post,base}.txt`、`pk-osu-ticks-post.txt`；`check-summary.txt` 追加合并后的 check（第一次非零与修后）；`e2e-remote-summary.txt` 追加合并头 55 spec 门禁、39m ×10、20h 复跑。其余与前一版相同。
- 第三轮证据：同目录下的 `*-r3*` 文件。

## 旁支

1. 视觉上的 1ulp 变化（osu 对象字段、mania 栈键、catch 的 `o.judgedAtMs`）已按裁定接受。逐位不变需另做分叉，见「视觉时刻」。
2. osu 圆圈站点的键偏离可达、抛错未复现；保留或撤回由你定（推荐保留）。
3. 39j 本机 24 像素的原因未定（见「39j」）。
4. osu seek 回退后 `healthAtJudgement` 末位漂移（2.2e-16，改前即有，与 334 无关）。
5. osu、mania 没有单独的回退 seek 用例；`accept` 探针补了逐条对比。
6. `tests/327-seek-catchup-hud.spec.ts:126` 在 `0d806c3f1` 的一次门禁里失败，复跑 5 次全过，原因未查。
7. `CatchPlayfieldRenderer.ts:575–584` 的注释已在第三轮改为现状。
8. `tests/20h-mania-judgements.spec.ts` 的 1.5 ms 容差已修：期望改为 `(visibleFromMs − processedMs) + age + SETTLE_MS`，容差 0.05 ms。185 次读数的公式残差最大 4e-13 ms（`20h-ageMs-meas-r3.txt`）。
9. 39m 跟随圈的间歇失败已修（见「门禁」）。

## 合并

集成分支 `rebuild/lanes-2026-10-01` 的 `4acdc89e2`（含 333、310）并入本分支：`33b7abdda`，no-ff，只一次，无冲突。合并后的第一次 `npm run check` 的类型错误修在 `6c546a018`。合并后的门禁结果见「门禁」。
