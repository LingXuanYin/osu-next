# 47v：osu 转盘光标旋转没按游玩速率缩放

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：（22g 发现）osu 转盘光标旋转没按游玩速率缩放（SpinnerRotationTracker.cs:106-107）。；收尾批量开票 2026-11-13，leader roster

## 现象

官方 AddRotation 把每次角度增量乘以 |游玩速率| 再累加并上报（DT / HT 下转盘转动量随速率变）。本仓累加光标角度增量时没有乘速率。

## 证据

- src/modes/osu/OsuRuleset.ts:1818-1822：reportSpinnerDelta(spinner, delta, ...) 与 spinner.currentRotationDeg += delta，delta 是原始光标角度差，没有乘速率；:1908-1923 reportSpinnerDelta 内也没有速率因子
- src/modes/osu/OsuRuleset.ts:1800-1809：SO 路径的合成增量注释自述官方 AddRotation 再乘游玩速率，只对 SO 用谱面时间折算
- 官方：pinned-b11b274d osu.Game.Rulesets.Osu/Skinning/Default/SpinnerRotationTracker.cs:106-107（delta = (float)(delta * Math.Abs(rate))，rate 取 gameplayClock.GetTrueGameplayRate()）

## 核实（2026-11-13，集成分支当前提交）

仍存在：旋转量与整圈数的累加路径里读不到任何速率因子。
