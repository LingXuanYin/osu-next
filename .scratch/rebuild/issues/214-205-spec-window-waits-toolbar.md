# 214：205 用例的计数窗口没等工具栏滑入走完，偶发红

**Status:** ready-for-agent

**类别**：bug（测试判据） · **区域**：结算页 / 测试
**来源**：204（c-reveal，2026-11-18）的范围外发现，见 `close-2026-11-14/c-reveal.md` 与 `c-reveal/204/`。

## 现象

`tests/205-accuracy-ring-repaint.spec.ts:75` 的计数窗口在工具栏滑入还没走完时就开始，压上时 Paint 可到 24（阈值 25），改前改后都一样，和 204 无关。

## Agent Brief

**Category:** bug
**Summary:** 计数窗口开始前等工具栏滑入动画结束（读动画的 finished / 工具栏偏移到位的信号，不用固定延时），阈值不放宽。只改测试。
**Acceptance criteria:**
- [ ] 人为让圈每帧重画（恢复旧 SVG 画法的临时分支）时用例仍红；恢复后远端 ×20 全绿，窗口内 Paint 读数写进报告。
- [ ] `npm run check` 退出 0。
