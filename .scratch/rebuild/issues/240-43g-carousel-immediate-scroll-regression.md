# 240：43g:424「显示项变化 = 立即滚动」回归（排序变化后没有新的滚动位置）

**Status:** ready-for-agent

**类别**：bug（回归，引入提交未知） · **区域**：选歌页谱面列表滚动
**来源**：2026-11-19 远端全量回归（集成分支 `312aa1bd`，`<gate-dir>/full-81553b12-*.log`，重跑 `full-81553b12-rerun-1.log`）。

## 现象

`tests/43g-songselect-carousel-scroll.spec.ts:424` 远端重跑 ×3 全红，报错：`立即：排序变化后只有一个新的滚动位置 Expected 1 Received 0`。

## Agent Brief

**Category:** bug
**Summary:** 先找最后一个绿的集成分支提交：从 43g 关票的并入提交往后，每点远端 ×2 二分找引入提交，读该提交的改动与报告找原因。按原因修：
- 产品回归：修产品，43g:424 就是先红。
- 引入提交按官方改了行为、43g 的期望过时：照官方核对（写明 file:line）后改测试。
**Acceptance criteria:**
- [ ] 报告给出引入提交与原因。
- [ ] 43g 整份远端 ×3 全绿；引入提交所属票的 spec 远端全绿；`npm run check` 退出 0。
