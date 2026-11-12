# 50g：设置持久化防抖 300 ms，官方 100 ms 且退出时同步保存：300 ms 内刷新 / 关页丢改动

**Status:** needs-triage

**类别建议**：bug · **区域**：设置
**来源**：收尾批量开票 2026-11-13，leader roster。
  - （门禁修 38h 39b 报）设置持久化防抖 300 ms，官方运行中 100 ms、退出时同步 Save（osu.Framework ConfigManager.cs:354-362、:385-392）；改完设置 300 ms 内刷新会丢改动。pagehide 刷写试过无改善。
  - 39l：设置写回 300 ms 防抖窗口内关页丢选中；…

## 现象

设置持久化防抖 300 ms，官方运行中是 100 ms、退出时同步 Save；改完设置 300 ms 内刷新或关页会丢改动。门禁修（<pruned> / <pruned>）只改了测试，产品没动；pagehide 刷写试过无改善已撤。

## 证据

- `src/settings/store.ts:113`：`const debounceMs = options.debounceMs ?? 300`；`:125-137` 按键防抖后 `kv.set`；`git grep -n "pagehide\|beforeunload" -- src/settings src/App.svelte` 无命中，没有退出时刷写。
- 官方：osu-framework pinned-framework-2026.629.0 的 `ConfigManager.cs:354-362`、`:385-392`（报告人给出的行号，本次未重新对照）。

## 核实（2026-11-13，集成分支当前提交）

仍存在：防抖常量与写盘路径未改，没有退出刷写。
