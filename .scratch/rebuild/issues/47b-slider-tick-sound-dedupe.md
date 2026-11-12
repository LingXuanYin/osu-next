# 47b：滑条刻度音公式在加载页与设置页各有一份

**Status:** needs-triage

**类别建议**：enhancement · **区域**：界面音效
**来源**：44：滑条刻度音公式两份（loaderControlSoundRules.ts 与段 E 的 settingSounds.ts），应合到 src/audio/ui。（段 D 报）；滑条刻度音公式 loader 与设置页各一份 → needs-triage（合并到 src/audio/ui）；收尾批量开票 2026-11-13，leader roster

## 现象

滑条刻度音的音高公式与 30 ms 节流常量在加载页（段 D）与设置页（段 E）各写了一份，归并目标是 src/audio/ui。

## 证据

- src/screens/loader/loaderControlSoundRules.ts:11（SLIDER_TICK_DEBOUNCE_MS = 30）、:16-21（sliderTickPitch），调用在 src/screens/loader/loaderControlSounds.ts:11、:72
- src/settings/settingSounds.ts:22（SLIDER_NOTCH_DEBOUNCE_MS = 30）、:33-36（notchPitch），调用在 :53、:57
- 另有第三份：src/screens/songSelectSounds.ts:75-78（notchPitch）、:83（NOTCH_DEBOUNCE_MS = 30），调用在 :153、:160
- src/audio/ui 下只有 notchTick 样本定义（uiSamples.ts），没有共用的音高 / 节流实现
- 官方：pinned-b11b274d osu.Game/Graphics/UserInterface/OsuSliderBar.cs:66、:77-81

## 核实（2026-11-13，集成分支当前提交）

仍存在，且不止两份而是三份（另有选歌页）；三份的音高公式逐字相同。
