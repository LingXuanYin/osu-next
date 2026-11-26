# c-select2：133 + 137 + 138 实现报告

分支 `impl/c-select2`（基于集成分支 2e9eadbc）。证据在 `c-select2/`：`133/`、`137/`、`138/`、`impeccable.txt`。远端日志在 `<gate-dir>/c-select2-*`（未入库）。

## 133：选歌页「对话框开着」改读外壳状态

**核对**：brief 说的四处探测，当前行号 2826、3219、3504（含壳层浮层探针）、4136。核对属实；另有一处壳层浮层探针 `SHELL_OVERLAY_SELECTOR`（探设置抽屉 / 点唱机节点）。118 的确认框在收起期撤掉 `role="alertdialog"`、123 的设置抽屉常驻挂载，探节点各被打破过一次。

**做法**：新增 `src/shell/modalOverlay.ts`：`modalOverlayOpen()` = 确认框登记（`blockingOverlays.ts`，`ConfirmDialog` 的 `open` 为真时登记、转为收起的那一刻撤销）‖ `overlayGate` 的 `'settings'` ‖ `'jukebox'`；`subscribeModalOverlay` 只在有无翻转时通知。`overlayGate.ts` 补了订阅出口。`SongSelect.svelte` 四处 `document.querySelector('[role="alertdialog"]')` 与 `SHELL_OVERLAY_SELECTOR` 全部删掉。右键菜单、下拉、弹层不算（它们归 `screenHotkeysEnabled()` 管热键）。

**先红**：`src/shell/modalOverlay.test.mts`（5 条）在模块不存在时红、接上后绿。这张票是等价重构，行为与 118、123 的现状一致，没有只在改前才出现的用户可见差异，所以没有 e2e 先红；e2e 靠 118（收起 500 ms 内 Shift+Delete）、43l、43m、46a 等存量用例守着，改后远端全绿（见回归）。

## 137：全部筛选条件共用 250 ms 防抖

**核对**：官方 `SongSelect.cs:870-885` 属实；`FilterControl.cs:229-283` 里排序、分组、星级、收藏、搜索都经 `updateCriteria`，星级另有 50 ms 滑块去抖（`:248-259`）。本仓此前只有搜索防抖（`appliedSearchQuery`）。

**做法**：纯模块 `src/screens/songSelectFilterDebounce.ts`（`FilterDebounce`：每次请求取消上一次待决、排 250 ms；与已生效相同不排）。`SongSelect.svelte` 的管线读 `appliedFilters`（搜索、排序、方向、分组、星级），控件仍显示实时值；星级保留 50 ms 滑块去抖再进共用防抖。第一次筛选立即生效：进页时 `appliedFilters` 初值取恢复值。`scopeFilterSignature` 改读防抖之后的值（官方退出限定后又发一次 `criteriaChanged`，列表在到点那刻才变）。

**先红**：单测 `songSelectFilterDebounce.test.mts`（12 条，模块缺失时红）；e2e `tests/137-filter-debounce.spec.ts`（页内每帧比列表签名，动作取输入事件 `timeStamp`），远端对未接线的 <pruned> 跑出 6 条全红：排序方向 2.6 ms、星级 60.8 ms 就变（`137/red.txt`）。

**改后读数**（远端，`137/*.json`）：排序方向 260.3 ms、分组 269.3 ms、星级 313.3 ms（= 50 + 250 + 一帧）；窗口里「点方向、再点方向」回到原样 → 列表 0 次变化；两项连改 → 第一次变化落在最后一次动作后 254 ms。控件显示（方向钮文字）立即变，有断言。

**存量 spec 的受影响处**（都是「改完排序 / 分组、没等防抖就读列表」，产品行为是对的，改的是测试）：`34d` 分组标题个数先等标题出现；`43h`（2 条）、`43m` TR06、`song-select-lastplayed-search` 加 `filterDebounced(page)`（`helpers/songSelect43m.ts` 新增，等 350 ms + 列表静止）；`useFlatCarousel`（`helpers/songSelect43o.ts`，31 处用）在列表换成单行结构后加 `panelsSettled`：43n 间距用例在改后连红两次（基线绿），原因是面板在防抖到点才开始就位，用例按旧坐标点中了运动中的面板。

## 138：排行榜成绩卡右键菜单跟随目标

**核对**：官方 `ContextMenuContainer.cs:107-131` 属实；共用 `ContextMenu` 早在 120 / B-12 就支持 `anchor`（跟随、滚动不收、目标不在场收起），`LeaderboardPanel` 只是没传。brief 里的 `:508` 是 `<ContextMenu>` 那一行，属实。

**做法**：`LeaderboardPanel.svelte` 记下被右键的 `.lb-slot`（`event.currentTarget`），传 `anchor={menuTargetElement}`（`isConnected` 才算在场）。没有改 `ContextMenu` 的逻辑，只更新头注释。

**先红**：`tests/138-leaderboard-menu-follows-target.spec.ts`，远端对未传 anchor 的 8ef9fff6：滚轮之后菜单消失，2 条红（`138/red.txt`）。改后绿。排行榜整体斜切，滚动带水平分量，用例断言菜单的水平位移与卡片一致。

**截图**（`138/menu-{before,after}-{1280x720,1920x1080,1024x768}.png`，DPR 2，远端）：三个视口各一对，亲眼看过：before 菜单在 #2 卡上、after 列表滚动后菜单仍贴在 #2 卡同一相对位置，没有消失、没有错位。

## 门禁

- `npm run check`：退出 0（9560/9560 单测）。
- impeccable `detect --json`：SongSelect、LeaderboardPanel、ConfirmDialog、ContextMenu 全是 `[]`（`impeccable.txt`）。
- 并入集成分支 e5d2b986 之后重跑：`npm run check` 退出 0，9582/9582（尾 20 行在 `c-select2/check-tail20.txt`）。
- 远端回归（RTX 4090 D）：
  - 133 改后（fa64f7d3）：8 份受影响 spec，168 过 1 红（43s，见下，基线同红）。
  - 137 / 138 全部改完（<pruned>）：35 份（所有用 `useFlatCarousel` / `filterDebounced` 的 spec + 133、137、138 受影响面），4 块共 462 过 6 红，6 红全部在未并入本段改动的基线 2e9eadbc 上同样红（`c-select2-base-1`、`c-select2-base-2`），与本段无关：`43s` ①b、`38c` 38e（点唱机加载窗口的前置，两条同一类）、`46i`×3（设置抽屉里的 Form 下拉落点）、`43i` 行滚出可见范围（10 对 11，基线同值）。
  - 中间轮：34d、43n、43h×2、43m TR06、lastplayed 因没等防抖红过，已改测试（见 137 一节），43n 在基线是绿的。
- 本机：只跑了单测与 check；e2e 全部走远端（本机浏览器锁排队，工单允许远端结果作依据）。

