# 289：`43j-songselect-mods-panel.spec.ts:1364`（OPTIONS-DANGER）远端偶发红，`selectDifficulty` 等 `globalSettled` 超时

**Status:** done

**类别**：bug（测试稳定性，或产品回归，待定） · **区域**：选歌页全局选中 / 43j
**来源**：284（c-ssclick，2026-11-19）回归中发现，见 `close-2026-11-14/c-ssclick.md:36` 与 `c-ssclick/284/43j-*-summary.txt`。

## 现象

- 远端单跑 ×5：基线 `23f149ab` 红 3 次、绿 2 次；284 的分支 `<pruned>` 红 2 次、绿 3 次。两边一样不稳，不是 284 带进来的。
- 每次都红在 `selectDifficulty` 等 `globalSettled` 时超时。
- 287 刚查清 43m-c E8 的同类问题：防抖每帧最多计 `1000/fps`（官方 `SongSelect.cs:444-445`），选歌页的渲染长帧会把 300 ms 防抖拖长到墙钟 500 ms 以上（`close-2026-11-14/c-e8.md`）。这里的超时可能同源，尚未核实。

## 待定

1. 先二分：从哪个提交开始变得不稳。候选是 273（c-fpsmeter），它让防抖改读常驻帧率计。
2. 再看 helper 等 `globalSettled` 的超时，有没有算上「防抖按每帧封顶推进」这一层。

## Agent Brief（2026-11-22 leader 分诊）

**Category:** bug（测试或产品竞态，诊断优先）
**Summary:** 查清 OPTIONS-DANGER（现在在 `tests/43j-songselect-mods-panel.spec.ts:1204`，`selectDifficulty` 在 `:1230`）在测试中途导入第二个集合、再在里面选难度时，等不到全局选中落定的原因，修在原因上。

**Current behavior:** 基线约 3/5 红，红在 `selectDifficulty` 等探针（`data-global-pending=false` 且 `data-global-diff-key` 等于所点行）15 s 超时（`tests/helpers/songSelect43m.ts:305-316`）。帧率封顶（`songSelectGlobalSelection.ts:81-83`）最多把 150 ms 拖到约 0.5 s，解释不了 15 s。

**待验的三类原因：**
- (A) pending 一直为真（rAF 饿死，或不断重新入队）；
- (B) pending 已假，但全局键不是所点行。候选竞态：`refresh()` 先换 `sets` 再 `await` 旗标（`SongSelect.svelte:514-523`），测试的 `poll(count==2)` 在导入后重选和队列重建之前就放行；点唱机异步回声的 adopt 会 `cancel` 待决（`:1710-1735`、`:1913-1918`）；
- (C) 点击没落在目标行上。

**官方：** `SongSelect.cs:427-451`（入队清零、按住 ×2、封顶、到点）、`:588-640`；点唱机订阅全局 `Beatmap`（`MusicController.cs:97-101`）。

**Desired behavior:** 红时的现象归入 A/B/C 之一，修在对应原因上。B 类若违背官方「点唱机跟全局 Beatmap」的语义就修产品，否则让测试等导入落定再点；C 类修 helper。不加固定等待，不靠加大超时。

**Acceptance criteria:**
- [ ] 基线远端 ×10，红时转储：两个探针值、期望键、active 行键、点唱机当前曲目键、逐帧 dt。写进报告并归类。
- [ ] 把修掉的原因弄回去，指名断言变红并附消息。
- [ ] 43j、43m-c、43m 键盘遍历、43o、43d、43h、284、43g 远端全绿；43j OPTIONS-DANGER ×10 全绿。

**Out of scope:** 防抖常数；选歌页渲染长帧（270 / 288）。

## Comments

- 2026-11-23 leader 关票：并入集成分支 `4228ed4c9`。c-diag289 已合并。原因（C 类）：点集合面板后，轮播滚动居中期间目标行还在移动，点击落点偏移；293 之前偶尔落在行内的收藏钮上，点击被吞掉。改动只在 helper：`selectDifficulty` 点之前等目标行停稳（`rowStill`，有上限）；`clickUnlessSelected` 点完确认这一行已是轮播选中，否则报错并写明点击落点。证据：落点读数和 9 份历史现场；把吞点击的按钮人为加回去，远端 3/3 红在新断言上；最终版本上 OPTIONS-DANGER ×10 全绿，8 份 spec 回归 148 条全过，43d 连点 ×5 全绿。在当前代码上，等行停稳是预防性的。报告：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-diag289.md`。
