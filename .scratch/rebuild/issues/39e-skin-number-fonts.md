# 39e：皮肤自带的数字图集（命中圈数字 / 分数 / 连击）（追加票）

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
