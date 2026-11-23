# 325：滑条体照官方蛇形出现与收回（打完滑条不再留一整条「尸体」）

**Status:** done

**类别**：bug（观感、手感 parity） · **区域**：osu 模式游玩区
**来源**：2026-11-23。所有者反馈「std 的 note 和长条被击打后消失，动效还是逻辑什么的不太对，不像官方一样的效果，导致击打手感很奇怪」。leader 派了诊断，结论是：滑条命中后的表现和官方差得最多，而且一直如此，不是回归。

## 现象（诊断读数，行号按 `e24398720`）

- **官方**：最后一程里，滑条体在球身后一路被吃掉，球到尾端时长度已经是 0；滑条判完后体再 `FadeOut(40)`，整体 `FadeOut(240)`。
- **本仓**：
  - 整程都是全长的体，结束后整条再线性淡出 240 ms；
  - 弯滑条在结束后从尾往头倒着缩；
  - 直滑条完全不缩，因为它只有 2 个路径点（`src/modes/osu/OsuPlayfieldRenderer.ts:873-914`，`:906` 的 `max(2, round(2·f))` 恒为 2）。
- **蛇形出现**：本仓按 TimeFadeIn 走，而且按点数截前缀，所以直滑条不蛇形出现；官方按 `preempt/3`，按路径长度插值。
- **Argon 跟随圈**：没乘滑条整体的 240 ms 淡出（`OsuPlayfieldRenderer.ts:1142`）；旧版皮肤分支在 `:1162` 乘了。

## 官方

- `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableSlider.cs:265-268`：每帧 `SliderBody?.UpdateProgress(HeadCircle.IsHit ? completionProgress : 0)`，头没打中就不收回。
- `DrawableSlider.cs:351-366`：
  - 命中、头已打中、并且开着 SnakingOut 时 `Body.FadeOut(40)`；
  - 整体 `FadeOut(240).Expire()`。
- `SnakingSliderBody.UpdateProgress`（Default 皮肤目录，`:73-100`）：
  - 蛇形出现：`end = clamp((t − (S − preempt)) / (preempt/3))`；
  - 蛇形收回：只在最后一程，序号为奇数时取 `[0, spanProgress]`，偶数时取 `[spanProgress, 1]`；
  - 子路径用 `Path.GetPathToProgress(p0, p1)` 按长度插值得到。
- `OsuRulesetConfigManager.cs:20-21`：SnakingIn、SnakingOut 两个开关默认都开。
- `DrawableSliderRepeat.UpdateSnakingPosition`：折返箭头跟着蛇形的端点走。
- 跟随圈是滑条的孩子，所以乘滑条整体的淡出（`ArgonFollowCircle.cs:62-97`）。

## Agent Brief（2026-11-23 leader）

1. 在 `src/engine/smoothPath.ts` 的 `SmoothPathQuads.build` 和 `smoothPathView.ts` 的 `setPath` 上，加子区间 `[p0, p1]` 接口。p 是路径进度 0..1，按累计长度插值切出子路径，两端补上插值点，对应官方 `SliderPath.GetPathToProgress`。旧版皮肤用的滑条体如果走另一条绘制路径，也要接上同一个子区间。
2. 在 `OsuPlayfieldRenderer.updateSliderVisual` 里，照 `SnakingSliderBody.UpdateProgress` 算 `[start, end]`，然后删掉现在「结束后按点数收」的逻辑（`:891-893`、`:906`）。
3. 滑条命中、头已命中、开着 snakeOut 时，体从滑条判定时刻起再乘 `FadeOut(40)`；整体仍是 240 ms 淡出。头没打中时，不收回，只做整体的 240 ms 淡出。
4. 折返箭头的位置跟着蛇形的两端走。
5. Argon 跟随圈乘上滑条整体的淡出，照 `:1162` 旧版皮肤分支的写法。
6. 本仓如果有蛇形出现、收回的设置项，照官方的默认值；没有的话按默认开处理，不新增设置项。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**已知偏离**：无。

**Acceptance criteria:**
- [ ] 单测锁住 `[p0, p1]` 的插值：直线、贝塞尔、多段路径都测，端点在段中间时也测。另外锁住 UpdateProgress 的三条分支：蛇形出现、最后一程是奇数、最后一程是偶数。
- [ ] e2e 用合成谱面加 autoplay 或回放驱动，逐帧截图并断言：
  - 直滑条进行到 90% 时只剩球前的一小段，判完后 20 ms 已经没有体；
  - 有折返的滑条，最后一程按官方方向吃；
  - 头 miss 时整条做 240 ms 淡出，不收回；
  - 直滑条蛇形出现。
- [ ] 先红：上面的 e2e 在当前代码上红。
- [ ] 截图三轮，并且亲眼看过。impeccable。
- [ ] 回归：osu 模式游玩相关的 spec（`gameplay-*`、`39*`、`173*`、`17b`、`202`），以及旧版皮肤的滑条截图基线。基线要重截的，写「原值 → 新值 + 理由」。

## Comments

- 2026-11-23 leader 关票：并入集成分支 `5de631a9c`。远端门禁 44257cb95 20 个文件 110 过、7 跳过；审查小改后只动了测试与报告（check 绿，325、17b 本机 --gpu 绿）。
