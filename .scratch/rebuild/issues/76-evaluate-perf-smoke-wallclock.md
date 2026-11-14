# 76：两条单测依赖墙钟，整机负载下偶发红（故事板二分查找性能冒烟、导入替换的 zip 字节比较）

**Status:** needs-triage

**类别建议**：bug · **区域**：测试仪器（单测）
**来源**：leader 2026-11-15，c-play2 并入后（2a950e1c）连续两次 `npm run check` 各红一条，换了一条红；两条都与 c-play2 无关

## 现象 1：故事板 evaluate 的二分查找性能冒烟

`src/storyboard/evaluate.test.mts:127`「binary search does not degrade near the end of a long command timeline」第一次 check 红：late query 59.2 ms，early query 4.29 ms，判据 `lateMs < earlyMs * 10 + 5`。当时本机有八、九个实现段同时在跑浏览器与 check。同一提交上单独跑这个文件 ×5 全过；`src/storyboard/evaluate.ts` 与这个单测自 94ac63a9 起没改过。

- 判据只比较两段各 500 次查询的墙钟总时长，一次 GC 停顿或调度抢占落在 late 段就会超出。
- 可选修法（分诊时定）：比较操作计数（给二分查找注入计数器）代替墙钟；或取多次的中位数。

## 现象 2：导入替换终态逐项相同

`src/storage/import.test.mts:720`「importOszFiles 替换成功：终态与"只导入新版本"的终态逐项相同（id 之外），旧标记清空」第二次 check 红，用时 50 ms。差异只在 zip 本地文件头偏移 10 的那个字节（39 对 40），也就是 DOS 修改时间：两份 .osz 夹具在两个时刻打包，跨过了 DOS 时间的 2 秒边界。同一提交上单独跑 ×6 全过。

- 负载下用例变慢，跨边界的概率变大。
- 可选修法：夹具打包时固定 `mtime`（fflate 的 zip 选项），或者比较时不比 raw 字节而比解包后的内容。

## 证据

- 失败输出：`<leader-scratch>/chk-play2.log`、`<leader-scratch>/chk-play2b.log`（本机，不入库）第 12725 行起。
