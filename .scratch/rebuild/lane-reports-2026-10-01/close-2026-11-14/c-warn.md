# c-warn：211 Svelte state_referenced_locally 警告

分支 impl/c-warn（基于 506523ce）。

## 核对（当前代码）

构建日志 6 条警告，位置与票面一致（行号因列偏移略有差别）：
- `src/screens/SongSelect.svelte:745`（五列）：`appliedFilters` 的初值。
- `src/shell/ToolbarClock.svelte:62`：`lastSecond = now.getSeconds()`。

## 逐处判定：两处都是有意只读初值，没有真缺陷

- appliedFilters：这一份是「喂给筛选管线的已防抖条件」，第一次筛选立即执行、取进页时恢复出来的值（官方 `SongSelect.cs:879` `isFirstFilter`）；之后控件值的变化由下方 `$effect` 经 `filterDebounce.request` 送进来，250 ms 合并后才写回（`SongSelect.cs:870`、`:874-885`）。改成 `$derived` 会取消防抖，是错的。
- lastSecond：只用来和 `tick()` 里新取的秒数比较，`tick()` 自己更新；初值就是挂载时 `now` 的秒数（与首次落位的指针同一刻，官方 `ClockDisplay.cs:13-19` LoadComplete）。不需要随 `now` 重算。

按票面「有意只读初值」分支处理：包 `untrack(...)`，旁边一行理由，行为不变。没有真缺陷，所以没有「改变来源值后界面跟着变」的用例可写，不新增行为 spec；门禁本身的先红后绿是证据。

## 门禁

`package.json` 的 check 链里 `svelte-check` 加 `--fail-on-warnings`。svelte-check 报的就是编译器警告（含 state_referenced_locally）；之前警告只打印、退出码 0，所以基线 check 是绿的。

- 先红：基线（改前）`svelte-check --fail-on-warnings` 退出 1，6 条 WARNING，见 `c-warn/svelte-check-baseline-red.txt`。
- 改后：`0 ERRORS 0 WARNINGS`；`vite build` 日志里 `state_referenced_locally` 0 条。
- 范围不限于这一类：所有 Svelte 编译器警告（含 a11y）都会让 check 红。当前全仓 0 条，不会误伤；以后新增警告要么修、要么写明理由。

## 回归

`npm run check` 通过（svelte-check 0/0，单测 9802 pass 0 fail，tools 9 pass），末尾 20 行见 `c-warn/check-tail.txt`。远端 e2e 结果见返回消息。

## impeccable

只改 `<script>` 里两处，没有改模板 / CSS / 文案，不跑 detect。
