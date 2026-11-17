# c-break 报告：100 休息段覆盖层

分支 `impl/c-break`。证据在同名子目录 `c-break/`（`shots/`、`remote/`、`check-tail.txt`、`impeccable.json`）。

## 100：休息段覆盖层（做了；按整套 BreakOverlay 做，不止箭头）

### 核对
- 票面分诊说本仓没有任何休息段可见元素：`git grep -i 'BreakOverlay|BreakArrows|BreakInfo|RemainingTime' -- src` 开工时只有间奏判据（`localPlayingState.ts` 的 `isBreakTimeAt`），属实。
- 官方逐文件核对：`BreakOverlay.cs`（:27 淡入淡出 325、:29 条宽 0.3、:130-139 剩余比例与阻尼 40、:141-174 变换时间表）、`Break/BreakArrows.cs`（:14-22 常量、:90-106 Show / Hide）、`Break/RemainingTimeCounter.cs`、`BreakInfo.cs`、`BreakInfoLine.cs`、`GlowIcon.cs` / `BlurredIcon.cs`、`BreakTracker.cs:30-36`、`Player.cs:502-507`（挂在 failAnimationContainer 里、Clock = FrameStableClock）、`Player.cs:371-376`（`AllowGameplayOverlays` 恒 true：全树只有 `DrawableRuleset.cs:559` 一处定义，没有任何 ruleset 覆写，所以回放 / autoplay 与真人游玩一样显示，不需要分支）。
- 票面的一处小偏差：票面写「`Delay(b.Duration)` 后条宽回 0」。框架 `TransformSequence.Delay` 只推移序列当前时间（`TransformSequence.cs:387-391`），0 的瞬时变换落在 Start + Duration；模型按此实现，条宽在 Start + Duration 瞬间归 0（与淡出开始同刻）。
- 官方 `RemoveCompletedTransforms => false`（:34）：period 结束后（收窄终点之后）淡出与箭头滑出仍在走。`displayPeriodAt` 取「开始时刻不晚于当前时间的最后一个 period」对应这一点；`remainingFractionAt` 对应 `CurrentPeriod`（闭区间，之后为 0）。

### 实现
- `src/screens/breakOverlay/breakOverlayModel.ts`：纯函数（`breakPeriodsOf`、`displayPeriodAt`、`stateAt`、`remainingFractionAt`、`stepRemainingBar`）。区间常量复用 `localPlayingState.ts`（把 `MIN_BREAK_DURATION_MS`、`BREAK_FADE_DURATION_MS` 改为导出，没有第二份）；OutQuint 用 `design/officialEasing.ts`；阻尼用 `engine/clockInterpolation.ts` 的 `dampContinuously`。
- `src/screens/breakOverlay/BreakOverlay.svelte`：中央阴影、剩余时间条、倒计时、信息块、两层箭头；数据由谱面时间驱动（暂停即停）；z-index 6（`.hud` 5 与跳过按钮 8 之间），不在 HUD 里。
- `Gameplay.svelte` 只加 import 与一处挂载（`{#if scoreState}<BreakOverlay …/>{/if}`，失败演出中 `shown=false`）。
- 视差：`parallaxDriver.ts` 新增两个实例（amount −0.01 / −0.02），`BreakArrows.cs:37`、`:62`。
- i18n：`gameplay.break.current_progress` / `grade` 三语（官方 `BreakInfoStrings.cs:15,20`；准确率标签复用 `menuAccuracy`）。评级文本走全仓共用的 `rankLetter`（银色只换色，官方 `BreakInfoLine` 值色固定 YellowLight）。
- 局部 CSS 变量全部带 `--break-` 前缀并登记 `designTokenUsage.test.mts` 白名单。

### 与官方的有意差异
1. 图标：官方是 FontAwesome 字形（osu-resources，不可抄），这里是自画纯 ASCII SVG 单线 chevron。
2. 阴影：第三轮起不再近似，`shadowAlphaAt` 逐点复现官方着色器（见「第三轮」），再采样成位图（`shadowTexture.ts`，运行期生成 PNG data URI，不进仓库）。
3. 模糊层：第三轮起用 `mix-blend-mode: plus-lighter` 做加法混合（见「第三轮」）；官方是 BlueLighter 模糊副本、α0.7、`DrawOriginal = false`，一致。
4. 字体：`Numeric`（Venera）用基础字族令牌（同 `DrawableRank`）。

### 先红 → 改后
- 单测：`breakOverlayModel.test.mts` 10 条；先写测试时模块不存在（红），实现后 10/10。
- e2e：`tests/100-break-overlay.spec.ts` 4 条。
  - 先红（组件与模型已提交、尚未挂进 Gameplay，提交 c2af00cc）：远端 `c-break-100-red-1` 4 条全红，原因 `getByTestId('break-overlay')` element(s) not found（`remote/red-1.txt`）。
  - 改后：挂载后远端 `c-break-100-green-1`（<pruned>）3 过 1 红——红的一条是我的测试写错：断言了英文「CURRENT PROGRESS」，界面是 zh（`remote/green-1.txt`），去掉文字断言改读计算样式 `text-transform: uppercase`。
  - 终版 b85381e7 ×3：`c-break-100-green-x3b` 12/12（`rc=0`）。
- 本机读数与远端一致处：`__owGameplayTrackTimeMs` 8700 时倒计时 4、条宽比例 (11675−8700−325)/5675 = 0.467（截图里条长 178 px / 384 px ✓）。

### 视觉两轮 + 元件级 DPR 2
- `tools/local/shot.mjs c-break … --gpu`，5 个时刻（开始前 / 滑入 / 滑入完成 / 中点 / 淡出），1280×720 一轮、DPR 2 一轮。精选 PNG 在 `shots/`：中点、淡出中、滑入（DPR 2）。亲眼看过：版式与官方一致（倒计时在条上方、信息块在条下方、左右两对箭头指向中央、外侧一对是柔光模糊）；淡出时箭头回到屏外、条消失、数字与文字同步淡出。
- 前两轮之后的两处存疑（模糊箭头偏灰、阴影软硬）在第三轮处理，见下一节。
- impeccable detect：`[]`（`impeccable.json`）。

### 第三轮（leader 追加：plus-lighter 与阴影衰减对比）

**1. plus-lighter 能用，已改用。** 关键是层叠上下文：混合的背景是「最近的层叠上下文」。原先箭头在 `.break-overlay`（`z-index` + `container-type` 都会成层叠上下文）里面，`plus-lighter` 只会和该容器里的透明内容叠，等于没有。做法：把模糊箭头拆成 `.break-overlay` 的兄弟 `.break-additive`（自己 `z-index: 6`、`mix-blend-mode: plus-lighter`、自带 `container-type`，祖先链上没有层叠上下文），里面带 transform 的视差容器照常工作（混合元素的子节点有 transform 不影响）。DOM 顺序在 `.break-overlay` 之后，所以画在发光箭头之上，与官方 BreakArrows 里模糊层在后一致。

实测（`shots/round3-measure.txt`、`shots/r3-additive-*.png`）：把游玩画布临时提亮（`filter: brightness(9)`，底约 RGB 115,109,135），读左外侧模糊箭头中心 3×3 均值——无箭头 115,109,135；plus-lighter 203,210,236；normal 混合 157,167,183。plus-lighter 明显比 normal 亮，且 = 底 + 源，证明它确实与 WebGL 画布叠加。右侧同。注意：在原本的暗底（约 RGB 12–20）上，加法与正常混合只差 a·底 ≈ 个位数，两者肉眼几乎一样；加法的差别只在亮背景（谱面背景图）上显现，所以第二轮「偏灰」是暗底下的正确样子，不是缺陷。

**2. 阴影改成官方着色器的逐点复现，实测对得上。** 逐步代入框架（`CompositeDrawable.DrawNode.cs:115-146`、`sh_Masking.h:63-124`）：遮罩矩形外扩 260 → 600×524；CornerRadius = 2 + 260 + 12 = 274；BlendRange = 260；AlphaExponent = 2。每轴 |x|−26、|y|+12（后者恒正）⇒ `alpha = min(274/260 − hypot(max(0,|x|−26), |y|+12)/260, 1)²`，色 α 再乘 0.8。第二轮的椭圆渐变 `(1−ρ)²` 沿 y 轴碰巧一致，但沿 x 轴偏低（官方有一段 ±26 的平台、等距线是圆角矩形不是椭圆），如 x=100：官方 0.175 vs 旧 0.147。

对比方法：同一时刻开 / 关阴影各截一张，`a = (开 − 关) / (51 − 关)`（R 通道，灰 0.2 = 51）。采样 45 点（x = +150 的竖线上下各 13 点、y = +110 的横线 15 点），与官方 `0.8·alpha²` 比：最大偏差 0.022，8 位量化步长约 0.026，全部落在量化噪声内；两端到 0 的位置也对（竖线 |y| ≥ 195 px 为 0，横线 x ≥ 240 px 为 0，对应官方 262 / 300 单位 × 0.9375）。旧渐变在同一批点上系统偏低约 0.02–0.03。

单测：`breakShadow.test.mts` 2 条（先红：缺导出；后绿），手算期望含平台边 |y|=2、沿 y 轴 ((262−|y|)/260)²、沿 x 轴、对角、矩形外归零。

**第三轮后门禁**：`npm run check` rc=0，9642/9642；远端 `c-break-100-r3-1`（a6649c09，`remote/r3-1.txt`）`100-break-overlay` + `70` + `16c` + `07b` 共 39/39 过。impeccable detect 仍是 `[]`。

### 门禁（第一、二轮）
`npm run check` rc=0，9597/9597（`check-tail.txt` 为最近一次的末 20 行）。第一次我用 `| tail` 读到的 rc 是 tail 的，复跑用重定向读真实 rc，第一次实际红在 `designTokenUsage` 白名单，已修。

### 受影响面
`Gameplay.svelte`（挂载点）→ 远端回归 `c-break-100-reg-1`（b85381e7）`70-pause-cooldown-break`、`16c-skip-intro`、`07b-hud-argon` 共 35/35 过（`remote/reg-1.txt`）。i18n `gameplay.ts` 三语表新增 2 条。

## 旁支
- 休息段 [Start, End] 内 `isBreakTimeAt` 是闭区间而覆盖层淡入读 `trackTimeMs ≥ start`，两者一致，无问题；但两个休息段挨得很近（间隔 < 325 ms）时官方后一个 FadeIn 从前一个当时的 alpha 起，本模型直接取后者的时间表，未处理（谱面中极罕见）。
