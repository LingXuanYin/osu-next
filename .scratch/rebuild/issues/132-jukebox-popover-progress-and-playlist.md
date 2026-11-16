# 132：点唱机浮层缺进度条和播放列表开关

**Status:** needs-triage

**类别建议**：enhancement（功能 parity） · **区域**：外壳 / 点唱机
**来源**：118（c-ux-shell，2026-11-16）实现方报告的范围外发现，见 `close-2026-11-14/c-ux-shell.md`。

## 现象

- **官方**：`NowPlayingOverlay` 上有可拖动的进度条和播放列表开关，见 pinned-b11b274d `NowPlayingOverlay.cs:46,52,195,205`。
- **本仓**：118 已经把浮层的位置、尺寸和弹入动画改成照官方，但这两个控件还没有。
