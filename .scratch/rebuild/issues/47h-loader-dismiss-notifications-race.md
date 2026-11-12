# 47h：过渡屏共用 helper dismissNotifications 点关闭后有竞态（count -1）

**Status:** needs-triage

**类别建议**：bug · **区域**：测试仪器
**来源**：（16e）共用 helper loader16b.ts dismissNotifications 点关闭后有竞态（count -1）（收尾批量开票 2026-11-13，leader roster）

## 现象

共用 helper，点关闭后通知计数读到 -1。

## 证据

- tests/helpers/loader16b.ts:762-770：循环里 `click` 之后才求 `(await items.count()) - 1` 作为 toHaveCount 的期望值。点击后若这条通知已经移除，这次读到的 count 已是减过的，再减 1 得到比实际少 1 的期望（清空时是 -1）。
- 同名函数在 tests/helpers/songSelect43v.ts:24 另有一份（被 33b、43v 用），本票只指 loader16b.ts 这份。

## 核实（2026-11-13，集成分支当前提交）

仍存在：期望值在点击之后读，读与移除之间有竞态；是间歇的，只读代码能确定读数时刻在点击之后。
