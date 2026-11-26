# 307：`38f-global-actions.spec.ts:414`（T16）游玩中按 F6，点唱机弹层仍然打开

**Status:** done

**类别**：bug（行为 parity） · **区域**：工具栏 / 全局动作
**来源**：2026-11-20，回归中发现。

## 现象

- 基线 `<pruned>` 在远端跑 4 次，4 次都红：游玩中按 F6，点唱机弹层仍然挂着。
- 官方游玩中工具栏不响应 F6（`Toolbar.cs:301-303`）。

## 待定

1. 二分：从哪个提交开始红。
2. 按官方语义修：要么修产品，要么改判据。

## Agent Brief（2026-11-22 leader 分诊）

**Category:** bug（测试前提过期）
**Summary:** 让 38f 的 T16 照 257 之后的官方语义断言：判定中按 F6 不处理；break 与暂停时 F6 可开关点唱机。产品不动。

**Current behavior:** T16（`tests/38f-global-actions.spec.ts:414`）用的谱面只有一个物件、在 30 s 处，`waitForGameplayPlaying` 返回后立刻按 F6，此时 `data-playing-state` 是 `break`。257（`10c354060`）之后壳层浮层只在 `playing` 时禁用（`src/shell/overlayGate.ts:48`），所以弹层照官方应当打开，用例却期望不打开，4/4 红是确定性的。用例注释引的 `Toolbar.cs:301-303` 是 Ctrl+T，不是 F6。

**官方：** F6 的闸门是 `Toolbar.cs:45`（`PropagateNonPositionalInputSubTree => OverlayActivationMode != Disabled`）加 `ToolbarButton.cs:195-203`；`Player.cs:547-559` 只有 `Playing` 才 `Disabled`；`BreakTracker.cs:66` 把 `time < gameplayStartTime` 算作 break。

**Desired behavior:**
- 一段先等 `data-playing-state` 到 `playing` 再按 F6：弹层数为 0。
- 另一段在开场前的 break（或暂停中）按 F6：弹层可见，再按收起。
- 等待条件是状态达到目标值，不依赖耗时。注释的官方出处改成 `Toolbar.cs:45` 与 `Player.cs:559`。

**Acceptance criteria:**
- [ ] 先在 tip 上读出按 F6 那一刻的 `data-playing-state`，写进报告（预期 `break`）。
- [ ] 变异：`overlayActivationDisabledFor` 恒为假时第一段红；恒为真时第二段红。
- [ ] 38f 整份、257、258 远端全绿。

**Out of scope:** 产品代码，T16 之外的 38f 用例。
**文件：** `tests/38f-global-actions.spec.ts`（可能动 `tests/helpers/jukeboxFlow.ts` 的夹具参数）。

## Comments

- 2026-11-22 leader 分诊：原因已查清，是用例前提过期，不是产品缺陷。257 的回归清单漏了 38f，以后改全局浮层可用性的票，回归要含 38f。

- 2026-11-23 leader 关票：并入集成分支 `2fabad66d`。c-f6-307 合并（2fabad66d）。原 T16 拆成三条：判定中按 F6 不处理（T16）；开场前休息段里 F6 可开合（T16b）；选歌页 F6 可开合（T16c）。证据：tip 读数确认按键时处于 break；两个方向的变异各自红在对应用例上；三条用例各连跑 10 遍、共 30 遍全过；并入后 38f、257、258 共 26 条全过。报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-f6-307.md`。
