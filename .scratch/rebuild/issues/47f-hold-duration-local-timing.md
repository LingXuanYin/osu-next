# 47f：42 号票按住时长用例在本机 --gpu 基线上 ×5 全红（实际间隔多 120–360 ms）

**Status:** needs-triage

**类别建议**：bug · **区域**：测试仪器
**来源**：（33 段 B 报）42 号票按住时长用例在本机 --gpu 基线上 ×5 全红（mouse.down→waitForTimeout→mouse.up 实际间隔多 120–360 ms），远端过；收尾批量开票 2026-11-13，leader roster

## 现象

42 号票按住时长用例靠 `mouse.down` → `waitForTimeout(target)` → `mouse.up` 的墙钟间隔。33 段 B 报在本机 --gpu 基线上 ×5 全红，实际间隔比目标多 120–360 ms；远端 S23 过。roster 另一条（33 段 B 并入记录）判为本机环境。

## 证据

- tests/42-confirm-dialog.spec.ts:359-362（目标 `500 - 5 * f`，f 为实测帧长）、:413-415、:478-497：都是 `mouse.down()` / `waitForTimeout(n)` / `mouse.up()`，间隔由 Playwright 到浏览器的往返决定，用例内没有读回实际按住时长。

## 核实（2026-11-13，集成分支当前提交）

unknown：只读代码判断不了。间隔偏差来自本机运行时的调度（浏览器、GPU 与其它进程抢 CPU），读代码只能确认用例依赖墙钟间隔，确认不了今天本机上是否仍红。下一步：按 tools/local/README.md 拿浏览器锁后，本机 --gpu 复跑该用例 ×5，并在 mouse.down 与 mouse.up 两侧各记 performance.now() 看实际间隔。
