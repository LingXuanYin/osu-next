# 24 号票的选项表（AFK 预备）

事实底稿：[research/24-look-and-token-facts.md](../research/24-look-and-token-facts.md)（12 路扇出 + 每条 claim
一路对抗核实，参照树 `b11b274d` 全程只读）。本文件只做一件事：把票里那四问压成**可以回字母的选择题**，每题带推荐。
**裁定权在所有者，本文件不代答。**

---

## 0. 事实把原来的四问改写成了什么

三条发现改变了问法本身：

1. **「对齐哪一套」的射程比票里写的窄得多。** `GlobalSkinnableContainers` 枚举**恰好 3 个成员**：
   `MainHUDComponents` / `SongSelect` / `Playfield`。主菜单、结算页、设置页**完全在皮肤系统之外**（结算页 51 个
   `.cs` 里唯一的皮肤触点是 6 处音效；主菜单只有音效 + 一个 `welcome_text` 精灵 + 一个 `MenuGlow` 标量色 +
   喷泉星星贴图；设置页零命中）。而 `SongSelect` 这个挂点在 **Argon 与 Triangles 下字节级相同**——都是
   `new DefaultSkinComponentsContainer(_ => { // do stuff when we need to. })`，零默认组件。
   ⇒ **只有 Playfield + HUD 这一面真正吃「Argon 还是 Triangles」；其余四屏没有这个选择，参照物只能是官方 UI
   代码本身。** 原 Q1 必须拆成 1a（非游玩 chrome）与 1b（游玩 + HUD）。

2. **「选 Triangles 更省版权」是反的。** Argon 的命中物件是**纯程序化 MIT 代码**（`ArgonMainCirclePiece` =
   4 个 `Circle` + `RingPiece` + `kiaiContainer` + `OsuSpriteText` + `FlashPiece`，零 `Texture`）；而 Triangles
   **自己没有命中物件实现**，退回各 ruleset 的 Default——osu! 的 Default 恰恰吃三张 osu-resources 贴图
   （`Gameplay/osu/disc`、`ring-glow`、`approachcircle`，这三个文件在整棵 ppy/osu 树里**一个都不存在**）。
   ⇒ 换 Triangles 不降低资源依赖，反而升高，且升高的那部分我们**永远看不到**（在 NuGet 包里）。

3. **「照搬官方皮肤的轮廓也算照搬」这句不在 `docs/SPEC.md` 里。** 全 `docs/` 无「轮廓」二字，只在 `CLAUDE.md:10`
   出现，且被标注为「SPEC §0 的三条实操推论」。SPEC §0 的原文禁的是：二进制资源、**图标矢量路径 / 字体文件 /
   贴图纹理**、以及 2026-07-20 那条「具体色值原创选取，**不精确复制官方任何已知蓝色系 hex 值**」。
   ⇒ 「轮廓」是某个会话的加强措辞，而它与地图 Notes 第 2 条「**间距、动效时序、缓动曲线照官方**」直接打架。
   Q3 的锐问题因此不是「间距算不算轮廓」（Notes 第 2 条已答「照官方」），而是**那句加强条款在 Q8 之后还算不算数**。

---

## 第一轮：五个可以回字母的选择题

### Q1. 版权判据的第二层（政策层）画在哪

**法律层是机械的、无需裁决**，事实已经把它固定死：

| 检查 | 结论 |
| --- | --- |
| 数值以字面形式出现在 `osu.Game` / `osu.Game.Rulesets.*` 的 `.cs` 里 | MIT，**可抄**（条件见下） |
| 数值只有对照 `ppy.osu.Game.Resources` 的具体资产才有意义（贴图名 `textures.Get("…")`、着色器名 `shaders.Load(…)`、字族名 `"Torus"`/`"Venera"`） | **永远不可抄**，无论宿主 `.cs` 是不是 MIT |
| 资产本体 | `osu-resources` 主体 CC-BY-NC 4.0；但 Torus / Torus-Alternate / Venera 各自 `LICENCE` 写明「requires a commercial licence for distribution」，**无任何非商业档位**，比 CC-BY-NC 更严 |

> **前提缺口（与本题的取舍无关，但判据成立要靠它）**：MIT 要求「实质性副本」附带版权与许可声明，而
> `<repo>` 全仓 `grep -i "ppy Pty Ltd"` 与 `find -iname "licen*"` **均零命中**。这不是未来才有的问题——
> 已经照抄的判定窗口 / `difficultyRanges` / mod 倍率表就是实质性副本。补这份声明是判据第一层能被引用的前提。

要裁的是**第二层**：政策上要不要超出法律必要再加一道线。

- **(A) 只留法律层。** MIT 里的数字一律可抄，署名到位即可；`CLAUDE.md` 那句「轮廓也算照搬」作废。
- **(B) 法律层 + 一条整屏判据。** 逐个数值按法律层判；额外只加一条、且只在**静态稿确认**那一刻检查一次：
  **成品画面不得在并排截图下被认成官方任一皮肤**。间距 / 圆角 / 字阶 / 动效时长 / 缓动 / 斜切这类结构性数值
  明确**不受**这条约束（它们不生成可辨识的画面）。
- **(C) 维持 `CLAUDE.md` 现行加强条款。** 「轮廓也算照搬」继续有效，即间距 / 圆角 / 字阶也要刻意偏离官方。

➡️ **推荐 (B)。** 三条理由：

1. **(C) 今天就自相矛盾**——地图 Notes 第 2 条白纸黑字要求「间距、动效时序、缓动曲线**照官方**」，而 (C) 禁止
   这么做。两条规则不能同时执行，必须裁掉一条。
2. **(C) 有失败先例**：`CLAUDE.md` 记着 mania 第三轮「连圆角半径都对齐了 lazer Argon」被弃用——但翻遍版本控制，
   那七轮重设计**只以源码注释形式存在，没有任何逐轮提交**，弃用理由无从证实是版权还是「看着差」。拿一条来源不明的
   先例去否定 Notes 第 2 条，代价太大。
3. **(A) 法律上足够，但把项目身份一起丢了**。Q8 定的是「官方**没有**的不做」，不是「官方有的必须逐像素照做」。
   (B) 把身份守在**画面**这一层（这正是版权法实际管的那层），把结构性数值放开。

**判例支持 (B) 的取线位置**（详见底稿 §三.6，全部标注了来源强度）：*Apple v. Microsoft*（9th Cir. 1994）认定
过滤掉功能性元素后，界面的「整体概念与感觉」只享有 **thin** 保护，只挡得住 **virtually identical** 的复制——
这与 (B) 的「不得被认成同一套」几乎是同一句话。反方向的 *Tetris v. Xio*（D.N.J. 2012）认定整体 look and feel
的复刻可以等同于字面复制，但那是**完整可感知的渲染画面**，同样落在 (B) 的射程内、不落在结构性数值上。
**没有任何已报道判例**处理过「脱离渲染像素的一组 UI 令牌数值组合」——这一点两个方向都不能拿来当定论。

---

### Q2. 游玩 + HUD（Playfield + MainHUDComponents）对齐哪一套

- **(a) Argon**（官方当前默认，唯一在 `GetDrawableComponent` 里硬编码组装 HUD 清单的那套）
- **(b) Triangles**（lazer 早期默认，只提供 HUD 布局，命中物件退回各 ruleset 的 Default）
- **(c) 不绑定单一套，只取「官方通用结构」**

➡️ **推荐 (a) Argon。** 理由：

1. **Q8 的默认立场直接指向它**——「官方有的先做到」，官方当前的默认就是 Argon。
2. **它是唯一一套「我们必须自绘的东西，官方以可抄形式给出了」的皮肤**。Argon 的命中物件 100% 程序化 MIT 代码；
   Triangles 的对应视觉在我们永远拿不到的 PNG 里。选 Triangles 等于选一套「只能靠猜」的参照物。
3. **它是唯一给出完整 HUD 清单的那套**：`Ruleset == null` 分支恰好 11 项（两块楔形背板 / 分数 / 血条 / `BoxElement` /
   正确率 / pp / **两条**镜像误差条 / 进度条 / 按键计数器），`Ruleset != null` 分支恰好 3 项（排行榜 / 连击数 /
   观战列表），连位置常量都在源码里（血条 `Width=300` `BarHeight=30` `Position=(50,20)`，分数 `(250,50)`，
   正确率 `(-20,20)`……）。设计系统那一票的 HUD 静态稿因此有一个**具体**的对齐目标，而不是「像官方那样」。
4. (c) 是伪选项：事实已证明「官方通用结构」在 HUD 上并不存在——HUD 布局**没有**任何独立于皮肤的默认，
   `Skin.cs` 基类对三个枚举值一视同仁地走字典查找，查不到就是空。不选一套就等于没有参照物。

**选 (a) 必须一并接受的三条**（都不是可选项，是 Argon 的事实形状）：

- **Argon 不是 100% 程序化，例外集合封闭可穷举**：只有 osu! ruleset 里 3 处——`ArgonReverseArrow`
  （`Gameplay/osu/repeat-edge-piece`）、`ArgonSpinnerProgressArc`（`Gameplay/osu/spinner-glow` + `SpinnerGlow`
  着色器，**着色器源码本身也不在 ppy/osu 树里**）、`ArgonCursorTrail`（`Cursor/cursortrail`）。
  mania / taiko / catch 的 Argon 代码零纹理命中。这三处必须自绘。
- **HUD 上的数字字形根本不是字体**：得分 / 连击 / 正确率走 `ArgonCounterSpriteText` 的
  `new FontUsage("argon-counter", 1)`，逐位数字从 `textures.Get("Gameplay/Fonts/argon-counter-{0-9|dot|percentage|wireframes}")`
  取**位图**。⇒ **数字字形是本项目必须独立设计的一件交付物**，任何字体 / 字号令牌都盖不住它。
- **FontAwesome 是第三类外部资产**：`ArgonReverseArrow`（`AngleDoubleRight`）、mania `ArgonNotePiece`（`AngleDown`）、
  taiko 三个 piece（`Asterisk` / `AngleLeft`）都用 `SpriteIcon` 绑 FontAwesome。既不是 osu-resources 也不是 Torus，
  是独立的第三方图标字体（FontAwesome Free 走 CC-BY 4.0 + SIL OFL，与本项目相容，但要单独确认版本与署名）。

**对 38 号题的连带**（本票不裁，只记）：决策表 Q38 推荐光标对齐 `UI/Cursor/*`。若本题选 Argon，一致的写法是
**`ArgonCursor`（纯 `CircularContainer` + `Circle` + `EdgeEffect`，程序化）+ 自绘拖尾**——本体与拖尾的答案不同，
拖尾那张 `Cursor/cursortrail` 是贴图。

---

### Q3. 非游玩四屏的 chrome 用什么色彩架构

皮肤够不到这四屏，所以参照物只能是官方 UI 代码本身。而官方在这一层**确实有**一套近似设计令牌的东西——
`OverlayColourProvider`，且它是纯 MIT 数值逻辑、零资产依赖：

```
getColour(saturation, lightness) => Colour4.FromHSL(Hue / 360f, saturation, lightness)
```

**一个色相推导出 25 个具名色槽**（饱和度 / 亮度写死，`Hue` 可换）：`Colour0..4` = `{1,.8}/{1,.7}/{.8,.6}/{.6,.5}/{.4,.3}`；
`Highlight1={1,.7}`；`Content1/2={.4,1}/{.4,.9}`；`Light1..4` 饱和度 .4、亮度 .8/.75/.7/.5；`Dark1..6` 饱和度 .2、
亮度 .35/.3/.25/.2/.15/.1；`Background1..6` 饱和度 .1、亮度 .4/.3/.25/.2/.15/.1；`Foreground1={.1,.6}`。
官方的逐屏色相：**选歌 = Blue(200)、设置 = Purple(255)、结算 = Aquamarine(160)**（三者终生不变，从不调
`ChangeColourScheme`）；页脚 `ScreenFooter` 初始 200 但会同步成当前打开的覆盖层的色相，静息值其实是 160；
**主菜单全树零个 `OverlayColourProvider` 构造**，完全在这套体系之外。

- **(a) 机制 + 官方逐屏色相表一起照搬**（选歌蓝 200 / 设置紫 255 / 结算青绿 160）
- **(b) 机制照搬，保留「逐屏换相」这个结构，色相值自选**（收在蓝→紫的窄带里，守住 SPEC §0「整站以蓝色系为主」）
- **(c) 不照搬机制，维持归档那种手挑扁平色板**（`--bg-deep` / `--surface-1..4` + 单一 `--accent`）

➡️ **推荐 (b)。** 理由：

1. **机制本身正是「接缝按多套设计」的最省实现**。Q8 已定「内置外观一套，接缝按多套设计」——若色彩层是
   「一个色相 → 25 个槽」，那么加第二套外观在色彩上就真的只是换一个数，而不是重挑 20 个 hex。归档那份扁平色板
   做不到这件事。
2. **「逐屏换相」是结构不是像素**。它是导航可供性（你一眼知道自己在设置里还是在结算里），按 Notes 第 2 条
   属于「照结构」那一侧；而具体是紫还是蓝，属于「像素自绘」那一侧。(b) 正好落在这条线上。
3. **(a) 会直接推翻 SPEC §0 那条所有者已确认方向的「整站蓝色系为主」**——照搬 255 紫会让整个设置面板变紫。
   要选 (a) 就得同时明确废掉那条。
4. (c) 的代价是把「换一套外观」永久留在「重挑一遍颜色」的成本上。

**补充事实**：`--panel` 兼容别名目前**只有 1 个真实消费者**（`DebugHarness.svelte:149`）——`SongSelect.svelte` /
`Results.svelte` 里那两处 `var(--panel)` 全在 `<script>` 的历史说明注释里，`<style>` 块中并不存在；而注释里
提到的「编辑器几个 canvas」本身已经过期（`src/editor` 不存在）。重建时这个别名可以直接不带。

---

### Q4. 官方的**功能色**表照不照抄

`OsuColour` 是纯数值、MIT、零资产依赖，其中三张表承担的是**信息职能**而不是装饰：

- **星级光谱 13 档**：`(0.1, aaaaaa) (0.1, 4290fb) (1.25, 4fc0ff) (2.0, 4fffd5) (2.5, 7cff4f) (3.3, f6f05c)
  (4.2, ff8068) (4.9, ff4e6f) (5.8, c645b8) (6.7, 6563de) (7.7, 18158e) (9.0, Black) (10.0, Black)`，
  `ForStarDifficulty` 先 `Math.Round(x, 2, AwayFromZero)` 再线性渐变采样。
- **rank 字母色**：XH/X=`de31ae`、SH/S=`02b5c3`、A=`88da20`、B=`e3b130`、C=`ff8e5d`、D=`ff5a5a`、F=`3f3f3f`。
- **判定色**：Miss/ComboBreak=`ed1121`、Meh=`ffcc22`、Ok=`88b300`、Good=`b3d944`、Great/各类 tick=`66ccff`、
  默认=`99eeff`（注意 `IgnoreMiss`/`SmallTickMiss` 用的是框架的 `Color4.Gray`，不是 `OsuColour.Gray()`）。

**这题必须单独裁**，因为它与 SPEC §0 那条 2026-07-20 的写死条款直接冲突：「具体色值原创选取，**不精确复制官方
任何已知蓝色系 hex 值**」——而星级光谱里 `4290fb` / `4fc0ff` 和判定色 `66ccff` 恰恰都是蓝。

- **(a) 三张表逐字照抄**，并明确 SPEC §0 那半句**只管品牌 / chrome 配色，不管功能色**。
- **(b) 只抄星级光谱**（因为它要和官方星级数值交叉核对），rank 与判定色自定。
- **(c) 全部自定**，维持 SPEC §0 原样。

➡️ **推荐 (a)。** 理由：这三张表在玩家眼里是**读数**不是装饰——星级光谱是数值 parity 的可视形式（地图 Notes
第 1 条已定数值 parity 算数，而我们的星级要和官方逐位对齐到 1e-5，颜色却不对齐是自相矛盾）；rank 字母色与判定色
同理，玩家靠颜色识别档位。三张表都是纯 MIT 数字、零资产依赖，落在 Q1 法律层的「可抄」格里。SPEC §0 那条的
真实意图是「不要偷官方的招牌配色」，而官方的招牌是 `OsuLogo` 那条粉色渐变 `ff66ab→b6346f`——那一条我们不碰。

---

### Q5. 「会被 ruleset `.tint` 的元素必须画成无彩色」升不升到令牌层

**先纠正一个前提**：官方**没有**这条通用准则。整棵参照树里找不到任何「皮肤贴图应为无彩色以便被染色」的文档
或注释。官方唯一的强制是范围极窄的一处——`LegacyTextureLoaderStore` 对**恰好 4 个具名 legacy taiko 贴图**
（`taiko-bar-right`、`taikobigcircle`、`taikohitcircle`、`taikohitcircleoverlay`）载入时强制转 BT.601 灰阶，
且只对 `LegacySkin` 生效、从不作用于 Argon。官方主流反而是「加载一张**带色相**的贴图，再乘一层 `.Colour`」
（Legacy 与 Default 命中圆都这样）。真正字面意义上「无彩色底 × 染色」的官方先例是
`TrianglesV2`（`texture = renderer.WhitePixel`）与 `ArgonWedgePiece`（纯 `Box` + accent 渐变），
且都在**非游玩** chrome 里。

所以按 Q8 的立场「官方没有的不做」，这条本该不做——**除非它有一条官方没有的、属于本项目的理由**。它有：
`CLAUDE.md` 记的第二条理由是**共享无彩色底图是 Pixi 把所有 note 批成一个 draw call 的前提**，这是本项目
渲染架构的事实，与官方无关。这正好落在 Q8 留的那个口子：「要做需另有明确决定」——这张票就是那个决定的地方。

- **(a) 升到令牌层**：色板显式分成两族——「可被 accent / combo 色乘算的无彩色底」与「成品色」，并把
  `OsuColour.Gray(amt)` 这个纯函数原语一并搬过来。
- **(b) 不升**：保留为渲染层约定，写进 ruleset / skin 的实现规范，令牌层不感知。

➡️ **推荐 (a)**，但**措辞要改**：不写成「官方要求」（不是事实），写成
「**本项目的默认皮肤里，所有会被 accent / combo 色乘算的元素画成无彩色**，理由是单 draw call 批处理与避免
色相相乘发浑」。

**附带一条必须记进 spec 的偏差**（不改变本题取舍，但属于本题射程）：官方的乘法染色发生在**线性光空间**——
`SRGBColour.operator *` 先 `ToLinear()` 再逐分量相乘再 `ToSRGB()`，用的是完整 IEC 61966-2-1 分段曲线
（`GAMMA=2.4`，`≤0.04045 ? c/12.92 : ((c+0.055)/1.055)^2.4`），`Interpolation.ValueAt` 对颜色同样是线性光插值
（其 XML 注释原话 "in a linear (gamma-correct) RGB space"）。而不做显式线性化的 2D 渲染管线默认在 sRGB
编码值上直接相乘，**中间调会有系统性差异**。是否对齐属于渲染层的事，本票只负责把它记成已知偏差。

---

## 第二轮（等第一轮答完再问）：逐类 token 来源表

Q2 的正题——**每一类 token 从哪来**——依赖第一轮 Q1 的政策层裁定，所以留到第二轮。材料已备好：

| token 类 | 官方有没有对应物 | 事实 | 若 Q1=(B) 的推荐 |
| --- | --- | --- | --- |
| 色板·功能色 | **有** | 见上 Q4 | 逐字照抄（Q4 已单独裁） |
| 色板·chrome 层次 | **有（机制）** | `OverlayColourProvider` 25 槽 HSL 推导 | 机制照抄、色相自选（Q3 已单独裁） |
| 色板·品牌强调色 | 有，但是招牌 | `OsuLogo` `ff66ab→b6346f` | **自选**，维持蓝（SPEC §0 所有者已确认方向；`#3d9dff` 这个具体值是会话挑的，无所有者原话） |
| 间距刻度 | **没有中心刻度，只有分布** | 全仓无 `Spacing.cs`/`DesignTokens.cs`；约 1958 个字面值：10→363、5→336、0→299、20→155、2→150、4→94、3→66、15→62……**5 的倍数约 66.6%** | 从直方图**归纳**出刻度（归纳过程本身写进 spec）；港口现行是 4 的倍数（4/8/12/16/24/32/48/64），要不要改成 5 的倍数是一个真问题 |
| 圆角 | 同上 | 289 处 `CornerRadius` 字面值：10→83、5→74、20→24、4→22、6→19、3→18、8→10……**5 的倍数约 68%，{4,8,16} 仅 11%**；8 个具名常量 6 个不同值（`BeatmapCard`=8、`ShearedButton`=7、`ShearedNub`=5、`ModSelectPanel`=7、`Notification`=6、`RoomPanel`=10、`Panel`=10、`LabelledDrawable`=15），互不引用 | 同上；港口现行 3/6/10/16 |
| 字阶 | **有** | `OsuFont.Style`：Title=32(Regular，XML 注释写 semi-bold，**上游自己的文档漂移**)、Subtitle=28、Heading1=22(Bold)、Heading2=18(SemiBold)、Body=16、Caption1=14、Caption2=12；`DEFAULT_FONT_SIZE=16` | **照抄数字**（纯 MIT 数据）。注意具体组件常常脱节：`BeatmapCardNormal` 完全不走 `Style`，用 18/14/**11** px |
| 字面（字族） | 有，但**不可用** | `Typeface` 4 个成员：Venera / Torus / Torus-Alternate / Inter。Torus 与 Venera 的 `LICENCE` 写明「requires a commercial licence for distribution」，**无非商业档位**；Inter 是 OFL 1.1、可独立取得 | **必须自选**。港口现行栈已含 Inter，合规 |
| 数字字形 | 有，但是位图 | `Gameplay/Fonts/argon-counter-*` 逐位贴图，随 osu-resources | **必须独立设计**（见 Q2 说明） |
| 缓动 | **有，且压倒性** | 1919 处 `Easing.X` 里 `OutQuint` 占 **1335 ≈ 69.6%**；其后 `Out`=102、`OutExpo`=75、`In`=71 | 把 `OutQuint`（= `1-(1-t)^5`）定为默认入场缓动。CSS 侧可用 `linear()` 逐点逼近，或近似 `cubic-bezier(0.22, 1, 0.36, 1)`；港口现行 `--ease-out: cubic-bezier(0.16,0.84,0.32,1)` 不是它 |
| 动效时长 | 无中心常量，有惯例 | `OsuHoverContainer.FADE_DURATION=500`（hover in/out **对称**，配 `OutQuint`）、`SettingsPanel`/`NotificationOverlay` 各自 `=600`（数值用法相同却零共享）、`Toolbar`=500、`PopupDialog` 进出各 500、`BeatmapCard`=360、`OsuMenu`=280、`OsuScreen` logo 淡出 300、点击闪光 800+`OutQuint`（在两个血缘无关的类里各写一遍） | **归纳惯例**。港口现行 120/220/380 与官方数量级差一档 |
| 动效方向性 | **有，且刻意不对称** | 按下用远超真实按住时长的长时值（`OsuButton` `ScaleTo(0.9, 4000, OutQuint)`；`OsuAnimatedButton` `ScaleTo(0.75, 2000, OutQuint)`，让缩放永远「进行中」不播完），松开一律 `ScaleTo(1, 1000, OutElastic)` | 保留这种不对称，**不要取平均值** |
| 斜切 | **有，单一共享常量** | `OsuGame.SHEAR = (0.2f, 0)`，注释「A common shear factor applied to most components of the game」，约 49 个非测试文件引用；**反向补偿是官方普遍写法**，全仓 78 处 `Shear = -OsuGame.SHEAR`，另有 `ShearAligningWrapper` 专门按父级高度补左侧留白 | `0.2` = `atan(0.2)` ≈ **11.31°**，港口现行 `--shear: -6deg` 只有它的 **53%**。要不要改陡是一个真问题。港口的 `.shear`/`.unshear` 工具类恰好就是官方那套反向补偿惯例，可保留 |
| 屏幕过渡时长 | **没有** | `ScreenTransitionEvent` 只是数据壳，`OnEntering`/`OnExiting` 是空虚方法；`OsuScreen` 唯一内置动效是 logo `FadeOut(300, OutQuint)`。每屏自己写字面时长 | 无可抄，本项目自定 |

第二轮还要一并问的两条尾巴：

- **间距 / 圆角改不改成 5 的倍数**（官方分布是 5 系，港口现行是 4 系）。
- **斜切角度改不改成 11.31°**（官方 `OsuGame.SHEAR`），还是维持 6°。

---

## 本票会给别的票留下的确定输入（记录，不代拍板）

- **25 号票**（第一批组件与出稿顺序）：Q3 的裁定决定第一批组件的色彩接口形状——若采纳一相推导，组件的
  「颜色 prop」就是色槽名而不是具体 hex。
- **决策表 Q38**（光标对齐哪一套）：若 Q2 选 Argon，一致写法是 `ArgonCursor`（程序化）+ 自绘拖尾，与决策表
  现行推荐的 `UI/Cursor/*` 不同。
- **新缺口（建议 leader 切票）**：MIT 署名在本仓完全缺失，而已照抄的判定窗 / `difficultyRanges` / mod 倍率表
  就是实质性副本。这是 Q1 法律层能被引用的前提，且**与本票任何取舍无关**，独立成立。
- **新缺口（建议 leader 切票）**：FontAwesome 作为第三类外部资产（Argon 的 5 个 piece 用 `SpriteIcon` 绑它），
  其版本与署名要求本票未核实。
