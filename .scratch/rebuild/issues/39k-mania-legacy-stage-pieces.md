# 39k：mania 旧版皮肤剩下的舞台组件：列光、舞台边，与谱面皮肤的回落（追加票）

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
