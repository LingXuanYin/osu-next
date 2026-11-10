# 39j：taiko 导入皮肤的鼓面、判定圈、轨道条、小节线与摇铃（追加票）

**Status:** done

**阻塞**：18e、18g（同改 `src/modes/taiko/TaikoPlayfieldRenderer.ts`，串行）。**性质**：功能 parity（玩家自备 `.osk` 是「原味出口」，见 `CLAUDE.md`「项目定位」）。**起因**：18e 第一段实现方「没做的」第 4 条，leader 2026-10-19 回源核实，DEBTS **D247**。

## 现象与官方（leader 已核，`pinned-b11b274d`）

- **本仓**：导入皮肤只接了打击音符（`taikohitcircle` 与 overlay、`taikobigcircle`）、鼓卷（`taiko-roll-middle`、`taiko-roll-end`）与摇铃的一张图（`src/skin/import/legacyNames.ts:58-79`）。鼓面、判定圈、轨道条、小节线导入皮肤后仍画内置外观。
- **官方** `TaikoLegacySkinTransformer.cs:121-167`：
  - 鼓面 `LegacyInputDrum`（门 `taiko-bar-left`，`:121-123`）；
  - 判定圈 `TaikoLegacyHitTarget`（门 `taikobigcircle`，`:146-148`）；
  - 轨道条 `TaikoLegacyPlayfieldBackgroundRight` / `Left`（门 `taiko-bar-right`，`:152-160`）；
  - 小节线 `LegacyBarLine`（门 `taiko-barline`，`:165-167`）；
  - 摇铃 `LegacySwell`（门 `spinner-circle`，`:140-142`）。
  - 这些组件用贴图自身尺寸，不走 `DEFAULT_SIZE`。

## 要做的

1. 开工时把上面五个组件逐个读全：贴图名、锚点、缩放、相对哪一层容器、缺图时怎么回落（官方的门是「有这张图才用旧版组件，否则回落 Argon」）。写成规则表，每行带 `file:line`。
2. `legacyNames.ts` 补映射，渲染器照表接；贴图尺寸规则复用 39d 的既有实现（先 grep，写明复用了哪个函数）。
3. 内置皮肤路径一个像素都不变（`39d-default-skin-unaffected` 的同类断言补 taiko 这几项）。

## 验收

1. 端到端：用自造的合成 `.osk`（纯色 PNG，纯 ASCII 命名，不用社区皮肤），每个组件「有图时画贴图、尺寸照官方」「缺图时回落内置」各一条；拔线必须红。
2. 视觉循环三轮（导入皮肤的 taiko 整屏、缺一部分贴图的皮肤）。
3. 回归：39d 两个 spec、`18c`、`18d`、`18e`、`gameplay-four-modes`；`npm run check` 退出 0。

档位 sonnet xhigh；开浏览器。关票时核销 D247。

## 交接（2026-10-28，leader，来自 18g 修复轮）

- 18g 把内置皮肤的摇铃中心圆照官方 Argon 重画了。导入皮肤的摇铃保留 18g 之前的画法：`taiko-swell` 经 `src/skin/import/legacyNames.ts:79` 映射到导入的 `spinner-osu`，渲染器预加载它（`TaikoPlayfieldRenderer.ts` 的 `getSkinTexture('taiko-swell')`），尺寸上限见 `src/modes/taiko/skinTextureBridge.ts:19`。
- 官方导入皮肤的摇铃是 `LegacySwell`，皮肤里有 `spinner-circle` 时才用它（`osu.Game.Rulesets.Taiko/Skinning/Legacy/TaikoLegacySkinTransformer.cs:140-144`），用的是 `spinner-*` 一组贴图。本票照它做时，连同上面的映射和预加载一起改；`tests/39d-taiko-legacy-texture-sizes.spec.ts` 那条摇铃用例跟着改。

## 第一阶段派发（2026-10-29，leader）

- 只读的规则表与设计，haiku max，不开浏览器，[brief](../lane-reports-2026-10-01/39j-evidence/seg1-brief.md)。工作树 `.claude/worktrees/39j`，分支 `lane/39j`，起于 `lane/21e` 的 `9f597fa6`（taiko 渲染器已含 18g 与 21e 1b-B1）。`TaikoPlayfieldRenderer.ts` 现在归 21e，本票写代码要等 21e 并进集成分支；先把规则表与设计做出来。
- 要实现方另做一张「组件覆盖表」：`TaikoLegacySkinTransformer.cs` 的每个 `case`、本仓接没接、归哪张票，找不到承接票的列出来，leader 登记。
- **小节线的依赖**：本仓现在不画小节线（`convert.ts` 生成了 `barLines`，没有渲染方），内置小节线在 18b。旧版小节线 `LegacyBarLine` 要依赖它，设计里写明本票能不能先做。

## 第一阶段审查（2026-10-29，leader）

实现方交了组件覆盖表、五个组件的规则表、本仓现状与设计（只读，没改 `src/`、`tests/`）。证据入库在 [`39j-evidence/seg1/`](../lane-reports-2026-10-01/39j-evidence/seg1/)。leader 回源核过：鼓面的位置表与按键动效（`LegacyInputDrum.cs:69-82`、`:138-150`）、判定圈的两张图与缩放（`TaikoLegacyHitTarget.cs:28-43`）、右条与 kiai 光（`TaikoLegacyPlayfieldBackgroundRight.cs:29-58`）、主 HUD 分支与判定文字隐藏（`TaikoLegacySkinTransformer.cs:37-103`）、`LegacyKiaiGlow.cs`、`LegacySwell.cs:24`、`:63`、`:90`、`:109`。

### 票面更正

1. 「这些组件用贴图自身尺寸」只对鼓面、判定圈、摇铃成立。右条铺满整个播放场（`RelativeSizeAxes = Both`，`TaikoLegacyPlayfieldBackgroundRight.cs:29-34`），贴图只决定图案；小节线高 0.88 倍播放场（`LegacyBarLine.cs:19-24`）。
2. 左侧轨道条的门是 `taiko-bar-right`，不是 `taiko-bar-left`（`TaikoLegacySkinTransformer.cs:158-161`）：有右条时左侧换成空。
3. 门满足、组件内部缺图时官方不回落，那一张就是空的（例如有 `taikobigcircle`、缺 `approachcircle`）。
4. **鼓面按键的淡出从按下后 100 ms 开始**，不是淡入结束后再等 100 ms：`.FadeTo(1, 80 × (1 − α), Out).Delay(100).FadeOut(50)` 里的 `Delay` 从这串变换的起点算（框架 `osu.Framework/Graphics/Transforms/TransformSequence.cs:387-391`，`Then` 才从末尾算，`:369-377`）。连按时新的淡入会替掉还没开始的淡出，替换规则开工时读框架 `Transformable` 同属性变换的处理，写进单测。设计笔记 §3.1 的写法要照这条改。

### 裁定

1. **D313 转给本票，放进 2a**。鼓面的位置分两支（`LegacyInputDrum.cs:69`，`Version >= 2.1`），没有 `skin.ini` 的皮肤官方是 2.7，本仓读成 1.0，不修鼓面就摆错。原承接方 39g 阻塞于 17c、39f，排得远。改在解码与导入这一层（39g 票面「范围追加 D313」的要求照旧）；`skin.ini` 里写 `Version: latest` 的也照官方解成最新版。消费方逐个列出：集成分支上是 catch 的接盘手新旧形（`src/modes/catch/CatchPlayfieldRenderer.ts:182-184`、`:1740`、`:2386`）；39h 的右列线（`LegacyStageBackground.cs:101`）在 `lane/39h` 上，39h 合并时照新默认值核。
2. **摇铃做，单列 2c**。显示位置照源码算出来落在播放场底缘附近（`LegacySwell.cs:24`、`:63`，源码注释写的是「按 4:3 分辨率大致居中」），2c 开工先读 `DrawableSwell` 的布局与 `osu.Game.Rulesets.Taiko.Tests/Skinning/TestSceneDrawableSwell.cs` 把位置定下来，再截图核。清除音 `spinner-osu`（`:109`）照本仓已有的 taiko 音效前缀（`src/audio/SamplePlayer.ts:705` 一带）接。剩余次数的数字用皮肤的分数字体（`:90`，`LegacyFont.Score`），归 39e（**D337**）；39e 没做之前不画这串数字。
3. **小节线的旧版外观转给 18b（D334）**。本仓没有小节线的渲染方，内置小节线在 18b；旧版外观跟着渲染方一起做。设计要点留在入库的 `notes-04-design.txt` §3.6，失败时的行为见 `notes-02-rules.txt` §J（官方小节线不在嵌套播放场里，失败不淡不掉，18b 开工时核）。本票关票时 D247 按「四个组件 + D334 转出」核销。
4. **kiai 光（右条的 `taiko-bar-right-glow`、`taiko-glow` 的 `LegacyKiaiGlow`）放 2d**。渲染器现在拿不到谱面的 kiai。17b（osu 的 KiaiFlash）、18b（taiko 的 kiai 三层）、本票都要同一个 kiai 通道，17b 第一阶段正在看这件事（`lane/17b` 的 `notes-06-local.txt` [K]）。通道建在哪、谁先建，审 17b 第一阶段时一并定，2d 照那时的裁定接。`TaikoRuleset.ts` 现在归 `lane/22e`，2a 不碰它。
5. **新登记、归本票**：
   - **D331** 卷轴 `taiko-slider` / `taiko-slider-fail`（`LegacyTaikoScroller.cs`，挂在 `DrawableTaikoRuleset.cs:68`）：放 2d；
   - **D332** `taiko-glow` 的 `LegacyKiaiGlow`（`TaikoLegacySkinTransformer.cs:209-213`，挂在 `TaikoPlayfield.cs:106`；kiai 中每次命中放大到 0.95 再 80 ms 收回，`LegacyKiaiGlow.cs`）：放 2d；
   - **D333** 导入皮肤的鼓卷 tick `sliderscorepoint`（`TaikoLegacySkinTransformer.cs:137-138`；D246 只做了内置的 tick）：放 2b。
6. **新登记、归别的票**：
   - **D334** 小节线的旧版外观 → 18b（上面第 3 条）；
   - **D335** 导入皮肤的命中爆炸（`taiko-hit0` / `taiko-hit100` / `taiko-hit300` 与强击的 `k` 图，`LegacyHitExplosion.cs`，`TaikoLegacySkinTransformer.cs:171-190`），以及皮肤有 `taiko-hit300` 时 kiai 爆炸换成空（`:192-198`）、判定文字整个隐藏（`:96-103`）→ 18b（命中爆炸本来在 18b，票面没写旧版这一支）；
   - **D336** taiko 的主 HUD 旧版分支（`TaikoLegacySkinTransformer.cs:37-94`：有 `taikohitcircle` 或 `taiko-bar-left` 时换成旧版连击数，改排行榜与观众名单的位置）→ 39i；
   - **D337** 摇铃剩余次数用皮肤分数字体（`LegacySwell.cs:90`）→ 39e。
   - 吉祥物不登记：决策地图 `restart-2026-09/decision-sheet.md` Q21 裁定不做，DEBTS 表头说永久不做的不进表。
7. **分段**：
   - **2a**（不开浏览器，现在就能做，不碰渲染器）：D313；`legacyNames.ts` 的 taiko 映射（鼓面、判定圈、`approachcircle` 用新的 taiko 逻辑名、左右条与右条光、摇铃四张、卷轴两张、`taiko-glow`、`sliderscorepoint`）；`skinTextureBridge.ts` 的显示上限（这些都不裁，官方都没有 `WithMaximumSize`）；新的纯函数模块与单测（鼓面位置表两支、镜像、按键透明度曲线、判定圈缩放、右条几何）。
   - **2b**（开浏览器，21e 并进集成分支之后）：渲染器接鼓面、判定圈、左右条、导入的鼓卷 tick；内置外观的像素基线先截、改完再比；端到端每个组件有图、缺图各一条，拔线；视觉循环三轮；回归加 catch 的皮肤 spec（D313）。
   - **2c**（开浏览器）：摇铃。
   - **2d**（开浏览器，kiai 通道定下之后）：右条光、`LegacyKiaiGlow`、卷轴。
8. `legacyNames.ts` 在 `lane/39h` 上也改了（mania 那一段），本票只动 taiko 那一段，两边合并时不冲突；39h 先并入的话，2a 起点跟着换。

## 2a 派发（2026-10-29，leader）

- 不开浏览器，haiku max，[brief](../lane-reports-2026-10-01/39j-evidence/seg2a-brief.md)。工作树 `.claude/worktrees/39j`，起点 `lane/39j` = `9f597fa6`。
- 内容：D313（没有 `skin.ini` 时版本号取最新版，改在导入层，列出全部消费方与 2b 的回归清单）；`legacyNames.ts` taiko 段的映射；`skinTextureBridge.ts` 的显示上限；新的纯函数模块 `src/modes/taiko/legacyPlayfield.ts`（鼓面位置表两支、镜像、按键透明度曲线、判定圈缩放、右条几何）与单测；单测层面的拔线三根。
- 查过各道的三点 diff：`loadOsk.ts`、`skinTextureBridge.ts` 没有别的道在改；`legacyNames.ts` 只有 `lane/39h` 改 mania 那一段。

## kiai 通道定下（2026-10-29，leader，审 17b 第一阶段）

- 拍点与 kiai 复用 `src/shell/beatSync.ts`。官方 `BeatSyncedContainer` 的语义（提前量、`OnNewBeat` 在哪一拍触发、取哪个时刻的 effect 点）由 17b S1 补进 `beatSync.ts`，配单测，taiko 这边直接用。
- 谱面控制点由各 ruleset 只读暴露：osu 由 17b S1 加；`TaikoRuleset.ts` 由 18b、39j 里先动它的那张加，另一张复用。
- 见 `rebuild/issues/17b-osu-play-feedback-visual.md`「第一阶段审查」裁定 5。

## 2a 审查（2026-10-29，leader）

实现方交了 2a，接受。提交为 `lane/39j` `4a7d3026`，证据在该工作树 `.tmp/39j/evidence/seg2a/`，2b 收尾时入库。
- leader 逐文件复跑：`loadOsk.test.mts` 11/11、`legacyPlayfield.test.mts` 17/17、`LegacySkinLayer.test.mts` 24/24。
- 实现方报的检查链 4407 条全过。

1. **D313**：包里没有 `skin.ini` 条目时，用 `Version: latest` 的既有解析得到 2.7。文件在、解不出来时按「在、内容为空」处理，得 1.0。官方 `osu.Game/Skinning/Skin.cs:108-117`、`osu.Game/Skinning/LegacySkinDecoder.cs:69-70`（brief 里把后者写成 `Beatmaps/Formats/`，写错了）。
2. **按键透明度曲线**，leader 照框架源码手算了两组：
   - 在 0、50 两次按下：在 50 处 α = Out(0.625) = 0.859375；第二次淡入 11.25 ms；第一串的淡出被删；α(175) = 0.5。
   - 在 0、120 两次按下：在 120 处 α = 0.6；第二次淡入 32 ms；α(136) = 0.6 + 0.4 × Out(0.5) = 0.9。
   两组都与单测期望值一致。单测测的是模型，不是 Pixi 逐帧采样；2b 端到端时容差留一帧。
3. **消费方**：只有 catch 的接盘手新旧形与残影两处（`lane/39j` 上 `CatchPlayfieldRenderer.ts:1930-1931`、`:2576-2614`，brief 给的行号是集成分支上的）。现有 catch 夹具都带 `skin.ini`，预计不变。没有一条 spec 走「没有 `skin.ini` → 版本消费方」。**2b 补两条**：
   - catch：没有 `skin.ini`，同时有 `fruit-ryuuta` 与 `fruit-catcher-idle`，应取新形；
   - taiko 鼓面：没有 `skin.ini`，应走 2.1 以上那一支。
4. 拔线三根都红：没有 `skin.ini` 退回 1.0；位置表两支对调；按键淡出改从淡入结束后算。
5. **新查出、登记 D339**：谱面自带的 `skin.ini` 没写 `Version` 时，谱面层把 1.0 报上来。谱面皮肤开着时，`ComposedSkin.getConfig`（`src/skin/import/ComposedSkin.ts:139-142`）先问谱面层，盖掉了玩家皮肤的版本。官方谱面皮肤对 `Version` 一律不答（`osu.Game/Skinning/LegacyBeatmapSkin.cs:71-87`），落到玩家皮肤。`LegacySkinLayer.ts` 头注释已经写了官方这条特判，代码没跟上。同属版本号语义，归本票，2a 修复轮做（不开浏览器）。
- 2a 修复轮派出（不开浏览器，haiku max，[brief](../lane-reports-2026-10-01/39j-evidence/seg2a-fix1-brief.md)）：谱面自带皮肤层不答 `Version`（D339）。

## 2a 修复轮审查（2026-10-29，leader）

- 接受，提交为 `lane/39j` `4f3a7b1a`。`LegacySkinLayer` 加选项 `allowVersionLookups`（默认真），`buildBeatmapSkinLayer` 传假，照官方 `LegacyBeatmapSkin.cs:71-87`。
- 单测：谱面层写了 `Version: 2.0`、没写 `Version` 都不答；叠上玩家皮肤 2.7 之后合成出 2.7；`HyperDash` 照常从谱面层取。拔线：不传这个选项，4 条红。
- leader 逐文件复跑：`beatmapSkinLayer.test.mts` 9/9、`LegacySkinLayer.test.mts` 25/25、`loadOsk.test.mts` 11/11；检查链 4412 条全过（实现方报）。
- D339 在本道上修好，关票并入时核销。

## 范围追加（2026-10-29，leader，DEBTS D342）

- 旧版皮肤的音符圈有 kiai 闪：`osu.Game.Rulesets.Taiko/Skinning/Legacy/LegacyCirclePiece.cs:64` 的底层是 `LegacyKiaiFlashingDrawable`，kiai 拍上闪一下。18b 第一阶段查出（`lane-reports-2026-10-01/18b-evidence/seg1/notes-02-barline-kiai.txt` §8）。
- 放进 2d，与右条光、`LegacyKiaiGlow` 用同一个 kiai 通道。拍用 `beatSync.ts` 的 `latestTriggeredBeat`；控制点用 18b 段 A 加在 `TaikoRuleset.ts` 的只读访问器（18b「第一阶段审查」裁定 11）。

## 补充（2026-10-30，leader，25e 第一阶段审查）

- 旧版鼓面的按下动画接 25e 的按下入口（渲染器的 `flashDrum` 那一路），不另接键盘。这样看回放、自动游玩时旧版鼓面也会动，与官方一致（`LegacyInputDrum.cs:130-153` 是 `IKeyBindingHandler`，回放的按下照样收到）。

## 2b brief（2026-10-30，leader）

[brief](../lane-reports-2026-10-01/39j-evidence/seg2b-brief.md) 已写好，端口块 **42700**，档位照票面 sonnet xhigh。

- 先在未改动的代码上截内置外观的像素基线。
- 再接鼓面、判定圈、左右条、导入的鼓卷 tick（D333）。鼓面的按下接 `flashDrum` 那一路（「补充」一节）。
- 端到端：每个组件有图、缺图各一条；D313 两条（2a 审查第 3 条）；每条一根拔线。
- 视觉循环三轮；回归。
- 摇铃（2c）与 kiai 相关的（2d）不在本段。
- 派发前 leader 用 `git worktree add .claude/worktrees/39j lane/39j` 重建工作树，再把集成分支并进来。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · enhancement
**依据**：故事 43、44（鼓面与象限随敲击即亮）、45（轨道上的竖直小节线，其旧版外观转给 18b）、Q2 (c)（皮肤逐元素覆盖、未配置即回落）、Q19（taiko 命中特效照官方；摇铃剩余次数取连续环形、不做数字倒计时）；玩家自备 `.osk` 是观感 parity 的原味出口。核过官方 `TaikoLegacySkinTransformer` 的组件门、`LegacyInputDrum`、`TaikoLegacyHitTarget`、`TaikoLegacyPlayfieldBackgroundRight`、`LegacyKiaiGlow`、`LegacySwell`，票面的门与更正都成立。
**改判（leader）**：`LegacySwell` 的剩余次数数字（D337）要做。Q19 的「不做数字倒计时」只管内置外观（原文写明官方数字倒计时只存在于 Legacy 皮肤、要该皮肤自带 `spinner-circle` 才生效，「与本项目自绘的现代默认皮肤不同源」）；Q2 (c) 要求导入皮肤做满三层，Q38 把 stable 观感交给 `.osk` 导入出口；官方 `LegacySwell` 用皮肤的 Score 字体画 `remainingHitsText`（`LegacySwell.cs:90`）。数字的字体由 39e 提供，本票画 `LegacySwell` 时用它。与此矛盾的 Out of scope 一条已删。
**复审补充**：
- 官方 `LegacyTextureLoaderStore`（`LegacySkin.cs:62`，用户皮肤与谱面自带皮肤的纹理载入都经它）对 `taiko-bar-right`、`taikobigcircle`、`taikohitcircle`、`taikohitcircleoverlay` 载入时做 BT.601 灰阶，本票照做。
- 卷轴（D331）补全官方行为：只在谱面故事板非 Overlay 层里不同贴图路径少于 10 个时才挂（`DrawableTaikoRuleset.cs:61-66`）；挂在帧稳定组件下，用游玩时钟的帧时间滚动（`LegacyTaikoScroller.cs` 的 `Update`）。

## Agent Brief

**Category:** enhancement
**Summary:** taiko 导入旧版皮肤时，鼓面、判定圈、左右轨道条、导入鼓卷的 tick、摇铃（含剩余次数数字）、卷轴与 kiai 光照官方的旧版组件画，导入的音符圈与轨道条贴图按官方载入时转灰阶；门照官方，缺图的回落用内置外观代替官方的 classic 层（已知偏离，见 Desired behavior 开头），内置外观一个像素不变。

**Current behavior:**
- 集成分支上 taiko 导入皮肤只接了打击音符（`taikohitcircle` 与 overlay、`taikobigcircle`）、鼓卷（`taiko-roll-middle`、`taiko-roll-end`）和摇铃的一张图（`taiko-swell` 映射到 `spinner-osu`）；其余旧版组件的映射与消费都为零。导入皮肤的贴图载入时不做灰阶转换。没有 `skin.ini` 的 `.osk`，`Version` 读成 1.0（官方为最新版 2.7）；谱面自带 `skin.ini` 没写 `Version` 时，谱面层报出的 1.0 盖掉玩家皮肤的版本。
- `lane/39j`（tip `4f3a7b1a`）未并入集成分支，内容：
  - `4a7d3026`：没有 `skin.ini` 条目时 `Version` 取 2.7（`skin.ini` 在但内容空 / 解不出仍为 1.0）；逻辑名表补 14 个 taiko 旧版组件名；皮肤贴图桥的显示上限调整；纯函数集 `legacyPlayfield`（鼓面位置表两支、镜像、按键透明度曲线、判定圈缩放、右条几何）及单测；
  - `4f3a7b1a`：`LegacySkinLayer` 加选项 `allowVersionLookups`，谱面自带皮肤层对 `Version` 不作答（照官方 `LegacyBeatmapSkin`）。
  - 这两个提交没有渲染器调用方。

**Desired behavior:**
导入旧版皮肤时，下列组件的门（皮肤里有哪张图，才用旧版组件）照官方。lane 上已有的 `Version` 语义与 `legacyPlayfield` 数值是本票的起点，渲染在它之上做。**回落是已知偏离，不是照官方**：
- 官方：导入的 `.osk` 是旧版皮肤，`SkinManager.AllSources` 在它后面追加 classic 默认皮肤层，旧版组件取贴图走整条皮肤链。所以门不满足时，用户皮肤层不答，classic 层照样答出同一个旧版组件（classic 有 `taiko-bar-left`、`taiko-bar-right`、`taikobigcircle`、`taiko-slider`、`taiko-glow` 等整套），不会落到内置的 Argon 外观；门满足而组件内部缺图时（例如有 `taikobigcircle`、缺 `approachcircle`），那一张取 classic 的。
- 本仓：classic 的贴图不是 MIT，不可抄（`CLAUDE.md`「素材版权边界」），用内置外观当 classic 层的替身，取舍同 39f 裁定 4、39k：门不满足时，整个组件画内置外观；门满足而内部缺图时，那一张回落到内置外观里对应的那一张，内置外观里没有对应零件的就不画。
- 本票「第一阶段审查」票面更正 3（「门满足、组件内部缺图时官方不回落，那一张就是空的」）不成立，作废，以上面两条为准。验收不能把「那一张为空」当官方行为来断言。

各组件：
0. **载入时的灰阶**（官方 `LegacyTextureLoaderStore`）：贴图名等于 `taiko-bar-right`、`taikobigcircle`、`taikohitcircle`、`taikohitcircleoverlay`（不分大小写，含带 `@2x` 的同名）时，载入时按 BT.601 转灰阶：灰度 = 0.299 R + 0.587 G + 0.114 B，R、G、B 取同一个灰度值，透明度不变。
   - 覆盖这四张，含 18e 已接的音符圈（`taikohitcircle`、`taikohitcircleoverlay`、`taikobigcircle`）与本票的右条；用户皮肤层与谱面自带皮肤层都转，其余贴图不转。
   - 官方按名字相等比较，名单就这四个名字：带帧序号的名字（如 `taikohitcircleoverlay-0`）不命中，强音符的 `taikobigcircleoverlay` 也不在名单里，都不转换。
1. **鼓面** `LegacyInputDrum`（门 `taiko-bar-left`）：左右半鼓照官方位置表，`Version >= 2.1` 与否走两支（`LegacyInputDrum` 的构造里按 `Version` 分支）；`taiko-drum-inner` / `taiko-drum-outer` 按键象限随敲击即亮，淡入 80 ms × (1 − 当前透明度)，从按下后 100 ms 起淡出 50 ms（`Delay` 从这串变换的起点算，不是淡入结束后再等），连按时新淡入替掉还没开始的淡出；不论命中与否都亮，回放与自动游玩时同样亮，按下态与内置鼓面走同一个入口（渲染器已有的 `flashDrum` 路径）。
2. **判定圈** `TaikoLegacyHitTarget`（门 `taikobigcircle`）：`approachcircle`（缩放 0.83，透明度 0.47）与 `taikobigcircle`（缩放 0.8，透明度 0.22）两张。
3. **轨道条**：`TaikoLegacyPlayfieldBackgroundRight`（门 `taiko-bar-right`）铺满播放场，贴图只决定图案；左侧条的门同样是 `taiko-bar-right`，有右条时左侧换成空。
4. **鼓卷 tick**：导入皮肤的 `sliderscorepoint`（官方无门，D333）。
5. **摇铃** `LegacySwell`（门 `spinner-circle`）：`spinner-warning`（缺图时缩放 0.18）、`spinner-circle`、`spinner-approachcircle`、完成时的 `spinner-osu` 与清除音。
   - **清除音**：官方是普通 `SampleInfo("spinner-osu")`（`LegacySwell.cs:109`），不是 `HitSampleInfo`，所以 taiko 转换器的音效前缀不作用于它（`TaikoLegacySkinTransformer.GetSample` 只对 `HitSampleInfo` 套 `LegacyTaikoSampleInfo`，`:241-246`）：按名字 `spinner-osu` 沿皮肤链取样本，不加 taiko 前缀。本票「第一阶段审查」第 2 条里「清除音照本仓已有的 taiko 音效前缀接」不成立，作废，以此条为准。
   - **位置**（官方 `LegacySwell`；单位与下面 130 单位同一坐标系）：摇铃主体容器（里面是 `spinner-circle`、`spinner-approachcircle` 与剩余次数数字）的中心在摇铃中心偏移 (250, 100) 处（`swell_display_position`，`LegacySwell.cs:24`、`:59-64`）；`spinner-warning` 在摇铃中心（`:52-58`；从 `StartTime` 起 200 ms 移到 (250, 100)、放大到 3、淡出，`:155-157`）；完成图 `spinner-osu` 在同一个偏移容器内，起点 Y = −40、Alpha 0（`:99-106`），只在命中时播（`:171`）：判定时刻瞬间显示（Alpha 直接到 1），240 ms `Out` 上移 144（90 × 768/480，`:23`）到 Y = −184，同时缩放 0.4 → 1（240 ms `Out`）；360 ms 后 300 ms 淡出（`:179-185`）。验收按这些值与这条时间线核；「第一阶段审查」第 2 条里「读 `DrawableSwell` 布局与 TestScene 定位置、再截图核」不再采用。
   - **剩余次数数字要画**（官方 `remainingHitsText`，D337），用 39e 提供的皮肤分数字体：在摇铃主体里、中心下方 130 单位处居中；文字 = 所需次数 − 已打次数（摇铃出现时 = 所需次数）；缩放目标 = 1.6 − 0.6 × 剩余 / 所需，每帧按 `DampContinuously(…, 17.5)` 逼近；随摇铃主体淡入（`StartTime` 起 200 ms）与淡出（判定时刻起 300 ms，OutQuad）。
   - 缺个别字形的回落、整套缺 `-0` 时不画这串数字（已知偏离，官方此时由 classic 层的 `score-N` 画出），按 39e。
6. **卷轴**（门 `taiko-slider`，D331）：`LegacyTaikoScroller`，铺在播放场最底层。
   - 挂载条件（官方 `DrawableTaikoRuleset`）：只在谱面故事板里非 Overlay 层的 `StoryboardSprite`（含动画元素）按贴图路径去重后少于 10 个时才挂；10 个及以上不挂，没有故事板按 0 个算、照挂。
   - 铺满：卷轴带宽度铺满游玩区，高度从游玩区顶边到播放场顶边再往下 1/20 播放场高度处（官方 `DrawableTaikoRuleset.UpdateAfterChildren`）；贴图按这个高度等比缩放，沿横向首尾相接，总宽度至少是卷轴带宽度的两倍；滚出一端时整串平移补位，任何时刻都铺满、没有缝。
   - 持续滚动：每帧整串向左移 `帧时间(ms) × 0.1`（官方 `Clock.ElapsedFrameTime × 0.1`），与谱面速度和判定无关。帧时间取帧稳定的游玩时钟（官方挂在 `FrameStableComponents`）：暂停时不动，变速（DT / HT 等）时随游玩时钟的倍速同比变化，回退 / 回放使帧时间为负时反向滚动。
   - 切换：看最近一次**影响连击**的判定，命中（或还没有判定）画 `taiko-slider`，未命中画 `taiko-slider-fail`；不影响连击的判定（鼓卷 tick 等）不参与切换、不改变当前状态。从通过到失败，失败图 200 ms 淡入，通过图延迟 200 ms 后消失；从失败回到通过，通过图立即显示，失败图 200 ms 淡出。
7. **kiai**：右条的 `taiko-bar-right-glow`（kiai 中 200 ms 线性淡入、出 kiai 后 200 ms 线性淡出）；`taiko-glow` 的 `LegacyKiaiGlow`（门 `taiko-glow`，D332：kiai 中 100 ms 淡入、出 kiai 600 ms 淡出，kiai 中每次命中放大到 0.95 再 80 ms 收回，着色 (255, 228, 0)）；旧版音符圈的 kiai 闪（`LegacyCirclePiece` 底层的 `LegacyKiaiFlashingDrawable`，D342）。kiai 区间与拍点取自谱面的控制点，语义同 18b 的 taiko kiai 层（官方 `BeatSyncedContainer`）。
8. **`Version` 语义**：没有 `skin.ini` 的皮肤取 2.7；谱面皮肤对 `Version` 不作答（D313、D339，已在 lane 上）。消费方（catch 的接盘手新旧形、本票的鼓面）要被端到端覆盖。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 `pinned-b11b274d` 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- 这些旧版贴图都不按最大尺寸裁切（官方对它们没有 `WithMaximumSize`）。
- lane 上 `legacyPlayfield` 的数值（鼓面位置表、按键透明度曲线、判定圈缩放、右条几何）是验收的期望值来源，渲染结果与它一致。
- 导入皮肤的摇铃用整组 `spinner-*`（`spinner-warning`、`spinner-circle`、`spinner-approachcircle`、`spinner-osu`），不再只用 `spinner-osu` 一张；39d 建的 taiko 旧版贴图尺寸用例里既有的摇铃用例更新到新行为。

**Acceptance criteria:**
- [ ] 用自造合成 `.osk`（纯色 PNG，纯 ASCII 命名，不用社区皮肤），上列每个组件各一条「有图时画贴图、尺寸与位置照官方」「缺图时回落内置」端到端用例（含门满足而内部缺图时，该张回落内置外观对应的那一张、内置没有对应零件的不画；这是已知偏离，官方此时取 classic 的贴图，不要断言「为空」）。
- [ ] 灰阶，单测对照官方公式：`(255, 0, 0)`、`(0, 255, 0)`、`(0, 0, 255)` 载入后分别得到灰度 76、150、29（容差 ±1），透明度不变；`taikohitcircle`、`taikohitcircle@2x`、大小写不同的同名、`taiko-bar-right`、`taikobigcircle`、`taikohitcircleoverlay` 都转，`taikohitcircleoverlay-0`、`taikobigcircleoverlay`、`taiko-roll-middle` 等其它名字不转。
- [ ] 灰阶端到端：导入带彩色 `taikohitcircle` 的 `.osk`，音符圈底图渲染出的像素是 don / kat 着色乘灰度，色相取自着色，不混入贴图原本的彩色；彩色的 `taiko-bar-right`（右条不着色）渲染出来是灰色（R = G = B），不是贴图原本的彩色。
- [ ] 摇铃剩余次数数字：导入带 `spinner-circle` 与自造数字图集（可区分的纯色字形）的 `.osk`，打摇铃，数字的像素来自皮肤字形，随每次命中递减，缩放向 `1.6 − 0.6 × 剩余 / 所需` 逼近，随摇铃主体淡入淡出；缺分数字体时不画数字（已知偏离，用例说明里写明）；拔线必须红。
- [ ] 摇铃位置与清除音：摇铃主体容器中心 = 摇铃中心 + (250, 100)，`spinner-warning` 开局在摇铃中心，完成图按官方时间线核：命中时从该容器内 Y = −40、Alpha 0 起，判定时刻瞬间显示，240 ms `Out` 上移到 Y = −184、同时缩放 0.4 → 1，360 ms 后 300 ms 淡出（在时间线上取起点、240 ms 中段、240 ms 终点、660 ms 之后几个采样点，读真实画布截图的像素，期望值由官方常量手算；不再要求截图读到 −40，那只是起点，且起点 Alpha 为 0）；清除音按名字 `spinner-osu` 取、不带 taiko 前缀（读样本查找用的名字）。
- [ ] 卷轴的单测，期望值取官方公式的字面结果：帧时间 dt 后偏移量为 `dt × 0.1`；dt = 0（暂停）不动，dt 为负时反向，倍速 1.5 时同样的真实时间位移为 1 倍速的 1.5 倍；拼接宽度始终 ≥ 卷轴带宽度的两倍、平移补位前后无缝；判定序列里 tick 类（不影响连击）不改变通过 / 失败状态，Miss 之后切到失败，再命中一次切回通过；两张图的淡入淡出时长为 200 ms。
- [ ] 卷轴挂载条件的单测：非 Overlay 层里不同贴图路径（重复路径只算一个，动画元素计入）9 个时挂、10 个时不挂；Overlay 层的元素不计入；没有故事板时挂。
- [ ] 卷轴的端到端：用带 `taiko-slider` 与 `taiko-slider-fail` 的合成 `.osk` 游玩，开局与几秒后的两张截图里图案横向位移；暂停期间图案不再位移，继续后恢复；故意漏一个音符后画面换成失败图；谱面带 10 个不同贴图路径的非 Overlay 故事板精灵时不画卷轴。
- [ ] 没有 `skin.ini` 的 `.osk`：taiko 鼓面走 `Version >= 2.1` 那一支；catch 同时有 `fruit-ryuuta` 与 `fruit-catcher-idle` 时取新形接盘手。
- [ ] 谱面自带的 `skin.ini` 写 `Version: 2.0` 或没写 `Version` 时，合成出的 `Version` 仍是玩家皮肤的值。
- [ ] 鼓面按键透明度：在 0 ms 与 50 ms 两次按下，50 ms 处 α = Out(0.625) = 0.859375，第二次淡入 11.25 ms，α(175 ms) = 0.5；在 0 ms 与 120 ms 两次按下，120 ms 处 α = 0.6，第二次淡入 32 ms，α(136 ms) = 0.9（容差一帧）。
- [ ] 回放 / 自动游玩下旧版鼓面同样随按键亮起。
- [ ] kiai：进出 kiai 时右条光、`LegacyKiaiGlow` 的淡入淡出时长符合上面数值；kiai 中命中放大 0.95 再收回；旧版音符圈在 kiai 拍上闪。
- [ ] 未导入皮肤时 taiko 内置外观与现状逐像素一致（补上 taiko 这几项的内置外观不变断言）。
- [ ] 打开页面的用例收集 console error / pageerror 并断言为空；`npm run check` 退出 0。
- [ ] 按 spec「视觉验证不是自动化门禁」走至少三轮截图读图（导入皮肤的 taiko 整屏、缺一部分贴图的皮肤）。

**Out of scope:**
- 小节线的旧版外观（`LegacyBarLine`，D334）：本仓没有小节线渲染方，归 18b。
- 导入皮肤的命中爆炸、判定文字隐藏（D335）、鼓卷飞出的小音符（D341）：归 18b。
- taiko 主 HUD 的旧版分支（D336）：归 39i。
- 摇铃剩余次数数字所用的字体层（字形查找、回落、字距）：归 39e，本票只负责把它画进 `LegacySwell`。内置摇铃的连续环形（Q19）不变。
- 吉祥物：Q21 裁定不做。
- 把 classic 默认皮肤的官方贴图搬进来：不是 MIT，不可抄。

注：界面的活用 impeccable（所有者规则）

承接 DEBTS：D247、D313、D331、D332、D333、D337（挂载与端到端；数字由 39e 提供）、D339、D342

- 2026-11-10 leader 关票：并入集成分支 `f17b098a`。验收过（一项搁置）：旧版鼓面、判定圈、左右条、鼓卷 tick、摇铃整组与剩余次数、卷轴、kiai 光与音符圈 kiai 闪，有图与缺图各一条；灰阶；鼓面按键透明度；Version 与 D313 / D339；未导入皮肤时内置外观逐像素不变（12 帧对基线 0 差异）；本票 spec 12/12，两个 39d spec 14/14；视觉三轮；npm run check 6062/6062。搁置：回放与自动游玩下旧版鼓面随按键亮起，等 25e 段 1（渲染器订阅 ruleset 按下通知），旧版鼓面已走 flashDrum，25e 接线时补一条回放用例。
