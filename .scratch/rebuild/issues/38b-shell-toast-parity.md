# 38b：通知 toast 与官方的交互差距（追加票）

**Status:** done

**阻塞**：无。只碰 `src/shell/notifications.ts` 与 `src/shell/NotificationTray.svelte`。38 号票已关；43k 只改了测试，没动这两个文件。
**性质**：功能与观感 parity。**起因**：DEBTS **D85**（2026-10-12 43k 诊断轮发现，leader 回参照树逐条核实后开票）。

## 官方（`pinned-b11b274d`，以下行号 2026-10-12 leader 已亲验）

- **到期**：`NotificationOverlayToastTray.cs:113-133`。每张 toast 插入后排一次 `notification.IsImportant ? 12000 : 2500` 的延时；到期时如果 `IsHovered || IsDragged`（`:124-129`），**再排一次完整延时**，否则 `forwardNotification()`（从 toast 区移进常驻列表）。
- **时长**：`Notification.cs:40` `IsImportant` 默认 `true` ⇒ 12000ms。进度通知构造函数里 `IsImportant = false`（`ProgressNotification.cs:210`）；完成时原通知 `Close(false)`，另 `new` 一条 `ProgressCompletionNotification`（`:170-192`，没有覆写 `IsImportant`）⇒ 完成态也是 12000ms。
- **点击**：
  - 左键 `OnClick`（`Notification.cs:247-255`）：先调 `Activated`；**返回 `false` 时不关**（点击被消费），否则（没有 `Activated` 或返回 true）`Close(false)`。
  - 非左键 `OnMouseDown`（`:235-245`）：直接 `Close(true)`。
- **进度通知**：构造函数里 `Activated = () => false`（`ProgressNotification.cs:231`）⇒ **左键点不关**。`Close()` 被覆写（`:266-281`）：已完成 / 已取消的才真正关闭；**进行中 / 排队中的 `Close` 等于请求取消**（`CancelRequested?.Invoke() != false` 时状态变 `Cancelled`）。所以官方对进行中的进度卡按右键 = 请求取消这项操作。

## 我方现状

- 悬停：`NotificationTray.svelte:117-118` 的 `pointerenter` / `pointerleave` → `notifications.ts` 的 `pauseAutoDismiss`（`:185`）/ `resumeAutoDismiss`（`:191`）。`resume` 用**完整**时长重排（`autoDismissDurations`，`:102-106`）。
- 关闭只有右侧 1.25rem 的 `×`（`NotificationTray.svelte:130`，`data-testid="notification-dismiss"`；进行中的进度卡不渲染它）。卡片本身不响应点击。
- 时长与官方一致：`DEFAULT_AUTO_DISMISS_MS = 12000`（`notifications.ts:136`），`completeProgress()` 复用它（`:278`）。⚠️ 43k 报告里说「完成态时长和官方略有出入」——核过，**不成立**，别照它改。
- 没有官方的常驻列表，forward 语义有意不实现（`notifications.ts:46`、`:127-128`，Q25 裁定）——本票不重启这条。

## 三条真实差距

1. **指针离开后的到期律**。官方：离开后在**下一次到期检查**时走，0 到 12 秒之间（离开时刻在检查周期里均匀分布时，平均约 6 秒）。我方：离开时**重排满 12 秒**。卡片就在右上角按钮附近，指针划过很常见；反复划过可以一直续命。`notifications.ts:102-105` 的注释说两者「形状一致」，**这句不准确**。
2. **左键点卡片关闭**。官方点卡片即关（有动作的先执行动作，动作返回 false 时不关）。我方只能点 1.25rem 的 `×`。
3. **非左键按下**。官方：普通卡关闭；进行中的进度卡请求取消。我方：无反应。

## 要建什么

1. 差距 1 按官方的到期律改。可选做法：悬停期间让到期检查自己重排；或保留暂停原语，离开时按「距上次检查还剩多少」结算。选一种，写理由，并在注释里写清玩家可见的差别。
2. 差距 2、3：卡片可点。
   - 左键：有动作的执行动作，动作返回 false 时不关；没有动作的直接关。
   - 进行中的进度卡：左键不关（与官方一致）。
   - 非左键按下：普通卡关。进行中的进度卡对应官方的「请求取消」，**先查我方这条操作有没有取消通道**：有就接上（取消后的状态与提示照官方），没有就不响应，并在 DEBTS 登记一行，写明缺的是哪条取消通道。
   - 保留 `×` 与 `data-testid="notification-dismiss"`（43k 的测试 helper 依赖它）。卡片要有键盘语义：Enter / Space 等价左键。
3. 改掉 `notifications.ts:102-105` 那句不准确的注释，指向本票。
4. 端到端：从真实入口（导入皮肤、导入 `.osz`）造出卡片，断言：
   - 不悬停时 12 秒后消失；
   - 指针划过后按你选定的律消失，预期算式写进断言；
   - 左键点普通卡即关，左键点进行中的进度卡不关；
   - 非左键按下普通卡即关。
   - **拔线**：把到期律改回「离开即重排满 12 秒」，到期律的断言必须红；去掉卡片点击处理，点击断言必须红。
5. 视觉验证循环 ≥ 3 轮，每轮亲眼看 PNG。至少一张是「指针停在卡片上」的状态。

## 红线

- 不改 `DEFAULT_AUTO_DISMISS_MS` 与 `completeProgress` 的时长（都已是官方值）。
- 不重开常驻列表 / forward（Q25）。
- 不碰 `src/screens/SongSelect.svelte`：首行被盖住的产品侧修法归 **43g**（见 43g 票面「范围追加（2026-10-12）」）。

## 验收

- 上面每条断言都有拔线对照，必须红。
- 回归：`tests/39c-*.spec.ts`，以及所有断言通知的 spec（开工时 `grep -rln "notification-tray\|notification-dismiss\|notification-item" tests/` 列全）。
- `npm run check` 退出 0。

## 验收（2026-10-18，leader）

实现方交付原文：[`38b-evidence/delivery-report.md`](../lane-reports-2026-10-01/38b-evidence/delivery-report.md)，证据在同一目录。

**结论：接受，关票。**

**leader 复核**：
- **读 diff**：
  - `notifications.ts`：到期照官方的结构改写（`NotificationOverlayToastTray.cs:114-133`）。
    - 计时器从插入起不停，到点读一次悬停标记：悬停中就再排一个完整周期，否则消失。
    - 悬停只是一个标记（`setHovered`），不再暂停计时器。
  - 点击：左键 `activate` 对应 `Notification.cs:247-255`，非左键 `requestClose` 对应 `:235-245`。进行中的进度卡对两者都不响应。
  - `NotificationTray.svelte`：
    - 卡片可点，Enter、Space 等价左键。
    - 卡片拆掉时补一次 `setHovered(false)`。
    - 右键关卡后吞掉欠的那一次 `contextmenu`，与 `Toolbar.svelte` 的 38d 是同一机制。
    - `×` 阻止冒泡。
    - 悬停底色从 `--surface-3` 换到 `--surface-4`，与官方的 Background3 → Background2 一样是亮一档，200 ms OutQuint（`Notification.cs:223-233`）。
- **测试侧**：
  - 期望的消失时刻由 `expectedRemovalMs` 按官方律现算，不 import 产品代码。
  - 每条到期断言先自检：官方律与旧律的预期至少差 2 秒。然后断言实际值落在 −250 ms 到 +1000 ms 之间。
  - 卡片都从真实入口造出来：设置页导入 `.osk`、选歌页导入 `.osz`。进行中的进度卡靠测试侧的一个 IndexedDB 读写事务撑住（`holdLibraryMeta`），不改产品代码。
  - 没有改动任何既有断言。
- **实现方的验证**：
  - 单测：16 条增到 31 条，6 条单测变异全红。
  - 新 spec 9 条：基线 7 红 2 过，终稿 ×3 共 27 条全过。基线通过的两条是「不悬停」和「点 ×」，这两种情形新旧律本来一致。
  - 「拆卡片时悬停标记残留」在基线上也红：旧实现收起托盘时浏览器不补发 `pointerleave`，计时器停住不再恢复，卡片永远不消失。这是一个真缺陷，本票一并修掉了。
  - 端到端拔线 m1–m6 全红。
  - 回归 16 份共 159 条，基线与终稿逐文件相同。
- **leader 复跑**：
  - 构建来自 HEAD 归档加上 38b 的三个源文件，槽位 `38b-lf`。工作树里另有 43m-a 的在制文件，不进这次构建。
  - 新构建上跑了 17 份 spec，168 条全过，用时 25.2 分钟：38b 的 9 条，加回归 16 份共 159 条。
  - 到期读数（预期由官方律现算）：

    | 情形 | 实际 | 预期 |
    |---|---|---|
    | 不悬停 | +12001 ms | +12000 ms |
    | 三次划过 | +12013 ms | +12000 ms |
    | 检查点悬停 | +24011 ms | +24000 ms |
    | 拆卡片 | +12010 ms | +12000 ms |

  - `npm run check` 退出 0。跑在工作树上，含 43m-a 第一段的在制文件，3157 条单测全过。
  - 日志在 `38b-evidence/leader/`。
- **看图**：leader 看了 4 张。
  - `r1-b`、`r1-c`：指针停在哪张卡上，哪张就提亮一档，另一张不变，位置与大小都不变。
  - `r2-b`：键盘聚焦的那张卡有完整的 2 px 轮廓，四边都没有被裁。
  - `r3-d`：右键关掉最后一张卡后托盘为空，没有原生菜单，也没有残留的遮挡。

**裁定**：
1. **到期律采用「到期检查自己重排」**，与官方结构一致，接受。玩家可见的差别写在 `notifications.ts` 的 `scheduleAutoDismiss` 注释里。
2. **进行中的进度卡对右键不响应**：本仓的导入没有取消通道，这时响应就等于谎称已取消。登记 D205 → 新票 [38h](38h-import-progress-notification.md)。
3. **导入还没完成，进度条就满了**（截图 `r1-b` 可见）。实现方记为「既有行为，与本票无关」，没有登记。leader 回源核实：官方是每完成一个文件才计数（`RealmArchiveModelImporter.cs:108,116,131-140`）。登记 D206 → 38h。
4. **偏离照实现方报告接受**，记在这里，不进 DEBTS：
   - 官方的 `IsDragged` 没有对应：本仓的卡片不能拖。
   - 非左键关闭没有官方的甩出动画：原实现也没有。
5. **`:focus-visible` 的轮廓**是本仓为键盘可达性加的。官方没有键盘焦点这个概念，接受。

## 关票（2026-10-18，leader）

- **DEBTS**：D85 核销。登记出去两条，都归新票 [38h](38h-import-progress-notification.md)：
  - D205：进行中的进度通知没有取消通道；
  - D206：导入进度在开始时就计数。
- **证据**：[`38b-evidence/`](../lane-reports-2026-10-01/38b-evidence/)。
