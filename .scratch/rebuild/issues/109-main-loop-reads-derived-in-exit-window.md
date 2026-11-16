# 109：游玩屏离场的 inert 窗口里主循环照跑，仍会读其他 `$derived`

**Status:** needs-triage

**类别建议**：bug（潜在） · **区域**：游玩屏主循环
**来源**：收尾批次段 c-play4（48k，2026-11-16）实现方回报

## 现象

暂停层或失败层淡出的 200 ms 里，整个游玩屏分支停在 inert，主循环却还在跑。48k 只修了 `SkipOverlay` 和 `storyboardPassing` 两处，票面三条流程的 `derived_inert` 警告因此降到 0。

但主循环里还在读 `isWatching`、`showHud`、`visualTargets` 这几个 `$derived`（`src/screens/Gameplay.svelte` 主循环一段，行号以 48k 并入后的集成分支为准），结构上和原来的 `storyboardPassing` 一样。以后主循环里每新加一处 derived 读取，在离场窗口里同样会报。

另外仓库里没有常驻的用例看住这个警告：48k 的探针是临时的，只以文本存进了证据目录。

## 分诊时要定

- 是逐个改成非响应式读取，还是在离场窗口里让主循环停下，一次全堵住。后一种 48k 没有做，也没有实测。
- 要不要加一条常驻用例：开发构建下走一遍票面三条流程，断言 `derived_inert` 为 0。

## 证据

- c-play4 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-play4.md`，48k 一节与「旁支」。
