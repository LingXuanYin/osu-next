# 20j：mania 内置外观照 Argon（追加票）

**Status:** done

**阻塞**：**39h**（同改 `src/modes/mania/ManiaPlayfieldRenderer.ts`，排在它并进集成分支之后）；与 **20b** B 段、**20h**（判定字）、**39k** 同改这个文件，开工前查谁还开着。
**性质**：观感 parity。**起因**：DEBTS **D348**（2026-10-29 leader 审 20b 第一阶段时查出）。

## 现象

- spec 故事 309、473（Q8/Q24 裁定）：没导入皮肤时，内置外观对齐官方现行默认皮肤 Argon。
- 本仓 mania 的内置外观是 39d 自定的几何：判定线 150、舞台顶上留 60、音符与长条按 0.9/0.8 的系数画（`ManiaPlayfieldRenderer.ts:120-122`、`:424-433`、`:487-489`、`:535-540`，行号以 20b 第一阶段笔记为准）。
- 没有 Argon 的键区、判定条、打击爆点、长条身与按住高光、舞台背景、列背景。

## 官方

`osu.Game.Rulesets.Mania/Skinning/Argon/`（`pinned-b11b274d`）：
- `ManiaArgonSkinTransformer.cs`：各部件的查找（`:84-112`）；舞台上下各留 30（`:146-148`）；列宽与列背景色（`:150-160`、`:169-` 按列数配色）；不定判定线位置，回落到 `Stage.HIT_TARGET_POSITION = 110`（`osu.Game.Rulesets.Mania/UI/Stage.cs:38`）。
- 部件：`ArgonStageBackground`、`ArgonColumnBackground`、`ArgonKeyArea`、`ArgonHitTarget`、`ArgonNotePiece`、`ArgonHoldNoteHeadPiece`、`ArgonHoldBodyPiece`（含 `ArgonHoldNoteHittingLayer`）、`ArgonHoldNoteTailPiece`、`ArgonHitExplosion`。
- 判定字 `ArgonJudgementPiece` 归 **20h**；连击计数 `ArgonManiaComboCounter` 开工时查归属。

## 要建什么

1. 第一阶段只读：逐个部件的规则表（几何、颜色、动效、上行与下行的处理，各带 file:line），本仓现状，设计与分段。
2. 照 Argon 做内置路径的部件与几何。导入皮肤的路径（旧版贴图）不动。
3. 方向与按住高光照 20b 的写法接（20b 第一阶段审查裁定 1、4、5）：Argon 的键区、判定条、爆点在上行时怎么翻，照官方。
4. 滚动时间跨度不用改公式：20b 的公式按实际滚动长度算（裁定 2），几何改了跟着走。

## 验收

- 端到端：内置外观下读判定线位置、舞台边距、列宽，与官方数值一致；按键时键区与判定条的反馈、打击爆点、按住长条的高光按官方时序。
- 上行与下行各一遍。
- 视觉循环 ≥ 3 轮，亲眼看 PNG。
- 回归：39c、39d、39h、20b 的 spec，`gameplay-four-modes`；`npm run check` 退出 0。

## 20d 转来（2026-10-30，leader 关 20d 时，DEBTS D357）

- 本仓 mania 的物件在相对位置到 1 时才画（`ManiaPlayfieldRenderer.ts` 的 `appearAt = 1`，长条同理），也就是在滚动长度的顶端（舞台顶上留 60 的那条边）整块出现。
- 官方按保守包围盒外扩 100 算出场时刻（`osu.Game/Rulesets/UI/Scrolling/ScrollingHitObjectContainer.cs:208-235`，mania 没有覆写），物件是从上方滑进来的。
- 重做舞台几何时一起改；开工时回源核官方 `Stage`、`Column` 有没有遮罩，确定滑进来的那一段从哪里开始可见。
- 20d 的视觉循环第 2 轮见到过一例：顶边行的相对位置按浮点算是 1.0000000000000009，没画出来（`20d-evidence/seg2/visual/round-2/edge-check.txt`）。

## 补充（2026-10-30，leader，25e 第一阶段审查）

- Argon 键区的按下反馈读 25e 给出的「这一列的动作按下」（D380），不再读长条是否按住。官方每次按下都亮（`ArgonKeyArea.cs:184-230`），回放时照样亮。

## 第一阶段派发（2026-10-30，leader）

- 只读：Argon 各部件的规则表、本仓现状、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/20j/`。[brief](../lane-reports-2026-10-01/20j-evidence/seg1-brief.md)。
- 接线仍排在 39h 之后（同改 `ManiaPlayfieldRenderer.ts`）。纯函数放新文件的那一段，审过第一阶段后可以先做。

## 第一阶段审查（2026-10-30，leader）

实现方第一次中途中断，接着做完。笔记入库在 [20j-evidence/seg1/](../lane-reports-2026-10-01/20j-evidence/seg1/)：
- `notes-01-official.txt`：Transformer、Stage、Column、出场；
- `notes-01b-official-parts.txt`：Argon 各部件，第 12 节是复核；
- `notes-02-local.txt`：本仓现状，第 10 节是行号复核；
- `notes-03-design.txt`：设计，第 7 节是待定项，第 8 节是票面不一致。

**leader 读官方原文核过的**
- 层级：
  - Argon 键区把自己代理进 `column.TopLevelContainer`（`Skinning/Argon/ArgonKeyArea.cs:162-163`）；
  - 爆点同样代理进去（`UI/Column.cs:117`）；
  - 舞台再把每列的 `TopLevelContainer` 代理进自己的 `topLevelContainer`（`UI/Stage.cs:149`）。这一层排在判定容器之后（`:123-131`），所以 Argon 的键区与爆点都盖在判定字上面。
  - 旧版键区代理进 `Column.UnderlayElements`（`Skinning/Legacy/LegacyKeyArea.cs:73`），在判定字下面。
- 键区与列背景挂的是游戏全局时钟（`UI/Column.cs:113-114`，`ApplyGameWideClock`），不受变速与暂停影响；爆点在游玩时钟上。
- 时值着色（`TimingBasedNoteColouring`，缺省关，`Configuration/ManiaRulesetConfigManager.cs:26`）：开着时把节拍色乘在整个音符上（`Objects/Drawables/DrawableNote.cs:132` 的 `Colour`），不分皮肤，Argon 也乘。
- Argon 的连击计数是 mania 自己的 HUD 缺省（`Skinning/Argon/ManiaArgonSkinTransformer.cs:40-72`，`MainHUDComponents`）：不显示标签，TopCentre，Y = 200。
- 导入的旧版皮肤缺某个键数的 `[Mania]` 段时，官方现造一份缺省配置（`osu.Game/Skinning/LegacySkin.cs:136-139`），仍走旧版。

**裁定**（笔记 03 §7 的 L1–L14）
- **L1 判定线**：628（768 − 30 − 110），舞台边距进链。
- **L2 时间跨度**：分子按判定线位置（20b 更正 2，已在 HEAD 的 `scrollSpeed.ts:66`）。渲染器现在用固定的 1500 ms，接 `actualTimeRangeMs` 是 20b B 段的事（20b 票面「现象」第一条）。20j 只把内置的判定线位置改成 110。
- **L3 连击计数**：不在本票做。HUD 的摆法属于 07b（产品 HUD 对齐 Argon），`Gameplay.svelte` 共用。登记 **D388** → 07b。
- **L4 判定层**：照官方。Argon 下判定字在音符与 cover 之上、在键区与爆点之下；旧版下键区在判定字之下，爆点在判定字之上。20h 票面裁定 5 同时订正，见 20h 票面「订正」一节。
- **L5 遮罩与出场**：内置路径裁剪在 `[30, 738]`，音符底边对齐，`appearAt = 1` 不改，照官方（`ColumnFlow.cs:51`、`DrawableManiaHitObject.cs:68-71`）。导入皮肤的路径不动。
- **L6 配色**：只照官方的槽位结构，色值自定。理由：SPEC §0「具体色值原创选取」仍然有效，`CLAUDE.md` 写明它是设计规则。色值做成设计令牌，段 C 用 impeccable 定。
- **L7 图标**：自绘 V 形。字族名属于不可抄的那一类。
- **L8 时值着色**：照官方。设置（缺省关）开着时，节拍色乘在整个音符上，Argon 也一样。不按第一阶段设计的「内置 Argon 上关掉」。
- **L9 光晕**：预烘的径向渐变，做成无彩色贴图，用 tint 上色。
- **L10 音符纹理**：每个宽度一张无彩色贴图，用 tint 上槽位色；开时值着色时 tint = 槽位色 × 节拍色，正好是官方的乘法。这样也符合 `CLAUDE.md`「会被 tint 的元素画成无彩色」，同一宽度的音符能批成一次绘制。
  - Argon 的竖直渐变（`accent.Lighten(0.1)` → `accent`）用贴图的明度梯度近似，超过 1 的部分夹住，偏差写进注释。
  - 不按第一阶段设计的「每色每宽预烘」。
- **L11 按下态的来源**：25e 段 1 的输入通知（D380）。
  - **L11b 时钟**：键区与列背景的动画在真实时钟上。记下通知回调被调用那一刻的 `performance.now()`，按真实时钟推进，暂停、变速都不影响（`Column.cs:113-114`）。原始 `timeMs` 和 `deliveredAtMs` 都不用。
- **L12 切换谓词**：用 39h 判断「内置还是导入」的同一个谓词，不另写。段 B 读它在「导入了皮肤、但没有这个键数的 `[Mania]` 段」时返回什么，与官方对照（`LegacySkin.cs:136-139`：现造缺省配置，仍走旧版）。不一致就停下报 leader。
- **L13 段序**：照笔记 03 第 6 节。段 A 现在做；之后 39h 并入 → 25e 段 1 → 20b B 段 → 20h 段 3 → 39k → 20j 段 B（接线）→ 20j 段 C（浏览器）。理由：前面几票的 spec 都按现在的几何写，20j 放最后，只需重跑一次。
- **L14 票面订正**：见下。

**票面订正**
- 本票「要建什么」第 4 条（滚动时间跨度「按实际滚动长度算」）作废，按 L2。
- 本票「20d 转来」一节说物件「整块出现」，只说了本仓现在的中心对齐、没有裁剪。官方是底边对齐加裁剪，音符从 y = 30 的裁剪边滑进来（L5）。
- 20h 票面裁定 5 的层级订正，写在 20h 票面。
- 20h 票面裁定 7 说的 `ScorePosition` 只管旧版件，本来就成立。Argon 件的中心是 `hitLineY ∓ 180`，判定线随 20j 变到 628 后自动跟着走（`judgementCentreY` 以判定线为输入）。
- 笔记 03 §8 的 T5、T6 是别的票面里过时的行号（20b 的 `:317`、39h 的 `Gameplay.svelte:2064`），不影响裁定，那两张票开工时以 HEAD 为准。

**分段**
- **段 A**（现在开工）：`argonStage.ts`、`argonPalette.ts`、`argonCurves.ts` 与单测，不开浏览器，不碰渲染器。[brief](../lane-reports-2026-10-01/20j-evidence/segA-brief.md)。`lane/20j` 起于记下本节的那次提交。
- **段 B**（排在 L13 的顺序里）：接线、贴图、层级。
- **段 C**（浏览器）：端到端、拔线、视觉循环至少三轮，配色令牌用 impeccable 定。

## 段 A 审查（2026-10-30，leader）

提交 `74f4e9a7`（`lane/20j`），只加六个新文件：`argonStage.ts`、`argonPalette.ts`、`argonCurves.ts` 与各自的单测。证据入库在 [20j-evidence/segA/](../lane-reports-2026-10-01/20j-evidence/segA/)：
- `red-01-*.txt` / `green-final-*.txt`：先红后绿；
- `mutations.txt`：M1–M9；
- `tsc-unit.txt`。

**修复轮 A2**：第一轮没做键区的光晕。光晕半径与透明度的变换在 `ArgonKeyArea.cs:198-222`（按下，70 ms OutQuint）与 `:242-266`（松开，800 ms OutQuint），补成 `argonGlowRadius`、`argonGlowAlpha`，从当前值起算。

**接受的偏离与取舍**
- 上图标的缩放加了起点参数。官方 `topIcon.ScaleTo` 从当前值起算（`:205`、`:241`）。
- 颜色类的四个函数只返回进度，段 B 在事件时刻记下当前颜色再插值。
- 列数为 0 时不取余。官方在那里取余会抛错（`ManiaArgonSkinTransformer.cs:170`）；本仓走回落表，单测钉住。
- 爆点走游玩时钟。leader 核过：`Column.cs:113-114` 只给背景与键区挂了全局时钟。

**段 B 要记的**（实现方查出，leader 读 framework 核过）
- 颜色插值在线性光里做：`osu.Framework/Utils/Interpolation.cs:258-278` 先 `ToLinear()`，再插值，最后 `ToSRGB()`。
  - 键区的闪色、灰线变白、下图标变色都照这样做。
  - 光晕颜色 `lightingColour = Interpolation.ValueAt(0.2, accent, 白, 0, 1)`（`ArgonKeyArea.cs:270`）走的是同一个函数，也在线性光里混。
- framework 的自定义变换两端都钳（`TransformCustom.cs:174-180`），与纯函数的钳一致。

**leader 复核**
- 复跑三份单测：10/10、16/16、19/19。
- 读了 `argonStage.ts`：常数与出处、Up 经 `hitLineYFor` 镜像。
- 读了 `argonCurves.ts` 的光晕部分。
- 拔线 M1–M9 各至少红一条。

**未做**：并入集成分支与合并后的 `npm run check`，放到门禁跑完之后。三个新文件还没有调用方。段 B、C 的顺序照「第一阶段审查」裁定 L13。

## 段 A并入（2026-10-30，leader）

- 全量门禁跑完之后并入集成分支：合并提交 `3ce77029`（`lane/20j` = `74f4e9a7`，无冲突）。同一批还并了 32f 段 A、20h 段 2、20j 段 A，三者都只加纯函数与单测。
- 合并态（`3ce77029`）检查链退出 0，单测 5130/5130。日志在 [merge-2026-10-30/check-20c00417.txt](../lane-reports-2026-10-01/merge-2026-10-30/check-20c00417.txt)。
- 三个新文件还没有调用方，段 B 接线，顺序照「第一阶段审查」裁定 L13。

## L13 订正（2026-10-30，leader，39k 第一阶段审查）

`ManiaPlayfieldRenderer.ts` 上的顺序改为：
1. 20h 段 3（在跑。25e 段 1 等 18b、22e 并入，20h 段 3 先派了）；
2. 25e 段 1 → 39k B1；20b B 与这两段谁的阻塞先解除谁先做，同一时间只有一段改渲染器；
3. 39k B2（排在 20b B 之后：方向、旧版留白、小节线淡出）；
4. 39k C（等 `lane/18b`、`lane/39j` 并入，尽量排在 20j 段 B 之前）；
5. 20j 段 B → 20j 段 C。

理由不变：20j 放最后，前面几票的 spec 都按现在的几何写，只需重跑一次。

**范围追加：D408**。内置小节线照官方默认小节线（`osu.Game.Rulesets.Mania/Skinning/Default/DefaultBarLine.cs:43-64`、`:76-81`：大节线高 1.7、小节线 1.2，主线透明度 0.5 / 0.2，大节线两端各一段横向渐隐的锚条，透明度为主线的 0.3）。Argon 没有小节线分支（`ManiaArgonSkinTransformer.cs`），内置走默认小节线。归段 B。小节线的淡出归 39k B2（D409），所有皮肤一样，段 B 不重复做。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · enhancement
**依据**：故事 309、473（没导入皮肤时内置外观结构对齐官方现行默认皮肤 Argon）；观感 parity 照结构不照像素，Q8（官方有的先做到）。核过官方 `Stage`（`HIT_TARGET_POSITION = 110`、`ColumnFlow` 裁剪）、`ManiaArgonSkinTransformer`（舞台上下各 30、列宽 60 且特殊列 ×2、按列数配槽位色）、`ArgonKeyArea`、`ManiaPlayfieldAdjustmentContainer`、`DefaultBarLine`；票面「要建什么」第 4 条（时间跨度按实际滚动长度算）已被 20b 的公式取代，不进 brief。

## Agent Brief

**Category:** enhancement
**Summary:** mania 没导入皮肤时的内置外观改成 Argon 的结构：舞台与判定线几何、列背景、键区、判定条、音符与长条各件、打击爆点、小节线，以及物件从上方滑入。

**Current behavior:**
- 内置 mania 仍是 39d 自定的几何：舞台上下各留 60，判定线在画面 618（`768 − 60 − 90`），音符与长条按 0.9 / 0.8 的系数画，物件在相对位置到 1 时才画、即在顶端整块出现；没有 Argon 的键区、判定条、打击爆点、长条身与按住高光、舞台背景、列背景，内置小节线借用判定线图（高 2，透明度大节 0.5、小节 0.22）。
- `lane/20j`（tip `74f4e9a7`）是集成分支的祖先，ahead 0 / behind 143，已整体并入。其中纯函数没有任何产品调用方：`argonStageGeometry`（舞台上下边距 30、判定线 110、列宽 60 且特殊列 ×2、列间距 1、音符高 42，上行经 `hitLineYFor` 镜像）、`argonColumnSlot`（配色槽位）、键区与列背景的按下 / 松开曲线（`keyPress*` / `keyRelease*`、`columnPressOverlayAlpha`）、`explosionAlpha`、`argonGlowRadius` / `argonGlowAlpha`。按住长条的高光（`argonHoldHitAlpha`、`lightenAccent`）是 20b A 段建的另一个纯模块，同样没有产品调用方，不在 `lane/20j` 里。
- 同改 mania 渲染器的在制工作：25e（「这一列的动作按下 / 松开」通知）、20b（渲染器接 `actualTimeRangeMs`）、39k（旧版舞台组件）。本票排在它们之后，以集成分支最新为准。

**Desired behavior:**
没导入皮肤（内置路径）时照官方 Argon，导入旧版皮肤的路径不动：
1. **几何**：舞台上下各留 30（`ManiaArgonSkinTransformer` 的 `StagePaddingTop/Bottom`），判定线回落到 `Stage.HIT_TARGET_POSITION = 110`，所以在 1024×768 游玩区里判定线在 `768 − 30 − 110 = 628`；列宽 60（特殊列 ×2），列间距 1。
2. **部件**：`ArgonStageBackground`、`ArgonColumnBackground`（按列数配槽位色）、`ArgonKeyArea`、`ArgonHitTarget`、`ArgonNotePiece`、`ArgonHoldNoteHeadPiece`、`ArgonHoldBodyPiece`（含按住高光 `ArgonHoldNoteHittingLayer`）、`ArgonHoldNoteTailPiece`、`ArgonHitExplosion`。
3. **键区与列背景的按下反馈**：该列的动作每次按下都亮（按下 70 ms、松开 800 ms 的曲线），不再看长条是否按住，回放与自动游玩时同样亮；动画按真实时钟推进，暂停、变速都不影响（官方 `Column` 对背景与键区挂游戏全局时钟）；爆点走游玩时钟。颜色插值在线性光里做（官方 `Interpolation` 先 `ToLinear()` 再插值再 `ToSRGB()`），键区闪色、灰线变白、下图标变色、光晕颜色都按这个来。
4. **层级**：Argon 下判定字在音符与 cover 之上、在键区与爆点之下（官方把键区与爆点代理进 `TopLevelContainer`，盖在判定字上面）。
5. **遮罩与出场**：物件裁剪在 `[30, 738]`（官方 `ColumnFlow` 的 `Masking`），音符底边对齐；出场时刻照官方不提前，物件从上方的裁剪边（y = 30）滑进来，不再在顶端整块出现（D357）。
6. **上行与下行**：键区、判定条、爆点在上行时的翻转照官方；按住高光的方向照 20b 已定的写法。
7. **时值着色**（官方 `TimingBasedNoteColouring`，缺省关）：开着时节拍色乘在整个音符上，Argon 也乘；本仓已有节拍色计算（`closestBeatDivisor` / `divisorTint`）。
8. **内置小节线**（D408）：照官方 `DefaultBarLine`：大节线高 1.7、小节线高 1.2，主线透明度 0.5 / 0.2，大节线两端各一段横向渐隐的锚条，透明度为主线的 0.3。Argon 没有小节线分支，内置走默认小节线。小节线到判定线后 150 ms 淡出不在本票（39k）。
9. **竖屏单舞台**（D397）：窗口宽高比小于 1 且谱面只有一个舞台时，照官方 `ManiaPlayfieldAdjustmentContainer.Update` 改用 `DrawSizePreservationStrategy.Maximum`，目标高 = `(768 / 1.25) × max(舞台宽 / 宽高比 / ((768 / 1.25) × 0.9), 1)`，目标宽 1024；其它情形仍是 `Minimum`、1024×768。这是桌面窗口竖直时的缩放，不是触屏适配。
10. **配色与素材**：只照官方的槽位结构，色值取本站设计令牌（SPEC §0「具体色值原创选取」是设计规则，官方 hex 不照抄）；图标自绘（V 形），官方字族名不可抄；光晕是由中心向外淡出的径向渐变；音符颜色在竖直方向由 `Lighten(0.1)` 的亮色渐变到槽位原色（超过 1 的部分夹住），开时值着色时音符颜色 = 槽位色 × 节拍色（官方的乘法）；会被 tint 的元素必须画成无彩色（`CLAUDE.md` 素材约束）。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 `pinned-b11b274d` 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- `argonStageGeometry`、`argonColumnSlot`、键区 / 列背景 / 爆点 / 光晕的曲线函数，以及 20b 建的按住高光 `argonHoldHitAlpha` / `lightenAccent`：渲染器直接消费，不另写第二份常量。
- 「这一列的动作按下 / 松开」通知（25e 提供）；与「内置还是导入」的切换谓词：用 39h 判断同一件事的那个谓词，导入了皮肤但没有这个键数的 `[Mania]` 段时官方现造缺省配置仍走旧版（`LegacySkin` 的 mania 配置分支），谓词在这种情形下的返回值要与官方一致（仍走旧版、不落到内置）。

**Acceptance criteria:**
- [ ] 内置外观下读判定线位置、舞台上下边距、列宽（含特殊列）：分别为 628、30、60（120），与官方数值一致：`argonStageGeometry` 的单测对照官方字面值；渲染出的画面里，判定线、舞台上下边、列边落在这些位置（读真实画布截图的像素，按游玩区缩放比换算回 1024×768 坐标，并在视觉循环里读图确认）。
- [ ] 按键时键区与判定条的反馈（70 ms 按下曲线、800 ms 松开曲线）、打击爆点、按住长条的高光按官方时序；键区每次按下都亮，与长条是否按住无关；回放时同样亮；暂停与变速不影响键区动画的时长。
- [ ] 判定字、键区、爆点的层序：判定字在音符之上、键区与爆点之下。
- [ ] 物件从 `[30, 738]` 裁剪边滑入，不再整块出现在顶端；上行与下行各一遍。
- [ ] 开启 `TimingBasedNoteColouring` 时节拍色乘在整个音符上（Argon 也一样），关闭时槽位色不变。
- [ ] 内置小节线：大节线高 1.7、小节线高 1.2，主线透明度 0.5 / 0.2，大节线两端有透明度为主线 0.3 的渐隐锚条。
- [ ] 竖直窗口（宽高比 < 1）且单舞台时，舞台宽度与缩放符合官方公式；横屏与双舞台下仍是 1024×768 的 `Minimum`。
- [ ] 导入旧版皮肤的 mania 路径画面与现状一致；内置路径之外的行为不变。
- [ ] 打开页面的用例收集 console error / pageerror 并断言为空；`npm run check` 退出 0。
- [ ] 按 spec「视觉验证不是自动化门禁」走至少三轮截图读图，配色令牌与界面的活用 impeccable。

**Out of scope:**
- 导入旧版皮肤的舞台组件（列光、舞台边、判定线、打击光等）与谱面皮肤回落：归 39k；小节线到判定线后的 150 ms 淡出同归 39k（D409）。
- 判定字（`ArgonJudgementPiece`）：归 20h，已并入。
- Argon 的连击计数（`ArgonManiaComboCounter`，不显示标签、顶部居中、Y = 200）：HUD 的摆法归 07b。
- 滚动时间跨度公式与渲染器接 `actualTimeRangeMs`：归 20b。
- 触屏、手柄（Q1）。

承接 DEBTS：D348、D357、D397、D408

- 2026-11-11 leader 关票：并入集成分支 `dd5315aa`。impl/20j <pruned>；并入后 leader npm run check 7109/7109（与 40 一起）；tests/20j-mania-argon.spec.ts 6/6（--gpu）；视觉三轮。纯模块先红（red-01..07）；渲染器切片与 e2e 接线后补写，判别力证据：新用例对 399408a9 源码 159 条红 51（red-08）。偏差：键区按下曲线按官方更正（70 ms 升到 1、按住 200 ms 后 500 ms 线性降到 0.8）；D397 Maximum 缩放对所有皮肤的竖屏单舞台生效，近方窗口黑边偏离官方；长条身几何与下方图标圆点位置为推断；光晕跨模式 import catch/catchGlow.ts；600×900 二倍像素下音符帽条有约 14 px 淡黄对角细线，原因未查清。内置判定线数字写死的回归 spec（20b-mania-scroll-settings、20h、22h4-mania-cover、39c-mania-skin、39d-default-skin-unaffected、39k 未导入皮肤用例）预计变红，交门禁修复轮。证据 lane-reports-2026-10-01/20j-evidence/segB/。
