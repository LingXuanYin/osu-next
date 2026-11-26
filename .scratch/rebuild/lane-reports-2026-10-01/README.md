# lane 报告存档（2026-10-01）

**为什么有这份目录**：`.tmp/` 被 `.gitignore` 排除（`.gitignore:24`），而 `.scratch/DEBTS.md` 的
多处「出处」栏直接引用 `.tmp/<lane>-fix-rN.md` / `.tmp/<lane>-verify-rN.md` / `.tmp/diag-*/report.md`。
`.tmp/` 活在 9p 挂载上，**一旦挂载重建，这些引用就成了断链**——而欠账行本身（在那份**会被提交**的
`.scratch/DEBTS.md` 里）会活下来，指着一批不存在的文件。这份目录把那批报告搬进版本控制。

**性质**：**副本，不是迁移**。`.tmp/` 下的原文件仍在原处（各道还在引用它们、还在往里写）。
本目录是 2026-10-01 这一刻的快照，**不会跟着 `.tmp/` 更新**——若某份报告在那之后继续改，
以 `.tmp/` 的当前内容为准，并在此处补一份。

**收录范围**：只收被 `.scratch/DEBTS.md` 引用、且当时还存在的那批，外加本轮各道的在制工作文件。
没有全量搬 `.tmp/`（那是别的道的私有草稿区）。

| 文件 | 是什么 |
| --- | --- |
| `02b-report.md` | 02b 终态核实（D11、D14 的出处） |
| `05b-fix-r10.md` / `05b-verify-r7.md` | 05b 修复轮 10 与核实轮 7（D28 的出处） |
| `19b-verify-r1.md` | 19b 第 1 轮核实（D18、D19、D20、D26 的出处） |
| `19d-fix-r1.md` | 19d 首轮实现（D26 承接方） |
| `19d-plan-r1.md` | **19d 实现计划**（2026-09-30 快照）。2026-10-05 补档：`CatchPlayfieldRenderer.ts:1661` 那句「常量 24 的原始出处」直接引用 `.tmp/19d-plan-r1.md:245`，而 `.tmp/` 被 `.gitignore:24` 排除 ⇒ 出处随时会断链。**注意它是计划不是结论**：`:245` 那句「比如 24px，**不需要精确匹配官方发光半径**」正是 19e 要推翻的占位取舍，不要读成设计意图。 |
| `24c-verify-r1.md` | 24c 第 1 轮核实（D5、D25 的出处） |
| `24e-verify-r1.md` | 24e 第 1 轮核实（D27 的出处） |
| `24e-fix-r3.md` | 24e 修复轮 3（条件 ③ 豁免与云端结果，含 leader 订正） |
| `39c-catch-report.md` | 39c-catch 复核（D12、D15、D16 的出处） |
| `39d-fix-r1.md` / `39d-fix-r2.md` / `39d-fix-r3.md` | 39d 三轮实现（D12、D24、D31 的出处） |
| `39d-verify-local-r3.md` | 39d 本机核实轮 3（claim 5 = D31；其「缺陷 A」经 leader 复核为**过期结论**） |
| `39d-cloud-r4.md` | **39d 云端轮终报**（基线 30/30、9 条变异、回归 27/27、视觉 4 轮、changedExistingAssertions 表） |
| `39d-visual/round-E-*/{predictions,observations}.txt` | 39d 视觉 4 轮的**文字证据**（预测先于 PNG；PNG 本身 2.9 MB 在 `.tmp/cloud-39d-r4/test-results/39d-visual/`，未纳入版本控制） |
| `39d-visual/39d-mutation-harness.sh` | 39d 变异 harness（apply / 还原两端都做 sha256 核对） |
| `39d-visual/helper-hashes.txt` | 39d 回归轮跑的那一版 `tests/helpers/*` 指纹（可归因性材料） |
| `audit-debts-vs-readme.py` | **关票必做的反向审计脚本**（2026-10-05 归档；从仓库根跑 `python3 .scratch/rebuild/lane-reports-2026-10-01/audit-debts-vs-readme.py`）。查三件事：A 承接票已关而 DEBTS 行没核销、B 承接方栏是无落点写法（规则 3 禁止）、C 承接票号在 README 里断链。⚠️ **归档版是修过盲区的**：原件曾写死 `if len(c) < 7: continue`，于是**整张 4 字段表（6 条：D1/D6/D7/D8/D11/D13）从未被审过**，而输出里不显示这个缺口——当时 58 行只审了 52 行却报「A 无命中」。现按实际字段数取列，并对任何未识别的行形状**显式报警**而不是静默跳过。 |
| `audit-debts-cloud-2026-10-06.txt` | 审计器修复后云端真实输入：69债行/80真实票，原87混入7批次索引；已转义pipe不再误拆，未知shape非零。A/C无新漏项，B仅既有D42。 |
| `leader-24e-regression-plan.md` | 24e 验收条件 3 的 19 份回归跑法 |
| `diag/timing-report.md` | 时序诊断（D18、D27 的出处） |
| `43-report.md` | **43 号票关票报告**（14 条判定表、两处修复 + 两处订正、三档读数、视觉轮次复核、既有 spec 与两条红的单变量判别实验、验收条件对照、`npm run check` EXIT=0） |
| `43-comparison-table.md` | 43 号票调研对照表（14 条 `max-width` 逐条判定与官方出处） |
| `43-baseline/VERDICT.md` | **D59 的归因全文**（两条点唱机 spec 在纯 HEAD 即红、由 35c 引入；含「实现方那次基线为何无效」两处独立失效的取证） |
| `43-baseline/head-baseline-leader.txt` | D59 证据 A：纯 HEAD `<pruned>` 上 2 failed / `Received: 170` |
| `43-baseline/neutralize-35c-leader.txt` | D59 证据 B：**唯一**变量中和 `runEmptySelectionFallback` ⇒ 2 passed |
| `43-baseline/impl-baseline-is-invalid.md` | 实现方那次「HEAD 基线」两处独立失效的取证摘要 |
| `43b-report.md` | **43b 关票报告**（实现方两次最终回复原文：<pruned> 轮测量 + 回归、推导订正 r2 的自查、498d4a8 收口轮；第一部分 ② 的「cssHash 会变」已被其 r2 部分第 4 条推翻） |
| `43e-report.md` | **43e 关票报告**（选中行 / 激活标签对比度：改法、四项对比度与算式、拔线、回归 115 passed、视觉 3 轮） |
| `43c-report.md` | 43c最终报告与leader关票订正：三列/页脚/尾部留白、132回归+3布局接缝、截图/变异、真实视觉流程偏离及提交说明订正。 |
| `43c-cloud/` | 43c已测试输入摘要、预登记、r4读数/逐图评语、尾部拔线、接缝最终绿、check/types结果和唯一skip、既有断言改动、advisor及leader复核；原始PNG/trace留在<agent-pool>稳定511项证据中。 |
| `19e-report.md` | **19e 关票报告**（catch 打击发光对齐 Argon：官方规则表、旧→新、19b 测量点改动与变异回放、TOL 预登记 vs 终值、第 4 探针、E1–E6 倍数、r3b 读数与看图、D68 原始材料清单、DEBTS 可粘贴文本；附录为看图清单） |
| `19g-r0-report.md` | 三轮R0真实进度：设施/类型修正后页面采样仍因三态前提失败，68样本17事件保留，未注入/未R1/D68不核销；完整136项证据在<agent-pool>。 |
| `35d-report.md` | **35d 关票报告**（判定「改测试」+ 官方 9 处 `file:line`、云上未变异/拔线/回归读数、两条主动披露：item1 的拔线红取决于**自动选中随机抽中的是哪一支集合**（非时序；钉桩两档已实测）与单集合前提） |
| `35d-cloud/*.txt` | 35d 的云证据原件（未变异 30 passed、拔线 4 failed ×2 轮、仪器轮逐帧、回归 14 passed、`check.txt`，外加 4 份 `__ow35cRandom` 钉桩 sweep），带 `SHA256SUMS`（**13/13 OK**） |

**仍然易失**：本目录之外的 `.tmp/*.md` 不在版本控制内。将来若要长期引用某份报告，
按同样办法拷贝进来；**不要**把 `.scratch/` 当成 `.tmp/` 的自动镜像。
