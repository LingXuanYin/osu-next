# 96：47r 退出窗口用例远端高红率；gotoSongSelect 本机偶发卡在主菜单

**Status:** needs-triage

**类别建议**：bug（测试仪器，第 2 条可能与 49x 有关） · **区域**：测试仪器 / 主菜单导航
**来源**：收尾批次段 c-play3（2026-11-15）实现方回报

## 现象

1. `tests/47r-exit-window-pageerror.spec.ts:90-99` 远端红率很高：基线 11/20 红、c-play3 head 12/20 红，与 c-play3 无关。实现方推断（未单独验证）：`quitAndResize` 读状态的时刻落在暂停层 200 ms 淡出窗口边缘，应等 `menuGoneAtMs` 非空再读。
2. `tests/helpers/navigation.ts:80-81` 的 `gotoSongSelect` 在本机偶发卡死在点主菜单按钮那一步（c-play3 本机 24c ×10 里 19/20，红的一次死在这里，没走到被测代码；远端同样 ×10 是 20/20）。可能与 49x 之后的主菜单时间线有关，也可能与 94（05d 展开延迟远端红）同源，未追。这个 helper 被大量 spec 共用，偶发卡死会散落成各处的单发红。

3. `tests/helpers/songSelect43v.ts:67-76` 的 `clickAtRest` 在目标不完整落在可视区时回落到 Playwright 自己的 `click`，右键会被随后到的 scroll 关掉菜单（c-ss3 在 49n 里绕开，共用 helper 没动）。

4. `tests/helpers/catch19f-page.ts:67-77` 的 `pauseOnce` 要等 `__owBackdropState().dim`，没有背景图的夹具读不到，会等到超时（c-mania2 报）。
5. `tests/20b-mania-scroll-settings.spec.ts:40` 的按下时刻容差只有 40 ms，读的是渲染器第一帧看到按住的时刻（`src/modes/mania/ManiaPlayfieldRenderer.ts:2133`）；改动前的 mania 源码上本机 16 条红 3 条。建议放宽或改读按键事件时刻（c-mania2 报）。
6. 20j 的基线截图 `baseB` 实时拍，若同一条小节线正好扫过，噪声被抬高、断言既不报红也不报对；79 只让取样时段里没有小节线进键区，没改比较方法（c-mania2 报）。

c-ss3 段（2026-11-16）对第 2 条多一份旁证：它本机 59 ×4 里有一遍卡在 `gotoSongSelect`。

### leader 追加（2026-11-16，c-play4 报回）

- `tests/21b-1-fail-overlay.spec.ts:348`：远端回归 `c-play4-48k-reg-2`（`<pruned>`）上红过一次。这条用例在 `:359-378` 要在暂停菜单淡出的 200 ms 里做完三次 Playwright 往返，远端延迟一大就来不及，在 `:378` 红。本分支和起点 `afd5bcd7` 各单条复跑 6 次，全过。可以减少往返次数，只改测试。证据：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-play4/remote/c-play4-48k-reg-2-1.txt`、`c-play4-21b1-{head,base}-1*.txt`。

### leader 追加（2026-11-16，c-ins7 报回，47d 之后剩下的读像素偶发）

- `39d-default-skin-unaffected.spec.ts` taiko（现在在 `:352`）：远端在 `6c1425a9` 上单跑 ×20，红 1 次。红时 t=2450 玩法带左侧约 73×151 像素的一块偏暗，两张截图互相一致，所以不是截图问题。同一批 80 次读玩法带里，有 8 次要取到第三张才一致；本机 0/20。实现方推断是暂停后随墙钟走的动画还没落定，没有验证。
- `36c:552` 起播后读到 `R=0.0`，红过一次（`f501bacc` ×20 里 1 次）。之后同一读法 ×80 没复现。47d 加了加载期 4 s 窗口、读回与截图同时为黑时重拍，但不确定治到了原因。断言信息现在带三通道读数，下次复现时能看到颜色。可能和 110 是同一类。
- `37b:261` 视频探针在换帧时会重拍，上限 3 次。贴着上限会抛假红，概率低但不是零；远端出现过 2 次重拍。
- 读像素 helper 只覆盖了 36b / 36c / 37b / 37c / 47s。39d-osu、39c 等十几份 spec 仍然直接用 `page.screenshot` 读像素，没有改。探针区上方盖着 DOM 的读数，GL 读回印证不了，要像 39d taiko 那样，用静止画面连拍两张一致来保护。
- 证据：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ins7.md`「范围外发现」2–5。

### leader 追加（2026-11-16，收尾全量回归）

- `tests/46i-dropdown.spec.ts:162`「Form 形态（设置页 HUD 可见性）」：时红时过，红在前提断言「菜单在触发器下方」上（菜单向上翻转了）。远端读数：
  - 本批开工前的 `824cc0ce` ×3：红 0 次。
  - 中间合并点各 ×2：`5f154c98` 0、`dbbb3a5a` 1、`a9959873` 1、`16cbf132` 0、`1cbeb003` 0。
  - tip `3092b00f` ×3：红 2 次。

  红的次数和哪张票并入没有对应关系，判为偶发。可能的原因：菜单弹出那一刻触发器在设置页里的位置不固定，比如滚动或抽屉动画还没落定。

## 证据

- c-play3 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-play3.md`「范围外的发现」3、4；47r ×10 / ×20 对照在 `c-play3/regression-remote.txt`。

- 2026-11-16 leader 追加：121 回归里又出现两条偶发红，一并归入本票。
  - `48m-results-retry-restart:88`：负载高时偶发红。
  - `21b-1-fail-overlay:348`：要在 200 ms 淡出窗口内连做三次 evaluate。
  - 见 `close-2026-11-14/c-ux-play.md` 的「范围外发现」第 3 条。
- 2026-11-16 leader 追加：`44d-ui-sounds-play:636`（C14「分析开关 hide-cursor 整行悬停」没听到悬停音）在 4090 远端偶发红，比例如下：

  | 提交 | 红 / 运行次数 |
  |---|---|
  | 起点 <pruned> | 5/10 |
  | 合并 121、123 之后 39a88cfe | 1/10 |

  不是 121、123 引入的。日志：`<gate-dir>/leader-44d636x10-*.log`（本机）。

- 2026-11-16 leader 追加，以下两项来自 118 的报告：
  - **`44e-ui-sounds-overlays:495-501`（K1）**：面板还在滑入时就去量按键槽，在起点上也偶发红。118 已改成等元素静止后再悬停。
  - **18b S6、39e**：都是远端偶发红，不是 118 引入的。
- 2026-11-16 leader 追加：17e R1 的回归已在 `impl/fix-17e-r1` 修掉。原因是 `openSettings` 只等到 toBeVisible 就返回，抽屉还没滑稳就去取坐标。其他 spec 里凡是只等 toBeVisible、随后在抽屉内按固定坐标点击的，都有同样的隐患（用 locator 点击的不受影响），值得 grep 排查一遍。

- 2026-11-16 leader 追加以下几条，都来自 120 报告（测试侧的竞态与偶发）：
  - **`tests/helpers/toast38b.ts:201-205`**：`cardBodyPoint` 不等卡片停稳就取位置。其他调用方有同样的问题，宜把等待收进 helper 本身。
  - **搜索加了 250 ms 防抖之后**：凡是「填完搜索立刻断言行数」的写法都变脆了。目前只有 43g 撞上，已改。宜加一个公用的「等筛选生效」helper，统一替换。
  - **`tests/43n-songselect-panel-motion.spec.ts:396-419`**：共用的 `window.__s43n` 有竞态，只在本机偶发红。
  - **44b `:830`**：在全量回归里偶发红过两次，单独跑 15 次全绿。
- 2026-11-17 leader 追加（来自 143）：124 改成预挂载设置页后，点工具栏时抽屉立刻开始滑入。凡是点开设置后马上 `click()` 抽屉内控件的 spec（32b、32c、123、22i 等），都可能撞上 Playwright 的稳定性重试。宜统一换成等抽屉滑完的 helper（`openSettings` 已经这样做了）。
- 2026-11-17 leader 追加（来自 c-scale）：凡是在页面里用 rAF 逐帧写值、spec 再去采样的动画，远端卡顿时都可能因为晚一帧而假红，原因是默认的采样在页面当帧写值之前就读了。`motion118` 的 `afterFrame` 读法能解决这个问题，其余同类 spec 宜改用它。
