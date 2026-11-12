# 47k：TaskStop 杀不掉 `bash script &` 起的子脚本，浏览器队列文件继续被刷新

**Status:** needs-triage

**类别建议**：bug · **区域**：测试仪器
**来源**：工具：TaskStop 杀不掉 `bash script &` 起的子脚本，浏览器队列文件会被继续刷新。来源 43q；收尾批量开票 2026-11-13，leader roster

## 现象

43q 实现方报：用 `bash script &` 起的子脚本，TaskStop 杀不掉；子脚本继续循环调 e2e / shot，全机共用的浏览器队列文件（`<git 公共目录>/ow-browser-queue/<槽位>`）被一直刷新，别的槽位排在它后面。

## 证据

- tools/local/lib.mjs:173-209 `queueAhead`：每次尝试都把 `{ queuedAt, seenAt: now }` 写回 `ow-browser-queue/<槽位>`；:175 `QUEUE_STALE_MS = 10 * 60_000`，只有 10 分钟没再来的登记才作废；登记里不含 PID。
- tools/local/lib.mjs:177-185 的存活检查（`process.kill(pid, 0)`）只用于持锁者，不用于队列登记。
- tools/local/README.md:51 写明「不要自己写循环排队」，仓内没有收掉这类孤儿循环的机制。

## 核实（2026-11-13，集成分支当前提交）

present：仍存在。队列登记只靠 `seenAt` 过期，孤儿循环只要还在调用就一直续命。TaskStop 杀不掉后台子脚本这一半在仓外（工具行为），本仓一侧没有手段识别登记属于已死的会话。
