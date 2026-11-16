# 101：19f「D65 漏接」J+40 质心确定性红

**Status:** needs-triage

**类别建议**：bug（待分清测试还是产品） · **区域**：catch 游玩
**来源**：收尾批次段 c-meas（2026-11-16）实现方回报

## 现象

`tests/19f-hit-state.spec.ts:213`「D65 漏接」J+40：实测质心 657.2，模型位置 662.7，容差 1.0。本机负载 10/10 红、远端 10/10 红、集成分支 `882b37bb` 远端 3/3 红；更早的 gate 日志 c-skin2-48g-hs-base / F1 / G1 也红。

官方 pinned-b11b274d `osu.Game.Rulesets.Catch/Objects/Drawables/DrawableCatchHitObject.cs:74-80`：漏接时 `FadeOut(250)`，物件继续下落。分诊时要定：是用例的模型位置算错（如没算继续下落），还是产品漏接后的下落 / 淡出不对。

### leader 追加（2026-11-16，收尾全量回归）

- 同一份 spec 的 `:359`「D65 全种类」也是确定性红，报错同类：J+40 时圆心应在模型位置 662.7，实测质心 657.3，差 5.46，超过容差 1。当前提交 `3092b00f` ×3 红 3 次；这批改动开工前的 `824cc0ce` ×3 同样红 3 次。和 `:213` 一起分诊。

## 证据

- c-meas 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-meas.md`「范围外发现」1。
