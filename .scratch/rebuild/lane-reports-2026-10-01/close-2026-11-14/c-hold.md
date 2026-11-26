# c-hold：194 清空曲库的长按确认框偶发不消失

分支 `impl/c-hold`（基于集成分支 9e001d76）。证据目录 `c-hold/`。

## 结论

- **产品问题找到一处，已改**：选歌页「删除整份谱面集」的确认框，按满之后不立刻收起，要等 `confirmDeleteSet` 里一串 IndexedDB 写完（删 raw、删 meta、逐个 md5 清隐藏 / 已游玩两个 flag 库）才收（旧 `SongSelect.svelte:2791-2822` 的 `deleteTarget = null` 在这些 `await` 之后）。存储慢时框和满着的进度条一直开着，现象与远端那次完全一致。
  官方 `PopupDialog.cs:94-106` 把每颗按钮的 Action 包成「先 `Hide()` 再执行」（注释：动作里可能查对话框是否还在）；本仓另外三处 `ConfirmDialog` 调用方（`LeaderboardPanel.svelte:535` 删成绩、`SettingsScreen.svelte:1129` 删皮肤、`ModPresetColumn.svelte:185` 删预设）早就是先收框再干活，只有这一处反了。改动：把 `deleteTarget = null` 提到所有局部量取完之后、`await deleteBeatmapSet` 之前（一行移动）。
- **远端那次 1/10 的具体存储延迟没有复现**（见下「证据」）。能说的是：失败现场（`c-39c-full-c` 的 `error-context.md`）里框是开着的（`alertdialog` 角色只在 open 时才有）、列表里那一行还在、通知栏为空（没有存储失败的提示，排除了「删除抛错、框停住」）、焦点在取消钮。这与「确认已发出、存储没返回」和「按住根本没发出」都相容；后者在 ~190 次尝试里一次也没出现（下）。改的理由因此是官方 parity 加一个确定性的先红，不是「已证明就是它」。
- **`click({ delay: 600/650 })` 的 helper 没改**：按住时钟这一支被试过、排除（下）。

## 核对 brief

- 列出走长按确认删除 / 清空的 spec 与 helper：`git grep` 得 `click({ delay })` 的 05b-skin-menu-background:48、39c:443（clearLibrary）、39c-skin-manage:211、39l-skin-library:245、42:710/726/779；私有 `holdConfirm`（`mouse.down` + `waitForTimeout(650)`）在 16b-s4:614、35c:178、library-management:94、songSelect43v:154、43d:262、43h:228、43m-c:138、43o:78、43p:960、43r:73、local-scores:383。除 43d 外都先 `waitForConfirmDialogSettled`。
- 39c 的 `clearLibrary` 在 `impl/c-39c`（184）里已删除，本分支基于集成分支，仍有它；不碰 39c，避免与 184 冲突。
- 「长按计时是否被长帧打断」：产品 `holdBegin` 在 pointerdown 处理时刻取 `performance.now()`，`holdAbort` 在 pointerup 处理时刻取；Playwright 的 `mouse.down` 要等页面确认事件处理完才返回，之后才开始数 600 ms，所以「按下处理被长帧延后」不会压缩页内按住时长（实测，见下 diag-2：pointerdown 捕获阶段占主线程 150 / 250 ms，down→up 的事件时间差变成 ~760 / ~860 ms，全部确认）。

## 证据（拿不到复现，写样本量与已排除项）

诊断 spec 原文 `c-hold/diag-spec.ts.txt`（已从分支删除）：删除集合确认框开着时直接 `click({ delay: 600 })`（39c 的写法，**不等 PopIn 走完**），记 pointerdown / up / over / out 的事件时间、按钮包围盒、内容层 scale / opacity、进度条宽度，失败时转出记录。远端 RTX 4090 D：

| 轮 | 变量 | 次数 | 失败 |
| --- | --- | --- | --- |
| diag-1 | 立即点 ×20；等 PopIn 走完再点 ×20；立即点 + `armFrameStall` 250 ms ×20 | 60 | 0 |
| diag-2 | 立即点（按下之后第一帧起整页被占）；pointerdown 捕获阶段占主线程 150 / 250 ms；等 PopIn 走完 + 250 ms | 32 | 0 |
| diag-3 | CDP `Emulation.setCPUThrottlingRate` 1 / 4 / 8 倍 立即点；8 倍等 PopIn 走完 | 48 | 0 |
| diag-4 | 1 / 6 倍；测「进度走满 → 框收起」延迟 | 50 | 0 |

已排除：
- **立即点撞上 PopIn 动画**：每次 pointerdown 时 `scale=1、opacity=1`。`toBeVisible` 在 opacity 0 时就成立，但 Playwright 的 click 稳定性检查把动画等完了，没有一次按在半路。
- **长帧压缩按住时长**：见上，Playwright 串行 CDP，压不到。
- **CPU 6–8 倍降速**：仍 0 失败。
- **「走满 → 收起」延迟**：正常 31–86 ms（含 2+2N 个 IndexedDB 事务）；6 倍降速下 88–350 ms。远端 5 s 以上的那次没有出现，所以「存储慢到几秒」本身没有复现；那次远端同时有 6 个槽位的全量门禁在写盘，磁盘争用是推测，没有读数。

## 先红 / 改后

先红 `tests/194-delete-dialog-hides-first.spec.ts`（提交 <pruned>，产品未改）：页内另开一条到 `osu-web-library` / `beatmapsets` 的 readwrite 事务，用连环 `get` 撑住 ≥ 6 s；应用的 `raw.del` 排在它后面。按住确认走满之后，框必须在 2 s 内收起（PopOut 500 ms）。
- 改前远端 ×3：**3 次全红**，`confirm-dialog` `toHaveCount(0)` `Expected: 0 / Received: 1`，与 39c 失败的形状相同（`c-hold/red-1.log.txt`）。
- 改后（提交 <pruned>）：194 spec 远端 ×10 全绿；合并最新集成分支后（<pruned>）再 ×10 全绿。

## 第二处：先收框带出的回归（数字键）

先收框之后，远端回归 `tests/42-confirm-dialog.spec.ts:210`（数字键 1 = 危险钮）红：数字键确认同步收框、焦点随即交还搜索框，`1` 的默认动作（打字）跟过去，落进搜索框，列表被筛空 / 筛成一份（`c-hold-green-x1` 的 error-context：`searchbox "搜索谱面": "1"`）。玩家按 1 确认删除也会撞上，是我这次改动引入的真问题。
- 改：`ConfirmDialog.svelte` 的数字键处理，有对应按钮时 `event.preventDefault()`（确认 / 取消都吃；取消键 2 原来同样会泄漏，现在一并修）。
- 先红：`42:210` 加断言 `search-input` 为空（提交 <pruned>，产品未改）远端 ×3 全红；改后（<pruned>）`42:210` 远端 ×10 全绿。

## 回归（远端，RTX 4090 D）
- `c-hold-green-x10`（<pruned>）：194 spec、library-management、43o、35c、05b-confirm-dialog-stacking、43h 各 ×10，270 passed。
- `c-hold-green2-x1`（<pruned>）：42、43m-c、16b-s4、28b-2、44a、46a、151、43n 各 ×1，120 passed、3 failed，3 条全是 `16b-s4-shared-parts` 的 `:452`、`:478`、`:531`（选歌页列表加载层）。同三条在**不含本票改动**的集成分支 fc2573b4 上 ×3 也 9/9 红（`c-hold-base-16b`），改后 ×3 同样 9/9 红（`c-hold-g16b`）：存量红，与本票无关（见范围外发现）。
- `c-hold-g42`（<pruned>）：`42:210` ×10 全绿。
- 本机：`npm run check` 退出 0（合并最新集成分支后，见 `c-hold/check-tail.txt`）。本机浏览器锁全程被别的段占着（退出码 75），没有本机 e2e；本票无可见版面改动，不走截图三轮。
- impeccable `detect --json`：`SongSelect.svelte`、`ConfirmDialog.svelte` 均 `[]`。

## 范围外发现

- `tests/16b-s4-shared-parts.spec.ts:452 / :478 / :531`（选歌页「从游玩回来」的列表加载层 250 ms 去抖与恢复补间）在集成分支 fc2573b4 上远端 ×3 稳定红（9/9），与本票无关；现象：`:452` 外框只出现一次（期望 ≥ 2）、`:478` `list-loading-layer` 3 s 内没出现、`:531` 层可见 726 ms（带 100–430）。疑与 129（选歌页留在屏幕栈里，挂起不卸载）之后「回来」不再重新挂载有关，归 c-reshow（177）或另开票。
- `tests/43d-songselect-details.spec.ts:262` 的私有 `holdConfirm` 没有 `waitForConfirmDialogSettled`，与其余份不一致。没有观察到现象（上面的诊断里立即点也没有按在动画半路），未改。
- 私有 `holdConfirm` 有 11 份副本（上面列表），可以收成一个 helper；本票没有现象要它，没做。
- 39c 的 `clearLibrary` 在删除之后还 `expect.poll(() => rows.count()).toBeLessThan(before)` 5 s：框先收之后，如果存储真的慢到几秒，这一步仍会超时。184 已把它整个移除，所以不再要紧。
