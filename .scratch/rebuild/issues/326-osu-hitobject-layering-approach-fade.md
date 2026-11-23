# 326：osu 物件层序照官方（早的在上、approach 单独一层），approach 到物件时刻淡出

**Status:** done

**类别**：bug（观感、手感 parity） · **区域**：osu 模式游玩区
**来源**：2026-11-23，所有者反馈命中后手感奇怪，leader 派诊断查出这条（见 325 的来源说明）。

## 现象（诊断读数，行号按 `e24398720`）

- **层序反了**：`src/modes/osu/OsuPlayfieldRenderer.ts:2056` 的 `objectsLayer.addChild(container)` 按取出的先后排，后出现的物件画在上面。池化复用后，物件还保留旧位置，所以层序会乱。在连打、叠圈、短跳里，刚命中的那个圈的爆开和闪光会被下一个圈挡住一块。
- **滑条体一律在最底**：滑条体用 `addChildAt(…, 0)`（`:1252`）。
- **approach circle 在各自圆的容器里**（`:2054`），不在单独的层。
- **过了物件时刻还没判的圆**：approach circle 一直保持 0.9 透明度、缩放 1，直到判定才消失（`:1879-1884`）。晚打和 miss 时会多挂最多一个 meh 窗口。

## 官方

- `osu.Game/Rulesets/UI/HitObjectContainer.cs:184-186`：早的物件在上；同一时刻的，按 child id 反向排。
- `osu.Game.Rulesets.Osu/UI/OsuPlayfield.cs:73`、`:124`：approach circle 走单独的代理层，画在物件层之上。
- 整条滑条（体、部件、头）作为一个物件，按滑条的开始时刻参与排序。
- `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs:195-201`：approach circle 从 StartTime 起 `FadeOut(50)`；命中或 miss 时立即消失（`:213`）。

## Agent Brief（2026-11-23 leader）

1. `objectsLayer` 里，圆的容器和滑条的容器（体加部件）按开始时刻排序：早的在上，同一时刻的按官方的反向 child id 规则。可以用 Pixi 的 `sortableChildren` 加 `zIndex`，也可以在取出时插到对应位置。池化取出时要重设。
2. approach circle 挪到物件层之上的单独一层，位置和缩放仍跟着对应的圆。
3. approach circle 在 `t ≥ S` 时从当前 alpha 线性淡到 0，用 50 ms；命中或 miss 时立即隐藏，保持现状。Argon 和旧版皮肤两路都改。
4. 不改判定、计分、命中动效本身。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**已知偏离**：无。

**Acceptance criteria:**
- [ ] e2e：两个重叠的圆 c1 和 c2，c1 命中后 +16 ms、+50 ms 时，c1 的闪光和爆开完整盖在 c2 上（截图读像素或读显示树顺序）。
- [ ] 连续取出、回收几轮以后，层序仍然正确（单测或 e2e）。
- [ ] 滑条和与它时间相近的圆，层序按开始时刻排。
- [ ] 晚打的圆：过了 S 之后 50 ms 内 approach 淡到 0。
- [ ] 先红：上面这些在当前代码上红。
- [ ] 截图三轮，并且亲眼看过；impeccable。
- [ ] 回归：osu 模式游玩相关的 spec、截图基线。基线要重截的，写「原值 → 新值 + 理由」。
- [ ] 本票和 325 都改 `OsuPlayfieldRenderer.ts`。后合入的一方负责解决冲突，交付前先并入集成分支最新。

## Comments

- 2026-11-23 leader 关票：并入集成分支 `9f7f491fd`。审查发现的 39m 回归已修（改用 RenderLayer sortFunction）。远端：合并前 71534bca5 回归 14 项加 39m 共 113 过；并入 325 后 3ac1ae287 跑 39m、326、325、17b 共 22 过；其余 12 项由全量回归覆盖。转盘层序另开 330。
