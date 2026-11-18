# 211：构建期 Svelte state_referenced_locally 警告（SongSelect 五列、ToolbarClock）

**Status:** done

**类别**：bug（潜在的状态不同步） · **区域**：选歌页、工具栏时钟
**来源**：209（c-gpuprobe，2026-11-18）的范围外发现，见 `close-2026-11-14/c-gpuprobe.md`。

## 现象

构建日志有 `state_referenced_locally` 警告：`src/screens/SongSelect.svelte:743`（五列）、`src/shell/ToolbarClock.svelte:62`，基线就有。这类警告表示在声明处一次性读了 `$state` / prop 的值，之后值变化时这里不跟着变，可能是真缺陷（值过时），也可能是有意只读初值。

## Agent Brief

**Category:** bug
**Summary:** 逐处判定：值变化后这里是否应跟着变（照官方对应组件的行为，写明 file:line）。应跟着变的改成 `$derived` 或在 effect 里读，并补一条用例（先红：改变来源值后断言界面跟着变）；有意只读初值的改成显式快照写法（如 `untrack` 或把初值作为参数传入），让警告消失并在旁边写一行理由。构建日志里不再有这类警告。
**Acceptance criteria:**
- [ ] `npm run build` 日志里没有 `state_referenced_locally`；把这类警告接进 check 链（警告即失败）或写明为何不接。
- [ ] 真缺陷各有先红用例；选歌页与工具栏相关 spec 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `b83e9163`。c-warn 做完，并入 b83e9163（并入后 check 9803/9803，svelte-check 0 errors 0 warnings）。6 条警告逐处判定为有意只读初值（appliedFilters 照官方 SongSelect.cs:879 首次取恢复值、之后经防抖送入；lastSecond 由 tick 自更新），untrack 包住并写理由，无真缺陷故无行为用例；check 链 svelte-check 加 --fail-on-warnings（改前退出 1）。报告 close-2026-11-14/c-warn.md。
