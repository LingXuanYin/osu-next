# 47d：游玩画布读像素偶发读到整帧纯黑（36b :431 / 36c :457）

**Status:** needs-triage

**类别建议**：bug · **区域**：测试仪器
**来源**：测试仪器：36b :431 与 36c :457 远端偶发读到纯黑 0.0（R4 各 1/5），游玩画布读像素的那一刻整帧是黑的；与 HUD 无关。（R4，leader）；收尾批量开票 2026-11-13，leader roster

## 现象

门禁修 36b（2c02ef6c）先对 36b :431 加了 hideHudForPixels，R4 复跑仍各 1/5 读到 0.0。roster 称 HUD 问题已消，剩另一类间歇：读像素那一刻整帧是黑的。

## 证据

- tests/36b-storyboard-gameplay.spec.ts:453：`hideHudForPixels(page)` 之后接 `probeRgb`（行号已随后续提交移位，原 :431）。
- tests/helpers/pauseMenu.ts:58-61：`hideHudForPixels` 加样式后 `waitForNextRenderFrame`，读数前至少等过一个渲染帧。
- tests/helpers/framebuffer36c.ts:261-265：`probeRgb` 用 `page.screenshot({clip})` 读合成后的页面，不是 `readPixels`。
- tests/36c-gameplay-framebuffer.spec.ts：同一 `probeRgb` 的调用点（原 :457 附近，alpha 1.5 用例）之前只有 `waitTrackTime`。

## 核实（2026-11-13，集成分支当前提交）

unknown。只读代码看，36b 读数前已有等帧步骤，36c 该点只等音轨时间；纯黑是远端截图合成那一刻的时序现象，只在远端复跑才出现，读代码判断不了。下一步：远端复跑，并在读到 0.0 时记录页面当时的 data-play-state 与渲染帧计数。
