# 47c：44b E5 固定等待后读 swish，远端负载下延迟播放没到齐

**Status:** needs-triage

**类别建议**：bug · **区域**：测试仪器
**来源**：测试：44b E5（:1157 一族）openRankingAndSettle 固定等 200+30n+400 ms 再读 swish（leader）（收尾批量开票 2026-11-13，leader roster）

## 现象

V44（<pruned>）红 44b E5 :1157，swish 只到 2 声（要 ≥3）；R6 ×5 全过，判间歇。远端负载下延迟播放（首张 200 ms、之后每张 +30 ms 的定时器）没到齐就读了。

## 证据

- tests/44b-ui-sounds-songselect.spec.ts:1129-1143：openRankingAndSettle 末尾 `await page.waitForTimeout(200 + 30 * totalCards + 400)` 后直接返回，不轮询 swish 数。
- tests/44b-ui-sounds-songselect.spec.ts:1149-1156、:1160-1163：两条 E5 用例在它返回后立刻读 `tagged(page, 'leaderboard-swish')` 并断言数量 = visibleCards / ≥3。

## 核实（2026-11-13，集成分支当前提交）

仍存在：等待是固定时长，读 swish 前没有轮询到 swish 数 = visibleCards 的条件。红是间歇的（只在远端负载下），本机只读代码不能复现。
