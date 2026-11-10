# 39e：皮肤自带的数字图集（命中圈数字 / 分数 / 连击）（追加票）

**Status:** done

**阻塞于**：39c、39d（皮肤贴图接口与尺寸规则先收口）。
**性质**：功能补漏。**起因**：39c-catch 第 5 轮复核（opus，2026-09-23）指出「全仓皮肤字体零消费」（官方
`LegacyCatchComboCounter` 等依赖它）。spec 故事 **296**：导入带整套位图数字的皮肤后，命中圈数字、计分板分数、
连击数改用皮肤自带的数字图集。欠账登记 `.scratch/DEBTS.md` D16。

## 官方怎么做（参照树逐行复核后再动手）

`skin.ini` `[Fonts]` 段（`HitCirclePrefix` / `HitCircleOverlap`、`ScorePrefix` / `ScoreOverlap`、`ComboPrefix` / `ComboOverlap`）
的解析与默认值；`LegacySpriteText` / `LegacyFont` 的字形查找（`-0`…`-9`、逗号 / 句点 / 百分号 / x 等字符名）、
字距（Overlap）与固定宽度规则；各模式计数器（osu 命中圈数字、HUD 分数与连击、catch 的 `LegacyCatchComboCounter`、
taiko / mania 对应物）何时用皮肤字体。**只认源码，出处写进注释。** 皮肤缺某个字形时的回落照官方。

## 验收条件

1. 🔴 端到端从真实入口：导入带自造数字图集的 `.osk` → 游玩 → 命中圈数字、分数、连击用的是皮肤字形（像素断言，
   用可区分的纯色字形夹具）；缺字形时按官方回落；未导入皮肤时不受影响。每个挂载点各一次拔线红。
2. 视觉验证 ≥3 轮、独立目录、预测看图前落盘。
3. 既有 39b / 39c / 39d spec 保持绿；`npm run check` 退出 0。

## 范围追加（2026-10-29，leader，DEBTS D337）

- taiko 旧版摇铃的剩余次数用皮肤的分数字体：`LegacySpriteText(LegacyFont.Score)`（`osu.Game.Rulesets.Taiko/Skinning/Legacy/LegacySwell.cs:90`）。39j 2c 做旧版摇铃时先不画这串数字，本票做字形查找时接上。
- 来源：39j 第一阶段（`rebuild/issues/39j-taiko-legacy-playfield-skin.md`「第一阶段审查」第 2 条）。

## 第一阶段派发（2026-10-30，leader）

- 只读：官方规则表、本仓现状、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/39e/`。[brief](../lane-reports-2026-10-01/39e-evidence/seg1-brief.md)。
- 实现等第一阶段审完再定分段与工作树。

## 第一阶段审查（2026-10-30，leader）

笔记入库在 [39e-evidence/seg1/](../lane-reports-2026-10-01/39e-evidence/seg1/)：`notes-01-official.txt`、`notes-01b-official-mounts.txt`、`notes-02-local.txt`、`notes-03-design.txt`。

**leader 核过的**（读官方原文）
- 命中圈数字是连击内序号 + 1：`LegacyMainCirclePiece.cs:150-151`。本仓 `OsuPlayfieldRenderer.ts:248` 是 `(c.index % 9) + 1`，注释自己写着是简化。
- 分数补零：`GameplayScoreCounter.cs:30-45`，Standardised 6 位、Classic 8 位。
- catch 的旧版连击数挂在接盘区：`CatchComboDisplay` 是 `SkinnableDrawable`，缺省 `Empty()`（`CatchComboDisplay.cs:27-29`），旧版皮肤给 `LegacyCatchComboCounter`（`CatchLegacySkinTransformer.cs:128`）。
- mania 的旧版连击数是主 HUD 组件：`ManiaLegacySkinTransformer.cs:98-130`。
- 转盘的 bonus 与 SPM 读数用分数字体：`LegacySpinner.cs:65-87`。
- Argon 计数器的定宽排除表用框架缺省值（`ArgonCounterTextComponent.cs:141` 只改参考字符，框架 `SpriteText.cs:537`、`:563`），不排除 `%`。所以笔记里说本仓准确率的 `%` 被定宽是「现存偏离」不成立：内置外观本来就和 Argon 一样。

**范围订正**
- HUD 上的分数、准确率、连击换皮肤字形，官方只经旧版 HUD 组件（`LegacyScoreCounter`、`LegacyAccuracyCounter`、`LegacyDefaultComboCounter`）。这些组件连同位置、缩放一起替换内置 HUD，是 [39i](39i-legacy-hud-skin.md) 的范围（D376）。
- 把皮肤字形塞进现在按 Argon 摆放的 DOM HUD，官方没有这种组合，39i 还要再拆一次，所以不做。
- 本票做：
  - 字体层，给 39i、39f 用：前缀与字距、字符到贴图名、回落、定宽、字形贴图的取法；
  - 游玩区里的三个挂载点：osu 命中圈数字、catch 接盘区的连击数、taiko 摇铃剩余次数（D337）。
- 票面验收 1 里的「分数、连击」随之移到 39i；spec 故事 296 由两票合起来交付。

**裁定**
1. Q-1 准确率：归 39i（D376）。
2. Q-2 命中圈数字：照官方用连击内序号 + 1，内置外观与皮肤字形两条路径都改（D375，本票段 2）。官方的算法在 `OsuHitObject.cs:191-208`。
3. Q-3：
   - catch 的连击数挂在接盘区，本票段 2 做；
   - mania 的连击数已在 39i（D305）。
   - 有旧版皮肤时，全局 HUD 的连击数在 catch、mania 下还显不显示，归 39i 照官方读。
4. Q-4：
   - 转盘的 bonus 与 SPM 读数归 39f（D377），用本票的字体层；
   - 按键计数器归 39i（故事 298 已在那里）；
   - PP 计数不在官方旧版 HUD 的缺省布局里，本仓也没有 PP 计数，不做。
5. Q-5 千分位与补零：归 39i，照官方 `RequiredDisplayDigits`。
6. Q-6 taiko 摇铃数字：用字形行，照 `LegacySwell.cs:90` 与 D337 原文。
7. Q-7 先后：
   - 段 1 只建新文件，不碰在制分支的文件，现在派；
   - 段 2 改 `OsuPlayfieldRenderer.ts`、`CatchPlayfieldRenderer.ts`，排在 18b 与 17b S2 之后；
   - 段 3 改 taiko 渲染器，排在 39j 2c 之后。
8. Q-8 默认前缀撞名：本仓默认皮肤是运行期生成的 SVG，没有 `score-N`、`default-N`，不会撞。只记在这里，不登记。
9. Q-9 HUD 字形尺寸：归 39i。照官方各组件的 Scale，在本仓 HUD 已经用的 1024×768 参考画布里换算（`Gameplay.svelte:2512`）。不用候选 (a)、(b)，两者都没有官方出处。

**分段**
- **段 1**（不开浏览器，haiku max，`lane/39e`）：
  - 字体层的纯函数与单测：前缀与字距的缺省、字符到贴图名、回落、跳过、间距、定宽居中、`@2x` 缩放；
  - 字形贴图的取法：复用 `legacyTextureSize.ts` 的裁切，上限按字体传；
  - 连击内序号的纯函数与单测。
  - 都是新文件，不接线。
- **段 2**（开浏览器）：osu 命中圈数字（含 D375）、catch 接盘区的连击数，端到端加拔线，视觉循环 ≥ 3 轮。
- **段 3**（开浏览器）：taiko 摇铃剩余次数（D337）。

**只靠推断、段 1 开工时先核的**
- 命中圈字形的缩放（0.8 × 圈身的显示比例）、上限 320 是怎么对应到 256 的。
- 缺字形回落到 `{prefix}-?` 的出处（`TextBuilder.cs:133-134`、`:354-362`）。

## 段 1 派发（2026-10-30，leader）

- 不开浏览器，haiku max，工作树 `lane/39e`，起点是集成分支 `fb503fd6`。[brief](../lane-reports-2026-10-01/39e-evidence/seg1b-brief.md)。
- 只建新文件：字体层、字形贴图的取法、连击内序号，各带单测；不接线。

## 段 1 审查（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/39e`（`714ab77e`），并进集成分支 `72050339`。都是新文件，没有调用方，并进来是为了让 39i、39f 用同一个字体层。证据入库在 [39e-evidence/seg1b/](../lane-reports-2026-10-01/39e-evidence/seg1b/)，规则表是 `rules.txt`（R1–R26）。

**做了什么**
- `src/skin/legacyFont.ts`：
  - 三种字体的前缀与字距，缺省照官方；
  - 字符到贴图名；
  - `layoutLegacyText`：回落到 `{prefix}-?`、全缺就跳过，字距不加在行首，定宽居中与排除表，算出整行宽高。
  - 定宽作参数，不跟字体走：官方只有分数、准确率两个组件定宽，转盘读数同样用分数字体却不定宽。
- `src/skin/legacyGlyphTexture.ts`：经皮肤的 `getTextureUrl` 取字形，`@2x` 按 ScaleAdjust 缩，按字体上限裁切（命中圈 320）；加载经可注入的函数。
- `src/modes/osu/osuComboIndex.ts`：连击内序号，照 `OsuHitObject.cs:185-209`。
- leader 把 `legacyFont.ts` 头注释里规则表的路径改指入库目录。

**leader 核过的**
- 读了三个模块的实现：
  - `layoutLegacyText` 逐步对照 `TextBuilder` 的行首字距、跳过、定宽偏移；
  - `osuIndexInCurrentCombo` 逐行对照 `OsuHitObject.cs:186-208`。
- 逐文件重跑 4 份单测，都绿：`legacyFont` 20、`legacyGlyphTexture` 10、`osuComboIndex` 8、`legacyTextureSize` 2。
- 合并态（`72050339`）检查链退出 0，单测 4981/4981，svelte-check 0 错。日志在 [seg1b-close/check.txt](../lane-reports-2026-10-01/39e-evidence/seg1b-close/check.txt)。
- 断点后强制新连击：本仓解析器只对圆圈、滑条置位，官方对所有物件置位（`LegacyBeatmapDecoder.cs:138-150`）。转盘、香蕉雨的新连击位在官方也不算新连击，它们后面的物件解码时照样强制新连击，所以连击序号与颜色没有可见差别。leader 照原文重推过，不登记。

**实现方的读数**（没有逐条重跑）
- 改之前三份单测都因模块不存在而红，这是模块缺失的红；断言级的红由拔线给出。
- 拔线 M1–M5 都红（`mutations.txt`）：
  - M1：去掉 `-?` 回落；
  - M2：字距加在行首；
  - M3：排除表里的字符也定宽；
  - M4：`@2x` 不缩；
  - M5：连击内序号回到 `index % 9`。

**实现方查出、登记了的**
- **D378** → 本票段 2：连击颜色的序号与官方不一致。
  - 转盘、香蕉雨带着新连击位时，本仓照样把颜色往后推一格（osu `OsuRuleset.ts:487`、catch `convert.ts:556`），官方不推（`OsuHitObject.cs:196`、`CatchHitObject.cs:169`）。
  - osu 第一个物件的 `comboColourSkip` 本仓不算，官方算（`:200` 的 `ComboOffset + 1`）。
  - 官方注释写明 osu 与 catch 共用这段算法；段 2 把它和连击内序号收成一个函数，两个模式都用。

**留给段 2 的**
- 整套字体缺 `-0` 时，官方不换这个组件（`LegacySkinExtensions.cs:135-138`、`OsuLegacySkinTransformer.cs:256-257`）。
- 命中圈的 0.8 与圈身的 CS 缩放由父层乘，纯函数只给局部尺寸。
- 加载出的纹理 resolution 必须是 1，宽才等于原生像素。
- `[Fonts]` 由哪一层皮肤提供（谱面自带的 `skin.ini` 盖不盖用户皮肤），照官方 `GetConfig` 的分层核。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · enhancement
**依据**：故事 296 与 Q2 (c)（皮肤做满三层，(c) 层含位图数字三套图集，逐元素、未配置即回落）。HUD 上分数与连击的皮肤字形，官方只经旧版 HUD 组件连同位置、缩放整体替换，归 39i，故事 296 由 39e 与 39i 合起来交付。核过官方 `LegacyMainCirclePiece`、`OsuHitObject.UpdateComboInformation`、`CatchHitObject.UpdateComboInformation`、`LegacySkinExtensions`（`HasFont` / `GetFontPrefix` / `GetFontOverlap`）、`OsuLegacySkinTransformer` 的 HitCircleText、`CatchComboDisplay`、`LegacyCatchComboCounter`，票面说法成立，catch 接盘区连击数的门要按「逐层、含谱面皮肤层」订正（下一段）。
**改判（leader）**：taiko 导入旧版皮肤的摇铃剩余次数数字（D337）要做，不再算范围外。
- Q19 只管内置外观：原文写明官方的数字倒计时「只存在于 Legacy 皮肤、且要该皮肤自带 `spinner-circle` 贴图才生效」，「与本项目自绘的现代默认皮肤不同源」，所以内置摇铃取连续环形、不做数字倒计时。
- Q2 (c) 要求导入皮肤做满三层（含位图数字图集）；Q38 把 stable 观感交给 `.osk` 导入出口。
- 官方 `LegacySwell` 用皮肤的 Score 字体画 `remainingHitsText`（`LegacySwell.cs:90`、`:120`、`:130-131`、`:149`）。
- 因此故事 41 那句「数字倒计时只存在于官方 stable 兼容 Legacy 皮肤路径，不是本项目对齐的目标」只对内置外观成立，要订正。
**catch 接盘区连击数的门**：官方 `CatchComboDisplay` 的判据 `providesComboCounter` 是逐层判断，谱面皮肤层与用户皮肤层都套同一个 `CatchLegacySkinTransformer`（`RulesetSkinProvidingContainer.cs:60`、`:91`、`:114` 的 `GetRulesetTransformedSkin`），谱面皮肤层有连击字体就由它画，不只看导入的 `.osk`；「谱面皮肤」开关管这一层的配置、贴图、组件三类查找（`BeatmapSkinProvidingContainer.cs` 的 `AllowConfigurationLookup`、`AllowTextureLookup`、`AllowDrawableLookup`）。

## Agent Brief

**Category:** enhancement
**Summary:** 把已并入的皮肤数字字体层接到游玩区：osu 命中圈数字改为连击内序号（内置外观与皮肤字形两条路径），皮肤带数字图集时命中圈数字、catch 接盘区连击数（含谱面皮肤层）用皮肤字形，连击颜色序号与官方一致；并交付 taiko 旧版摇铃的剩余次数数字，供 39j 的 `LegacySwell` 使用。

**Current behavior:**
- 集成分支已有皮肤数字字体层，是纯函数，没有任何产品调用方：`layoutLegacyText`（回落到 `{prefix}-?`、全缺则跳过、字距不加在行首、定宽居中与排除表）、`legacyFontPrefix` / `legacyFontOverlap` / `legacyFontMaxDisplaySize`、`legacyGlyphTextureName`、`loadLegacyGlyphTexture` / `loadLegacyGlyphTable`（`@2x` 按 ScaleAdjust 缩，按字体上限裁切）、`osuIndexInCurrentCombo`（对照 `OsuHitObject.UpdateComboInformation`）。`lane/39e`（tip `714ab77e`）已完全并入集成分支。
- `skin.ini` 的 `[Fonts]` 段（`HitCirclePrefix` / `ScorePrefix` / `ComboPrefix` 与各自 Overlap）已解码，缺省值与官方一致，没有渲染器读取。
- osu 命中圈数字现在是 `(index % 9) + 1`（内置与导入共用，注释自认是简化），不是连击内序号；没有渲染器读取 `default-N` 字形。
- 连击颜色序号：转盘 / 香蕉雨带新连击位时仍把颜色往后推一格；osu 第一个物件的 `comboColourSkip` 不算。官方都不是这样。
- catch 的连击数只有全局 DOM HUD 一份，接盘区没有连击数挂载点。
- taiko 没有旧版摇铃的剩余次数数字：旧版摇铃（`LegacySwell`）本体归 39j，尚未做。

**Desired behavior:**
1. osu 命中圈数字 = 连击内序号 + 1（官方 `LegacyMainCirclePiece` 与 Argon 的 `ArgonMainCirclePiece` 都是 `IndexInCurrentCombo + 1`）。内置外观与皮肤字形两条路径都改，不再 `% 9`；同一连击从 1 数起，超过 9 不回绕。
2. 皮肤带命中圈数字字体（前缀取 `HitCirclePrefix`，缺省 `default`；字距取 `HitCircleOverlap`，缺省 -2；判据是 `{prefix}-0` 存在，即官方 `HasFont`）时，命中圈数字用皮肤字形：整体缩放 0.8（官方注释「stable 对命中圈字体一律乘 0.8」），单字上限 `OBJECT_DIMENSIONS × 2 / 0.8`（局部 320，乘 0.8 后 256），再乘父层的圈身缩放。
   - 字体前缀与字距按整条皮肤链取，官方 `LegacySpriteText` 取的是 `ISkinSource` 的配置，不是单层：从最先被问的一层起逐层问，第一个答出的算数，都没有就用缺省值。
   - 谱面皮肤层（「谱面皮肤」开关开着时才在链上，且最先被问）的配置取自这张谱面的 `.osu` 文件本身：官方 `LegacyBeatmapSkin` 把 `.osu` 当作配置文件名交给基类（`LegacyBeatmapSkin.cs:36-37`），**不读谱面归档里的 `skin.ini`**。`.osu` 里没有 `[Fonts]` 的这些键，所以这一层不提供前缀与字距，实际取自用户导入层，再是缺省值。本仓现有的谱面层会解析归档里的 `skin.ini` 当这一层的配置，与官方不符；本票读字体配置时按官方取，不读它。
   - **缺图回落是已知偏离，不是照官方**：整套缺 `-0` 时，用户皮肤层的 HitCircleText 返回 null，官方由后面追加的 classic 默认皮肤层（`SkinManager.AllSources`）答出 `LegacySpriteText`（classic 有 `default-0` 至 `default-9`），画的是旧版位图数字，不是内置数字；缺个别字形时官方也是沿整条皮肤链取到 classic 的同名字形。classic 的贴图不是 MIT、不可抄，本仓用内置数字当 classic 层的替身（同 39f 裁定 4）：整套缺 `-0` 时画内置数字，缺个别字形按字体层回落。票面「留给段 2 的」第一条（「整套缺 `-0` 时官方不换这个组件」）只说对了用户皮肤层这一半，以本条为准。
3. catch 接盘区的连击数（官方 `CatchComboDisplay`，挂在接盘区：锚点左上、原点居中、`Margin.Bottom = 350`、X 跟随接盘手；缺省为空，`CatcherArea.cs:59-66`、`:98`）：某一层皮肤带连击字体时换成旧版连击数 `LegacyCatchComboCounter`（含加色放大的副本与连击归零时的淡出，变换数值照官方）。门是**逐层判断**：该层的 `{ComboPrefix}-0` 存在（`HasFont`，前缀缺省 `score`）。
   - 谱面皮肤层与用户皮肤层都套同一个 `CatchLegacySkinTransformer`，所以两层都能触发：
     - 「谱面皮肤」开关开着，谱面自带 `score-0`（这一层的前缀取自 `.osu` 本身、没有 `ComboPrefix`，用缺省 `score`；没导入 `.osk` 也一样）：由谱面层画；
     - 导入的 `.osk` 带连击字体：由用户层画；
     - 两层都有时谱面层优先（它在链上最先被问）；
     - 开关关掉时谱面层的配置、贴图、组件查找都不参与，谱面自带的连击字体不触发。
   - 字形、前缀、字距按整条皮肤链逐个取（同第 2 条）。
   - **已知偏离，不是官方行为**：官方在用户皮肤是旧版皮肤时后面还有 classic 层，没有连击字体的导入皮肤也会由 classic 层的 `score-0` 画出旧版连击数；用户皮肤不是旧版而谱面带了旧版资源时，`BeatmapSkinProvidingContainer` 还会在谱面层后面插一层 classic。classic 的贴图不是 MIT、不可抄，本仓没有这一层，用内置外观当替身：各层都没有连击字体时接盘区不画这个计数（同 39f 裁定 4）。内置外观本来就没有接盘区连击数，这一点与官方的非旧版皮肤一致。
   - **显隐跟随 HUD**：接盘区的连击数跟随 HUD 的显隐（官方 `CatchComboDisplay` 绑 `Player.ShowingOverlayComponents`，即 `HUDOverlay.ShowHud`）：HUD 变为隐藏时 300 ms `OutQuint` 淡出到透明，变回显示时同样历时淡入到不透明（`CatchComboDisplay.cs:39-43`；时长与缓动是 `HUDOverlay.FADE_DURATION` / `FADE_EASING`，`HUDOverlay.cs:37-39`）。本仓游玩屏已有 HUD 的显隐状态（对应官方 `ShowHud`），接它。
   - 有旧版皮肤时全局 HUD 的连击数在 catch 下还显不显示，归 39i。
4. 连击颜色序号与连击内序号按官方 `UpdateComboInformation` 算（osu 与 catch 的算法逐字相同）：转盘 / 香蕉雨永不开新连击，其后第一个物件强制新连击；谱面第一个物件按 `ComboOffset + 1` 计；osu 与 catch 两个模式结果一致。
5. taiko 旧版摇铃的剩余次数数字（官方 `LegacySwell` 的 `remainingHitsText`，D337）：本票提供这串数字，39j 画 `LegacySwell`（门 `spinner-circle`）时直接用它；数字在摇铃主体里，随主体显隐。
   - 字体：皮肤的分数字体（`ScorePrefix` 缺省 `score`，`ScoreOverlap` 缺省 0），不定宽，居中；前缀与字距按整条皮肤链取（同第 2 条）。
   - 位置：摇铃主体中心下方 130 单位处居中，初始缩放 1。
   - 文字：所需次数 − 已打次数（摇铃出现、一次没打时 = 所需次数）。
   - 缩放：目标 = 1.6 − 0.6 × 剩余次数 / 所需次数，每帧按 `DampContinuously(当前, 目标, 17.5, |帧时间|)` 逼近（半衰期 17.5 ms，帧时间取绝对值，回退时同样逼近）。
   - 缺个别字形按 `{prefix}-?` 回落、全缺跳过（同字体层）。**整套缺 `-0` 时本仓不画这串数字，是已知偏离**：官方此时由 classic 层的 `score-N` 画出，classic 的贴图不是 MIT、不可抄，内置摇铃本来就没有数字（同 39f 裁定 4）。
   - 旧版摇铃本体（贴图、位置、清除音）与游玩中可见数字的端到端归 39j。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 `pinned-b11b274d` 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- 字体层的既有行为（回落、字距、定宽、`@2x`、上限）是接线的契约；接线中发现与官方不符，以官方为准。
- 字形的显示宽度等于贴图的原生像素宽（`@2x` 按 ScaleAdjust 缩）。
- 字形取自整条皮肤链，谱面皮肤层受「谱面皮肤」开关管。

**Acceptance criteria:**
- [ ] 单测：osu 与 catch 的连击颜色序号逐物件等于按官方算法手算的值，含转盘 / 香蕉雨带新连击位、转盘 / 香蕉雨之后的物件、谱面第一个物件带 `ComboOffset`。
- [ ] 内置外观下，同一连击里第 n 个圈显示 n，新连击重新从 1 开始，超过 9 不回绕（端到端读渲染出的数字）。
- [ ] 导入带自造数字图集（可区分的纯色字形、纯 ASCII 文件名）的 `.osk`：命中圈数字的像素来自皮肤字形，缩放为 0.8 × 圈身缩放，字距随 `HitCircleOverlap` 变化。
- [ ] 皮肤缺个别字形时按 `{prefix}-?` 回落、全缺则跳过；整套缺 `-0` 时画内置数字，不报错。后一条是已知偏离（官方沿皮肤链取 classic 的字形、画旧版位图数字），用例的说明里写明，不当作官方行为来断言。
- [ ] catch 接盘区连击数（门逐层判断）：
  - 导入带连击字体的 `.osk`：接盘区在接盘手上方显示连击数，连击增加与归零的变换与官方 `LegacyCatchComboCounter` 一致；
  - 没导入 `.osk`、谱面自带 `score-0` 至 `score-9`，「谱面皮肤」开关开着：同样显示，字形来自谱面；关掉开关后不显示；谱面归档里的 `skin.ini` 即使写了 `ComboPrefix`，也不改变谱面层的前缀（仍是缺省 `score`，官方不读它）；
  - 谱面与导入皮肤都带连击字体：字形来自谱面；
  - 各层都没有连击字体：不画，这是已知偏离（官方此时由 classic 层画旧版连击数），用例说明里写明，不当作官方行为来断言；
  - 显隐跟随 HUD：HUD 隐藏时连击数在 300 ms 内按 `OutQuint` 淡出到透明，显示时同样历时淡入（读真实时钟下的透明度，容差一帧）；HUD 隐藏期间连击数仍在更新，重新显示时是当前连击数。
- [ ] taiko 摇铃剩余次数数字，单测对照官方公式字面值：所需 10 次、没打时文字 `10`、缩放目标 1.0；打 5 次后文字 `5`、目标 1.3；打满后目标 1.6；给定帧时间序列时，缩放按 `DampContinuously(…, 17.5, |帧时间|)` 逼近；用自造数字图集渲染出的数字行，像素来自皮肤字形，位置在摇铃主体中心下方 130 单位、居中。游玩中数字随命中递减、随摇铃主体淡入淡出的端到端用例在 39j 的摇铃用例里。
- [ ] spec 订正：故事 41 那句「数字倒计时只存在于官方的 stable 兼容 Legacy 皮肤路径，不是本项目对齐的目标」订正为只针对内置外观，与 Q19 一致（导入的旧版皮肤照官方画剩余次数数字）；故事 505（「看到连续环形进度显示剩余次数（而不是数字倒计时）」）同样订正为只针对内置外观，导入的旧版皮肤照官方画剩余次数数字；在「裁定措辞与官方实现不符，按官方写」一节加一段记下这两条订正与依据（Q19 原文限定在内置外观、Q2 (c)、Q38、官方 `LegacySwell.cs:90`）。
- [ ] 未导入皮肤时 osu、catch 画面与现状一致（命中圈数字改为连击内序号这一处除外）。
- [ ] 打开页面的用例收集 console error / pageerror 并断言为空；`npm run check` 退出 0。
- [ ] 按 spec「视觉验证不是自动化门禁」走至少三轮截图读图。

**Out of scope:**
- HUD 分数、准确率、连击数的皮肤字形，千分位与补零（官方 `RequiredDisplayDigits`，含 Classic 8 位分支）：归 39i。
- 命中后数字的淡出与放大（按皮肤 Version 取 60 ms 或 240 ms）：归 39m。
- 转盘 bonus 与 SPM 读数用皮肤分数字体：归 39f。
- taiko 旧版摇铃本体的画法（`LegacySwell` 的门、各贴图、位置、清除音）与数字在游玩中的端到端：归 39j。内置摇铃的连续环形（Q19）不变。
- 按键计数器（故事 298）归 39i；PP 计数不在官方旧版 HUD 缺省布局里，本仓也没有，不做。
- 把 classic 默认皮肤的官方字形（`default-0..9`、`score-0..9` 等）搬进来：不是 MIT，不可抄。

注：界面的活用 impeccable（所有者规则）

承接 DEBTS：D16（HUD 部分随 39i 交付）、D337（本票交付数字，挂载与端到端在 39j，D337 在 39j 关票时核销）、D375、D378

- 2026-11-10 leader 关票：并入集成分支 `44fd8df4`。验收 A–J 全过：连击色序与 ppy 向量、内置数字、.osk 数字图集与字距、缺字形回落、catch 连击数（含跟随 HUD 淡入淡出实测 OutQuint）、spec 订正；13 份先红记录；视觉三轮（发现的都是取图脚本问题，渲染无缺陷）；本票 spec 11 过 4 跳过（取图块）；npm run check 6055/6055。已知偏离：classic 位图数字不存在（版权），catch 无字体时不画、osu 整套缺时回内置。摇铃剩余次数在游玩中由 39j 用 loadSkinScoreFont 画，本票的 LegacySwellRemainingHits 无调用方（已记新发现）。D16 的 HUD 部分随 39i。
