# 空记录补录：decision-sheet.md:388 的 5 条

任务：找回 `decision-sheet.md:388` 提到的 5 条"空记录"（合并时因抽取脚本 bug 读到空字段，计入
212 总数但未构成待答问题），逐条还原内容并判断去向。**实际捞回 5 条，与预期（OSTD 3 / MODS 2）
一致，没有多也没有少。**

## 重要前情：这份材料写作期间，另一会话已经把同一件事直接做进了 decision-sheet.md

在开始核对前先说明一个会改变本文件价值的事实：写这份材料时发现 `decision-sheet.md` 已经新增了
**Q38 / Q39 / Q40** 三个问题，以及一节 `## 补录说明（Q38–Q40 的来历）`（在覆盖核对表之后），
内容就是这 5 条记录的复原与去向认领——与本文件要做的事完全同一件事，应是另一个正在实时编辑该文件
的会话所为。

**本文件不因此变成无用功**：下面是我独立从原始 JSON 重新取值、独立去参照树核对官方证据后得到的
结论，与 decision-sheet.md 现有内容逐条对表，**4 条结论一致，1 条发现疑似标注错误**（见下表
"依据"列与表后说明）。这个疑似错误值得转交给 decision-sheet.md 的维护者复核，我没有改它。

## 捞回来的原始记录

根因确认：`05-inventory-osu-standard.json` 与 `09-inventory-mods.json` 的 `reverseFindings`
数组里的对象，字段是 `summary` / `area`（OSTD）或 `summary` / `evidence`（MODS），而不是
`features` 数组统一使用的 `name` / `whatItDoes` / `officialEvidence`。抽取脚本按后者取值，
所以这 5 条被读成空。

### OSTD（`inventory/05-inventory-osu-standard.json`，`reverseFindings` 数组，行 378 起）

**#1（数组下标 0，行 380）** 字段：`summary`, `area`
> summary: "游玩区域会有一层随 kiai 节拍脉动的全屏氛围光效（KIAI_WASH_COLOUR/drawKiaiWash），
> 但在 $OW_REF_ROOT/osu 的 osu.Game.Rulesets.Osu 全树中找不到任何对应组件——归档代码自己的
> 注释也确认不存在这类『整个游玩区域随 kiai 发光』的官方引擎级组件。这是一处本项目在归档阶段
> 自行叠加、超出官方结构的新增视觉效果，已在功能清单里作为独立条目列出。"
> area: "kiai 视觉效果"

**#2（数组下标 1，行 384）** 字段：`summary`, `area`
> summary: "归档的游玩光标与光标拖尾（renderer.ts:224-253）明确 port 自
> Skinning/Legacy/{LegacyCursor,LegacyCursorTrail}.cs 这一支 stable 兼容参数（如拖尾 1.6x 缩放、
> 加色叠加混合），而不是 lazer 现代默认皮肤 UI/Cursor/{OsuCursor,CursorTrail}.cs 的参数。两者是
> 官方并存的两套不同观感，归档只对齐了其中一套，供皮肤系统盘点或本票的 keep/drop 访谈参考选择
> 依据。"
> area: "光标外观"

**#3（数组下标 2，行 388）** 字段：`summary`, `area`
> summary: "官方 Judgements/SliderTickJudgement.cs 与 Objects/SliderEndCircle.cs 的
> SliderEndJudgement 的 MaxResult 都是 HitResult.LargeTickHit，即官方对『普通滑条 tick』与
> 『滑条 repeat』的计分/掉血档位不做区分（滑条尾另有独立的 SliderTailHit，不在此列）。而归档的
> health.ts/OsuRuleset.ts 把普通 tick 标记为 smallTickHit（+0.015 血量）、repeat 标记为
> largeTickHit（+0.02 血量），两者数值不同——这是一处普通 tick 与 repeat 掉血量是否应当相等的
> 事实性差异，供数值 parity 相关工作核对。"
> area: "滑条 tick 计分档位"

### MODS（`inventory/09-inventory-mods.json`，`reverseFindings` 数组，行 612 起）

**#4（数组下标 0，行 614）** 字段：`summary`, `evidence`
> summary: "mania 的 1K–10K 键位数 mod，官方语义上原本只对『从其他模式转换过来的谱面』生效，对
> 原生 mania 谱面是官方自己刻意设成的空操作；归档的实现反其道而行，把它做成了对原生 mania 谱面
> 直接生效的按比例列重映射。"
> evidence: "osu.Game.Rulesets.Mania/Mods/ManiaKeyMod.cs 有一段官方注释『for now let's not
> allow keymods for mania-specific beatmaps』的提前返回；而归档 src/difficulty/applyMods.ts 的
> remapManiaKeyCount() 明确是设计成对当前谱面库里的原生 mania 谱面生效，并在该文件顶部注释里
> 承认这是『有意的范围departure』。这意味着继续沿用这份实现，实际上是在做一个官方明确表示『不这样
> 做』的行为，而不是照搬官方语义。"

**#5（数组下标 1，行 618）** 字段：`summary`, `evidence`
> summary: "taiko 与 mania 的 Constant Speed 两个不同模组在官方源码里用的是同一个 Acronym
> 字符串 \"CS\"，这不是移植误差而是官方设计本身的重名，任何要在同一个『按 acronym 索引』的 mod
> 目录/UI 里同时暴露这两个模组的实现都要单独处理这个冲突。"
> evidence: "osu.Game.Rulesets.Taiko/Mods/TaikoModConstantSpeed.cs 与
> osu.Game.Rulesets.Mania/Mods/ManiaModConstantSpeed.cs 的 Acronym 都是字面量 \"CS\"；归档目前
> 之所以没有暴露冲突，是因为它只实现了 taiko 的版本、完全没有注册 mania 的版本，这一巧合掩盖了
> 问题，一旦两者都要做就会显现。"

**如何确认这就是那 5 条、不多不少**：`decision-sheet.md` 的《逐条去向》表里，OSTD 区域的记录
在序号 6（`F-OSTD-029`）之后直接跳到"空记录"标记序号 7/8/9 共 3 条（`decision-sheet.md:401-403`），
MODS 区域在序号 82 之后是"空记录"标记序号 83/84 共 2 条
（`decision-sheet.md:477-478`）。两份 JSON 里 `features` 数组中带 `questionForOwner` 字段的
记录数分别恰好是 7（OSTD）与 38（MODS）——加上 `reverseFindings` 数组的 3 条（OSTD）与 2 条
（MODS），正好对上序号 0–9（OSTD）与 45–84（MODS）里的空缺位置。

## 逐条核对与去向

| # | 区域 | 名称 | 它是什么 | 官方有无对应物（附出处） | 去向 | 依据 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | OSTD | 全屏 kiai "洗版光效" | 归档 `renderer.ts` 的 `KIAI_WASH_COLOUR`/`drawKiaiWash`：kiai 段落时整个游玩区域随节拍脉动一层全屏渐变氛围光 | **无**——已在参照树核实：`osu.Game.Rulesets.Osu/` 全树里出现 "Kiai" 字样的文件只有 `Skinning/Default/KiaiFlash.cs`、`Skinning/Argon/ArgonMainCirclePiece.cs`、`Skinning/Default/CirclePiece.cs`、`Skinning/Legacy/LegacyMainCirclePiece.cs`、`Skinning/Legacy/LegacyCursorParticles.cs`、`Mods/OsuModTargetPractice.cs`——全部是**逐元素**（命中圈、光标粒子）级别的效果，没有一个是画面级的全屏渐变层 | **已被现有题覆盖** —— **Q28**（`decision-sheet.md:235`，"kiai 段落用什么视觉表现"）。该题的 backing 条目已包含 `F-OSTD-011`（功能清单里同一光效的正式条目）与 `R-GAMEPLAY-004`（18 号反向盘点票里更完整的独立记录），三份材料说的是同一件事，Q28 目前仍是待裁定的开放问题 | 内容与 `F-OSTD-011`、`R-GAMEPLAY-004` 完全重复，本条不构成新增决策点 |
| 2 | OSTD | 游玩光标/拖尾对齐 stable legacy 而非 lazer 现代默认 | 归档 `renderer.ts:224-253` 明确 port 自 `Skinning/Legacy/{LegacyCursor,LegacyCursorTrail}.cs`（拖尾 1.6x 缩放、加色叠加混合），而非 `UI/Cursor/{OsuCursor,CursorTrail}.cs` | **两套都有官方对应物，但属不同支线**——参照树核实：`Skinning/Legacy/LegacyCursorTrail.cs` 确有 `Texture.ScaleAdjust *= 1.6f` 与 `Blending = BlendingParameters.Additive`；`UI/Cursor/CursorTrail.cs`、`UI/Cursor/OsuCursor.cs` 也确实独立存在，是 lazer 现代默认皮肤那一支 | **已被现有题覆盖** —— **Q38**（`decision-sheet.md:315`，"光标与拖尾对齐官方的哪一套"），backing 条目栏直接写着"`05-inventory-osu-standard.json` 的 reverseFindings『光标外观』"，就是本条 | 无新增，Q38 已完整承接，且给出了推荐（对齐 lazer 现代默认） |
| 3 | OSTD | 滑条 tick 与 repeat 掉血档位不一致 | 官方 `SliderTickJudgement`/`SliderEndCircle.SliderEndJudgement` 的 `MaxResult` 都统一为 `LargeTickHit`；归档 `health.ts`/`OsuRuleset.ts` 把普通 tick 记成 `smallTickHit`（+0.015）、repeat 记成 `largeTickHit`（+0.02），两档不同 | **有官方对应物，且归档确实偏离**——参照树核实：`osu.Game.Rulesets.Osu/Judgements/SliderTickJudgement.cs` 与 `Objects/SliderEndCircle.cs` 的 `SliderEndJudgement` 均为 `public override HitResult MaxResult => HitResult.LargeTickHit;`，两处字面一致，逐字确认 | **不构成决策** | 这是纯粹的数值事实性偏差，不是"留不留"的产品分叉——map.md 第 1 条已把"数值 parity 全部算数"定为已拍板取向（不是票据决议），此处唯一动作是重建时按官方统一成 `LargeTickHit`，没有第二个选项，因此不必单独立题。**提醒**：decision-sheet.md 目前那节"补录说明"里把依据写成"Q1 已定数值 parity 算数"——decision-sheet.md 的 Q1 实际是"触屏/手柄/触控笔"问题，与数值 parity 无关；真正的依据应是 `map.md` 第 1 条（"三层 parity 全部算数"），这处引用号疑似笔误，建议维护者顺手订正 |
| 4 | MODS | mania 1K–10K 键位 mod 对原生谱面是否生效 | 归档 `applyMods.ts` 的 `remapManiaKeyCount()` 让这批 mod 对原生 mania 谱面直接生效（按比例重映射列数），官方语义是对原生谱面恒为空操作 | **有官方对应物，且归档确实偏离**——参照树核实：`osu.Game.Rulesets.Mania/Mods/ManiaKeyMod.cs` 第 22-25 行原文即 `// Although this can work, for now let's not allow keymods for mania-specific beatmaps` + `if (mbc.IsForCurrentRuleset) return;`，逐字确认 | **已被现有题覆盖** —— **Q39**（`decision-sheet.md:323`，"mania 键位数 mod 对原生 mania 谱面要不要生效"），backing 条目栏直接写着"`09-inventory-mods.json` 的 reverseFindings"，且题面已把 Q4（转谱）耦合关系点透 | 无新增。另与 Q4 裁定的"连带发现"重复（Q4 已提前确认 `!IsForCurrentRuleset` 前提），Q39 是把这条从 Q4 的旁注升格为独立问题，逻辑自洽 |
| 5 | MODS | taiko 与 mania 的 Constant Speed 撞 acronym "CS" | 官方 `TaikoModConstantSpeed` 与 `ManiaModConstantSpeed` 的 `Acronym` 字面量都是 `"CS"`，归档目前只实现了 taiko 一侧，两者都做时会冲突 | **官方设计本身如此**——参照树核实：`osu.Game.Rulesets.Taiko/Mods/TaikoModConstantSpeed.cs:18` 与 `osu.Game.Rulesets.Mania/Mods/ManiaModConstantSpeed.cs:19` 均为 `public override string Acronym => "CS";`，逐字确认 | **已被现有题覆盖** —— **Q40**（`decision-sheet.md:332`，"taiko 与 mania 的 Constant Speed 撞 acronym，怎么处理"），backing 条目栏直接写着"`09-inventory-mods.json` 的 reverseFindings" | 无新增；Q40 自己的"前置事实"进一步核实官方压根没有全局 acronym 查找（`Ruleset.CreateModFromAcronym` 按 ruleset 分桶），指出本题在两级查找前提下"实质为空题"——这个结论比 JSON 原始记录更进一步，属于该会话在 20 号票基础上做的增量核实，未见问题 |

## 需要成为新问题的条目

**零条。** 5 条记录全部已经在 decision-sheet.md 里落地：4 条各自对应一个开放问题
（Q28 / Q38 / Q39 / Q40，均尚未被所有者裁定，但已是完整、可回答的问法），1 条被正确降级为
非决策的数值事实。没有发现被两份合并都漏掉的真正决策点。

## 查不到 / 无法确认

无。5 条记录的原始内容、涉及的官方源码文件与关键字面量，均已逐条在
`$OW_REF_ROOT/osu`（`pinned-b11b274d`）核实存在且内容与引用一致，没有遗留"未核实"的部分。

## 结论摘要

- 实际捞回：**5 条**（OSTD 3 / MODS 2），与预期数量一致。
- 去向分布：**已被现有题覆盖 4 条**（#1→Q28、#2→Q38、#4→Q39、#5→Q40）、**不构成决策 1 条**
  （#3，降级为数值 parity 事实）、**需要成为新问题 0 条**、**查不到/无法确认 0 条**。
- **没有发现真正被漏答的决策**——这 5 条在合并环节丢的只是"记录本身"，不是"决策内容"：
  4 条的决策内容已经由另一并发会话在 decision-sheet.md 里重新落成 Q38/Q39/Q40（外加已有的
  Q28），第 5 条本就不是需要拍板的分叉。
- 唯一值得转交维护者复核的疑点：decision-sheet.md 的"补录说明"表格把 #1（kiai 全屏光效）的
  去向写成"已被 Q8 覆盖"，但 Q8 的 backing 条目列表里并不包含 `F-OSTD-011`/`R-GAMEPLAY-004`，
  这两条实际仍挂在独立开放的 Q28 下；同一节把 #3 的依据标成"Q1"，但 decision-sheet.md 的 Q1
  是触屏问题，真正的依据是 map.md 第 1 条。两处都只是标注/编号层面的小疵，不影响任何裁定的实质
  内容，本文件未做修改，仅记录在此供核对。

<!-- recovery for: decision-sheet.md:388 的 5 条空记录 -->
