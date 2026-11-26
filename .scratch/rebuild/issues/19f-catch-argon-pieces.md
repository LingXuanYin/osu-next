# 19f：catch 内置外观对齐 Argon（接盘 / 果实 / 香蕉 / 水滴）（追加票）

**Status:** done

**阻塞**：~~**19e**~~（2026-10-06 已关闭，`202881c`，打击爆炸已是 `ArgonHitExplosion`）→ ~~**19g**~~（2026-10-13 已关闭，[关票报告](../lane-reports-2026-10-01/19g-report.md)；同一文件 `src/modes/catch/CatchPlayfieldRenderer.ts`；19g 定性「偶发整批缺失的帧」，决定本票像素测量是否可靠，必须串行）。
**性质**：观感 parity（内置外观目标）。**起因**：DEBTS **D62**。

## 现象

spec 故事 309（`spec.md:1169`）/ 473（`spec.md:1575`），裁定 Q8/Q24：**内置外观对齐 Argon**；drafts/09 §2.4/§2.5：我方回退终点是 Argon。
官方 Argon 对 catch 是**整套**替换：`osu.Game.Rulesets.Catch/Skinning/Argon/CatchArgonSkinTransformer.cs:24-37` →
`ArgonHitExplosion` / `ArgonCatcher` / `ArgonFruitPiece` / `ArgonBananaPiece` / `ArgonDropletPiece`。
我方 `src/modes/catch/*` 里 Argon 引用为 **0**：不导入 `.osk` 时果实/接盘是 `Graphics` 纯色回落（`CatchPlayfieldRenderer.ts:7` 头注释），既非 Argon 也非 Triangles。
（打击爆炸已由 19e 改为对齐 Argon，2026-10-05 裁定，见 19e 票面「范围订正」节。）

## 要建什么

1. 读官方四个 piece（及其依赖的 `ArgonCatcher` 动画/状态切换），逐项列规则表（每行 `file:line`）。
2. 不导入皮肤时按 Argon 绘制；**导入 `.osk` 时的旧版皮肤路径不变**（39c/39d 已验收）——回落语义按官方 skin transformer 链，逐元素回落。
3. 素材边界照 `CLAUDE.md`：纹理运行期生成（SVG 纯 ASCII / 运行期位图），值写在 `osu.Game*/*.cs` 里的才可抄；会被 tint 的元素画成无彩色。

## 验收条件

1. 官方规则表逐行带出处；每个不做的项写明理由。
2. 视觉循环 ≥3 轮（预测先落盘，PNG 留在 `.tmp/<槽位>-shots/`，看图记录与文本证据入 `.scratch/rebuild/lane-reports-2026-10-01/19f-*`（2026-10-13 leader 改：`/<agent-pool>/shared` 已随云端停用））；不导入皮肤 vs 导入 `.osk` 两种状态都截。
3. 回归：`tests/19b-*`、`tests/19d-*`、`tests/39c-catch-gameplay.spec.ts` 及 19e 新增的 spec；改动的既有断言列「原值 → 新值 + 理由」。
4. `npm run check` 退出 0。

## 范围追加（2026-10-05，leader；DEBTS D65）

5. **判定后的变换对齐官方**（与皮肤无关，但改的是同一批物件的绘制，故并入本票）：官方 `DrawableCatchHitObject.cs:74-86`——命中 `FadeOut()` **瞬时**（`:82-83`），Miss `FadeOut(250).RotateTo(Rotation * 2, 250, Easing.Out)`（`:78-79`）；我方现为命中与 Miss 都 200ms 淡出（`CatchPlayfieldRenderer.ts:96` `FADE_OUT_MS`，`:1065`/`:1159`）、Miss 线性旋到 π/2（`:1161`）。验收：命中后下一帧原位无物件、Miss 的 250ms 淡出与 `Rotation × 2` 的 Out 缓动各有像素或钩子断言，拔线（恢复 200ms）⇒ 红。
6. **与 36c 串行**（同一文件；D64 加法混合）——两票谁先由 leader 排，后者须在前者提交后的树上开工。

## 追加（2026-10-06，leader，随 19e 关票）

- **D65 追加一项，并入本票「要建什么」**：漏接物件改画成灰色（`0x555555`，`src/modes/catch/CatchPlayfieldRenderer.ts:867`、`:905` 的 `isMiss ? 0x555555 : …`）。官方 catch 无漏接变色，Miss 只有 `FadeOut(250).RotateTo(Rotation * 2, 250, Easing.Out)`（`DrawableCatchHitObject.cs:78-79`）。19e r3b `C-banana-t200-full.png` 可见。
- 19e 留下的测量工具可复用：`tests/helpers/catch19e-analysis.ts`（独立模型、去量化、rim 处理）、`catch19e-glow-footprint.ts`（发光足迹）。像素测量的采集前提以 19g 的结论为准：本机截图与同帧读回一致，截图不会交出旧帧；像素断言仍只许写正期望（19g 票面第 4 条「仪器不变式」）。

## 定序（2026-10-16，leader）

排在 ~~**36c**~~ 之后（✅ 2026-10-16 已关，[报告](../lane-reports-2026-10-01/36c-report.md)：加法内容现在直接加在同一个帧缓冲里的背景上；19e 不再隐藏背景；视觉验证要设低 dim 时，用测试钩子 `__owSetBackdropVisual`，见 `src/engine/backdrop/hooks.ts`）。官方 Argon 的果实、水滴、香蕉大量使用 `BlendingParameters.Additive`，出处见 36c 票面「定序」。本票的视觉验证要等加法合成修好再做。

## 裁定（2026-10-16，leader，审第一阶段报告后）

第一阶段报告全文在 [`19f-evidence/phase1-design.md`](../lane-reports-2026-10-01/19f-evidence/phase1-design.md)，下文的 A–D、§ 编号都指那份报告。

leader 回源头核过的出处：
- `DrawableCatchHitObject.cs:74-86`；
- catch 里所有对 `Rotation` 的写入（`git grep`，不含 `Skinning/` 与测试），只有 `ScalingContainer.Rotation`（`DrawableFruit.cs:35`、`DrawableDroplet.cs:48`、`DrawableBanana.cs:75`）和 `CaughtObject.cs:61`；
- `DrawableDroplet.cs:30-50`、`DrawableBanana.cs:40-76`；
- `ConstantScrollAlgorithm.cs:21-22`、`ScrollingHitObjectContainer.cs:181-200`；
- `ArgonDropletPiece.cs:74-86` 与 `CatchHitObjectPiece.cs:34-46`；
- `ArgonCatcher.cs:14-90`，全文不读 `AnimationState`；
- `ArgonFruitPiece.cs:31,65,74,96-118`；
- `Catcher.cs:147-165,333-336`；
- `SkinManager.cs:329-345`；
- `DrawableCatchRuleset.cs:32,44`、`CatchHitObject.cs:153,194-206`；
- Argon 目录下没有任何文件读 `VisualRepresentation` 或 `IndexInBeatmap`（`git grep` 为空）。

1. **认可的部分**：
   - §1 规则表、§2 现状映射；
   - §3.1 的 A2：blob 预烘成无彩色、预乘 alpha 的白色图集，精灵 `tint` 染色；
   - 接盘用持久几何；§3.6 池化；§3.7 逐元素回落顺序。

2. **A：Miss 不旋转。**
   - 官方 `RotateTo(Rotation * 2)` 里的 `Rotation` 是外层物件自己的，catch 里没有任何地方给它赋值，所以这一句是空操作。实际效果只有 `FadeOut(250)`，线性。
   - spec 故事 86、500 与 Q33 描述里的「旋转」是读错了源码。本票覆盖它们（票 > spec）。
   - 实现方在两条故事后面各加一句订正，指向本条裁定。

3. **B：Miss 物件继续下落，照官方。**
   - 官方的位置每帧按 `ConstantScrollAlgorithm` 外推，不钳位。所以漏接物件在 250 ms 淡出期间继续往下落，`DrawableBanana.cs:70` 的注释也这样写。
   - Q33 是所有者裁定，原话是「漏接改成官方的原地淡出旋转 250ms」，理由是判定反馈应该发生在判定的位置。
   - 「原地」和「旋转」都是对官方源码的误读。裁定要分开的是「判定时开始淡出」和归档的「继续下落直到飞出屏幕」，官方的实际行为属于前者。所以按「改成官方的」执行：
     - 漏接：在判定时刻开始 250 ms 线性淡出，期间照常下落，不旋转；
     - 接住：瞬时消失。
   - 判定之后的物件都不再需要 `fallPositionY` 的 `judged` 钳位。去掉钳位时，消费这个函数的测试要一并改，按「原值 → 新值 + 理由」列出。
   - leader 关票汇报时会向所有者说明这一条；所有者要保留「原地」，再改回。

4. **C：水滴 hyper 光圈的 alpha 按有效值 1 移植**，用单测钉住。

5. **D：外层变换两条路径都做。**
   - 果实倾斜、水滴自旋、香蕉缩放旋转都在 `ScalingContainer` 上，与皮肤无关。官方对 legacy 皮肤同样生效。盘上物件保留 `DisplayRotation`（`CaughtObject.cs:61`）。
   - 票面「导入 `.osk` 时的旧版皮肤路径不变」，精确的含义是：legacy 贴图的查找与逐元素回落不变。与皮肤无关的官方行为在两条路径上都照做，包括 D65、外层变换、第 6 条的 hyperdash 染色。
   - 39c 的象限指纹用例改为感知旋转：从钩子读每个物件的旋转，再转动采样点。逐处列「原值 → 新值 + 理由」。

6. **hyperdash 染色作用于整个接盘，并入本票。**
   - 官方 `Catcher.cs:335` 对整个 `Catcher` 做 `FadeColour(hyperDashColour, HYPER_DASH_TRANSITION_DURATION, OutQuint)`。它的子节点包括盘上物件和打击爆炸（`:147-165`），所以这两者一起被染色。
   - 本仓目前只染接盘本身。两条路径都改。

7. **按混合模式分层，从一开始就这样做。**
   - 每个容器（下落、盘上、掉落）里，所有普通混合的部件放在一层，所有加法部件放在它上面一层。这样 draw call 数与物件数无关，不按物件交替。
   - 依据：故事 98 与 Q33 要求内置外观的果实能合进同一次绘制。Argon 本来就是统一形状（不读 `VisualRepresentation`），分层以后批处理约束仍然成立。
   - z 序的差别只出现在物件重叠处：后画物件的白色实心圆，在官方会盖住先画物件的 blob，分层后是 blob 叠在白圆上。白圆不透明时加法饱和，结果相同；只在淡出的半透明阶段差 α·ΔC。报告里写明这一点。
   - 用 init script 包住 `drawElements` 与 `drawArrays` 计数，HEAD 与终稿各量一次典型帧和香蕉雨。判据：终稿的次数不随物件数增长。

8. **两处有意差异，写进报告与代码头注释**：
   - **种子与转速是确定的**：官方用全局 `RNG`（`ArgonFruitPiece.cs:31,65,74,102`），每个实例随机。本仓从物件的 `RandomSeed` 经 `statelessRng` 派生，seek 安全、可测。
   - **角度由时间算出，不逐帧累加**：恒定速率下与官方等价，暂停时同样停住。
   - **blob 形状是有限集合**：每种内半径 8 个种子。tile 分辨率按最大显示尺寸定（CS0、1920×1080、DPR 2 下果实的像素直径），保证不放大。
   - **烘焙放在加载期**：实测耗时写进报告。超过 200 ms 就移到 worker 或分帧。

9. **`CircularBlob` 的公式可以移植。**
   - `osu.Framework/Graphics/UserInterface/CircularBlob.cs` 与 `osu.Framework/Resources/Shaders/sh_CircularBlob*.{fs,h}` 属于 osu-framework（MIT，`THIRD-PARTY-NOTICES.md` 已列出），不在 `ppy.osu.Game.Resources` 里。
   - 先例：36c 移植了 `sh_Blur.fs`，12 号票移植了 `PathApproximator`。
   - 移植文件的头部写明仓库、tag 与行号。

10. **报告列的几处未登记项，处置如下**：
    - **下落时长写死 600 ms**（约 AR 9）：登记 **D197**，开新票 **19h**，排在本票之后（同一文件）。本票所有以在屏时长为基准的视觉（香蕉光晕窗口、水滴自旋、香蕉缩放旋转）都从同一个出处取下落时长，19h 改出处时一起生效。
    - **hyperdash 染色范围**：并入本票，见第 6 条。
    - **不完整的用户皮肤回落到 Argon**，不是官方的 DefaultClassic 再到 Triangles：沿用票面第 8 行与 `drafts/09` §2.5 的既有裁定。DefaultClassic 的素材属于 osu-resources，不能用。不登记。
    - **Argon 连击色表不用**：沿用 `src/skin/colours.ts:42-46` 的既有设计规则（配色一律自定）。不登记。
    - **Miss 继续下落、外层变换走 `.osk` 路径**：已在第 3、5 条裁定。不登记。

11. **第二阶段分两次交付，同一个实现方。** 每次各自做红绿、变异、回归（基线对终稿，逐文件对照）、至少 3 轮视觉循环和 `npm run check`，由 leader 审过并提交后再做下一次。
    - **19f-a**：
      - D65（判定后的变换、去掉灰色）；
      - Argon 接盘与残影；
      - 第 6 条的 hyperdash 染色；
      - 19e 里 `t < 200` 的绕行改回。
    - **19f-b**：
      - blob 图集、果实、水滴、香蕉；
      - 外层变换（两条路径都做）；
      - 第 7 条的分层；
      - 19e 的同刻基线钩子。
    - 浏览器部分排在 43o 关票之后，基线就取 43o 的关票提交。43o 会改选歌页的 helper 与选难度的写法，所以以那个提交为准。
    - 回归清单用报告 §5 的全集，再加 `36c-gameplay-framebuffer`、`19c-first-judgement-hitch`（烘焙耗时），以及所有调用 `fallPositionY` 的测试。

## 裁定（2026-10-16，leader，审 2a 后）

2a 交付原文在 [`19f-evidence/phase2a-report.md`](../lane-reports-2026-10-01/19f-evidence/phase2a-report.md)，下文的 § 编号都指那份报告。

**结论：接受。** leader 的复核：
- **副本与 `c6044a2` 对照**：
  - 新增 18 个文件；
  - 没有缺失，也没有别的改动。
- **单测**：副本里按 `npm run test:unit` 的原样口径跑，2844 条全过；catch 目录 237 条全过。`tsc -p tsconfig.app.json` 退出 0。
  - 日志在 `<leader-scratch>/19f-2a-*.log.txt`，是临时现场。
  - 另有一次加了 `--experimental-test-isolation=none` 的跑法，红了 5 条 `jukebox.test.mts` 的分析器用例，原因是测试文件之间共享全局状态。那个文件单独跑 82 条全过，与本票无关。
- **回源核对**：
  - `ArgonFruitPiece.cs`、`ArgonDropletPiece.cs`、`ArgonBananaPiece.cs` 全文，从 `load()` 起到 `Update()`；
  - `CatchHitObjectPiece.cs` 的 `HyperBorderPiece.Alpha = hyper ? 1 : 0`，裁定 C 因此成立；
  - `DrawableFruit.cs`、`DrawableDroplet.cs`、`DrawableBanana.cs` 的外层变换；
  - framework 的 `sh_CircularBlobUtils.h:32-64`、`CircularBlob.cs:122`（`texelSize = 1.5f / ScreenSpaceDrawQuad.Size.X`）；
  - `CompositeDrawable.DrawNode.cs:142`（Glow 用 `BlendingParameters.Additive`）、`:135`（`AlphaExponent = 2`）、`:134`（`BlendRange = Radius`）。

  部件表的尺寸、alpha、混合模式、层转速，以及外层变换的种子、封顶与外推，都与官方逐项一致。
- **独立 oracle**：确实独立。`oracleAlpha` 在测试文件里另写，只从产品代码取常量和本仓的 `noisePosition`。

**2b 的追加裁定**：
1. **烘焙放进 worker，用可转移的 `ArrayBuffer` 回传，不用 `SharedArrayBuffer`。**
   - 本站没有开跨源隔离（不发 COOP / COEP 响应头），`SharedArrayBuffer` 用不了；静态托管也不保证能加这两个头。
   - worker 照 `src/difficulty/workerClient.ts:97` 的写法起。worker 起不来时退到分帧。
   - 图集与谱面无关、确定，一个页面会话只烘一次，之后复用。
   - 烘焙在 `create()` 或载入期完成，不放在首次判定时；19c 的首次判定卡顿阈值要复测。
2. **缩小显示要开 mipmap。**
   - 图集按最大显示尺寸烘（裁定 8），实际大多是缩小显示：
     - 盘上物件 0.5×；
     - 水滴层 0.7× 与 0.49×；
     - tiny droplet 0.5×；
     - 香蕉终值 0.6×；
     - CS 大于 0、小窗口、DPR 1。
   - 缩小超过 2× 时，双线性采样会混叠，旋转的层边缘会闪烁。按 tile 像素算的 `texelSize` 也会让边缘比官方的 1.5 个屏幕像素更锐。
   - 要求：
     - 图集开三线性 mipmap；
     - tile 之间至少留 2^L 个纹素的间隙，L 是用到的最高 mip 级，用单测钉住；
     - 视觉循环加一轮缩小场景（CS 7、1280×720、DPR 1，含盘上堆叠），预测先落盘。
3. **香蕉放大，登记为有意差异。**
   - 香蕉起始缩放最大 2.2（`DrawableBanana.cs` 的 `0.6 + 1.6 * RandomSingle(3)`）。进度小于约 0.75 时显示得比果实大，tile 被放大，边缘最多软到官方的 2.2 倍。
   - 不为香蕉另烘一套，否则图集还要再大好几倍。
   - 写进报告的「有意差异」，视觉循环看一张起始缩放大的香蕉。
4. **图集两边都不超过 4096**，用单测钉住，这是常见设备的下限。
   - 现在是 4080×2698 RGBA8，约 42 MiB；开 mipmap 后约 56 MiB。
   - 在浏览器里实测上传加生成 mip 的耗时，写进报告。
5. **抽出的模块**：`catchFall.ts`、`catchHitState.ts`、`catchTransform.ts`、`catchGlow.ts`、`catchHyperTint.ts`。渲染器改成 import 并 re-export，逐位等价的对拍单测随之删除，因为接线后它们恒等。这件事在 19f-a 做。
6. **spec 故事 86、500 的订正句**照 §4 的写法，在 19f-a 落进 `spec.md`，出处指向本票「裁定」两节，不抄原话。
7. **基线与行号**：开工基线是 43o 关票的提交（第 11 条）。§4 的行号按 `c6044a2` 写；43o 不碰 catch 的文件，开工时用那个提交再核一遍。
8. **开头不足一个下落时长的物件**：`catchFallDurationMs` 沿用旧式子，这类物件下落得比官方快，香蕉进度也走不满。由 19h 连同出现位置一起处理，本票不动。

## 19f-a 验收（2026-10-17，leader）

实现方交付原文：[`19f-evidence/19f-a/delivery-report.md`](../lane-reports-2026-10-01/19f-evidence/19f-a/delivery-report.md)，证据在同一目录。

**结论：接受，提交。** 19f 仍在进行，接着放行 19f-b。

**leader 的复核**：
- **回源核对**：
  - `ArgonCatcher.cs` 全文。板条宽 0.8 倍 body、高 10；bumper 宽 0.1 倍 body、高 4；长线宽 20 倍 body、高 1.8、α 0.25；原点在 body 顶边中点，所以板条以接盘线为中线。`argonCatcher.ts` 的五块形状与此逐项一致。
  - `SkinnableCatcher.cs:27-29`。
  - `Catcher.cs`：
    - `:153-165`：盘上物件与打击爆炸是 `Catcher` 的子节点；
    - `:335`：`FadeColour` 作用于整个 `Catcher`，所以这两层随接盘一起染色，掉落层不染；
    - `:435-458` 的 `clearPlate`：先 `caughtObjectContainer.Clear(false)`，再把每个物件转成掉落物件，加进 `droppedObjectTarget`。下面第 2 条的清盘归还以此为据。
- **读 diff**：
  - 渲染器；
  - 七个新模块与单测；
  - 三份新 spec 与两个 helper；
  - 19b、19e、39c 改动的断言。

  改动的断言逐条有「原值 → 新值 + 理由」（交付原文第 4 节），理由都成立。
- **证据核对**：
  - 新 spec：纯基线 9 红；基线加两个钩子 8 红 1 绿，绿的是标明为对照的 A4；终稿 ×3 30/30 通过。
  - H4：基线红，终稿通过。
  - 变异 m1–m16：除对照 A4 以外，每条用例至少被一个变异打红（`mutation-summary.log.txt`）。
  - 单测变异：
    - 135 个，杀 126 个；存活的 9 个都写明了等价理由（`unit-mutation.log.txt`）。
    - 删掉对拍单测后第一次跑，有 7 个没预料到的存活（交付原文写的是 6 个），补测以后全部杀掉（`unit-mutation-first-run-before-added-tests.log.txt`）。
  - 回归：基线 119/1，终稿 120/0。
  - `npm run check` 退出 0。
- **leader 复跑**：
  - 新构建（槽位 `19f-a-lead`，`--gpu --trace off`），19f-a 的三份 spec 加 18 个回归文件，共 130 条：130 通过，0 失败，0 跳过，21.1 分钟。逐文件计数与实现方终稿完全一致。
  - `npm run check` 退出 0：单测 2963 条全过；`svelte-check` 查了 1130 个文件，0 错误 0 警告。
  - 日志与逐文件计数在证据目录的 `leader/` 下。
- **看图**：leader 亲眼看了 5 张，没有要改的：
  - `r1b-22-hyper-bright-S1p40`：实现方没看过的那张；
  - `r1b-12-bright-miss-J100` 对 `r2-R2A-12-bright-miss-J100`：清盘归还的修前与修后；
  - `r3-D1-dash-trail`：残影间距约 48 页面 px，正好是本机一帧约 32 ms 的冲刺位移；
  - `r1b-30-hyper-osk-S1p150`。

**裁定**：
1. **D65 核销**：命中瞬间消失；漏接 250 ms 线性淡出、继续下落、不旋转、不变灰。
2. **清盘归还（超出票面的修复）接受，登记 D201 并核销。**
   - 19d 起，清盘只清逻辑条目，不归还盘上物件的视觉，那枚果实会一直贴在接盘上。
   - 官方 `clearPlate` 清空盘上容器（见上）。修法是一处局部归还。
   - H4 在基线上红，终稿 ×3 通过；变异 m16 撤掉归还，打红 H4。
3. **D62 部分兑现**：接盘与残影已经是 Argon；果实、水滴、香蕉留给 19f-b。
4. **视觉循环登记为偏离：有效轮数 2，没到 3 轮。**
   - 第 2、3 轮之间没有改动。第 2 轮验证了第 1 轮的修复，第 3 轮看了新场景（冲刺残影、hyperdash 残影），都没有要改的。为了凑轮数去造一个改动没有意义，所以不补轮。
   - 补救：
     - leader 亲眼看了 5 张图，含实现方没看过的那张，见上；
     - 19f-b 的视觉循环把本次的场景（命中与漏接、hyperdash 下的盘上物件与爆炸）一并重拍，与果实外观同批看。
5. **没有直接证明的部分**：
   - Argon 列厚度的容差（不透明部件 0.45 px、长线 0.12 px）取自终稿自身在 CS4 / CS6 的偏差，不是对已知尺寸物体的独立校准。判别力够：m7、m14、m15 的偏移是 1.0–3.4 px，都远大于容差。
   - 像素几何只在 CS4、CS6、1280×720 下量过。
   - `.osk` 染色用的是纯白贴图夹具。
   - hyperdash 过渡的中段只有钩子读数和目视，没有像素断言。
6. **`19b:488` 的间歇红归入 D102（→ 02g）**，D102 已追加这次的失败模式。
   - 基线全量跑里红过一次：逐条 α 的最大偏差 0.0326，阈值 0.03。三条残影的偏差全部偏大，相当于残影比算出来的年轻 10–20 ms。
   - 基线与终稿单独跑都是 3/3 通过。
   - 与本票改动无关。

## 19f-b 验收（2026-10-17，leader）

收尾方交付原文：[`19f-evidence/19f-b/delivery-report.md`](../lane-reports-2026-10-01/19f-evidence/19f-b/delivery-report.md)，证据在同一目录。

**经过**：产品代码与 5 份新 spec 由同一个实现方写在工作树里。它在验收中途两次把工具调用写成正文就结束回合，验收项没做完。leader 自己看了第 3 轮的图，另起一个执行方接手收尾（简报 `<leader-scratch>/takeover-19f-b.tmp.md`，不随仓库分发）。

**结论：接受，提交；19f 关票。**

**leader 的复核**：
- **回源核对**：
  - `ArgonFruitPiece.cs:31-88`、`ArgonBananaPiece.cs:25-121`、`ArgonDropletPiece.cs:29-83`（含 `droplet_scale_down = 0.7`）；
  - `DrawablePalpableCatchHitObject.cs:42,50,56,64-69`（`DisplaySize`、`ScalingContainer` 的 128 盒与 `ScaleFactor`）；
  - `DrawableDroplet.cs` 的 `ScaleBindable`。

  部件表的尺寸、alpha、混合、层转速、光晕窗口（30%–80%，OutQuint）与逐元素回落顺序，与官方逐项一致。
- **读 diff**：渲染器改动、9 个新源码模块及其单测、5 份新 spec、两个 helper，以及 19e / 39c / 19f-a 的断言改动。断言改动逐条有「原值 → 新值 + 理由」。
- **交接方核查**：
  - 它自己做的基线副本 `.tmp/19f-b-t0-mut` 与 HEAD 只差渲染器和对应单测，两者与 `7e00312` 逐字节相同。
  - 基线 13 红 1 绿；绿的 `19f-layering:141` 标明是对照。
  - 基线加只读钩子后 14 红 1 绿，红的里 4 条是真断言，其余红在基线缺 `parts`。
- **变异**：22 条有效变异，14 条用例每条至少被一条打红（`mutation-summary.log.txt`）。作废的 m5c、m6、m16 有理由。
  - m15 查出覆盖缺口（盘上与掉落物件不冻结，原 14 条 0 红），收尾方补了 `19f-outer-transform:156`（水滴冻结），m15 打红它，终稿与基线各 2/2。
- **leader 复跑**：
  - 新构建（槽位 `19f-b-lead`，`--gpu --trace off`），26 个文件 145 条：145 通过，0 失败，0 跳过，25.4 分钟。逐文件计数与收尾方终稿完全一致。
  - 复跑之后，工作树只改了注释、死代码和测试里的文字：
    - 删掉没有调用点的 `prewarmArgonAtlas`；
    - 渲染器、`skinTextureBridge.ts`、两份渲染器单测、39c 里过时的「回落 `Graphics`」注释，改写成现在的 Argon 外观；
    - 39c 的 3 个测试标题、3 条断言消息照同样的意思改。
  - 这几处改动的核对：
    - 按子 agent 的编辑记录，逆向重建出改动前的版本，两边都去掉注释再重新打印。渲染器、`skinTextureBridge.ts`、两份单测、39c 改动前后完全相同；`argonAtlasBake.ts` 只差删掉的那个函数。
    - 39c 那 6 处文字：在改前快照上套用这 6 处替换，得到的结果与改后文件逐字节相同。
    - 改完重建，与复跑用的产物逐文件比较，27 个文件 0 处不同。
    - 39c 在新构建上单独重跑，15 条全过，用时 3.0 分钟。

    所以复跑结果适用于现在的工作树。
  - `npm run check` 在最终工作树上退出 0：单测 3042 条全过；`svelte-check` 查了 1139 个文件，0 错误 0 警告。
  - 日志与逐文件计数在证据目录的 `leader/` 下。收尾时那几次重跑的日志，文件名以 `close-` 开头。
- **看图**：leader 亲自看了 9 张：
  - 第 3 轮 5 张（CS7 香蕉雨与盘上堆叠、CS7 命中与漏接、CS4 DPR1 的 hyper）；
  - 第 1 轮的水滴列与大香蕉；
  - 第 2 轮的亮背景漏接与 hyper。

  没有要改的。

**裁定**：
1. **D62 核销**：果实、水滴、香蕉的 Argon 外观落地，加上 19f-a 的接盘与残影，五件齐了。
2. **视觉循环登记为偏离：有效轮数 1。**
   - 前两批（暗背景、`.osk` 与亮背景）之间没有改动；第 3 轮是接续看图，其间也没有改动。按 19f-a 的口径合起来只算 1 轮，没到 3 轮。
   - 不为凑轮数造改动。补救：leader 亲看 9 张（含 5 个场景）；第 3 轮的记录标明是 leader 看的，不记在实现方名下。
   - 实现方读图时说「返回里只有占位」，但它那几次 Read 的返回实际都带图像块；说看不到的那条回复来自另一条线路，不采用。记录里有订正行。
3. **19e 的覆盖代价接受并登记**：订正 g / h 之后，19e 每一帧都隐藏盘上层，阈值一个没动，理由是盘上 Argon 果实的加法 blob 被发光叠加钳到 255。代价是 19e 不再覆盖「发光叠在盘上果实上」的组合，这一点只靠视觉循环（`r1-a2`、`r2-c2` 等）。这是钉在现有判定上的可见性代价，不是新增缺陷；19e 的测量量（发光本身）一个字节没变。
4. **`prewarmArgonAtlas` 删除**：它没有任何调用点，留着会让「可以更早烘焙」看起来像已接线。
5. **没有直接证明的部分**（写进交付原文，不另外登记）：
   - 像素量法只在 CS4（果实）、CS2（香蕉）、DPR2 下做过；CS7 / DPR1 的缩小与 mip 只靠视觉循环第 3 轮，spec 只钉 `glMaxLevel = 4`、`mipLevelCount > 4` 与间隙 ≥ 2^L；
   - `pixels:167/:340` 的预测输入取自钩子，测的是烘焙到合成这条管线，不是部件表本身（部件表在 `pieces:120/:159`）；
   - worker 回传是「转移而非拷贝」只有读代码证据；
   - 19c 的症状断言在本机没有判别力（基线与终稿都复现不出），烘焙在载入期的证据改用时间线探针（`bake-at-load-timing.log.txt`：`loading` 阶段 worker 回传 768.7 ms，`playing` 之后无烘焙工作）。
6. **z 序有意差异**：分层后同容器内普通部件先画、加法部件后画，官方逐物件交错。差别只在半透明阶段的叠加顺序，已写在 `argonPieces.ts` 头注释。

## 关票（2026-10-17，leader）

- **DEBTS**：D62 在本次核销（上一节裁定 1）。D65、D201 已在 19f-a 核销（「19f-a 验收」）。承接方是本票的行，没有别的未闭环。
- **转出去的**：下落时长按 AR 已转 19h（D197，未开工）。19h、22h 阻塞栏里的本票已划掉。
- **偏离**：两次交付的视觉循环都没到 3 轮，19f-a 有效 2 轮，19f-b 有效 1 轮。各自的验收节都登记了，并写了补救办法。
- **证据**：[`19f-evidence/19f-a/`](../lane-reports-2026-10-01/19f-evidence/19f-a/)、[`19f-evidence/19f-b/`](../lane-reports-2026-10-01/19f-evidence/19f-b/)。
