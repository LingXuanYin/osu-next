# 17b：osu 游玩反馈视觉：摇晃 / 跟随圈 / 判定反馈 / kiai / miss / 转盘 RPM（追加票）

**Status:** done

**阻塞于**：无未关的阻塞票。
**性质**：parity 修复（观感层）+ 功能补漏。**起因**：45 号对账（2026-10-14）查出 spec 故事 4、7、8、9、10、310、498 从未开票，故事 3、12、22、500 部分交付。

## 现象

`src/modes/osu/OsuPlayfieldRenderer.ts` 现在只有：淡入、approach circle、命中后 `FADE_OUT_MS` 淡出 + 微放大（`:488-501`，miss 是 `1 + 0.15 * progress`，不是旋转）、跟随圈的两态（`:322-324`，跟踪时 `radius * 1.1`、alpha 0.9；未跟踪时 `followRadius`、alpha 0.4）。缺：

- **摇晃拒绝**（故事 4）：全 src 无 shake。`src/modes/osu/OsuRuleset.test.mts:114` 的测试标题里有 "shake"，但那指的是判定被吃掉这件事，不是视觉。
- **Follow Points**（故事 7）：`src/skin/svg/osuTextures.ts` 有 `followpoint` 纹理，游玩里零渲染。
- **KiaiFlash**（故事 8、310、498）：`OsuPlayfieldRenderer` 不读 kiai；05c 只做了菜单喷泉。
- **判定文字与爆炸**（故事 9）：没有 GREAT/OK/MEH/MISS 文字，也没有本体的放大消退爆炸。
- **miss 旋转**（故事 10、500）：现在是淡出 + 放大 15%，官方是原地淡出并旋转 250ms（Q33 改判，覆盖归档的「继续下落」）。
- **跟随圈四态过渡**（故事 12）：只有两态，没有「未抓取 / 追踪中 / 滑动脱手 / 滑条结束」四态之间的过渡动画。
- **转盘 RPM 与状态文字**（故事 22）：值已经算好了（`src/modes/osu/OsuRuleset.ts:102-103` 的 `RPM_WINDOW_MS = 595`、`:270` 的 `rpm` 字段，注释写明「仅供 HUD 展示」），但没有任何地方显示。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableOsuHitObject.cs` / `DrawableHitCircle.cs`：`Shake()` 的位移曲线、时长、缓动。
   - `osu.Game.Rulesets.Osu/Objects/Drawables/Connections/FollowPointRenderer.cs` / `FollowPoint.cs` / `FollowPointConnection.cs` / `FollowPointLifetimeEntry.cs`：箭头的出现时机、间隔、淡出、跳过滑条/转盘的规则。
   - `osu.Game.Rulesets.Osu/Skinning/Default/KiaiFlash.cs`：已核实 `fade_length = 80`（`:16`）、`flash_opacity = 0.25f`（`:18`）、`EarlyActivationMilliseconds = 80`（`:22`）、`Blending = BlendingParameters.Additive`（`:23`）。**形状照这个，不是全屏洗光**（Q28 明确裁定归档的全屏 kiai 洗光不做）。
   - `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableSliderBall.cs` + `Skinning/Default/DefaultFollowCircle.cs`：跟随圈四态的尺寸/透明度与过渡时长。
   - 判定文字与爆炸：`DrawableOsuHitObject` 一族里的判定反馈（文字精灵、本体爆炸的缩放与透明度曲线）。
   - miss 的旋转：官方 miss 变换（旋转多少度、时长、缓动）。
   - `osu.Game.Rulesets.Osu/Skinning/Default/DefaultSpinner.cs` + `SpinnerSpmCalculator.cs`：RPM 的窗口与显示、状态文字的时机。
2. **实现**：全部落在 `OsuPlayfieldRenderer.ts` 的新层，状态来自 `OsuRuleset.ts` 的只读字段。
   - **摇晃需要 ruleset 暴露一个新事件**：「被 note lock 拒绝的按下」。现在判定侧已实现（故事 3），但渲染读不到。这是本票唯一要碰 `OsuRuleset.ts` 的地方。
3. **本仓自带外观是 Argon**：默认皮肤不导入时的观感对齐 Argon，不是 Legacy。
4. **池化不变量**：`OsuPlayfieldRenderer.ts` 的对象池与「稳态零分配」不得破坏（`CLAUDE.md` 与既有 spec `tests/gameplay-osu-pooling.spec.ts`）。

## 验收条件

1. 规则表逐条带出处，含 KiaiFlash 的四个常量。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩）：
   - 点一个被 note lock 拒绝的物件，读该物件发生了位移（摇晃）；拔线必须红。
   - 一段连击之间出现 follow point 物件，读屏幕上真的有那些元素；拔线必须红。
   - 进入 kiai 段，读命中圈的 alpha 按 80ms 淡出到 0.25 峰值；拔线必须红。
   - 打出一个 miss，读该物件发生了旋转且时长 250ms；拔线必须红。
   - 玩到转盘，读 RPM 文本与「还没转够 / 已转够」出现且数值随转速变化；拔线必须红。
3. 池化：`tests/gameplay-osu-pooling.spec.ts` 保持绿；新增的层不引入每帧分配（开工时确认该 spec 的判据覆盖新层，不覆盖就补）。
4. 回归：`tests/gameplay-osu-tracer.spec.ts`、`tests/gameplay-four-modes.spec.ts`、`tests/gameplay-osu-slider-spinner-pooling.spec.ts`；`npm run check` 退出 0。
5. 视觉循环 **≥3 轮**，亲眼看 PNG：摇晃中间态、follow point、kiai 峰值、miss 旋转中间帧、转盘的 RPM 文字。对照官方观感（照结构不照像素）。

## 红线 / 约束

- port 块：**42290**。
- **素材边界**：官方 `osu-resources` 的贴图不可抄、不可按名字引用。`followpoint` 等纹理本仓已有自绘 SVG（`src/skin/svg/osuTextures.ts`）；新元素自绘。
- `OsuPlayfieldRenderer.ts` 与 **39f**（转盘的旧版皮肤渲染）**同一文件**，必须串行。**39f 的 scope 第 3 条已经要接转盘进度接线**（故事 22 的 RPM 显示），本票与它协调：谁先落地谁接 RPM，两边都不重复实现。
- `OsuRuleset.ts` 与 17c / 22h 可能重叠，开工前按串行链确认。

## 第一阶段派发（2026-10-29，leader）

- 只读的规则表与设计，haiku max，不开浏览器，[brief](../lane-reports-2026-10-01/17b-evidence/seg1-brief.md)。工作树 `.claude/worktrees/17b`，分支 `lane/17b`，起于 `lane/21e` 的 `9f597fa6`（osu 渲染器已含 21e 1b-A2 的对象池结构）。`OsuPlayfieldRenderer.ts` 现在归 21e，本票写代码要等 21e 并进集成分支；先把七块规则表与设计做出来。
- 要实现方核对每一块的 Argon 分支（没导入皮肤时目标是 Argon），并写清与 39f 谁接转盘 RPM。

## 第一阶段审查（2026-10-29，leader）

实现方交了七块规则表、本仓现状与设计（只读）。证据入库在 [`17b-evidence/seg1/`](../lane-reports-2026-10-01/17b-evidence/seg1/)（`notes-01`～`notes-07` 与官方源码副本 `src-*.cs.txt`）。leader 回源核过这几处：
- osu 命中圈 miss 只有 `FadeOut(100)`（`osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs:220-222`）；catch 是 `FadeOut(250).RotateTo(Rotation * 2, 250, Out)`（`osu.Game.Rulesets.Catch/Objects/Drawables/DrawableCatchHitObject.cs:78-79`）。
- 摇晃由 `CheckHittable` 返回 `Shake` 触发，作用在被点的那个圆上（`DrawableHitCircle.cs:151-155`；`UI/StartTimeOrderedHitPolicy.cs:46-52` 两处：被挡住、太早）。
- KiaiFlash 的常数与曲线（`Skinning/Default/KiaiFlash.cs:16-42`）。
- Argon 跟随点的渐变色（`Skinning/Argon/ArgonFollowPoint.cs:19`）。
- 旧版转盘自己的 RPM 计数（`Skinning/Legacy/LegacySpinner.cs:73-86`、`:140-142`）。

### 票面更正

1. **miss 不旋转**。票面「现象」第 14 行和验收第 40 行写的「原地淡出并旋转 250ms」是 catch 的变换，osu 官方没有旋转。Q33 是所有者裁定（「漏接改成官方的」），19f 已经按「照官方」执行过一次（`rebuild/issues/19f-catch-argon-pieces.md`「裁定（2026-10-16）」A：「原地」「旋转」是对官方源码的误读）。本票照同一读法：osu 物件 miss 照官方做。命中圈、滑条头尾 100 ms 原地线性淡出；滑条身体 240 ms；折返 `min(300, span)`；tick 150 ms OutQuint；不旋转、不缩放（规则表 `notes-04` 第 5 块，开工时逐行核）。spec 故事 10 与 500 关于 osu 的「旋转」被本票覆盖（票 > spec）。命中后的 1.08 倍放大（`OsuPlayfieldRenderer.ts:683-689`）官方没有，换成 Argon 的命中变换。
2. **KiaiFlash**：拍前 80 ms 用 OutQuint 淡入到 0.25，拍点到峰值，然后用 OutSine 淡出，时长 `max(80, BeatLength − 80)`。票面写的「淡出到 0.25 峰值」写反了。
3. **摇晃还有「太早」这一路**（`StartTimeOrderedHitPolicy.cs:51-52`），滑条头被拒时连滑条身体一起摇（`DrawableSliderHead.cs:75-79`）。官方 Classic 的 `LegacyHitPolicy` 返回 `Shake` 的地方另有一套，本仓的 note lock 照哪一套，S1 开工时核。
4. **「OsuRuleset.ts 只暴露一个新事件」不成立**。跟随点要 newCombo，kiai 要谱面的控制点，跟随圈要追踪状态的切换时刻，判定文字要判定时刻，转盘要开始转、转够的时刻。都由 ruleset 只读暴露（设计 `notes-07` §2.1）。
5. 票面里的行号过时：`:322-324` 现为 `OsuPlayfieldRenderer.ts:447-464`，`:488-501` 现为 `:683-689`，`rpm` 字段在 `OsuRuleset.ts:276`。

### 裁定

1. **没导入皮肤时目标是 Argon**（spec 故事 309、473）。Default 分支只在 Argon 直接复用 Default 的类时照搬，例如 KiaiFlash（`ArgonMainCirclePiece.cs:97`）。
2. **转盘读数**：
   - 本票做内置外观的 RPM 显示，照 Argon 转盘（`ArgonSpinner.cs:51-75`，取整用 `Math.Truncate`）。
   - 39f 做旧版皮肤转盘自带的 RPM 计数（`LegacySpinner.cs:73-86`、`:140-142`），并把 RPM 接进音轨通道 `SpinnerFrequencyModulate`。
   - 两边读同一个 `OsuRuleset` 的 `rpm`，都不另算。39f 票面第 20 行与第 72 行不矛盾：第 20 行是旧版外观的计数，第 72 行把内置读数划给本票。原「谁先落地谁接 RPM」作废。
   - `rpm` 的窗口起点照官方改：取最后一条超过 595 ms 的记录，窗口里没有更早的才取最早一条（`osu.Game.Rulesets.Osu/Skinning/Default/SpinnerSpmCalculator.cs:47-53`），本仓现在取窗口里最早的一条（`OsuRuleset.ts:1697-1699`），放进 S1。
3. **「还没转够 / 已转够」的文字不做**。官方没有这段文案，完成态是 Argon 环弧的几何变化（`notes-05`）。照官方做完成态，spec 故事 22 关于文字的那一句被本票覆盖。
4. **D133 的光标部分归 17c**。故事 287、290 的光标那一半在 17c 的光标层里，本票不做。DEBTS 那一行的承接方栏改写。
5. **kiai 通道**（17b、18b、39j 共用，39j「第一阶段审查」第 4 条留到这里定）：
   - 每个 ruleset 只读暴露谱面的控制点，osu 由本票 S1 加，taiko 由先动 `TaikoRuleset.ts` 的 18b 或 39j 加。
   - 拍点与 kiai 的计算复用 `src/shell/beatSync.ts` 的 `resolveBeatSyncFrame` / `beatPhase`，不另写一份。
   - 官方 `BeatSyncedContainer` 的语义（`EarlyActivationMilliseconds`、`OnNewBeat` 在哪一拍触发、取哪个时刻的 effect 点）由本票 S1 逐行读全，照它补进 `beatSync.ts`，配单测。18b 与 39j 的 kiai 光直接用它。
6. **摇晃不碰物件容器的位置**：每个圆加一层内容器只管摇晃位移。物件容器的位置留给 21e 的失败掉落（设计 `notes-07` §2.3）。
7. **池化判据**：渲染器里所有新建的 Pixi 节点经同一个计数工厂，挂在测试钩子上；稳态第二轮新建数为 0，池不增长（设计 §2.4）。

### 分段

- **S1**（不开浏览器，现在派）：ruleset 侧的只读字段与事件（§2.1 a–g，含 `rpm` 起点）；`beatSync.ts` 补官方 `BeatSyncedContainer` 的语义；新纯模块 `src/modes/osu/osuFeedbackCurves.ts`（摇晃、跟随点、kiai、跟随圈、判定文字选择、转盘完成态、miss 曲线）与单测；单测层面的拔线。
  - `OsuRuleset.ts` 在 `lane/22e` 上也改了 3 行（import 一行、`:647` 一带），S1 不碰那两处，合并时不冲突。
- **S2**（不开浏览器，21e 并进集成分支之后）：渲染器各层、节点测试、计数工厂、Argon 箭头等自绘纹理。
- **S3**（开浏览器）：E1–E5、回归、池化 spec 补断言、视觉循环。

## S1 派发（2026-10-29，leader）

- 不开浏览器，haiku max，[brief](../lane-reports-2026-10-01/17b-evidence/s1-brief.md)。工作树 `.claude/worktrees/17b`，起点 `lane/17b` = `9f597fa6`。
- 查过各道的三点 diff：`OsuRuleset.ts` 只有 `lane/22e` 改了 3 行，S1 不碰那两处；`src/shell/beatSync.ts` 没有别的道在改。

## S1 审查（2026-10-29，leader）

实现方交了 S1，接受。提交为 `lane/17b` `19cc3fad`，证据在该工作树 `.tmp/17b/evidence/s1/`，S2 收尾时入库。没开浏览器。

**leader 复核**
- 直接：逐文件复跑单测，`osuFeedbackCurves` 32/32、`OsuRuleset.feedback` 14/14、`beatSync` 20/20、`OsuRuleset` 33/33。实现方报的检查链 4438 条全过。
- 回源：
  - `SpinnerSpmCalculator.cs:37-57`：时间倒退清空、同一时刻不重算、超过 595 ms 逐条出队、用最后出队的那条。
  - `DrawableSpinner.cs:318-331`：`SetRotation` 在 `UpdateAfterChildren` 里每帧调，直到 `EndTime`。停转 595 ms 后读数归 0 是官方的行为，不是推断。
  - `BeatSyncedContainer.cs:93-157`、`StartTimeOrderedHitPolicy.cs:26-52`、`:84-105`、`OsuPlayfield.cs:78-87`、`:189-197`。
  - `OsuArgonSkinTransformer.cs:20-42`、`ArgonJudgementPieceSliderTickMiss.cs`、`FollowPointConnection.cs:69-72`。
- `beatSync.ts` 只加导出，没有删改。

**裁定**
1. **note lock 的挡者照现在的写法，不改**。本仓取「最后一个没判的圆」，官方取「最后一个还活着的圆」，再看它判没判。两者只在这种情形下不同：最后一个挡者 J 已判，更早的圆 E 没判，按下时刻又早于 J 的开始时刻（否则不挡）。
   - J 在按下之前已判、又早于它的开始时刻，只能是被提前点中。
   - 点中会把更早的圆都判成 miss（`StartTimeOrderedHitPolicy.cs:61-77`），E 就不会还没判。
   - 别的判法（超时 miss、滑条结束时补判滑条头）都发生在 J 的开始时刻之后，晚于这次按下。
   - 所以这种情形到不了，两种写法结果相同。
2. **Classic 的 `LegacyHitPolicy` 不做**：决策地图 Q6 裁定不做 Classic（`restart-2026-09/decision-sheet.md` Q6）。
3. **`kiai` 取拍点时刻，不改**。官方在触发 `OnNewBeat` 的那一帧查 effect 点。那一帧的 `currentTrackTime`（时钟 + 提前量）刚越过拍点，落在 `[拍点, 拍点 + 一帧)` 里（`:110`、`:142`）。取拍点时刻是一帧趋于 0 的极限。实现方提的「换成 `trackTimeMs`」不对：`trackTimeMs` 是现在 + 80，可以落在这一拍里的任何地方，不是触发那一帧。注释照这条改写。
4. **`resolveBeatSyncFrame` 没直接调用，接受**：它不给拍号与拍点时刻；相位复用的是它底下的 `beatPhase`。
5. **倍速比（`:107-108`）不做**：游玩时两边的时钟是同一个带倍速的游玩时钟，比值为 1。调用方传的是谱面时间。
6. **判定文字**：osu 只给 8 种判定建了池（`OsuPlayfield.cs:78-87`：Great、Ok、Meh、Miss、LargeTickHit、SliderTailHit、LargeTickMiss、IgnoreMiss），池里没有的判定 `Get` 返回 null（`JudgementPooler.cs:33-38`），不出东西。实现方报告第六节第 5 条「没有 Description 的判定出不出字」就此定下：这 8 种以外都不出。注释改成这条出处，去掉「未核」。
7. **Argon 的 tick miss 圆点**（`ArgonJudgementPieceSliderTickMiss.cs`）：判定结果色、加法混合、直径 `ArgonSliderScorePoint.SIZE`；`ScaleTo(1.4)` 瞬时，`ScaleTo(1, 150, Out)`，`FadeOutFromOne(600)`。Argon 是目标外观，曲线补进 `osuFeedbackCurves.ts`，修复轮做。
8. 转盘那条已有单测名「RPM 为正数」与新断言不符，改名。
9. Argon 命中环的爆炸（`ArgonJudgementPiece.cs:96-169`）留给 S2，照第一阶段的分段。

**修复轮**（不开浏览器，haiku max）：裁定 3、6 的注释；裁定 7 的曲线与单测；裁定 8 的改名。[brief](../lane-reports-2026-10-01/17b-evidence/s1-fix1-brief.md)。

## S1 修复轮 1 审查（2026-10-29，leader）

- 接受，提交为 `lane/17b` `c296a108`。证据在该工作树 `.tmp/17b/evidence/s1-fix1/`。
- leader 复跑 `osuFeedbackCurves.test.mts` 35/35。实现方报的检查链 4441 条全过。读 diff：`beatSync.ts` 只改了注释。
- 与 brief 字面不同的两处，接受：
  - `argonTickMissAt` 多收一个判定结果参数，由函数自己判断只对 `LargeTickMiss`、`IgnoreMiss` 成立。
  - `:150` 那条注释照实写了：计时点变了也会触发（`BeatSyncedContainer.cs:142`），那一帧不一定在拍点上。纯函数只模拟拍号触发那一支。
- `judgementTextFor` 照裁定 6 去掉了池外的五个分支（Good、Perfect、SmallTickHit、SmallBonus、LargeBonus），两条旧断言照改。
- 实现方另查出：默认皮肤（Triangles）的 tick miss 也是圆点，直径 16（`DefaultJudgementPieceSliderTickMiss.cs:44-47`、`DrawableSliderTick.cs:21`）。不做：没导入皮肤时目标外观是 Argon。
- **S1 并入的时机**：照 18b「第一阶段审查」裁定 8，21e 并入集成分支后，leader 把 `lane/17b`（S1 与本修复轮）先并进集成分支，不等 17b 关票。18b 段 B 与 39j 2d 要用 `latestTriggeredBeat`。

## S1 并入集成分支（2026-10-29，leader）

- 21e 并入后，照「S1 修复轮 1 审查」的时机，`lane/17b`（`c296a108`）并进集成分支（合并提交 `fcbd3b40`）。合并态检查链退出 0：svelte-check 1211 个文件 0 错误，单测 4506 条全过。
- 并进去的只有纯函数、曲线、`OsuRuleset` 的反馈事件与 `beatSync` 的 `latestTriggeredBeat`，渲染器还没接，界面上看不到变化。18b 段 B、39j 2d 从集成分支取拍函数。
- S2（渲染器接线，开浏览器）排在浏览器队列里；派发前把集成分支并进 `lane/17b`。

## S2 分段与派发（2026-10-30，leader）

- 工作树 `.claude/worktrees/17b` 按 `lane/17b` 重建，快进到集成分支 `<pruned>`（`lane/17b` 本是集成分支的祖先）。
- 21e 剩下的 1b-B2 只改 mania 与 `failDropHook.ts`。别的道没有未并入的 `OsuPlayfieldRenderer.ts` 改动：`lane/18b` 那份是 21e 已并入的同一份内容，与集成分支的 diff 为空。

**分段**（原 S2 拆成两段，都不开浏览器；S3 开浏览器，排在浏览器队列 31）
- **S2a**（haiku max，现在派）：计数工厂与钩子、摇晃、跟随点与 Argon 箭头纹理、Argon 转盘读数，加节点测试与拔线。[brief](../lane-reports-2026-10-01/17b-evidence/s2a-brief.md)。
- **S2b**（S2a 审完再派）：Argon 命中变换、kiai 光、miss、跟随圈四态、判定文字与环爆、Argon tick miss 圆点。
  - 档位 sonnet xhigh。理由：要把内置命中圈拆成 Argon 的几层，和 21e 的掉落、S2a 的摇晃容器放进同一个池化结构；S1 由 haiku 做，曲线语义上出过一轮修复。
- **S3**（浏览器）：E1–E4、回归、池化 spec 补断言、视觉循环。

**裁定**
1. **内置与导入皮肤怎么分**：`getSkinTextureScale(name)` 有定义值，就是来自导入皮肤（39d 的判法，`src/modes/osu/skinTextureBridge.ts` 头注释）。
   - 与皮肤无关的，两种都做：
     - 摇晃：官方 `ShakeContainer` 在 `DrawableHitCircle.cs:72-75`，不经皮肤；
     - miss 的淡出：`DrawableHitCircle.cs:220-222` 等；
     - 跟随点的时刻与几何：`FollowPointConnection.cs`。
   - 与皮肤有关的，只做 Argon：命中变换、kiai 光、跟随圈、判定文字、RPM 读数。
     - 导入皮肤的命中圈与跟随圈，现在的写法一个字节不动。
     - 判定文字在导入皮肤下照样出 Argon 的字。
     - 旧版皮肤的这些部件登记 **D405** → 新票 **39m**。
2. **跟随点纹理**：内置的画成 Argon 的两个箭头（`ArgonFollowPoint.cs:13-38`）。渐变色固定，不吃连击色。
3. **转盘完成态移出本票**：
   - Argon 的完成态是环弧、进度弧的变化。本仓内置转盘只有 glow、ring、disc 三张图，没有这些结构。在三张图上只补这两样，等于做出半个 Argon 转盘。
   - 登记 **D406** → 新票 **17f**（内置转盘照 Argon）。
   - 本票只做 Argon 的 RPM 读数。验收第 2 条转盘那一项改成「RPM 文字随转速变、取整」，完成态的读数归 17f。
4. **命中变换按层做**（S2b）：
   - 内置命中圈现在是一张烘好的图：外填充、外渐变、内渐变、内填充四层（`osuTextures.ts` 的 `hitcircleBody`）。
   - Argon 命中时各层的变换不同（`ArgonMainCirclePiece.cs:166-229`）：
     - 填充 150 ms 淡出；
     - 外渐变延迟 12.5 ms 后缩到 0.8，并变白；
     - 边框缩到 0.8，并换成渐变色。
   - 所以 S2b 把内置那一路拆成三张图：外填充、外渐变、内层（内渐变加内填充），层序照官方 `:62-110`。滑条头不画外填充（`OsuArgonSkinTransformer.cs:49`、`:52`）。
   - `hitcircle` 这个名字照旧给导入皮肤用。
5. **判定文字的颜色**：用本仓的判定色令牌 `--judgement-*`（`src/app.css`，46a 定的，与结算页同一个出处）。构造时读一次，不每帧读。

## S2a 审查（2026-10-30，leader）

实现方（haiku max）交了 S2a，报告写在返回文本里，证据入库在 [17b-evidence/s2a/](../lane-reports-2026-10-01/17b-evidence/s2a/)。代码由 leader 按路径提交在 `lane/17b`（`1576b54d`），之后把集成分支 `<pruned>` 并进来（`8f04bab8`），S2b 从这里起。

**交付**
- 计数工厂与钩子 `__owOsuFeedbackStats`（`src/modes/osu/osuFeedbackStats.ts`），渲染器里不再直接 `new` Pixi 节点。
- 摇晃走内层：圆与滑条头 `shakeBox`，振幅乘 `HitObject.Scale`（`DrawableHitCircle.cs:60`、`:101`）；滑条身体与部件 `bodyShake` / `partsShake`，不乘（`DrawableSlider.cs:103-120`）。
- 跟随点：层在物件层之下；Argon 双箭头纹理自绘（`ArgonFollowPoint.cs:13-38`），渐变固定色、不 tint；导入皮肤用 `followpoint` 贴图、按贴图尺寸、normal 混合。
- 转盘 Argon RPM 读数（`ArgonSpinner.cs:51-75`、`:122-128`），取整；导入皮肤按 `getSkinTextureScale('spinnerdisc')` 不显示。
- 节点测试 12 条；拔线 m1–m7 各红；检查链 5414/5414。

**leader 复核**
- 逐文件复跑：feedback 12/12、failDrop 6/6、catalogue 5/5、primitives 6/6；并入集成分支后 feedback、failDrop 再跑一遍，仍全过。
- 回源：`DrawableSlider.cs:95-140`（`shakeContainer` 里是身体、尾、tick、折返；头在外面自己摇；`Ball` 在外面）、`ArgonSpinner.cs` 读数的字号、Y、淡入、`ArgonFollowCircle.cs:28-96`。
- 读了跟随点的每帧路径：谱面换了才重建点表，每帧对全部点求一次状态。

**裁定**
1. **范围外改了 `OsuPlayfieldRenderer.failDrop.test.mts`**：接受。它钉的是渲染器的节点结构，摇晃内层与 RPM 两段文字是设计要的结构变化；改的只是结构钉子（叶子顺序多两段文字、尾的路径进内层、转盘孩子数 3 → 5），掉落的断言没动。实现方应先停下来报，这次照实记一笔。
2. **滑条球与跟随圈不该摇**：官方 `Ball` 在 `shakeContainer` 外（`DrawableSlider.cs:103-122`）。设计笔记 §2.3 第 1 条写的「部件容器整个套一层」与官方不符，S2b 把球和跟随圈挪出 `partsShake`。
3. **同一时刻的物件先后**：官方按加入顺序（谱面顺序，`FollowPointRenderer.cs:61-73`），本仓按种类。三种状态的 `index` 是各自种类的计数，不是谱面顺序。S2b 在 `OsuRuleset.ts` 给状态加只读的谱面顺序字段，跟随点照它排。
4. **转盘读数的门**：先用 `getSkinTextureScale('spinnerdisc')`。39f 裁定 4 定了旧版转盘按 `spinner-top` / `spinner-background` 选新式、旧式，两张都没有时用内置外观、不混用户贴图。段 C 接线后，Argon 读数要跟着「画的是不是内置转盘」走，不再看 `spinnerdisc`。登记 **D407** → 39f 段 C。
5. **Depth、Magnetised、Repel 隐藏跟随点不做**：这三个 mod 本轮不做（spec 故事 180，Q3 裁定），面板里没有，隐藏规则无从触发。
6. **跟随点箭头自绘**：官方是 FontAwesome 的字形，字形在字体资源里，不是写在 `osu.Game/*.cs` 里的值，照「素材版权边界」不抄；尺寸、渐变色、错开距离照官方。S3 视觉循环看形状。
7. **每帧对全部跟随点求状态**：长谱的开销在 S3 浏览器段量（帧间隔、长任务），超预算再改成按时刻二分取窗口。
8. **导入皮肤的跟随点没有节点测试**：S2b 补。
9. 实现方曾把官方源码片段临时存进 `.tmp` 对行号，已删，记录在它的 progress.txt。S2b brief 写明不存。

## S2b 派发（2026-10-30，leader）

- 不开浏览器，sonnet xhigh（「S2 分段与派发」定的档位），[brief](../lane-reports-2026-10-01/17b-evidence/s2b-brief.md)。工作树 `.claude/worktrees/17b`，起点 `lane/17b` = `8f04bab8`。
- 内容：内置命中圈拆层与 Argon 命中变换（含边框颜色曲线）、kiai 光、miss、跟随圈四态与 Argon 外观、判定文字与环爆、Argon tick miss 圆点；S2a 审查裁定 2、3、8。
- leader 核过 `ArgonFollowCircle.cs:62-96` 的四态数值与 S1 曲线引的 `DefaultFollowCircle.cs` 一样，曲线可直接用。

## S2b 审查（2026-10-30，leader；修复轮 S2b-F1 已派）

实现方（sonnet xhigh）的报告写在返回文本里。证据在工作树 `.tmp/17b/evidence/s2b/`，关票或 S3 之前入库。代码由 leader 按路径提交：`lane/17b` = `d039c78a`（12 个文件，新文件 `src/modes/osu/osuJudgementLayer.ts`）。

**交付**
- **内置命中圈照 Argon 分层**：每层一张自绘纹理，新纹理 11 张。
  - 命中变换取 `argonHitCircleAt`。
  - 补了边框颜色曲线 `argonBorderColourAt`（`ArgonMainCirclePiece.cs:185-191`，在线性 RGB 里插值，竖向 alpha 渐变拆成两层同色精灵），以及边框外径 `argonBorderSizeAt`（`:195`）。
  - 滑条头不画外填充。击中光效默认开。
- **kiai 光**：每圈一层，加色，峰值 0.25。
- **miss**：圆、头、尾 100 ms 原地线性淡出，两种皮肤一样；身体、tick、折返照 `missAlphaAt`。
- **跟随圈**：内置照 `ArgonFollowCircle.cs:62-101` 的四态；导入皮肤不变（旧版的四态与 Argon 不同，`LegacyFollowCircle.cs:31-57`，归 39m / D405）。
- **球与跟随圈移出 `partsShake`**（S2a 裁定 2）。
- **跟随点按（时刻，谱面顺序）排**，`OsuRuleset.ts` 三种状态加只读 `beatmapOrder`（S2a 裁定 3）。
- **判定层**：
  - 两层：环爆在物件层之下；文字与 tick miss 圆点在物件层之上（`OsuPlayfield.cs:60-74`，文字经代理到 `judgementAboveHitObjectLayer`）。
  - 只出官方建了池的 8 种判定（`:78-87`），Argon 下 LargeTickHit、SliderTailHit 不出（`OsuArgonSkinTransformer.cs:32-34`）。
  - 文字、环、圆点三个池；颜色构造时读一次，随机源可注入。导入皮肤下也出 Argon 的字（S2 分段裁定 1）。
- **导入皮肤的跟随点补了节点测试**（S2a 裁定 8）。
- 节点测试与曲线单测：feedback 31、curves 42、ruleset feedback 15、catalogue 10、failDrop 6。拔线 m1–m10 全红。检查链退出 0，单测 5519/5519。

**leader 复核**
- 逐文件复跑：上面五个文件 104/104。
- 回源：
  - `ArgonMainCirclePiece.cs:62-110`（层序）、`:160-233`（命中分支：边框颜色 800 ms、外径 `Size × 0.8 + 厚度` 400 ms OutElasticHalf、外渐变延迟 `150/12` 后变白 80 ms 再淡出）；
  - `osu.Game.Rulesets.Osu/Skinning/Argon/ArgonJudgementPiece.cs:46-93`（文字 Bold 20、字距 5、加色；命中文字 1800 ms 放大到 1.2；miss 的漂移与旋转）；
  - `OsuPlayfield.cs:58-90`（层序与 8 种判定的池）；`OsuArgonSkinTransformer.cs`（判定与部件的分支）。
- 读了 `osuJudgementLayer.ts` 的每帧路径：记录按物件编号存在 `Map` 里，每帧遍历全部圆、滑条、转盘，不分配新对象；寿命外回池。

**裁定**
1. **接受。**
2. **层序以官方为准**：外填充、外渐变、内渐变、内填充、kiai、数字、闪光、边框。brief 写的「kiai、边框、闪光、数字」是 leader 写错了。
3. **新文件 `osuJudgementLayer.ts` 不在 brief 的文件归属里**：接受。判定层是一个完整的部件，渲染器已经 1700 多行；它只经渲染器传进来的节点工厂建节点，计数照常。
4. **`failDrop.test` 的结构钉**：接受。原因同 S2a 裁定 1：Argon 分层后圆的叶子变成 9 个；球与跟随圈移出摇晃层后，部件容器变成三个孩子。掉落的断言没动。
5. **修复轮 S2b-F1**（不开浏览器，同一个实现方继续）：
   1. 内置滑条尾不画圆。官方 `DrawableSliderTail.cs:65` 的缺省是 `Empty()`，`OsuArgonSkinTransformer.cs` 没有 `SliderTailHitCircle` 分支，所以 Argon 下尾什么也不画。导入皮肤那一路照 `OsuLegacySkinTransformer.cs:185-187`，不变。
   2. 只有转盘的谱面，判定文字的缩放从谱面 CS 取（`DrawableOsuJudgement.cs:59`），不用 0.5 兜底。
   3. 跟随圈路径每帧的 `map` / `sort` 与事件数组改成按需重建。
   4. 边框粗细不随外径缩放（官方 `RingPiece` 的厚度固定，`:195` 只改外径），每帧不分配。
   5. 「kiai 在暂停期间没有压住」：渲染器取轨道时刻，暂停时应当冻结。找到官方出处、确有不同才改。
   6. 外渐变变白后底部残留约 9% 的暗度，作为已知偏离记下，S3 视觉循环看。理由：只有 80 ms，之后 150 ms 淡出，且被加色闪光盖住。
6. **导入皮肤只有 `hitcircleoverlay`、没有 `hitcircle` 时走内置外观**：官方 `OsuLegacySkinTransformer.cs:19`、`:43`、`:203-204` 也是有 `hitcircle` 才出旧版圈，没有时回落到默认皮肤。本仓的默认皮肤是内置外观（classic 资源不能用，39f 裁定 4 同一取舍）。不登记。
7. **判定层每帧遍历全部物件**：不分配，O(物件数)。长谱的开销在 S3 量（S2a 裁定 7）。
8. **留给 S3 浏览器段**：字重、加色在真实 GPU 上的观感（kiai、环爆、圆点、跟随圈），折返箭头画在球与跟随圈之下的层次，跟随圈结束动画的后半段被滑条 240 ms 淡出截掉（官方 `DrawableSlider.cs:355-365` 同样 240 ms）。

## S2b-F1 审查（2026-10-30，leader）

实现方（sonnet xhigh，同一位）的报告写在返回文本里。S2b 与本轮的证据入库在 [17b-evidence/s2b/](../lane-reports-2026-10-01/17b-evidence/s2b/)（`fix1/` 是本轮：拔线、检查链、边框分档的偏差表）。代码由 leader 按路径提交：`lane/17b` = `ef4693c4`（12 个文件）。

**交付**（对应「S2b 审查」裁定 5 的六条）
1. 内置滑条尾不画圆（`DrawableSliderTail.cs:65` 的 `Empty()`）；导入皮肤那一路不变。`tests/` 里只有 `39d-osu-legacy-texture-sizes.spec.ts` 涉及尾的圆，都走导入皮肤。
2. 只有转盘的谱面，判定文字缩放取谱面 CS：`OsuRuleset.ts` 的转盘状态加了只读 `scale`（`OsuHitObject.cs:182` 对所有 osu 物件按 CS 算，`DrawableOsuJudgement.cs:59` 用它）。
3. 每帧不分配：跟随圈时间线在事件列表变了才编译，逐帧只读；判定层与命中圈各层改成写进复用对象；`find` 闭包换成下标循环。节点测试在 15 个会新建数组的方法上装探针，第二轮渲染调用数为 0（探针先对旧写法自检能抓到）。
4. 边框粗细固定：边框与外渐变各做 6 档厚度纹理，每帧按外径比选最近一档，只换纹理。屏上边宽偏差最大 2.35%，不分档时是 −19.1%。
5. 「kiai 在暂停期间没有压住」撤回：官方 `BeatSyncedContainer.cs:94-111` 时钟不在跑时不取新拍点，闪光的淡出随时钟冻结；本仓 kiai 是轨道时刻的纯函数，暂停时轨道时刻冻结，两者等价。
6. 外渐变变白后的 9% 残留记为已知偏离，S3 视觉循环看。

单测：feedback 38、curves 45、ruleset feedback 16、catalogue 11、failDrop 6；拔线 12 根全红；检查链退出 0，单测 5531/5531。

**leader 复核**
- 直接：五个单测文件逐文件复跑，116/116。
- 回源：`OsuHitObject.cs:182`（`Scale` 由 CS 算）、`BeatSyncedContainer.cs:94-111`（`IsBeatSyncedWithTrack = Clock.IsRunning`，不在跑时不更新拍点）。
- 读了厚度档的纹理生成（`osuTextures.ts`：第 k 档纹理里画 `BORDER_THICKNESS / r_k`，仍是无彩色、纯 ASCII 的 SVG）。

**裁定**
1. **接受**。
2. **`OsuRuleset.ts` 加转盘 `scale`**：接受。超出 S2 只加谱面顺序字段的范围，但这是官方每个 osu 物件都有的属性，判定缩放离了它做不对。
3. **厚度分档是近似**：接受。2.35% 在 1080p 下约 0.1 像素；每帧重画 Graphics 会分配，遮罩有模板开销。S3 视觉循环看换档有没有可见跳变。
4. **S3**：[brief](../lane-reports-2026-10-01/17b-evidence/s3-brief.md)，sonnet xhigh（端到端要先加一个逐物件的读数钩子，面广），排在浏览器队列 31。转盘完成态的几何归 17f（D406），S3 不测。

## Comments

- 2026-11-10 leader 关票：并入集成分支 `7bed0b05`。osu 游玩反馈视觉（摇晃、跟随圈、判定、kiai、miss、转盘读数）；修复轮（并入 0d0c4db0）只改测试：39e 像素用例等跳过前奏黑带淡完（SkipOverlay 0.2 黑带压圈 8–11），17b E8 只取最后一次倒回之后的样本。门禁 C：17b spec 全过；39e + 17b 复跑 19/19（4 跳过为视觉取图）；check 6565/6565。D133 光标部分归 17c。
