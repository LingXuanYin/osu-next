# 18b：taiko 命中特效、小节线与命中动画设置（追加票）

**Status:** done

**阻塞于**：**32c**（设置项的 UI 入口；32c 是设置页抽屉，本票的「命中动画」开关要接进去）。
**性质**：parity 修复（观感层）+ 功能补漏。**起因**：45 号对账（2026-10-14）查出 spec 故事 47、50、52 从未开票，故事 39、45、51、504 部分交付。

## 现象

`src/modes/taiko/TaikoPlayfieldRenderer.ts` 现在有飘字（`:127` 一带的 GREAT/OK/MISS），但缺：

- **命中爆炸**（故事 47、504）：taiko 目录零处爆炸渲染。要求按「判定档位 × 是否大音符双击 × 是否 kiai」三维叠加。渲染器**零 kiai 引用**，所以 kiai 那一维完全没有。
- **小节线**（故事 45）：数据**已生成**（`src/modes/taiko/convert.ts:195-215` 的 `generateBarLines`，注释写明「归档已核实与官方一致」，输出 `TaikoBarLineDef[]`），但渲染器不画——全 src 无 `barLines` 的消费者。
- **kiai 三层视觉**（故事 50）：KiaiFlash / 判定线渐显 / kiai 爆炸，一样都没有。
- **命中动画开关**（故事 51）：渲染器有 `hitAnimations` 字段（默认 true，见 `:87-93` 的常量与 `:182-183`、`:570` 的用处），但**无设置键、无人写入**，玩家关不掉。
- **弹跳时长随倍速**（故事 52）：`TaikoHitWindows` 的 `RateAdjustedHitAnimation` 完全没有实现，也没有设置键。
- **鼓卷亮度**（故事 39）：`TaikoPlayfieldRenderer.ts:606-611` 现在用**累计命中比例**近似（`:607` 的 `ratio`，`:611` 的 `0.45 + 0.55 * ratio`），官方是**随时间衰减的敲击速率**。这是近似不是实现。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableDrumRoll.cs`：**先逐行核实衰减模型**（故事 39 的近似替换成真实现之前必须读准），含敲击速率的时间常数、亮度上下限、消光曲线。
   - `osu.Game.Rulesets.Taiko/UI/HitExplosion.cs` 与 `KiaiHitExplosion.cs`（若路径不同，用 `git ls-files | grep -i explosion` 定位）；`Skinning/Default/DefaultHitExplosion.cs`、`DefaultKiaiHitExplosion.cs`、`Skinning/Argon/ArgonHitExplosion.cs`——**判定档位的亮度差、大音符的放大**，逐个常量。
   - `osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableBarLine.cs` 与 `Skinning/Default/DefaultBarLine.cs`、`Skinning/Argon/ArgonBarLine.cs`：小节线的绘制（大节更粗、带三角）。bar line 的**生成**算法我方已一致，本票只做绘制。
   - `osu.Game.Rulesets.Taiko` 里 `HitAnimations` 设置键的定义位置与默认值；`RateAdjustedHitAnimation` 与倍速的关系（弹跳时长怎么随速率变）。
   - kiai 三层各自的触发与时长（判定线的渐显是 `KiaiHitExplosion` 还是判定线自己的？逐行读）。
2. **实现**：全部在 `TaikoPlayfieldRenderer.ts`，小节线数据复用 `convert.ts` 已有的 `barLines`（不重新生成）。
3. **设置项**：`taikoHitAnimations`（默认开，2.10 节已裁定）与它管着的 `rateAdjustedHitAnimation`（2.10 节裁定为「随 51 联动禁用」）。UI 入口在 32c 之后。
4. **kiai 状态**：渲染器需要读 kiai 区间——05b 已提供「谱面 → kiai 区间」模块，复用，不另写一份。

## 验收条件

1. 规则表逐条带出处，含鼓卷衰减模型（这一条是本票的第一件事）。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩 taiko）：
   - 打一个 Great 与一个 Ok，读两次爆炸的亮度不同；打大音符读它比普通音符大；拔线必须红。
   - 进入 kiai 段读三层视觉出现；拔线必须红。
   - 谱面里小节的边界处读小节线真的被绘制（大节更粗带三角）；拔线必须红。
   - 关掉命中动画开关后，命中不再弹跳；拔线必须红。
   - DT 下弹跳时长按倍速改变；拔线必须红。
   - 鼓卷的亮度随时间衰减（不是累计比例）：造一个「连敲后停手」的夹具，读停手后亮度下降；拔线必须红。
3. 回归：`tests/gameplay-four-modes.spec.ts`、`tests/gameplay-rate-wiring.spec.ts`（52 的倍速面）、`tests/19e-hit-lighting.spec.ts`（若有相邻视觉面）；`npm run check` 退出 0。
4. 视觉循环 **≥3 轮**，亲眼看 PNG：Great/Ok 的爆炸对照、kiai 三层、小节线、鼓卷亮暗两态。

## 红线 / 约束

- port 块：**42410**。
- **素材边界**：`DefaultHitExplosion` / `ArgonHitExplosion` 里的**数值常量**（在 `.cs` 里字面出现）可抄；指向 `ppy.osu.Game.Resources` 的**贴图名与着色器名**永不可抄。爆炸与小节线全部自绘/合成。
- `TaikoPlayfieldRenderer.ts` 与 39d 的 taiko 面（`tests/39d-taiko-legacy-texture-sizes.spec.ts`）可能重叠，开工前确认。

## 范围追加（2026-10-19，leader 验收 18d 时，DEBTS D240）：故事 39 的官方机制

- **本仓**：`src/modes/taiko/TaikoPlayfieldRenderer.ts:820-821` 用「已判 tick ÷ 全部 tick」调鼓卷整体的透明度（`0.45 + 0.55 × ratio`），判定后 200 ms 淡出；颜色固定为 `0xffb84d`（`:891-904`）。注释里的「故事 5」应为故事 39。
- **官方**（leader 回源核过，`pinned-b11b274d`）：
  - 每个 tick 判定时，命中 `rollingHits++`、漏掉 `rollingHits--`，夹在 0–5（`DrawableDrumRoll.cs:140-153`，`rolling_hits_for_engaged_colour = 5` 在 `:30`）；
  - 颜色 = 在 `colourIdle = YellowDark` 与 `colourEngaged = YellowDarker` 之间按 `rollingHits / 5` 插值（`:70-71`、`:187-206`），色值 `#eeaa00` / `#cc6600`（`OsuColour.cs:332-333`）；淡变 100 ms；主体与头圆同时换；
  - 鼓卷判定（命中或漏）后 `FadeOut(100)`（`:165-175`）。
- **裁定**：照官方机制改，透明度近似删掉；色值用官方的两个 hex（写在 `osu.Game/*.cs` 里，可抄；黄色不受 SPEC §0 蓝系条款约束）。内置胶囊与导入皮肤走同一个颜色出处。
- 这一项不依赖设置项，可以先于 32c 单独做；与 18e（导入皮肤的头圆，D241）同改 `TaikoPlayfieldRenderer.ts`，两者串行。
- **验收**：钩子读鼓卷当前颜色——连续命中 5 个 tick 后为 `#cc6600`，再漏 1 个回退五分之一；判定后 100 ms 内淡出完。拔线（改回透明度机制）必须红。视觉循环三轮。关票时核销 D240。

## 范围追加（2026-10-27，leader，DEBTS D294）

- 18h 把 taiko 的屏上标度换成了官方的绝对值：`src/modes/taiko/convert.ts` 的 `TAIKO_BASE_SCROLL_PX_PER_MS`，渲染器每帧的 `screenPxPerOsuPxMs`。
- 小节线的屏上位置用同一个量：`x = hitTargetX + (小节线时刻 − 当前时刻) × 该时刻的 scrollPxPerMs × screenPxPerOsuPxMs`，与物件同一套滚动。官方出处：`BarLine : TaikoHitObject`（`osu.Game.Rulesets.Taiko/Objects/BarLine.cs:10`），进 `BarLinePlayfield`（`UI/TaikoPlayfield.cs:131`、`:226-227`）。
- 本票改 `TaikoPlayfieldRenderer.ts`，排在 18h 之后。

## 范围追加（2026-10-28，leader，DEBTS D298）

- **本仓**：`src/modes/taiko/TaikoPlayfieldRenderer.ts:1080-1092`。判定之后的淡出从物件时刻起算；命中动画开着时，命中与漏判都按 `HIT_FADE_MS = 260`（`:219`）淡出。命中另加 `1 + 0.25·sin(πp)` 的缩放与最多 24 px 的上移。
- **官方**（leader 回源核过，`pinned-b11b274d`）：`DrawableHit.UpdateHitStateTransforms`（`osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableHit.cs:157-196`），从判定时刻起算。
  - 漏判：`FadeOut(100)`（`:169-171`）。
  - 命中：`ScaleTo(0.8, 2·length, OutQuad)`；`MoveToY(−200, length, Out)` 接 `MoveToY(400, 2·length, In)`；`FadeOut(800)`。其中 `length = 300 × (rateAdjustedHitAnimations ? 1 : rate)`（`:177-193`）。这就是「验收」里「命中不再弹跳」「DT 下弹跳时长按倍速改变」要对照的官方动作。
  - 漏判的判定时刻是 S 加 miss 窗（`TaikoHitWindows.cs:14`、`:37`；OD 5 时为 94.5 ms），不是 S。
- **验收**：用钩子读已判音符在判定之后几个时刻的 alpha、缩放与 y，对照上面的曲线。漏判那条要读到判定后 100 ms 时 alpha 为 0。拔线（改回从物件时刻起算）必须红。并进本票的视觉循环。关票时核销 D298。

## 范围追加（2026-10-29，leader，DEBTS D329）：已命中的音符与摇铃画在判定文字之上

- **官方**：`osu.Game.Rulesets.Taiko/UI/TaikoPlayfield.cs:168` 在判定文字的容器（`:157`）之后挂了 `topLevelHitContainer`。音符判定为命中时把内容代理进去（`DrawableHit.cs:173-175` `ProxyContent()`），回到 Idle 时撤回（`:163-166`）；摇铃在起始前 `ring_appear_offset` 起代理（`DrawableSwell.cs:26`、`:187-190`）。代理画的是原物件的 DrawNode（`osu-framework` `Drawable.ProxyDrawable.cs:84-111`），透明度仍沿原物件的父链相乘（`Drawable.cs:1640`、`:1651`），所以失败时物件层的淡出对代理出去的内容同样生效。
- **本仓**：21e 1b-B1 把判定文字挪到物件层之后的新层（为了失败时判定文字不随物件层淡出），已命中的音符与摇铃的环因此画在判定文字之下。
- **要做**：加一层代理层，放在判定文字层之上；命中时把音符容器搬进去，Idle 或回池时搬回；摇铃在起始前 `ring_appear_offset` 搬进去。代理层的透明度乘物件层的透明度（失败淡出照样生效），21e 的失败掉落照样套在搬出去的容器上。
- **验收**：钩子读层序，命中前后音符容器所在的层；失败期间代理层里的音符照样淡出、掉落。拔线：不搬（命中的音符留在物件层）要红。

## 范围追加（2026-10-29，leader，DEBTS D334、D335）

来源：39j 第一阶段的组件覆盖表（`rebuild/issues/39j-taiko-legacy-playfield-skin.md`「第一阶段审查」第 3、6 条）。

- **D334 小节线的旧版外观**：导入皮肤有 `taiko-barline` 时换成 `LegacyBarLine`（`osu.Game.Rulesets.Taiko/Skinning/Legacy/TaikoLegacySkinTransformer.cs:165-167`，`LegacyBarLine.cs:19-24`）。原属 39j，本票建小节线的渲染方时一起做。设计要点见 `lane-reports-2026-10-01/39j-evidence/seg1/notes-04-design.txt` §3.6。那份笔记 `notes-02-rules.txt` §J 说官方小节线不在嵌套播放场里，失败时不淡不掉，开工时回源核（`UI/TaikoPlayfield.cs:49-53`、`Screens/Play/FailAnimationContainer.cs`）。
- **D335 旧版命中爆炸与判定文字隐藏**：导入皮肤有 `taiko-hit0` / `taiko-hit100` / `taiko-hit300`（强击另有 `k` 图）时，命中爆炸换成 `LegacyHitExplosion`（`TaikoLegacySkinTransformer.cs:171-190`）；有 `taiko-hit300` 时 kiai 爆炸换成空（`:192-198`），判定文字整个隐藏（`:96-103`）。
- 门的判法、贴图名映射与显示上限照 39j 2a 的写法（`src/skin/import/legacyNames.ts` 的 taiko 段、`src/modes/taiko/skinTextureBridge.ts`）。
- kiai 的读法见 39j「第一阶段审查」第 4 条：17b、18b、39j 用同一个 kiai 通道，审 17b 第一阶段时定。

## kiai 通道定下（2026-10-29，leader，审 17b 第一阶段）

- 拍点与 kiai 复用 `src/shell/beatSync.ts`。官方 `BeatSyncedContainer` 的语义（提前量、`OnNewBeat` 在哪一拍触发、取哪个时刻的 effect 点）由 17b S1 补进 `beatSync.ts`，配单测，taiko 这边直接用。
- 谱面控制点由各 ruleset 只读暴露：osu 由 17b S1 加；`TaikoRuleset.ts` 由 18b、39j 里先动它的那张加，另一张复用。
- 见 `rebuild/issues/17b-osu-play-feedback-visual.md`「第一阶段审查」裁定 5。

## 第一阶段派发（2026-10-29，leader）

- 只读的规则表与设计，haiku max，不开浏览器，[brief](../lane-reports-2026-10-01/18b-evidence/seg1-brief.md)。
- D 盘只剩 4.6 GB，这一段不新开工作树，借 `.claude/worktrees/39j` 只读，笔记写在它的 `.tmp/18b/`（第一阶段收尾时入库）。39j 的渲染器底子（18g、21e 1b-B1、39j 2a）正是本票将来动手的起点。本票写代码时再开自己的工作树，排在 39j 之后（`TaikoPlayfieldRenderer.ts` 串行：21e → 39j → 25e → 18b）。
- 要实现方逐个在官方里找票面写的 kiai 三层的对应物，找不到就照实写，不凭名字推断。

## 第一阶段审查（2026-10-29，leader）

实现方交了规则表、本仓现状与设计（只读，没改 `src/`、`tests/`）。证据入库在 [`18b-evidence/seg1/`](../lane-reports-2026-10-01/18b-evidence/seg1/)。leader 回源核过：
- `ArgonHitExplosion.cs:52-86`；`TaikoArgonSkinTransformer.cs:118-128`（kiai 爆炸是空的；Miss 用同一个组件，`Animate` 先 `FadeOut()`，没有 Miss 的分支，所以看不见）。
- `ArgonCirclePiece.cs:18-115`（kiai 拍上的逐音符闪、命中白闪）。
- `TaikoPlayfield.cs:292-340`：爆炸挂在所有可计分的判定上，kiai 爆炸看的是物件自己的 `Kiai`，鼓卷 tick 命中生成飞出的小音符。
- `DrawableBarLine.cs:24`、`:66-70`；`DrawableFlyingHit.cs`、`DrumRollHitContainer.cs`。
- `TaikoStrongableHitObject.cs:20`（`STRONG_SCALE = 1 / 0.65`）；`DrawableHit.cs:208`（`SECOND_HIT_WINDOW = 30`）。
- `HitObject.cs:203`；`JudgementResult.cs:45-55`；`TaikoHitWindows.cs:12-14`、`:26-29`；`HitWindows.cs:109`。
- `pinned-b11b274d` 与 `fetched-fc819e0` 在 `DrawableHit.cs`、`TaikoPlayfield.cs`、`TaikoSettingsSubsection.cs` 上的 diff。

### 票面更正

1. **命中爆炸**：「判定档位的亮度差」只在 Argon 有。
   - Great：`FadeIn(30, In)` 接 `FadeOut(450, OutQuint)`。
   - Ok：`FadeTo(0.2, 30, In)` 接 `FadeOut(200, OutQuint)`。
   - Miss 看不见。
   - 「大音符放大」是第二击时外环 `ResizeTo(1/0.65, 500, OutQuint)`，不是整体放大。
2. **小节线**：「大节更粗带三角」不对，宽度恒为 2（`DrawableBarLine.cs:24`）。
   - Argon 大节：主线 α 1，上下各一个加法混合的锚（α 0.3）。小节：α 0.5，没有锚。
   - 从小节线时刻起 `FadeOutFromOne(150)`（`:66-70`）。
3. **kiai 三层**：Argon（目标外观）只有一层。
   - kiai 拍上，还没判定的音符闪一下：`FadeTo(0.15)` 接 `FadeOut(0.75 拍, OutSine)`，提前 80 ms（`ArgonCirclePiece.cs:22`、`:24`、`:55`、`:101-112`）。
   - 「判定线渐显」官方没有。
   - 「kiai 爆炸」在 Argon 下是空的。
   - 验收里这两项删掉。
4. **鼓卷亮度**：不是「随时间衰减」。官方按 tick 计数插值颜色，见上面「范围追加 D240」。「要建什么」第 1 条的衰减模型、验收第 6 条的「连敲后停手」作废，以 D240 那一节为准。
5. **D298 漏判的判定时刻**：不是「S 加 miss 窗」。
   - 被动漏判发生在第一帧越过 Ok 窗的时刻（`HitWindows.cs:109`，OD 5 时 Ok 窗 79.5）。
   - 判定时刻再夹到 S + miss 窗（`JudgementResult.cs:55`，`HitObject.cs:203`，OD 5 时 94.5）。
6. **kiai 的数据来源**：集成分支上没有「谱面 → kiai 区间」模块，「要建什么」第 4 条说 05b 已提供，不对。照「kiai 通道定下」一节：拍用 `beatSync.ts` 的 `latestTriggeredBeat`（17b S1 加的，在 `lane/17b` `19cc3fad`），控制点由 `TaikoRuleset.ts` 只读暴露。

### 裁定

1. **命中动画开关照 `fetched-fc819e0` 做**（D-1）。spec 故事 51 已经按 Q21 裁定要这个开关，并写明它只在 `fetched-fc819e0` 里（`spec.md` 故事 51）。照那一版的语义：
   - 关掉时漏判 `FadeOut(60)`。
   - 命中直接淡出、不弹跳，物件多活 30 ms 等大音符第二击。
   - 鼓卷不生成飞出的小音符。
   - 设置里「随倍速调整」跟着置灰。
   这是本票唯一一处照晚 5 天的那一版，出处写进代码注释。
2. **kiai 只做 Argon 的逐音符闪**（D-2）。没导入皮肤时目标外观是 Argon，Default 的 kiai 爆炸不做。旧版皮肤音符圈的 kiai 闪（`LegacyCirclePiece.cs:64`，`LegacyKiaiFlashingDrawable`）登记 **D342** → 39j 2d，与旧版的 kiai 光同一段。
3. **Argon 的命中白闪**（`ArgonCirclePiece.cs:93-97`）并进 D298 那一块（D-3）。
4. **Miss 的爆炸照 Argon，不画**（D-4）。
5. **鼓卷验收照 D240**（D-5）。
6. **`SnapJudgementLocation` 不做**（D-6）：它是 Classic 的，决策地图 Q6 裁定不做 Classic。
7. **设置键**照实现方的推荐：`taikoHitAnimations`、`taikoRateAdjustedHitAnimation`，写法照 schema 现有的同类键（D-7）。32c 已并入，设置抽屉里加这两行放段 C。
8. **拍源**用 17b S1 的 `latestTriggeredBeat`（D-8）。`lane/17b` 起于 `lane/21e`，21e 并入集成分支后，leader 把 17b S1（含修复轮）先并进集成分支，不等 17b 关票，本票段 B 从那里起。段 A 的纯函数参数里直接收拍（拍点时刻、拍长、kiai），不 import 它。
9. **新登记、归本票 D341**：鼓卷 tick 命中时生成飞出的小音符。它是一个 `DrawableHit`，走命中动画（`TaikoPlayfield.cs:306-313`、`:332-333`，`DrawableFlyingHit.cs`），回退时删掉（`DrumRollHitContainer.cs`）。本仓没有（21e 1b-B1 的 `notes-1.txt` R6）。

10. **新登记、归本票 D343**：判定文字的起点。官方从判定时刻起播（`DrawableJudgement.cs:120-123`，`LifetimeStart = Result.TimeAbsolute` 与 `BeginAbsoluteSequence(Result.TimeAbsolute)`），本仓从物件时刻 S 起。提前或推迟按下时，两者差一个判定偏移。段 A 的判定时刻一并给判定文字用，段 B 接。
11. 控制点的只读访问器由本票段 A 加在 `TaikoRuleset.ts`，39j 2d 复用（「kiai 通道定下」里「先动它的那张加」）。

### 分段

- **段 A**（不开浏览器）：工作树 `.claude/worktrees/18b`，分支 `lane/18b` 起于 `lane/39j` `4f3a7b1a`，再并入集成分支 `<pruned>`（要 32c 的 schema）。不碰渲染器。
  - `TaikoRuleset.ts`：判定时刻（第 5 条更正）、大音符第二击的判定时刻、小节线与控制点的只读访问器。22e 改的两处不碰。
  - 纯函数与单测：命中后的变换（含开关与倍速）、爆炸、逐音符 kiai 闪、小节线外观、鼓卷颜色、代理规则、飞出小音符的时刻与曲线。
  - schema 两个键。
  - `legacyNames.ts` 加 `taiko-barline`、`taiko-hit0/100/300` 与强击的 `k` 图，`skinTextureBridge.ts` 放进不裁的名单。
- **段 B**（开浏览器）：依赖 39j、25e 段 0 并入（已并入 `6ab2b74d`；2026-10-30 leader 订正：这里指段 0，不是段 1，段 1 排在 18b 之后），17b S1 并入。渲染器接线、钩子、端到端、视觉循环。
- **段 C**（开浏览器）：设置抽屉两行、开关与倍速的端到端、旧版外观（D334、D335）。

## 段 A 派发（2026-10-29，leader）

- 不开浏览器，haiku max，[brief](../lane-reports-2026-10-01/18b-evidence/segA-brief.md)。工作树 `.claude/worktrees/18b`，分支 `lane/18b` 起于 `lane/39j` `4f3a7b1a`，再并入集成分支（派发消息里写提交号）。
- 内容：判定时刻与只读访问器、七个纯函数模块与单测、两个设置键、旧版名表；单测层面的拔线七根。不碰渲染器。

## 段 A 审查（2026-10-29，leader）

实现方交了段 A，接受。提交为 `lane/18b` `d9343cf5`，证据在该工作树 `.tmp/18b/evidence/segA/`，段 B 收尾时入库。没开浏览器，没碰渲染器。

**leader 复核**
- 直接：逐文件复跑 `TaikoRuleset.judgedAt` 8/8、`hitTransform` 10/10、`kiaiFlash` 7/7、`drumRollColour` 9/9、`flyingHit` 6/6、`hitExplosion` 7/7。实现方报的检查链 4539 条全过。
- 读 `TaikoRuleset.ts` 的 diff：只加字段、写入点与撤销点、两个只读访问器。判定栈的投递键没动，22e 改的两处没碰。
- 回源确认实现方中途自己查出的一处：大音符第二击的判定时刻要夹到 S。
  - 第二击这个嵌套物件的时刻是主音符的结束时刻，也就是 S（`TaikoStrongableHitObject.cs:73`）。
  - 它的判定窗是空的，`WindowFor` 恒为 0（`StrongNestedHitObject.cs:25`、`HitWindows.cs:111-118`）。
  - `TimeAbsolute` 取 `min(按下, S)`（`JudgementResult.cs:55`），第二击的外环动画从这一刻起（`UI/HitExplosion.cs:117-121`）。

**实现方要定的几条**
1. 命中动画开关的版本：第一阶段审查裁定 1 已定，照 `fetched-fc819e0`。
2. 旧版皮肤画不画漏判爆炸：要画。裁定 4 的「不画」只管 Argon。旧版照官方，有 `taiko-hit0` 就画（`TaikoLegacySkinTransformer.cs:172`）。这是 D335 的一部分，放段 C。
3. 命中动画关掉时，音符判定后还要再活 30 ms，等大音符第二击（`fetched-fc819e0` 的 `DrawableHit.cs:182`）。这是渲染层的事，段 B 接。
4. 鼓卷颜色在线性光里插值（`Interpolation.cs`，实现方已核），4/5 档是 `#d37800`。第一阶段设计笔记 §2 B5 写的「sRGB 逐通道」与 `#d37400` 作废。
5. 经典预设把「随倍速调整」默认关（`TaikoSettingsSubsection.cs:52`）：Classic 不做（决策地图 Q6），默认值照 schema 的 true。

## Comments

- 2026-11-10 leader 关票：并入集成分支 `7620aa2a`。验收全过：Argon 爆炸、大音符外环、逐音符 kiai、小节线、命中变换与开关、DT 联动、鼓卷配色与淡出、代理层、飞出小音符、判定文字起点、旧版小节线与爆炸、设置页两行；18b spec 5/5（并入 a5e48bc7 后）；视觉三轮（第 1 轮发现内置鼓卷胶囊被灰底压暗，已改满白底并加单测）；impeccable SettingsScreen []；npm run check 5960/5960。拔线由先红后绿满足（渲染器侧特性测试为实现后补写，已如实记录）。鼓卷淡出起点照官方取判定时刻（TaikoRuleset 新增 containerJudgedAtMs）。回归由 leader 门禁跑（21e S9 的夹具改动未在浏览器验证）。
