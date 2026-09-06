# 内置外观对齐官方哪一套,token 怎么在版权边界内导出

Type: grilling
Status: resolved

## Question
[走决策表 · 高杠杆(Q1–Q8)](20-walk-decisions-high.md) 的 Q8 已经定了两件事:
**内置外观做一套**(接缝按多套设计),以及设计阶段的默认立场是
**官方有的先做到,官方没有的不做**、归档不再作为观感来源。

那么下一个问题就锐利了:**这一套对着官方的哪一套,以及 token 怎么从它导出而不越过版权线。**

要答的:

1. **对齐哪一套**。官方有 5 套 Protected 内置皮肤,默认选中 `ArgonSkin`,
   固定顺序 Argon → ArgonPro → Triangles → Classic(2013) → Retro(2008)
   (见 [research/20-round2-facts.md](../research/20-round2-facts.md) §G)。
   对 Argon(官方当前默认、也是唯一在 `GetDrawableComponent` 里硬编码组装 HUD 清单的那套)?
   还是 Triangles(lazer 早期默认)?还是不绑定单一套、只取「官方通用结构」?
2. **token 从哪来**。`src/app.css` 现有 201 行 token 是**归档实现**的。地图 Notes 第 4 条:
   允许从归档搬运,但**每次搬运都必须是写进 spec 的显式决定**。
   三端:整体沿用归档 token / 只沿用结构性 token(间距、字阶、圆角)而色板重定 / 全部重定。
   注意 Q8 只裁了「观感元素」不作为归档来源,**没有裁 token 数值**——这条要单独答。
3. **版权边界怎么落到 token 上**。SPEC §0 的硬约束是
   「**照搬官方皮肤的轮廓也算照搬**,不只是照搬文件」,且 `src/skin/default/` 下不得有任何
   二进制资源(纹理是运行期生成的 SVG data URI,`svgDataUri()` 用 `btoa()` 所以 SVG 必须纯 ASCII)。
   那么:**间距 / 圆角 / 字阶 / 动效时长这类数值算不算「轮廓」?**
   官方的 `ComboColourNormalisationAmount = 0.2`、`UIHoldActivationDelay = 200ms`、
   `KiaiFlash` 的 `flash_opacity = 0.25f` / `fade_length = 80` 这类常数,
   照抄是「数值 parity」还是「照搬轮廓」?这条线画在哪,决定了后面每个组件能抄到什么程度。
4. **会被 ruleset `.tint` 的元素必须画成无彩色**——这条已有的硬约束要不要升成 token 层的规则
   (即色板里显式区分「可 tint 的无彩色底」与「成品色」)。

答案要记录:对齐的那一套及理由、token 的来源逐类(色板 / 间距 / 字阶 / 圆角 / 动效曲线)、
以及一条可执行的版权判据——**下一个人拿着它就能判断某个具体数值能不能抄**。

## Round 1 · 所有者原话（2026-09-07）

> Q1 A Q2 a Q3 b Q4 c Q5 我不确定，这不是我应该决定的

事实底稿 [research/24-look-and-token-facts.md](../research/24-look-and-token-facts.md)（12 路扇出 + 每条 claim
一路对抗核实，118 条），选项表 [prep/24-builtin-look-options.md](../prep/24-builtin-look-options.md)。

初步归位（未定稿，Round 2 后再写 `## Answer`）：

- **Q1 = (A) 只留法律层**，**与推荐不同**（推荐 (B)）。`CLAUDE.md:10` 那句「照搬官方皮肤的轮廓也算照搬」作废——
  它本来就不在 `docs/SPEC.md` 里（全 `docs/` 无「轮廓」二字），且与地图 Notes 第 2 条「间距、动效时序、缓动曲线
  照官方」互相禁止。版权判据自此只有一层，且是机械的。
- **Q2 = (a) Argon**（同推荐）。连带接受三条事实：Argon 的 3 处纹理例外（全在 osu! ruleset，封闭可穷举）、
  HUD 数字字形是位图（`Gameplay/Fonts/argon-counter-*`，必须独立设计）、5 个 piece 用 FontAwesome（第三类外部资产）。
- **Q3 = (b) 机制照搬、色相自选**（同推荐）。`OverlayColourProvider` 的「一个色相 → 25 个 HSL 具名色槽」推导
  照搬，「逐屏换相」这个结构保留，色相值自选。
- **Q4 = (c) 功能色全部自定**，**与推荐不同**（推荐 (a) 逐字照抄）。SPEC §0 那条「具体色值原创选取，不精确复制
  官方任何已知蓝色系 hex 值」维持原样。
  **由此产生一次重新归类（Round 2 待确认）**：Q1=(A) 之后版权判据只剩法律层，那么 SPEC §0 这条配色条款
  **不再是版权规则，而是设计规则**——它约束的不是「能不能抄」，是「我们要不要长成那样」。这个区分必须写进
  判据，否则「一条可执行的版权判据」会自相矛盾（法律层说 `OsuColour` 的 hex 可抄，配色条款说不抄，两句话
  必须分属不同的规则族才能同时成立）。
  连带交付物：星级光谱（13 档）、rank 字母色（9 档）、判定色（Great/Ok/Meh/Miss/ComboBreak）三套表**由设计
  系统自行定义**，进 25 号票的第一批交付清单。
- **Q5 = 所有者明示不由他决定**（原话「我不确定，这不是我应该决定的」）。归位为**技术裁定**：这题问的是
  令牌层的组织方式，理由是本项目的 Pixi 单 draw call 批处理，与产品观感无关——所有者的判断是对的，这不是
  他的决定。裁定与理由写在 `## Answer`，并标明是技术裁定而非所有者裁定，**不冒充所有者同意**。

## Round 2 · 所有者原话（2026-09-07）

问的是逐类 token 的具体数值（斜切角度 6° vs 11.31°、动效时长 220 vs 500、间距 4 系 vs 5 系、字阶与缓动）。

> 我不认为这些需要我决定。这不是大方向或者功能性问题。

**这是一次高度上的裁定，本身就是答案**：逐类 token 的**具体数值**不属于本地图（destination 是**功能范围** spec），
它们由 Notes 第 3 条管辖的设计阶段（token + 组件先行、逐屏静态稿先行）裁定。本票因此只交付**通则**与**默认值的
来源规则**，不交付数值本身。

**连带改判（写明，不悄悄翻面）**：Round 2 里对斜切角度、动效时长、间距刻度三行，我推荐的是「维持港口现行值」，
论据是「所有者在 Q4 划的『颜色是我们的』这条线延伸到这几行」。所有者否掉了这个前提——他没有把这几行当成自己的
观感决定，而是当成设计阶段的活。前提消失后，tie-breaker 回到 **Q8 已经裁定过的**设计阶段默认立场「官方有的先做到，
官方没有的不做」。按它派生，这三行的默认值**朝官方**，与 Round 2 的推荐相反。详见 `## Answer` 第二节。

## Answer

| 问 | 裁定 | 与推荐 |
| --- | --- | --- |
| 对齐哪一套 · 游玩 + HUD | **Argon** | 同 |
| 对齐哪一套 · 非游玩四屏 | **无此问题**——皮肤够不到；参照物是官方 UI 代码本身，采用 `OverlayColourProvider` 的「一个色相 → 25 个 HSL 色槽」推导机制，保留「逐屏换相」结构，**色相值自选** | 同 |
| 版权判据 | **只留法律层**；`CLAUDE.md:10`「照搬官方皮肤的轮廓也算照搬」**作废** | **改**（推荐加一条整屏判据） |
| 官方功能色表（星级光谱 / rank / 判定色） | **全部自定**；SPEC §0「具体色值原创选取」维持原样 | **改**（推荐逐字照抄） |
| 「可 tint 元素画成无彩色」升不升令牌层 | **条件裁定（技术裁定，非所有者裁定）** | 所有者明示不由他决定 |
| 逐类 token 的具体数值 | **不属于本地图**，由设计阶段按下述通则裁定 | 所有者裁定的高度 |

---

### 一、内置外观对齐 Argon（游玩 + HUD），非游玩四屏没有这个问题

**先修正票据前提**：皮肤能触达的面比「Argon 还是 Triangles」这个问题窄得多。`GlobalSkinnableContainers` 枚举
**恰好 3 个成员**（`MainHUDComponents` / `SongSelect` / `Playfield`），而 `SongSelect` 这个挂点在 Argon 与
Triangles 下**字节级相同**——都是 `new DefaultSkinComponentsContainer(_ => { // do stuff when we need to. })`，
零默认组件。主菜单（只有音效 + 一个 `welcome_text` 精灵 + 一个 `MenuGlow` 标量色 + 喷泉星星贴图）、结算页
（51 个 `.cs` 里唯一的皮肤触点是 6 处音效）、设置页（零命中）**完全在皮肤系统之外**。

⇒ **只有 Playfield + HUD 真正吃这个选择。**

**选 Argon 的理由**（三条，第二条是决定性的）：

1. 官方当前默认就是 Argon，Q8 的立场「官方有的先做到」直接指向它。
2. **它是唯一一套「我们必须自绘的东西，官方以可抄形式给出了」的皮肤。** Argon 的命中物件是纯程序化 MIT 代码
   （`ArgonMainCirclePiece` = 4 个 `Circle` + `RingPiece` + `kiaiContainer` + `OsuSpriteText` + `FlashPiece`，
   零 `Texture`）；Triangles **自己没有命中物件实现**，退回各 ruleset 的 Default，而 osu! 的 Default 恰恰加载
   `Gameplay/osu/disc`、`ring-glow`、`approachcircle` 三张贴图——**这三个文件在整棵 ppy/osu 树里一个都不存在**
   （随 `ppy.osu.Game.Resources` 分发）。**选 Triangles 不降低资源依赖，反而升高，且升高的那部分我们永远看不到。**
   （其余三个 ruleset 的 Default 实现全部程序化，所以这条差异**只体现在 osu! ruleset**。）
3. 它是唯一给出完整 HUD 清单的那套：通用簇（`Ruleset == null`）恰好 11 项——两块 `ArgonWedgePiece`(380×72) /
   `ArgonScoreCounter` / `ArgonHealthDisplay` / `BoxElement` / `ArgonAccuracyCounter` /
   `ArgonPerformancePointsCounter`(Scale 0.8) / **两条**镜像 `BarHitErrorMeter` / `ArgonSongProgress` /
   `ArgonKeyCounterDisplay`；模式专属簇（`Ruleset != null`）恰好 3 项——`DrawableGameplayLeaderboard`(36,115) /
   `ArgonComboCounter`(36,-66，Scale 1.3) / `SpectatorList`。位置常量在源码里（血条 `Width=300` `BarHeight=30`
   `Position=(50,20)`，分数 `(250,50)`，正确率 `(-20,20)`……）。⇒ HUD 静态稿有一个**具体**的对齐目标。

**连带接受的三条事实**（不是可选项，是 Argon 的真实形状）：

- **Argon 不是 100% 程序化，但例外集合封闭可穷举**：只有 osu! ruleset 里 3 处——`ArgonReverseArrow`
  (`Gameplay/osu/repeat-edge-piece`)、`ArgonSpinnerProgressArc`(`Gameplay/osu/spinner-glow` + `SpinnerGlow`
  着色器，**着色器源码本身也不在 ppy/osu 树里**)、`ArgonCursorTrail`(`Cursor/cursortrail`)。mania / taiko / catch
  的 Argon 代码零纹理命中。这三处必须自绘。
- **HUD 数字字形不是字体，是位图**：得分 / 连击 / 正确率走 `ArgonCounterSpriteText` 的
  `new FontUsage("argon-counter", 1)`，逐位从 `textures.Get("Gameplay/Fonts/argon-counter-{0-9|dot|percentage|wireframes}")`
  取图。⇒ **数字字形是本项目必须独立设计的一件交付物**，任何字体/字号令牌都盖不住它。
- **FontAwesome 是第三类外部资产**：`ArgonReverseArrow`(`AngleDoubleRight`)、mania `ArgonNotePiece`(`AngleDown`)、
  taiko `ArgonSwellCirclePiece`(`Asterisk`) 与 `ArgonCentreCirclePiece`/`ArgonRimCirclePiece`/`ArgonTickPiece`
  (`AngleLeft`) 都用 `SpriteIcon` 绑它。既不是 osu-resources 也不是 Torus。

**非游玩四屏的色彩架构**：采用 `OverlayColourProvider` 的推导机制——
`getColour(saturation, lightness) => Colour4.FromHSL(Hue / 360f, saturation, lightness)`，**一个色相推出 25 个
具名色槽**（`Colour0..4`={1,.8}/{1,.7}/{.8,.6}/{.6,.5}/{.4,.3}；`Highlight1`={1,.7}；`Content1/2`={.4,1}/{.4,.9}；
`Light1..4` 饱和度 .4、亮度 .8/.75/.7/.5；`Dark1..6` 饱和度 .2、亮度 .35/.3/.25/.2/.15/.1；`Background1..6`
饱和度 .1、亮度 .4/.3/.25/.2/.15/.1；`Foreground1`={.1,.6}）。**「逐屏换相」这个结构保留**（它是导航可供性），
**色相值自选**（官方是选歌 200 / 设置 255 / 结算 160，照搬会让设置面板整个变紫，与 SPEC §0「整站以蓝色系为主」
冲突）。附一条官方事实：**主菜单全树零个 `OverlayColourProvider` 构造**，官方自己就把主菜单放在这套体系之外。

---

### 二、token 的来源逐类

**通则**（由所有者已裁的三条派生，不是新决定）：

> **除配色外，凡官方有对应数值的，以官方值为默认起点；官方没有的（刻度类），由设计阶段发明。**
> 设计阶段有权偏离官方默认值，但**每次偏离要在静态稿里写一行理由**——与 Notes 第 4 条对归档搬运的要求同一纪律。

派生依据：Q1=(A) 之后没有任何规则拦结构性数值；Q8 的设计阶段默认立场是「官方有的先做到」；Q4=(c) 把配色单独
划出去。**具体数值本身不属于本地图**（所有者 Round 2 裁定）。

**这一步不要读漏**：所有者的「这不需要我决定」是**高度**裁定（这些不是他该决定的东西），**不是选项裁定**——
Round 2 的问句里确实有一个「(c) 不定，交设计阶段的静态稿定」的选项，但他**没有选它**，他否定的是这批问题
被摆到他面前这件事本身。所以「不属于本地图」不等于「不设默认值」：默认值由 Q8 已裁的立场机械派生，
设计阶段可以偏离、但要写一行理由。这正是 Notes 第 3 条「设计系统先行、静态稿先行」所需要的**起点**——
交一张没有起点的白纸给设计阶段，才是把这次裁定读反了。

| token 类 | 官方有没有 | 来源与默认值 | 谁定 |
| --- | --- | --- | --- |
| 色板 · 功能色（星级光谱 / rank 字母 / 判定色） | 有（`OsuColour`，纯 MIT 数值） | **自定**（Q4=c）。三套表由设计系统交付：星级光谱 13 档、rank 9 档、判定色 5 档 | 设计阶段 |
| 色板 · chrome 层次 | 有（机制） | **机制照搬** `OverlayColourProvider`，25 色槽公式逐字；**色相自选**，逐屏换相结构保留 | 本票已定机制；色相值设计阶段 |
| 色板 · 品牌强调色 | 有，但是招牌（`OsuLogo` 的 `ff66ab→b6346f`） | **自定**，维持蓝色系（SPEC §0，所有者已确认方向）。注：`#3d9dff` 这个具体值是会话挑的，**无所有者原话**，设计阶段可改 | 设计阶段 |
| 字阶 | **有** | **照抄** `OsuFont.Style`：Title 32 / Subtitle 28 / Heading1 22(Bold) / Heading2 18(SemiBold) / Body 16 / Caption1 14 / Caption2 12，`DEFAULT_FONT_SIZE=16`。**上游文档漂移，以代码为准**：`Title`/`Subtitle` 的 XML 注释写 semi-bold，代码是 `Regular` | 默认已定 |
| 字面（字族） | 有，**不可用** | **必须自选**。Torus / Torus-Alternate / Venera 的 `LICENCE` 写明「requires a commercial licence for distribution」，**无非商业档位**；Inter 是 OFL 1.1、可独立取得，港口现行栈已含它。**连带约束（源自 [21 号票](21-walk-decisions-medium.md) 的 Q29，非本票裁定）**：Q29 已裁多语言四种（en / zh / ja / ko），字族栈**必须覆盖 ja / ko**——Inter 不含 CJK，港口现行栈只有 `PingFang SC` / `Microsoft YaHei`（无日韩）。官方自己的 CJK 兜底是 **Noto（Apache 2.0，可独立取得）** | 硬约束 |
| 数字字形（得分 / 连击 / 正确率） | 有，是位图 | **必须独立设计**（见第一节） | 设计阶段 |
| 缓动 | **有，压倒性** | **默认取 `OutQuint`**（1919 处 `Easing.X` 里占 1335 ≈ 69.6%）。`OutQuint` = `1-(1-t)^5`；CSS 用 `linear()` 逐点逼近，或近似 `cubic-bezier(0.22, 1, 0.36, 1)`。港口现行 `cubic-bezier(0.16,0.84,0.32,1)` 不是它 | 默认已定 |
| 动效时长 | 无中心常量，**有密集惯例** | **默认取官方惯例**：hover 500（`OsuHoverContainer.FADE_DURATION`，in/out **对称**）、点击闪光 800（在两个血缘无关的类里各写一遍）、面板显隐 600、`Toolbar`/确认弹窗 500、卡片 360、菜单 280、logo 淡出 300。港口现行 120/220/380 **整体比官方快约一倍**，且无书面依据 | 默认已定，设计阶段可整组缩放（写理由） |
| 动效方向性 | **有，且刻意不对称** | **照抄这种不对称，不得取平均**：按下用远超真实按住时长的长时值（`OsuButton` `ScaleTo(0.9, 4000, OutQuint)`；`OsuAnimatedButton` `ScaleTo(0.75, 2000, OutQuint)`，让缩放永远「进行中」不播完），松开一律 `ScaleTo(1, 1000, OutElastic)` | 默认已定 |
| 斜切角度 | **有，单一共享常量** | **默认取官方** `OsuGame.SHEAR = (0.2f, 0)` = `atan(0.2)` ≈ **11.31°**（约 49 个非测试文件引用）。港口现行 `-6deg` 只有它的 53%，是归档值、**无书面决定**（Notes 第 4 条要求搬运须显式决定）。**反向补偿惯例照搬**：全仓 78 处 `Shear = -OsuGame.SHEAR`，港口的 `.shear`/`.unshear` 工具类正是同一套写法，保留 | 默认已定，设计阶段可改（写理由） |
| 间距刻度 | **没有刻度，只有分布** | **由设计阶段发明**。官方无 `Spacing.cs`/`DesignTokens.cs`；约 1958 个字面值（10→363、5→336、0→299、20→155、2→150、4→94…），5 的倍数约 66.6% 但 12/14/3/2 也大量出现。**具名常量就地采用官方值**：`OsuGame.SCREEN_EDGE_MARGIN=12`、`SettingsPanel.CONTENT_MARGINS=20`、`ShearedOverlayContainer.PADDING=14` | 设计阶段 |
| 圆角刻度 | **没有刻度，只有分布** | 同上。289 处 `CornerRadius` 字面值（10→83、5→74、20→24、4→22、6→19、3→18…），5 的倍数约 68%、`{4,8,16}` 仅 11%；8 个具名常量 6 个不同取值且互不引用。**具名常量就地采用**：`ShearedButton`=7、`ModSelectPanel`=7（独立声明）、`BeatmapCard`=8、`ScreenFooterButton`=10、`Panel`=10、`RoomPanel`=10、`Notification`=6、`ShearedNub`=5、`LabelledDrawable`=15 | 设计阶段 |
| 屏幕过渡时长 | **没有** | **本项目自定**。`ScreenTransitionEvent` 只是数据壳，`OnEntering`/`OnExiting` 是空虚方法；`OsuScreen` 唯一内置动效是 logo `FadeOut(300, OutQuint)` | 设计阶段 |

---

### 三、可执行的版权判据（三行，下一个人拿着就能判）

拿到一个具体数值，按顺序问：

1. **它以字面形式出现在 `osu.Game` / `osu.Game.Rulesets.*` 的 `.cs` 里吗？** 是 → **可抄**。
   （MIT，`Copyright (c) 2025 ppy Pty Ltd`。**前提**：仓库要带上 MIT 要求的版权与许可声明，见第五节缺口 1。）
2. **它是一个指向 `ppy.osu.Game.Resources` 的字符串名吗？**（`textures.Get("Gameplay/osu/disc")`、
   `shaders.Load(…, "SpinnerGlow")`、字族名 `"Torus"` / `"Venera"`）是 → **永远不可抄**，无论宿主 `.cs` 的许可证如何。
   围绕它们的**数字刻度**（px 尺寸、`FontWeight` 枚举值）本身仍是 MIT 纯数据、可抄。
3. **它是颜色吗？** 是 → 再过一条**与版权无关的设计排除**：**配色自定**（SPEC §0，Q4=c 维持）。

**第 3 条必须与前两条分属不同规则族**，否则判据自相矛盾：第 1 条说 `OsuColour` 的 hex 可抄，第 3 条说不抄——
两句话只有在「第 1、2 条是版权规则、第 3 条是设计规则」的前提下才能同时成立。
**Q1=(A) 的实质就是这次归类**：「照搬轮廓也算照搬」作废之后，版权只剩法律层一层；SPEC §0 的配色条款留下来了，
但它此后约束的不是「能不能抄」，是「我们要不要长成那样」。

**逐条回答票里点名的那几个常数**（Q1=(A) 之后全部落在第 1 条「可抄」）：
`ComboColourNormalisationAmount = 0.2`（20 号票 Q3' 已定要做）、`UIHoldActivationDelay = 200ms`（范围 0–500、
步进 50）、`KiaiFlash` 的 `flash_opacity = 0.25f` / `fade_length = 80` / `EarlyActivationMilliseconds = 80`、
`ArgonWedgePiece` 的 `CornerRadius=10f` / `Shear=(0.8,0)` / `Size=(400,100)`、`ArgonHealthDisplay` 的
`MAIN_PATH_RADIUS=10f` / `glow_path_radius=40f` / `main_path_glow_portion=0.6f`——**全部可抄，不需要再逐个问**。
唯一的弱可抄类是官方自己标注了来历的那种：`ArgonSongProgress` 的 `song_progress_offset_height = 36 + padding`，
源码注释是「Hard to find this at runtime, so taken from the most expanded state during replay」——对着某次回放
量出来的，不是设计值。`ArgonKeyCounter` 更直接地给了上游自己的两分法：`// These values were taken from Figma`
（`line_height=3`、`name_font_size=10`、`count_font_size=14`）对比 `// Values from Figma didn't match visually
// So these were just eyeballed`（`Height=30×1.5`、`Width=35×1.5`）——遇到这类注释按其分类即可。

判例背景（不是判据本体，仅备查，全部标注了来源强度）见
[research/24-look-and-token-facts.md](../research/24-look-and-token-facts.md) §三.6：没有任何已报道判例处理过
「脱离渲染像素的一组 UI 令牌数值组合」；现有判例（*Tetris v. Xio*、*Apple v. Microsoft*）全部围绕完整可感知的
渲染画面。

---

### 四、「可 tint 的元素画成无彩色」——技术裁定，非所有者裁定

所有者原话：「我不确定，这不是我应该决定的」。他的判断是对的——这题问的是令牌层的组织方式，理由是本项目的
Pixi 单 draw call 批处理，与产品观感无关。**以下是技术裁定，不冒充所有者同意。**

**先纠正票据前提**：官方**没有**这条通用准则。整棵参照树找不到任何「皮肤贴图应为无彩色以便被染色」的文档或注释；
唯一的强制是 `LegacyTextureLoaderStore` 对**恰好 4 个具名 legacy taiko 贴图**（`taiko-bar-right`、`taikobigcircle`、
`taikohitcircle`、`taikohitcircleoverlay`）载入时转 BT.601 灰阶，且**只对 `LegacySkin` 生效、从不作用于 Argon**。
官方主流反而是「加载一张**带色相**的贴图，再乘一层 `.Colour`」（Legacy 与 Default 命中圆都这样）。真正字面意义上
「无彩色底 × 染色」的官方先例是 `TrianglesV2`（`texture = renderer.WhitePixel`）与 `ArgonWedgePiece`（纯 `Box` +
accent 渐变），且都在**非游玩** chrome 里。

**裁定：条件裁定。** 选了 Argon 之后，命中物件基本是程序化纯色图元、直接设 `.Colour`，**根本没有「底图」可言**
（`ArgonMainCirclePiece` 就是这样，它的白色描边甚至默认恒白，只在命中那一刻才被染色——源码注释：「The border is
always white, but after hit it gets coloured by the skin/beatmap's colouring.」）。这条规则的真实标的因此只剩
「**本项目自绘、且会被 accent / combo 色乘算的贴图 / 网格**」。

- **若重建后确实存在至少一类这样的批处理贴图**（最可能的候选是 mania 音符体那条路径）→ **升到令牌层**：
  色板显式分「可 tint 的无彩色底」与「成品色」两族，并把 `OsuColour.Gray(amt)` 这个纯函数原语一并搬过来
  （它是纯数值、零资产依赖，落在判据第 1 条）。措辞**不得**写成「官方要求」——写成
  「本项目的默认皮肤里，所有会被 accent / combo 色乘算的元素画成无彩色，理由是单 draw call 批处理与避免色相相乘发浑」。
- **若该集合为空或近空** → 留在渲染层约定 + 一条设计系统检查项，**不进令牌层**。升令牌层只在有真实消费者时才值得。

触发条件本身是一句已经够锐的问句，见第五节缺口 3。

**附带一条必须写进 spec 的已知偏差**（不改变本裁定，但属于本题射程）：官方的乘法染色发生在**线性光空间**——
`SRGBColour.operator *` 先 `ToLinear()` 再逐分量相乘再 `ToSRGB()`，用完整 IEC 61966-2-1 分段曲线
（`GAMMA=2.4`；`≤0.04045 ? c/12.92 : ((c+0.055)/1.055)^2.4`），`Interpolation.ValueAt` 对颜色同样是线性光插值
（XML 注释原话「in a linear (gamma-correct) RGB space」）。不做显式线性化的 2D 渲染管线默认在 sRGB 编码值上直接
相乘，**中间调会有系统性差异**。是否对齐属于渲染层的事，本票只负责把它记成已知偏差。
（本条经 `gh api` 拉取 `ppy/osu-framework`（`2026.629.0` / commit `a0b031e7ff6c…`）核实，不是从钉住的参照树读到的；
GPU 侧是否再做一次转换未核实。）

---

### 五、对其他票的确定输入，与可切票的缺口

**给其他票的确定输入**（已就地标注，未代拍板）：

- **[25 号票](25-first-batch-components-and-comp-order.md)**：(1) 组件的「颜色 prop」是**色槽名**而不是具体 hex
  （Q3 采纳一相推导的直接后果）；(2) 第一批交付清单要加三套功能色表——星级光谱 13 档、rank 9 档、判定色 5 档
  （Q4=c 的直接后果）；(3) 再加一件独立交付物：**HUD 数字字形**（官方那套是位图，字体令牌盖不住）；
  (4) 再加一套色板：**时值染色**（1/1、1/2、1/3、1/4… 各一色）——[21 号票](21-walk-decisions-medium.md) 的
  Q20 已裁「读谱辅助三样全做」，而它与 Synesthesia 共用同一套配色，Q4=c 之下这套也由我们定义。
- **决策表 Q38（光标对齐哪一套）**：[21 号票](21-walk-decisions-medium.md) 已裁「lazer 现代默认（`UI/Cursor/*`）」。
  **与本票相容，不冲突**——但那个标签需要一处精确化：`UI/Cursor/OsuCursor` **不是**与 Argon 并列的第三套观感，
  它是**宿主**，`InternalChild` 是 `SkinnableDrawable(new OsuSkinComponentLookup(OsuSkinComponents.Cursor), _ => new DefaultCursor())`，
  向皮肤要光标；`UI/Cursor/CursorTrail` 同理是拖尾基类。Q38 真正裁掉的是 **legacy 兼容那一支**
  （`Skinning/Legacy/{LegacyCursor,LegacyCursorTrail}`）。本票选 Argon 之后，填进那个皮肤槽的是
  `OsuArgonSkinTransformer` 的 `case OsuSkinComponents.Cursor: return new ArgonCursor();` 与
  `case OsuSkinComponents.CursorTrail: return new ArgonCursorTrail();`——即 **`ArgonCursor`（`SkinnableCursor` 子类，
  `Circle` + `EdgeEffect` 程序化）+ `ArgonCursorTrail`**，而后者用 `textures.Get("Cursor/cursortrail")`、**必须自绘**。
  `DefaultCursor`（`OsuCursor` 的私有嵌套类，同样程序化，阴影是 `Color4.Pink.Opacity(0.5f)`）只是皮肤什么都不给时的兜底。
  ⇒ 两票的结论可以直接组合：**宿主用现代支，光标件用 Argon 的那两个**。措辞修正已排进
  [prep/PENDING-FIXES.md](../prep/PENDING-FIXES.md)（改别人已 resolved 的票是 leader 的活，本票不动它）。
- **决策表 Q14（主菜单收拢到什么程度）**：21 号票已裁「版式收拢 + logo 频谱环与 kiai 装饰照官方做」。
  本票只补一条**不改变该裁定**的事实：官方主菜单**全树零个 `OverlayColourProvider` 构造**，它自己就在 chrome
  色彩体系之外——所以 Q14 的「向官方结构收拢」**不含色彩架构**这一维，主菜单的配色不从那 25 个色槽里取。

**可切票的缺口（记录，不切——切票是 leader 的活）**：

1. **MIT 署名在本仓完全缺失**。`git grep -i "ppy Pty Ltd"` 与 `find -iname "licen*"` 均零命中，而已照抄的判定窗 /
   `difficultyRanges` / mod 分数倍率表就是 MIT 意义上的「实质性副本」。**这是判据第 1 条能被引用的前提**，
   且与本票任何取舍无关、独立成立。
2. **FontAwesome 的版本与署名要求未核实**。Argon 有 5 个 piece 用 `SpriteIcon` 绑它，是独立于 osu-resources 的
   第三类外部资产（FontAwesome Free 走 CC-BY 4.0 + SIL OFL，与本项目相容，但版本与署名义务本票未查）。
3. **重建后到底有哪些「自绘且会被 accent / combo 色乘算的贴图 / 网格」**。这是第四节条件裁定的触发条件；
   归档里的 `textureLibrary.ts` 与 mania 批处理路径是候选，但归档形状不自动延续到重建。
4. **`CLAUDE.md:10` 本身要不要改、何时改、由谁改。** 那一段是「三条实操推论」连写的，本票之后三条状态各不相同：
   **「照搬官方皮肤的轮廓也算照搬」已作废**（Q1=A）、`svgDataUri()` 用 `btoa()` 故 SVG 须纯 ASCII **不受影响**
   （工程事实）、「可 tint 元素必须画成无彩色」**已条件化**（本票第四节）。地图只装决策，本票因此不动 CLAUDE.md；
   但 CLAUDE.md 是每个 session 的第一读物，**一条已作废的硬约束留在那里会被后来的 session 一直当真读进去**。

**顺带记录的一条 Q4=c 后果**（已当面告知，所有者未改答案）：星级光谱自定意味着我们的星级**数值**与官方对齐到
1e-5，但**颜色**与官方不同——同一张谱面在本项目与官方客户端里星级显示的颜色不一样。

**本票产出的事实底稿**：[research/24-look-and-token-facts.md](../research/24-look-and-token-facts.md)（687 行，
12 路扇出 + 每条 claim 一路对抗核实共 118 条，参照树 `b11b274d` 全程只读；含 §十 对
`git diff pinned-b11b274d fetched-fc819e0` 的逐树复核——本票引用的每一个事实都未受那 5 天窗口影响，
`OsuColour.cs` / `OsuFont.cs` / `OsuGame.cs` 三个文件在两个 tag 之间逐字节相同）。
选项表：[prep/24-builtin-look-options.md](../prep/24-builtin-look-options.md)。
