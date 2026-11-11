# 39f：osu 转盘的旧版皮肤渲染（LegacyNewStyleSpinner / LegacyOldStyleSpinner）（追加票）

**Status:** done

**阻塞于**：39d（同一渲染器 `src/modes/osu/OsuPlayfieldRenderer.ts` 与 `src/skin/**` 在 39d 手上；复用 39d 落地的「贴图显示尺寸」helper）。
**性质**：parity 修复（观感层）+ 功能补漏。**起因**：39d 首轮实现（2026-09-26）逐元素查表时查实：本仓转盘的导入皮肤贴图
（`spinnerdisc` / `spinnerring` / `spinnerglow`）按写死比例 0.85 / 1 / 0.7 × `300*scale` 画（`OsuPlayfieldRenderer.ts:319-322` 附近，开工时对着当前树复核），
而官方旧版皮肤转盘是一整套独立实现。DEBTS D24。

## 官方怎么做（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，只读，逐行复核后再动手）

- `osu.Game.Rulesets.Osu/Skinning/Legacy/LegacySpinner.cs`：共用基类——`SPRITE_SCALE = 0.625f`（:21）、`SPINNER_TOP_OFFSET = 45f - 16f`（:28）、`SPINNER_Y_CENTRE = SPINNER_TOP_OFFSET + 219f`（:30）、spin / clear 文字精灵的位置与缩放（:70-95 起）、
  相关的淡入淡出与命中后动画。
- `LegacyNewStyleSpinner.cs`：`spinner-glow` / `spinner-bottom` / `spinner-top` / `spinner-middle` / `spinner-middle2` 各层、`scaleContainer`、进度驱动的缩放与颜色。
- `LegacyOldStyleSpinner.cs`：`spinner-background` / `spinner-circle` / `spinner-metre`（按进度裁切的计量条）/ `spinner-approachcircle`。
- 新旧两套的**选择条件**（皮肤里有哪张贴图时用哪套）在 skin transformer 里（`OsuLegacySkinTransformer.cs`），以源码为准。

## 要建什么

1. 回参照树逐层列表：每张贴图的尺寸规则（显示尺寸 × SPRITE_SCALE × 容器缩放）、位置（SPINNER_Y_CENTRE 等在本仓坐标系里的换算）、动画（旋转、进度缩放、metre 裁切、淡入淡出），**每行一个出处**。
2. 按表实现新旧两套与选择条件；没有导入皮肤时的默认转盘不受影响。
3. 与本仓转盘判定 / 进度（spinner 的旋转量、RPM、完成度）接线，动画读同一份状态。

## 验收条件

1. 🔴 端到端（真实入口导入自造 `.osk` → 游玩到转盘）：新式与旧式各一套自造皮肤，关键层的屏幕尺寸与位置等于**从官方公式独立手算**的常数；旧式 metre 随进度裁切（两个进度点像素断言）。每处接线拔线整份精确红。
2. 默认皮肤转盘不变（截图对比既有观感 + 既有 spec 绿）。
3. 视觉验证 ≥3 轮、独立目录、预测先于 PNG；对照官方观感（结构，不照像素）。
4. `npm run check` 退出 0；回归面：全部 `tests/39*.spec.ts` 与 osu gameplay spec。

## 红线

- 常量只认源码；夹具自绘自合成，不许提交真实社区皮肤；`src/skin/default/` 不许出现二进制。

## 范围追加（2026-10-14，45 号对账）：转盘的 skin.ini 语义（故事 294）

45 号对账查出 spec 故事 **294** 从未开票：

> 294. 作为使用调整过转盘细节的皮肤的玩家，我想要转盘的音高随转速变调、是否闪烁、旋转时 playfield 是否淡出这几项按皮肤配置生效，以便转盘的视听反馈和皮肤设计者调校的一致，而不是被我方固定行为盖掉。

**这三项已经被解析、但没有任何消费方**——`src/skin/ini/legacySkinDecoder.ts` 的 `applyGeneralBehaviourFlags`（`:160` 起）在同一个函数里连着读了一批 `General` 段的行为标志，其中转盘相关的三个在：

- `:169` `general.spinnerFrequencyModulate = readBool('SpinnerFrequencyModulate')`
- `:170` `general.spinnerNoBlink = readBool('SpinnerNoBlink')`
- `:171` `general.spinnerFadePlayfield = readBool('SpinnerFadePlayfield')`

（同函数里还有 `:172` `LayeredHitSounds`、`:173` `AllowSliderBallTint`、`:174` `SliderBallFlip`、`:175` `HitCircleOverlayAboveNumber` 一族，那些归 **39g**，不是本票。）

**归属理由**：本票是转盘的旧版皮肤渲染票（`LegacyNewStyleSpinner` / `LegacyOldStyleSpinner`），三个标志的作用对象正是同一个转盘渲染函数与同一条音轨频率通道。放进别处会出现两份代码同时改转盘的播放速率。

### 要建什么（本票的转盘实现必须消费这三项）

1. **`SpinnerFrequencyModulate`**：音高随转速变调。要实现的是「转盘期间把音轨的播放频率按转速调制」这条通道——与 28b 建的音乐滤波总线是**同一个位置的事**，开工时确认两边的关系并写明谁提供那条通道（本票消费，不重复建）。
   - ⚠️ 本仓现在**没有**这条通道：`src/modes/osu/OsuRuleset.ts:102-103` 的 `RPM_WINDOW_MS = 595` 与 `:270` 的 `rpm` 字段注释写明「仅用于 HUD 显示，无判定意义」——它是给显示的，不是给音轨的。
2. **`SpinnerNoBlink`**：转盘是否闪烁。官方旧版转盘的闪烁行为（哪些元素、什么节奏）开工时回参照树读 `LegacySpinner.cs` / `LegacyOldStyleSpinner.cs` / `LegacyNewStyleSpinner.cs` 与 `osu.Game/Skinning/Legacy/LegacySkinConfiguration.cs` 的默认值。
3. **`SpinnerFadePlayfield`**：旋转时 playfield 是否淡出。注意它影响的是**整个 playfield 的透明度**，不是转盘自己的精灵——实现位置在本仓的渲染层，与 `OsuPlayfieldRenderer` 的层结构相关，开工时确认。
4. **三个标志都是「皮肤声明」不是「用户设置」**：没有设置键、没有 UI，值来自导入的 `.osk` 的 `[General]` 段。
5. **默认值**：没有声明时官方各给什么默认（`LegacySkinConfiguration` 里逐条核实），照抄。

### 验收条件（本条）

1. **自造 `.osk` 夹具**：三个标志各一份「显式开 / 显式关 / 不声明」的对照，共九种组合里的关键几组。
2. 🔴 **端到端从真实入口**（设置页导入自造 `.osk` → 选歌 → 游玩到转盘）：
   - `SpinnerFrequencyModulate=1` 时，转盘期间音轨的实际频率随转速变化；`=0` 时不变。读**真实的音轨频率参数**，不是只读配置；拔线必须红。
   - `SpinnerNoBlink` 两态下转盘的闪烁元素有无（读元素可见性或像素）；拔线必须红。
   - `SpinnerFadePlayfield` 两态下 playfield 的实际透明度在转盘期间的变化；拔线必须红。
3. 未声明时的默认值与本票规则表的官方默认逐项相等。
4. 回归：`tests/39b-imported-skin-gameplay.spec.ts`、全部 `tests/39*.spec.ts`、osu gameplay spec；`npm run check` 退出 0。
5. 视觉循环 **≥3 轮**（闪烁与淡出是观感面）：三组对照各自一张 PNG。

### 与本票原范围的边界

- 本票原范围是「新旧两套转盘贴图的渲染」。**本条补的是同一批皮肤开关的语义消费**，与原范围共用同一个渲染函数，因此并进本票而不是另开票。
- 故事 22 的「转盘 RPM 与状态文字显示」**不归本票**——它并入了 **17b**（osu 游玩反馈视觉）。本票只负责 `SpinnerFrequencyModulate` 这条音轨通道。

## 补充（2026-10-29，leader，17b 第一阶段审查）

- 转盘读数的分工：17b 做内置外观（Argon）的 RPM 显示；本票做旧版转盘自带的 RPM 计数（`osu.Game.Rulesets.Osu/Skinning/Legacy/LegacySpinner.cs:73-86`、`:140-142`，`spinner-rpm` 底图加分数字体），并把 RPM 接进 `SpinnerFrequencyModulate`。两边读同一个 `OsuRuleset` 的 `rpm`。17b S1 把 `rpm` 的窗口起点照官方改了（`osu.Game.Rulesets.Osu/Skinning/Default/SpinnerSpmCalculator.cs:47-53`）。17b 票面原来写的「谁先落地谁接 RPM」作废。
- 旧版 RPM 计数的数字用皮肤的分数字体（`LegacyFont.Score`），与 39e 的字形查找同一条路。

## 范围追加（2026-10-30，leader，DEBTS D377）

- 旧版转盘的 bonus 读数与 SPM 读数用皮肤的分数字体：`LegacySpriteText(LegacyFont.Score)`，缩放 `SPRITE_SCALE`（`osu.Game.Rulesets.Osu/Skinning/Legacy/LegacySpinner.cs:65-87`）。
- 字形排版与贴图的取法用 39e 段 1 建的字体层，不另写。
- 来源：39e 第一阶段（`rebuild/issues/39e-skin-number-fonts.md`「第一阶段审查」裁定 4）。

## 第一阶段派发（2026-10-30，leader）

- 只读：官方规则表、本仓现状、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/39f/`。[brief](../lane-reports-2026-10-01/39f-evidence/seg1-brief.md)。
- bonus 与 SPM 读数用 39e 段 1 的字体层（已在集成分支上）。

## 第一阶段审查（2026-10-30，leader）

笔记入库在 [39f-evidence/seg1/](../lane-reports-2026-10-01/39f-evidence/seg1/)：`notes-01-official.txt`（规则表）、`notes-02-local.txt`（本仓现状与分支重叠）、`notes-03-design.txt`（设计）、`notes-04-discrepancies-copyright.txt`（不一致、版权、推断）。

**leader 核过的**（读官方原文）
- 选择（`OsuLegacySkinTransformer.cs:267-275`）：有 `spinner-background` 用旧式；没有它、有 `spinner-top` 用新式；两张都没有返回 null。Version 不参与。
- 转盘音的变调（`DrawableSpinner.cs:222-226`、`:282-283`）：皮肤不声明时 `SpinnerFrequencyModulate` 取真；为真时频率 = 0.5 + **完成度**（`Progress`），不是转速；为假时不设频率。
- `SpinnerNoBlink` 只在旧式里读（`LegacyOldStyleSpinner.cs:35`），只影响 metre 的格数（`:115-131`）：闪烁时完成度上限 99%，格数按 `(int)progress % 10 / 10` 的概率多一格。
- `SpinnerFadePlayfield` 在 `pinned-b11b274d` 里只有解码与编码（`LegacySkinEncoder.cs:45`），**没有消费方**。
- bonus 读数（`LegacySpinner.cs:119-137`）：整圈数变化时，bonus 分大于 0 才更新；到满额时 1.4 → 1.8（1000 ms Out）并 500 ms 淡出，否则 `SPRITE_SCALE × 2` → `× 1.28`（800 ms Out）并 800 ms 淡出。
- 转圈数的回退：官方 `SpinnerSpinHistory.cs` 只在时刻倒退时弹栈（回放倒放）。本仓 seek 时把转盘累积状态清零、从光标历史重新积分到目标时刻（`OsuRuleset.ts:1045` 的 `resetSpinnerAccumulator`，`:997` 调用），结果相同。笔记 D7「本仓回退不减」**不成立**，不开票。
- classic 默认皮肤（用户皮肤之后的那一层，`SkinManager.cs:329-345`）有 `spinner-top`、`spinner-bottom`、`spinner-middle`、`spinner-middle2`、`spinner-glow`、`spinner-approachcircle`，**没有** `spinner-background`：它是新式。leader 用 GitHub API 列了 `ppy/osu-resources` 的 `osu.Game.Resources/Skins/Legacy`（默认分支，未钉版本，299 项）。笔记推断 I1「classic 是旧式」不成立。
- 22e 对 `OsuRuleset.ts` 的改动在构造函数里挂失败 mod（`:654-658`），与转盘无关。

**票面订正**
- 「2026-10-29 补充」写的「把 RPM 接进 `SpinnerFrequencyModulate`」错了：官方用完成度。本仓的通道早就按完成度算（`OsuRuleset.ts:1708-1725`，28c-A），缺的只有皮肤的开关。
- 「范围追加（2026-10-14）」里 `SpinnerNoBlink` 的作用对象是旧式 metre 的格数；默认值的出处是 `LegacyOldStyleSpinner.cs:35` 与 `DrawableSpinner.cs:226` 的 `?? true`，不是 `LegacySkinConfiguration.cs`（这个文件在 `pinned-b11b274d` 里不存在，键在 `OsuSkinConfiguration.cs`）。
- 行号过期：`OsuPlayfieldRenderer.ts:319-322` 现在是 `:578-581`；`legacySkinDecoder.ts:169-171` 现在是 `:168-170`；`rpm` 字段 `:270` 现在是 `:309`。

**裁定**
1. **变调**照官方：频率 = 0.5 + 完成度，皮肤声明 `SpinnerFrequencyModulate: 0` 时不变调（频率 1）。本票只加皮肤开关，通道不重建。
2. **`SpinnerFadePlayfield` 照官方不消费**。spec 故事 294 写的「旋转时 playfield 是否淡出按皮肤配置生效」与官方不符，按官方写：段 A 改写故事 294，并在 spec「裁定措辞与官方实现不符，按官方写」一节加一条。验收里 playfield 透明度那一条改成：三态（开、关、不声明）下游玩区透明度一样。
3. **`SpinnerNoBlink`** 的验收改成 metre 格数：不闪烁时格数只取完成度的十分位；闪烁时同一完成度会出现两个格数。
4. **两张都没有时**（选择返回 null）：官方落到 classic 默认皮肤的新式转盘，用户皮肤里有的零件盖上去。classic 的贴图不是 MIT，本仓用内置外观当它的替身（同 39h 的先例），**不再把用户的 `spinner-*` 贴图混进内置外观**。现在内置路径按逻辑名 `spinnerdisc`、`spinnerring`、`spinnerglow` 取用户贴图（`legacyNames.ts:47-49`），按写死比例画，官方没有这种组合，段 C 拿掉。已知偏离：用户皮肤只带 `spinner-glow` 之类零件、没有 `spinner-top` 与 `spinner-background` 时，官方能看到这些零件，本仓看不到。
5. **新式、旧式缺零件时**（比如新式没有 `spinner-middle`）：官方从 classic 取，本仓不画那一层。已知偏离，写在这里。
6. **39d 的转盘用例**（`tests/39d-osu-legacy-texture-sizes.spec.ts:510-568`，只导入 `spinner-approachcircle`，按 `300 × scale` 断言）照官方改写：换成带 `spinner-top` 的新式皮肤，断言 approach circle 按官方公式的尺寸、不裁切。段 C 做。
7. **贴图名**：`spinner-*` 是 `.osk` 格式约定的文件名，读的是用户自己的皮肤文件，同 `legacyNames.ts` 头注释的判据，可用。
8. **新式 glow 的着色** `(3, 151, 255)`（`LegacyNewStyleSpinner.cs:30`）照官方：值写在 `osu.Game.Rulesets.Osu/*.cs` 里，可抄；它乘在用户皮肤的贴图上，是旧版皮肤的渲染语义，不是本站的主题色。SPEC §0 管的是整站主题色（`docs/SPEC.md:18`），不管这个。
9. **e2e 观察点**：允许加只读的测试钩子（读层的尺寸、位置、可见性、metre 裁切高度、音轨频率），不改产品行为。
10. **分段**：
    - **段 A**（不开浏览器，haiku max，`lane/39f`）：纯函数与单测、转盘音的皮肤开关（ruleset 选项，缺省开）、bonus 动画要的「整圈数最近一次变化的时刻」、spec 改写。不碰渲染器与 `Gameplay.svelte`。
    - **段 C**（开浏览器）：渲染器的旧版分支、内置路径拿掉用户贴图（裁定 4）、皮肤开关接到 ruleset、bonus 与 SPM 读数用 39e 的字体层、端到端 E1–E5 与拔线、39d 转盘用例改写、视觉循环 ≥ 3 轮。排在 17b S2 之后（17b 也改 `OsuPlayfieldRenderer.ts`）；39e 段 2 在本票之后。`legacyNames.ts`、`LegacySkinLayer.ts` 的在制分支（18b、39j、39h）先并的先改。
    - 笔记里的段 B 并进段 A 与段 C，不单列。

## 段 A 审查（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/39f`（`b2bf602b`），并进集成分支 `3bb12004`。新模块还没有调用方；ruleset 的新选项缺省为开，与现在的行为相同。证据入库在 [39f-evidence/segA/](../lane-reports-2026-10-01/39f-evidence/segA/)，规则表是 `rules.txt`。

**做了什么**
- `src/modes/osu/osuLegacySpinner.ts`（新）：新式还是旧式的选择；新式的缩放、glow、三层旋转、fixedMiddle 的颜色；旧式 metre 的格数（闪烁的随机数注入）、高度与裁切窗口；approach circle；整组、spin、clear 的透明度与缩放时间线；bonus 读数；SPM 的位移；转盘音的频率；640×480 窗口坐标到游玩区的平移。
- `OsuRuleset.ts`：
  - 选项 `spinnerFrequencyModulate`（缺省开），关时转盘音频率 1；
  - 转盘状态加 `lastFullSpinChangeMs`：整圈数最近一次变化的时刻，seek 时清零、重新积分后写回。
- spec：故事 294 照官方改写；「按官方写」一节加一条。

**leader 核过的**
- 读了 `OsuRuleset.ts` 的全部 diff 与新模块全文。bonus 读数的两条时间线逐式对照 `LegacySpinner.cs:119-137`；metre 格数对照 `LegacyOldStyleSpinner.cs:115-131`；新式缩放对照 `LegacyNewStyleSpinner.cs:147`。
- 逐文件重跑 3 份单测，都绿：`osuLegacySpinner` 20、`OsuRuleset.sound` 16、`OsuRuleset.seek` 14。
- 读了 spec 的两处改动。
- 合并态：lane 的起点 `3ae9bddd` 到并入前的集成分支之间，`src/`、`tests/` 没有改动（`git diff --stat 3ae9bddd baef26b4 -- src tests` 为空），所以实现方在 lane 上跑的检查链就是合并态的 `src/`。当时浏览器回归在跑，不另起一遍检查链抢 CPU。

**接受的偏离**
- `lastFullSpinChangeMs` 取跨过整圈的那个光标采样的时刻，官方是那一帧的时刻，相差不超过一帧。理由：seek 以 1000/60 ms 步进重新积分，帧时刻不可复现，采样时刻逐样本一致。它只用作 bonus 读数动画的起点。

**实现方的读数**（没有逐条重跑）
- 改之前红的消息在 `red-01` 到 `red-03`。
- 拔线 M1–M6 都红（`mutations.txt`）。M5 的检查点原来测不出（回退到第 M 圈后重新积分会写回同一个值），实现方补了「回到第 1 圈之前应为 null」。
- `npm run check` 退出 0，单测 5004/5004。

**留给段 C 的**
- ruleset 里转盘音的频率改调 `spinningSampleFrequency`，公式只留一处。
- 皮肤的 `SpinnerFrequencyModulate` 接到 ruleset 的 setter。
- 「游玩区单位等于 640×480 窗口单位」是推导，盘心的端到端断言要真跑确认。
- `legacyGroupAlpha` 假设结果在结束时刻应用，用真实的结果时刻核对。
- metre 裁切只对显示高 692 的贴图断言。
- spin 文字在 tick 命中后的淡出按 framework「新变换替掉之后的同属性变换」建模，没有真跑过。

## 范围追加（2026-10-30，leader）：D407

- 17b S2a 给内置转盘加了 Argon 的 RPM 读数，导入皮肤时不显示，门暂时是 `getSkinTextureScale('spinnerdisc')`。段 C 接上新式、旧式的选择（裁定 4）后，读数改成跟着「画的是不是内置转盘」走：选了新式或旧式就不显示（旧版转盘有自己的 SPM 计数，本票做），两张都没有、画内置外观时显示。见 17b 票面「S2a 审查」裁定 4。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · enhancement
**依据**：故事 294（已按官方改写：音高随完成度、闪烁只作用于旧式计量条、不做 playfield 淡出）、Q2 (c)、Q11（转盘循环音频率 0.5 + 完成度，可被皮肤 `SpinnerFrequencyModulate` 关闭）。核过官方 `OsuLegacySkinTransformer`（SpinnerBody 的选择条件）、`DrawableSpinner`（`SpinnerFrequencyModulate ?? true`、`Frequency = 0.5 + Progress`）、`LegacySpinner` / `LegacyNewStyleSpinner` / `LegacyOldStyleSpinner`；票面里 `SpinnerNoBlink` 的缺省值出处写错（`DrawableSpinner` 那处是 `SpinnerFrequencyModulate` 的 `?? true`，旧式转盘里是 `SpinnerNoBlink?.Value != true`，即未声明就闪烁），brief 已按官方写。

## Agent Brief

**Category:** enhancement
**Summary:** osu 导入皮肤时转盘按官方画新式或旧式旧版转盘（含 bonus 与 SPM 读数），并让皮肤的 `SpinnerFrequencyModulate` 与 `SpinnerNoBlink` 真正生效。

**Current behavior:**
- `lane/39f`（tip `b2bf602b`）是集成分支的祖先，ahead 0 / behind 166，已整体并入。其中：
  - 纯函数集（`legacySpinnerKind`、`newStyleScale`、`metreBarCount` / `metreHeight` / `metreWindow`、`approachCircleScale`、`bonusCounterAt`、`spmOffsetY`、`clearSpriteAt`、`spinningSampleFrequency`、`windowToPlayfield` 等）没有任何产品调用方；
  - `OsuRuleset` 已有选项 `spinnerFrequencyModulate`（缺省 true），但没有皮肤接线；转盘音频率仍在 ruleset 里内联公式（`0.5 + 完成度`，选项为假时 1），没有调用 `spinningSampleFrequency`；
  - 转盘状态已有 `lastFullSpinChangeMs`（整圈数最近一次变化的时刻，seek 时清零并重新积分），只在 `OsuRuleset` 内部使用；
  - spec 故事 294 与「裁定措辞与官方实现不符，按官方写」里转盘一条已改好。
- 皮肤解码已读出 `SpinnerFrequencyModulate` / `SpinnerNoBlink` / `SpinnerFadePlayfield`（`SpinnerNoBlink` 缺省 false），没有消费方。
- `OsuPlayfieldRenderer` 的转盘仍是写死比例的三张图：按逻辑名取用户的 `spinnerdisc` / `spinnerring` / `spinnerglow`，没有新式 / 旧式分支，没有 bonus、SPM 读数。
- 内置转盘的 Argon RPM 读数与「导入皮肤时不显示」的门（用 `getSkinTextureScale('spinnerdisc')` 判导入）在 `lane/17b`（tip `ef4693c4`，ahead 4 / behind 74）上，未并入集成分支。

**Desired behavior:**
先把集成分支最新提交并入再动：17b 要先并入（同改转盘渲染函数，RPM 读数与读数门只在 17b 分支上），18b、39j 在制分支也改皮肤层与逻辑名表，以集成分支最新为准。
1. **选择**（官方 `OsuLegacySkinTransformer` 的 SpinnerBody）：皮肤有 `spinner-background` 用旧式；没有它而有 `spinner-top` 用新式；两张都没有则官方落到 classic 默认皮肤的新式转盘，Version 不参与。classic 默认皮肤的贴图不是 MIT，本仓此时画内置转盘当替身，**不再把用户的 `spinner-*` 零件混进内置外观**（去掉内置路径按 `spinnerdisc` / `spinnerring` / `spinnerglow` 逻辑名取用户贴图的映射）。已知偏离：新式、旧式缺零件时官方从 classic 取、用户皮肤只带零件而没有 top / background 时官方也能看到这些零件，本仓不画。
2. **新式**（`LegacyNewStyleSpinner`）：glow（加色，着色 (3, 151, 255)，该值写在官方 `osu.Game.Rulesets.Osu/*.cs` 里，可抄）/ bottom / top / middle2 / middle 各层，整体缩放 `SPRITE_SCALE × (0.8 + Out(完成度) × 0.2)`；top 转速为 middle2 的一半（没有 middle2 贴图时 1:1），bottom 为 top 的 1/3；glow 透明度 = 完成度；fixedMiddle 由白渐变到红；Hit 后 glow 300 ms 淡出，bonus tick 命中时 glow 闪白 200 ms。approach circle 只在 `spinner-top` 来自用户皮肤时画（`SPRITE_SCALE × 1.86`）。
3. **旧式**（`LegacyOldStyleSpinner`）：`spinner-background`（着色取 `SpinnerBackground`，缺省 (100, 100, 100)）、`spinner-circle` 随旋转、`spinner-metre` 按完成度裁切（10 格，满高 `692 × SPRITE_SCALE`）、`spinner-approachcircle`。
4. **共用**（`LegacySpinner`）：`SPRITE_SCALE = 0.625`，位置常量在 stable 的 640×480 窗口坐标里（`SPINNER_Y_CENTRE = 45 − 16 + 219`），`spinner-spin` / `spinner-clear` 的位置、缩放与淡入淡出，`spinner-rpm` 底图。bonus 读数与 SPM 读数用皮肤分数字体（`LegacySpriteText(LegacyFont.Score)`，经 39e 已并入的字体层，不另写）：整圈数变化且当前 bonus 分大于 0 时更新；满额时 1.4 → 1.8（1000 ms Out）并 500 ms 淡出，否则 `SPRITE_SCALE × 2` → `× 1.28`（800 ms Out）并 800 ms 淡出；SPM 文本是 `Math.Truncate(spm)`。
5. **`SpinnerNoBlink`**：只影响旧式 metre 的格数。未声明即闪烁：完成度上限 99%，格数 = `floor(p/10)`，再以 `(p % 10)/10` 的概率多一格；声明 `SpinnerNoBlink: 1` 时只取十分位。
6. **`SpinnerFrequencyModulate`**：缺省真；为真时转盘音频率 = 0.5 + 完成度（不是转速），为假时不变调（频率 1）。皮肤声明接到 ruleset 的 `spinnerFrequencyModulate`，ruleset 改调 `spinningSampleFrequency`，公式只留一处。
7. **`SpinnerFadePlayfield`**：官方在 `pinned-b11b274d` 里只有解码与编码、没有消费方，本仓同样不消费。
8. **读数门**：内置转盘的 Argon RPM 读数跟着「画的是不是内置转盘」走：选了新式或旧式就不显示（旧版转盘有自己的 SPM 读数），两张都没有、画内置外观时显示。不再用 `getSkinTextureScale('spinnerdisc')` 判导入。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 `pinned-b11b274d` 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- `legacySpinnerKind(userHasTop, userHasBackground)`：渲染器按它选新式 / 旧式 / 内置。
- `OsuRuleset.spinnerFrequencyModulate`（setter）与 `spinningSampleFrequency(progress, modulate)`：皮肤开关经 setter 进入，频率只在一处算。
- 字体层 `layoutLegacyText` / `loadLegacyGlyphTexture`：bonus 与 SPM 读数的字形排版与贴图。
- 测试不新增接缝、不读渲染层内部节点（spec「Testing Decisions」：断言落在既有接缝的契约上）：各层的尺寸与位置读真实画布截图的像素，公式读上面纯函数的单测，转盘音频率读 ruleset 已有的循环音事件（`frequencyRatio`），画面结构靠视觉循环读图。

**Acceptance criteria:**
- [ ] 新式、旧式各一套自造 `.osk`（纯色 PNG、纯 ASCII 文件名）从真实入口导入后游玩到转盘：关键层的屏幕尺寸与位置（读真实画布截图的像素）等于由官方公式独立手算的常数（含盘心的真实渲染位置，不只是算出来）。
- [ ] 旧式 metre 随完成度裁切：两个完成度点上的裁切高度符合 `metreWindow` 的手算值（纯函数单测对照手算值，画面上读截图像素确认裁切边落在对应位置）。
- [ ] `SpinnerNoBlink` 两态：声明时同一完成度下格数恒为十分位；未声明时同一完成度多次采样会出现两个格数，完成度到 100% 后仍按 99% 计（格数在 9 与 10 之间跳）。
- [ ] `SpinnerFrequencyModulate`：未声明或为 1 时转盘音频率读数 = 0.5 + 完成度；声明为 0 时恒为 1（读 ruleset 发出的转盘循环音事件里的 `frequencyRatio`，不只读配置）。
- [ ] `SpinnerFadePlayfield` 开、关、不声明三态下，转盘期间游玩区透明度一致。
- [ ] 两张都没有（含「只带 `spinner-approachcircle`」的皮肤）时画内置转盘，且内置转盘的 Argon RPM 读数显示；选了新式或旧式时该读数不显示。
- [ ] 旧版转盘的 bonus 读数用自造分数字形渲染，两条时间线（满额 / 非满额）与 `SPRITE_SCALE` 缩放符合官方；SPM 读数为截断后的整数。
- [ ] 原先只导入 `spinner-approachcircle`、按 `300 × scale` 断言的 39d 转盘用例改写为带 `spinner-top` 的新式皮肤，断言 approach circle 按官方公式的尺寸且不裁切。
- [ ] 无导入皮肤的转盘行为与既有 osu 游玩用例一致；打开页面的用例收集 console error / pageerror 并断言为空；`npm run check` 退出 0。
- [ ] 按 spec「视觉验证不是自动化门禁」走至少三轮截图读图（新式、旧式各一），界面的活用 impeccable。

**Out of scope:**
- 转盘 RPM 与状态文字的内置（Argon）读数（故事 22）：归 17b。
- 内置转盘的 Argon 结构与完成态（盘、环弧、进度弧、刻度）与 Argon 的 bonus 读数（`bonusCounter`）：归 17f。
- 滑条球等逐帧动画轮播（故事 299）与 `skin.ini` 其余行为开关：归 39g。
- `SpinnerFadePlayfield` 的 playfield 淡出：官方没有消费方，不做。
- 把 classic 默认皮肤的官方贴图搬进来：不是 MIT，不可抄。

承接 DEBTS：D24、D156、D377、D407

- 2026-11-11 leader 关票：并入集成分支 `806730d1`。impl/39f 4ad50d33；leader 在合并树上 npm run check 退出 0；实现方 39f spec 10 passed（--gpu）、视觉三轮 24 张无改动。39d :442 跟随圈红归 17e 门禁修复（fix/gate-17e-w2，用例 pauseGameplay 的 visibility:hidden 让暂停菜单退出命中测试）。
