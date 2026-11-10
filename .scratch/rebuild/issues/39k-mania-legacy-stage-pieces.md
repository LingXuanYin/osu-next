# 39k：mania 旧版皮肤剩下的舞台组件：列光、舞台边，与谱面皮肤的回落（追加票）

**Status:** done

**阻塞**：**39h**（同改 `src/modes/mania/ManiaPlayfieldRenderer.ts`；39h 入库后它的列背景层、逐列贴图与只读钩子是本票的起点）。**性质**：功能补漏与观感 parity。**起因**：2026-10-28 leader 审 39h 第一阶段，DEBTS **D311**、**D312**。

## 现象

- **官方**（`pinned-b11b274d`）：旧版皮肤下，`osu.Game.Rulesets.Mania/Skinning/Legacy/ManiaLegacySkinTransformer.cs:142-188` 按组件给出旧版的绘制。其中两样本仓没有：
  - **列光**：`LegacyColumnBackground.cs:30-104`。
    - 每列一张 `LightImage`（缺省 `mania-stage-light`），颜色取 `ColourLight{N}`（`osu.Game/Skinning/LegacySkin.cs:181-183`，缺省白），离底部 `LightPosition`，动画帧率 `LightFramePerSecond`。
    - 按下该列时立刻显示；松开后 250 ms 淡出，同时纵向收到 0。
    - 向上滚动时整块翻转。
  - **舞台边**：`LegacyStageBackground.cs:33-50`、`:66-75`。舞台左右各一张贴图（`LeftStageImage` / `RightStageImage`，缺省 `mania-stage-left` / `mania-stage-right`），纵向拉伸到舞台高。
  - **谱面皮肤的回落**：`osu.Game/Skinning/BeatmapSkinProvidingContainer.cs:51-65`。用户皮肤不是旧版、谱面又带了旧版资源时，在谱面皮肤后面插一层 classic 默认皮肤。于是 mania 用旧版组件，贴图先取谱面的，配置用缺省值（谱面不答 mania 配置）。
- **本仓**：
  - 39h 做了列背景（底色与列线）、逐列的音符、长条与按键，列光和舞台边没有。
  - 谱面自带的 mania 贴图，在没导入 `.osk` 时不显示。39h 之前它被当成全列的音符，39h 删掉了那条映射。
- 故事 135 点名的 `ColourLight-N` 只有列光一个消费方，随本票交付。

## 要建什么

1. **第一阶段只读设计**：
   - 规则表：`ManiaLegacySkinTransformer.cs` 给出的每个旧版组件。逐个写出读哪些配置、画什么、动效时序；本仓有没有、差在哪。列光与舞台边之外的组件（打击光、舞台前景、小节线等）也列进去，leader 据此裁定做不做、归哪张票。
   - 缺图时怎么办：官方回落到 classic 默认皮肤的同名资源，那些资源不是 MIT，不能抄。本仓的选择是不画，或者自绘无彩色的替身。规则表逐个写出两种做法的观感差异，由 leader 裁定。
   - 谱面皮肤回落的判据：本仓对应官方 `IsProvidingLegacyResources` 的是什么，「谱面皮肤」开关怎么接。
2. **实现**：列光与舞台边，其余按第一阶段的裁定；谱面皮肤的回落照官方。

## 验收

1. 规则表逐条带出处。
2. 端到端从真实入口（设置页导入自造 `.osk`，选歌页导入自造的 mania 谱，开局），每条拔线必须红：
   - 按下某列：列光以该列的 `ColourLight{N}` 显示在 `LightPosition`；松开后 250 ms 内淡出并纵向收起。读像素，或读只读钩子。
   - 舞台两侧是皮肤的舞台边贴图，纵向铺满舞台高。
   - 没导入 `.osk`、谱面自带 mania 贴图：照官方回落显示。
3. 视觉循环 ≥ 3 轮：按下与松开的列光、舞台边、谱面皮肤回落。
4. 回归：39b、39c、39d、39h 的 spec；`npm run check` 退出 0。

## 范围追加（2026-10-29，leader，DEBTS D349）

- **旧版皮肤的打击光与长条光**：
  - 官方命中时显示 `lightingN`（`osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyHitExplosion.cs`）；
  - 按住长条时显示 `lightingL`（`LegacyBodyPiece.cs:56-59`、`:129-137`：淡入 80、淡出 120，帧长 max(1000/60, 170/帧数)）；
  - 上行时跟着翻转（`LegacyHitExplosion.cs:60-64`）。
  - 本仓 mania 没有任何打击爆点。
- 贴图名只能经皮肤查找取用，不抄进内置素材（`CLAUDE.md`「素材版权边界」）。
- 方向的写法照 20b（第一阶段审查裁定 4）。内置路径的 Argon 爆点不归本票，归 20j。
- 验收：导入带 `lightingN`、`lightingL` 的皮肤，命中与按住各读一次动画帧与透明度；上行、下行各一遍；拔线各一根。关票时核销 D349。

## 范围追加（2026-10-29，leader，DEBTS D351）

- 导入旧版皮肤时，舞台的上下留白照官方取皮肤的 `StagePaddingTop`、`StagePaddingBottom`，没有就是 0（`osu.Game.Rulesets.Mania/UI/Stage.cs:176-183`）。本仓现在内置与导入共用 `STAGE_TOP_MARGIN = 60`（`ManiaPlayfieldRenderer.ts:38`、`:122`）。
- 只改导入皮肤的路径；内置路径的几何归 20j（D348）。
- 验收：导入不带留白的旧版皮肤，读音符路径的起点与长度，与官方一致；滚动速度 8 时音符每毫秒下落的像素与官方相同（时间跨度的公式见 20b「A 段审查」）。

## 补充（2026-10-30，leader，25e 第一阶段审查）

- 旧版键位区（`LegacyKeyArea.cs:92-108`：按下立即换按下图，松开后延迟 `LegacyHitExplosion.FADE_IN_DURATION` 复原）与列光都读 25e 给出的「这一列的动作按下」（D380），回放时照样亮。

## 范围追加（2026-10-30，leader，DEBTS D394）

- **导入皮肤的按键图竖向锚点**：官方的按键图贴在列底、向上画（`LegacyKeyArea.cs:53`、`:86-87`；按键区是 `Column.cs:98` 的整列高子元素）；向上滚动时翻转锚点与竖向缩放（`:80-82`）。本仓的按键图顶边贴在判定线上、向下画（`ManiaPlayfieldRenderer.ts` 的 `ensureKeyStrips`、`renderKeyStrips`）。照官方改，端到端用图高不等于判定线到列底距离的按键图读像素，拔线要红。出处见 [39h 票面「第二阶段审查」](39h-mania-legacy-skin-columns.md) 裁定 2。

## 第一阶段派发（2026-10-30，leader）

派出只读的第一阶段（haiku max，不开浏览器），读集成分支 `<pruned>`，暂存目录 `.tmp/39k-seg1/`，[brief](../lane-reports-2026-10-01/39k-evidence/seg1-brief.md)：旧版组件逐个的规则表、缺图时不画与自绘替身的观感对比、谱面皮肤回落的判据、纯模块与接线设计、分段。39h 已关，`ManiaPlayfieldRenderer.ts` 还排着 20h 段 3、20b B 段、20j 段 B、25e 段 1，写渲染器的段排在它们之间，由第一阶段审查定。

## 第一阶段审查（2026-10-30，leader；段 A 已派）

实现方（haiku max）的报告写在返回文本里，leader 落盘为 [seg1/report.txt](../lane-reports-2026-10-01/39k-evidence/seg1/report.txt)；笔记、探测脚本与输出、进度在同一目录。读的是集成分支 `<pruned>`，没改仓库文件，没开浏览器。

**交付**
- 规则表：`ManiaLegacySkinTransformer.cs` 给出的旧版组件逐个列了配置、画法、时序、上行、本仓现状与归属（报告第 1 节）。
- 缺图时的两种做法与推荐（第 2 节）；谱面皮肤回落的官方判据与本仓对应（第 3 节）；纯模块与接线设计、测试计划、分段与文件冲突（第 4、5 节）；范围外发现与只靠推断的结论（第 6、7 节）。

**leader 复核**（回源，`pinned-b11b274d`，框架 `pinned-framework-2026.629.0`）
- 列光 `LegacyColumnBackground.cs:40-104`：容器底部留 `LightPosition`，图宽 100%、初始透明；按下 `FadeIn()`、`ScaleTo(One)` 即时；松开 `FadeTo(0,250)`、`ScaleTo((1,0),250)`；上行容器锚在顶、`Scale (1,−1)`。图是循环动画，帧长 `1000 / LightFramePerSecond`。
- 键位区 `LegacyKeyArea.cs:34-112`：两张图底边对齐、宽 100%、高取图高；按下即时换图，松开延迟 80 ms 复原；`KeysUnderNotes` 为真才代理到音符之下（`:72-73`），否则在音符之上（`Column.cs:91-101`）。松开后 80 ms 内再按下：框架加入新变换时删掉同一属性上排在它后面的变换（`osu.Framework/Graphics/Transforms/TargetGroupingTransformTracker.cs:242-253`），所以延迟的复原被取消，一直是按下图。
- 打击光 `LegacyHitExplosion.cs:28-75`：帧长 `max(1000/60, 170/帧数)`，不循环；原点居中、加色、缩放 `ExplosionScale`；`Animate` 回到第 0 帧，`FadeInFromZero(80).Then().FadeOut(120)`。缩放 `LegacySkin.cs:283-306`：`Version < 2.5` 为 1；否则 `ExplosionWidth[i]`（非 0 时）或列宽除以 48。
- 舞台边 `LegacyStageBackground.cs:30-80`：左图锚左上、原点右上、`X = 0.05`，右图对称；每帧 `Scale.Y = 舞台高 / 图高`。同文件把 `LegacyHitTarget` 放进 `HitTargetInsetContainer`。
- 判定线 `LegacyHitTarget.cs:24-78`：**不只是一条线**。容器里先是 `mania-stage-hint` 图（横向铺满、`Scale (1, 0.9 × 1.6025)`），再是高 1 的线（颜色 `JudgementLineColour`，透明度 `ShowJudgementLine ? 0.9 : 0`）；上行锚在顶、`Scale (1,−1)`。报告设计里只写了线，B1 照这里两样都画。
- 舞台前景 `LegacyStageForeground.cs:24-52`：`mania-stage-bottom` 动画、缩放 1.6，下行锚在底、上行锚在顶。
- 小节线：`DrawableBarLine.cs:54` 的 150 ms 淡出从起始时刻开始（`osu.Game/Rulesets/Objects/Drawables/DrawableHitObject.cs:479-480`、`:682` `StateUpdateTime => HitObject.StartTime`），报告第 7 节第 6 条的推断成立。默认小节线 `DefaultBarLine.cs:43-64`（两端锚条）、`:76-81`（大 1.7 / 小 1.2，主线 0.5 / 0.2，锚条为主线的 0.3 且只在大节线）。
- 谱面层不答 `Version`（`osu.Game/Skinning/LegacyBeatmapSkin.cs:71-86`）；classic 层的 `Version` 是 2.7（`osu.Game/Skinning/DefaultLegacySkin.cs:50`）。
- 解码器：官方把所有 `Stage` 开头的键（包括 `StagePaddingTop/Bottom`）存进 `ImageLookups`（`osu.Game/Skinning/LegacyManiaSkinDecoder.cs:181-184`），没有任何消费者。本仓 `legacyManiaSkinDecoder.ts` 与它一致。

**裁定**
1. **D312 照官方（报告方案 A）**：谱面层有 `mania-key1`（官方 `hasKeyTexture`，`ManiaLegacySkinTransformer.cs:26`、`:76-80`）且没导入 `.osk` 时，整套旧版组件启用。贴图照常经合并查找（谱面层优先）；mania 配置用 `createDefaultManiaConfig(keys)`；`Version` 取 2.7（classic 层的值），不读谱面层。「谱面皮肤」开关关掉时不启用。归段 C。
   - **偏离，不登记**：谱面只带连击字体、没有 `mania-key1` 时，官方由 classic 层答出整套旧版舞台；谱面有 `mania-key1` 但缺别的图时，那几张取 classic 的。classic 资源不能用（`CLAUDE.md`「素材版权边界」），本仓分别保持内置外观、逐张回落到内置图。与 39f 裁定 4、17b「S2b 审查」裁定 6 同一取舍。
2. **范围**：舞台前景、判定线（hint 图 + 线）、旧版小节线外观并入 39k，都无票认领，且与列光同属一个渲染器里的旧版件。
   - 内置小节线的外观照 `DefaultBarLine`：登记 **D408 → 20j 段 B**（Argon 没有小节线分支，内置走默认小节线）。
   - 小节线到判定线后 150 ms 淡出，所有皮肤一样：登记 **D409 → 39k B2**（与 20b 的 D220 同在 `renderBarLines`）。
3. **缺图时**：采纳报告第 2 节的推荐。
   - 列光、打击光、长条光缺图时画本仓自绘的无彩色替身，按皮肤颜色着色（列光用 `ColourLight{N}`），时序与旧版件相同。替身是原创几何，纯 ASCII 的 SVG 或 Pixi 图形，不是二进制素材；画在哪由 B1 定（`catalogue.ts` 现在归 `lane/17b`）。先例：20h 裁定 4（旧版判定贴图缺图时用自绘文字）。
   - 舞台边、舞台前景缺图时不画（纯装饰，替身会成为误导的色块）。
   - 判定线：线永远画；hint 图照常经皮肤查找。小节线：线永远画，颜色 `ColourBarline`、高 `BarLineHeight`。
   - 按键图维持 39h 的规则。
4. **分段**：
   - **A**（现在，haiku max，不开浏览器）：纯模块与单测，见 [段 A brief](../lane-reports-2026-10-01/39k-evidence/segA-brief.md)。解码器不改（见上面「leader 复核」最后一条，报告第 6 节第 3 条的「清掉多余的键」不成立）。
   - **B1**（开浏览器）：列光、键位区（锚点 D394、层序、按下态 D380）、舞台边、舞台前景、判定线、打击光与长条光（D349）、旧版判定字之上的爆点层。等 20h 段 3 与 25e 段 1 并入。
   - **B2**（开浏览器）：方向翻转、D351 留白、旧版小节线外观与 D409 淡出。等 20b B 并入。
   - **C**（开浏览器）：D312 谱面回落（合并皮肤的分层查询、切换谓词）。等 `lane/18b`、`lane/39j` 并入（它们改 `LegacySkinLayer.ts`、`beatmapSkinLayer.ts`、`legacyNames.ts`、`loadOsk.ts`）。
   - 渲染器上的顺序见 20j 票面「L13 订正（2026-10-30）」。
5. **单槽订阅**：`ManiaRuleset.setInputListener` 是单槽（`ManiaRuleset.ts:1048`）。订阅归 25e 段 1：`Gameplay.svelte` 订阅一次，再转发给计数器和渲染器；渲染器接收按下 / 松开的入口由 25e 段 1 加。39k B1 用这个入口，不自己调 `setInputListener`。时钟照 20j L11b：记下回调被调用那一刻的 `performance.now()`（`Column.cs:113-114` 列背景与键位区挂游戏全局时钟）。
6. **用户 `.osk` 缺 `mania-key1`**：保持 39h R1 的逐元素回落。官方此时整套交给 classic 层，classic 不能用，理由同裁定 1。B1 改掉 `ManiaPlayfieldRenderer.ts:790-791` 那句过时的注释（「classic 层自带 mania-key1」本仓不存在）。
7. **18b 段 B 的「等 25e」指段 0**（已并入 `6ab2b74d`），不成环；18b 票面措辞同次订正。
8. **D351 订正**：官方旧版皮肤不读 `StagePaddingTop/Bottom`（`LegacySkin.cs` 没有对应分支，`Stage.cs:176-183` 取不到就是 0），留白恒为 0；行号现为 `:48`（常量）、`:277`（使用）。DEBTS 同次订正。
9. **`Version`**：导入皮肤没写 `Version` 时的缺省归 D313（承接方是 39j 2a，报告写的 39g 已过时）。B1 的爆点与长条光缩放经皮肤查找读 `Version`，D313 修好后自动正确，不另做。段 C 的谱面来源显式给 2.7。
10. **键位区层序**：旧版键位区默认在音符之上，`KeysUnderNotes` 为真时在音符之下；都在判定字之下。归 B1，与 D394 同处。内置键条在音符之下的问题归 20j（L4、段 B 的 Argon 键区），不另登记。
11. **留给 B1、B2 端到端核对的推断**：上行时爆点与长条光的中心仍在判定线上（报告第 7 节第 1、2 条）；列光图从加载时刻起循环播放，按下只改透明度（`startAtCurrentTime` 缺省为真，`osu.Game/Skinning/LegacySkinExtensions.cs:22-27`）；打击光从第 0 帧播一次；4K 的键位 `d f j k`。

## 段 A 审查（2026-10-30，leader）

实现方（haiku max）的报告写在返回文本里，证据入库在 [39k-evidence/segA/](../lane-reports-2026-10-01/39k-evidence/segA/)（拔线的 diff 与输出、检查链）。代码由 leader 按路径提交：`lane/39k` = `e1bcc51c`（10 个文件），起点是集成分支 `27e5dbfc`。

**交付**
- `legacyPress.ts`：按列的按下状态。键位区松开 80 ms 复原、80 ms 内再按下取消复原；列光松开 250 ms 线性收起。读数写进调用方的对象，不分配。不含订阅（裁定 5）。
- `legacyLights.ts`：打击光与长条光的帧长、列光帧长、帧号（循环与不循环）、打击光与长条光透明度（长条光淡出中再按下由调用方传起始值）、缩放（`Version < 2.5` 为 1）。
- `legacyStageLayout.ts`：留白 0、判定线与 hint、旧版小节线与 150 ms 淡出（D409）、舞台边、舞台前景、键位区（D394）。
- `maniaLegacySource.ts`：用户、谱面、内置三种来源；谱面来源给缺省配置与 `Version` 2.7。
- `scrollDirection.ts`：`LegacyFlipPart` 加列光、键位区、判定线，上行 −1。
- 单测 47 条；拔线 9 根全红；检查链退出 0，单测 5536/5536（报告数）。

**leader 复核**
- 直接：五个单测文件逐文件复跑，47/47。
- 读了 `maniaLegacySource.ts` 全文与 `scrollDirection.ts` 的 diff。

**裁定**
1. **接受**。新模块还没有调用方，不急着并入；B1 开工前 leader 把 `lane/39k` 并进集成分支（或 B1 直接从 `lane/39k` 起）。
2. **键位区与舞台的底边**：`keyImageSpec` 贴在调用方给的列底。官方旧版舞台留白是 0，上下都是（`Stage.cs:176-183`），列底就是画面底 768；本仓现在上下各留 60（`STAGE_TOP_MARGIN`、`STAGE_BOTTOM_MARGIN`）。D351 原文只写了顶上，**B2 做 D351 时上下一起改**；B1 用渲染器布局给的列底，B2 改完自动跟上。DEBTS D351 同次补一句。
3. **谱面来源的缺省配置**：`resolveManiaLegacySource` 每次调用都新建一份配置。段 C 接线时按键数缓存，不在每帧调。
4. **`legacyHitFeed`**（第一阶段草案里从判定栈取新命中的函数）没写，归 B1：B1 用 20h 段 3 的 `judgementCount` / `judgementAt` 读判定栈，按游标取新的命中。
5. **只靠推断、B1 用像素核**：判定线 1 像素在判定线的哪一侧、hint 图居中、舞台边伸进舞台 0.05、帧号随时间线性推进。报告第 6 节列全了。

## 范围追加（2026-10-31，leader，DEBTS D412）

B2 改 D351 的上下留白时，一并照官方把物件竖直裁到舞台：官方 `HitObjectContainer` 在 `Masking = true` 的容器里（`Stage.cs:97-105`），留白取皮肤的 `StagePaddingTop/Bottom`。20c-3 视觉循环看到长条的身体与尾画进了轨道顶上方的留白（截图路径见 DEBTS D412）。端到端：旧版皮肤设非 0 的上留白，长条伸过舞台顶时，留白里读不到长条的像素；拔线去掉裁切要红。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · enhancement
**依据**：故事 135（`ColourLight-N` 随列光交付）、136、137、301、304、305 与 Q2 (c)、Q7（三个谱面皮肤开关全做、谱面皮肤在优先级链最高位、逐查询类别回退）。核过官方 `ManiaLegacySkinTransformer`、`LegacyColumnBackground`、`LegacyStageBackground`、`BeatmapSkinProvidingContainer`、`LegacySkin` 的 mania 配置分支、`Stage`：旧版皮肤不读 `StagePaddingTop/Bottom`（`LegacySkin` 没有对应分支，`Stage` 取不到就是 0），所以票面里「旧版皮肤设非 0 上留白」那一类说法不成立，brief 按留白恒为 0 写。
**复审补充**：本仓与官方的结构差异要标明。官方用户 `.osk` 后面总有 classic 层（`DefaultClassicSkin`，mania 下经 `ManiaClassicSkinTransformer`，`ManiaRuleset.CreateSkinTransformer`），缺的贴图由它补上；本仓没有这一层。brief 里「缺图不画」「缺图用自绘替身」「逐元素回落到内置图」都按本仓已知偏离写，不当作官方行为。

## Agent Brief

**Category:** enhancement
**Summary:** mania 导入旧版皮肤时补齐官方旧版舞台组件（列光、键位区、舞台边、舞台前景、判定线、打击光与长条光、旧版小节线），舞台留白与竖直裁切照官方，并让没导入 `.osk` 时谱面自带的 mania 贴图按官方回落生效。

**Current behavior:**
- 集成分支已有 39h 的列背景（底色与列线）、逐列音符、长条与按键图；没有列光、舞台边、舞台前景、判定线的 hint 图、打击光与长条光、旧版小节线外观，`ColourLight{N}` 没有消费方。没导入 `.osk` 时谱面自带的 mania 贴图不显示。
- 导入皮肤与内置共用舞台上下各留 60 的留白；按键图顶边贴在判定线上、向下画（官方是贴列底向上画）；长条按头剔除，头还在轨道里时身体与尾会画进轨道顶上方；小节线到判定线后不淡出。
- `lane/39k`（tip `e1bcc51c`）未并入集成分支。内容是纯模块，没有调用方：`legacyPress`（按列按下状态；键位区松开 80 ms 复原、80 ms 内再按下取消复原；列光松开 250 ms 线性收起）、`legacyLights`（打击光与长条光的帧长、列光帧号、透明度、缩放）、`legacyStageLayout`（留白 0、判定线与 hint、旧版小节线与 150 ms 淡出、舞台边、舞台前景、键位区几何）、`maniaLegacySource`（用户 / 谱面 / 内置三种来源，谱面来源给缺省配置与 `Version` 2.7）、`scrollDirection` 的 `LegacyFlipPart` 扩充，单测 47 条。
- 渲染器接收「这一列的动作按下 / 松开」的通知由 25e 提供（`ManiaRuleset` 侧已并入，渲染器入口尚未）；`ManiaRuleset.setInputListener` 是单槽订阅，本票不自行订阅。

**Desired behavior:**
**与官方的结构差异（下面所有已知偏离共用的理由）**：官方的用户 `.osk` 是旧版皮肤，`SkinManager.AllSources` 总在它后面追加 classic 默认皮肤层（`DefaultClassicSkin`，mania 下经 `ManiaClassicSkinTransformer`：在 `ManiaLegacySkinTransformer` 之上补 `ColumnBackgroundColour` 缺省黑）。用户皮肤缺的贴图由 classic 层补上；用户皮肤的 `hasKeyTexture` 为假时（门是 `[Mania]` 段 `KeyImage0` 所指的贴图，没有声明 `KeyImage0` 才看缺省名 `mania-key1`；这张图按动画查找，逐帧 `{名}-0` 或单张 `{名}` 都算有；`ManiaLegacySkinTransformer.cs:76-80`），用户层对所有 mania 组件答 null，整套旧版舞台由 classic 层给出。本仓没有 classic 层：它的贴图属于 `ppy.osu.Game.Resources`，不是 MIT，不可抄（`CLAUDE.md`「素材版权边界」），本仓用内置外观替代。所以下面标「已知偏离」的缺图处理都不是官方行为，用例说明里写明这个理由，不得当作官方行为来断言。classic 目录清单取自 osu-resources 默认分支、未钉版本（39f 第一阶段证据 `seg1-leader-osu-resources-legacy-listing.txt`），只作旁证：有 `mania-stage-left`、`mania-stage-right`、`mania-stage-hint`、`mania-stage-light`、`lightingN`、`lightingL-0…5`、`mania-key1` 等，没有 `mania-stage-bottom`。

导入旧版皮肤（`Version` 与门照官方 `ManiaLegacySkinTransformer`：皮肤有 `Version`，且 `hasKeyTexture` 为真，即 `[Mania]` 段 `KeyImage0` 所指的贴图存在、没有声明 `KeyImage0` 时是 `mania-key1` 存在，`:75-80`、`:142`）时：
1. **列光**（`LegacyColumnBackground`）：每列一张 `LightImage`（缺省 `mania-stage-light`），着色取 `ColourLight{N}`（缺省白），离列底 `LightPosition`，帧长 `1000 / LightFramePerSecond`、图从加载时刻起循环；该列按下时立即显示，松开后 250 ms 淡出并纵向收到 0；上行时整块翻转。**缺图时画自绘的无彩色替身，按 `ColourLight{N}` 着色，时序相同：已知偏离**（官方此时取 classic 的 `mania-stage-light`）。
2. **键位区**（`LegacyKeyArea`）：图贴列底、向上画；按下立即换按下图，松开延迟 80 ms 复原，80 ms 内再按下则取消复原；默认在音符之上，`KeysUnderNotes` 为真时在音符之下，都在判定字之下；上行时翻转锚点与竖向缩放。按下态来自「这一列的动作按下」通知，回放与自动游玩时同样亮；动画走真实时钟，暂停、变速都不影响（官方 `Column` 对背景与键位区挂的是游戏全局时钟）。
3. **舞台边**（`LegacyStageBackground`）：左右各一张（缺省 `mania-stage-left` / `mania-stage-right`），纵向拉到舞台高；左图锚在舞台左缘、原点在图的右上角，`X = +0.05`（像素），右图对称。**缺图不画：已知偏离**（官方此时取 classic 的舞台边）。
4. **舞台前景**：`mania-stage-bottom`（动画，缩放 1.6，下行锚在底、上行锚在顶）。缺图不画：classic 清单里没有这张图，与官方一致（清单只作旁证，见上）。
5. **判定线**（`LegacyHitTarget`）：`mania-stage-hint` 图（横向铺满，竖向缩放 0.9 × 1.6025）加一条高 1 的线（颜色 `JudgementLineColour`，透明度 `ShowJudgementLine ? 0.9 : 0`）；线永远画（官方也是）。**hint 图缺图不画：已知偏离**（官方此时取 classic 的 `mania-stage-hint`）。
6. **打击光与长条光**（D349）：命中时显示 `lightingN`（不循环，帧长 `max(1000/60, 170/帧数)`，`FadeInFromZero(80)` 后 `FadeOut(120)`，缩放 `Version < 2.5` 为 1，否则取 `ExplosionWidth[i]`（非 0 时）或列宽 / 48）；按住长条时显示 `lightingL`（淡入 80、淡出 120）；上行时跟着翻转；旧版皮肤下打击光在判定字之上。**缺图用自绘替身：已知偏离**（官方此时取 classic 的 `lightingN` / `lightingL`）。
7. **小节线**：旧版外观（颜色 `ColourBarline`、高 `BarLineHeight`，线永远画）；所有皮肤的小节线到判定线后 150 ms 淡出（官方 `DrawableBarLine.UpdateStartTimeStateTransforms`，从起始时刻起算，D409）。
8. **舞台留白与裁切**：旧版皮肤的上下留白恒为 0（顶上与底下一起改，不再留 60），音符路径与官方一致，按官方原式算的时间跨度下滚动速度 8 时音符每毫秒下落的像素与官方相同；物件竖直方向裁到舞台（官方 `Stage` 的 Barlines mask `Masking = true`，D412），长条身体与尾不画出舞台竖直范围。
9. **谱面皮肤回落**（D312）：用户没导入 `.osk`、「谱面皮肤」开关开着、谱面层有 `mania-key1` 时（谱面层的 mania 配置查找被关，`LegacyBeatmapSkin.cs:21`、`LegacySkin.cs:111`，取不到 `KeyImage0`，门只剩缺省名 `mania-key1`），整套旧版组件启用；贴图经合并查找（谱面层优先），mania 配置用 `createDefaultManiaConfig(keys)`，`Version` 取 2.7 而不读谱面层；开关关掉时不启用。
   - 已知偏离（同上理由）：谱面只带连击字体而没有 `mania-key1` 时，官方由 classic 层答出整套旧版舞台，本仓保持内置外观；谱面有 `mania-key1` 而缺别的图时，官方取 classic 的那几张，本仓逐张回落到内置图。
   - **用户 `.osk` 的 `hasKeyTexture` 为假这一路同样是已知偏离**（判据：`[Mania]` 段声明了 `KeyImage0` 时，它所指的贴图不存在，此时不再看 `mania-key1`，`mania-key1` 在也一样为假；没声明 `KeyImage0` 时，`mania-key1` 不存在）：本仓保持逐元素回落（缺哪张回落内置哪张）；官方此时用户层对所有 mania 组件答 null，整套交给 classic 层。`KeyImage0` 指向别的图、且那张图存在时门为真，不属于这一路，旧版组件照第 1–8 条启用。
10. 缺图替身只用原创几何（纯 ASCII 的 SVG 或 Pixi 图形），不是二进制素材；会被 tint 的替身画成无彩色。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 `pinned-b11b274d` 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- 「这一列的动作按下 / 松开」通知（25e 提供）：列光、键位区、打击光共用同一来源，不另订阅 `setInputListener`（单槽，另订会挤掉计数器）。
- 判定栈读取（`judgementCount` / `judgementAt`，20h 已并入）：按游标取新的命中来触发打击光。
- 缺图替身画在哪由本票定；画面效果读真实画布截图的像素，机制读单测，不读渲染层内部状态（spec「Testing Decisions」）。

**Acceptance criteria:**
- [ ] 从真实入口（设置页导入自造 `.osk`、选歌页导入自造 mania 谱、开局）：按下某列，列光以该列的 `ColourLight{N}` 显示在 `LightPosition`，松开后 250 ms 内淡出并纵向收起（读真实画布截图的像素，并在视觉循环里读图确认；250 ms 线性收起的时序由 `legacyPress` / `legacyLights` 的单测对照官方字面值）；上行、下行各一遍。
- [ ] 舞台两侧是皮肤的舞台边贴图、纵向铺满舞台高；舞台前景、判定线（hint 图加线、线永远画）同样有图 / 缺图各一条。缺图时舞台边与 hint 图不画是已知偏离（官方由 classic 层补，用例说明里写明，不当作官方行为来断言）；舞台前景缺图不画与官方一致。
- [ ] 键位区：用图高不等于判定线到列底距离的按键图读像素，证明贴列底向上画；松开后 80 ms 才复原、80 ms 内再按下不复原；`KeysUnderNotes` 两态的层序正确；回放时键位区与列光同样亮；暂停、变速不改变这些动画的时长。
- [ ] 导入带 `lightingN`、`lightingL` 的皮肤：命中与按住各读一次动画帧与透明度；上行、下行各一遍；缺图时出现自绘替身（已知偏离，用例说明里写明理由，不当作官方行为来断言）。
- [ ] 导入不带留白的旧版皮肤：读音符路径的起点与长度，与官方一致；滚动速度 8 时音符每毫秒下落的像素与官方相同；长条身体与尾读不到舞台竖直范围之外的像素。
- [ ] 小节线到判定线后 150 ms 淡出（内置与导入皮肤各一）；导入皮肤的旧版小节线取 `ColourBarline` 与 `BarLineHeight`。
- [ ] 没导入 `.osk`、谱面自带 mania 贴图（含 `mania-key1`）：按官方回落显示，`Version` 取 2.7；关掉「谱面皮肤」开关后不启用。谱面只带连击字体、谱面缺别的图、用户 `.osk` 的 `hasKeyTexture` 为假（`KeyImage0` 所指的贴图缺，没声明时缺 `mania-key1`）三种情形的处理是已知偏离（官方由 classic 层补），用例说明里写明，不当作官方行为来断言。
- [ ] 门的判据（用户 `.osk`，`Version` 在）：`[Mania]` 段声明 `KeyImage0: 某名` 且「某名」存在、没有 `mania-key1` 时，旧版组件启用；声明了 `KeyImage0` 而它所指的贴图缺、即使 `mania-key1` 在，门为假（走已知偏离那一路）；没声明 `KeyImage0` 时看 `mania-key1`。逐帧 `{名}-0` 与单张 `{名}` 两种形态都算有。
- [ ] 未导入皮肤时 mania 内置外观与现状一致。
- [ ] 打开页面的用例收集 console error / pageerror 并断言为空；`npm run check` 退出 0。
- [ ] 按 spec「视觉验证不是自动化门禁」走至少三轮截图读图（按下与松开的列光、舞台边、谱面皮肤回落）。

**Out of scope:**
- 内置（Argon）外观的键区、判定条、爆点、舞台与小节线（含 D408 内置小节线照 `DefaultBarLine`）：归 20j。
- 判定字（含旧版判定贴图缺图的自绘文字）：归 20h，已并入。
- mania 连击计数的摆法：归 07b / 39i。
- 20b 的滚动速度与时间跨度公式（渲染器接 `actualTimeRangeMs`）：归 20b。
- classic 默认皮肤的官方贴图：不是 MIT，不可抄。

注：界面的活用 impeccable（所有者规则）

承接 DEBTS：D311、D312、D349、D351、D394、D396、D409、D412

- 2026-11-10 leader：**D396 并入 B2**（20b 已关，其 brief 未纳入）。官方向上滚动时 mania 物件的 Anchor 与 Origin 是 TopCentre，失败掉落的枢轴随方向翻转；单测照 `ManiaPlayfieldRenderer.failDrop.test.mts` 加向上滚动的一组，B2 的方向翻转视觉轮里一并看。

- 2026-11-10 leader 关票：并入集成分支 `80867ea7`。mania 旧版舞台组件 B1/B2：舞台边、判定线 hint 与线、前景、键位区（贴舞台底、盖在音符之上、上行翻转）、列光、打击光与长条光、旧版小节线与 150 ms 淡出、留白 0、竖直裁切、上行失败掉落轴心、谱面皮肤回落。39k spec 8/8，check 6825/6825，视觉三轮无缺陷（10 列单舞台；双舞台补 12 列单测）。范围外：未命中的长条头停在判定线上（官方会滚走，ManiaPlayfieldRenderer.ts 约 1773 行）；双舞台间距 60 为本仓常量。
