# 87：16d「quickRetry 重开音效响一次」远端读到 2 次（基线同样红）

**Status:** needs-triage

**类别建议**：bug（待分清产品还是测试仪器） · **区域**：游玩 / 过渡屏
**来源**：收尾批次段 c-set2（2026-11-15）实现方回报

## 现象

`tests/16d-restart-loader.spec.ts:433` 这条用例的 `:452` 断言「重开音效响一次」，远端读到 2。c-set2 在本段改动前的基线 `39653798` 上跑过同一条，同样红，读数相同（13 过 1 红），所以不是 c-set2 引起的。

分诊时要分清：quickRetry 时重开音效真的播了两次（产品问题），还是计数钩子把同一次播放数了两次（测试仪器问题）。

## 证据

- c-set2 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-set2.md`「回归」第 2 条。
- 基线日志 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-set2/remote/c-set2-base-16d-1.log.txt`。
