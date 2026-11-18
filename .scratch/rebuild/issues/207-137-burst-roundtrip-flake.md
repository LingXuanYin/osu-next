# 207：137「连改几项」两条用例在远端负载下偶发红（Playwright 往返超过 250 ms 防抖）

**Status:** ready-for-agent

**类别**：bug（测试判据） · **区域**：选歌页筛选防抖 / 测试
**来源**：200（c-tsweep，2026-11-18）的范围外发现，见 `close-2026-11-14/c-tsweep.md`。

## 现象

`tests/137-filter-debounce.spec.ts:148`（burst）与 `:165`（burst-two）要求两次动作之间小于 250 ms 防抖窗；远端有负载时 Playwright 两次动作之间的往返超过 250 ms，列表在第二次动作之前已按第一次重排，用例红（c-tsweep 一次 ×10 红 2/20；基线与最终版 ×10 均 60/60）。产品防抖时长照官方，不动。

## Agent Brief

**Category:** bug
**Summary:** 两条用例改为在页内一个任务里连续派发两次动作（`page.evaluate` 里依次派发同样的输入 / 点击事件），让「两次动作的间隔小于防抖窗」由测试自己保证，不靠 Playwright 往返；断言与防抖时长不变。只改测试。
**Acceptance criteria:**
- [ ] 人为把防抖改成 0 ms（不防抖）时两条用例红；恢复后远端 137 ×20 全绿，并在 02k 段 B 负载配方下 ×10 全绿。
- [ ] `npm run check` 退出 0。
