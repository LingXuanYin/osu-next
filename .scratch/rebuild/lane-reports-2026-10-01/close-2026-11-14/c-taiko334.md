# 334 报告：被动判定的投递键取检测时刻（残留已修；osu、mania、catch 同款一并修）

**分支与提交**：`impl/c-taiko334`。前几轮提交 `97c5de74c`（输入扫除推键）、`5f00c66a5`（注释与报告修正）、`239aaae9d`（合并集成分支）保留。本轮代码提交：`0ddc4648e`（taiko）、`0d806c3f1`（osu、mania、catch）、`e12de658d`（同款补测用例）、`a54b08058`（osu 滑条嵌套 tick 的回归用例）。证据与报告提交：`<pruned>`、`e5f451ce5`、`02d908ff5`，以及之后一次只改报告与门禁汇总的文档提交。代码头是 `a54b08058`，应用代码与 `e12de658d` 相同，只多了一个测试文件；远端最终回归与 `npm run check` 都在 `a54b08058` 上跑的。集成分支 `rebuild/lanes-2026-10-01` 的 `f351ff71d` 仍是本分支的祖先，没有需要合并的新提交。

**结论**：
- 被动判定的投递键改为检测时刻 T，不再取 `time + (T − time)`。改前抛「JudgementStack monotonicity violated」的同款路径，改后全部不抛：taiko 的漏判、强击、鼓卷；osu 的转盘、转盘刻度、滑条嵌套 tick（嵌套 tick 与圆圈同批时抛）；mania 的点、长条头、嵌套尾；catch 的 advance。catch 的输入扫除不可达（`CatchRuleset.ts:383`）。
- 场景探针 `gt` 构造 94/94 → 0（advance 与输入扫除），`lt` 96 个全部不抛。
- 判定与计分不变：328 矩阵 60 次快照与基线逐行相同；改前改后都不抛的行，判定结果与计分的 sha1 全部相同。
- 远端最终回归（`a54b08058`，55 个 spec，含 `39j:214`）全部通过，280 条，0 失败。39m「跟随圈」用例间歇失败：在 334 头与 osu 键还原的对照头上都出现，签名相同，与 osu 键的改动无关，待你裁定处理方式（见「门禁」）。
- 视觉判定时刻没有逐位不变，需要你裁定。osu 圆圈与嵌套节点的 `judgedAtMs`（渲染读取）在 28 组（夹具, T）中有 18 个字段，从 T+1ulp 变为 T，最大 2.27e-13 ms；mania 的判定栈键被渲染的爆炸窗口检查读取，同样是 1ulp 量级（代码为证，未逐值测）。taiko、catch 的渲染字段不变（代码为证）。详见「视觉时刻」。
- 票面「偏大 0 次」不成立，测量见「票面数字」。

## 修法

规则：被动判定（漏判、强制 Miss、被动到期）的投递键 = 检测时刻（advance 里是 `trackTimeMs`，输入扫除里是输入时刻）。主动判定不变。判定结果、计分、`timeOffsetMs` 不变，只改入栈的键。osu 的对象字段 `judgedAtMs` 与入栈键取同一个值，见「视觉时刻」。

- taiko（`src/modes/taiko/TaikoRuleset.ts`）：`resolveHit` 收 `detectedAtMs`，`resolveStrong` 收 `keyAtMs`，鼓卷容器的键取 `trackTimeMs`。
- osu（`src/modes/osu/OsuRuleset.ts`）：`judgeCircle`、`judgeSliderNested`、`judgeSpinnerTick`、`judgeSpinner` 收 `detectedAtMs`，被动调用传入。
- mania（`src/modes/mania/ManiaRuleset.ts`）：`judgeTap`、`judgeHead`、`judgeTailAndBody`（经 `finishTailForcefully`）收 `detectedAtMs`。
- catch（`src/modes/catch/CatchRuleset.ts`）：advance 里入栈的键取 `trackTimeMs`；`o.judgedAtMs` 不变。

## 同款路径排查

排查用三种构造。定向构造：固定的小谱面，在 `advance(T)` 或输入扫除里跑 T 的网格，数改前的抛错次数。随机谱批：seed 4242，每模式 1500 张随机谱，每张 5 个随机 T，advance 与输入扫除各一次（共 7500 次）。站点还原：把该处改回 `time + (T − time)`，看随机批与用例是否变红。还原后的计数不可加（键之间相互影响），只用来判断可达。

| 模式 | 站点 | 改前抛错（定向） | 还原该站点（随机批 7500 次） | 还原后变红的用例 | 结论 |
|---|---|---|---|---|---|
| taiko | 漏判 `resolveHit` | 判定栈探针 992 次（五个夹具合计，改后 0） | 未跑随机批 | tB：2 | 已修 |
| taiko | 强击 `resolveStrong` | 同上 | 未跑随机批 | tC：1 | 已修 |
| taiko | 鼓卷容器 | 同上 | 未跑随机批 | tA：3 | 已修 |
| osu | 转盘 `judgeSpinner` | 474（advance 与扫除各一） | 1 | 2 | 已修 |
| osu | 转盘刻度 `judgeSpinnerTick` | 定向构造 1 张谱在 T=2020.7 抛 | 6 | 4（含既有转盘用例） | 已修 |
| osu | 滑条嵌套 tick `judgeSliderNested` | 定向 16/120 组抛（头、圆圈、tick 同批，见下） | 0（随机批未出现） | mOsS：新增用例红（抛错），其余 4 条绿 | 已修，已加回归用例 `a54b08058` |
| osu | 圆圈 `judgeCircle` | 0 抛（定向 1001 个 T） | 0 抛；键偏离（定向）：8/260、16/100、16/120 组 | mOsC：既有 tick 用例 2 条键断言红，新用例绿 | 键可达，抛错未复现（见下） |
| mania | 点 `judgeTap` | 94（外层整数尾之后的分数点，advance 与扫除各 1001 个 T） | 20 | 2 | 已修 |
| mania | 长条头 `judgeHead` | 94（同上，分数长条头） | 12 | 1 | 已修 |
| mania | 嵌套长条的尾 | 188（内尾为分数时刻，advance 与扫除各一） | 0（随机谱很少生成嵌套长条） | 2 | 已修 |
| catch | advance 入栈 | 94（分数果子 1000.4 先于整数 1001） | 211（与改前一致） | 1 | 已修 |
| catch | 输入扫除 | 不可达：`applyInput`（`CatchRuleset.ts:383`）只记录位置与按键，不判定，不经过 `sweepPassiveBefore` | — | — | 不适用 |

- osu 嵌套节点站点：键偏离与抛错都可达。构造形状：滑条头 500.3、圆圈 520.8、滑条长 400 px、节拍 100.1 ms，tick 在 600.4。这个 tick 被它前面的头卡住，规范时刻取头的 650.3，早于圆圈的 670.8，所以 tick 先出批。在 T=2001.2、2001.3、2024.2、2024.3 等处，还原后抛「单调性被违反」（`mOsS`，16/120 组；改前 pre2 同一形状同样抛）。改后 0 抛。新增用例即这组夹具（`OsuRuleset.passiveKey.test.mts`，T=2001.2）：在 `mOsS` 上红，改后绿，改前（pre2）红。
- osu 圆圈站点：还原后键偏离可达（定向转储中的偏离全部为 +1ulp，向上），但圆圈站点还原后 3 种形状共 480 组都没有抛错。抛错要求后调用、先出批的判定键严格高于先调用的键。被动圆圈的规范时刻是 end + 同一阈值（`judgementProcessedTimeMs`），按时间调用，出批序与调用序一致，不会倒序。圆圈与节点之间的倒序只在节点站点还原时出现（`mOsS` 形状 3），圆圈站点还原（`mOsC`）在同一形状下 0 抛。这个站点保留改后的写法，推荐保留（规则统一，键偏离已有用例覆盖）。
- mania 尾的随机批为 0 是因为随机谱很少生成「外层整数尾、内层分数尾」的嵌套长条，定向构造已经能抛。
- taiko 没有跑随机批，三个站点由定向构造覆盖（判定栈探针、单测），还原后各自变红。

## 验收（对照裁定第 3 条）

- 场景探针：`scenario-probe.txt` 末尾的 post-clamp 段。`gt` 构造 94 个，改前 advance 与释放各抛 94，改后 0；`lt` 96 个，改后全部不抛。
- 大跳单测：taiko「分数时刻的一次大跳（T ≥ 2·最早分数时刻）」改前红、改后绿；mania 外层长条后的分数点与长条头（advance 与输入扫除）、osu 转盘刻度（advance 与输入扫除）、osu 滑条嵌套 tick（advance）、catch 果子（advance）各有用例。
- 一次大跳与逐 1 ms 步进一致（`accept-post.txt`，`accept-pre2.txt` 为改前）：6 个夹具（osu 2、mania 3、catch 1）在 T 处，大跳（A）与逐 1 ms 步进（B）的判定结果与计分 sha1 全部相同（A==B 6/6）。改前大跳抛错 5/6（osu 转盘刻度不抛，但键偏离）。
- 回退 seek 后再向前播放：C（大跳到 T，回退到 tb，逐 1 ms 到 T）与 B（逐 1 ms 到 T）。mania 与 catch 的判定 sha1 相同（C==B）。catch 另有 D（全新实例直接 seekTo T）与 B 相同。osu 两个夹具逐条比较（`seekdiff-post.txt`）：判定类型、连击、timeOffsetMs、键全部相同，只有 `healthAtJudgement` 的末位不同（spin-circle 5 条、ticks 8 条，差 ≤ 2.2e-16）。这个末位差改前也有（ticks 夹具改前改后的 C 哈希相同，`accept-pre2.txt`），不是本票引入的，记入旁支。taiko 的既有单测「大跳之后回退 seek，再向前逐帧播放，结果与从头逐帧播放到同一时刻一致」改前红、改后绿。
- 判定与计分：osu/mania/catch 探针（23 组 × 1982 个 T）、taiko 判定栈探针（19920 次）、分数时刻矩阵（120 行）。改前改后都不抛的行，结果与计分的 sha1 全部相同，0 处不同。
- 328 矩阵：`post-clamp-matrix.txt` 与 `baseline-matrix.txt` 字节相同（60 次快照逐行相同，另有一行汇总）。

## 视觉时刻

渲染读取的时刻，按模式：

- taiko：渲染读的对象字段由 `visualJudgedAtMs`（`resolveHit`，`TaikoRuleset.ts:815–818`）与 `tick.judgedAtMs = atTimeMs`（`:922`）写入，不经过入栈键。这两处的值只由 `timeOffsetMs` 与原始时刻算出，本票没有改动。osu、taiko、catch 的渲染器文件中没有 `judgementAt`、`judgementCount`、`judgementStack` 的读取（grep 为证）。结论：逐位不变（代码为证，未跑转储对比）。
- catch：对象字段 `o.judgedAtMs = judgedAtMsOf(result)`（`CatchRuleset.ts:960`）不变；渲染器不读判定栈键（`CatchPlayfieldRenderer.ts:580` 只是注释）。结论：逐位不变（代码为证）。
- osu：`circle.judgedAtMs`（`OsuRuleset.ts:1685`）与 `n.judgedAtMs`（`:2066`）由入栈键写入，渲染器读取（`OsuPlayfieldRenderer.ts` 多处）。被动判定的键改为 T 后，原来是 T+1ulp 的值变为 T。转储（`visual-cmp.txt`，改前 `visual-pre2.txt` 与改后 `visual-post.txt`）：可比的 22 组（夹具 × T，两边都不抛）中，18 个对象字段与 33 处入栈键变化，全部是 T+1ulp → T，最大 2.27e-13 ms。只还原圆圈站点（`mOsC`）复现同样的 18 处；只还原节点站点（`mOsS`）在这些夹具上 0 处（节点的偏离出现在上面的形状搜索里，`inv-search-mOsS.txt`）。结论：不逐位不变。
- mania：入栈键被 `ManiaPlayfieldRenderer.ts:1222–1225` 的爆炸窗口检查读取（`entry.judgedAtMs < windowStart`），改后键为 T，改前为 T+1ulp，同向。同一渲染器 2630 行起的判定文字选择只读 `result` 与 `judgementProcessedTimeMs`，不读键。mania 的对象字段不经过入栈键。结论：不逐位不变，变化只影响窗口边界上 1ulp 之内的判定（代码为证，未逐值测；改前 mania 夹具抛错，没有可比的转储）。

需要裁定：osu 与 mania 的视觉时刻有 1ulp 级变化，方向全部是 T+1ulp → T。这是改键的直接结果，因为 osu 的对象字段就是那个键。要做到逐位不变，需要为视觉字段另保留一条旧的运行最大值链，两条链会分叉，代价较高。推荐接受：变化量 2.3e-13 ms，远低于任何可见的分辨率；理论上可能影响取帧的边界，未测。若你要求逐位不变，我再做那条分叉的改法。

## 票面数字（票面文件未改）

票面「偏小 20–30 次/百万、偏大 0 次」与测量不符。测量：随机十进制 (a, T)，比较 `a + (T − a)` 与 T。T ∈ [2a, 4a) 时偏小 38601 次/百万、偏大 38598 次/百万；T < 2a 时为零。所以「偏大 0 次」不成立，「偏小 20–30 次」无法复现（来源未知）。

## 39j（门禁与本机 24 像素）

- 远端 GPU 门禁（`239aaae9d`，taiko 14 个 spec，68 条）：68 通过，其中 `tests/39j-taiko-legacy-playfield.spec.ts:214` 在块 2 通过。
- 最终门禁（`e12de658d`）：127 通过，0 失败，含 `tests/39j-taiko-legacy-playfield.spec.ts:214`（块 2 通过）。
- 最终回归（`a54b08058`，55 个 spec）：`tests/39j-taiko-legacy-playfield.spec.ts` 的 12 条全部通过，`:214` 在块 2 通过。
- 本机（`--gpu --trace off`）：67 通过，39j:214 失败，播放场带（y 190–402）有 24 个像素与内置外观不同。`.tmp/334-results` 里这条只有 error-context.md（失败断言与源码），没有截图或差异图，所以 24 个像素的位置无法得知。
- 判断：与本票无关，把握较高。依据：(1) 播放场渲染读取的 taiko 对象字段由 `visualJudgedAtMs` 与 `atTimeMs` 写入，本票没有改这些值（见「视觉时刻」）；(2) taiko 渲染器不读判定栈键（grep 为证）；(3) 同一提交远端 GPU 通过。原因未定位，本机没有复跑（浏览器锁被别的段占用）。
- 要确认的话：在本机用 `f351ff71d`（本票之前的集成分支）跑一次 `tests/39j-taiko-legacy-playfield.spec.ts:214`。同样失败则是环境问题，与本票无关；通过则是本机偶发，需另查。记入旁支。

## 门禁

- `npm run check`（`a54b08058`，最终代码头）：退出 0。svelte-check 0 错误、0 警告；单测 9729 条，9728 通过，0 失败，1 跳过（默认跳过的联网用例，需 `OW_NET_FIXTURES=1`，与本票无关）；工具测试 9/9。（`e12de658d`：单测 9728 条，9727 通过。）
- 远端 GPU 回归，26 个 spec（`manifest-final.txt`：taiko 14 个，加 osu、mania、catch 中与判定、连击、seek 相关的 12 个）：
  - `0d806c3f1`：125 通过，1 失败。失败的是 `tests/327-seek-catchup-hud.spec.ts:126`（「C. 稳态游玩时悬停检测不每帧扫描动画」）：2 s 内 `getAnimations` 调用 117 次，rAF 120 帧，断言要求不超过 48。这条与判定键无关（它测的是横幅的悬停检测）。之后在 `0d806c3f1` 上把这条用例单独复跑 5 次（`--repeat-each=5`）全部通过，在 pre-334 的 `f351ff71d` 上也复跑 5 次全部通过。判断：偶发，未复现，不是本轮改动引起的确定性失败。记入旁支。
  - `e12de658d`：127 通过，0 失败（块 1 50、块 2 42、块 3 35）；含 39j:214（块 2 通过）与 327 C（块 3 通过）。
- 另 29 个 spec（osu、mania、catch 的其余 spec，`rest-omc-specs.txt`）在 `e12de658d` 上的远端回归：块 1 56 通过、块 2 40 通过、块 3 56 通过、1 失败（`39m-osu-legacy-feedback.spec.ts` 的「跟随圈（旧版）」，见下）。
- 最终头 `a54b08058` 的远端回归（上面两份清单合并，55 个 spec，六块）：全部通过，280 条，0 失败、0 flaky（块 1 50、块 2 42、块 3 59、块 4 53、块 5 48、块 6 28）。`39j:214` 在块 2 通过。其中 39m 在这次全量里通过。
- 39m 跟随圈用例（间歇失败，待你裁定）。该用例在 334 头上间歇失败，在 osu 键还原的对照头上也失败过。运行记录（`e2e-remote-summary.txt` 有原始汇总）：

| 提交 | 运行 | 结果 |
|---|---|---|
| `f351ff71d`（基线，334 之前） | 单独 ×4 | 通过 4/4 |
| `f9e0e3aeb`（对照：`a54b08058` 的 osu 规则集还原为基线，其余不变） | 单独 ×5 | 通过 4/5，1 失败（`S1 t=1503`） |
| `e12de658d` | 分块（rest 第 3 块）×1，单独 ×1 | 0/2 通过（`S1 t=1510`、`S1 t=1502`） |
| `a54b08058`（最终头） | 单独 ×5，全量（55 spec）×1 | 单独 4/5 通过（1 失败，`S1 t=1511`），全量通过 |

失败签名相同：同一条断言，渲染读到的 alpha 比期望低约 0.05（容差 0.04），等价于渐隐比期望早约 4.6–5.6 ms 开始。期望用的 B 与渲染的锚点是同一个字段（`OsuPlayfieldRenderer.ts:2634` 的 `n.judgedAtMs`，测试的 `broke.judgedAtMs`），所以偏差来自采样时钟与渲染时钟的对齐，不来自判定键。334 对 osu 的改动只有键的表达式（每处至多 1ulp，见「视觉时刻」）。对照头同样失败，所以不归因于 334。统计上：334 头 3/8 次失败，对照 1/5，基线 0/4。样本少，差异不显著，只能说 334 与基线的失败率没有可分辨的差别。建议：按已知间歇失败处理，另开票修这条用例的采样对齐；若你要求在 334 内修，我再查渲染时钟与采样时钟的来源。

## 测试与证据

- 新增用例：taiko `TaikoRuleset.passiveScan.test.mts` 共 8 条（328 两条，334 六条；本轮新增 5 条，改前红）；`OsuRuleset.passiveKey.test.mts` 5 条（转盘 2、刻度 2、滑条嵌套 tick 1，后者是 `a54b08058` 新增）；`ManiaRuleset.passiveKey.test.mts` 5 条；`CatchRuleset.passiveKey.test.mts` 1 条。三个 passiveKey 文件合计 11 条。
- 红绿：osu 文件改后 `red-green-pk-nested-post.txt` 5/0；改前（pre2）`red-green-pk-nested-pre2.txt` 0/5。早期的三文件汇总：改后 `red-green-pk-post.txt` 全绿，改前 `red-green-pk-pre.txt` 全红。
- 单点还原（一处改回旧写法，只该模式红）：taiko tA、tB、tC；osu mOsP、mOsK、mOsC（圆圈）、mOsS（节点，`red-green-pk-nested-mOsS.txt` 4/1）；mania mMaT、mMaH、mMaL；catch mCaS。结果见证据目录。
- 证据目录（`c-taiko334/`，相对本报告的路径）：
  - 红绿：`red-green-taiko-{pre,post,tA,tB,tC}.txt`、`red-green-omc-{pre,post,mOs,mMs,mCs}.txt`、`red-green-pk-{post,pre,mOsK,mOsP,mMaT,mMaH,mMaL,mCaS}.txt`、`red-green-pk-nested-{post,pre2,mOsS,mOsC}.txt`。
  - 场景与大跳：`scenario-probe.txt`（改前、`239aaae9d`、末尾追加的 post-clamp 段）、`accept-{post,pre2}.txt`（大跳、逐 1 ms、回退 seek、catch 直接 seekTo）。
  - seek 逐条对比：`seekdiff-{post,pre2}.txt`（`seekdiff-pre2.txt` 在 spin-circle 夹具的大跳处抛错，与 `accept-pre2.txt` 一致，只有改前的那一条不可比）。
  - 视觉时刻：`visual-{post,pre2,mOsS,mOsC}.txt`（每个 (夹具, T) 对象图里所有 judgedAtMs 的路径与值）、`visual-cmp.txt`（逐路径比较与变化方向）。
  - 同款形状搜索：`inv-search-{post,pre2,mOsS,mOsC}.txt`（(1) 头先于 tick 入批；(2) 圆圈先于 tick；(3) 头、圆圈、tick 同批）。
  - 矩阵：`baseline-matrix.txt`、`post-clamp-matrix.txt`、`matrix-compare.txt`、`fractional-matrix-{pre,post}.txt`。
  - 探针汇总：`stackdump-summary.txt`（taiko 判定栈，19920 次）、`omc-summary.txt`（osu/mania/catch）、`reach-random-*.txt`（随机谱批）、`reach-mania-tapbeforehead-{pre,post}.txt`（mania 点与头的定向构造）。
  - 单测与检查：`unit-summary.txt`、`check-summary.txt`（末尾追加 `e12de658d` 与 `a54b08058` 段）、`e2e-remote-summary.txt`（末尾追加 `e12de658d` 与 `a54b08058` 的远端门禁汇总，以及 39m 的重复运行，由远端产物生成）、`e2e-local-summary.txt`（39j 本机失败）。
  - 探针原文：`probe-*.txt`，存为 `.txt`；改回 `.mts`/`.mjs`/`.sh` 后可跑，导入路径相对探针所在目录的 `../../src/`。本轮新增的有 `probe-accept.tmp.mts.txt`、`probe-visual.tmp.mts.txt`、`probe-cmp-visual.tmp.mjs.txt`、`probe-dir.tmp.mjs.txt`、`probe-inv.tmp.mts.txt`、`probe-inv3.tmp.mts.txt`、`probe-seekdiff2.tmp.mts.txt`。

## 旁支

1. 视觉时刻的 1ulp 变化（osu 对象字段、mania 栈键）需要你裁定；推荐接受，若要逐位不变，需另做分叉（见「视觉时刻」）。
2. osu 圆圈站点的键偏离可达、抛错未复现；保留或撤回由你定（推荐保留，见「同款路径排查」）。
3. 39j 本机 24 像素的原因未定（见「39j」）。要确认，需要在本机用 `f351ff71d` 复跑该用例。
4. osu seek 回退后 `healthAtJudgement` 的末位漂移（2.2e-16 量级，改前即有，与 334 无关）。不改变判定类型、连击、时刻或键；是否收敛另议。
5. osu、mania、catch 没有单独的回退 seek 用例（只有 taiko 有）；本轮用 `accept` 探针补了逐条对比，结果见「验收」。
6. `tests/327-seek-catchup-hud.spec.ts:126`（悬停检测不每帧扫描）在 `0d806c3f1` 的一次门禁里失败（117 次 > 48），之后复跑 5 次全过，基线复跑也全过。没有复现，原因未查。若再出现，查这条用例的 `getAnimations` 扫描在什么时序条件下触发。
7. `CatchPlayfieldRenderer.ts:580–582` 仍需要：渲染器自己从 `judgedAtMsOf(result)` 推导起始时刻（减加），这条修改没有动它，注释描述的舍入仍在。是否改成插入有序，另议。未修改该文件（`git diff` 为证）。
8. `39m-osu-legacy-feedback.spec.ts` 的「跟随圈（旧版）」间歇失败（见「门禁」）：334 头 3/8、对照头 1/5、基线 0/4，失败签名相同（渲染的渐隐约早 5 ms）。与判定键无关，建议另开票修采样对齐，由你裁定。

## 合并

集成分支 `rebuild/lanes-2026-10-01` 的 `f351ff71d` 仍是本分支的祖先，本轮没有新的合并提交。
