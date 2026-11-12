# 50i：结算页 Miss 标签对比度 4.17:1，低于 4.5

**Status:** needs-triage

**类别建议**：bug · **区域**：结算
**来源**：21b：…结算页 Miss 标签对比 4.17:1（#f01997 / #1f1e24，46h 成绩卡版式）；…；收尾批量开票 2026-11-13，leader roster

## 现象

结算页 Miss 标签 #f01997 压 #1f1e24 的对比度为 4.17:1，低于 4.5:1。46a 曾把 --judgement-miss 明度调到 52%。

## 证据

- src/app.css:1769：--judgement-miss: hsl(325 88% 52%)（折算为 #f01997）；src/app.css:1759-1761 注释记录 46a 的调整
- src/screens/resultsBreakdown.ts:249-252（Miss 取 --judgement-miss）、src/screens/Results.svelte:407、:422（headerColour 取该色）
- 按报告方给的两个色值自行计算：#f01997 与 #1f1e24 的 WCAG 对比度 = 4.168:1

## 核实（2026-11-13，集成分支当前提交）

仍存在：令牌值未再变。对比度来自上面两个色值的计算；#1f1e24 作为成绩卡背景的取值依报告方，本次没有开浏览器核实渲染后的背景色。
