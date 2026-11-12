# 50k：无调用方 / 位置不当的残留代码清单

**Status:** needs-triage

**类别建议**：enhancement · **区域**：代码清理
**来源**：（16e）loaderVisualAt().backgroundBrightness 与 backgroundBrightnessAt 已无调用方；（38h）App 托盘 toolbarHidden 的 intro 条件已不可能为真；39e 的 LegacySwellRemainingHits 无调用方；25e：InputCapture.onAction 只剩测试用；39l：applyImportedSkin 第一个参数只剩测试夹具用；20j 发现：光晕跨模式 import catch/catchGlow.ts；收尾批量开票 2026-11-13，leader roster

## 现象

六项残留，逐项核对今天都还在。

## 证据

- loaderVisualAt().backgroundBrightness：src/screens/loader/PlayerLoader.svelte:406 取 `loaderVisualAt` 的结果但不读该字段；src/screens/loader/loaderTimeline.ts:253-298 仍在算它；入场背景亮度走另一条 `playerEntryFrameAt`（src/screens/loader/playerEntry.ts:46-52）。
- App 托盘 intro 条件：src/App.svelte:1609 `NotificationTray toolbarHidden={… screen.name === 'intro' …}`；而 :1606 的挂载条件 `notificationsEnabled` 在 intro 时恒为假（src/shell/overlayGate.ts:47）。
- LegacySwellRemainingHits：src/modes/taiko/legacySwellRemainingHits.ts:32 定义；git grep 只在它自己的测试里被引用。
- InputCapture.onAction：src/engine/InputCapture.ts:242、:296；唯一生产调用 src/screens/Gameplay.svelte:1174-1200 对该位置传 `undefined`。
- applyImportedSkin 第一个参数：src/skin/currentSkin.ts:215 `_data` 未使用；非测试代码没有调用方（git grep 只命中测试与测试夹具）。
- mania 光晕跨模式引用：src/modes/mania/ManiaArgonStage.ts:19 `import … from '../catch/catchGlow.ts'`。

## 核实（2026-11-13，集成分支当前提交）

present。六项都仍在。
