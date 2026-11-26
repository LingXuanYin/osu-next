# 18d：taiko 鼓卷的形状、竖直位置与物件进场边缘（追加票）

**Status:** done

**阻塞**：~~**18c**~~（✅ 2026-10-18 已关；同一个文件 `src/modes/taiko/TaikoPlayfieldRenderer.ts`）。18b 也改这个文件，两张票串行；本票不依赖 32c，排在 18b 之前。
**性质**：观感 parity 的缺陷，用户可见。版式与比例照官方（「项目定位」三层 parity 的观感一层）。
**起因**：DEBTS **D224**、**D225**、**D226**。2026-10-18 leader 验收 18c 时，在实现方三种视口的截图上看到，并回官方源码核实。

## 现象（本仓 HEAD，`TaikoPlayfieldRenderer.ts`）

1. **鼓卷偏在轨道上半**（D224）：
   - `renderDrumRoll` 把容器的 y 设成 `barTop + barHeight/2 − height/2`；
   - 主体精灵 `body.anchor` 是 `(0, 0.5)`（`acquireDrumRoll`）。
   - 竖直居中被扣了两次，鼓卷中心比打击音符高 `height/2`。1280×720 下打击音符中心 y≈296，鼓卷中心 ≈250。
2. **鼓卷端头被拉成椭圆**（D224）：主体是 `taiko-rollbody` 一张 128×96 的圆角矩形（`src/skin/svg/taikoTextures.ts:26-31`），整张拉到 `endX − startX` 宽，两端的半圆跟着横向拉伸。
3. **物件在右缘整块出现**（D225）：
   - `renderHit` / `renderDrumRoll` / `renderSwell` 用 `appearAt = obj.time − taikoObjectPreemptMs(…)`，那是物件中心到右缘的时刻。
   - 物件第一次可见时已有一半在画布内（18c 读数：慢物件第一次可见时 x=1279.972，画布 1280）。
4. **导入皮肤的鼓卷没有尾盖**（D226）：
   - `src/skin/import/legacyNames.ts:72-74` 只把 `taiko-rollbody` 映射到 `taiko-roll-middle`，注释写明是 best effort；
   - `taiko-roll-end` 没人读。

## 官方（leader 已核，`pinned-b11b274d`；框架 `pinned-framework-2026.629.0`）

- **竖直居中**：
  - `osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableTaikoHitObject.cs:129` 把 `OriginPosition` 的 getter 覆写成 `DrawHeight / 2`，`:138-139` 是 `Anchor = CentreLeft`、`Origin = Custom`。
  - 框架绘制时读的是这个虚 getter（`osu.Framework/Graphics/Drawable.cs:1613`）。所以 `DrawableDrumRoll.cs:181` 在 `Update` 里给 `OriginPosition` 的赋值不影响绘制，鼓卷与打击音符一样竖直居中。
- **Argon 鼓卷是胶囊**：
  - `Skinning/Argon/ArgonElongatedCirclePiece.cs:15` `RelativeSizeAxes = Y`，`:30` `Width = Parent.DrawSize.X + DrawHeight`；
  - 圆形部分来自 `ArgonCirclePiece`（`Circle` 加两层环）。端头是半径为半高的半圆，与长度无关。
  - `DrawableDrumRoll.cs:182` 还有 `Content.X = DrawHeight / 2`。**头尾端点相对物件时刻怎样对齐，开工时逐行核清**：外层原点 x、`Content.X`、胶囊宽度三者叠加之后，头部圆心落在哪里。
- **出场时刻**：
  - `osu.Game/Rulesets/UI/Scrolling/ScrollingHitObjectContainer.cs:208` 的保守包围盒是 `new RectangleF().Inflate(100)`；
  - `:210-235` 按滚动方向取外沿作 `startOffset`（taiko 向左滚，取 `−Left` = 100）；
  - 经 `Algorithms/ConstantScrollAlgorithm.cs:8-12` 的 `GetDisplayStartTime` 折成时间：物件中心离右缘还有 100 单位时就已在场，从画外滑进来。
  - taiko 没有覆写 `GetConservativeBoundingBox`。
  - **HD 的淡出起点不变**：仍是 `S − preempt`（`osu.Game.Rulesets.Taiko/Mods/TaikoModHidden.cs:51-53`），与出场时刻是两件事。22h-2 的 `appearAt = S − preempt_i`（D207）同时被当作这两个时刻用，本票要把它们拆开。
- **导入皮肤的鼓卷**：`Skinning/Legacy/LegacyDrumRoll.cs:47-62`。`taiko-roll-end` 是尾盖，`Anchor = CentreRight`、`Origin = CentreLeft`、`FillMode.Fit`，接在主体之后；主体是 `taiko-roll-middle` 拉满。两者同色（`:89-95`）。

## 要建什么

1. **回源核清**上面标「开工时核清」的一条，以及 100 单位在本仓坐标里折成多少像素（推断是 `barHeight / 2`，因为官方轨道高 200 单位；要从 `TaikoPlayfieldAdjustmentContainer` 的缩放读出来）。
2. **修**：
   - 竖直居中：去掉多扣的那一半。
   - 胶囊形状：端头半圆不随长度变形。做法自定，例如九宫格精灵或自绘图形。底图仍是无彩色、ASCII SVG，tint 合批的前提不破（`CLAUDE.md`「素材版权边界」）。
   - 出场时刻：加上包围盒余量；HD 淡出起点不动。
   - 导入皮肤：读 `taiko-roll-end` 作尾盖，没有这张图时照官方回落。
3. 全部只在 `TaikoPlayfieldRenderer.ts`、`src/modes/taiko/taikoPreempt.ts` 与皮肤映射里改；新单测放 `src/modes/taiko/`。

## 验收

1. **端到端**（钩子 `window.__owVisibility()`，taiko 已带 `hitTargetX`、`trackRightEdgePx`）：
   - 鼓卷中心 y 等于轨道中线，偏差 ≤ 0.5 px；端头半径等于半高（钩子新增读数，或像素采样）；
   - 物件第一次在场时 x 在画布右缘之外，且到右缘之前一直在场；
   - 导入皮肤路径下，尾盖出现在鼓卷尾部；
   - 修前红、修后绿，每处拔线各红自己那条。
2. **回归**：
   - `tests/22h2-taiko-preempt.spec.ts` 的「第一次可见 = `S − preempt`」会变，写「原值 → 新值 + 理由」，判定的性质一个都不放宽；
   - `tests/18c-taiko-track-width.spec.ts` 的进场断言（C）同理；
   - 22h-4 的 taiko HD 用例（若已入库）不应变：淡出起点没动；
   - `39d-taiko-legacy-texture-sizes`、`39d-default-skin-unaffected`、`gameplay-four-modes`，以及其余 taiko 相关 spec。
3. **视觉循环三轮**：鼓卷与打击音符同一中线、端头是圆的、物件从画外滑入；导入皮肤带尾盖。
4. `npm run check` 退出 0。

档位：sonnet xhigh；开浏览器，排进浏览器通道。

## 第一段审查（2026-10-19，leader）

第一段交付已收（[报告](../lane-reports-2026-10-01/18d-evidence/seg1-report.md)）：回源三条、修法、5 个单测文件（工作树里 leader 逐文件重跑：drumRoll 19、entry 14、taikoPreempt 12、trackWidth 18、strongException 5，全绿）、新 spec 与两份既有 spec 的改写（staged）、五根拔线的干跑与单测级判别力。采纳，以下几处订正或追加：

- **滚动算法订正**：taiko 用的是 `OverlappingScrollAlgorithm`（`DrawableTaikoRuleset.cs:53` 设 `ScrollVisualisationMethod.Overlapping`；`Algorithms/OverlappingScrollAlgorithm.cs:21-27`：`visibleDuration = (len + offset)·timeRange / multiplier / len`），不是上面「官方」一节写的 `ConstantScrollAlgorithm`（那只在 Constant Speed 下用）。两者同形，本仓的 `lead = preempt × (1 + 余量/轨道宽)` 与之一致。leader 回源核过。
- **39d 的鼓卷用例划给本票第二段**：`tests/39d-taiko-legacy-texture-sizes.spec.ts:565-` 的 `rollCentreY`（`:596-601`）采的是双扣之后的中心行。它的注释（`:588-600`）当年把正确的 `barTop + barHeight/2` 判成「不是产品缺陷」，把断言改去迁就 D224。本票修好之后改回 `barTop + barHeight/2`，注释重写成「原值 → 新值 + 理由」，通道领先判据与阈值 40 不动。这个 spec 加进本票第二段的独占文件，第一段那样先在 staged 里改。
- **像素判据**：报告说颜色领先阈值与合成色是手算的，没在截图上标定。第二段第一次跑先读现场像素值，再定阈值，并把读数写进报告。**判定的性质不放宽**：读数与手算不符时，先查是几何错还是合成算错。
- **物件尺寸另开 18e**：官方 `TaikoHitObject.DEFAULT_SIZE = 0.475`（`TaikoHitObject.cs:17`），本仓打击音符与鼓卷都用 `barHeight × 0.5`（`TaikoPlayfieldRenderer.ts:720,786`），大约大 5%。它牵动打击音符、鼓卷、转盘与 39d 的贴图尺寸断言，不扩进本票。登记 D230 → 18e，排在本票之后（同一个文件）。

## 第二段验收（2026-10-19，leader）

第二段交付已收（[报告](../lane-reports-2026-10-01/18d-evidence/seg2-report.md)，证据在 [`seg2/`](../lane-reports-2026-10-01/18d-evidence/seg2/)）。**结论：接受，关票。** D224、D225、D226 核销。

- **实现方的读数**（报告原文为准）：
  - 新 spec 5 条在 head 上 5 红、在 fixed 上 5 绿；改写的 `22h2`、`18c`（3 条）与 39d 的鼓卷用例在 head 上各自红、fixed 上绿；39d 其余 9 条两边都过。
  - 五根拔线各红自己那条（`vertical-centre`、`capsule-end`、`entry-margin`、`tail-cap`、`hd-follows-appear`，逐条结果见报告的拔线表与 `seg2/runs/m1–m5.json`）。
  - 像素判据先读现场值再定阈值：内置胶囊 83,63,38、轨道条 19,19,27、导入皮肤主体 11,93,15、尾盖 125,11,49；端头 6 点与手算差 ≤ 1 px；判据没放宽。
  - 第一次跑 fixed 红的 3 条都出在 spec 自己（SV 比值心算错、长卷尾心与音符重合、拔线判别力不足），改 spec 与夹具后重跑，没有改产品。
- **leader 隔离复核**：副本 = HEAD `<pruned>` 加本票 12 个 `src/` 文件（6 个产品文件与实现方的 `fixed` 逐字相同，`diff -rq` 核过），spec 取工作树。`--gpu`，12 个文件 **58/58 通过**，9.8 min（`seg2/leader-recheck-18d.json`、`.log.txt`）。
- **提交态检查**（同一副本叠 HEAD 的 `tests/` 与本票 4 个 spec）：样式 exit 0；svelte-check 1170 个文件 0 错 0 警告；`tsc` node / tests / unit 都 exit 0；单测 **3748/3748**（`seg2/leader-tc-*.log.txt`）。
- **视觉**：实现方三轮，预测与观察在 `seg2/visual/`。leader 亲自看了 4 张：
  - `roll-…-long-head-at-target.guides.png`：头心在判定线上时胶囊左右缘落在两条黄线上（折成画布约 193 / 707，预测 193.1 / 706.9），上下缘贴红线、对中线对称；
  - `roll-…-short-mid.png`：短卷宽约为高的 2.1 倍，两端仍是完整半圆；
  - `skin-tail-…-long-head-at-target.guides.png`：导入皮肤主体从头心起、不向左伸出，尾盖接在尾心之后，右缘约 706.6；
  - `hd-…-hd-2-fade-half.png`：HD 下半透明的音符。
- **看图时另查出两处与官方不同（不在本票范围，已登记）**：
  - 导入皮肤的鼓卷没有头圆：官方皮肤里有 `taiko-roll-middle` 时鼓卷头是 `LegacyCirclePiece`（`TaikoLegacySkinTransformer.cs:109-113`）→ **D241 → 18e**；
  - 鼓卷「跟上节奏」的反馈：官方按最近的敲击数在 `#eeaa00` 与 `#cc6600` 之间换颜色（`DrawableDrumRoll.cs:140-153`、`:187-206`），本仓用命中比例调透明度 → **D240 → 18b**（故事 39 本来就在 18b）。
- **没验的**（报告原文）：胶囊范围 `[X − H/2, X + L + H/2]` 与出场余量 `barHeight/2` 是读官方源码的推理，没拿官方客户端实测；本仓 `scrollPxPerMs` 随 SV 的平方变（`convert.ts:125-138`），实现方没核官方——leader 已回源核实：官方对 SV 是线性的（`MultiplierControlPoint.cs:24`），本仓多乘了一次 SV，登记 **D242 → 18f**（新票）。22h-4 的 taiko HD 用例没跑（22h-4 未入库），由 22h-4 在本票之上跑。
