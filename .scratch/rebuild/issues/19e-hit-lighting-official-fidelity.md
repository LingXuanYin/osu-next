# 19e：打击发光的官方观感收敛（软边辉光 + 半径随 CS 变）（追加票）

**Status:** done

> ✅ **2026-10-06 关闭**（`202881c`）。目标经下文「范围订正」改为 **Argon**（`ArgonHitExplosion.cs`），上文以 Default 为目标的各节作废、留作历史。见文末「关票记录」。

**阻塞于**：**无**（19d 已于 2026-10-01 提交 `e35169b` 关闭，同一渲染器 `src/modes/catch/CatchPlayfieldRenderer.ts` 现已释放；本票可立即开工）。
**性质**：观感 parity 收敛。**起因**：19d 修复轮 1 的 D40 复核——半径的 **scale 空间错配已修**（调用点改传
`transform.scale * 0.5`，36px → 18px），但修完仍与官方有**两处真实残留**，当时记录为「另开票」却**一直没开**。
DEBTS D40 的承接方因此没有落点（违反登记规则 3），本票即为该落点。**本票不重开 D40**：D40 的错配已修并验证。

**顺带承接（同文件、必须同批，别分两批并发写）**：DEBTS **D37**（`legacyTextureSize.ts:13` 的「官方 `WithMaximumSize` 居中裁切」两份重复实现，
catch 侧 `CatchPlayfieldRenderer.ts:759` 硬编码 `TEXTURE_MAX_DISPLAY_SIZE = 160`，调用点 `:963`；把 catch 侧改为 import 共享实现即可，行为等价）
与 **D38**（19d 修复 1 使 hit lighting 条目生命周期拉长到整份谱面 ⇒ 每帧 O(notes) 扫描 + 一次数组分配；量级可忽略，改法是原地压缩 + 按 `startTimeMs` 二分）。
两者都是「同一个文件的下一个动它的人」，2026-10-01 按登记规则 2 由角色式承接方改为本票具名承接；**若本票不做，顺延到下一个动该文件的票，不得静默丢**。
⚠️ 三者（发光半径、裁切函数、条目生命周期）**改的是同一个文件的不同区域**，务必**一次改完、一次验证**，不要拆成三轮各自跑一遍云。

## 背景（数值来自 DEBTS D40，均已两次订正，勿凭记忆重写）

官方 `DefaultHitExplosion.cs`：容器 `Size = new Vector2(20)`；子容器 `largeFaint` 初始 `Size = (0.8, 0.8)`，
`ResizeTo(largeFaint.Size * new Vector2(5, 1), 400ms, Easing.OutQuint)` ⇒ 相对 20 单位盒子得
**宽 80 单位、高 16 单位** ⇒ 官方**半宽 40 单位、半高 8 单位**（是扁的，不是圆盘）。
再乘 `Animate(entry)` 的 `Scale = entry.HitObject.Scale = CalculateScaleFromCircleSize(CS)`
（`LegacyRulesetExtensions.cs:46`）= `(1 − 0.7 × DifficultyRange(CS)) / 2`，其中 `DifficultyRange` 是**单参**重载
`IBeatmapDifficultyInfo.cs:72` = `(CS − 5) / 5`（**不是**四参分段重载）。本仓 `src/difficulty/catch/scale.ts`
的 `csToScaleNoFudge` 同式。

半宽（px）= `80 单位 ÷ 2 × scale(CS) × 1.5 px/单位` = `60 × scale` px：

| CS | scale | 官方半宽 | 本仓（恒 18px） |
| --- | --- | --- | --- |
| CS4 | 0.57 | 34.2px | 窄 47% |
| CS5 | 0.50 | 30.0px | 窄 40% |
| CS6 | 0.43 | 25.8px | 窄 30% |

两者在 **CS≈7.9** 才等宽，之下本仓一律更窄。

## 前提订正（2026-10-05，19e 实现方在开工前核实；leader 已逐条复核 1、4、5、8，**订正 2/3 的着色器数值待独立复算**）

> 均为 `git show pinned-b11b274d` / `pinned-framework-2026.629.0` 亲验；实现方复算脚本 `<remote-workdir>/.tmp/19e-derive/{glow,run}.mjs`。
> 本节**只追加、不改写**上文——被推翻的句子在各条末尾逐一点名，读上文时以本节为准。
> **订正 5（皮肤目标）由 leader 另行裁定**，裁定结果追加在本节末尾。

**订正 0（出处路径）**：官方文件是 `osu.Game.Rulesets.Catch/Skinning/Default/DefaultHitExplosion.cs`，不是 `…/UI/DefaultHitExplosion.cs`（「出处」节第 1 条）。

**订正 1（推翻「半宽 = 60 × scale(CS)」的缩放链）**：发光的总缩放是 `S × 2S`，不是 `S`。
- `DefaultHitExplosion.cs:76` `Scale = entry.HitObject.Scale` = S（`CatchHitObject.cs:155` → `LegacyRulesetExtensions.cs:46,58`，`DifficultyRange` 单参 `IBeatmapDifficultyInfo.cs:72`）。
- 它的祖先 `hitExplosionContainer` 是 `Catcher` 的直接子节点（`Catcher.cs:161-165`）；`Catcher.Scale = calculateScale(difficulty)`（`:318`）= `CalculateScaleFromCircleSize(CS) * 2`（`:495`）= 2S。
- 只有 `caughtObjectContainer` 被抵消（`:357` `Scale = 1 / Scale.X`），也只有它被 proxy（`:178`）；`hitExplosionContainer` 两者都没有 ⇒ 承受接盘缩放。
- ⇒ 1 个本地单位 = `2S²` 谱面单位 = `2S² × transform.scale` px（1280×720 下 `transform.scale = 1.5`）。

| CS | S | 旧（票面）px/单位 = 1.5S | 新 px/单位 = 3S² | 「40 单位」旧→新 |
| --- | --- | --- | --- | --- |
| 4 | 0.570 | 0.855 | 0.975 | 34.2 → 39.0px（+14%） |
| 5 | 0.500 | 0.750 | 0.750 | 30.0 → 30.0（**两式唯一重合点**） |
| 6 | 0.430 | 0.645 | 0.555 | 25.8 → 22.2px（−14%） |
| 7.9 | 0.297 | 0.446 | 0.265 | 17.8 → 10.6px（−41%） |

被推翻的票面句：「背景」节的半宽式与三行表、「两者在 **CS≈7.9** 才等宽」、要建什么 3 的「`60 × scale(CS) × 1.5 ÷ 2`」。

**订正 2（推翻「官方是扁的 80×16、半宽 40 单位」作为可见量）——数值待独立复算**：`largeFaint` 是**空的** `CircularContainer`（`DefaultHitExplosion.cs:36-43`），画面上只有它的 Glow 边缘效果；80×16 只是遮罩矩形，**不是可见边缘**。
- Glow 绘制：`CompositeDrawable.DrawNode.cs:118-164`（效果矩形 = 遮罩外扩 `Radius` `:123`；圆角 = 容器圆角 + Radius + Roundness `:130`；`BlendRange = Radius` `:134`；`AlphaExponent = 2` `:135`；加法 `:142`；颜色 alpha 乘 DrawColour alpha `:147-150`）。着色器 `sh_Masking.h:15-38`、`:93-111`。
- 实现方复算（已用「100×100 盒、Radius 10：边界 1.0 / 外 5 → 0.25 / 外 10 → 0」校准）：

| 层（出处） | 盒（本地） | Glow R / Roundness | 颜色 alpha | 中心系数 | 可见半径 x / y（本地） |
| --- | --- | --- | --- | --- | --- |
| largeFaint t=0（`:88`） | 16×16 | 200 / 160（`:104-110`） | 0.3（`:107`） | 0.502 | 171 / 171 |
| largeFaint t≥400ms（`:89-90`） | 80×16 | 同上 | 0.3 | 0.665 | 203 / 185（宽高比 **1.10**，不是 5:1） |
| smallFaint（`:44-51`） | 20×20 | 50 / 20（`:112-118`） | **1.0**，`ValueAt(0.6, obj, White)` | 1.000 | 57.5 / 57.5 |
| directionalGlow1/2（`:52-69`） | 0.2×200 | 40 / 100（`:120-126`） | **1.0**，`ValueAt(0.4, obj, White)` | 1.000 | 40 / 98，各旋 ±15°（`StatelessRNG` 种子 4/5，`:93-95`） |

- largeFaint 另有自身 `FadeOut(800)` 线性（`:91`），乘在容器包络 `FadeInFromZero(50).Then().FadeOut(400, Out)`（`:97`）之上；本仓 `hitLightingAlpha` 只建模了后者。

被推翻的票面句：「背景」节「官方半宽 40 单位、半高 8 单位（是扁的，不是圆盘）」作为可见几何；验收 2「实测半径与 `60 × scale` 的偏差」与「按官方扁的比例检查」；残留 (a) 中「官方主体是 largeFaint」。

**订正 3（`HIT_LIGHTING_PEAK_ALPHA = 0.3` 的含义）**：0.3 是 largeFaint 的**颜色**不透明度（`:107`）。官方渲染出的 largeFaint **中心**不透明度约 0.3 × 0.665 ≈ 0.20（数值待独立复算）。⇒ 红线「保持峰值不透明度 0.3」若指**渲染峰值**，与官方相悖——见本节末尾 leader 裁定。

**订正 4（largeFaint 不是主体）**：四层都是加法混合（各层 `Blending = Additive` `:42/:50/:59/:68`，且 Glow 由 framework 强制加法 `CompositeDrawable.DrawNode.cs:142`）。smallFaint 与两条 directionalGlow 颜色 alpha 1.0，是画面上的亮核与竖向光柱；largeFaint 最暗。只做 largeFaint 的「软边」不能让观感收敛。

**订正 5（目标皮肤）**：spec 故事 309（`spec.md:1169`）/ 473（`spec.md:1575`），裁定 Q8/Q24：「内置外观对齐 Argon」。Argon 的 catch 是**整套**替换（`CatchArgonSkinTransformer.cs:24-37`：HitExplosion / Catcher / Fruit / Banana / Droplet），其打击发光 `ArgonHitExplosion.cs` 结构不同：`tallExplosion`（Width 0.1，Glow R15 Ro15，颜色满不透明）+ `largeFaint`（Glow R50，`ValueAt(0.2)`）；`FadeOutFromOne(400)`（`:98`）；非水滴时 `tallExplosion.ScaleTo((1.1, 20 × clamp(combo/200, 0.35, 1.125)), 200, OutQuint).Then().ScaleTo((1.1, 1), 600, In)`（`:100-108`）。19d/19e 对齐的是 Triangles 的 `DefaultHitExplosion`，**两张票都没有「为何选 Default」的决定记录**。

**订正 6（次要几何，同一条链）**：发光中心在接盘线**上方** 10 本地单位（盒高 20、`BottomCentre`，`DefaultHitExplosion.cs:27-29`；Argon 同 `ArgonHitExplosion.cs:30-32`）⇒ ×2S²·transform.scale，CS4 约 9.7px；本仓画在 `CATCHER_LINE_Y` 上。横向 `X = entry.Position`（`:75`）位于接盘缩放空间 ⇒ 实际 ×2S，本仓 ×1，仅 CS5 重合。

**订正 7（D40「与 plate/dropped 同一条 `× 0.5` 链」无官方依据）**：plate/dropped 的 0.5 是 `caught_fruit_scale_adjust`（`Catcher.cs:86`，`:377` 只乘在放盘物件上）；打击发光没有这个因子。推导应写成 `本地单位 × S × 2S × transform.scale`。

**订正 8（夹具 CS）**：19d/19b 夹具是 **CS4**（`tests/helpers/catch19d-fixtures.ts:23` 默认 4、无调用方覆盖；`catch19b-fixtures.ts:77/120/173/257/306`）。源码注释 `CatchPlayfieldRenderer.ts:1654`「CS5 ← 本夹具」有误（leader 已核）。

**验收 2 改写（实现方建议，leader 采纳其判别轴）**：仅 CS5 的夹具**无法**区分新旧两式（两式在 CS5 恒等）。改为同一夹具只改 CS（CS4 / CS5 / CS6），在固定亮度阈值下测发光沿接盘线方向的**水平**半宽（有发光帧减无发光帧，同一暂停位置），断言**比值**等于 px/单位之比：CS4/CS6 = 1.757、CS4/CS5 = 1.300、CS5/CS6 = 1.352，各 ±5%（旧式预测 1.326 / 1.140 / 1.163 必须落在界外）。拔线：槽位副本改回旧式 ⇒ 比值断言红。具体阈值/形状断言随订正 5 的裁定而定。

## 范围订正（2026-10-05，leader 裁定；已过 advisor，事实逐条回参照树复核）

> 本节**取代**上文「背景」「两处残留」「要建什么」「验收条件」「红线」中以 `DefaultHitExplosion` 为目标的部分；
> 上文原样保留作历史（**已作废目标**），读本票以本节为准。「前提订正」节的订正 1/6/7/8（缩放链、几何偏移、`×0.5`、夹具 CS）**与皮肤无关，继续有效**。

**目标改为 Argon：`osu.Game.Rulesets.Catch/Skinning/Argon/ArgonHitExplosion.cs`。**
- 依据：spec 309/473（Q8/Q24「内置外观对齐 Argon」）+ drafts/09 §2.4/§2.5（我方回退终点是 Argon）。
- 「票 > spec」不适用：19d 票面只写「hit lighting 按官方」（`19d-catch-plate-stack.md:11,18-19`），「官方 = DefaultHitExplosion」是 19d 实现方自行解析，
  19d、19e、D40 与源码注释**都没有「为何不是 Argon」的决定记录** ⇒ 这是**无决定的继承**，不是对 spec 的有意收窄。
- 另：官方 `HitExplosion.cs:21` 的 `_ => new DefaultHitExplosion()` 只在 Triangles 下可达；我方回退终点是 Argon ⇒ Default 在本产品**无可达路径**。

**Argon 爆炸的官方结构**（`ArgonHitExplosion.cs`）：Size 20、`BottomCentre`（`:30-32`）；`tallExplosion`（`Width 0.1`，Glow R15 Ro15，颜色 = 物件色、**满不透明** `:71-78`）+
`largeFaint`（Glow R50，`ValueAt(0.2, 物件色, 白)` 满不透明 `:80-86`）；两层 `Hollow = false`（遮罩矩形内部也被覆盖）；整体 `FadeOutFromOne(400)`（`:98`，**无淡入**）；
非 Droplet（`TinyDroplet : Droplet`；Banana 不是 Droplet）时 `tallExplosion.ScaleTo((1.1, 20 × clamp(ComboAtJudgement/200, 0.35, 1.125)), 200, OutQuint).Then().ScaleTo((1.1, 1), 600, In)`（`:100-108`）。
**混合**：Glow 由 framework 强制加法（`CompositeDrawable.DrawNode.cs:142`，与容器 `Blending` 无关）⇒ 我方保持 `blendMode = 'add'`。

**红线「不碰 `HIT_LIGHTING_PEAK_ALPHA = 0.3`」撤销**：该红线要求「给出官方出处反驳」——Argon 两层颜色都满不透明（`:71-86` 无 `.Opacity`）即是出处。
连同 `HIT_LIGHTING_WINDOW_MS = 450`（Default 的 50+400）与「峰值处 alpha = 1」：`CatchPlayfieldRenderer.plateStack.test.mts:411-424` 三条 D40 钉定、以及 `:289-308` 四条 `hitLightingAlpha` 时序测试（Default 的 50ms 线性淡入 + 400ms `Easing.Out` 淡出；Argon 是 `FadeOutFromOne(400)`，**无淡入、默认缓动 = 线性**）**全部按「改既有断言」处理**（原值 → 新值 + Argon 出处）。

**订正 2/3 的着色器数值已独立复算吻合**（2026-10-05，opus 核实方未读实现方推导与 leader 基线，逐行移植 `sh_Masking.h` 的 `getRoundedColor`/`distanceFromRoundedRect`，二分求根与闭式解 4 位小数一致，float32 模拟最大差 6.5e-7）：
largeFaint t=0 中心系数 0.502155 / 可见半径 171.397；终态 0.665040 / 203.397 × 185.022；smallFaint 57.460；directionalGlow 40.100 × 98.022——与上文「前提订正」订正 2 的表**逐格相同**。
同一份复算给出的 **Argon 两层**（本地单位，Size 20）：`tallExplosion` 盒 2×20、着色器圆角 r = 0+15+15 = 30、静止可见半径 15.58 × 21.53，**glow 随 `ScaleTo` 一起拉伸**（距离在缩放前的本地空间里量，`DrawNode.cs:97`）⇒ 峰值 y 向 150.7（combo 钉底 0.35）/ 484.5（封顶 1.125）；
`largeFaint` 盒 20×20、R 50、可见半径 60、系数 1 的核心 10，盒外按 `(1 − d/50)²` 衰减。原文 `.tmp/19e-indep-glow/report.md`（脚本 `glow.py`，复跑输出与 `tables.out.md` 逐字相同）。

**本票范围（修订后）**：Argon 两层爆炸 + S×2S 缩放链 + 竖直偏移 + 横向 ×2S + 条目数据加 `ComboAtJudgement` 与「是否 Droplet」+ D37 + D38。
catch 其余内置元素（接盘/果实/香蕉/水滴）→ Argon：**D62 → 19f**（本票之后，同一文件）。

**其余红线不变**：不得把软边做成「更大的半透明圆」充数；不引入 `ppy.osu.Game.Resources` 的贴图名/着色器名；不与他票并发写 `CatchPlayfieldRenderer.ts`。验收 6（D37/D38 核销义务）不变。

**验收的判别轴改为 combo**（区分 Argon 与 Default 的是随 combo 变的竖条高度与无淡入）：扫 combo 10（钉底 0.35）/ 200（1.0）/ ≥225（封顶 1.125），竖条高度比按公式预测，拔线（去掉 combo 依赖）必须红；
「前提订正」节的 CS4/CS5/CS6 比值断言保留，作 S² 链复核。亮度剖面取竖条横切与 largeFaint 横切各一条。视觉循环 ≥3 轮不变。

## 两处残留（本票要收敛的）

- **(a) 硬边实心圆盘 vs 官方的软边低不透明度辉光。** 官方主体是
  `Interpolation.ValueAt(0.1f, objectColour, White).Opacity(0.3f)`，外加 `EdgeEffect` Glow `Radius=200` 的
  **径向衰减**软边；本仓是 `visual.circle(0,0,radiusPx).fill({color})` 的**满不透明度硬边**圆盘。
  不透明度峰值已在 D40 对齐（`HIT_LIGHTING_PEAK_ALPHA = 0.3`），**软边完全没有**。
  ⇒ 即便半径与不透明度都对，重叠区注入的光**仍比官方多**，且边缘是硬的。
- **(b) 扁平常数 24（恒 18px）vs 官方随 CS 变。** 本仓半径不随 CS 变化。⚠️ **24 是占位值，不是经过论证的基线**
  （2026-10-01 订正：原始出处 `19d-plan-r1.md:245`「比如 24px，**不需要精确匹配官方发光半径**」；
  后来两版注释追认的「照官方半宽定的」「按实测 sphere 直径定的」**都无依据，均已撤销**）。
  **改常数不是本题的默认解**：单改一个值只会把高 CS 那端推坏，而且它**没有任何测试钉住**（钉定断言只覆盖 alpha 侧）。
  正确方向是让半径**随 CS 变化**，成为有依据的量，而非调这个占位大平值。

## 要建什么

1. 逐项列官方规则表（每行出处）：`DefaultHitExplosion` 的容器尺寸 / 子容器比例 / `ResizeTo` 的时长与缓动、
   `Opacity(0.3f)` 的来源、`EdgeEffect` Glow 的 `Radius=200` 与其它参数、各层是**加法**还是普通混合。
2. **(a)** 用 Pixi 侧手段做出软边（径向渐变纹理 / blur / 多层同心圆按半径衰减），**保持峰值不透明度 0.3 不变**
   （那是 D40 已对齐的量，别回收）。写出选择与实际衰减曲线。
3. **(b)** 让半径按 `60 × scale(CS) × 1.5 ÷ 2` 之类的推导随 CS 变化，**与 plate/dropped 同一条 `transform.scale * 0.5`
   调用链约定保持一致**（D40 的修法就是把这三条链统一）；给出新公式与旧平值在 CS4/5/6 的对照。
4. 保留并更新 `updateHitLightingVisual` 的推导注释：旧结论（1.5 px/单位、两条残留）**不要删**，本票在其上追加
   收敛后的实测值；`HIT_LIGHTING_PEAK_ALPHA = 0.3` 的钉定断言保留。
5. 若半径改为随 CS 变，检查 `radiusPx` 的**唯一口径**：本仓 `HIT_LIGHTING_*` 常量与单测钉定值要跟着更新，
   且**不得**让 19d 的 11 条 spec 变红（见验收 4）。

## 验收条件

1. 🔴 端到端（云端真实 GPU、自造谱面）：**软边**——横切发光圆心取一维亮度剖面，边缘应为**渐变**
   （给出若干采样点与单调性断言），而非 HEAD 的**阶跃**；**拔线**（退回硬边 `fill()`）该剖面断言整条红。
2. 🔴 **随 CS 变**：至少 CS4 / CS5 / CS6 三个夹具下，实测半径与 `60 × scale` 的偏差在给定界内（写算式与界），
   并按官方**扁**的比例检查（若仍画圆盘，明确记录该近似并在票面写明为何接受——**不许默认忽略**）。
3. **视觉 ≥3 轮**、独立目录、**predictions 先于 PNG**；用具备读图能力的模型亲眼看 PNG。
   重点看：软边是否像辉光、低 CS 下是否明显更宽、与官方截图的**结构**对照。
   （本机无浏览器，一律云 GPU；无 GPU 机器不得用来解释缺陷。）
4. **回归**：`tests/19d-catch-plate-stack.spec.ts`（11 条，半径/不透明度钉定断言可能需同步更新）、
   `tests/19b-catch-dash-afterimage.spec.ts`、`tests/39c-catch-gameplay.spec.ts`；`npm run check` 0 红。
5. 常量与曲线只认源码推导 + 实测；**不得**为了让截图好看而调。
6. **D37 / D38 的核销（本票的承接义务，不是可选项）**：本票**完成**则逐条核销并写证据；
   **不完成**则必须把承接方改成**另一个具名票**再关本票。**不得**写回「顺延到下一个动该文件的票」——
   那正是登记规则 2 扩写要消除的角色式承接方（会把欠账重新变成孤儿，19e 自己就是这么被补开出来的）。
   ⇒ 本票**不得**在 D37/D38 仍挂着「承接方 = 19e」的状态下关闭。

## 红线

- **不碰 `HIT_LIGHTING_PEAK_ALPHA = 0.3` 的既有结论**（D40 已对齐官方 `.Opacity(0.3f)`），除非给出官方出处反驳它。
- **不得把软边做成「加一层更大的半透明圆」**充数——那仍是硬边，验收 1 的剖面会拆穿。
- 素材边界同 CLAUDE.md：**不得**引入 `ppy.osu.Game.Resources` 的任何贴图名 / 着色器名；纹理须运行期生成。
- 本票与 19d **不得并发**写 `CatchPlayfieldRenderer.ts`。

## 出处

- DEBTS **D40**（残留 (a)/(b) 的数值与两次订正记录）；19d 修复轮 1 的 R1 复核 `.tmp/19d-cloud-r1.md` §D.13。
- 源文件注释：`src/modes/catch/CatchPlayfieldRenderer.ts` `updateHitLightingVisual`（`radiusPx` 推导块）。
- 官方：`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，`osu.Game.Rulesets.Catch/UI/DefaultHitExplosion.cs`；
  `osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs:72`；`LegacyRulesetExtensions.cs:46`。

## 关票记录（2026-10-06，leader）

**提交**：`202881c`，是 `rebuild/19e-hit-lighting` 上 `<pruned>` 的 cherry-pick（base `<pruned>`；lanes 自 <pruned> 起对本票 13 个边界文件零改动）。
边界核对：`git diff <pruned> 202881c -- <13 个文件>` 输出 **0 行**。

**跑过的字节与提交的字节**：
- 跑过的字节见 `<shared-evidence>`。r2、r3、r3b，以及 catch 回归 6 份（19d / 39c / real-input / four-modes / pause-fail / 19b），用的是**同一组产品字节**：渲染器 `82497527`、`CatchRuleset.ts` `5db5f1f9`、`legacyTextureSize.ts` `123a8604`、19d spec `79068a5b`。这些 sha 已逐份从运行日志读出。
- 提交时多了两处改动，都在跑完之后：
  - 渲染器 `:1186` 一处注释（`post-r3b-renderer-comment-only.diff`）；
  - 19e spec 的定性措辞，以及一条只在「读回无发光」时才会出现的标注字符串（`post-r3b-wording-only.diff`）。r3b 里这种情况从未发生。
- 除此之外，各边界 blob 与运行时逐一相同。

**验收**（以「范围订正」节为准）：
1. **软边 / 剖面**：剖面按独立模型校准，斜率 0.989–0.997、截距 < 0.07、远场残差 ≤ 1.75 LSB。拔线 **E2**（Glow 指数 2→1）红 6.4–26×，这比「退回硬边」更细的改动都能抓到。
2. **CS 链（S×2S）**：CS 比值 1.751 / 1.300 / 1.347，预测 1.7572 / 1.2996 / 1.3521。拔线 **E1**（S·2S→2S·2S）在**一致帧**上红 13–57×。⚠️ E1 的 `A-combo200-t0` 是「重拍 3 次仍不一致」的**帧无效红**，**不计入**判别证据。
3. **combo 判别轴**：竖条高度比 2.855 / 3.213 / 1.125，预测 2.857 / 3.214 / 1.125。**E3**（与 combo 无关）红 4.4–27.6×。无淡入与 OutQuint 由 **E6** / **E4** 分别判红。droplet / tinyDroplet 无竖条走**钩子结构断言**，**E5** 给出 16 处结构违例。
4. **视觉 ≥3 轮**：每轮都先落盘预测（`19e-r1|r1b|r2|r3|r3b/predictions-*.txt`，时间戳都早于该轮运行），再由能读图的模型看 PNG。实现方实际读过的 PNG 按轮计：r1 6 张、r1b 5 张、diag4b 2 张、r2 2 张、r3 1 张、E1 1 张、r3b 5 张。来源是实现方的工具调用记录，清单见报告。leader 另看了 r3b 的 `A-combo300-t200-full` 与 `C-banana-t200-full` 两张。**书面看图记录只有 r3b 一轮**（`r3b/r3b-visual.txt`），前几轮的看图结论当时以消息形式报给了 leader。
5. **回归**：19d 11、39c 15、real-input 8、four-modes 4、pause-fail 5；19b 改测量点后 8/8 跑了两次。`npm run check` EXIT 0（2093/2093）。leader 在 19e 工作树复跑 4 份单测，60/60 通过。
6. **D37 / D38**：已核销，见 DEBTS。

**改动的既有断言（原值 → 新值 + 理由）**：
| 位置 | 原 | 新 | 理由 |
| --- | --- | --- | --- |
| `tests/19d-catch-plate-stack.spec.ts` 采样 | t=3401、期望 3 条 | t=3450、期望 2 条 | 窗口 450→400；寿命是 401，3401 正好压在到期边上（`HitExplosion.cs:51` + `Transformable.cs:59-79`） |
| `CatchPlayfieldRenderer.plateStack.test.mts` `hitLightingAlpha` | 50ms 线性淡入 + 400ms `Easing.Out` | `1 − t/400` | Argon `FadeOutFromOne(400)`（`ArgonHitExplosion.cs:98`），无淡入，线性 |
| 同上 D40 钉定 | `PEAK_ALPHA = 0.3`、`WINDOW_MS = 450` | 常量删除、`WINDOW_MS = 400` | Argon 两层颜色 alpha 为 1（`:71-86` 无 `.Opacity`） |
| `tests/19b-catch-dash-afterimage.spec.ts` 残影颜色 | 采样所有无重叠的残影 | 额外跳过独立模型预测发光 > 1 LSB 的残影（背景点同检），阈值不变 | 发光是叠在同一像素上的新的合法来源。模型盒心与钩子 `render` 盒心一致到 1e-6。checked 4 / skip 1，变异「改黄」「黑色」仍红。边界多了 `catch19e-glow-footprint.ts`，已记入 19b 票面 |

**仪器说明**：
- **采集前提**：截图与页内读回在 4 个探针上逐通道一致才采用，最多重拍 3 次，仍不一致就判红。偶发不完整帧的**成因未定性**，见 D68 → 19g。
- **「两边都缺同一批」不会假绿**（advisor 逐类核过）：19e 的像素断言都是**正期望**，缺失只会让读数变成 None / 0 / 负。唯一的缺席型断言（droplet 无竖条）走钩子。这条已作为**仪器不变式**写进 19g 票面。
- spec `:224-225` 注释与 `:364` 代码已核对，一致：注释分别写了物理下界（≥ 预测 − 2 LSB）和所取阈值（预测 / 2），代码用的是后者。不改。
- **rim 豁免**：MSAA 饱和边沿不进最大残差，但必须落在逐样本钳位允许的物理区间内，被豁免的像素数也要 ≤ 预登记上限（`tests/19e-hit-lighting.spec.ts:528-534`，leader 条件 2 / 3）。实测最大豁免 180 / 72 / 24，上限 654 / 574 / 494，0 违例。这是仪器设计，不是放水。
- **不登记的两项**：MSAA（官方 framework 不开 MSAA；差异只在 1 设备像素宽的四边形边沿；项目原则是「照结构不照像素」），以及 Pixi 组 alpha 截断（`updateRenderGroupTransforms.mjs:100`，偏差 −0.05 至 −0.33 LSB）。

**范围外发现与去向**：
- 漏接物件画成灰色：并入 **D65**，交给 **19f**（官方无漏接变色，见 D65 追加）。
- D62 → 19f；D64 → 36c；D68 → 19g。
- 「导入完成」toast 压住右上准确率：**经核实不是偏差，不登记**。我方游玩中的通知闸门已照官方实现（`src/shell/notifications.ts:83`）；截图帧处于暂停态，官方暂停时 overlay 为 `UserTriggered`，照样处理通知（`Player.cs:559`、`NotificationOverlay.cs:134`）；toast 存活 12000ms，与官方一致（`notifications.ts:136`）。

**偏离**：实现方以 opus 运行（sonnet / haiku 别名返回 422）。

**DEBTS**：
- 承接方 = 19e 的 D37 / D38 已核销。D38 附三条残留，作为永久裁定写在关闭文本里。
- D40 已追加。
- **✅ 关闭。**
