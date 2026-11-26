# 43c Codex 接续终报（供 leader 复核，不宣称关票）

本次正式验证完成：r4 195/195 几何检查、26 PNG逐张查看；新43c几何spec 5 passed；原20份串行回归132 passed；额外3条接缝最终3 passed；云npm run check退出0；五份spec完整模块解析严格类型noEmit退出0。首次接缝2红1绿、预期拔线5红、额外unused审计rc2与脚本首轮提前结束记录全部保留，不包装为全程无失败。

仅使用Codex，未创建子agent/advisor，未调用Claude/Sonnet/Fable进程。无本地node测试/check/tsc/构建/浏览器；本机操作仅读写/静态审查/证据解析。只使用leader授权43c:42068，单文件串行、云作业nice -n10；远端run-e2e自身再nice一次，测试进程实际NI19（更低优先级），记录于monitor。未压测。无commit/push/reset/stash/checkout，无README/DEBTS/票面写入。

## 固定身份与字节

产品基线 `1d3fb41daa0cb10fd345b6be408c47bc671b2ef5`，包含19e；overlay=`src/screens/SongSelect.svelte src/screens/menu/logoVisualiser.ts`，未跟踪layout.ts/.test.mts自动进入，overlayFiles=4。后续leader仅文档提交使主树HEAD移动到<pruned>，但本轮云树不随之移动。整棵603个src文件的期望sha来自`git archive 1d3fb41 src`加冻结4文件，与云槽位全匹配（full-src-check.txt、cleanup-final.txt）。原8文件各阶段before/after均记录摘要/核对，首尾相同；首次尾部拔线阶段仅SongSelect副本摘要预期不同，随后恢复原副本，未重新同步而改变基线身份。

原8冻结SHA256：

```text
a490804b8679a1320907e58489313fe19957323097de9bd2f4f83e914f003678  src/screens/SongSelect.svelte
6dad832bd0003675aee305557f63f828651e89df1b5e41e546bfb4cd78d7d8fe  src/screens/songSelectLayout.ts
314aabd4a606a1825328647bd2c905c79eea93191038f18b2e9751cde86d034f  src/screens/songSelectLayout.test.mts
efb91c8de01979dfcaf9c99dd4310a9320236991993d698efae02a4b670e252f  src/screens/menu/logoVisualiser.ts
03a24d4a18b9c0fdaf3af80394ecefd858e8f9953a24442e5392afa959413be3  tests/43c-songselect-columns.spec.ts
bed6689b7614a384a5023968f56af10b324662a260614c26a10288ed2838ad73  tests/05b-r11-blend-additive.spec.ts
9c8b47017dce8d0e26037cd738c7c0a8a61789f1a647f6873c8f72fd6dc002d4  tests/05b-r11-d28-arms.spec.ts
9b29112e10b9423ab7d4272f890b26b9da48b99b79eea61c82ab26fbea3ac870  tests/05b-menu-kiai-visualiser.spec.ts
```

新增唯一仓库文件为`tests/43c-layout-seams.spec.ts`，最终SHA256 `9844116431ed615b1b8406d42733faf2aa61af6be58d9236de0c7dbfd8f22b12`。原8实现/spec未改。新文件允许名单/初始预测/各修正版字节在FREEZE-seams*.txt、seams*.sha256；最终本机与槽位sha一致。

## 实际命令与证据布局

截图直连槽位：nice -n10 npx vite build、独立进程组preview:42068、nice -n10 node 43c-vis2-r4.tmp.mjs；尾部拔线只在槽位sed删单行beatmap-list-tail，count1→0；恢复原副本后count1且8sha一致，spec4/原20复跑的是同一产品树。

每阶段云目录`<remote-ci-root>/slots/43c/codex-resume/<stage>/`；本机`.tmp/codex-resume/43c/<stage>/`，共享副本`<shared-evidence>`。before.txt/after.txt包含实际HEAD声明、overlay、8文件校验、实际运行脚本sha、load/disk/NVIDIA状态；result.txt为云rc、transport-rc.txt为SSH及拉取rc。各版本包装脚本及runner的SHA保留；r4原截图脚本SHA=48c11a8c38f580691441fab3dc2ed42f2453533d4dea7c6c72cc1e411311d47f，字节与原r4预登记一致；云run-e2e SHA=66d5b88afe3a15fdb438f4584843d5e51aa14a8fd71c59f6dfd4d14ffe005251。

## 阶段结果

| 阶段 | rc | pass | fail | skipped | 判定/边界 |
|---|---:|---:|---:|---:|---|
| initial 远端同步 | 0 | 8sha/603src匹配 | 0 | 0 | 明确1d3fb41+4overlay |
| r4视觉 | 0 | 195判据、26图 | 0 | 0 | 每图Codex亲读，页面errors=[] |
| ptw-tail | 1 | 0测试 | 5测试 | 0 | 预登记的TAIL(a/c/d)反证红，其他几何组无错 |
| spec4 | 0 | 5 | 0 | 0 | 5档空/1/12集及TAIL |
| 原20 regress4 | 0（20份） | 132 | 0 | 0 | 每文件只执行一次，计数与冻结逐项一致 |
| seams首跑v1 | 1 | 1 | 2 | 0 | ①夹具准备未达夹取；②完整通过 |
| seams字段更正v2 | 未执行 | 0 | 0 | 3 | 已冻结，后被v3替代，不宣称通过 |
| 最小seams-diagnostic | 0 | 2诊断项 | 0 | 0 | 记录实际状态与普通click拦截；不计入132/3守护 |
| seams最终v3 | 0 | 3 | 0 | 0 | 三接缝全部走到结尾。 |
| tsc首次额外unused审计 | 2 | 无新43c类型错 | 5个TS6133 | 0 | 五处均1d3fb41已存在，首失败保留 |
| 五spec严格类型检查 | 0 | 正常 | 0 | 0 | leader允许只关闭额外unused lint；strict/moduleResolution/noEmit保留 |
| cloud npm run check | 0 | 2100单测 | 0 | 1 | style47文件OK；svelte-check0errors/0warnings；node配置tsc通过 |
| own-slot cleanup | 0 | 无残余pid/端口监听 | 0 | 0 | 先保留，随后leader明确授权删除目录，release rc0 |

check唯一skip为`真实谱面801165：动态拉取+本地缓存+无网跳过`，8s拉取超时，既有测试自带skip；非43c布局单测，没有重跑它。完整原日志check-cloud/check.log:322及尾计数。

## r4预测与实测

FREEZE-r4/spec4/regress4/ptw-tail均在对应运行前已持久落盘；本轮冻结时间frozen-at.txt早于r4-shots.json首张拍摄时间。新seams初始预测先于写spec，修正预登记也先于修正版云运行；没有按读数放宽尺子。

| 视口 | L / M / R 实测(px) | 末行底实测 | 预登记末行底 | 残差 | scrollTop / scrollHeight / clientHeight |
|---|---|---|---|---|---|
| v1920 | 933.094 / 53.812 / 933.094 | 493.625 | 493.75 | -0.125 | 431 / 1280 / 849 |
| v1440 | 720 / 0 / 720 | 411.188 | 411.625 | -0.437 | 509 / 1195 / 686 |
| v1280 | 622.063 / 35.875 / 622.063 | 328.75 | 328.5 | 0.25 | 587 / 1109 / 522 |
| v2560 | 999.828 / 426.875 / 1133.297 | 493.625 | 493.75 | -0.125 | 431 / 1280 / 849 |
| v1024 | 512 / 0 / 512 | 350.938 | 350.9375 | 0 | 566 / 1132 / 566 |

renderer=`ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 5090/PCIe/SSE2, OpenGL ES 3.2)`，脚本拒绝非NVIDIA。最大TAIL残差0.437px≤原1px；列宽/位置仍按原0.1/0.5px。26图包括五视口四状态及DPR2六局部，逐图评语在r4/visual-review.md。顶态部分下方行与频谱环重叠，未把末行底态保护外推成任意滚动态无覆盖。前三轮旧视觉和旧132未覆盖，本轮没有重复其无关慢项。

## 接缝红的来源与修正边界

①首报误称fixture01，读trace后立即更正为第5组fixture05（前 4 次夹具准备成功，18−4=14）。输入value正确、enabled/focused正确；自由词每个term可在不同metadata field命中，05又命中全部artist/creator的05b-agent。字段查询后两行确实同集（唯一archive/843700+n setId，两个版本），逐n精确2→1断言不变。仅修新spec搜索准备条件，产品逻辑未动。

最终实测：虚拟列表底leading320证明start>0；筛至单行自动选中且可操作，清筛后能重新到fixture12。

## 基础设施与类型检查记录

我写的原regress循环用while-read，其SSH端口检查继承stdin并读掉余下spec清单，导致第1份绿后返回rc0且错误写DONE。未将其视为完整回归：原runner及不完整summary留存为regress-codex-v1.sh/regress4-summary-a1-incomplete.txt，incident.txt说明19份当时未跑。修复只用mapfile先加载清单，从第2份接续；最终20份全部各一次，没有重跑第1份或改产品。

tsc临时config显式5文件，--listFiles证实两新43c、三改05b和navigation/pageErrors/menu05b自然helper参与；moduleResolution=bundler、strict/noEmit，未使用noResolve。首次我额外开启noUnusedLocals/Parameters，引出D28既有GEOMETRY/measureLadder/reportLadder/predictedSwing/noiseRange五项留档诊断。leader亲读同意关闭这两项额外lint，其他类型选项/测试字节不动。最终类型检查正常；额外unused审计5项既有留档代码。tsconfig.specs-v1.json及tsc-specs-v3失败日志保留，最终tsconfig.specs.json及tsc-specs-v4日志含完整模块列表。

## 改动、账本草稿与收尾

本次Codex只新增tests/43c-layout-seams.spec.ts及自己的.tmp/共享证据产物；原8不变。被冻结实现和新spec每项「原值→新值+理由」见changes-original-new.md，含C4/W重定义、D54状态、设计稿420列宽决定被43c骨架取代、05b采样方向/直径的来源与不变门槛，以及两处新spec准备条件更正。rules-table.md/rules-table-v2.md/predictions-v2.md原底稿随报告归档，不冒充本次重新亲验所有官方行。

ledger-draft.md给leader粘贴候选：D58/D60核销、D54追加说明、420设计稿取代；D61/D66/D67留43d，D69→43f/D70→43g已由leader登记保留。左详情420内容块和稀疏中间态接受；logo球径460为资源尺寸代用值，可能约4.3%偏差仍披露，不能宣称精确贴图parity。

清理完成：own-slot-pids=none，42068监听=none，leader于最终gate复核后明确授权释放目录；已删除<remote-ci-root>/slots/43c，slot-release.txt记录删除成功、无残余pid和端口监听（rc0）。删除前末盘余5889792KB，NVIDIA显存0MiB/利用率0%；rootload10.18/14.97/18.90仅记录，未人为施压。首尾8sha与603src都匹配。共享目录SHA256SUMS用于leader复核；不替leader关票或修改账本。

## leader 关票与订正（2026-10-06，Codex）

代码已提交 `710f5fd`，九个实现/spec文件已用 `git show` 各自SHA256直接确认与云验输入逐字节一致。原8文件冻结摘要和新增seams最终摘要在同目录 `43c-cloud/`。完整证据511项最终校验全部通过，根REPORT摘要a6b059fe…、根manifest摘要ea204d5c…；原云日志/PNG/trace未变。

本次20份回归132 passed（含几何5条）和新增布局接缝3 passed分列，不把独立重复的spec4五条再加到覆盖数。云端check退出0，2100 passed/0 failed/1 skipped；唯一skip是网络可选真实谱面801165，已有8秒超时后skip机制，与本票无关。严格模块类型检查通过；新增unused lint首跑五条既有诊断未使用，失败保留且只撤临时flags，产品/断言未改。

**视觉流程偏离如实保留**：r1/r2/r4是三份实际产品版本、两次看图驱动后续修复；r3无改复拍不计编辑。前三批并非全部逐图看完，r4最终26PNG全部实际逐图查看。严格按至少三次看图后再编辑计，实际只有两次，作为流程偏离接受；不凑数修改，不宣称该编辑次数硬规则达标。最终版本完成五视口/DPR截图、真实缺陷修复、所有结构与交互守护，advisor最终复核未发现残余关闭阻塞，leader据此关闭43c。

**提交说明订正**：leader第一次归档校验时，执行方仍在追加archive-incident说明/重算manifest，读到该说明文件摘要不匹配。leader提交shell缺少fail-stop，校验失败后仍提交了九个代码文件，并用了含“待终报”的旧草稿信息。这是leader的执行顺序错误，不是产品测试失败。随后九个已提交blob逐个对拍实际云验摘要全匹配，稳定归档511/511再校验通过。本节补齐真实通过数与时间顺序；不amend或覆盖旧提交记录。后续有依赖的变更命令必须在校验非零时中止。

**明确边界**：logo只保护滚到底的末行不被球遮住，顶部/中途行仍可能与环重叠；不声称修复了通知覆盖行为。logo采用460资源尺寸代理，若实际480则约4.3%偏差，纹理尺寸未核实。工具栏固定40 CSS像素、列表顶与筛选栏底5u关系是本仓结构类比；420px仅左详情内容过渡上限，不再是左列宽。

D58/D60本次核销；D52的旧左上位置/48px球径/33.3px让位永久裁定被43c正式页脚骨架取代，D54旧153px/单行几何转成固定行及C4新关系，历史文字保留。设计稿固定420左楔形列宽骨架被43c取代，原因是官方比例后夹取及弹性中列。D61/D66/D67仍交43d，D69→43f、D70→43g不核销；43f按43d交付后的固定行成员验收，避免random移页脚的冲突。

远端原cleanup记录保留目录；leader已随后精确删除自身43c目录。19g仅允许完成隔离修正后的有界R0仪器校准，不预先定性D68。
