# 49s：星级滑块端点双击复位未做

**Status:** needs-triage

**类别建议**：enhancement · **区域**：选歌
**来源**：34d 发现：滑块端点双击复位未做；收尾批量开票 2026-11-13，leader roster

## 现象

星级范围滑块的两个端点双击后不会复位。

## 证据

- src/screens/StarRangeSlider.svelte:98-150：只有 `onpointerdown / onpointermove / onpointerup / onpointercancel / onlostpointercapture`，无 `dblclick` 处理；`git grep -i dblclick -- src/screens` 无命中。

## 核实（2026-11-13，集成分支当前提交）

present：无双击复位。
