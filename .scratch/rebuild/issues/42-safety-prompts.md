# 42: 防误操作与癫痫警告

**What to build:** 三处「先确认再继续」里，21 号票已经做掉了恢复游玩确认门，本票补另外两处：

- **删除谱面 / 皮肤前的二次确认**（复用基础件里的对话框）。
- **癫痫警告屏**：标记了含快速闪烁画面的谱面，开局前给警告。

⚠️ **形状按官方，不按裁定的措辞**：范围裁定的文本暗示的是「确认 / 取消模态框」，
而官方实际是**被动信息卡 + 约 500ms 停留**，不需要点确认。裁定的意图（开局前要有警告）成立，
形状以官方为准。此处已在 spec 里留痕，不是实现偏差。

**Blocked by:** 34, 36, 38

**Status:** done

- [ ] 删除谱面与皮肤都有二次确认
- [ ] 含闪烁标记的谱面开局前显示警告卡并停留后自动继续（非模态确认框）
- [ ] 警告不阻断已经开始的游玩流程

---

## 追加（2026-09-13，leader）：癫痫警告卡归 16b

准备第 5 批时发现，spec「屏幕转场、加载与过渡」一整节（故事 396–400）没有实现票认领，补了
[16b 游玩前过渡屏](16b-gameplay-transition.md)。**癫痫警告卡是那个过渡屏上唯一的提示卡片类型**
（草稿 12 §2.4：停留时长 = 基础 + 卡片数 × 增量），卡片与"停留后自动继续"的机制离不开容器单独做，
因此**整体划给 16b**。

本票剩下的范围：

- **删除谱面 / 皮肤前的二次确认**（复用基础件里的对话框；草稿 12 §2.7 的"通用确认对话框原语"）。
- **回归检查**：16b 落地后，确认含闪烁标记的谱面在三条开局入口（实况 / autoplay / 重看）上都出现警告卡、
  且警告不阻断已经开始的游玩流程——这是本票原验收第 2、3 条，现在变成对 16b 产物的核实，不重复实现。

**阻塞于**追加 16b。

---

## 追加（2026-09-13，leader 核实）：官方删除确认的形状——不是"点确认"，是"按住确认"

`$OW_REF_ROOT/osu` @ `pinned-b11b274d`：

| 事实 | 出处 |
| --- | --- |
| 继承链：`BeatmapDeleteDialog` / `SkinDeleteDialog` / `LocalScoreDeleteDialog` / `BeatmapClearScoresDialog` / `DeleteCollectionDialog` → `DeletionDialog` → `DangerousActionDialog` → `PopupDialog` | `osu.Game/Overlays/Dialog/DeletionDialog.cs`；各子类 |
| `DangerousActionDialog`：标题 `DialogStrings.CautionHeaderText`、图标感叹三角；按钮 = `PopupDialogDangerousButton`（Confirm）+ `PopupDialogCancelButton`（Cancel） | `osu.Game/Overlays/Dialog/DangerousActionDialog.cs:31-46` |
| `DeletionDialog` 只覆盖标题为 `DialogStrings.DeletionHeaderText`、图标换成垃圾桶 | `DeletionDialog.cs:13-18` |
| 🔴 **危险按钮是按住确认**：`DangerousConfirmContainer : HoldToConfirmContainer(isDangerousAction: true)`；按钮底色 `colours.Red3`，按住时一条 Additive 进度条从左往右填满 | `osu.Game/Overlays/Dialog/PopupDialogDangerousButton.cs:18-50` |
| 🔴 **按住时长固定 `DANGEROUS_HOLD_ACTIVATION_DELAY = 500` ms**，**不读**用户设置 `UIHoldActivationDelay`（那个默认 200、范围 0–500、步长 50，只给非危险的按住确认用） | `osu.Game/Graphics/Containers/HoldToConfirmContainer.cs:27`、`:79-82`；`OsuConfigManager.cs:191` |
| 进度补间：`TransformBindableTo(progress, 1, 500 × (1 − 当前进度), Easing.Out)`，到 1 触发确认；中途松开 → `TransformBindableTo(progress, 0, fadeout_delay = 200, Easing.InSine)` 回退 | `HoldToConfirmContainer.cs:29`、`:93-113` |
| 按住中移出按钮 → 中止；仍按着再移回 → 从当前进度继续 | `PopupDialogDangerousButton.cs:78-110` |
| 正文：删谱面 = 谱面标题（romanisable）；删皮肤 = 皮肤名 | `osu.Game/Screens/Select/BeatmapDeleteDialog.cs:15-18`；`osu.Game/Overlays/Settings/Sections/SkinSection.cs:240-259` |
| 删皮肤后把当前皮肤重置为默认（`CurrentSkinInfo.SetDefault()`） | `SkinSection.cs:252-256` |

⇒ **本票剩余范围的"二次确认"照官方做成按住确认**，不是"再点一次确定"。
- 做成**一个共享的危险确认对话框原语**（草稿 12 §2.7 的"通用确认对话框原语"）：删谱面（35）、删皮肤、删单条成绩与清空成绩（29）都走它。
- ⚠️ **29 号票（第 4 批）自己建了 `src/scores/ConfirmDialog.svelte`**——若它不是按住确认，本票把它收拢到共享原语上，并把 29 / 35 的调用点迁过来；不许留两套。
- 验收补充：按住 499 ms 松开**不**触发、500 ms 触发（可注入时钟）；按住中移出按钮中止、移回继续；键盘操作的等价路径去查 `PopupDialog` 的按键处理，查不到就在注释里写明。

## 范围追加（2026-10-16，leader 审 43l 第一阶段时，DEBTS D184）

确认框的键盘操作照官方做，现象与出处见 D184。

- 数字键 1–9（含小键盘）按下第 N 个按钮，按键重复时不处理（`osu.Game/Overlays/Dialog/PopupDialog.cs:282-301`）。
- Enter 触发 OK 按钮；没有 OK 按钮时触发第一个按钮（`osu.Game/Overlays/DialogOverlay.cs:136-153`）。
- 危险按钮是按住确认（见上一节追加）。用键盘触发时是否也要按住，开工时读 `PopupDialogDangerousButton` 和 `HoldToConfirmContainer` 的键盘路径再定。
- 43l 已经让确认框打开时焦点移进框内（43l 票面「裁定（审第一阶段报告后）」第 1 条），按键处理挂在框上就行。
- 端到端要拔线必须红。关票时核销 D184。

## 范围追加（2026-10-16，leader 关 43l 时，DEBTS D190）

确认框的按钮补焦点样式，现象与出处见 D190。

- 43l 起确认框打开时焦点在「取消」钮上。用键盘触发时，浏览器在按钮上画默认的白框。
- 按钮改用本站的 2px 强调色环，只在 `:focus-visible` 时出现。
- 用鼠标触发时不出现环；用键盘触发（Shift+Delete）时，环在「取消」钮上。
- 视觉循环照常至少 3 轮。关票时核销 D190。

## 范围追加（2026-10-19，leader 分拣 46 号票的代码级审计时，DEBTS D231）

确认框的危险按钮补上键盘路径。现象与出处见 D231，审计原文见 [audit-report.md](../lane-reports-2026-10-01/46-impeccable/audit-report.md) 第一条 P1。

- 现状：`src/scores/ConfirmDialog.svelte:84-93` 的危险按钮只挂 pointer 事件（按住 500 ms），框上的 `keydown`（`:72-75`）只处理 Escape。纯键盘用户 Tab 到危险按钮后按 Enter / Space 什么也不发生，删除谱面集、清空本地成绩这两件不可逆的事做不了。
- 与 D184 一起做：D184 那一节的数字键与 Enter 路径落地后，「键盘能完成确认」随之满足。危险按钮在键盘下要不要也按住，D184 那一节写的是开工时读 `PopupDialogDangerousButton` 与 `HoldToConfirmContainer` 的键盘路径再定；那次读出的结论同时用于 D231。
- 焦点不出框：官方 `DialogOverlay` 是 `OsuFocusedOverlayContainer`（`DialogOverlay.cs:20`），`BlockNonPositionalInput => true`（`:114`），打开时底下收不到键盘输入。本仓的等价物是背景 `inert`、Tab 留在框内、关闭后焦点回到触发点。初始焦点 43l 已做。
- 端到端：纯键盘完成一次删除谱面集、一次清空成绩（Shift+Delete 或 Tab 打开 → 数字键或 Enter 确认）；拔掉键盘路径必须红。关票时核销 D231。

## 裁定（2026-10-22，leader，开工前读官方键盘路径）

出处都在 `$OW_REF_ROOT/osu` @ `pinned-b11b274d` 与 `osu-framework` @ `pinned-framework-2026.629.0`。

**官方的键盘路径**：
- 数字键 1–9（含小键盘），按键重复时不处理，按下第 N 个按钮（`PopupDialog.cs:282-301`、`:336-340`）。Enter 是 `GlobalAction.Select`（`GlobalActionContainer.cs:93`），按下 OK 按钮，没有 OK 按钮时按下第一个（`DialogOverlay.cs:136-153`）。
- 这两条走的都是按钮的 `TriggerClick()`：在按钮自己身上触发一次 ClickEvent（框架 `Drawable.cs:2126`）→ `DialogButton.OnClick` → `ClickableContainer.OnClick` → `Action`（`DialogButton.cs:225-246`）。
- 危险按钮的「按住」只挂在鼠标上（`PopupDialogDangerousButton.cs:79-110`）。鼠标点不会直接触发，是因为里层的 `DangerousConfirmContainer` 处理了 MouseDown，框架把这次按下的事件队列截在它那里，外层按钮收不到 Click（框架 `ButtonEventManager.cs:73-75`）。
- ⇒ **官方用键盘按危险按钮是立即确认，不用按住。**
- 危险对话框的按钮顺序是危险钮在前、取消在后（`DangerousActionDialog.cs:37-48`），所以数字键 1 = 确认，2 = 取消。

**本仓照做的**：
1. 数字键 1–9 与小键盘 1–9（`event.repeat` 时不处理）按下第 N 个按钮。按到危险钮时立即确认。
2. 按钮顺序改成官方的：危险钮在前，取消在后。现在是取消在前。
3. 危险钮用键盘激活（获得焦点时按 Enter 或 Space）时立即确认，和官方 `TriggerClick` 一致；鼠标仍是按住。
4. 按住的进度照官方：
   - 按下时 `进度 → 1`，用时 `500 × (1 − 当前进度)` ms，`Easing.Out`；到 1 触发（`HoldToConfirmContainer.cs:27`、`:93-113`）。
   - 中途松开时 `进度 → 0`，用时 200 ms，`Easing.InSine`（`fadeout_delay`，`:29`）。
   - 按着移出按钮就中止；仍按着再移回来，从当前进度继续。
   - 现在的实现是线性进度、松开立即归零、移回不续，三处都改。
   - 按住 499 ms 松开不触发，500 ms 触发，用可注入的时钟在单测里验。

**偏离官方的一处：Enter 落在有焦点的按钮上时按下的是那颗按钮。**
- 只有焦点在对话框容器上时，Enter 才照官方按 OK 或第一个按钮。
- 理由：
  - 官方没有键盘焦点这个概念，本仓为无障碍加了焦点。43l 定的初始焦点在取消钮上，D190 又让它带上焦点环。
  - 焦点环画在「取消」上，按 Enter 却删掉了谱面集，这和可见的指示相反，而且后果不可逆。
  - 官方的快捷路径由数字键保住：按 1 就确认。
- 代价：习惯 lazer 的玩家在本仓按 Enter 会取消，不会删除。方向是安全的那一边。

**焦点**：
- 打开时初始焦点在取消钮上（保留 43l）。
- Tab / Shift+Tab 在框内的按钮间循环。
- 打开期间，对话框以外的页面设 `inert`：从对话框节点往上逐层，把每层的兄弟元素设上 `inert`，记下是哪些元素；关闭时只撤掉自己设的那些。原本就 `inert` 的不动。
- 关闭后焦点回到打开前持有焦点的元素（仍在文档里时）。调用方可以传一个回调替代这一步：选歌页用它把焦点交还搜索框（常驻焦点），同时删掉 `SongSelect.svelte` 里 43l 那段开关时的聚焦 `$effect`，焦点只由对话框管。
- D190：按钮用本站的 2px 强调色环，只在 `:focus-visible` 时出现。

## 第一段审查（2026-10-22，leader）

交付是实现方（haiku max）的返回文本；提交 `642d450`（分支 `lane/42-seg1`，起点 `<pruned>`），这一段没开浏览器。

- **改动**：
  - 新增 `src/scores/holdToConfirm.ts`：按住进度的纯逻辑，时钟由调用方传入，曲线复用 `applyEasing`（1 = Out，15 = InSine）。
  - 改写 `ConfirmDialog.svelte`：按钮顺序、指针按住、数字键与 Enter、危险钮 `detail === 0` 的键盘激活、Tab 循环、框外 `inert`、焦点交还、`:focus-visible` 环。
  - `SongSelect.svelte`：删掉 43l 那段开关时聚焦的 `$effect`，改传 `returnFocus`。
  - `SettingsScreen.svelte`：撤掉皮肤之前先确认。
  - leader 读过 diff，与裁定逐条对得上。
- **leader 复跑**（10:11–10:12Z，工作树状态 = `642d450`）：`holdToConfirm` 单测 12/12；`npm run check` 退出 0（svelte-check 1177 个文件 0 错，单测 3873/3873）。
- **焦点环颜色**：实现方用了 `--focus-ring`，没用裁定里举例的 `--accent`。46a 实测 `--accent` 在 surface-4 上只有 2.71:1，低于 WCAG 1.4.11 的 3:1。采纳。
- **对话框容器自己获得焦点时不画环**：采纳。初始焦点在取消钮上，容器只有在框内空白处被点中时才拿到焦点。

**第二段要改的（leader 裁定）**：

1. **指针按下危险钮不移动焦点**（危险钮的 `mousedown` 取消默认动作）。
   - 现在用鼠标按住又中途松开之后，焦点留在危险钮上，而且没有可见的环（不是 `:focus-visible`）。此后按 Enter 会立即删除。
   - 这与「Enter 作用在可见的焦点指示上」那条偏离的理由相反。改后焦点留在原处（通常是取消钮）。
2. **遮罩挂到 `document.body` 下**。
   - 现在设置页里的框在 `.settings-overlay`（`position: fixed; z-index: 40`）的层叠上下文里，工具栏（50）和通知层（60）画在框的暗层上面。
   - 官方的 `DialogOverlay` 挂在 `topMostOverlayContent`（`OsuGame.cs:1247`），在所有浮层之上。
   - 做法：在组件里用 action 把 `.cd-overlay` 移到 `body`，销毁时移除。Svelte 5 的事件委托同时挂在文档上，就是为了接住这种手动移出根节点的元素。
   - 移出之后，`inert` 从遮罩往上逐层设兄弟，自然覆盖整个 `#app`。
   - `tests/05b-confirm-dialog-stacking.spec.ts` 守的那条（框要在工具栏之上）照样要过。
3. **设置页的入口照官方改**：「恢复默认外观」改成危险样式的「删除」按钮（官方 `DeleteSkinButton : DangerousSettingsButtonV2`，文字是 `WebCommonStrings.ButtonsDelete`，`SkinSection.cs:206-219`）。`data-testid` 不变。
4. **触发点被删掉时的焦点落点**：调用方传 `returnFocus`，落在原位附近一个还存在的控件上。
   - 设置页：撤掉皮肤之后「删除」钮消失，焦点交给皮肤导入的控件。
   - 触发点还在时，照旧回到触发点。
5. **不改**：
   - 危险钮文字后面的「（按住确认）」是 29 号票的设计，留着。
   - 框开着时新插入的兄弟元素不会被设 `inert`，第一段报告里列为边界，不处理。

## 第二段审查与关票（2026-10-22，leader）

交付：[seg2/report.md](../lane-reports-2026-10-01/42-evidence/seg2/report.md)（实现方 haiku max 的返回文本，leader 原样落盘；第一段的在 [seg1/report.md](../lane-reports-2026-10-01/42-evidence/seg1/report.md)）。这一段途中 <agent-pool> 服务进程在 11:58:37Z 崩溃，20:26Z 由 leader 用消息续上，中断前跑到一半的结果都重跑了。提交 `9699fac`（分支 `lane/42-seg1`），由 `7419060` 并进集成分支。**结论：接受，关票。D184、D190、D231 核销。**

- **四处修改照第一段审查落地**：
  - 危险钮 `mousedown` 取消默认动作，指针按下不移焦点；
  - 遮罩经 `toBody` action 挂到 `document.body`；
  - 设置页入口改成危险样式的「删除」，`data-testid` 不变；
  - 触发点消失时，焦点落到排行榜面板本身或皮肤导入控件上。`returnFocus` 多了一个参数，告诉调用方这次是不是确认关掉的。
- **超出四处的一处，采纳**：取消钮画不画环，按最近一次输入是指针还是键盘来定（模块级记录，打开时 `focus({ focusVisible })`）。没有它，鼠标触发打开时取消钮也会画环，D190「用鼠标触发时不出现环」就不成立。
- **新 spec** `tests/42-confirm-dialog.spec.ts` 19 条。按住的阈值从本次运行实测的帧长推出，帧长 31.2–32.9 ms，RDP 32 Hz，D3D11。
  - 实现方 ×10：190/190。
  - **leader 复跑** ×2（22:52Z）：38/38。
- **改过的旧 spec**：
  - `05b-confirm-dialog-stacking`：探针先撤掉页面上全部 `inert` 再问 z 序，因为 `elementFromPoint` 会跳过 inert 子树；用例 2 的包裹层改插进 `#app`。这不是放宽判据：探针修了之后，拔线 M5 才红。
  - `05b-skin-menu-background`、`39c-skin-manage`：改成点「删除」再按住 650 ms。
  - `16b-loader-flow`：补了重看入口的癫痫卡用例（`:277`）。
  - 实现方 ×10：05b 两份 30/30，39c-skin-manage 50/50，16b-loader-flow 120 过、10 跳过（跳过的是 autoplay 那条 fixme）。
  - **leader 复跑** ×1（22:56Z）：20 过、1 跳过。
- **拔线**：十根全红（M1–M9，M8 分 a、b 两根），leader 从 `seg2/raw/mutF-*.json` 逐根核过红的用例。M5 第一轮判绿，原因是探针跳过了 inert 子树，不是实现的问题；修探针后红。
- **癫痫警告卡**（票面「追加（2026-09-13）」要的回归检查）：
  - 实况入口由 16b 既有的用例覆盖，重看入口这次补上，两条都绿。
  - autoplay 没有产品入口（D211 → 22g），这一条 PARTIAL，在 D211 的现状栏补了一句，22g 做出入口时把那条 fixme 改成真用例。
- **回归** ×1（实现方）：三组共 217 过、1 跳过、1 红。
  - 红的是 43m-c E1：按住时长 2480 ms（设计约 1.5 s），`playsDuringHold=2`，`longTasks=0`。整份重跑 24/24。
  - A/B：HEAD 10/10 绿，改后 15/16，分不开。E1 的代码路径不在本票的改动里，它就是 D263 里登记的负载敏感用例之一，读数补进了 D263。
- **`npm run check`**：合并态 `7419060` 上由 leader 跑，退出 0（svelte-check 1177 个文件 0 错，单测 3873/3873）。
- **全量门禁没在本票跑。** 46d 2b 要改全站字体，合并之后一起跑一次全量门禁，同时覆盖本票。那次门禁里若有和确认框相关的红，另行登记新债。
- **只在 RDP 32 Hz 下测过**：按住的阈值是在 RDP 会话里按实测帧长推出来的，165 Hz 面板上没测。

**原票三条**：
- [x] 删除谱面与皮肤都有二次确认：谱面集是 35 号票，皮肤是本票。
- [x] 含闪烁标记的谱面开局前显示警告卡，停留后自动继续：这是 16b 的产物，本票核了实况与重看两条入口；autoplay 入口等 22g。
- [x] 警告不阻断已经开始的游玩流程：同上。
