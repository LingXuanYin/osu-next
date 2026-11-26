# 38e：点唱机换首加载期间按的暂停被覆盖，浮层误报「播放中」（追加票）

**Status:** done

**阻塞**：无。只碰 `src/shell/jukebox.ts`、`src/shell/jukebox.test.mts`，可能在 `tests/38c-jukebox-next-plays.spec.ts` 或 `tests/shell-toolbar-jukebox.spec.ts` 里加一条端到端。
**性质**：产品缺陷。**起因**：DEBTS **D100**（38c 实现方报告，见 [38c 关票报告](../lane-reports-2026-10-01/38c-report.md)「残留与新登记」第 1 条）。

## 现象与机制

- **浮层误报（实测）**：`#teardownElement()` 不复位 `#playing`。换首时旧元素先被释放，新元素要等 `track.load()` 完成才创建并 `play()`；这段加载窗口里浮层显示「暂停」（即报告在播），实际没有任何元素在播。38c 实测窗口：空闲 157–252 ms，`cpu:6 + jank` 负载下 1.0–3.2 s。
- **暂停被覆盖（读码推断，leader 确认路径可达）**：加载窗口里按暂停，`pause(true)` 只把 `#playing` 置假、`#userPauseRequested` 置真，不递增 `#generation`；`#startTrack` 加载完成后照常 `await element.play()`，随后 `#playing = true`，不检查 `#userPauseRequested`。于是用户刚按的暂停被随后的播放覆盖。
- 官方：`osu.Game/Overlays/MusicController.cs:120` `public bool IsPlaying => CurrentTrack.IsRunning`，判的是音轨真在走，不是记账旗标；`UserPauseRequested` 见 `:46`、`:147`、`:180`、`:203`。开工先读这些位置以及换曲目的流程（`changeTrack`、`queuedDirection`），列规则表并带出处。

## 要建什么

1. **先证实**：写一条单测，在 `track.load()` 未完成时调用 `pause(true)`，断言加载完成后不播放、`#playing` 为假。它在当前代码上必须红；红了再修，不红就停下报告（推断不成立）。
2. **修**：加载窗口里用户按的暂停要保留，按官方语义决定加载完成后是建好元素但不播，还是别的做法（写明出处）。浮层的播放状态按官方 `IsPlaying` 的语义反映元素是否真在播，加载窗口里不再误报。
3. 不动 38c 的释放顺序（`pause → removeAttribute('src') → load → revoke`），38c 的单测与 `tests/38c-jukebox-next-plays.spec.ts` 必须保持绿。

## 验收

- 第 1 条的单测：修复前红、修复后绿；拔线（在副本里去掉修复）必须红。
- 浮层状态：端到端或单测断言加载窗口里浮层不报「暂停」（不报在播）。若要放慢 `track.load()` 才能稳定观察，只在测试侧做（例如负载注入或假宿主），不加产品侧的测试钩子；必须加的话，先停下说明。
- 回归：`tests/38c-jukebox-next-plays.spec.ts`、`tests/shell-toolbar-jukebox.spec.ts`、`tests/05b-*.spec.ts`、`tests/43c-*.spec.ts`；`npm run check` 退出 0。

## 裁定（2026-10-14，leader，审第一阶段报告后）

第一阶段（不跑浏览器）的结果 leader 独立复现过：把 HEAD 的 `jukebox.ts` 放进副本、配上新测试，6 条 38e 用例红；工作树 54/54。

1. **「窗口里的暂停要保留」按功能 parity 定**。
   - 官方的换轨窗口只有一帧（`MusicController.cs:448-453` `restartTrack()` 里的 `Schedule`），用户按不进去。
   - 本仓的窗口是 `track.load()` 的异步取档，150 ms–3 s。要得到与官方相同的用户可见结果（按了暂停就不响），必须保留。
   - 保留的形状照官方暂停态：元素建好但不播（`changeTrack` `:515-533`、`Stop` `:198-206`）。
2. **同一契约，并入本票**：`resume()` 在已有元素时的那条缝。
   - `pause()` 不递增 `#generation`，所以在 `audioManager.resume()` 兑现之前按下的暂停，会被随后的 `myElement.play()` 覆盖。
   - 修法同样要单测修复前红、修复后绿，并在副本里拔线。
4. **`tests/05b-main-menu-overlay-gating.spec.ts:212`（R4）的断言在修复后可能落空**：读标签那一刻若落在加载窗口里，标签会在加载完成时自己翻成「暂停」，与 Enter 无关。
   - 并入本票：R4 先等到稳定在播，再读标签、按 Enter。改动写「原值 → 新值 + 理由」。
   - 这份 spec 里已登记的 D78（02c）、D96（02f）都已关，没有其他所有者。
5. **端到端证明「窗口里的暂停保留」**：真实入口只有 `App.svelte` 进入游玩时的系统让位（`:327`、`:361`），界面按钮在窗口里显示「播放」，驱动不到 `pause()`。
   - 能在测试侧把窗口放宽并稳定复现时，加一条：点唱机换首 → 窗口内进入游玩 → 游玩期间没有点唱机元素在播。
   - 两次尝试仍不稳定就放弃，写明原因。单测证明是票面允许的。

## 关票（2026-10-14）

[报告](../lane-reports-2026-10-01/38e-report.md)、[证据](../lane-reports-2026-10-01/38e-evidence/)。D100 核销。

- 第 1 条：修复前红、修复后绿。leader 独立复现：HEAD 的 `jukebox.ts` 配新测试，恰好 6 条 38e 用例红。拔线在副本里做，16 组单测变异全红。
- 第 2 条：窗口里的暂停照官方暂停态落成「元素建好但不播」。38c 的释放顺序不变，38c 单测与端到端保持绿。
- 第 3 条：浮层状态。端到端在 3000 ms 窗口里采样 94–95 次，改后只见「播放」，基线是「暂停」。
- 回归：114 条两边逐文件一致；`npm run check` 退出 0（leader 跑）。
- leader 复跑「窗口里进入游玩」时，查出最后一段断言依赖采样时机，背后是一处此前就有的产品缺陷：回选歌页时旧曲目先响一下。登记 D166、开 43s；本票的那段改为断言官方终态。
