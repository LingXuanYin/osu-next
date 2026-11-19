# c-drawerwarm：278 抽屉光栅预编少跑

分支 `impl/c-drawerwarm`，基于集成分支 85b010e0（交付时集成分支没有新提交，无需合并）。

## 278：核对

brief 说「推测早退条件多数时候成立，没逐项核实」。逐项核实后，**说法成立，且原因比推测更具体**。`prewarmDrawerRaster`（`src/settings/drawerAnimator.ts`）早退条件四项：`shown` 已写、`leaving` 已打、已有副本、已做完。实际命中的是 `leaving`：

- 诊断版（临时分支 `tmp/c-drawerwarm-diag`，页内打点 `__ow278`，读数 `c-drawerwarm/readings/diag-1.txt`）：回访 + 首访各 ×5，10 次全部是同一条时序：
  `warm complete=true` → `frame:`（230 预热帧，第一次打 `data-leaving`）→ `raster:enter` → 约 30–50 ms 后又一个 `frame:`（字体就绪后的重预热，`App.svelte` 的 `drawerFontsRewarm`）→ `raster:check ... leaving=true` → `return false`。
- 入口只在「分区挂齐」那一次由 `void prewarmDrawerRaster(el)` 调用，早退之后再无机会，副本永远不跑。所以不是「多数时候」，是在远端几乎每次。
- 另有一处同类早退：`App.svelte` 的 `warmDrawerLayout(true)` 里 `if (!prewarmDrawerFrame(el)) return`，预热帧被字体重预热占着时同样不会去调预编。

## 先红 / 改后

用例 `tests/278-drawer-raster-prewarm.spec.ts`（三条）：

1. 回访：主菜单 Initial 之后什么都不碰，`.settings-overlay[data-raster-warm="done"]` 在 12 s 内落下；
2. 首访（无 260 预编记录）：同上；
3. 两条都断言副本开始（抽屉行内 `opacity: 0.001`）晚于主菜单挂上 ≥ 1500 ms（260 的 F-N4 窗）。

| 步骤 | 提交 | 远端 | 结果 |
| --- | --- | --- | --- |
| 先红（用例单独一个提交） | 2aad4ca6 | `c-drawerwarm-red-1`，×5 | 10 failed |
| 诊断版（有同样的用例） | 65dcb984 | `c-drawerwarm-diag-1`，×5 | 10 failed，读数见上 |
| 改后 | dfd49268 | `c-drawerwarm-green-1`，×5 | 10 passed（1.7 m） |
| 改后，最终提交复跑 | dfd49268 | `c-drawerwarm-final-green`，×5 | 10 passed（1.7 m） |

改后读数（`green-1`，10 次）：副本开始于主菜单挂上后 2057–2072 ms，`data-raster-warm=done` 落在 4019–4069 ms，抖动 50 ms 以内。

## 改动

- `src/settings/drawerAnimator.ts`：`prewarmDrawerRaster(el, quietUntil)` 改成有界循环（最多 8 轮，`RASTER_ENTRY_ATTEMPTS`）。每轮：等静默期过 → 三个 rAF（让 230 预热帧走完）→ 字体就绪 → 空闲回调 → 检查。`shown` 已写、已有副本、已做完则放弃；`data-leaving` 被占着（`shown` 未写时只可能是预热帧）则再来一轮，不再早退。新导出 `DRAWER_RASTER_QUIET_MS = 2000`。
- `src/App.svelte`：记 `menuShownAt`（片头放完那一刻，`pastIntro` 的 effect）；`warmDrawerLayout(true)` 在预热帧被占着时也照样排预编；预编传 `quietUntil = menuShownAt + DRAWER_RASTER_QUIET_MS`。
- 时机取舍：260 的 F-N4 是「主菜单挂上后 1.5 s」，取 2 s 留 500 ms 给挂载与计时误差。260 首访启动预编在加载圈阶段、应用挂上 4 帧后卸掉，早于片头结束，窗口不重叠。260 的 spec 里「副本编译扣窗」的逻辑仍在，现在读数里副本整体在 F-N4 窗之外。

## 回归

远端（RTX 4090 D）：

- 253、260、123、206、05f、230、232、190 共 55 条：`c-drawerwarm-reg-1`（dfd49268）54 passed、1 failed；`c-drawerwarm-reg-2`（cbbcd09b，与 dfd49268 只差一处已撤的改动）55 passed；`c-drawerwarm-final-reg`（dfd49268）55 passed（10.6 m）。
- reg-1 的那 1 条红：`tests/123-settings-drawer.spec.ts:367`（I 入场曲线）。第一个 `Escape` 之后设置抽屉 5 s 内没关。之后 123:367 单独跑：改前 85b010e0 ×15 全绿、改后 dfd49268 ×15 全绿，green-2 里 ×5 全绿，reg-2 里 ×1 全绿，**复现不出来**。原因未查明，见「范围外」。

本机（RTX 4060 Laptop，`--gpu`）：`node tools/local/e2e.mjs c-drawerwarm 42781 --gpu tests/278-drawer-raster-prewarm.spec.ts tests/253-settings-recheck.spec.ts tests/260-boot-precompile.spec.ts`：15 passed、1 failed。红的是 260「普通 profile 第二次打开」成对读：每对 [首访预编过, 从来不预编] 的片头时刻是 [1245, 1333]、[1567, 617]、[640, 697] ms，同一种配置对内相差 2.5 倍，本机被其它会话占着、读数抖动；这个指标在抽屉挂载之前（片头），与本票改动无关；远端同一条 3 次全绿（reg-1、reg-2、final-reg）。

`npm run check` 退出 0（9928/9928），末尾见 `c-drawerwarm/check-tail.txt`。

impeccable：`detect --json src/App.svelte` 返回 `[]`（`c-drawerwarm/impeccable-App.json`）。没有改样式、版式、文案、动效，副本透明度 0.001、屏上不可见，不走截图三轮。

## 走过的弯路（已撤）

副本稳定跑起来后，我怀疑它给搜索框聚焦、等两帧再失焦的那一步会和玩家打开抽屉抢焦点，造成 123:367 的红，补了一条先红用例并改了 `blur`。用例没等到预期时刻，页内探针（focusin / focusout 时间线）显示：副本的 `search.focus()` 与 `blur` 在同一毫秒，因为 `App.svelte` 的 190 焦点守卫在抽屉收起时一收到抽屉内的 `focusin` 就 `blur()`。**所以假设的竞态不存在，改动和用例都撤掉了**（提交 c5efc5ed、cbbcd09b 不在最终分支上）。

## 范围外

1. **253 的副本里「搜索框聚焦」这一步是空操作**：`src/settings/drawerAnimator.ts` 副本的 `search.focus()` 被 `App.svelte` 的 190 守卫（抽屉收起时，抽屉内 `focusin` 即 `blur()`）当场吞掉，焦点环样式的首次光栅没有被预编到。230 的 `prewarmDrawerFocus` 同理（但那条按 API 计时的读数当时是有效的，没有核实它和守卫的先后）。官方依据：`SettingsPanel.PopIn` 聚焦搜索框（`SettingsPanel.cs:190-191`）。
2. **123:367 在远端有一次未复现的红**（`reg-1`，见上）：Escape 后抽屉不关。副本现在在选歌页上也会稳定地在片头后 2 s 开始跑（改前几乎不跑），凡是在这个时间窗内打开抽屉的用例，都和副本同时发生；副本被 `slideDrawer` 撤掉的路径（`cancelDrawerGhost`）在「打开抽屉」时被走到过多少次，没有读数。建议 leader 全量回归时留意 123 / 206 / 253 类用例的偶发红。
3. 副本不看当前屏：玩家若在 2–4 s 里离开主菜单进了游玩，副本仍会把抽屉挪进视口画一遍（透明度 0.001）。改前它几乎不跑所以没暴露，现在稳定跑。真要避开，应让预编在进游玩时撤掉（`cancelDrawerGhost`）；本票未做。
