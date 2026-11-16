# 147：38c-jukebox-next-plays:337 与 43s-songselect-return-jukebox:186 远端必红

**Status:** needs-triage

**类别建议**：bug · **区域**：点唱机 / 测试夹具
**来源**：132（c-shell2，2026-11-17）实现方报告的范围外发现。

## 现象

在 2e9eadbc 和 c-shell2 分支上各跑 ×5，两边都是 10/10 红，错误信息逐字相同：前置条件「加载必须仍被拖在窗口里」不成立。38e 加载窗口夹具依赖的这个前提，在远端已经不成立，原因没查。证据在 `close-2026-11-14/c-shell2/` 下。
