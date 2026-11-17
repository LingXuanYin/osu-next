# 145：片头第一帧之前有 170–270 ms 的黑屏

**Status:** needs-triage

**类别建议**：bug（流畅度 / 启动） · **区域**：启动 / 片头
**来源**：140（c-perf3，2026-11-17）实现方报告，见 `close-2026-11-14/c-perf3.md`。

trace 显示这段时间里在做三件事：
- 启动脚本求值；
- 首次布局；
- 中间夹着一次 `FillRRectOp` 首次编译，约 108 ms。

trace 文件：`c-perf3/trace/intro-longframes.txt`。

这段时间画面上没有动画，所以看不出卡顿，但片头会晚出来。
