# 39j：taiko 导入皮肤的鼓面、判定圈、轨道条、小节线与摇铃（追加票）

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

实现方交了 2a，接受。提交为 `lane/39j` `d1f145c5`，证据在该工作树 `.tmp/39j/evidence/seg2a/`，2b 收尾时入库。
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

- 接受，提交为 `lane/39j` `08b2ccf1`。`LegacySkinLayer` 加选项 `allowVersionLookups`（默认真），`buildBeatmapSkinLayer` 传假，照官方 `LegacyBeatmapSkin.cs:71-87`。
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
