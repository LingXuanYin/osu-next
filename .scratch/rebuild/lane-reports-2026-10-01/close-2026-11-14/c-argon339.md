# c-argon339：taiko 打击音符照官方 Argon（票 339）

分支 `impl/c-argon339`（工作树 `.claude/worktrees/c-argon339`）。产品代码的审查修改在 `1b77488f0`；本报告所在的提交是分支当前 HEAD（交回时给出 SHA）。集成头 `d38b762da`，未合并、未推送，票 339 的 Status 未改（仍是 ready-for-agent，关票由 leader 做）。证据在 `c-argon339/`。

## 结论

- 内置皮肤下的 don、kat（含大音符）改成官方 Argon 的样子：每种一张烘好颜色、双环、图标的贴图，精灵不再被 tint，同类音符共用一张贴图。导入旧版皮肤（39j 路径）、判定、计分、鼓卷、摇铃没有改动。
- 性能：6 对同时起跑的成对测量（远端 RTX 4090 D，每臂 3 轮），没有测出变慢。JS 每帧均值 +0.011 ms（+0.5%），95% 区间 [−0.046, +0.069] ms。P95 +0.035 ms（+1.0%），区间 [−0.098, +0.167] ms。掉帧率两臂都在千分之一左右，差不显著。区间没有排除约 3%（均值）、5%（P95）的小幅变慢；要压窄需要更多对。
- `npm run check` 跑在 1b77488f0 的工作树上（提交前一步，内容相同）rc=0。远端受影响 spec 共 11 个文件在 1b77488f0 上全跑：61 过、0 红、7 个按门控跳过（perfdense 4、shots 3）。

## 提交（相对 d38b762da）

| 提交 | 内容 |
| --- | --- |
| 4fea9bcec | 先红：结构单测、像素读回 e2e，hook 增加 tint 字段 |
| 05df3405e | 实现：`taikoArgonDon` / `taikoArgonKat` 贴图、`NO_TINT`、`hitType`、`baseBaked` |
| cfc2f4a3b | 截图 spec（视觉轮次） |
| 3beb631a2 | 截图 spec：四个音符间隔 300 ms，同框 |
| 009603b0e | 期望对齐（只动内置路径）：18e 内置咚的直径、39d 默认皮肤直径判据、39d 内置外观基线 t=1500 / 2450 重截 |
| 1bde0f060、fd84db8bf | 截图 spec：击打后一帧（咚、咔）；等待钩子改为 `__owGameplayTrackTimeMs` |
| 1b77488f0 | 审查修改：钩子读数加 `texture`（精灵实际拿着的贴图，按身份认）与单测；perfdense 收窄为 taiko 的 clean / warm，默认跳过（`OW_339_PERF=1` 才跑），去掉 mania、trace、prof、变体与 `source-map-js`（后者随 trace 分析一起删掉，没有做成懒加载）；截图 spec 默认跳过（`OW_339_SHOTS=1` 才跑）；39d 的 import 间距与段头用语 |

`05df3405e` 之后产品源码只在 1b77488f0 变了一处：钩子读数多一个 `texture` 字段（`TaikoPlayfieldRenderer.ts` 的 `argonTextureNameOf` 与一行调用，`effectsHook.ts` 的类型）。绘制路径、贴图、染色没有变。快照只在测试钩子 `__owTaikoEffects` 被调用时构造（渲染器里只有装钩子的那一处闭包），游戏中没有开销。

## 验证

- 先红（4fea9bcec）：e2e 的 `339-taiko-argon-note` 2 项红，原因是导出缺失，是弱红。两个单测文件的先红现在有日志：`unit-red-4a16fc402-argonNote.txt` 的 3 项是 tint 断言，实际为旧的 `DON_TINT` / `KAT_TINT`（真红）；`unit-red-4a16fc402-taikoArgonNote.txt` 的 5 项是 `taikoArgonDon` / `taikoArgonKat` 导出缺失与 catalogue 的 `tintable: false` 登记缺失（结构性红）。
- 绿（cfc2f4a3）：2 passed。
- 变异（临时 detached 树，已删）：渐变反向，咚顶部读数 168，期望 239.7，读回 spec 红；外环 14/70，半透明带边界读数 38，期望 54.86，两项红。读回断言能抓住这两类错。
- 贴图身份（钩子的 `texture` 字段）：在 1b77488f0 的导出副本里对调 don / kat 的 Argon 贴图名。`swap-green-5324a4b95.txt` 3/3 过；`swap-red-5324a4b95.txt` 3/3 红，三项都是新增的 `texture` 断言（实际 `taiko-argon-kat` / `taiko-argon-don`），tint 断言照过；`swap-diff-rq-5324a4b95.txt` 显示两棵树只差这一个文件。
- 受影响 spec，远端在 1b77488f0 上跑（单块 11 个文件，GPU NVIDIA GeForce RTX 4090 D），逐 spec 计数（`affected-2-5324a4b95-per-spec.txt`）：

| spec | 过 | 红 | 跳过 |
| --- | --- | --- | --- |
| 18b-taiko-hit-effects | 5 | 0 | 0 |
| 18e-taiko-object-size | 8 | 0 | 0 |
| 22k-conversion-mods | 9 | 0 | 0 |
| 39d-default-skin-unaffected | 4 | 0 | 0 |
| 39d-taiko-legacy-texture-sizes | 10 | 0 | 0 |
| 39j-taiko-legacy-playfield | 12 | 0 | 0 |
| gameplay-hitsounds | 3 | 0 | 0 |
| gameplay-real-input | 8 | 0 | 0 |
| 339-taiko-argon-note | 2 | 0 | 0 |
| 339-taiko-argon-shots | 0 | 0 | 3（门控） |
| 339-taiko-perfdense | 0 | 0 | 4（门控） |

合计 61 过、0 红、7 跳过。跳过的是门控没设时的表现（unset 侧）；设门控的那一侧见「性能」。
- 滑条用例（`gameplay-real-input`）：fd84db8bf 那次红（早期 tick 判为 9，期望 10），同一提交重跑 8/8 过；1b77488f0 这次也 8/8 过。三次跑里一次红，记为偶发，没做 d38b762da 的对照（leader 说在 d38b762da 上另查）。
- `npm run check`（1b77488f0 的工作树）：rc=0。单测 9904 个：9903 过、0 红、1 跳过（`src/difficulty/osu/calculator.test.mts:258`，联网用例的既有默认跳过）；`test:tools` 9 过。摘要在 `check-5324a4b95-summary.txt`。

## 期望的改动（009603b0e，只动内置路径）

- 18e 内置咚的直径：旧贴图的 124/128 是旧 `taikoDon()` 的圆半径 c−2 留下的边。Argon 贴图的外缘就是边长（官方 `ArgonCirclePiece` 的底满边长），所以期望改为边长，124/128 留作对照，超容差即失败。像素量法改为第一个与最后一个咚色像素：旧的「第一段连续」只到外环为止，圆心是暗的。
- 39d 默认皮肤直径：旧的两个精确灰阶色已不在贴图里，判据改为「红占主导」（R−G > 60、R−B > 60、alpha > 200），取第一个与最后一个红色像素的外缘。圆形角点反证不变。这一局只有一个物件，扫描窗内没有别的红色物件。
- 39d 内置外观基线：t=1500、t=2450 的超出点（T=16 下分别 12499、12614 个）只落在两个音符的圆盘上（咚、咔，各约 6.2k 像素），其余元素看不出差别（证据 `affected-1-39d-builtin-1500-got.png`、`affected-1-39d-builtin-2450-got.png`）。两张基线换成门禁环境截的图，截图代码与画布不变。t=4500、t=7300 的超出只有 5 / 8 个像素（K=100），基线未动。header 注释写明了来源（门禁环境截图，没有另外的本地对照读数；1b77488f0 起去掉了本机与远端的措辞）。

## 视觉三轮（远端截图，用 Read 看 PNG）

- 第一轮（cfc2f4a3，`shots-1`）：只见一个咚，大音符在画面外。发现间隔与裁切问题，间隔由 600 ms 改为 300 ms，DPR 3 的裁切加宽。
- 第二轮（3beb631a，`shots-2`）：四个音符同框。720p 整屏里咚、咔、大咚、大咔的结构齐全。DPR 3 放大逐项对官方：外细环（满 accent）目测约 0.07 直径，官方 5/70 = 0.071；半透明带、黑底、白色 ‹ 图标高约 0.29 直径，官方 20/70 = 0.286；大音符同结构放大。未改美术。
- 第三轮（fd84db8bf，`shots-4`）：击打后 40 ms 的 DPR 3 放大（咚用 `f`，咔用 `d`）。闪光叠在音符上，击打后飞出的副本（同一张贴图）结构正确。未改美术。
- 数值精度另由读回 spec 钉住：咚、咔的中心列渐变顶底、环厚比例、图标高宽，容差 ±2 px。
- 1b77488f0 之后截图的 spec 只改了门控，画面没有改；门控打开时的一次重截（临时对照提交，见「性能」）出的四张图是 `shots-forced-b60ff9a30-*.png`，与上面的轮次同一份美术。

## 偏差

1. 图层序：官方的图标在闪光之上（闪层在两个环之后、图标之前，`ArgonCirclePiece.cs:51-76`）；本仓的图标烘在贴图里、闪光在它之上，白闪光叠白图标，两者只在图标抗锯齿边缘差一个像素；审查人看过击打后截图，没有可见差别。
2. 外缘满幅：内置路径没有 124/128 留白，与官方底满边长一致。
3. 导入皮肤缺 `taikohitcircle` 时（`legacyCircles` 为假），音符走内置 Argon，与不导入皮肤一致。39j「回落」用例覆盖，通过。
4. 性能读数的运行方式：`OW_339_PERF=1` 没法经门禁链带到远端（远端启动脚本只导出 `OW_ARTIFACT_DIR`，不转发本机的环境变量），所以本票的性能读数是用一个临时对照提交跑的：`b60ff9a30`（只把两处门控换成 `false`，其余与 1b77488f0 相同）。这个提交不在分支上，只用来跑读数，见「性能」。

## 性能（成对，远端 RTX 4090 D，clean base 场景，每臂 3 轮）

before 臂用 4fea9bcec，它比 d38b762da 只多 hook 的 tint 字段一行，不在绘制路径上；after 臂用 3beb631a，产品源码与 fd84db8bf 相同。每对的两臂同时起跑。

| 对 | before JS 均值 (ms) | after JS 均值 (ms) | before 掉帧 (%) | after 掉帧 (%) |
| --- | --- | --- | --- | --- |
| 1 | 2.268 | 2.249 | 0.146 | 0.057 |
| 2 | 2.200 | 2.306 | 0.079 | 0.113 |
| 3 | 2.177 | 2.172 | 0.091 | 0.067 |
| 4 | 2.211 | 2.257 | 0.067 | 0.090 |
| 5 | 2.375 | 2.329 | 0.079 | 0.034 |
| 6 | 2.243 | 2.230 | 0.090 | 0.034 |

- JS 每帧均值：均差 +0.011 ms（+0.5%），对间 sd 0.055，se 0.022，t 0.51，95% CI [−0.046, +0.069]。
- JS 每帧 P95：均差 +0.035 ms（+1.0%），对间 sd 0.126，95% CI [−0.098, +0.167]。
- 掉帧率：均差 −0.026 个百分点，95% CI [−0.076, +0.024]。两臂都在约 1–4 帧 / 3000 帧，不显著。
- 顺序跑的三批（a/b/c，前后臂不同时，不计入结论）：before 均值 2.197 ms，after 2.238 ms。只作参考。
- `perf-pairs-1-6.txt` 是统计脚本的输出。
- 1b77488f0 对 perfdense 的改动：去掉了 trace / prof / 变体分支，以及只给变体用的 MutationObserver 构造包装（它只在构造时执行，不在 rAF 路径上）。clean 路径的采样与统计没有改；六对是改之前的文件跑的，这一改没有重测。
- 临时对照提交 `b60ff9a30` 在远端跑了 warm 与 clean 三轮（perfdense 4 过；shots 3 过，产出 `shots-forced-b60ff9a30-*.png`，逐 spec 计数在 `perfforced-b60ff9a30-per-spec.txt`）。读数：judged 608/612、页面报错 0；clean 三轮的 rAF 回调 JS 段均值（五段平均）分别为 1.86、1.57、1.66 ms，warm 为 1.87 ms；掉帧率段均 0.07–0.10%。这些数只证明能跑出读数，不是性能结论。它们比六对的 2.2–2.3 ms 低：六对是同时起跑的，这一跑是单独起的；同口径下六对第 1 对的 after 臂段均值是 2.28 ms。我没有查清差在哪，要做成对比较需要在同一负载下重跑，由 leader 定。

## 旁支（不影响本票，回头可能要处理）

1. 官方鼓卷没有 head：`DrawableDrumRoll.cs:132` 的 `Empty()`。内置路径不画 head，本票未改这一点；导入皮肤的头圆路径不变。
2. 票面行号：`ICON_SIZE` 在 `ArgonCirclePiece.cs:20`，票面写的是 `:13`，其余引用基本对。
3. 39d 基线 header 的重截流程说明已改为中性用语（1b77488f0）。本票两张基线是门禁环境截的，没有本机 `--gpu` 的对照读数；要补对照需要本机能跑浏览器，这一点没有验证。
4. `tests/339-taiko-perfdense.spec.ts` 已收窄为 taiko 的 clean / warm（252 行），默认跳过，设 `OW_339_PERF=1` 才跑。门禁链不会把这个环境变量带到远端；要让它按环境变量跑，门禁链需要加环境透传，由 leader 定。`OW_339_SHOTS` 同理。
5. `gameplay-real-input.spec.ts` 的 osu! 滑条 tick 偶发一次（见「验证」）。

## 证据

`c-argon339/`（清洗后：路径、主机、地址都替换成占位符，清洗脚本扫过禁止词，没有命中）：每个跑的 Playwright 日志与远端执行端摘要、截图（shots-1、2、4，39d 的两张失败帧）、perf 每轮 JSON（对 1–6）、统计输出、`npm run check` 摘要。本轮新增：`unit-red-4a16fc402-*.txt`（先红的两个单测文件）、`swap-*-5324a4b95.txt` 与 `swap-diff-rq-5324a4b95.txt`（贴图身份的变异）、`affected-2-5324a4b95-*`（受影响 spec 的摘要、逐 spec 计数、块日志）、`check-5324a4b95-summary.txt`、`perfforced-b60ff9a30-*`（临时对照提交的摘要、计数、块日志、四份 perf JSON）、`shots-forced-b60ff9a30-*.png`。证据目录没有被 `.gitignore` 忽略。
