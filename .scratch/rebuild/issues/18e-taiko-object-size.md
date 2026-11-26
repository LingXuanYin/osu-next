# 18e：taiko 物件尺寸照官方 `DEFAULT_SIZE`（追加票）

**Status:** done

**阻塞**：**18d**（同一个文件 `src/modes/taiko/TaikoPlayfieldRenderer.ts`，串行）。
**性质**：观感 parity 的缺陷，用户可见。比例照官方（「项目定位」三层 parity 的观感一层）。
**起因**：DEBTS **D230**。2026-10-19 18d 第一段实现方报出，leader 回官方源码核实。

## 现象（本仓 HEAD）

- 打击音符与鼓卷的直径是 `barHeight × 0.5`，强音符再乘 `STRONG_SCALE`（`TaikoPlayfieldRenderer.ts:720,786`）。
- 转盘半径 `barHeight × 0.42`（`:838`）。它在官方怎样定尺寸还没有核。

## 官方（leader 已核，`pinned-b11b274d`）

- `osu.Game.Rulesets.Taiko/Objects/TaikoHitObject.cs:17`：`DEFAULT_SIZE = 0.475f`；
- `osu.Game.Rulesets.Taiko/Objects/TaikoStrongableHitObject.cs:25`：`DEFAULT_STRONG_SIZE = DEFAULT_SIZE * STRONG_SCALE`。
- 其余（转盘、判定圈、`DrawableDrumRoll.cs:91` 的鼓卷高度，以及这些尺寸相对的是哪一层容器的高度）**开工时逐个回源核清**。

## 要建什么

1. 回源列出 taiko 每类物件与判定圈的尺寸常量，以及它们相对的容器，写成表，每行带 `file:line`。
2. 本仓逐项对齐。常量只留一份，由渲染器与测试的手算各自引用官方值，不 import 被测常量。
3. 导入皮肤路径下的贴图缩放，若以物件尺寸为基准，跟着改；`39d` 的尺寸断言写「原值 → 新值 + 理由」。

## 验收

1. 端到端：钩子或像素读出打击音符、强音符、鼓卷的直径与官方比例一致（相对轨道高），修前红、修后绿，每处拔线各红自己那条。
2. 回归：`18c-taiko-track-width`、`18d-taiko-drumroll-entry`、两个 39d、`22h2-taiko-preempt`、`gameplay-four-modes`，以及其余 taiko 相关 spec。
3. 视觉循环三轮：打击音符、强音符、鼓卷与判定圈的比例。

## 范围追加（2026-10-19，leader 验收 18d 时，DEBTS D241）：导入皮肤的鼓卷头圆

- **本仓**：导入皮肤分支（`TaikoPlayfieldRenderer.ts:792-807`）只画主体与尾盖，鼓卷头部什么也没有。
- **官方**：皮肤里有 `taiko-roll-middle` 时，鼓卷头是一个 `LegacyCirclePiece`（`TaikoLegacySkinTransformer.cs:109-113`，挂在 `DrawableDrumRoll.cs:132`），用打击音符同一套 `taiko-hitcircle` 与 overlay 贴图，颜色跟主体一起变（`DrawableDrumRoll.cs:199-205`）。内置外观（Argon）没有头圆，本仓那一侧不改。
- **做法**：导入皮肤分支在头心画一个与同帧打击音符同一套贴图、同一套尺寸规则的圆（复用打击音符的导入皮肤路径与 39d 的 `LegacyCirclePiece` 尺寸规则，先 grep 既有实现）；颜色跟主体同一个出处（D240 落地前就用主体现在的颜色）。尺寸随本票的 `DEFAULT_SIZE` 修正一起变。
- **验收**：导入皮肤（带 `taiko-hitcircle`）时鼓卷头心处有圆，包围盒与同帧打击音符一致；内置皮肤下不出现头圆；拔线必须红；视觉循环三轮。关票时核销 D241。

## 第一段审查（2026-10-19，leader）

第一段交付已收（[报告](../lane-reports-2026-10-01/18e-evidence/seg1-report.md)）。**结论：接受；先补三项（不开浏览器），再进第二段。**

- **核过的**（`pinned-b11b274d`）：摇铃本体 = `DEFAULT_SIZE`（`DrawableSwell.cs:67` 的 `RecreatePieces`，`:182` 乘 `RelativeChildSize`）；Argon 判定圈外圈 `DEFAULT_SIZE`、内圈 ×0.85，两圈都是白色加法混合、`Alpha = 0.1`（`ArgonHitTarget.cs:38-59`），上下两条短条宽 4、长 `1 − DEFAULT_STRONG_SIZE`、各向外偏 4（`:23`、`:26-35`、`:61-69`）。报告的尺寸表与官方一致。
- **裁定**：
  1. **摇铃缩到本体大小：照官方，采纳。** 实现方说这是观感风险最大的一处——但它是官方值，风险由视觉循环看，不是保留旧值的理由。旧的 0.84 环既不是官方本体（0.475），也不是官方 5 倍的目标环，是本仓自绘的近似。官方的目标环与扩张环另开 **18g**（D245）。
  2. **判定圈换成 Argon 圈：照官方，采纳。**
  3. **鼓面并进本票**：官方 `ArgonInputDrum` 是 `INPUT_DRUM_WIDTH`（180，`TaikoPlayfield.cs:32`）宽的 `AspectContainer`，整体 `Scale 0.9`（`ArgonInputDrum.cs:20`、`:40`、`:53`）⇒ 直径 162 单位 = `0.81 × barHeight`；内盘是外圈的 `1 − rim_size = 0.7`（`:36`、`:173`）。本仓外圈 = `drumWidth`、内盘 0.62（`TaikoPlayfieldRenderer.ts:769-770`）。只改渲染器画出来的尺寸，鼓面中心与 `layout.ts` 都不动。
- **要补的三项**（第二段之前，不开浏览器）：
  1. 鼓面照上面第 3 条改，单测手算官方值，加一根拔线。
  2. 判定圈的上下短条：官方没有设 `Blending`，是普通混合、白色、不透明；外层容器 `Masking = true`，向外偏的那 4 单位会被容器边裁掉。报告写的「白色加色」与官方不同，照官方改，单测钉住混合模式。
  3. 视觉预测补上鼓面与短条两项。
- **其余照报告**：常量单一出处、头圆复用 `layoutCirclePiece()`（只在导入皮肤同时带 `taiko-roll-middle` 与 `taikohitcircle` 时画）、`trackWidth` 单测改读 `hitTarget` 容器（性质与容差不变）、39d 那几条 4 px 容差分辨不出 0.5 与 0.475 由新 spec 的 0.5 px 钩子读数补上，都采纳。
- **不在本票、已登记**：摇铃的目标环与扩张环、鼓卷 tick → **18g**（D245、D246）；导入皮肤的鼓面、判定圈、轨道条、小节线、摇铃贴图 → **39j**（D247）；鼓卷颜色机制仍在 18b（D240）。

## 第一段补做验收（2026-10-19，leader）

补做交付已收（[报告](../lane-reports-2026-10-01/18e-evidence/seg1-followup-report.md)）。**结论：接受。**

- **鼓面尺寸**：外圈直径 `drumWidth × 0.9`（= `0.81 × barHeight`），内盘 = 外圈 × 0.7，常量 `INPUT_DRUM_SCALE`、`INPUT_DRUM_RIM_SIZE` 带官方出处；圆心不动。leader 回源核过：官方内层容器是 `Anchor.Centre`、`Origin.Centre`，再乘 `Scale 0.9`（`ArgonInputDrum.cs:48-53`），所以圆心就是 180 单位区域的中心。1280×720 的读数是外圈 151.875、内盘 106.3125、圆心 x 84.375，与 `barHeight` = 187.5 手算一致。
- **判定圈短条**：HEAD 的渲染器里本来就没有任何 `blendMode`（leader 用 `git show HEAD:` 核过），短条一直是继承混合、白色、不透明。第一段报告里的「白色加色」是报告写错了，代码没错。单测钉成「不是 `add`，且等于 `'inherit'`」，对应官方 framework 缺省的 `Inherit`。官方由容器裁掉的那 4 单位，本仓直接只画可见部分：1280×720 下条长 50.48、可见 46.73。
- **拔线**：m5（鼓面改回旧尺寸）只红鼓面那 5 条，m6（短条改成加色）只红短条那 4 条。m1 的红数从 14 变成 18，是因为新增的短条用例也依赖 `DEFAULT_STRONG_SIZE`，成立。
- **副本检查**：样式检查、svelte-check（1170 个文件 0 错）、三份 `tsc` 都退出 0；单测 3779/3779。
- **第二段要注意**：暂存 spec 里 E、F 两组的像素阈值是照预测写的，还没在真机上读过。
  - 第二段先用已知量校准仪器（例如先读一处尺寸已由钩子确认的元素），再看新断言。
  - 不许为了让读数通过而移动阈值，判的性质不变。
  - F 组若短条上方的扫描区里有别的白色 HUD，改扫描范围要写明理由。

## 范围追加（2026-10-19，leader 审第一段补做时，DEBTS D250）：鼓面照官方 Argon 的两半、中缝与象限闪光

- **本仓**：
  - 鼓面是 `taiko-kat`（蓝）与 `taiko-don`（红）两张贴图叠成整圆，静止 alpha 0.75。
  - 按键时 `flashDrum` 把动作压成「咚 / 咔」两类，`updateDrumFlash` 让整圈按墙钟亮 120 ms。
  - 动作本身带着左右（`centreLeft`、`rimRight`……），只是被丢掉了。
- **官方**（`osu.Game.Rulesets.Taiko/Skinning/Argon/ArgonInputDrum.cs`，leader 已核）：
  - **两半**：左右两个 `TaikoHalfDrum`（`:56-73`），各自 `Masking`（`:127`），只露出自己那半圆。
  - **静止底色**：外圈 `Gray(51)`（`:149`），内盘 `Gray(64)`、大小 `1 − rim_size`（`:171`）。
  - **中缝**：两条宽 `middle_split = 6`（`:46`）的竖条，外圈段 `Gray(38)`、内盘段 `Gray(48)` 且高 `1 − rim_size`，装在圆形遮罩里（`:74-99`）。
  - **闪光**：按下哪个动作，只亮那一半的那一圈（`:195-218`）。
    - 先 `FadeTo(min(alpha + 0.5, 1), 40, OutQuint)`，再 `FadeOut(750, OutQuint)`。单按一次峰值 0.5，连按叠加，封顶 1。
    - 亮色是水平渐变：咔 `(227,248,255) → (198,245,255)`、发光 `(126,215,253)` × 0.66；咚 `(255,227,236) → (255,198,211)`、发光 `(255,147,199)`（`:22-34`）。
    - 发光半径 50（`:163`、`:185`）；半鼓的高度扩到 2 倍，给发光留出遮罩范围（`:134`）。
  - **时钟**：鼓面在 `TaikoPlayfield` 里（`TaikoPlayfield.cs:60`、`:180`），而 `Playfield` 挂在 `FrameStabilityContainer` 之下（`osu.Game/Rulesets/UI/DrawableRuleset.cs:177-187`）。所以闪光走游玩时间：倍速时跟着缩放，暂停时冻结。
- **对应 spec 故事 43、44**：「分咚/咔两圈两半」「对应的鼓面象限都会立刻短暂变亮再回落」（`spec.md:225-230`）。18 号票关票时这两条只做到一半。
- **做法**：
  - 只改渲染器（`TaikoPlayfieldRenderer.ts`）与它的钩子读数。颜色、尺寸、时长、缓动都写在 `.cs` 里，可以照抄。
  - 圆用纯色几何画，不再用 `taiko-don` / `taiko-kat` 贴图。那两张生成贴图若别处不再引用，在报告里列出，不删；导入皮肤的鼓面归 39j（D247）。
  - 发光怎么画（滤镜，或生成的径向渐变贴图）由实现方定；生成的 SVG 保持纯 ASCII。
  - 闪光的进度从游玩时间推进，不读 `performance.now()`。缓动复用 `src/storyboard/easing.ts` 的 `applyEasing`，不新建缓动模块。
  - Single Tap 拦下的按键现在不闪（渲染器里拦截分支的注释），实现方回源确认官方是否一致，写进报告。
- **验收**：
  - 钩子读出四个象限各自的 alpha。
  - 按左咔只亮左外圈，其余三块不动；单按一次，被敲的那块 40 ms 内升到 0.5，再用 750 ms 降回 0，按游玩时间算（DT 下墙钟时长是 2/3）；暂停时冻结。
  - 拔线：象限压回两类、闪光改回墙钟、中缝不画，各红自己那条。
  - 视觉循环里亲眼看两半、中缝和一次闪光的峰值帧。
  - 关票时核销 D250。

## 第一段第二次补做验收（2026-10-19，leader）

交付已收（[报告](../lane-reports-2026-10-01/18e-evidence/seg1-followup2-report.md)）。**结论：接受，进第二段的队列。**

- **鼓面照官方 Argon（D250）**：
  - 纯色几何：左右两个半鼓，用半平面遮罩裁开，再加中缝。底色、中缝色、渐变色标、发光颜色都照官方；半鼓里的绘制顺序照官方，依次是咔底、咔闪光、咚底、咚闪光。
  - 发光用 33 层同心加色圆叠出框架 Glow 的衰减曲线（实现方回源读到离圆边 d 处 alpha = (1 − d/50)²）。第二段视觉循环里若看到色带，改成径向渐变。
  - 闪光时序：按下时取当前 alpha 作起点，40 ms OutQuint 升到 min(起点 + 0.5, 1)，再 750 ms OutQuint 降到 0（`applyEasing(13)`）。只由 `render(…, trackTimeMs)` 推进，暂停冻结；回退到按下之前就丢弃这次闪光。连按叠加，封顶 1。
  - 钩子 `drum` 新增 `halves`、`split` 与四个象限的 `alpha`（`rimLeft` / `centreLeft` / `centreRight` / `rimRight`）。
- **Single Tap 拦下的按键不闪，与官方一致**：实现方给了证据链，leader 抽核过。`TaikoModSingleTap.cs:49` 把拦截器加到 `KeyBindingInputManager` 末尾；框架 `KeyBindingContainer.cs:66-70` 把输入队列反过来，于是拦截器排在最前；`PropagatePressed` 用 `FirstOrDefault`，在第一个返回 true 的处理者处停下（`:322-342`）。
- **`taiko-don` / `taiko-kat` 贴图**：鼓面不再引用，但打击音符、鼓卷头圆和池化精灵仍在用，不是孤儿。
- **单测与拔线**：
  - `drum.test.mts` 21/21，OutQuint 的几个取值是手算的字面数；全部单测 3800/3800。
  - 新增三根拔线各红自己那几条：象限压回两类红 6 条，闪光改回墙钟红 12 条，中缝不画红 5 条。m1–m6 重跑结论不变。
- **暂存 spec**：新增 `18e-taiko-drum-flash.spec.ts`，三条用例：
  - G1 只亮被敲的那一象限，降段对游玩时间线性化；
  - G2 DT 下墙钟时长是 2/3；
  - G3 暂停冻结。

  `18e-taiko-object-size.spec.ts` 的 E 组改为扫灰色游程。像素阈值照预测写，第二段先校准（见上一节）。
- **18d spec 的三处 `H`**：实现方写了重放脚本，默认干跑、每处必须恰好匹配 1 次。18f 入库后对新版本干跑，再 `--apply`。
- **报出的差异**：官方看回放和自动游玩时鼓面也会闪，本仓只在真实输入时闪。leader 回源核实成立，登记 **D252 → 25e**（新开），不在本票。

## 第二段审查与关票（2026-10-21，leader）

[brief](../lane-reports-2026-10-01/18e-evidence/seg2-brief.md)；[实现方报告](../lane-reports-2026-10-01/18e-evidence/seg2/report.md)（sonnet xhigh，工作树 `.claude/worktrees/18e-seg2`）。提交 `5e94dfc`（`lane/18e-seg2`），与第一段的 `0f66385` 一起由 `<pruned>` 并进集成分支。**结论：接受，关票；D230、D241、D250 核销。**

- **校准**（票面「第一段补做验收」）：
  - 实现方先拿精确已知尺寸的 SVG 参考图，走和 spec 同一条读法（截图、解码、扫游程），测了三种视口与 DPR。查出游程扫描给的是命中像素的下标，右 / 下边缘少算 1 px，读数贴着 2 px 容差。
  - 只改 18e spec 里的换算（`end + 1`），容差、判据、被判的性质都没动；改完误差 −1.10 … +0.72 px。
  - 判定圈的加色亮度没能独立校准：SVG `plus-lighter` 与逐层加色不是同一种合成。这一项只有产品读数（49 / 25 / 0 / 50），落在原容差之内。接受，缺口照实记在这里。
  - F 组扫描区里没有别的白色 HUD，扫描范围没改。
- **视觉循环里查出两个产品缺陷，同票修掉**：
  - **发光偏暗、有台阶**：33 层同心加色圆每层在 RGBA8 里单独舍入，外圈的层不到半级就整层丢掉，比官方 `(1 − d/50)²` 暗约 20%，到 80% 半径就截断。改成运行期烘的径向纹理（`drumGlowBake.ts`，不是二进制素材）加一个加色精灵，一次混合只舍入一次。
  - **右半鼓圆心行有一道细线**：Pixi 的圆按扇形剖分，起点那条半径上有接缝，右半的接缝原来落在保留的一侧。改成右半图形转 π、渐变色标反向。
  - 两处各加一根拔线（m10、m11）。leader 亲自看了第 1、2 轮的 ×6 差分图（`seg2/visual/r1-glowdiff-x6.png`、`r2-…`）：第 1 轮的发光一圈圈台阶清晰可见，第 2 轮平滑，外沿更远。
- **官方核对：发光越过轨道条上下沿，与官方一致**（leader 回源）。
  - 官方 `TaikoHalfDrum` 是 `Masking = true`，但 `Height = 2f`，注释是「Extend maskable region for glow」（`ArgonInputDrum.cs:127-134`），遮罩外沿离圆心 180 单位（局部，缩放前）；外层 `Left overlay` 不遮罩（`TaikoPlayfield.cs:71-82`）。
  - 发光外沿离圆心 90 + 50 = 140 单位，所以官方只在中缝处裁开。本仓的半平面遮罩在发光范围内与它等价。
- **拔线**：leader 用自己的脚本从原始 Playwright JSON 逐根读了一遍（[`seg2/leader/mut-matrix.txt`](../lane-reports-2026-10-01/18e-evidence/seg2/leader/mut-matrix.txt)）。
  - m1–m11 的红绿与报告的表逐条一致。
  - 每个拔线副本的渲染器与工作树只差拔线那 2–6 行，`drumGlowBake.ts` 逐字相同。
  - spec 取自工作树，全在最后一次修改 spec 之后才跑。
- **head**：新 spec 12 条里红 11 条。余下一条「内置皮肤没有头圆」是纯负判据，在 head 上本来就成立，由 m4 覆盖。
- **回归**：leader 在终态上复跑了同样 9 个文件，40/40（5.4 分钟，D3D11 硬件渲染，[`seg2/leader/log-lead.txt`](../lane-reports-2026-10-01/18e-evidence/seg2/leader/log-lead.txt)），与实现方那次一致。
- **`npm run check`**：直接证据是实现方那次。
  - 20:23:51Z 在终态上跑（最后一次修改在 19:49Z）：`EXIT=0`，单测 3833/3833。
  - leader 没有重跑：浏览器通道已交给 16b，`check` 吃 CPU，会干扰它的计时用例。
  - leader 核过：并进集成分支之后，`src`、`tests` 与 `lane/18e-seg2` 逐字相同（`git diff` 0 行）。16b 并入时 leader 会在合并态上整条重跑。
- **leader 亲自看的 PNG**（第 3 轮）：
  - `flash-centreLeft_rimRight-1920x1080`：只亮被敲的两块，发光平滑、在中缝处裁成直边；
  - `builtin-1280x720__all-hit-at-target`：物件、判定圈短条、摇铃比例正常；
  - `imported-1280x720__roll-head-at-target.zoom`：头圆在，包围盒与主体高一致。但见下一条。
- **新发现，登记进 D240 的现状**：导入皮肤的鼓卷头圆以判定线为界一半浅、一半深（`seg2/visual/r3-imported-1280x720__roll-head-at-target.zoom.png`）。
  - 原因：鼓卷容器的 alpha 取 `0.45 + 0.55 × 已判 tick 比例`，这正是 D240 记下的那个近似。它让头圆也半透明，右半露出了底下的主体。
  - 官方：头圆不透明，画在主体之上；「跟上节奏」是颜色插值，主体和头一起 `FadeAccent`（`DrawableDrumRoll.cs:187-205`），不动 alpha。
  - D240 改成颜色插值后这个现象自然消失。归 18b，不在本票。
- **遗留，接受**：
  - `39d-default-skin-unaffected` 的 4 px 容差分辨不出 0.5 与 0.475。尺寸改回旧值由 18e 的 A 组负责，m1 下红。
  - G4（发光剖面）只在 1280×720 DPR1 上跑，其余视口由视觉循环和单测覆盖。
