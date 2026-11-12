# 48p：摇铃数字有两套实现（39j 另起 loadSkinScoreFont）

**Status:** needs-triage

**类别建议**：enhancement · **区域**：游玩
**来源**：39e 的 LegacySwellRemainingHits 无调用方；39j 用自己的 loadSkinScoreFont 画摇铃数字（两套实现）。；收尾批量开票 2026-11-13，leader roster

## 现象

39j 用自己的 loadSkinScoreFont 画摇铃数字；39e 的 LegacySwellRemainingHits 无调用方（后者另列入无调用方代码清单）。

## 证据

- src/modes/taiko/legacySwellRemainingHits.ts:32（LegacySwellRemainingHits 类）：生产代码里没有任何引用，只有 legacySwellRemainingHits.test.mts 使用
- src/modes/taiko/skinTextureBridge.ts:139（loadSkinScoreFont）；src/modes/taiko/TaikoPlayfieldRenderer.ts:35、:891（加载时取分数字体）
- src/modes/taiko/legacyPlayfieldVisuals.ts:380-396（updateDigits 用 layoutLegacyText 排版摇铃数字，即实际在用的那一套）

## 核实（2026-11-13，集成分支当前提交）

仍存在：两套摇铃数字路径并存，其中 LegacySwellRemainingHits 无生产调用方。
