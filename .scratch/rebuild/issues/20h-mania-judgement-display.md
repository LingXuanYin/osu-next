# 20h：mania 的判定字照官方（追加票）

**Status:** done

**阻塞**：无未关的阻塞票。与 39h 同改 `src/modes/mania/ManiaPlayfieldRenderer.ts`，排在 39h 之后。**性质**：功能与观感 parity。**起因**：2026-10-28 leader 给 39h 划范围时查出（39h 票面「派发」），DEBTS **D306**。

## 现象与官方（leader 已核，`pinned-b11b274d`）

- **本仓**：mania 游玩中不显示判定（Perfect、Great……Miss）。`src/modes/mania/ManiaPlayfieldRenderer.ts` 里没有任何文字对象；taiko 有判定字（`src/modes/taiko/TaikoPlayfieldRenderer.ts` 的 `acquireFloatingText`）。旧版皮肤 `[Mania]` 段的 `ScorePosition` 已解码进 `scorePosition`（`src/skin/ini/legacyManiaSkinDecoder.ts`），没有消费方。
- **官方**：
  - 判定字挂在舞台里：`osu.Game.Rulesets.Mania/UI/Stage.cs:43-44`（判定容器与池）、`:126`（容器放进舞台）、`:213-219`（`OnNewResult`：物件 `DisplayResult` 且 `DisplayJudgements` 为真时，先清掉上一个判定字，再加新的）。
  - `osu.Game.Rulesets.Mania/UI/DrawableManiaJudgement.cs`：铺满父容器，让皮肤的判定件自己选锚点；缺省件是 `DefaultManiaJudgementPiece`。
  - Argon（本仓没导入皮肤时的目标外观）：`osu.Game.Rulesets.Mania/Skinning/Argon/ManiaArgonSkinTransformer.cs:82` 换成 `ArgonJudgementPiece`（同目录 `ArgonJudgementPiece.cs`）。
    - 字号 28（`:69`）；
    - 按滚动方向锚在舞台上缘或下缘，偏移 `judgement_y_position`（`:58-59`）；
    - 出现与消失的变换在 `:85-101`；另有一个 `RingExplosion`（`:108` 起）。
  - 旧版皮肤：`ManiaLegacySkinTransformer.cs:199`，皮肤有判定贴图时才用 `LegacyManiaJudgementPiece`；它按 `ScorePosition` 摆（`LegacyManiaJudgementPiece.cs:53-65`）。

## 要做的

1. 开工时把上面的文件读全，写成规则表，每行带 `file:line`：
   - 判定字什么时候出、出在哪；
   - 每种结果的文字、颜色与动画；
   - `DisplayJudgements` 从哪来、默认值；
   - Argon 与旧版两支各自的差别。
2. 照表实现：判定字画在 mania 舞台里，池化；锚点随滚动方向。
3. 导入了带判定贴图的 mania 皮肤时，照 `LegacyManiaJudgementPiece` 摆在 `ScorePosition`。
4. 测试读数：照 39h 在 `ManiaPlayfieldRenderer.ts` 里挂的 mania 专用只读钩子补判定字的文字、位置、尺度与 alpha（只增不改既有字段）；不改 `src/modes/shared/visibilityHook.ts`。

## 验收

1. 端到端从真实入口（选歌 → 游玩 mania）：
   - 打一个 Perfect、一个 Miss：判定字出现在规则表给出的位置，动画的尺度与 alpha 在两三个时刻等于官方公式；
   - 导入带 `ScorePosition` 与判定贴图的皮肤后，位置跟着变；
   - 每条一根拔线，必须红。
2. 视觉循环三轮：内置皮肤的几种判定、导入皮肤的判定贴图。
3. 回归：mania 的现有 spec（`ls tests/ | grep -i mania` 列全）与 `gameplay-four-modes`；`npm run check` 退出 0。

档位 haiku max（先用最便宜的档，审查不过再升）。第一阶段不开浏览器，第二阶段排进浏览器通道。关票时核销 D306。

## 第一阶段派发（2026-10-30，leader）

- 只读：官方规则表、本仓现状、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/20h/`。[brief](../lane-reports-2026-10-01/20h-evidence/seg1-brief.md)。
- 接线仍排在 39h 之后（同改 `ManiaPlayfieldRenderer.ts`）。纯函数放新文件的那一段，审过第一阶段后可以先做。

## 第一阶段审查（2026-10-30，leader）

笔记入库在 [20h-evidence/seg1/](../lane-reports-2026-10-01/20h-evidence/seg1/)：`notes-01-official.txt`（规则表 A–K）、`notes-02-local.txt`（本仓现状）、`notes-03-design.txt`（设计与分段）、`overlap-branches.txt`、`lane39h-renderer.diff.txt`；脚本在 `scripts/`（扩展名加了 `.txt`）。

**leader 读官方原文核过的**
- 判定容器在舞台的 `HitPositionPaddedContainer` 里，排在 `StageForeground` 之后、`topLevelContainer` 之前（`Stage.cs:119-131`）。`OnNewResult` 先判 `DisplayResult` 与 `DisplayJudgements`，再 `Clear(false)`、加新的（`:213-220`）。
- 长条本身与身体不出判定字（`DrawableHoldNote.cs:32`、`DrawableHoldNoteBody.cs:12`）。它们的判定是 `IgnoreJudgement` 与 `HoldNoteBodyJudgement`（`HoldNote.cs:126`、`HoldNoteBody.cs:19`），不在六个结果里，也不清掉上一个判定字。
- Argon 件（`Skinning/Argon/ArgonJudgementPiece.cs`）：
  - 文字：28、Regular、字距 10、Additive（`:62-70`）；锚点随方向，Y ∓180（`:56-60`）。
  - 命中：文字 1800 ms OutQuint 放大到 1.4（`:83-87`）。
  - Miss：1.6 → 1（100 ms In），向下漂 100、转 40°（800 ms InQuint），不随方向（`:89-98`）。
  - 整件 800 ms 线性淡出（`:101`）。
  - 环（`:108-175`）：
    - 个数：Meh 3 个；Ok、Good 4 个；Great、Perfect 4 加 4 个；
    - 飞出：travel 52 乘 0.3、0.6、1，起点 0.3 倍，600 ms OutQuint 飞出；
    - 淡出：1000 ms OutQuint；
    - 尺寸：粗 4，直径 9 与 14；
    - 角度：`RNG.NextSingle(0, 360)` 直接当弧度喂给 `MathF.Cos`。
- 旧版件（`Skinning/Legacy/LegacyManiaJudgementPiece.cs:50-66`）：leader 把两支分别代入 `HitPositionPaddedContainer.cs:39-41` 的 padding，中心都化成 Down = scorePosition、Up = 768 − scorePosition（768 框架，顶为 0，旧版舞台无 padding）。帧长 1000/20 = 50 ms（`ManiaLegacySkinTransformer.cs:198`）。
- 旧版皮肤缺判定贴图：
  - transformer 返回 null（`:199`），查找落到 `DefaultClassicSkin`（`SkinManager.cs:339-340`）；
  - 那一层同样经过 `ManiaLegacySkinTransformer`，拿到 classic 的贴图，所以仍是 `LegacyManiaJudgementPiece`。
- FL 加在 `DrawableRuleset.Overlays`（`ModFlashlight.cs:93`），盖在整个 playfield 上，判定字在它下面。
- ArgonPro 隐藏 Great 以上（`ManiaArgonSkinTransformer.cs:79-80`）。本仓 `src/` 里没有 ArgonPro（grep 0 处）。
- 颜色：`OsuColour.ForHitResult`（`OsuColour.cs:114-145`）给六个结果各一色：
  - Perfect 是 BlueLight，Great 是 Blue；
  - Good 是 GreenLight，Ok 是 Green；
  - Meh 是 Yellow，Miss 是 Red。
  - Perfect 与 Great、Good 与 Ok 各是同一色相的浅色和深色。

**订正设计**
1. Argon 的字重是 Regular（`:69`），不是设计 §3(d) 照 taiko 写的 bold。
2. 不做 `default` 一支（`DefaultManiaJudgementPiece`）。本仓到不了这一支：
   - 没导入皮肤时是 Argon，Argon 总给出件（ArgonPro 除外，本仓没有）；
   - 导入旧版皮肤时，classic 总在查找链里。
3. 每帧派生要取该舞台**最新一条出判定字的条目**，不是最新一条条目：长条本身与身体的条目不清掉上一个。
4. 起点 T0 用 `judgementProcessedTimeMs`，即官方 `JudgementResult.cs:55` 的 `TimeAbsolute`。设计已经这样写，拔线 M4 保留。

**裁定**（设计 §8 的十个问题）
1. **颜色**：六个结果各一色。
   - 新增 `--judgement-perfect`、`--judgement-good`：色相分别与 `--judgement-great`、`--judgement-ok` 相同，明度更高，对应官方 BlueLight 对 Blue、GreenLight 对 Green 的结构。具体值自定，不取官方 hex。
   - 段 3 与渲染器一起加，涉及 `app.css`、`design/_tokens.css`、`design/tokens-judgement.html`。这几个文件 05f、18b、46c、46h 也在改，并入时按行合。
   - 值在段 4 的视觉循环里定稿。
   - 结算页的 `judgementColourVar` 把 Perfect 并进 great、Good 并进 ok，注释说这「跟官方把满分/次满分归并同色的思路一致」，与 `ForHitResult` 不符。登记 **D386** → 20h 段 3：加令牌的同一段把结算页的两档改过去。46h 也改 `resultsBreakdown.ts`，谁后并入谁合。
2. **数据路径**：照设计 (a)，再加上面的订正 3、4。
3. **Miss 漂移**：照官方，不随方向。
4. **旧版皮肤缺判定贴图**：仍走旧版件（`ScorePosition` 的位置、旧版的动画），只把 classic 贴图换成本仓自绘的文字，因为版权边界不许用 classic 贴图。不回落到 Argon 件，也不回落到 default 件。
5. **层级**：判定层在音符、按键区、cover 之上，FL 之下。39h 并入后渲染器若有命中光效的层，判定层放在它下面（`Stage.cs:126-131`）。段 3 对照当时的层列表写进笔记。
6. **与 20j、20b B 段的先后**：
   - 位置写成相对 `hitLineYLogical` 的公式，不等 20j。20j 改几何后重跑 20h 的 spec，20j 的阻塞格里已写同文件。
   - 方向的端到端（E2E-2）：段 4 开工时 20b B 段已并入，就在本票做；没并入就给 20b B 段登记一行。两个方向的单测照样写。
7. **`ScorePosition` 的参照框**：用 768 框架的绝对位置。本仓 `hitLineYLogical = 768 − hitPosition`（`ManiaPlayfieldRenderer.ts:121`）也在这个框架里，与官方一致。
8. **旧版判定贴图**：段 3 在 39h 并入后做，包括 `legacyNames.ts` 加映射、`skinTextureBridge` 的帧序列。`skin.ini` `[Mania]` 段的 `Hit0` … `Hit300g` 自定义文件名（`ManiaLegacySkinTransformer.cs:195-196`）要认，解码器没解的段 3 补上。
9. **随机源**：注入，照设计。
10. **ArgonPro**：本仓没有，不做。

**分段**
- **段 2**（现在开工）：
  - 不开浏览器，不碰 `ManiaPlayfieldRenderer.ts`、`ManiaRuleset.ts`、`app.css`；
  - 内容：`src/modes/mania/judgementDisplay.ts` 与单测（Argon、旧版两支）；`judgementStack.ts` 加可选的 `column` 与只读访问器，带单测；
  - [brief](../lane-reports-2026-10-01/20h-evidence/seg2-brief.md)；`lane/20h` 起于记下本节的那次提交。
- **段 3**（39h 并入后）：渲染器接线、`ManiaRuleset.ts` 两处、令牌（裁定 1、D386）、旧版贴图（裁定 8）。
- **段 4**（浏览器）：端到端、拔线、视觉循环至少三轮。

## 段 2 审查（2026-10-30，leader）

提交 `1b47d80c`（`lane/20h`）。证据入库在 [20h-evidence/seg2/](../lane-reports-2026-10-01/20h-evidence/seg2/)：
- `red-01-run.txt` / `green-01-run.txt`：先红后绿；
- `A2-red-run.txt` / `A2-green-run.txt`：修复轮；
- `mutations.txt` 与 `mut/`：M1–M8；
- `tsc-unit.txt`、`A2-tsc-unit.txt`。

**交付**
- `src/modes/mania/judgementDisplay.ts`：
  - 导出 `judgementText`、`judgementLifetimeMs`、`judgementFrame`、`legacyFrameIndex`、`judgementCentreY`、`judgementRings` 与常数表，常数逐个注官方 file:line；
  - 缓动复用 `applyEasing`，方向类型复用 `scrollDirection.ts`。
- `src/modes/judgementStack.ts`：可选 `column`；只读访问器 `at(index)`。

**修复轮 A2**：第一轮的访问器 `entries()` 每次复制整个栈。段 3 每帧、每个舞台都要读，长谱面上就是每帧几千条复制，换成 `at(index)`，返回引用、不分配。条目不冻结：渲染器只读，冻结要改 `push()`。

**实现方记下、leader 接受的四处**
1. 笔记 `notes-03-design.txt:83` 的 textScale(400) 应为 1.2861487917，测试写 1.28614879。
2. 本节上面「旧版舞台无 padding」指 StagePadding（Argon 30、其余 0）。判定容器对所有皮肤都在 `HitPositionPaddedContainer` 里，中心化简照旧成立。
3. `src/storyboard/easing.ts:37` 的注释写「（0..34）」，实有 36 项，不在本段改。
4. 旧版淡入的原文是 `Easing.Out`，与 OutQuad 同式。

**leader 复核**
- 复跑 `judgementDisplay.test.mts` 24/24、`judgementStack.test.mts` 11/11。
- 读了 `judgementStack.ts` 的 diff：`push`、`popAbove` 只改了内部字段名。
- 读了常数表头：Argon 与旧版的时长、缓动、环的参数与本节上面「leader 读官方原文核过的」一致。
- 拔线 M1–M8 各至少红一条：
  - M5 换成「Miss 漂移用 OutQuint」，因为函数签名里没有方向，漂移本来就不随方向；
  - M7、M8 是访问器读旧快照、从栈顶数。

**未做**：并入集成分支与合并后的 `npm run check`，放到门禁跑完之后。`judgementStack.ts` 四个模式共用，增量改动也要过一遍全量单测。段 3 等 39h。

## 订正（2026-10-30，leader，20j 第一阶段审查）

「第一阶段审查」裁定 5 的层级写错了一半。原文是「判定层在音符、按键区、cover 之上」，改成：
- **Argon**（内置）：判定层在音符与 cover 之上，**在键区与爆点之下**。Argon 键区把自己代理进 `column.TopLevelContainer`（`Skinning/Argon/ArgonKeyArea.cs:162-163`），爆点同样代理进去（`UI/Column.cs:117`），舞台再把它们代理到判定容器之后（`UI/Stage.cs:123-131`、`:149`）。
- **旧版**：键区代理进 `Column.UnderlayElements`（`Skinning/Legacy/LegacyKeyArea.cs:73`），在判定层之下；爆点仍在判定层之上。
- 两者都在 FL 之下，这一条不变。

段 3 接线时照这一节；20j 段 B 接 Argon 键区与爆点时，层级与它对齐。

## 段 2并入（2026-10-30，leader）

- 全量门禁跑完之后并入集成分支：合并提交 `467438f0`（`lane/20h` = `1b47d80c`，无冲突）。同一批还并了 32f 段 A、20h 段 2、20j 段 A，三者都只加纯函数与单测。
- 合并态（`3ce77029`）检查链退出 0，单测 5130/5130。日志在 [merge-2026-10-30/check-20c00417.txt](../lane-reports-2026-10-01/merge-2026-10-30/check-20c00417.txt)。
- 判定字的纯函数与 `JudgementStack.at` 还没有调用方，段 3 接线（等 39h）。

## 与 21e 失败掉落的约束（2026-10-30，leader，审 21e 1b-B2 时）

段 3 把判定层加进 `ManiaPlayfieldRenderer.ts` 时注意：

- 失败演出中，判定字**不掉落、不淡出**。官方 `Stage.cs:126` 的 judgements 容器与 HitObjectContainer 并列，`FailAnimationContainer` 只对 HitObjectContainer 里的物件套掉落（`FailAnimationContainer.cs:194-219`），淡出只作用在顶层空容器上（`:133`）。
- 判定层不要放进 `notesLayer`，也不要进 `failPivots` 的记录。
- 回归加跑 `tests/21e-fail-visuals.spec.ts` 的 S10。

## 段 3 派发（2026-10-30，leader）

39h 已关（`edad7dd2`），段 3 的阻塞解除。不开浏览器，haiku max，[brief](../lane-reports-2026-10-01/20h-evidence/seg3-brief.md)。`lane/20h` 快进到集成分支 `b565b57c`，工作树 `.claude/worktrees/20h`。

内容：
- `ManiaRuleset.ts` 两处：入栈带列号，加一个给渲染器取判定的只读方法；
- 渲染器：每舞台一个判定层、池化、每帧派生、钩子 `__owManiaJudgements`、层级照「订正」、失败演出不掉落；
- 两个令牌与 D386；
- 旧版判定贴图：名表、`skin.ini` 的 `Hit*` 自定义名、按帧取图、缺图时本仓自绘的文字；
- 节点单测与拔线。

与在制分支的文件重叠（leader 2026-10-30 查过，都是按行合）：
- `ManiaRuleset.ts`：`lane/20c`、`lane/20i`、`lane/22e`；
- `app.css`、`design/_tokens.css`：`lane/18b`、`lane/46c`、`lane/46h`；
- `legacyNames.ts`：`lane/18b`、`lane/39j`；
- `resultsBreakdown.ts`：`lane/46h`。

段 4（浏览器）排进浏览器队列，brief 在段 3 审查之后写。

## 段 3 审查（2026-10-30，leader；修复轮 F1 已派）

实现方（haiku max）的报告写在返回文本里。代码还在工作树 `.claude/worktrees/20h`，没有提交；证据在 `.tmp/20h/evidence/seg3/`，修复轮审完一起提交、入库。

**交付**
- `ManiaRuleset.ts`：入栈带列号；`judgementCount`、`judgementAt(index)` 只读。长条本身与身体的判定不在这里滤，由渲染器取「最新一条出字的条目」时跳过（订正 3）。
- 渲染器：每舞台一层判定层，排在 cover 之后、FL 之前；文字、帧图、环池化；每帧从判定栈现取，倒带后不残留；钩子 `__owManiaJudgements`；不进 `notesLayer` 与 `failPivots`。
- 令牌 `--judgement-perfect`、`--judgement-good` 与 D386；旧版 `mania-hit*` 名表、`Hit*` 自定义名、按帧取图（50 ms）、缺图时自绘文字。
- 新单测 `ManiaPlayfieldRenderer.judgements.test.mts` 19 条；拔线 8 根全红。第一轮 M3 没红是用例没先渲染第一条，已补。

**leader 复核**（读了 `ManiaRuleset.ts`、`skinTextureBridge.ts`、`legacyNames.ts`、解码器、`resultsBreakdown.ts`、`app.css` 与渲染器的全部 diff；单测读数等修复轮后复跑）
- 回源：`OsuColour.cs:114-146`（`ForHitResult`）、`:320-340`（颜色定义）。
- 令牌值都不取官方 hex，与 Great、Ok 同色相、明度更高，符合裁定 1。

**裁定**
1. **接受**，修复轮 F1 之后提交。
2. **直方图照 D386 一起变**（实现方的方案 (a)）：官方直方图同样用 `colours.ForHitResult`（`HitEventTimingDistributionGraph.cs:250`），Good 是 `GreenLight`，与 Ok 不同色。检查链唯一的红（`resultsHistogramBars.test.mts:81`）是测试跟着旧合并映射写的，改期望。
3. **修复轮 F1**（不开浏览器，同一实现方）：
   1. 上面第 2 条；并列出 `tests/` 里断言这两档颜色的 spec，段 4 统一改。
   2. 外观支用渲染器现有的 `legacyColumnsActive()`，不用 `currentSkinConfig === null` 自己判（20j 裁定 L12：一个谓词；39k 段 C 只改那一处）。
   3. 每帧不分配：`band` 提成常量；`judgementDisplay.ts` 加把结果写进调用方对象的变体，渲染器用它。`toCanvas` 是渲染器既有写法，不动。
   4. **字重**：`loadCanvasTextFonts` 只加载 700，判定字是 Regular（订正 1）。Pixi 首次栅格化时字体没到就画回落字体，之后不重画（`src/design/canvasText.ts` 头注释），所以这是实际的错字体，不留给段 4。加可选的字重参数，缺省 700，mania 传 400。
   5. 拔线补三根。
4. **扫描最坏情形接受**：某个舞台一直没有出字的判定时，`renderJudgements` 每帧从栈顶扫到栈底。只按下标读、不分配，判定总数在几千条量级；段 4 不单独量。
5. **留给段 4（浏览器）**：字体与加色混合的真实观感、环与文字的视觉循环 ≥ 3 轮、`tests/` 里两档颜色的 spec。方向的设置项接线归 20b B（渲染器的音符还没有上行布局，判定字只留了 `setJudgementDirection`）。

## 修复轮 F1 审查（2026-10-30，leader）

实现方（haiku max，同一位）的报告写在返回文本里。段 3 与本轮的证据入库在 [20h-evidence/seg3/](../lane-reports-2026-10-01/20h-evidence/seg3/)（`fix1/` 是本轮）。代码由 leader 按路径提交：`lane/20h` = `b7e2a520`（15 个文件，含段 3）。

**交付**（对应「段 3 审查」裁定 3）
1. 直方图的 Good 改成 `--judgement-good`，`resultsHistogramBars.test.mts` 的期望同步，注释写了官方出处。`tests/` 里没有写死这两档颜色的地方：`46g-results-look.spec.ts` 在运行时解析 `colourVar`，不用改。
2. 外观支改用 `legacyColumnsActive()`。
3. `judgementDisplay.ts` 加 `judgementFrameInto`（写进调用方对象），`judgementFrame` 改成包它，既有单测不动；舞台带子提成模块常量，中心 y 的参数写进渲染器持有的对象。
4. `loadCanvasTextFonts` 加字重参数，缺省 700，mania 传 400；`canvasText.test.mts` 与判定字单测各加一条。
5. 拔线共 12 行全红（段 3 的 8 根在最终代码上重跑，加 family、字重、帧字段；帧字段在两个测试文件上各红一次）。

检查链退出 0，单测 5518/5518（报告数）。

**leader 复核**
- 直接：逐文件复跑 8 个文件 122/122：canvasText 7、judgements 20、judgementDisplay 24、histogram bars 11、breakdown 16、failDrop 11、skinColumns 20、mania 解码器 13。
- 读了 `canvasText.ts` 的 diff。
- 没有开浏览器：字体是否真的生效、加色混合、位置在真实入口下的读数，都归段 4。

**裁定**
1. **接受**，代码提交在 `lane/20h`，并入集成分支排在段 4 之后（浏览器验过再并）。25e 段 1、39k B1、20b B 要在渲染器上接着改，所以段 4 排得靠前：浏览器队列 21a。
2. **E2E-2（上行）**：段 4 开工时 20b B 不会并入，照「第一阶段审查」裁定 6 登记 **D410** → 20b B。
3. **段 4**：[brief](../lane-reports-2026-10-01/20h-evidence/seg4-brief.md)，haiku max，端口块 42760。结算页的三份 spec 进回归（D386 改了颜色）。

## 段 4 派发（2026-10-31，leader）

集成分支 `<pruned>` 并进 `lane/20h`（`61507176`，无冲突），合并态检查链退出 0，单测 5519/5519。浏览器通道交给段 4，haiku max，端口块 42760，[brief](../lane-reports-2026-10-01/20h-evidence/seg4-brief.md)。

## 段 4 审查（2026-10-31，leader）

实现方（haiku max）的报告写在返回文本里，证据在工作树的 `.tmp/20h/evidence/seg4/`，修复轮 F2 之后一起入库。没有提交：工作树里只有新 spec `tests/20h-mania-judgements.spec.ts`。

**交付**（报告数）
- 新 spec 8 条：E2E-1、3a、3b、4、5、6、同一舞台连判、颜色。其中 6 条 `--repeat-each 3` 18/18。E2E-4 与颜色两条 0/3。E2E-2 照「修复轮 F1 审查」裁定 2 归 20b B（D410）。
- 读数与公式逐项吻合（1280×720）：Argon Perfect 的 alpha 1−t/800、scale、中心 y 410.625；Miss 的 scale 1.6→1、300 ms 转角与下沉；旧版件中心 y 在 ScorePosition 300 时是 480·gs，在 200 时是 320·gs。
- 拔线 M1–M11：9 根红；M3、M4 没抓到。
- 回归 11 份 55 条全过；结算页 46g 12/12、results-screen 2/2；检查链退出 0。
- 视觉循环 3 轮：所有判定字都是白色。

**查出的产品缺陷**：`ManiaPlayfieldRenderer.ts` 的 `cssHslToPixi` 只认 `hsl(...)` 写法，构建把令牌压成了 `#rrggbb`，六档判定色全部回落白色。单测只喂了源码里的 hsl 写法，测不到；E2E-4 的像素断言与颜色用例在构建产物上抓住了它（Perfect 读数 tint 255,255,255，令牌 192,175,244）。实现方照停止规则没改产品代码。

**裁定**
1. **颜色用画布归一化**（实现方的候选 b）：新建共用的 `src/design/cssColour.ts`，任何 CSS 颜色写法先交给 2D 画布的 `fillStyle` 归一化，再转成 Pixi 颜色，对构建器怎么压缩令牌不敏感；只认 hex 的 (a) 仍然绑定构建器的输出形式，不取。`cssHslToPixi` 与它那条「hex 返回 null」的单测契约一并删掉。
2. **M3 要抓住**：官方同一舞台同一时刻只显示一条判定，旧件没释放、叠在一起是看得见的缺陷。读数钩子改成列出每个舞台所有可见的判定件，「同一舞台连判」断言恰好一条。
3. **M4 接受为等价变异**：processed 时间只在超过 `maxJudgementOffsetMs` 时与原始时间不同，点击到不了（实现方读 `judgementResult.ts` 的结论，leader 认可）。
4. **视觉循环在修好后重做 3 轮**；对照官方 `ArgonJudgementPiece.cs`（含同文件的 `RingExplosion`）核环与文字的叠放、字号、环的尺寸；令牌在看得见颜色的那一轮定稿。
5. **46e「视觉取证 F」**：页面停在失败层，等不到结算页。21b-1 把失败后的流程改成失败层，这条只在设了 `OW_46E_SHOTS` 时跑，21b-1 的回归 grep 没扫到它。不是本票的，登记 **D413** → 21b-2：结算页上的 F 在 21b-2 的「观看保存下来的失败成绩」那条路上重新出现，这条用例改走那条路。

## 修复轮 F2 派发（2026-10-31，leader）

同一位实现方（haiku max），工作树、端口块不变，浏览器通道留在 20h。做上面裁定 1–4，这一轮授权改 `src/design/cssColour.ts`（新建）、`ManiaPlayfieldRenderer.ts` 的取色与读数钩子、它的判定单测、令牌两处（`app.css`、`design/_tokens.css`，只在定稿要改值时）。证据写进 `.tmp/20h/evidence/seg4/fix2/`。

## 修复轮 F2 审查（2026-10-31，leader）

实现方报告存在 [seg4/fix2/agent-report.md](../lane-reports-2026-10-01/20h-evidence/seg4/fix2/agent-report.md)，证据在同目录。leader 按路径提交到 `lane/20h`（`da45f4ab`，段 4 的 spec 与 F2 一起）。

**核过的读数**（直接读原件）：`fix2/final-rep3.json` 的 stats 是 expected 24、unexpected 0、flaky 0、skipped 0；`fix2/check.txt` 是 `ℹ tests 5526`、`ℹ pass 5526`、`ℹ fail 0`。leader 抽看了 `shots/r3-1920` 的 `argon-full-PERFECT-50` 与 `dual-full`：Perfect 是令牌的紫、两个舞台的 Miss 是令牌的粉，环在文字之上，双舞台各一条。

**代码**：`src/design/cssColour.ts` 两个哨兵各试一次，写法无效时两次读回不同、返回 null；读回的规范串只认 `#rrggbb` 与 `rgb(a)`。渲染器读不出的非空令牌告警后回落白色。`judgementLive` 每舞台记下还没回池的件，读数钩子从这里列可见的件，所以旧件没释放时 M3 抓得住（拔线 e3 红）。回池时 `splice` 每条判定分配一次小数组，不是每帧，接受。

**实现方没核的两项，leader 核过**：
1. 环叠在文字之上：`TextJudgementPiece.cs:27-30` 在基类的 load 里加文字，`ArgonJudgementPiece.cs:41-54` 在子类的 load 里加环；framework 先跑基类的 load（`osu-framework` `DependencyActivator.cs:73-82`，先递归到 BaseType 再跑本类），所以环后加、在上面。与截图一致。
2. 旧版皮肤的判定帧图不上色：`LegacyManiaJudgementPiece.cs` 全文没有设 `Colour`，帧图按原色画。本仓帧图 tint 白，一致。

**验收对照**（票面「验收」）：
- 1 端到端：Perfect、Miss 的位置与两三个时刻的尺度、alpha 等于官方公式（E2E-1）；导入带 `ScorePosition` 与判定贴图的皮肤后位置跟着变（E2E-3a、3b）；拔线 M1–M3、M5–M11 与 e12 都红，M4 是等价变异（段 4 审查裁定 3），M10 在 E2E-5 重排之后红。直接验证。
- 2 视觉循环三轮：内置六档与导入皮肤的帧图都截了（`shots/r1`、`r2`、`r3-1280`、`r3-1920`）。直接验证。
- 3 回归：实现方跑了 11 份，`ls tests/ | grep -i mania` 里漏了 `20c-mania-sliding-samples`（20c 并入集成分支之后才有）与 `20d-mania-green-line-sv`，leader 在合并态补跑。

## 并入集成分支（2026-10-31，leader，未推送）

`lane/20h` 并进集成工作树，合并提交 `7985aa03`，`ManiaRuleset.ts` 自动合并，无冲突。合并态检查链退出 0：`ℹ tests 5607`、`ℹ pass 5607`、`ℹ fail 0`。

合并态浏览器检查（本票 spec 加 F2 的 11 份回归，共 75 条）跑到第 42 条时，Claude Code 因系统内存告急停掉了外层 shell；Playwright、preview 与浏览器留了下来，leader 按 PID 收掉了这棵进程树（根是起这次运行的 bash）。日志里前 41 条没有失败，其中本票 spec 8 条全在里面。剩下 34 条、补跑的两份 mania spec 等所有者同意后再跑（Claude Code 的规定：被内存回收停掉的命令不自己重启）。这之前合并提交不推送，关票也等它。

## 合并态浏览器检查与关票（2026-11-01，leader）

10-31 那次合并态检查停在 42/75 之后，11-01 leader 补跑剩下的部分，分两段，每段一份 JSON。证据在 [merge/](../lane-reports-2026-10-01/20h-evidence/merge/)。
- 段 a，重建一次：本票 spec 8/8，`39d-mania-legacy-texture-sizes` 6/6，`39h-mania-legacy-skin-columns` 10/10。stats 是 expected 24、unexpected 0、flaky 0。
- 段 b：`46g-results-look` 12/12，`gameplay-four-modes` 4/4，`results-screen` 2/2，以及实现方回归漏的 `20c-mania-sliding-samples` 4/4 与 `20d-mania-green-line-sv` 1/1。stats 是 expected 23、unexpected 0、flaky 0。
- 10-31 那次的前 41 条：line 报告推进到 [42/75]，日志里没有失败块，也没有 retry。这 41 条覆盖 20f、本票 spec、21e、22d、22h4 的两份、39c。那次没写出 JSON，这部分的证据是日志。
- 现在 `ls tests/ | grep -i mania` 列出的 10 份都在合并态跑过。
- 合并态检查链退出 0，单测 5607/5607。

段 3（判定字接进渲染器）这次第一次进集成分支（合并提交 `7985aa03`），上面就是它在集成分支上的浏览器验证。

**验收逐条**：
1. 端到端：直接验证。合并态的本票 spec 8/8，拔线见「修复轮 F2 审查」。
2. 视觉循环三轮：直接验证。截图在 `seg4/fix2/shots/`，leader 抽看了 2 张。
3. 回归：直接验证。mania 10 份、`gameplay-four-modes` 与结算页两份都过，`npm run check` 退出 0。

**核销**：
- D306：mania 判定字画在舞台里。Argon 与旧版两支都有，旧版按 `ScorePosition` 摆。
- D386：结算页六档各用一个令牌，`resultsBreakdown.ts` 的 `judgementColourVar` 把 Perfect 与 Great、Good 与 Ok 分开了，段 3 落地。46h 也改这个文件，46h 并入时按集成分支上的这一版合。

关票。`lane/20h` 分支照惯例保留，工作树已在 11-01 清理工区时删掉。
