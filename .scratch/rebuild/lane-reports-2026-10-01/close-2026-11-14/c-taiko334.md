# 334 报告：被动判定的投递键取检测时刻（残留已修；osu、mania、catch 同款一并修）

**分支与提交**：`impl/c-taiko334`。前一轮提交 `97c5de74c`（输入扫除推键）、`5f00c66a5`（注释与报告修正）、`239aaae9d`（合并集成分支）保留。本轮提交：`0ddc4648e`（taiko 键取检测时刻）、`0d806c3f1`（osu、mania、catch 同款）、`e12de658d`（同款补测用例）。之后的提交只改报告与证据，代码与 `e12de658d` 相同。集成分支 `rebuild/lanes-2026-10-01` 的最新 `f351ff71d` 已是本分支的祖先（`239aaae9d` 时已合并），本轮没有新的合并。

**结论**：残留已修。被动判定的投递键改取检测时刻 T，不再取 `time + (T − time)`。taiko 的 advance 与输入扫除、osu、mania、catch 的同款路径，改前抛「JudgementStack monotonicity violated」，改后全部不抛。场景探针 `gt` 构造 94/94 → 0（advance 与输入扫除），`lt` 96 个全部不抛。判定与计分不变：328 矩阵 60 次快照与基线逐行相同；改前改后都不抛的行，结果与计分 sha1 全部相同。`CatchPlayfieldRenderer.ts:580–582` 仍需要（见「旁支」）。票面「偏大 0 次」不成立，测量见「票面数字」。

## 修法

规则：被动判定（漏判、强制 Miss、被动到期）的投递键 = 检测时刻（advance 里是 `trackTimeMs`，输入扫除里是输入时刻）。主动判定不变。`timeOffsetMs`、视觉判定时刻（`visualJudgedAtMs`）、判定结果与计分都不变，只改入栈的键。

- taiko（`src/modes/taiko/TaikoRuleset.ts`）：`resolveHit` 收 `detectedAtMs`，`resolveStrong` 收 `keyAtMs`，鼓卷容器的键取 `trackTimeMs`。
- osu（`src/modes/osu/OsuRuleset.ts`）：`judgeCircle`、`judgeSliderNested`、`judgeSpinnerTick`、`judgeSpinner` 收 `detectedAtMs`，被动调用传入。
- mania（`src/modes/mania/ManiaRuleset.ts`）：`judgeTap`、`judgeHead`、`judgeTailAndBody`（经 `finishTailForcefully`）收 `detectedAtMs`。
- catch（`src/modes/catch/CatchRuleset.ts`）：advance 里入栈的键取 `trackTimeMs`；`o.judgedAtMs` 不变。

## 同款路径排查

排查用两种构造。定向构造：固定的小谱面，在 `advance(T)` 或输入扫除里跑 T 的网格，数改前的抛错次数。随机谱批：seed 4242，每模式 1500 张随机谱，每张 5 个随机 T，advance 与输入扫除各一次（共 7500 次）。站点还原：把该处改回 `time + (T − time)`，看随机批与用例是否变红。还原后的计数不可加（键之间相互影响），只用来判断可达。

| 模式 | 站点 | 改前抛错（定向） | 还原该站点后（随机批，7500 次） | 还原后变红的用例 | 结论 |
|---|---|---|---|---|---|
| taiko | 漏判 `resolveHit` | 判定栈探针 992 次（五个夹具合计，改后 0） | 未跑随机批 | tB：2 | 已修 |
| taiko | 强击 `resolveStrong` | 同上 | 未跑随机批 | tC：1 | 已修 |
| taiko | 鼓卷容器 | 同上 | 未跑随机批 | tA：3 | 已修 |
| osu | 转盘 `judgeSpinner` | 474（advance 与扫除各一） | 1 | 2 | 已修 |
| osu | 转盘刻度 `judgeSpinnerTick` | 定向构造 1 张谱在 T=2020.7 抛 | 6 | 4（含既有转盘用例） | 已修 |
| osu | 圆圈 `judgeCircle` | 0（定向 1001 个 T；随机 0） | 0 | 无 | 未复现，见下 |
| osu | 滑条节点 `judgeSliderNested` | 0（定向 1001 个 T；随机 0） | 0 | 无 | 未复现，见下 |
| mania | 点 `judgeTap` | 94（外层整数尾之后的分数点，advance 与扫除各 1001 个 T） | 20 | 2 | 已修 |
| mania | 长条头 `judgeHead` | 94（同上，分数长条头） | 12 | 1 | 已修 |
| mania | 嵌套长条的尾 | 188（内尾为分数时刻，advance 与扫除各一） | 0（随机批很少生成嵌套长条） | 2 | 已修 |
| catch | advance 入栈 | 94（分数果子 1000.4 先于整数 1001） | 211（与改前一致） | 1 | 已修 |
| catch | 输入扫除 | 不可达：`applyInput`（`CatchRuleset.ts:383`）只记录位置与按键，不判定，没有 `sweepPassiveBefore` | — | — | 不适用 |

- osu 圆圈与滑条节点：定向构造与随机批都没有抛错，还原后也不变红，所以这两处没有被证明可达。它们仍然用同一条规则（同一个 `detectedAtMs` 参数，结果中性：改前改后的 sha1 相同）。原因未查清。保留还是撤回（各一行）由你定，推荐保留，保持被动键规则统一。
- mania 尾的随机批为 0 是因为随机谱很少生成「外层整数尾、内层分数尾」的嵌套长条，定向构造已经能抛。
- taiko 没有跑随机批，三个站点都由定向构造（判定栈探针、单测）覆盖，还原后各自变红。

## 验收（对照裁定第 3 条）

- 场景探针：`scenario-probe.txt` 末尾追加「post-clamp」段。`gt` 构造 94 个，改前 advance 与释放各抛 94，改后 0；`lt` 96 个，改后全部不抛。
- 大跳单测：taiko「分数时刻的一次大跳（T ≥ 2·最早分数时刻）」改前红、改后绿。mania 外层长条后的分数点与长条头（advance 与输入扫除）、osu 转盘刻度（advance 与输入扫除）、catch 果子（advance）各有用例。
- 328 矩阵：`post-clamp-matrix.txt` 与 `baseline-matrix.txt` 字节相同（60 次快照逐行相同，另有一行汇总）。
- 判定与计分：osu/mania/catch 探针（23 组 × 1982 个 T）、taiko 判定栈探针（19920 次）、分数时刻矩阵（120 行）。改前改后都不抛的行，结果与计分的 sha1 全部相同，0 处不同。
- 回退 seek 后再向前播放一致：taiko 单测「大跳之后回退 seek，再向前逐帧播放，结果与从头逐帧播放到同一时刻一致」改前红、改后绿。osu、mania、catch 没有单独的回退用例，这一条只对 taiko 有直接证据。

## 票面数字（票面文件未改）

票面「偏小 20–30 次/百万、偏大 0 次」与测量不符。测量：随机十进制 (a, T)，比较 `a + (T − a)` 与 T。T ∈ [2a, 4a) 时偏小 38601 次/百万、偏大 38598 次/百万；T < 2a 时为零。所以「偏大 0 次」不成立，「偏小 20–30 次」无法复现（来源未知）。

## 39j（门禁与本机 24 像素）

- 远端 GPU 门禁（`239aaae9d`，taiko 14 个 spec，68 条）：68 通过，其中 `tests/39j-taiko-legacy-playfield.spec.ts:214` 在块 2 通过。
- 最终门禁（`e12de658d`）：127 通过，0 失败，含 `tests/39j-taiko-legacy-playfield.spec.ts:214`（块 2 通过）。
- 本机（`--gpu --trace off`）：67 通过，39j:214 失败，播放场带（y 190–402）有 24 个像素与内置外观不同。`.tmp/334-results` 里这条只有 error-context.md（失败断言与源码），没有截图或差异图，所以 24 个像素的位置无法得知。
- 判断：与本票无关，把握较高。依据：(1) 本票只改判定栈的入栈键，渲染读的是视觉判定时刻 `target.judgedAtMs`（`src/modes/taiko/TaikoRuleset.ts` `resolveHit` 里的 `visualJudgedAtMs`），它仍由 `timeOffsetMs` 算，没有改；(2) 键的变化只在判定栈里，且不超过 1 ulp；(3) 同一提交远端 GPU 通过。原因未定位，本机没有复跑（浏览器锁被别的段占用）。
- 要确认的话：在本机用 `f351ff71d`（本票之前的集成分支）跑一次 `tests/39j-taiko-legacy-playfield.spec.ts:214`。同样是 24 像素，则是环境问题，与本票无关；通过，则是本机偶发，需另查。记入旁支。

## 门禁

- `npm run check`：
  - `0d806c3f1`：退出 0。svelte-check 0 错误、0 警告；单测 9723 条，9722 通过，0 失败，1 跳过（默认跳过的联网用例，需 `OW_NET_FIXTURES=1`，与本票无关）；工具测试 9/9。
  - `e12de658d`（最终头）：退出 0。svelte-check 0 错误、0 警告；单测 9728 条，9727 通过，0 失败，1 跳过（同上）；工具测试 9/9。
- 远端 GPU 回归，26 个 spec：taiko 14 个（全部 taiko 的 e2e），加 osu、mania、catch 中与判定、连击、seek 相关的 12 个（清单见证据目录的 `manifest-final.txt`）：
  - `0d806c3f1`：125 通过，1 失败。失败的是 `tests/327-seek-catchup-hud.spec.ts:126`（「C. 稳态游玩时悬停检测不每帧扫描动画」）：2 s 内 `getAnimations` 调用 117 次，rAF 120 帧，断言要求不超过 48。这条与判定键无关（它测的是横幅的悬停检测）。之后在 `0d806c3f1` 上把这条用例单独复跑 5 次（`--repeat-each=5`）全部通过，在 pre-334 的 `f351ff71d` 上也复跑 5 次全部通过（另外整个 327 文件在 `f351ff71d` 上通过 1 次）。最终头的完整门禁里这条通过。判断：偶发，未复现，不是本轮改动引起的确定性失败（这条只测悬停检测的每帧扫描，本轮没有碰这段代码）。记入旁支。
  - `e12de658d`（最终头）：127 通过，0 失败（块 1 50、块 2 42、块 3 35）；含 39j:214（块 2 通过）与 327 C（块 3 通过）。

## 测试与证据

- 新增用例：taiko `TaikoRuleset.passiveScan.test.mts` 共 8 条（328 两条，334 六条；本轮新增 5 条，改前红）；`OsuRuleset.passiveKey.test.mts` 4 条；`ManiaRuleset.passiveKey.test.mts` 5 条；`CatchRuleset.passiveKey.test.mts` 1 条。三个 passiveKey 文件合计 10 条，改后全绿，改前全红。
- 单点还原（一处改回旧写法，只该模式红）：taiko tA、tB、tC；osu mOsP、mOsK；mania mMaT、mMaH、mMaL；catch mCaS。结果见下面的证据。
- 证据目录（`c-taiko334/`，相对本报告的路径）：
  - 红绿：`red-green-taiko-{pre,post,tA,tB,tC}.txt`、`red-green-omc-{pre,post,mOs,mMs,mCs}.txt`、`red-green-pk-{post,pre,mOsK,mOsP,mMaT,mMaH,mMaL,mCaS}.txt`。
  - 场景：`scenario-probe.txt`（改前、`239aaae9d`、末尾追加的 post-clamp 段）。
  - 矩阵：`baseline-matrix.txt`、`post-clamp-matrix.txt`、`matrix-compare.txt`、`fractional-matrix-{pre,post}.txt`。
  - 探针汇总：`stackdump-summary.txt`（taiko 判定栈，19920 次）、`omc-summary.txt`（osu/mania/catch）、`reach-random-*.txt`（随机谱批）、`reach-mania-tapbeforehead-{pre,post}.txt`（mania 点与头的定向构造）。
  - 单测与检查：`unit-summary.txt`、`check-summary.txt`（末尾追加 `e12de658d` 段）、`e2e-remote-summary.txt`（末尾追加最终门禁段）、`e2e-local-summary.txt`（39j 本机失败）。
  - 探针原文：`probe-*.txt`，存为 `.txt`；改回 `.mts`/`.mjs`/`.sh` 后可跑，导入路径相对探针所在目录的 `../../src/`。

## 旁支

1. 39j 本机 24 像素的原因未定（见上）。要确认，需要在本机用 `f351ff71d` 复跑该用例。
2. osu 圆圈与滑条节点站点未复现。保留或撤回由你定（推荐保留）。
3. osu、mania、catch 没有单独的回退 seek 用例，回退一致性只有 taiko 的直接证据。
4. `tests/327-seek-catchup-hud.spec.ts:126`（悬停检测不每帧扫描）在 `0d806c3f1` 的一次门禁里失败（117 次 > 48），之后复跑 5 次全过，基线复跑也全过。没有复现，原因未查。若再出现，查这条用例的 `getAnimations` 扫描在什么时序条件下触发。
5. `CatchPlayfieldRenderer.ts:580–582` 仍需要：渲染器自己从 `judgedAtMsOf(result)` 推导起始时刻（减加），这条修改没有动它，注释描述的舍入仍在。是否改成插入有序，另议。

## 合并

集成分支 `rebuild/lanes-2026-10-01` 的最新 `f351ff71d` 已是本分支的祖先（`239aaae9d` 时合并过），本轮没有新的合并提交。
