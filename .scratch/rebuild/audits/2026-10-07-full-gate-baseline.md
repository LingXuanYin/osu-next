# 2026-10-07 迁移后核实：集成分支全量门禁基线

**不是票。** 从 Codex 迁到 Claude 云端会话后，对迁移前成果做的一次核实；欠账登记与开票由当时的 leader 线程负责，以 `DEBTS.md` 与 `issues/` 为准。

**对象**：`rebuild/lanes-2026-10-01` HEAD `<pruned>`。`src/` 与 `tests/` 自 43c 关票（`<pruned>`）以来没有变化，所以这就是 43d 开工前的产品基线。

## 结论

1. **保存与迁移完整**：停工归档 11 卷 `sha256sum -c` 全部通过，拼接后摘要与 `archive-sha256.txt` 一致；交接里列的 6 条远端分支都指向交接所写的提交；`README.md`、`DEBTS.md` 与 `lane-reports-2026-10-01/` 引用的提交号全部存在于集成分支历史（其余十六进制串是文件摘要或参照树 tag，不是提交）；43d WIP 的 31 个文件与 `43d-saved-files.json` 逐字节一致，其基点 `<pruned>` 在集成分支上。
2. **账本一致**：`audit-debts-vs-readme.py` 无 A/C 类问题，只有 D42 的承接方仍是「无票」。
3. **`npm run check`（云端）退出 0**：style、svelte-check 0 错 0 警、tsc、单测 2101/2101。
4. **全量端到端不是绿的**。上一次全量记录是 2026-09-23 的 144 passed；之后每张票都只跑本票 spec 加一个回归子集。本次全量（`OW_E2E_GPU=1`，单 worker，`--trace off`）跑完前 329 条：**323 passed / 6 failed**。前半段与 43d 线程的槽位同时在跑，有资源争用。

## 6 条红的定性（空闲服务器上单独复跑，每条两遍）

| 用例 | 单跑两遍 | 定性 |
| --- | --- | --- |
| `39c-catch-gameplay.spec.ts:2425` | 红 / 红 | **43c 引入的回归**。通知卡片（fixed、贴工具栏底边右侧、宽 320）盖住了轮播第一行，点击一直被拦截到超时 |
| `39c-skin-manage.spec.ts:113` | 红 / 红 | **43c 引入的回归**，同上（拦截的是通知的关闭按钮） |
| `39c-catch-gameplay.spec.ts:1483` | 红 / 红 | **43c 引入的回归**。第二轮「导入皮肤 + 导入 .osz + 开局」后开局入口变成 disabled，`playfield-stage` 始终不出现；机制未诊断 |
| `05b-main-menu-overlay-gating.spec.ts:904` | 绿 / 绿 | 负载敏感的测试写法：`page.mouse.wheel` 不等滚动完成，紧接着读 `scrollTop` |
| `mods-score-multiplier-e2e.spec.ts:135` | 绿 / 绿 | 负载敏感的测试写法：导入 `dt.osz` 后只等第一行难度可见，而已有的 Nomod 行早就满足；负载下 DT 局打在了 Nomod 谱面上（快照：Nomod 难度下两条成绩 1,000,000 与 1,230,000，DT 谱面未游玩） |
| `43c-layout-seams.spec.ts:129` | 绿 / 绿 | 一次 `console.error: Failed to load resource: net::ERR_FILE_NOT_FOUND`；原因未查 |

**「43c 引入」的证据**：前三条在 43c 的父提交 `<pruned>` 上单跑 3 passed，在 `710f5fd` 及之后红；`202881c..<pruned>` 之间动过 `src/` 或 `tests/` 的只有 `710f5fd`。19e 关票时的回归包含 `39c-catch-gameplay` 且为绿；43c 关票的 20 份回归不含任何 `39c-*` spec。

## 对流程的含义

- 「每票只跑自己的 spec + 一个回归子集」漏掉了跨屏的副作用：43c 改的是选歌页版式，坏的是皮肤线的用例。关一张改共享屏幕的票之前，回归子集至少要包含所有会经过该屏幕开局的 spec，或者直接跑全量。
- gen 线的 spec 单条可达 75 分钟，全量门禁要么拆成「游戏与界面」与「gen」两段分别跑，要么给后台任务留足超过 2 小时的预算。
- 证据（未入库）：项目共享目录 `<remote-share>/verification/2026-10-07-full-gate/`，含 check 日志、全量日志、复跑日志、43c 前对照日志与各条失败的 `error-context.md` 页面快照。
