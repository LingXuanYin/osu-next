# 50e：「按住确认的激活时间」的 ms 进了定宽数字格，m 与 s 叠在一起

**Status:** needs-triage

**类别建议**：bug · **区域**：设置
**来源**：（33 段 C 报）滞留确认时长「200 ms」的 ms 进了定宽数字格，m 与 s 叠在一起（SettingsScreen.svelte 的 `${uiHoldActivationDelay} ms`）。／（09b）设置「按住确认的激活时间」（16d，FixedWidthText）ms 叠进数字格（收尾批量开票 2026-11-13，leader roster）

## 现象

33 段 C 与 09b 各报一次，同一处。

## 证据

- src/settings/SettingsScreen.svelte:958：`<FixedWidthText text={`${uiHoldActivationDelay} ms`} />`。
- src/shell/fixedWidth.ts:41-56：fixedWidthSegments 按码点切格，只有排除表（缺省 `. , :`、空格、U+00A0、U+202F）里的字符保持自然宽；`m`、`s` 各占一个以 `0` 为参考宽的格（src/shell/FixedWidthText.svelte），比参考字符宽的 `m` 会溢出格。

## 核实（2026-11-13，集成分支当前提交）

仍存在：单位 ms 没有从定宽文本里排除，调用处没有传 exclude。没有截图验证叠在一起的程度。
