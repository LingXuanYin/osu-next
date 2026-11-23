# 330：osu 转盘的层序照官方（在跟随点和判定层之下）

**Status:** done

**类别**：bug（观感 parity） · **区域**：osu 模式游玩区
**来源**：2026-11-23，326 的实现和审查发现，326 改动之前就存在。

## 现象

转盘在 `objectsLayer` 最底（`SPINNER_LAYER_Z`），而 `objectsLayer` 在 `osu-follow-points` 和 `osu-judgement-below` 之上。所以转盘会盖住跟随点，也会盖住判定下层的环爆和命中光（`src/modes/osu/osuJudgementLayer.ts:4-6`）。

## 官方

`osu.Game.Rulesets.Osu/UI/OsuPlayfield.cs:60-74` 的子节点顺序（从下到上）：`borderContainer`、`Smoke`、`spinnerProxies`、`FollowPoints`、`judgementLayer`、`HitObjectContainer`、`judgementAboveHitObjectLayer`、`approachCircles`。

## Agent Brief（2026-11-23 leader）

1. 转盘挪到跟随点层之下的单独一层，顺序照上面的官方列表。
2. 不改转盘自身的动画、判定和计分，不改圆、滑条、approach 的层序。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**已知偏离**：无。

**Acceptance criteria:**
- [ ] 转盘和跟随点、判定下层的环爆同屏时，后两者画在转盘之上（读显示树顺序并截图）。
- [ ] 先红：上面的用例在当前代码上红。
- [ ] 池化取出、回收和往回 seek 以后层序不变。
- [ ] 截图三轮，并且亲眼看过。
- [ ] 回归：osu 模式游玩相关的 spec、转盘相关 spec、截图基线。基线要重截的，写「原值 → 新值 + 理由」。

## Comments

- 2026-11-24 leader 关票：并入集成分支 `5a8f0e682`。check 绿；远端 bc961a3c5 上含 330 的 17 个 spec 122 过，330 x3 6 过。审查通过：层序与官方 OsuPlayfield 一致（本仓无 Smoke 层），失败淡出经 proxy 同样作用于转盘，已镜像 alpha。
