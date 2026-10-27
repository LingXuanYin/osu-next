# 17d：osu 叠在一起的圆圈，按下照官方先交给开始得早的那个（追加票）

**阻塞于**：—（改 `src/modes/osu/OsuRuleset.ts`；现在没有别的票在改它）。**性质**：数值 parity（按下落到哪个物件）。**起因**：20f 第一阶段的普查（20f 票面「要做」4），leader 回源核实（2026-10-28，DEBTS **D300**）。

## 现象

- 本仓 `src/modes/osu/OsuRuleset.ts:1035-1046`：一次按下，在光标下、还没判的圆圈里，取时间上离这次按下最近的那个。
- 差别出在两个圆圈叠在一起、前一个还没判的时候。比如 A 在 1000、B 在 1100，在 1060 或 1090 按下，离 B 更近：
  - 本仓判 B，再把 A 强制 miss（`:1085-1090`）；
  - 官方判 A，用的是这次按下相对 A 的偏移；B 留给下一次按下。

## 官方（leader 已核，`pinned-b11b274d`）

- **输入的先后**：开始得早的物件先收到输入（`osu.Game/Rulesets/UI/HitObjectContainer.cs:184-186`）。
- **圆圈收下按下的条件**：`DrawableHitCircle.HitReceptor.OnPressed`（`osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs:268-299`）。
  - 没判完（`CanBeHit = () => !AllJudged`，`:69`），且光标在它上面，就 `Hit()`（`= UpdateResult(true)`，`:70`），返回 true。
  - 不管这一下有没有判出结果（超出判定窗、或被 note lock 挡住），按下都被这个圆圈收下，不再传给后面的物件。
- **note lock**：`StartTimeOrderedHitPolicy`（`osu.Game.Rulesets.Osu/UI/OsuPlayfield.cs:76`），本仓的阻挡规则与它一致（20f 报告第 4 节）。

## 要做

1. **规则表**，逐行带出处：一次按下在光标下的多个物件之间怎么传。
   - 要覆盖圆圈、滑条头、滑条的 tick/repeat/tail、转盘：哪些收按下，哪些不收。
   - 写清 `CheckHittable`（note lock）在这条路径上的位置。
2. **改目标选择**：照官方的先后。光标下、还没判完的物件里，开始得早的先收；收下了就停。
3. **单测**：
   - 叠圈 A（1000）、B（1100），A 没判时在 1060、1090 各按一次：判 A，B 不变；
   - A 判完之后再按：判 B；
   - 不叠的两个圆圈：行为不变，现有 osu 单测全过、数值不变；
   - 倒回到按下之前再前进：判定与计数和从零播放逐项相同。
4. **拔线**（在 `mut-copy` 的副本里改）：改回「取时间上最近的」，第 3 条的叠圈用例要红。
5. **端到端**：
   - 从真实入口玩一局有叠圈的自造谱（纯 ASCII），在前一个没判时按下，读判定落在哪个圆圈。拔线必须红。
   - 回归：osu 的游玩、回放 spec，由实现方 grep 出来写进报告。

## 验收

1–5 条全过；检查链退出码 0。

## 不做

- mania 的按下分配（20f）。
- note lock 本身的规则：已与官方一致，只在规则表里写明它在哪一步。

## 派发（2026-10-28，leader）

- 第一阶段派出，不开浏览器：工作树 `.claude/worktrees/17d`（分支 `lane/17d`），起点是带这份 brief 的集成分支提交（派发消息里写明），[brief](../lane-reports-2026-10-01/17d-evidence/brief.md)。
- 档位 haiku max：先用最便宜的档，审查不过再升档。
- 与 20f 修复轮、21b-1 b1 段同时进行：三者的文件没有重叠，20f 改 `ManiaRuleset.ts`，21b-1 改 `GameplayMenu.svelte`、`Gameplay.svelte`。
