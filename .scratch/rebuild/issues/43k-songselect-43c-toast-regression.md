# 43k：43c 回归——通知托盘压住轮播首行，二轮导入后开始入口禁用（诊断 + 修复，追加票）

**Status:** done

**阻塞于**：无（诊断阶段只读；若修法要改 `src/screens/SongSelect.svelte`，与 43f → 43j 那条同文件链串行，由 leader 排队）。
**性质**：回归缺陷（门禁红）。**起因**：DEBTS **D77**（2026-10-07 另一会话在集成分支 `<pruned>` 上的全量基线；leader 收到分类后登记）。
**优先级**：门禁红，排在 19g 之后、43f 之前。

## 现象（基线会话原始分类，空闲服务器上各单独重跑两次，稳定红）

- `tests/39c-catch-gameplay.spec.ts:1483`：第二轮「皮肤 + .osz」导入之后 开始入口变成 disabled，`playfield-stage` 一直不挂载（快照里通知面板是展开的）。机制未查明。
- 二分：该条在 `<pruned>`（43c `710f5fd` 的父提交）上全过，在 `710f5fd` 及之后全红；19e 关票回归时 `39c-catch-gameplay` 还是绿的，43c 的 20 份回归清单没有含 39c 的 spec。

## 要回答 / 要做

1. 用 `/diagnosing-bugs` 定性：通知托盘与右列轮播重叠是**产品缺陷**（玩家同样点不到被盖住的元素）还是官方同构的取舍（官方通知 toast 也在右上、也盖在轮播上，但会自动淡出——对照 `osu.Game/Overlays/NotificationOverlayToastTray.cs` 与 `osu.Game/Overlays/Notifications/Notification.cs` 的自动消失时序，写 `file:line`）。我方 toast 是否按官方时序自动消失；若官方同样会挡，测试应先关 toast，若我方不消失则是产品缺陷。
2. `:1483` 的禁用态：定位开始入口的 `disabled` 来自哪个状态（`starting` / `loading` / 导入中标志？），给出最小复现。
3. 按结论修产品或修测试；修产品必须有从真实入口出发、拔线必红的端到端。
4. 回归：`tests/39c-*.spec.ts`、43c / 43d / 43e 的 spec、`tests/library-management.spec.ts`；`npm run check` 退出 0。

## 红线

- 不许把它归因于「服务器负载」而不给证据：它在空闲服务器上稳定红、在 43c 父提交上稳定绿。
- 不许为了让测试过而加 `force: true` 或去掉断言。

## 关票（2026-10-12）

测试侧修复，`src/` 未改。机制、官方对照、验证表与没验证的部分见 [`../lane-reports-2026-10-01/43k-report.md`](../lane-reports-2026-10-01/43k-report.md)。DEBTS：D77 核销；新登记 D85（toast 交互 → 38b）、D86（GPU 下 `:2425` 像素偶发红 → 19g）、D87（`tests/` 类型检查 → 02d）。
