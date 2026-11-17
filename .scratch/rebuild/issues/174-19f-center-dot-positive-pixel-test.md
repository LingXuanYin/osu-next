# 174：补「判定后接盘中心白点确实画出来」的像素正期望

**Status:** ready-for-agent

**类别**：enhancement（测试覆盖） · **区域**：catch 接盘
**来源**：159（c-frames，2026-11-17）的范围外发现，见 `close-2026-11-14/c-frames.md`。

## Agent Brief

**Category:** bug
**Summary:** 现在没有用例能抓到「中心白点从来不画」：19f:214 量的是相对判定前一帧的比例，前后都没有就看不出；`tests/19f-argon-pixels.spec.ts:95` 用 `excludeRadiusPx: 13` 把中心排除了。补一条正期望：判定后某帧中心区域的亮度高于阈值（阈值从官方部件的颜色与 alpha 推出，写明 file:line）。
**Acceptance criteria:**
- [ ] 人为让中心白点永不画，新用例红；恢复后远端 ×10 全绿（读像素走 `tests/helpers/frameSync.ts`）。
- [ ] 只加测试；`npm run check` 退出 0。
