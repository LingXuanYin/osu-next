# 17b：osu 游玩反馈视觉：摇晃 / 跟随圈 / 判定反馈 / kiai / miss / 转盘 RPM（追加票）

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

- 只读的规则表与设计，haiku max，不开浏览器，[brief](../lane-reports-2026-10-01/17b-evidence/seg1-brief.md)。工作树 `.claude/worktrees/17b`，分支 `lane/17b`，起于 `lane/21e` 的 `d60f4795`（osu 渲染器已含 21e 1b-A2 的对象池结构）。`OsuPlayfieldRenderer.ts` 现在归 21e，本票写代码要等 21e 并进集成分支；先把七块规则表与设计做出来。
- 要实现方核对每一块的 Argon 分支（没导入皮肤时目标是 Argon），并写清与 39f 谁接转盘 RPM。
