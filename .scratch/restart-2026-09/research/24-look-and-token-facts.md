# 24 号票的事实底稿：内置外观对齐、令牌来源与版权可复制性判据

来源：12 路扇出调研 + 每条 claim 一路对抗核实，对象是钉在 `b11b274d` 的 `$OW_REF_ROOT/osu`（全程只读，未 `checkout`/`switch`/`reset`/`stash`），
外加对 `<repo>` 自身仓库（app.css、SPEC.md、HANDOFF 系列、`.scratch/restart-2026-09/issues/20-walk-decisions-high.md`）与
`ppy/osu-resources`（经 `gh api` 只读拉取）的少量必要交叉核对。**行号按符号名找，不按行号找**。以下只记录 CONFIRMED
（原样采信）与 PARTIAL（已按核实者的更正版本改写，标注"更正"）的事实；REFUTED 的说法单列一节，防止被当真。

---

## 一、内置外观应对齐哪个官方皮肤（Q1）

**皮肤能触达的面，比"选 Argon 还是 Triangles"这个问题窄得多。** `GlobalSkinnableContainers` 枚举**恰好 3 个成员**：
`MainHUDComponents`("HUD")、`SongSelect`("Song select")、`Playfield`("Playfield")——没有 MainMenu、Results/Ranking、
Settings 成员；`SkinnableContainer.Lookup` 的类型被锁死在 `GlobalSkinnableContainerLookup`，容器级（按屏幕区域）换肤只可能
落在这 3 个值上（`GlobalSkinnableContainers.cs`、`SkinnableContainer.cs`）。皮肤编辑器本身也不是按枚举硬编码列出可编辑区，
而是运行期对当前 `OsuScreen` 做 `targetScreen.ChildrenOfType<SkinnableContainer>()`（`SkinEditor.cs` 的 `availableTargets`）；
全仓库只有两处真正 `new SkinnableContainer(...)`：`HUDOverlay.cs`（内部再细分出 `Playfield` 与 `MainHUDComponents` 两个
`Lookup` 值，均只在 `Player.cs` 挂载 `HUDOverlay` 时出现）与 `SongSelect.cs`（挂在选歌页正中央、`RelativeSizeAxes=Both`，
盖在整个 carousel/filter UI 之上，不嵌入任何具体控件）。

- **选歌页（SongSelect）的挂点目前形同虚设**：Argon 与 Triangles 对 `GlobalSkinnableContainers.SongSelect` 的实现
  **字节级相同**——都只是 `new DefaultSkinComponentsContainer(_ => { // do stuff when we need to. })`，零默认组件。
  换句话说，"选歌页对齐哪个官方皮肤"目前在两套内置皮肤下都不产生任何可见差异。
- **主菜单（Menu）**：全树 `SkinnableContainer`/`SkinnableDrawable`/`GetDrawableComponent` 零命中。真正存在的皮肤触点
  只有 4 类：`IntroScreen`/`IntroWelcome` 的 `SkinnableSound`（"Intro/seeya"、供支持者用户的 "Intro/Welcome/welcome"）与
  `StarFountainSounds` 的 `PausableSkinnableSound`（喷泉音效）；`IntroWelcome` 的一个 `SkinnableSprite`
  （`Intro/Welcome/welcome_text`）；`MenuLogoVisualisation`/`MenuSideFlashes` 读的一个标量色
  `GlobalSkinColours.MenuGlow`；以及 `StarFountain`/`StarFountainSpewer` 的 `skin.GetTexture("Menu/fountain-star")`
  （带 `?? textures.Get(...)` 兜底）。**没有任何版面/容器级换肤**。
- **结算页（Ranking/Results）**：全树 51 个 `.cs` 文件里唯一的皮肤触点是 6 处 `PoolableSkinnableSample`
  （`AccuracyCircle.cs` 里的 rank-impact/score-tick/badge-dink/badge-dink-max/swoosh-up，`ResultsScreen.cs` 里的
  applause）——**全部是音效，零视觉/版面挂点**。"结算页对齐哪套官方皮肤"在视觉上不是一个有意义的问题。
- **设置（Settings）**：`osu.Game/Overlays/Settings/` 下零 `SkinnableContainer`/`SkinnableDrawable`/`GetDrawableComponent`
  命中；6 个含"Skin"字样的文件（`BatchImportSettings.cs`、`BeatmapSettings.cs`、`InputSettings.cs`、
  `Maintenance/SkinSettings.cs`、`MaintenanceSection.cs`、`SkinSection.cs`）全部是"选/导入/导出/改名/删除皮肤"或跳转皮肤
  编辑器的管理型 UI，不是皮肤渲染进去的画布。
- `LegacySkin`（Classic/Retro 的基类）的 `GetDrawableComponent` 内层 switch **只有一条 `case
  GlobalSkinnableContainers.MainHUDComponents`**，没有 `SongSelect` 分支——连 Argon/Triangles 那个空壳都没有；
  但这条分支之后紧跟一个**无条件 `return null`**（挨着内层 switch 的收尾大括号，仍处在外层
  `case GlobalSkinnableContainerLookup containerLookup:` 分支体内），所以任何非 `MainHUDComponents` 的
  lookup（包括 `SongSelect`/`Playfield`）在 `LegacySkin` 里会被这个 `return null` 直接拦下，**走不到**方法
  末尾的 `return base.GetDrawableComponent(lookup);`。`LegacyBeatmapSkin`（谱面内嵌皮肤加载器）的同名方法
  结构不同：内层 switch 同样只有一条 `MainHUDComponents` case（检查是否具备 `LegacyFont.Score` 字体），但
  **没有**这个拦截性 `return null`，其余 lookup 会正常落到 `return base.GetDrawableComponent(lookup);`——两个
  类在这一点上行为不同，不能互相替代着读。
- `Skin.cs` 基类的 `GetDrawableComponent` 全文**没有任何一处**具名引用
  `GlobalSkinnableContainers.MainHUDComponents`/`SongSelect`/`Playfield`（`git grep -n
  "GlobalSkinnableContainers\." osu.Game/Skinning/Skin.cs` 零命中）；它对三个枚举值一视同仁，统一按
  `containerLookup.Lookup` 做字典查找（`LayoutInfos.TryGetValue(...)`），但只有先包一层内部类型
  `UserSkinComponentLookup` 才能命中这条路径。`SkinnableContainer.Reload()` 实际按两段式查询：先查
  `CurrentSkin.GetDrawableComponent(new UserSkinComponentLookup(Lookup))`（命中上面这条通用字典路径，对任何
  皮肤子类都成立，包括 Legacy），查不到（`??`）才退回裸的 `CurrentSkin.GetDrawableComponent(Lookup)`（这才是
  `LegacySkin` 那个 `return null` 生效的路径）。结论：Legacy 系皮肤对 `SongSelect`/`Playfield` **没有默认
  内容**，但如果用户曾经对该皮肤保存过这两个目标的自定义布局，通用字典路径仍能取回——"Legacy 皮肤完全触达不到
  SongSelect/Playfield"这个说法只对**默认**内容成立；本港口没有皮肤编辑器、只有固定内置外观，二者在这个场景
  下结论一致（默认内容都是空）。
- **Argon 与 Triangles 反而各自显式写了一条 `case GlobalSkinnableContainers.SongSelect:`**（Legacy 系两个类
  都没有这条 case 标签），只是分支体是空回调 `new DefaultSkinComponentsContainer(_ => { // do stuff when we
  need to. })`——字节级相同的空壳，前面已记录；这里补充的是"有没有这行 case 标签"本身也是一个真实差异：Argon/
  Triangles 有、Legacy 没有，即便三者现在的可见效果相同（零组件）。
- **没有任何内置皮肤对 `GlobalSkinnableContainers.Playfield` 写过任何 `case` 分支**（`Skin`/`LegacySkin`/
  `LegacyBeatmapSkin`/`ArgonSkin`/`TrianglesSkin` 全部零命中）；全仓对
  `GlobalSkinnableContainers.Playfield` 的引用只有枚举自己的声明和 `HUDOverlay.cs` 那一处构造
  `SkinnableContainer` 的调用点。这一点在 Argon 与 Legacy 之间是对称的，不构成对齐哪一方的理由。

**结论性事实（非结论本身，仅陈述边界）**：四屏里，Playfield + HUD 是唯一真正吃"官方内置外观"选择的面；SongSelect 目前
两套候选皮肤都是空实现；MainMenu/Ranking/Settings 完全在皮肤系统之外，其视觉是港口自己的 UI 设计，与选 Argon 还是
Triangles 无关。

### Argon 默认 HUD 的完整构成（游玩期间实际渲染的两个容器）

- **游玩时的 HUD 不是单一列表，是两个各自查找出来的容器同屏叠加**：`HUDOverlay` 构造函数同时把
  `mainComponents`（`GlobalSkinnableContainerLookup(MainHUDComponents, ruleset: null)`，"通用簇"）与
  `rulesetComponents`（同一枚举值、`ruleset` 传当前模式，"按模式专属簇"）作为并列 `Children` 加入；
  `GlobalSkinnableContainerLookup` 自己的文档注释写"A null value means that returned components are global
  and should be applied for all rulesets."——只读 `ArgonSkin.cs` 里 `Ruleset == null` 那一支会整簇漏掉排行
  榜/连击数/观战列表。
- **`Ruleset != null` 分支（按模式专属簇）**：`Children` 恰好 3 项，顺序为 `DrawableGameplayLeaderboard` →
  `ArgonComboCounter`（`Anchor`/`Origin` = BottomLeft，`Scale = 1.3`）→ `SpectatorList`（BottomLeft）。位置
  在 `applyDefaults` 里补：`leaderboard.Position = (36, 115)`；`comboCounter` 起始 `pos = (36, -66)`，赋给
  `comboCounter.Position` 后 `pos -= (0, comboCounter.DrawHeight * 1.4f + 20)`，`spectatorList.Position` 用
  这个更新后的 `pos`——连击数下方的观战列表位置是运行期按连击数自身高度反推出来的，不是两个独立常量。
- **`Ruleset == null` 分支（通用簇，`mainHUDComponents`）**：`Children` 恰好 11 项，字面顺序：
  `ArgonWedgePiece`(380×72，默认位置) → `ArgonWedgePiece`(380×72，`Position=(4,5)`) →
  `ArgonScoreCounter`(`ShowLabel=false`) → `ArgonHealthDisplay` → `BoxElement`(`CornerRadius=0.5`) →
  `ArgonAccuracyCounter` → `ArgonPerformancePointsCounter`(`Scale=0.8`) → `BarHitErrorMeter` →
  `BarHitErrorMeter`（两个）→ `ArgonSongProgress` → `ArgonKeyCounterDisplay`——比分/血条/楔形背景/正确率/pp/
  两个误差条/进度条/按键计数器，不多不少这 11 个。
- **这 11 项的全部定位逻辑都套在同一个 `if (health != null)` 大括号里**（`health` 指容器里找到的
  `ArgonHealthDisplay` 实例）——即分数/正确率/pp/误差条/进度条/按键计数器的默认布局，结构上是"以血条存在为
  前提"而非各自独立生效，尽管默认 11 项列表里血条恒在场：
  - 血条：`Anchor`/`Origin`=TopLeft，`Width=300`，`BarHeight=30`，`Position=(50, 20)`
    （`components_x_offset=50`）；其上 `healthLine`（`BoxElement`）`Anchor`=TopLeft/`Origin`=CentreLeft，
    `Y = health.Y + ArgonHealthDisplay.MAIN_PATH_RADIUS`(=20+10=30)，`Size=(45,3)`。
  - 两个楔形背景各自 `Position += (-50, 15)`（叠加到各自初始位置上，结果分别是 `(-50,15)` 与
    `(-46,20)`）。
  - 比分（`score`，只设 `Origin=TopRight`，未显式设 `Anchor`）：`Position = (components_x_offset+200,
    wedgePieces.Last().Y+30) = (250, 50)`。
  - 正确率：`Anchor`/`Origin`=TopRight，`Position=(-20,20)`（源码注释"+4 to vertically align the accuracy
    counter with the score counter"）；pp 计数器（`Scale=0.8`，来自它自己的初始化，不在这里再设）：
    `Anchor`/`Origin`=TopRight，`Position=(accuracy.X, accuracy.Y + accuracy.DrawHeight + 10)`——Y 分量是
    **运行期靠 `accuracy.DrawHeight` 测出来的**，不是编译期常量，且只在 `performancePoints != null &&
    accuracy != null` 都成立时才设。
  - 两个 `BarHitErrorMeter`：`.FirstOrDefault()` 设 `Anchor`/`Origin`=CentreLeft（不镜像）；
    `.LastOrDefault()` 设 `Anchor`=CentreRight、`Scale=(-1,1)`（水平镜像）、`Origin`=CentreLeft（源码注释
    "origin flipped to match scale above"）——默认 HUD 在**左右两侧各挂一条镜像的打击误差条**，只读
    `Children` 列表容易误数成"一条"。
  - `ArgonSongProgress` 的 `Anchor`/`Origin`=BottomCentre 来自**它自己的构造函数**
    （`RelativeSizeAxes=Axes.X`），不是 `ArgonSkin.cs` 这段布局代码设的；`ArgonSkin.cs` 只追加
    `Position=(0,-10)`（`padding=10`）与 `Scale=(0.9,1)`。`ArgonKeyCounterDisplay`（只在 `keyCounter !=
    null && hitError != null` 都成立时才设）：`Anchor`/`Origin`=BottomRight，`Position =
    (-(hitError.Width+10), -(10*2+36+10)) = (-(hitError.Width+10), -66)`
    （`song_progress_offset_height = 36+padding = 46`）。
- **有 3 项在 `ArgonSkin.cs` 全文都没有被显式赋过 `.Anchor`**（两个 `ArgonWedgePiece` 与
  `ArgonScoreCounter`，后者只设了 `.Origin`）——它们的有效锚点是框架 `Drawable`/`CompositeDrawable` 的默认值
  TopLeft，是"因为没写"而非"官方特意留空/任意"；`ArgonWedgePiece` 自己的构造函数也只设
  `CornerRadius=10f`/`Size=(400,100)`，不碰 `Anchor`/`Origin`。
- 以上所有具体数字（顺序、位置、Scale）目前不存在任何独立于 `ArgonSkin.cs` 源码之外的清单/配置文件——顺序就是
  两个 `Children` 数组字面量的书写顺序本身。

### Playfield + HUD 层面，Argon 与 Triangles 的资产依赖对比

- **Argon 不是 100% 程序化**：全树 4 个 ruleset 的 `Skinning/Argon` 目录里，只有 3 个文件调用了纹理/着色器 API，且全部在
  osu! ruleset 内（mania/taiko/catch 的 Argon 代码零命中）：
  - `ArgonReverseArrow.cs`：`textures.Get("Gameplay/osu/repeat-edge-piece")`（滑条反向箭头的一侧贴图）。
  - `ArgonSpinnerProgressArc.cs`：`textures.Get("Gameplay/osu/spinner-glow")` + `shaders.Load(VertexShaderDescriptor.TEXTURE_2, "SpinnerGlow")`——`SpinnerGlow` 这个着色器**源码本身也不在 ppy/osu 树里**（`osu.Game/Screens/Loader.cs` 同名引用，但全仓无 `.fs`/`.vs` 文件），它随 `ppy.osu.Game.Resources` 包分发。
  - `ArgonCursorTrail.cs`：`textures.Get("Cursor/cursortrail")`（光标拖尾贴图；光标本体 `ArgonCursor` 本身是纯 `CircularContainer`+`Circle`+`EdgeEffect` 程序化绘制，"光标是否贴图"要按拖尾/本体分开回答，二者答案不同）。
  - 三处之外别无其它——这是一个**封闭、可穷举**的例外集合，不是开放风险。
  - Argon 还有一条第三类外部资产：`ArgonReverseArrow`（`FontAwesome.Solid.AngleDoubleRight`）、mania `ArgonNotePiece`
    （`AngleDown`）、taiko `ArgonSwellCirclePiece`（`Asterisk`）、`ArgonCentreCirclePiece`/`ArgonRimCirclePiece`/
    `ArgonTickPiece`（`AngleLeft`）都用 `SpriteIcon` 绑定 **FontAwesome** 图标字体——既不是 osu-resources 贴图，也不是
    Torus 字体，是第三个独立的外部资产类别。
- **ArgonMainCirclePiece（osu! 命中圆本体）确系程序化**：`InternalChildren` 由 8 个部分组成——4 个 `Circle`
  （`outerFill`/`outerGradient`/`innerGradient`/`innerFill`）、`RingPiece border`（`CircularContainer`+白色
  `BorderColour`+一个不可见 `Box`）、`kiaiContainer`（`CircularContainer` 包 `KiaiFlash`，`KiaiFlash` 本身是
  `BeatSyncedContainer` 包一个纯色 `Box`）、`OsuSpriteText number`（连击数字文字）、`flash`（`FlashPiece : Circle`，
  之前的清点漏掉了这一层，实际是 8 项不是 7 项）——全程零 `Texture`/`Sprite` 调用。滑条相关的 `ArgonFollowCircle`
  （`CircularContainer`+`Box`）与滑条身体的着色纹理（`Default.DrawableSliderPath` 的 `ColourAt`/`InvalidateTexture()`
  运行期重绘，从不加载文件）同样程序化。
- **ArgonMainCirclePiece 白色描边不是恒定被染色**：`RingPiece` 构造函数写死 `BorderColour = Color4.White`，只有在
  `ArmedState.Hit` 分支里才 `border.TransformTo(nameof(BorderColour), ColourInfo.GradientVertical(accentColour...,
  ...opacity(0)), fade_out_time)`，源码注释原话："The border is always white, but after hit it gets coloured by the
  skin/beatmap's colouring."
- **反过来，Triangles 会退到的 osu! Default 命中圆本体恰恰依赖 osu-resources 贴图**：`Default/CirclePiece.cs` 加载
  `textures.Get("Gameplay/osu/disc")`，`Default/GlowPiece.cs` 加载 `"Gameplay/osu/ring-glow"`，
  `Default/DefaultApproachCircle.cs` 加载 `"Gameplay/osu/approachcircle"`；这三个贴图文件在整个 ppy/osu 树里**一个都
  不存在**，均来自 `osu.Game.csproj` 引用的外部 NuGet 包 `ppy.osu.Game.Resources`（经
  `OsuGameBase.InitialiseFonts`→`Resources.AddStore(new DllResourceStore(OsuResources.ResourceAssembly))`→
  `LargeTextureStore` 链路解析）。**结论性事实**：把内置外观从 Argon 换成 Triangles，并**不会**降低 osu! ruleset 的
  osu-resources 贴图依赖——反而更依赖，因为 Triangles 自己没有命中物件实现，退回的正是这个吃贴图的 Default 实现，而
  Argon 自己的命中圆完全不吃。
- **其余三个 ruleset 的 Default 实现全部程序化**，与 Argon/Triangles 选择无关：osu! 的 `DefaultFollowCircle`
  （`CircularContainer`+`Box`）、taiko 的 `Default/CirclePiece`（`Box`+`CircularContainer`+`Triangles` 装饰 +
  `EdgeEffect` 发光）、catch 的 `Default/Pulp`（`Circle` 子类，供 `FruitPulpFormation`/`FruitPiece` 使用）、mania 的
  `DefaultNotePiece`（`Box`+`CornerRadius`+`EdgeEffect` 发光）——全部零 `Texture`/`Sprite`。所以 Argon-vs-Triangles 的
  资产依赖差异**只体现在 osu! ruleset**，taiko/catch/mania 三家不受影响。
- **Triangles 自己在 osu! 上唯一的专属改写**是 `OsuTrianglesSkinTransformer`：对 `HitResult.IgnoreMiss`/
  `LargeTickMiss` 返回 `new DefaultJudgementPieceSliderTickMiss(result)`（`Size = DrawableSliderTick.DEFAULT_TICK_SIZE
  = 16`），源码注释写"use argon judgement piece..."，但**这句注释在指代上是错的**——它返回的是
  `Default` 命名空间下一个独立类，不是 `Argon` 命名空间下 `OsuArgonSkinTransformer` 自己对同一情形返回的
  `ArgonJudgementPieceSliderTickMiss`（`Size = ArgonSliderScorePoint.SIZE = 12`）；两者尺寸不同（16 对 12），Triangles
  **没有真的复用 Argon 的这块拼图**，只是共享注释里的说法。除此之外，Triangles 对其它任何 lookup（包括圆本体）一律
  `return base.GetDrawableComponent(lookup)`。
- Argon 与 Triangles 都对 `"lighting"` 这个 `SkinnableSprite` lookup 各自写了完全相同的一段代码：
  `if ((lookup as SkinnableSprite.SpriteComponentLookup)?.LookupName == "lighting") return Drawable.Empty();`
  （注释 "Temporary until default skin has a valid hit lighting."）——两套皮肤都主动关掉默认的命中发光效果，这是两者
  唯一共享的、针对具体命中物件行为的改写。
- **Triangles 三角形装饰本身（`Triangles`/`TrianglesV2`）不是贴图**：`load()` 里 `texture = renderer.WhitePixel;
  shader = shaders.Load(VertexShaderDescriptor.TEXTURE_2, "TriangleBorder");`——无彩色白像素 + 着色器染色，不是
  osu-resources 资产；但 `TriangleBorder` 的 `.fs`/`.vs` 源码同样**不在 ppy/osu 树里**（`osu.Framework` 包提供），
  即便它不受版权红线约束，这份着色器源码本身也无法从这棵参照树里逐字复制。

---

## 二、各类设计令牌应从哪里派生（Q2）

### 2.1 配色

- **`OsuColour` 是纯数值、MIT、无资产依赖**：`STAR_DIFFICULTY_SPECTRUM` 是 13 档渐变表——`(0.1, aaaaaa)`、
  `(0.1, 4290fb)`、`(1.25, 4fc0ff)`、`(2.0, 4fffd5)`、`(2.5, 7cff4f)`、`(3.3, f6f05c)`、`(4.2, ff8068)`、
  `(4.9, ff4e6f)`、`(5.8, c645b8)`、`(6.7, 6563de)`、`(7.7, 18158e)`、`(9.0, Black)`、`(10.0, Black)`；
  `ForStarDifficulty` 先把输入 `Math.Round(x, 2, AwayFromZero)`再 `ColourUtils.SampleFromLinearGradient` 采样。
  `ForRank`：XH/X=`de31ae`、SH/S=`02b5c3`、A=`88da20`、B=`e3b130`、C=`ff8e5d`、D=`ff5a5a`、F/默认=`3f3f3f`。
  `ForHitResult`：Red=`ed1121`（Miss/LargeTickMiss/ComboBreak）、Yellow=`ffcc22`（Meh）、Green=`88b300`（Ok）、
  GreenLight=`b3d944`（Good）、Blue=`66ccff`（各类 tick 命中/Great）、默认 BlueLight=`99eeff`；但
  `IgnoreMiss`/`SmallTickMiss` 用的是**框架自带** `Color4.Gray`，不是 `OsuColour.Gray()` 自家的无彩色 helper。
  `OsuColour.Gray(float amt)`/`Gray(byte amt)` 是两个纯函数（`new Color4(amt,amt,amt,alpha)`），与任何位图资产无关，是
  第四节"无彩色染色规则"若要提级为令牌时最直接可抄的原语。
- **`SkinConfiguration.DefaultComboColours`**：4 色 `(255,192,0,255)`(橙)/`(0,202,0,255)`(绿)/`(18,124,255,255)`(蓝)/
  `(242,24,57,255)`(红)，只在 `CustomComboColours` 为空**且** `AllowDefaultComboColoursFallback` 为 true 时启用。
  `DefaultLegacySkin`（即 Classic 2013）**不是靠这条回退**命中同一组颜色的——它自己另声明了一份数值相同的
  `DEFAULT_COMBO_COLOURS` 常量并显式 `Configuration.CustomComboColours = DEFAULT_COMBO_COLOURS;`；`RetroSkin`
  （Retro 2008）则是完全**不同**的 4 色：`(255,150,0,255)`/`(5,240,5,255)`/`(5,5,240,255)`/`(240,5,5,255)`。
  `AllowDefaultComboColoursFallback = false` 只出现在 `LegacyBeatmapSkin`（谱面内嵌 skin.ini 的加载器，"为了让父级皮肤
  的连击色透过来"），与 Classic/Retro 两套内置皮肤无关。
- **`ComboColourNormalisationAmount`**：默认 **0.2**，范围 0–1，步进 0.01。公式（`DrawableHitObject
  .UpdateComboColour()`）：`colour = Interpolation.ValueAt(|amount|, colour, new HSPAColour(colour){P=0.6f}.ToColor4(),
  0, 1)`——只有 `HitObject is IHasComboInformation` 时才生效，**osu! 与 catch 才实现这个接口，mania/taiko 不实现**：
  mania 的列强调色来自皮肤配置 `ColumnBackgroundColour`（默认黑）经 `Column.AccentColour` 绑定，taiko 是两个写死的
  RGB 常量（中心/边缘各一个），两者都与该归一化管线无关。
  **`HSPAColour` 自己的公式有个异常**：`P = sqrt(R²·0.299 + G²·0.587 + B + B·0.114)`——蓝色项**没有平方**（R、G 项都平方
  了），和同仓库另一处（`LegacyTextureLoaderStore` 的灰阶转换注释 `0.299·r + 0.587·g + 0.114·b`）引用的标准 HSP 公式
  不一致；引用这段"感知亮度归一化"时要照抄这行代码本身，不能假设它是教科书 HSP。
- **`OverlayColourProvider`（非游玩 chrome 的调色机制）用的是 HSL，不是 HSV**——更正早前调研假设：
  `getColour(saturation, lightness) => Colour4.FromHSL(Hue/360f, saturation, lightness)`。25 个具名色槽
  （不是早前误记的 21 个）全部由这一个 helper 生成，饱和度/亮度写死、`Hue` 可换：`Colour0..4` =
  `{1,.8}/{1,.7}/{.8,.6}/{.6,.5}/{.4,.3}`；`Highlight1={1,.7}`（与 `Colour1` 相同）；`Content1/2={.4,1}/{.4,.9}`；
  `Light1..4` 饱和度 .4、亮度 .8/.75/.7/.5；`Dark1..6` 饱和度 .2、亮度 .35/.3/.25/.2/.15/.1；`Background1..6` 饱和度
  .1、亮度 .4/.3/.25/.2/.15/.1；`Foreground1={.1,.6}`。`OverlayColourScheme.GetHue()` 固定 9 个色相：Red=0、
  Orange=45、Lime=90、Green=125、Aquamarine=160、Blue=200、Purple=255、Plum=320、Pink=333。
  四屏的实际取值：`SongSelect`=Blue(200，终生不变，从不调 `ChangeColourScheme`)；`SettingsPanel`=Purple(255，同样终生
  不变)；`ResultsScreen`=Aquamarine(160，同样终生不变)；`ScreenFooter` 初始化为 Blue(200) 但**是可变状态**——
  有覆盖层打开时同步成该覆盖层的色相（如设置面板打开时同步成 Purple/255），关闭后回落到
  `OverlayColourScheme.Aquamarine.GetHue()=160`，所以它的静息色相其实是 160 不是 200。**MainMenu 全树零个
  `OverlayColourProvider` 构造**——主菜单的视觉完全在这套色相令牌体系之外。
- **无彩色底图 + 单一变量染色的模式，在非游玩 chrome 里确实有先例**，但载体不是 `OverlayColourProvider`（它直接算出
  最终 HSL 颜色，没有单独的无彩色资产），而是共享装饰组件 `TrianglesV2`：`texture = renderer.WhitePixel`（无彩色白
  像素）+ 每实例 `.Colour`/`ColourInfo` 渲染期染色（`DrawQuad` 用 `DrawColourInfo.Colour.Interpolate(...)` 相乘）。
  消费者包括 `ModSelectColumn`（按 `AccentColour` 派生 HSV 后再染三角形）、`LoadingSpinner`、主菜单 `OsuLogo`
  （写死渐变 `ff66ab→b6346f`）——都是非游玩场景，且都不是 `OverlayColourProvider` 驱动。

### 2.2 字型 / 字号刻度

- `OsuFont.DEFAULT_FONT_SIZE = 16`；`Typeface` 枚举恰好 4 个成员：`Venera`、`Torus`、`TorusAlternate`、`Inter`，各自
  映射到字符串族名 `"Venera"`/`"Torus"`/`"Torus-Alternate"`/`"Inter"`。
- `OsuFont.Style` 刻度（纯数值，MIT `.cs` 代码）：Title=32px（`TorusAlternate`，代码是 `FontWeight.Regular`——**XML
  文档注释写"semi-bold"，与代码不符，这是上游自己的文档漂移**，Subtitle 同样漂移）、Subtitle=28px(Regular)、
  Heading1=22px(Bold)、Heading2=18px(SemiBold)、Body=16px(Regular，=`DEFAULT_FONT_SIZE`)、Caption1=14px(Regular)、
  Caption2=12px(Regular)。
- `GetWeightString` 有个特例：`Torus`/`Torus-Alternate` 族请求 `FontWeight.Medium` 时静默降级成 `Regular`（注释
  "torus doesn't have a medium"）；而 `OsuFont.Default => GetFont(weight: FontWeight.Medium)` 恰好就是
  `(Torus, Medium)` 这个组合——照抄"Medium=500"这个数值令牌时，必须一并照抄这条按字族的降级规则，否则渲染结果和上游
  的字面默认值会不一致。`Numeric` 用的是 `Typeface.Venera` + `FontWeight.Bold`，与正文字体完全独立。
- 四个字族名都是外部资产引用（见第三节版权判据）；**可复制的是数字本身**（px 尺寸、`FontWeight` 枚举值），字族名指向
  的字形文件不可复制。
- **HUD 上真正的数字字形（得分/连击/正确率）根本不是字体渲染**：`ArgonCounterTextComponent` 内的
  `ArgonCounterSpriteText` 构造 `new FontUsage("argon-counter", 1)`，字形通过自定义
  `GlyphStore : ITexturedGlyphLookupStore` 以 `textures.Get("Gameplay/Fonts/{fontName}-{lookup}")` 取**位图**
  （逐位数字 0–9、`dot`、`percentage`、`wireframes`），这些贴图不在 ppy/osu 树里，随 `ppy.osu.Game.Resources`
  分发。只有小号标签文字（"SCORE"/"COMBO"/"ACCURACY"）走 `OsuFont.Torus.With(size:12, weight:Bold)`。任何字体/
  字号令牌都盖不住这一块，需要独立设计位图或矢量数字。
- 具体使用点（均 `OsuFont.Default`/Torus，非游玩 chrome 之外的命中层）：命中圆内数字 52px Bold、判定文字 20px Bold、
  转盘奖励计数/每分钟转速计数 28px Bold/28px SemiBold + 16px SemiBold 标签。
- **具体组件与抽象刻度会脱节**：`BeatmapCardNormal`（选歌卡片，一个真实的层级化文字组件）**完全不走
  `OsuFont.Style`**，而是各自写 `OsuFont.Default.With(size:, weight:)`——标题 18px SemiBold（尺寸+字重都对上
  `Heading2`）、艺术家 14px SemiBold（尺寸对上 `Caption1` 但字重对不上，`Caption1` 是 Regular）、"mapped by" 行
  11px SemiBold（`Style` 刻度里根本没有 11px 这一档）。
- `ArgonKeyCounter` 的注释把自己的常量明确分成两类出处：**"// These values were taken from Figma"**
  （`line_height=3`、`name_font_size=10`、`count_font_size=14`）对比 **"// Values from Figma didn't match
  visually // So these were just eyeballed"**（`Height = 30 * scale_factor`、`Width = 35 * scale_factor`，
  `scale_factor=1.5f`）——这是上游自己给出的、可机械识别的"设计值 vs 目测值"二分，供第三节参考。

### 2.3 间距

- **全仓库没有集中式间距/设计令牌文件或类**：搜遍 `Spacing.cs`/`DesignTokens.cs`/`Metrics.cs` 及
  `static class .*(Spacing|Padding|Margin|Metrics|Design)` 均零命中。
- **`CornerRadius = N` 字面赋值直方图**（`osu.Game` 下，排除 `Tests` 目录，289 处——早前一次统计给出 260，是把两处
  `CornerRadius = 10 - border_weight`（`border_weight=2`，实际解出 8）误计成字面 10 所致，已更正）：
  10→83、5→74、20→24、4→22、6→19、3→18、8→10、2→8、15→6、0→6、1→4、7→2、50→2、40→2、3.5→2、25→2、1.5→2、
  2.5→1、16→1、14→1。5 的整数倍集合 `{10,5,20,15,0,50,25}` ≈ 197/289 ≈ 68%；`{4,8,16}` 只占 33/289 ≈ 11%——
  **不是干净的 4/8px 栅格**，且存在真实的非整数离群值（3.5、1.5、2.5）。
- 8 个具名 `CORNER_RADIUS` 常量，6 个不同取值，互不引用（没有共享基准）：`BeatmapCard`=8、`ShearedButton`=7、
  `ShearedNub`=5、`LabelledDrawable`=15、`ModSelectPanel`=7、`Notification`=6(protected)、`RoomPanel`=10(protected)、
  `Panel`（选歌页）=10。
- Margin/Padding/Spacing 字面值直方图（`new MarginPadding(N)` + 字段锚定 `{Left/Right/Top/Bottom/Horizontal/
  Vertical=N}` + `Spacing=new Vector2(a,b)`，裸 `Margin=N`/`Padding=N` 两种写法在本仓库实测零命中）：约 1958 个
  token，多数值 10→363、5→336、0→299、20→155、2→150、4→94、3→66、15→62、1→50、8→31、30→30、7→25、40→24、
  6→23、9→18、16→12、2.5→11、12→10、35→10、50→7、70→7、1.5→7、25→6、7.5→5、100→5、60→5。5 的倍数合计约
  66.6%——占优但不排他；非 5 倍数的字面值大量作为**独立硬编码**重复出现而非共享常量，例如字面 `9` 在
  `FormDropdown.cs`、`FormButton.cs`、`SidebarIconButton.cs`、`LegacyAccuracyCounter.cs`、`SetupSection.cs`
  五个互不相关的文件里各自写死。
- 至少一个间距常量是**派生值而非字面量**：`SettingsSubsection.VERTICAL_PADDING = (header_height=43 -
  header_font_size=20) * 0.5f`——任何"数值是否可复制"的判据都要先定义派生常量算不算"可复制的数字"。
- 具名 margin/padding 常量同样各自独立、互不构成体系：`OsuGame.SCREEN_EDGE_MARGIN=12f`、
  `SettingsPanel.CONTENT_MARGINS=20`、`ShearedOverlayContainer.PADDING=14`、`Overlays.WizardScreen
  .CONTENT_PADDING=30`（注意此类实际命名空间是 `osu.Game.Overlays`，不是 `Screens/Edit`）、
  `WaveOverlayContainer.WIDTH_PADDING=80`/`HORIZONTAL_PADDING=50`、`OverlayStreamItem.PADDING=5`、
  `ToolbarButton.PADDING=3`、`EditorSidebar.PADDING=3`、`BeatmapSetOverlay.Y_PADDING=25`、
  `SongSelect.CORNER_RADIUS_HIDE_OFFSET=20f`（此项例外：与 `OsuGame.SCREEN_EDGE_MARGIN` 组合成
  `WEDGE_CONTENT_MARGIN`，不是完全孤立）。

### 2.4 动效（时长与缓动）

- **同样没有集中式常量类**：所有 `*_DURATION`/`*_LENGTH` 都是各组件自己声明的 `const`，访问级别与数值互不统一：
  `OsuHoverContainer.FADE_DURATION=500`(protected,float)、`OsuMenu.FADE_DURATION=280`(protected,double)、
  `WaveContainer.APPEAR_DURATION=800`/`DISAPPEAR_DURATION=500`(public,float)、
  `SettingsPanel.TRANSITION_LENGTH=600`、`NotificationOverlay.TRANSITION_LENGTH=600`（与前者数值和用法模式相同，
  却毫无代码级共享——"抄惯例"而非"共享常量"）、`Toolbar.transition_time=500`(private,double)、
  `PopupDialog.ENTER_DURATION=500`/`EXIT_DURATION=500`、`BeatmapCard.TRANSITION_DURATION=360`、
  `ScalingContainer.TRANSITION_DURATION=500`(internal)、`LoadingSpinner.TRANSITION_DURATION=500`(public)。
- **缓动函数使用分布**（2647 个非测试 `.cs` 文件，1919 处 `Easing.X`——更正早前误计的 1905/24 种为 1919/25 种）：
  `Easing.OutQuint` 独占 1335/1919 ≈ 69.6%；其后 `Out`=102、`OutExpo`=75、`In`=71、`OutPow`=48、`OutElastic`=32、
  `OutElasticHalf`=27、`InQuint`=26、`OutCubic`=23、`InOutQuart`=22、`InOutSine`=17、`OutQuart`=16、
  `OutElasticQuarter`=15、`None`=15、`OutQuad`=14、`InSine`=14、`InOutCubic`=14、`OutSine`=12、`InOutExpo`=12、
  `InQuad`=10、`InCubic`=9、`InOutQuint`=5、`InQuart`=3、`OutBounce`=1、`InOutQuad`=1。**`OutQuint` 是压倒性的默认
  入场/揭示缓动**，可作为机械判据里"官方惯例"的默认值。
- `OsuHoverContainer.FADE_DURATION=500` + `Easing.OutQuint` 在 hover-in 与 hover-out 两个方向**对称使用**——是"标准
  hover 反馈时长"的最佳候选。
- `UIHoldActivationDelay`（长按确认延迟，用户可配置设置项）默认 **200.0ms**，范围 0–500ms，步进 50ms——这是设置驱动
  的值，不是静态令牌。
- **点击闪光反馈**：`OsuButton`（基类 `Button`）与 `OsuAnimatedButton`（基类 `ClickableContainer`，两者血缘完全无关）
  各自独立硬编码 `FadeOutFromOne(800, Easing.OutQuint)` / `FlashColour(FlashColour, 800, Easing.OutQuint)`——同一
  数值在两个互不共享代码的类层级里重复出现，即便没有代码级共享，也构成事实上的官方惯例。
- **按下/松开的时长与缓动不对称**：按下用刻意远超真实按住时长的长时值（`OsuButton`：`ScaleTo(0.9f, 4000,
  OutQuint)`；`OsuAnimatedButton`：`ScaleTo(ScaleOnMouseDown=0.75f, 2000, OutQuint)`，让缩放永远处于"进行中"不会
  播完）；松开都是 `ScaleTo(1, 1000, OutElastic)` 的短促回弹——机械复制规则要保留这种方向性不对称，不能取平均值。
- `Toolbar` 的显隐过渡（更正早前"单一时长+方向性缓动"的简化说法）：`MoveToY` 在 PopIn 与 PopOut 里**完全一致**
  （`transition_time=500` + `Easing.OutQuint`，方向上没有缓动差异）；只有 `Fade` 在时长和缓动上都不同——PopIn 是
  `transition_time/4=125ms` + `OutQuint`，PopOut 是全 `500ms` + `InQuint`。
- **屏幕级过渡没有任何框架/OsuScreen 层默认时长**：`osu.Framework.Screens.ScreenTransitionEvent` 只是个
  `Last`/`Next` 数据壳，`Screen.OnEntering`/`OnExiting` 是空的 no-op 虚方法。`OsuScreen` 唯一内置的动效只是顶层 logo
  的到场淡出：`logo.FadeOut(300, Easing.OutQuint)`。每个具体屏幕自己写自己的字面时长——不存在一个"标准屏幕进出场时长"
  可抄。
- `HoverClickSounds.cs`（同时被 `OsuButton` 直接引用、被 `OsuAnimatedButton` 通过继承的 `CreateHoverSounds`
  引用）**零时长/缓动值**——它只解析播放 `Sample`，"点击反馈"这件事在官方代码里天然拆成视觉闪光（时长/缓动）和音效
  （无时长概念）两条独立管线。

---

## 三、数值是否可复制的机械判据（Q3）

综合以上事实，可提炼出的、可执行的检验步骤（陈述已发现的判据信号，不代做取舍）：

1. **文件许可证层**：数值本身若以字面参数形式出现在 `osu.Game`/`osu.Game.Rulesets.*` 的 `.cs` 文件里（MIT，
   ppy Pty Ltd 版权），复制该数字受 MIT 约束——需在实质性副本里附带版权声明与许可声明
   （`<repo>` 目前全仓无此声明，`grep -rl "ppy Pty Ltd"` 对 `LICEN*`/`*.md` 零命中，是一个独立于任何具体数值取舍
   的现存缺口）。
2. **数字是否依赖非 MIT 资产才有意义**是比"文件许可证"更细一级的判据：
   - **纯几何数字**（`CornerRadius`、`Shear`、`Size`、位置偏移、透明度、渐变节点）不依赖任何贴图/字体即可复现，是
     最干净的可抄类——例：`ArgonWedgePiece` 的 `CornerRadius=10f`/`Shear=(0.8,0)`/`Size=(400,100)`，
     `ArgonMainCirclePiece` 的 `BORDER_THICKNESS`/`GRADIENT_THICKNESS` 等公式，`ArgonHealthDisplay` 的
     `MAIN_PATH_RADIUS=10f`/`glow_path_radius=40f`/`main_path_glow_portion=0.6f`。
   - **只有对照具体位图实例才有意义的数字**是弱可抄类——例：`ArgonSongProgress` 的
     `song_progress_offset_height = 36 + padding`，源码自己的注释是"Hard to find this at runtime, so taken from
     the most expanded state during replay"（对着某次回放的最展开状态量出来的，不是设计值）。
   - `ArgonKeyCounter` 给出了一条上游自认的、可机械识别的两分法："taken from Figma"（`line_height=3`、
     `name_font_size=10`、`count_font_size=14`）vs "eyeballed"（`Height=30×1.5`、`Width=35×1.5`）——遇到类似注释时
     可直接按其分类。
   - **字体族名字符串**（`"Torus"`、`"Venera"`、`"Inter"`）永远不可抄，无论宿主 `.cs` 文件许可证如何——它们指向
     `.osu.Game.Resources` 包里的外部字形文件；围绕它们搭建的**数字刻度**（px 尺寸、`FontWeight` 枚举值）本身是
     MIT 纯数据，可抄，即使配套的字形不可抄。
   - **按字符串名查贴图/着色器**（`textures.Get("Gameplay/osu/disc")`、`shaders.Load(...,"TriangleBorder")`、
     `textures.Get("Gameplay/Fonts/argon-counter-0")`）**永远不可抄**——即使宿主文件是 MIT，字符串指向的是
     `ppy.osu.Game.Resources`（`Version=2026.710.0`）这一分开授权的包，且该二进制在整棵参照树里**完全不存在**
     （`.png`/`.ttf`/`.otf`/`.fs`/`.vs` 全部搜索为零）。
3. **外部资产自身的许可证分层**（只在港口真的想要该资产本体、而非仅仅数字时才相关）：`ppy/osu-resources` 官方
   README 原话："the majority of content in this repository is licensed under CC-BY-NC 4.0"，但明确"some fonts
   have separate licencing"——`Inter`（OFL 1.1）与 `Noto`（Apache 2.0）走宽松许可（若独立从各自上游获取），但
   `Torus`/`Torus-Alternate`/`Venera` 各自的 `LICENCE` 文件写"This font requires a commercial licence for
   distribution"并指向付费市场（myfonts.com / losttype.com）——**比单纯 CC-BY-NC 更严**，没有任何非商业档位可用。
   CC-BY-NC 本身对"非商业用途"的定义是"not primarily intended for or directed towards commercial advantage or
   monetary compensation"——本项目"纯前端、无后端、无账号、免费"的定位，字面上可能落入这个定义，值得注意这与
   "osu-resources 一律不可用"的笼统框架有出入；但这个空间**不适用于 Torus/Torus-Alternate/Venera**，三者在任何
   档位下都不可用。
4. **频率信号**（较弱、统计性、非许可证依据）：一个数值在**多个互不相关的文件/类层级**里独立重复出现且无共享符号
   （例如 `800ms`+`OutQuint` 分别硬编码在 `OsuButton.OnClick` 与 `OsuAnimatedButton.OnClick`；`0.2` 的斜切系数经
   `OsuGame.SHEAR` 被约 50 处引用），是"这个数值本身构成官方潜规则"的证据，可用于决定该抄哪个数，但**不构成许可证
   论证**。
5. **频率信号的反例同样真实存在**，不能当作全称规律：斜切系数除 `0.2` 外还有 `0.8`（`ArgonWedgePiece`、
   `PanelSetBackground`、`DrawableRoomPlaylistItem`）、`0.1`~`0.5` 一整套动画序列（`CoverReveal`）、以及一处直接写死
   `0.2` 字面量而不引用 `OsuGame.SHEAR` 的 `MetronomeDisplay`；圆角有 6 个不同取值分布在 8 个具名常量上；缓动在
   按下/松开、揭示/关闭两个维度上都存在方向性不对称。"取最常见值"这条机械规则会在故意偏离常规的组件类别
   （戏剧性背景、大型新奇过渡）上失灵。
6. **逐值判据之外，还存在一层独立的"整体观感/汇编"（selection-and-arrangement）风险，判例本身并不统一**：
   - **支持"整体观感本身可构成侵权"一侧**：*Tetris Holding, LLC v. Xio Interactive, Inc.*, 863 F.Supp.2d
     394 (D.N.J. 2012) 认定被告"copied the game's entire 'look and feel'"——把游戏尺寸、"garbage lines"、
     "ghost"方块、变色、自动补位这些各自平凡的选择组合在一起复刻——已"akin to literal copying"，即使 Tetris
     的规则/机制本身不受保护。（本条经二手判例摘要转述，未直接读到判决原文全文，标注为二手来源。）
   - **限缩到"实质等同才算"一侧**：*Apple Computer, Inc. v. Microsoft Corp.*, 35 F.3d 1435 (9th Cir. 1994)
     认定在过滤掉不受保护/已授权/功能性元素之后，GUI 的"整体概念与感觉"（selection and arrangement）只享有
     "thin" 保护，只挡得住"virtually identical"的复制，普通相似/神似不算；Apple 自己的"整体比较"主张因此被
     驳回。
   - *Lotus Development Corp. v. Borland Int'l, Inc.*, 49 F.3d 807 (1st Cir. 1995)（最高法院 4-4 票维持、
     无意见书，`516 U.S. 233 (1996)`；判例效力**只及第一巡回区**，且长期有争议）：认定一套具体的、本可以有
     其它设计的菜单指令层级，若被定性为 §102(b) 意义上的"method of operation"，可以**完全不受保护**（不是
     "thin"，是零保护），且这个结论"不取决于是否存在其它可选设计"。这是唯一可能反过来支持"协调一致的令牌
     体系＝功能性一致性机制而非表达性选择"这个论证方向的判例，但效力范围窄、且有争议，不是可安心依赖的
     结论。
   - *Google LLC v. Oracle America, Inc.*, 141 S. Ct. 1163 (2021)——离本题最近的最高法院案例——**刻意回避**
     了"接口/结构层面的 selection and arrangement 是否可版权"这个问题本身，只假定（"for argument's sake"）
     可版权后直接用合理使用（fair use）结案。截至目前，**没有可控判例**正面回答"一组界面级数值常量的组合
     排布"是否构成受保护的表达。
   - `Feist Publications, Inc. v. Rural Telephone Service Co.`, 499 U.S. 340 (1991) 与 17 U.S.C. §101 的
     "compilation" 定义给出第二道门槛：即使承认某种组合享有汇编式保护，该保护也**只覆盖具体的排布本身、不
     覆盖底层事实/常量**，且要求排布本身跨过（哪怕很低的）独创性门槛——纯机械式的排布（Feist 自己举的例子是
     按字母排序的电话簿）跨不过这道门槛。
   - **没有找到任何已报道判例**直接处理"抽象 UI 设计令牌数值组合（圆角+间距+缓动+斜切，脱离具体渲染像素）"
     这个具体问题——检索只找到设计令牌教程/文档，没有诉讼；现有判例全部围绕**完整可感知的渲染画面**（Tetris
     的游戏画面、Apple 的 GUI 画面），把结论套到"从不生成相同像素、只共享数字"的场景是判例本身没有做过的
     类推，不应被当作已有定论引用。
   - 另有一个不要求"消费者混淆/商业使用"的独立理论——商品外观（trade dress, Lanham Act）——但按
     `Wal-Mart Stores, Inc. v. Samara Bros., Inc.`, 529 U.S. 205 (2000)，产品设计**不能天生具有显著性**，
     必须证明"secondary meaning"（公众看到该外观特征会联想到特定来源）才受保护，且功能性外观绝对不受
     保护；本项目无商业使用、无来源混淆场景（免费、非受雇于 ppy、无独立市场），这条理论对本票的现实相关性
     低，但与上面的版权汇编理论是两套独立分析，不应混为一谈。
7. **CC-BY-NC 4.0 的范围经核实需做一处澄清，不构成对已有事实的否定**：`ppy/osu-resources` 的 CC-BY-NC 4.0
   许可本身第 2(a)(1) 条**允许**"非商业目的"下"produce, reproduce, and Share Adapted Material"（即标注来源
   前提下的二次创作衍生作品）；`<repo>` 目前"`src/skin/default/` 下不得出现任何二进制资源"这条内部规则
   **比 CC-BY-NC 法律上要求的更严**（CC-BY-NC 本身并不禁止非商业性的改编重绘，只要求署名且限定非商业），是
   项目自选的更保守立场，不是对"CC-BY-NC 完全禁止衍生"这一错误认知的更正——三款字体
   （Torus/Torus-Alternate/Venera）各自的 `LICENCE` 文件另行规定"requires a commercial licence for
   distribution"，**没有**非商业档位，比 CC-BY-NC 更严，这条排他性结论不受本条澄清影响。

### 现实世界执法先例（ppy 对"轮廓相似但非字面文件复制"的实际反应）

- **检索未找到任何实例**：ppy 论坛、`blog.ppy.sh`、`ppy/osu` 与 `ppy/osu-resources` 的 GitHub、公开网络检索，
  均未找到 ppy 曾因"第三方项目用独立绘制的素材复刻了某官方皮肤的观感/轮廓"（区别于商标/名称使用，或字面复用
  ppy 自己的素材文件）而发表评论、DMCA 或采取行动的案例。
- **peppy（Dean Herbert）本人最接近的公开表态**是 2016 年博文"demystifying open source osu!"
  （`blog.ppy.sh/post/143727030323/`），按二手检索摘录：**只**把红线画在"商标名称"与"osu! 图形资源文件本身"
  两条上——"if you want my approval, you're not going to get it, but I probably* won't take legal action as
  long as you don't use any of the osu! graphic resources or names"；对玩法规则复用明确表态不介意（"I
  'borrowed' the rules for each game mode from already existing games and to be honest I don't believe
  there should ever be copyright/patent placed on any kind of basic gameplay elements"）。这条声明**完全
  没有提到**"重新绘制但观感相似"的素材，既不能读成许可，也不能读成禁止。**该引文本身未能核实原文**
  （`blog.ppy.sh` 直接抓取返回 HTTP 403，且本环境的网页抓取工具明确拒绝 `web.archive.org`），只有一次网络
  检索的二手转述，且二次检索未能重现同一段原话——列为**未核实**，使用前建议用不受阻的工具直接访问原文复核。
- **反方向的实际数据点**：一个持续维护的第三方浏览器 osu! 复刻（`github.com/BlaNKtext/webosu`，PixiJS 实现，
  2021-09-21 创建，截至 2026-09-07 未被 archive/disable，75 星），比"轮廓相似"更激进——直接在仓库里打包一份
  `skin.7z` 皮肤素材压缩包，其 README 自陈"Some files are property of ppy"——5 年内未见任何 takedown 记录。
  这只能证明"对不起眼的小型粉丝网页复刻，观察到的是不执法"，不能反推"ppy 认为这样做没问题"；也不是"轮廓相似"
  本身的先例，因为这个项目做得比轮廓相似更过界（直接分发原始素材文件）却仍未见反应。
- 2023 年 1 月一起"皮肤 + DMCA"事件（RudJ/fudge 的"Taking down my skinhub"）经检索**无法确认**发起方是否为
  ppy、也无法确认起因是否涉及与官方皮肤的视觉相似性——现有材料不支持把它当作任何一个方向的先例，仅记录避免
  被误引。
- `McOsu`、`opsu!` 两个长期存在的玩法复刻客户端从未见 ppy 提起法律行动，但两者都不构成"官方皮肤的视觉复刻"
  先例——`McOsu` 自我定位是练习工具而非外观复刻，`opsu!` 相关文档提到的限制是"不得在皮肤/谱面之外使用 osu!
  的图形资产"，同样只针对字面素材文件，不是独立绘制的相似轮廓。

---

## 四、"受 ruleset 染色的元素必须画成无彩色"是否应提升为令牌层规则（Q4）

- **官方确有"无彩色底 + 单一变量染色"的先例，且不止一处**：
  - `ArgonWedgePiece`（HUD chrome，Argon 内置外观里被实例化两次）：`InternalChild` 是一个纯色 `Box`，只在
    `LoadComplete()` 里靠一个 `AccentColour` bindable（默认 `#66CCFF`）算出的竖向渐变（两个透明度节点 0.0/0.25）
    染色——形状本体不带任何色相。
  - `TrianglesV2`（跨 Mods 面板列、`LoadingSpinner`、主菜单 `OsuLogo` 共用的背景装饰组件）：`texture =
    renderer.WhitePixel`（真正的无彩色 1×1 GPU 纹理），每个实例经 `.Colour`/`ColourInfo` 在渲染期相乘染色——这是比
    `OverlayColourProvider`（它直接算出最终 HSL 色，不经过任何单独的无彩色底图）更字面意义上的"底图无彩色、渲染时
    染色"实现，且用在**非游玩** chrome 里。
  - Argon 自己的命中物件视觉（`ArgonMainCirclePiece`、`ArgonFollowCircle`、mania `ArgonNotePiece`）**不走这个
    模式**——它们直接在纯色 `Circle`/`Box` 上设 `.Colour`/渐变，没有独立的无彩色底图可染，因为压根没有贴图。
- **与港口措辞最贴近的官方先例其实是 Legacy 渲染器，不是 Argon**：`LegacyMainCirclePiece.CircleSprite` 加载一张真实
  皮肤 PNG 后 `.Colour = LegacyColourCompatibility.DisallowZeroAlpha(accentColour)`（贴图×颜色相乘）；同文件的
  `OverlaySprite` 则从不被赋 `.Colour`（恒按贴图本身的颜色渲染）。**这个"贴图×Colour 相乘"模型同样存在于
  ruleset 自己的 Default（非 Legacy、非 Argon）命中圆里**：`Default/CirclePiece` 加载 `Gameplay/osu/disc`，
  `Default/MainCirclePiece` 直接 `circle.Colour = accentColour`（连同 `explode.Colour`/`glow.Colour`）——也就是说
  Triangles（退回 Default 命中圆）**同样在执行这个贴图相乘染色模型**，这条模型并非 Legacy 独有。
- **官方唯一真正"强制"（而非约定）无彩色像素数据的地方**：`LegacyTextureLoaderStore` 对恰好 4 个具名 legacy taiko
  贴图（`taiko-bar-right`、`taikobigcircle`、`taikohitcircle`、`taikohitcircleoverlay`）在载入时强制转
  BT.601 灰阶（`image.Mutate(i => i.Grayscale(GrayscaleMode.Bt601))`），注释引用 osu!stable 的同款公式
  `0.299·r + 0.587·g + 0.114·b`——**只对经 `LegacySkin` 加载的皮肤生效**（Classic/Retro/用户导入的 legacy 皮肤），
  从不作用于 `ArgonSkin`，且范围严格限定在这 4 个贴图名，不是写在任何地方的通用皮肤作者准则。
- **"可染色的都会被染色"本身不是官方全称规则**：`ArgonMainCirclePiece` 的白色描边默认恒为白色，只在命中那一刻的状态
  过渡里才染色（源码注释原话如上）；Legacy 滑条球体的染色被一个显式的每皮肤布尔开关
  `SkinConfiguration.LegacySetting.AllowSliderBallTint` 门控——默认球体颜色是白，`RetroSkin` 显式把该开关设为
  `"0"`（关闭），`DefaultLegacySkin`（Classic 2013）显式设为 `"true"`（开启）——即官方先例里"部分元素固定颜色、
  是否染色是逐皮肤的可选开关"同样是被证实存在的模式，不是"必须染色"的反例被例外掉，而是并列的另一种官方做法。
- 整棵参照树里没有任何一处 prose/文档字符串陈述"皮肤贴图应为无彩色以便被染色"这样的通用作者准则——代码层面能找到的
  只有上面这条范围极窄的 4 贴图强制转灰阶，其余场景要么是"完全不用贴图"（Argon 命中物件），要么是"加载一张真实带
  色相的贴图再乘一层颜色"（Legacy/Default 命中圆）。
- `<repo>/src/app.css`（港口目前的令牌层文件）**目前零处**提及 tint/无彩色/achromatic 相关内容——若把这条规则
  提升进令牌层，是对 app.css 现状的一次全新添加，不是对已有惯例的正式化。

### 4.1 框架层染色的色彩空间（`osu.Framework`，补全"仍未查明"里原先的缺口）

`Drawable.Colour` 的乘法语义与 `Interpolation.ValueAt` 的实现都不在钉住的 `osu.Game` 参照树内，本节经 `gh api`
在线拉取 `ppy/osu-framework` 核实，**不是**从 `$OW_REF_ROOT/osu` 本地读到的。`osu.Game.csproj` 里
`<PackageReference Include="ppy.osu.Framework" Version="2026.629.0" />` 对应 `osu-framework` 的一个轻量 tag
`2026.629.0`（`git ref` 无独立 tag 对象），指向 commit `a0b031e7ff6c83d81da26fcbece7d25edbd222b4`，提交日期
2026-06-29，落在 `b11b274d`/`fc819e0` 这个 5 天窗口之内——本节结论就钉在这一个 Framework commit 上。

- **乘法染色是线性光空间相乘，不是 sRGB 空间相乘**：`SRGBColour` 的 `operator *` 先各自 `ToLinear()`（sRGB→线性），
  按分量相乘（含 alpha 通道），再 `ToSRGB()`（线性→sRGB）存回。`Drawable.computeDrawColourInfo()`
  （`ColourInfo ourColour = alpha != 1 ? colour.MultiplyAlpha(alpha) : colour;` 之后
  `ci.Colour.ApplyChild(ourColour)`）与 `ColourInfo.ApplyChild()`（`singleColour *= childColour.singleColour;`）
  正是这条链路——从公开的 `Drawable.Colour` API 一路调用到这个线性相乘的 operator。
- **`Interpolation.ValueAt` 对颜色的插值同样是线性光空间**：`GenericInterpolation<TEasing>.ValueAt(double,
  Color4, Color4, ...)` 的 XML 文档注释原话"Interpolates between two sRGB Color4s in a linear (gamma-correct)
  RGB space."；实现是两端点各自 `ToLinear()`、按分量线性插值（含 alpha）、结果 `ToSRGB()`。`ColourInfo
  ValueAt(...)`/`SRGBColour ValueAt(...)` 两个重载都下沉到这个 `Color4` 版本逐顶点/逐角计算。
- **sRGB↔线性转换公式是完整的 IEC 61966-2-1 分段曲线，不是简化的 gamma 2.2 近似**：`Color4Extensions` 里
  `GAMMA = 2.4`；`ToLinear`：`color <= 0.04045 ? color/12.92 : ((color+0.055)/1.055)^2.4`；`ToSRGB`（反函数）：
  `color < 0.0031308 ? 12.92*color : 1.055*color^(1/2.4) - 0.055`；`color==1` 有一个纯性能快捷路径直接返回 1
  （1 是该曲线与其反函数共同的不动点，不构成语义偏差）。
- **`SRGBColour.operator *` 里的"白色快捷路径"不是对线性语义的偏离**：当任一操作数是不透明白色
  `(1,1,1,1)` 时直接返回另一操作数（或只处理 alpha），跳过线性往返——乘不透明白色在两个色彩空间里都是恒等运算，
  结果与走完整线性路径一致；记录此项是为了防止有人把这条分支误读成"染色有时发生在 sRGB 空间"的反例。
- **上游自己的文档注释存在内部矛盾（属于 osu-framework 自身的文档漂移，不是本调研或港口的错误）**：
  `ColourInfo.cs` 类级注释写"These colours are always stored in linear space."，但它的字段类型是
  `SRGBColour`，而 `SRGBColour.cs` 自己的注释写"Internally this struct stores the colour in sRGB space...This
  struct converts to linear space by using the Linear member."——代码实际行为与 `SRGBColour.cs` 的说法一致
  （存储是 sRGB 编码的 `Color4 SRGB`，`Linear` 是一个计算属性），`ColourInfo.cs` 那句"always stored in linear
  space"是过期/错误的文档注释。
- **本节范围仅限 CPU 侧 C# 运算**，不涉及、也未核实 GPU 管线（顶点/片元着色器、帧缓冲格式、sRGB 感知的混合硬件
  状态）是否会对这些已经是 sRGB 编码的顶点色再做一次转换——要回答这个需要读着色器源码（如 `sh_Utils.h`、veldrid
  后端），本次未取用，不应默认"没有"。
- **对 Q4 的直接意义**：官方"无彩色底图 + 乘法染色"这条模式，其乘法本身发生在**线性光**空间；若港口的 Pixi/WebGL
  贴图着色管线按 sRGB 编码像素值直接相乘（大多数不做显式线性化的 2D 渲染管线的默认行为），数值结果与官方在中间调
  区域会有系统性差异——这是"是否要把该规则提到令牌层"这一问题之外的、独立的一条色彩空间事实，本节只记录事实、不
  代做取舍。

---

## 五、皮肤优先级与可替换面细节表（供上文引用）

- `SkinManager.AllSources`：当前皮肤 → 若是 legacy 再插 `DefaultClassicSkin` → 追加 `TrianglesSkin`；
  `RulesetSkinProvidingContainer` 逐 source 套 `Ruleset.CreateSkinTransformer`；`BeatmapSkinProvidingContainer`
  在最高优先级（谱面自带皮肤）。
- 5 套 Protected 内置皮肤，默认 `ArgonSkin`，`GetAllUsableSkins()` 固定顺序：Argon → Argon Pro → Triangles →
  Classic(2013) → Retro(2008) → `<Random Skin>` → 用户皮肤（按名排序）。Argon Pro 是 `: ArgonSkin`，不重写
  `GetDrawableComponent`，只重写 `GetSample` 追加 `Gameplay/ArgonPro/` 音色。
- `ArgonSkin.GetTexture`/`TrianglesSkin.GetTexture` 都只是 `Textures?.Get(componentName, ...)` 的直通——`Textures`
  是这个皮肤**自己实例**的 `TextureStore`，由 `RealmBackedResourceStore<SkinInfo>` 只从这个 `SkinInfo.Files`
  里取文件；内置皮肤的 `CreateInfo()` 不附带任何 `Files`，所以**理论上**这两个 `GetTexture` 对任意组件名恒返回
  `null`——但这不是永久保证：`SkinManager` 构造函数把内置皮肤的 `SkinInfo` 写进真实 realm 数据库（不是一次性快照），
  且 `SkinEditor.save()`→`SkinImporter.Save()` 在用户对 Protected 皮肤做 HUD 布局改动并保存时，**会**往其
  `SkinInfo.Files` 写入 `skininfo.json`/`{GlobalSkinnableContainers}.json` 这类布局文件（无 `Protected` 门槛拦
  截），只是这些附加文件从不是位图纹理，所以纹理查找在实践中仍然恒为 null，但原因是"没有任何流程会往里塞图片"，
  不是"结构上不可能"。

---

## 六、许可证边界的字面文本

- `$OW_REF_ROOT/osu/LICENCE`（无扩展名，`LICENCE.md` 不存在）：标准 MIT，`Copyright (c) 2025 ppy Pty Ltd
  <contact@ppy.sh>`，含"The above copyright notice and this permission notice shall be included in all copies or
  substantial portions of the Software"条款与 AS IS 免责声明。
- README 的 Licence 一节原话："*osu!*'s code and framework are licensed under the MIT licence... Please note that
  this *does not cover* the usage of the 'osu!' or 'ppy' branding... Please also note that game resources are
  covered by a separate licence. Please see the ppy/osu-resources repository for clarifications."
- `ppy/osu-resources` README："The majority of content in this repository is licensed under CC-BY-NC 4.0... Some
  fonts have separate licencing; please ensure to check their local licence files before distributing them."
  CC-BY-NC 4.0 第 2(a)(1) 条只许"NonCommercial purposes only"，第 1(i) 条定义 NonCommercial 为"not primarily
  intended for or directed towards commercial advantage or monetary compensation"；第 3(a) 条要求 Share 时保留
  署名/版权声明/许可证声明/免责声明引用/来源链接。
- `Fonts/Torus/LICENCE`、`Fonts/Torus-Alternate/LICENCE`（同文字同链接）："This font requires a commercial licence
  for distribution. Please see https://www.myfonts.com/fonts/paulo-goode/torus/ for more details."
  `Fonts/Venera/LICENCE`："...Please see http://www.losttype.com/font/?name=venera for more details."——三者没有
  任何免版税/非商业档位，是比 CC-BY-NC 更严格的排他。
- `Fonts/Inter/OFL.txt`：SIL Open Font License 1.1；`Fonts/Noto/LICENSE.txt`：Apache License 2.0——但这两个文件
  **不在本参照树内**（`osu.Game.Resources` 未被 vendor 进 `$OW_REF_ROOT/osu`，只作为 NuGet 包
  `ppy.osu.Game.Resources`（`Version=2026.710.0`）引用，`UseLocalResources.ps1` 显示正常路径是切到相邻的
  `../osu-resources/` 检出目录），本机没有该目录，这两条许可证文本经 `gh api` 拉取 `ppy/osu-resources` 在线仓库
  核实，不是从钉住的参照树本地读到的。
- `osu.Game.csproj`：`<PackageReference Include="ppy.osu.Framework" Version="2026.629.0" />` 与
  `<PackageReference Include="ppy.osu.Game.Resources" Version="2026.710.0" />` 是两个独立的包引用。
- `<repo>` 现状：`git grep -i "ppy Pty Ltd"`、`find -iname "licen*"` 均零命中（`.tmp/*.cs` 里有历史遗留的上游
  参考源码副本，但 `.tmp/` 已被 `.gitignore`，不计入已跟踪仓库）——MIT 要求的版权声明目前在这个仓库里完全缺失。

---

## 七、动效与斜切的补充常量

- `OsuGame.SHEAR = new Vector2(0.2f, 0)`，文档注释"A common shear factor applied to most components of the
  game."，被 `ShearedButton`/`ShearedNub`/`ShearedRangeSlider`/`ShearedSearchTextBox`/`ShearedSliderBar`/
  `ShearedDropdown`/`ScreenFooterButton`/`ModSelectPanel`/`ModSelectColumn`/`ModSelectOverlay`/
  `DrawableGameplayLeaderboardScore`/`DailyChallengeIntro`/多个 RankedPlay 屏幕等约 49 个非测试文件引用。
  `0.2` 换算成 CSS `skewX` 角度约 **11.31°**（`atan(0.2)`），是港口当前 `--shear: -6deg` 的约 1.88 倍陡。
- 例外：`ArgonWedgePiece`/`PanelSetBackground`/`DrawableRoomPlaylistItem` 用 `0.8`；`CoverReveal`（Matchmaking
  Ranked Play 入场动画）用一整套 `0.1`~`0.5` 的动画序列；`MetronomeDisplay` 直接写死 `0.2` 字面量而不引用
  `OsuGame.SHEAR`（全仓唯一一处重复该字面量而非引用常量的地方）。
- **反向斜切补偿是官方普遍写法**：几乎每个套了 `Shear = OsuGame.SHEAR` 的容器，内部文字/图标容器都会反向
  `Shear = -OsuGame.SHEAR` 让内容视觉不倾斜（`ShearedButton`/`ShearedSearchTextBox`/`ShearedDropdown`/
  `ShearedRangeSlider`/`ShearedSliderBar`/`DialogButton`/`ScreenFooterButton` 等，全仓 78 处 `Shear =
  -OsuGame.SHEAR`），另有专门的 `ShearAligningWrapper` 类按父级高度补偿左侧留白，使垂直排列的斜切元素保持对齐。
- 斜切组件的圆角常有两档：7px（`ShearedButton.CORNER_RADIUS`，被 `ShearedDropdown`/`ModFooterInformationDisplay`/
  `RankingInformationDisplay` 直接引用同一符号；`ModSelectPanel.CORNER_RADIUS` 数值恰好也是 7，但是**独立声明**、
  不引用 `ShearedButton` 那份）与 10px（`ScreenFooterButton.CORNER_RADIUS`，footer 导航按钮，配一个更小的 3px
  内嵌徽标圆角）。

---

## 八、间距/圆角与非游玩四屏（SongSelect/Settings/Results/MainMenu chrome）的补充

- `BeatmapCard.CORNER_RADIUS = 8`（选歌卡片圆角，纯数值常量）。卡片"面板底色"不是单一层：卡片中部文字区域
  （`BeatmapCardContentBackground`）用 `colourProvider.Background2`，`Dimmed` 时切到 `Background4`
  （`BeatmapCard.TRANSITION_DURATION=360` + `Easing.OutQuint`），同一组件上另叠一层
  `ColourInfo.GradientHorizontal(White.Opacity(0), White.Opacity(0.2f))` 渐变；左侧 80×80 缩略图区域用真实封面图 +
  独立的 `colourProvider.Background6` 暗化蒙层；按钮条背景在 `colourProvider.Background3` 与下载态强调色
  `colours.Lime0` 之间渐变——三处底色互不相同，不是单一"面板底色"。
- 上文 2.1 节已给出 `OverlayColourProvider` 的完整色槽公式与四屏色相分配（Blue/200、Purple/255、Aquamarine/160、
  ScreenFooter 动态、MainMenu 完全在此体系之外）。

---

## 九、被核实推翻的说法（REFUTED，不得当作事实使用）

以下两条来自对港口自身 `src/app.css` 现状的探测，**原始说法已被核实推翻**，仅记录以防误信：

1. **原说法**："app.css 里 `--panel` 兼容别名注释只提到'编辑器几个 canvas、DebugHarness'，但实际至少有 3 个真实消费者
   （SongSelect.svelte、Results.svelte、DebugHarness.svelte），注释漏记了 2 个。"
   **推翻**：`grep` 命中的 `SongSelect.svelte`/`Results.svelte` 那两处 `var(--panel)` 字符串，都在 `<script>`
   块的**历史说明性注释**里（叙述"上一版组件用过这个已被移除的 token"），两个文件实际的 `<style>` 区块里都**没有**
   `var(--panel)`。真实的、活的消费者**只有 `DebugHarness.svelte:149`** 这一处。反过来，注释提到的"编辑器几个
   canvas"也是过期的——`src/editor` 目录本身已不存在。正确表述：`--panel` 目前只有 1 个真实消费者
   （`DebugHarness.svelte`），app.css 注释里"编辑器 canvas"这个说法本身才是过期的那一半。
2. **原说法**："`.shear`/`.unshear` 工具类配对只在 SongSelect.svelte 一处使用，其余 5 个文件（GameplayScreen、
   Results、MainMenu、Settings、OffsetWizard）都绕开这对工具类、各自直接写 `skewX(var(--shear))`。"
   **推翻**：`.shear`/`.unshear` 配对实际在**至少 7 个文件的模板**里成对出现（GameplayScreen.svelte、
   GameplayTransition.svelte、MainMenu.svelte、OffsetWizard.svelte、Results.svelte、Settings.svelte、
   SongSelect.svelte）——原说法的检索方法只搜了 CSS 选择器定义（`\.shear\b`），搜不到模板里的
   `class="... shear ..."` 用法。另外还有 `HitErrorBar.svelte`、`LoadingScreen.svelte` 两个文件才是真正"只用裸
   `var(--shear)`、从不配对 `.shear`/`.unshear`"的例外，原说法也没提到这两个。

---

## 十、`pinned-b11b274d` 与 `fetched-fc819e0` 在本票范围内的逐树复核

补一次针对本票四问涉及的所有文件/目录的显式 `git diff pinned-b11b274d fetched-fc819e0 -- <path>` 复核（只读，未
`checkout`），结论是**本票已引用的每一个事实都未受这 5 天窗口影响**：

- **`osu.Game/Skinning` 整个目录只有 1 个文件有差异**：`git diff ... --stat -- osu.Game/Skinning` 只输出
  `osu.Game/Skinning/BeatmapSkinProvidingContainer.cs | 3 ++-`（2 行新增/1 行删除）。`ArgonSkin.cs`、
  `ArgonProSkin.cs`、`TrianglesSkin.cs`、`LegacySkin.cs`、`LegacyBeatmapSkin.cs`、`SkinManager.cs`（5 套
  Protected 内置皮肤及其固定顺序的定义处）**全部零差异**。
- **这唯一的差异与任何内置皮肤的外观/令牌无关**：`BeatmapSkinProvidingContainer.AllowSampleLookup` 从
  `sampleInfo => BeatmapHitsounds.Value` 改成 `sampleInfo is StoryboardSampleInfo || BeatmapHitsounds.Value`
  （外加一行 `using osu.Game.Storyboards;`）——这是放宽 storyboard 自带采样的查找门槛，跟本票任何一条视觉/
  皮肤事实都不相交。
- **`OsuColour.cs`、`OsuFont.cs`、`OsuGame.cs` 三个文件在两个 tag 之间逐字节相同**（`git diff ... | wc -l` 三者
  均为 0）——第二节的配色/字型刻度常量、第七节的 `OsuGame.SHEAR` 都钉在这三个文件上，因此全部确认未受影响；
  `SHEAR = new Vector2(0.2f, 0)` 那一行在两个 tag 里连**行号**都相同（`OsuGame.cs:113`）。
- **四个 ruleset 的 `Skinning/Argon` 与 `Skinning/Default` 目录，两个 tag 之间逐一 `--stat` 均为空**（Osu/
  Taiko/Catch/Mania 共 8 个目录）——第一节里 Argon 命中物件程序化绘制、Default 命中物件贴图依赖的对比结论不受
  这个窗口影响。
- **没有任何 ruleset 在任一 tag 下存在 `Skinning/Triangles` 目录**（`find .../Skinning -maxdepth 1 -type d` 对
  四个 ruleset 都只列出 `Argon`/`Default`/`Legacy`）——这不是"两个 tag 之间发生了变化"，而是这条路径本身
  从未存在过，与第一节"Triangles 只提供 HUD 布局、命中物件退回各 ruleset 的 Default"这条事实**互相印证**而非
  矛盾。
- **整个 32 文件差异集里，落在 `osu.Game/Graphics/` 或任意 `*/Skinning/*` 路径下的只有 2 个文件**：上面的
  `BeatmapSkinProvidingContainer.cs`，以及 `osu.Game/Graphics/UserInterface/DialogButton.cs`。后者是一个
  **真实的反例**，记录以防被误解为"两个 tag 之间没有任何视觉常量变化"：`DialogButton`（通用确认弹窗按钮，供
  `PopupDialogButton` 使用，不是任何命中物件/皮肤可换肤面）的 `hover_duration` 从 `300` 改成 `400`，
  `ColourContainer` 新增 `CornerRadius = 5`，阴影 `EdgeEffect` 从 `Colour = Black.Opacity(0.2f), Radius = 5`
  改成 `Colour = Black.Opacity(0.05f), Radius = 6`，装饰背景从 `Triangles`（`TriangleScale=4`,
  `ColourDark=OsuColour.Gray(0.88f)`）换成 `TrianglesV2`（`Alpha=0.1f`, `Velocity=0.7f`,
  `Blending=Additive`），并整块删掉一个纯色 `BackgroundColour`/`background` 的 `Box`（`OsuColour.Gray(34)`）。
  经核对，`osu.Game/Skinning` 与四个 ruleset 的 `Skinning` 树里没有任何地方引用 `TrianglesV2`/`new
  Triangles`——这次替换与第四节讨论的 `TrianglesV2`（跨 Mods 面板/LoadingSpinner/主菜单 OsuLogo 共用的无彩色
  染色底图组件）虽是同一个类，但用在完全不同的消费者上，不影响第四节任何一条无彩色染色的先例事实。
- **CLAUDE.md 记录的差异统计与本地实测的原始 `--stat` 数字不一致，此处按实测口径记录、不擅自更正上游文档**：
  `CLAUDE.md` 写"两者功能面差 26 文件 / +246 −112"；本次 `git diff pinned-b11b274d fetched-fc819e0 --stat`
  的原始输出是"32 files changed, 520 insertions(+), 115 deletions(-)"——两组数字对不上（可能 26/+246/−112 是
  排除了某类路径或测试文件之后的口径，未深究），但这个差异**不落在任何外观/令牌相关文件上**，不影响本票任何
  结论，仅记录以便日后核对 CLAUDE.md 本身这句话。
- **`fetched-fc819e0` 在本地镜像里没有记录父提交**（`git show --no-patch --format=%P fetched-fc819e0` 输出为
  空），所以 `git log pinned-b11b274d..fetched-fc819e0` 只返回 1 条提交——`fc819e0` 自己的提交信息（一条修
  taglib 把大写扩展名音频文件误判为"corrupted"的 editor 修复），与实际横跨 32 个文件、多个互不相关领域的树
  差异内容完全对不上号。这确认了 `CLAUDE.md` 规定的比较方法（只用不移动 HEAD 的 `git diff <tag> <tag> --
  <path>`，不用 `git log`/`checkout`）在这两个 tag 之间是**必须**的，而不只是一条一般性最佳实践——`git log`
  在这里具体地会把人导向错误的提交信息。

---

## 仍未查明

- **已解决**：`Skin.cs` 基类 `GetDrawableComponent` 的默认/兜底实现、`LegacyBeatmapSkin` 自己的 switch、以及
  `HUDOverlay.cs` 里 `SkinnableContainer` 的全部实例化点，均已在第一节"内置外观应对齐哪个官方皮肤"下逐行追完
  （`Skin.cs` 按字典查找、对三个枚举值一视同仁；`LegacyBeatmapSkin` 的 switch 没有拦截性 `return null`；全仓库
  只有 `HUDOverlay.cs`（细分 `Playfield`/`MainHUDComponents` 两个 lookup）与 `SongSelect.cs` 两处真正
  `new SkinnableContainer(...)`，经 `git diff pinned-b11b274d fetched-fc819e0` 复核这些文件在两个 tag 间也无
  差异，见第十节）。
- `ArgonHealthDisplayBackground`/`ArgonHealthDisplayBar`、`ArgonSongProgressBar`/`ArgonSongProgressGraph` 是否还有
  独立的几何常量文件未找到；这六个具名 HUD 组件里没有发现任何类似"OsuFont.Numeric"的数字专用字体枚举调用。
- **已解决**：`osu.Framework.Graphics.Drawable.Colour` 的乘法语义与 `Interpolation.ValueAt` 对颜色的插值实现，
  均已经 `gh api` 拉取 `ppy/osu-framework`（钉在 `2026.629.0` / commit `a0b031e7ff6c...`）核实，见新增的 4.1
  节——两者都是线性光空间运算（先 `ToLinear()` 再算再 `ToSRGB()`），且用的是完整 IEC 61966-2-1 分段 EOTF，不是
  简化 gamma 曲线。**仍未解决的窄化后剩余问题**：GPU 侧（着色器、帧缓冲格式、sRGB 感知混合状态）是否会对这些已
  编码为 sRGB 的顶点色再做一次转换，需要读 `sh_Utils.h`/veldrid 后端源码，本次未取用。整棵 `osu.Game` 参照树里
  仍然没有找到任何 prose/文档字符串陈述"皮肤贴图应为无彩色以便被染色"这样的通用作者准则（这一句与色彩空间无关，
  在第一次调研时就已确认，不属于本次新解决的部分）。
- `taiko` 侧没有一个类字面命名为 `DefaultCirclePiece`（共享基类实际叫 `CirclePiece`，位于
  `Taiko.Skinning.Default` 命名空间）；`"TriangleBorder"` 着色器的 `.fs`/`.vs` 源码在整棵 ppy/osu 树里未找到（随
  `ppy.osu.Framework` 包分发，不在此参照树范围内）。
- `SettingsPanel` 各 section 本身没有发现独立于 20px 内容边距之外的"卡片级"圆角或填充处理常量；`SongSelect` 自身
  主体/表头 `Box` 的填充常量未做穷尽核实（只确认了它的 `OverlayColourScheme.Blue` 赋值与 `BeatmapCard` 在该配色
  方案下对 `colourProvider.Background2` 的消费）。
- 没有找到任何早于 `bd291d0`（"archive: working-tree baseline as of 2026-09-06"）的提交讨论过
  "照搬官方皮肤的轮廓也算照搬"这句话或 mania `textureLibrary.ts` 里的七轮重设计叙事——这段历史在版本控制里第一次
  出现时已经是完整的、已被放弃的七轮叙事本身，且全部只以单个源码文件的注释形式存在，没有对应的逐轮 git 提交，无法
  从提交记录反推每一轮对应的具体日期/会话。
- 没有找到任何 owner 原话专门指示 `#3d9dff` 这个具体色值，也没有找到任何 owner 原话专门讨论字体/字族选择——
  `docs/SPEC.md`/`docs/HANDOFF.md`/`docs/HANDOFF-2026-07-22.md`/`.scratch/restart-2026-09/decision-sheet.md`/
  `.scratch/restart-2026-09/issues/20-walk-decisions-high.md` 里"字体"二字只出现在版权排除条款里，从未作为独立的
  排版决策出现过。
