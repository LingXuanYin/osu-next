# 189：taiko 鼓卷大音符 bonus 入账时刻比官方早一次更新且不进批

**Status:** ready-for-agent

**类别**：bug（数值 parity，待核） · **区域**：taiko 判定
**来源**：181/180（c-judge2，2026-11-18）的范围外发现，见 `close-2026-11-14/c-judge2.md`。

## 现象

官方鼓卷 tick 的大音符 bonus 在 tick 判完后的下一次更新里被动入账（`osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableDrumRollTick.cs:110-115`）；本仓在 tick 判定的同一次调用里一起入账（`src/modes/taiko/TaikoRuleset.ts:887-892`），差一次更新，也不进 176 的 `PassiveJudgementBatch`。

## Agent Brief

**Category:** bug
**Summary:** 先从官方定出鼓卷 tick 大音符 bonus 的入账时机与它和同帧其他判定的先后（含 `DrawableTaikoStrongableHitObject` / `StrongNestedHit` 的判定窗与 `CheckForResult`），写明 file:line；与本仓对照，不一致照官方改，接到批的同刻排序键上。若顺序与时刻差改变不了任何分数 / 连击 / HP 状态，写明证据后以 wontfix 结。
**Acceptance criteria:**
- [ ] 报告给出官方规则与出处；改动时先红单测（同帧内大音符 bonus 与其他判定的分数 / HP 先后）。
- [ ] taiko 计分夹具不变或逐项对照官方解释；taiko 相关 spec 远端全绿；`npm run check` 退出 0。
