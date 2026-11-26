# 24e：osu 滑条跟随的「打头键」规则（追加票）

**Status:** done

**阻塞于**：24c（同文件 `src/modes/osu/OsuRuleset.ts`、`cursorTrack.ts`）。
**性质**：数值 / 行为 parity。**起因**：24c 第 1 轮核实（`.tmp/24c-verify-r1.md` 第 1 节）。DEBTS D25。

## 现状

本仓滑条跟随只看「任意点击键按着」（合并的 down/up 模型，`OsuRuleset.ts:40-43` 注明未建模此规则）。
官方 `osu.Game.Rulesets.Osu/Objects/Drawables/SliderInputManager.cs:231-247`、`:276-290`：headCircleHitAction / timeToAcceptAnyKeyAfter——
头判定时若另一键已经按着，就**只认打头的那个键**，直到另一键松开一帧后才接受任意键。
后果（核实方举例）：SG 下「长按被拦键、只点放行键打头」这种打法，本仓能保住滑条跟随，官方不能。一般双键交替演奏也可能在边界上与官方不同。

## 要建什么

1. 回参照树逐行确认规则全貌（何时记录 headCircleHitAction、timeToAcceptAnyKeyAfter 何时置位 / 清除、与 SG / AL 拦截、与 AP / Relax 的关系、回放 / seek 下如何恢复），写成表、每行出处。
2. 本仓若需要按键分别记（左 / 右动作），改 `cursorTrack.ts` / `OsuRuleset.ts` 的按住模型；**对不涉及此规则的路径零行为变化**（写论证 + 回归证据）。
3. 回放：本仓回放帧的形态（24c 起门的决定以 heldOnly 烘进帧）下，规则在重看时要与现场逐 tick 一致。

## 验收条件

1. 🔴 端到端（真实键盘输入）：构造「头判定时另一键已按着」的场景，断言滑条 tick 结果与官方规则推出的一致（绝对值）；修复前红、修复后绿、拔线红。
2. 现场与回放逐 tick 相同（参考 `.tmp/v-24c-r1-specs/v24c-replay.spec.ts` 的比对手法）。
3. 回归：全部 `tests/24*.spec.ts`、`tests/gameplay-*.spec.ts`、`tests/local-scores.spec.ts` 绿；`npm run check` 0 红。

## 红线

- 规则只认源码；不许凭「应该这样」推断边界行为。

## 关票（2026-10-07 对账补记）

已于 **2026-10-01 关闭**，提交 `299976c`（实现 4 个文件、单测 3 份、端到端 `tests/24e-replay-fidelity.spec.ts` 与 `tests/24e-slider-head-key-rule.spec.ts`；云端回归 19 份 71 条全绿，接线逐一拔线精确红；并发形态按所有者「全局 1 槽位」改为 8 次串行零红，豁免见 DEBTS D33）。报告 `lane-reports-2026-10-01/24e-fix-r3.md`、`24e-verify-r1.md`。当时票表未打 ✅，2026-10-07 对账补记。

## 豁免与回归面裁决（2026-10-01，leader）

**裁决 1：验收条件 3 的形态偏离，准予豁免（有记录）。** r2 原文是「3 道并发槽位 ×3 轮」，目的是压同机争用；2026-10-01 所有者定的「全局同时最多 1 槽位 / 1 条 spec」使并发形态不可复现。实现方做的是 8 次**串行**重跑（4 × slider-head-key-rule + 4 × replay-fidelity），零红。豁免理由：本轮新引入的位置判据把余量从「贴 400 ms miss 窗边缘」提到 **200.5 ms**，而核实方实测过的最坏落点偏移是 **~123 ms**（约 1.6 倍），该用例对争用类抖动的敏感度已大幅下降，串行重复的覆盖损失可接受。**豁免不等于达成**，报告 §7 已按此措辞改写。余量 1.6 倍仍偏薄，与 D30 同类，已登记观察。

**裁决 2：验收条件 3 的回归面不并入 05b，由 leader 自己补跑。** 核实方建议折进 05b 全量回归，驳回：05b 是主菜单屏的实现票，验收面是 `tests/05*` 与主菜单交互，不含 `tests/24*.spec.ts`、`tests/gameplay-*.spec.ts`、`tests/local-scores.spec.ts`；把 24e 的回归塞进无关票的验收里，正是 DEBTS 要防的「交接被丢掉」。回归面 19 份 spec（8 × 24* + 10 × gameplay-* + local-scores）由 leader 在远端逐份整份跑，跑绿之前 24e 不关票（后来已跑绿并关票，见上）。
