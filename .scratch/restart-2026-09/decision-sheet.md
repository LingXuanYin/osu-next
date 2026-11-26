# osu!web 重建 — escalated 条目决策表

输入：`.tmp/decisions.json`（212 条 escalated 条目）+ `.scratch/restart-2026-09/map.md`（Notes / Out of scope 为准）。

## 怎么用这份表

212 条 escalated 条目被压成 **37 个问题**，按杠杆从高到低排列——从上往下答，随时可以停，停在哪里都保证「已答的比未答的更值钱」。每个问题只要一句话回复；每条推荐都写成可以直接回「同意」的形状，不同意就只写你选哪支。另有 3 条被范围裁定（编辑器边界）、4 条路由到已开的两张票、4 条被地图 Notes 直接决定而降级，这三部分**不需要你回答**，列出来只是让你有机会推翻。表末《覆盖核对》逐条列出 212 个输入记录的去向与算术。

## 问题

### Q1. 触屏 / 手柄 / 触控笔要不要进目标平台（杠杆：高）

- **分叉**：把「桌面浏览器 + 键鼠」定为唯一一等终端（四个模式各省掉一套虚拟操作层、选歌页省掉第二套热区、Touch Device 这个开关直接删掉），还是把触屏也定为一等终端（则 osu! 多点触控启发式、taiko 虚拟鼓面 KDDK/KKDD、catch 左右热区、mania 触屏键区与竖版布局、选歌页触屏版式、误触屏蔽/触屏光标那一组设置全部成为必做项）；手柄与触控笔压感是同一道题的第三、第四个可选项。
- **覆盖区域**：OSTD / TAIKO / CATCH / MANIA / MODS / IMPORT(选歌) / SETTINGS
- **backing 条目（8 条）**：F-OSTD-029、F-TAIKO-012、F-CATCH-030、F-MANIA-037、F-MODS-034、F-IMPORT-031、F-SET-025、F-SET-026
- **为什么重要**：这是七个 agent 各自单独 escalate 的同一件事，也是本表里唯一一个「答一句话就删掉四个模式各一块 UI + 一组设置 + 一个 mod」的问题。答「不做」会连带把 F-MODS-034（Touch Device）从 mod 面板里删掉，也让 mania 的 MobileLayout/TouchOverlay 一组设置整体消失；答「做」则每个模式的输入层设计从一开始就要留触屏分支，事后补代价高得多。
- **推荐**：只做桌面键鼠，触屏/手柄/笔压统一不做，并在 mod 面板里删掉 Touch Device。理由：触屏是四个模式各自一套操作层加一套版式，是本表里最贵的单项，而纯静态站的实际访客与验收循环（截图/Playwright）全在桌面。
- **裁定**：**不做**。触屏 / 手柄 / 触控笔本期均不进目标平台，唯一一等终端是桌面浏览器 + 键鼠；`Touch Device`（F-MODS-034）从 mod 面板删掉，mania 的 MobileLayout / TouchOverlay 一组设置整体不存在。口径记为**「本期不进」而非「永不做」**，spec 需写明。第二、三批里分散的触屏条目由 21 号票的开场剔除步骤处理，本票不代扫。

### Q2. 导入 .osk 的生效深度到哪一层（杠杆：高）

- **分叉**：皮肤导入分三层，越往下越贵：(a) 只换游玩物件贴图 + 连击色；(b) 再加 skin.ini 的行为语义（非连击自定义色、光标点击缩放/旋转、数字与外圈层级、滑条球 tint/flip、转盘变调闪烁淡出、LayeredHitSounds、多帧动画轮播）；(c) 再加版面与 HUD（位图数字三套图集、血条/计分/准确度/排名等 HUD 组件整体替换、mania 的 [Mania] 逐列布局与逐列贴图、catch 的 HyperDash 配色）——选一层。
- **覆盖区域**：SKIN / MANIA
- **backing 条目（16 条）**：F-MANIA-033、F-MANIA-034、F-MANIA-035、F-SKIN-008、F-SKIN-009、F-SKIN-010、F-SKIN-011、F-SKIN-012、F-SKIN-013、F-SKIN-014、F-SKIN-015、F-SKIN-016、F-SKIN-018、F-SKIN-019、F-SKIN-020、F-SKIN-021
- **为什么重要**：这层线直接决定 SkinSource 接缝要暴露多少方法、渲染层有多少处要读皮肤配置，也决定 mania/catch 的版面是「本项目自己设计的一套固定布局」还是「皮肤可整体重摆」——后者会反过来约束设计系统那一票能不能把 mania 版面画死。16 条条目一次落地。
- **推荐**：做到 (b)，(c) 只做 mania 的逐列贴图与列配色、不做 [Mania] 版面覆盖与 HUD 组件替换。理由：Note 2 把皮肤导入定成「原味出口」，(a) 层根本兑现不了这个承诺；而 HUD 与版面是设计系统要负责统一的东西，交给皮肤覆盖等于放弃自己的设计目标。
- **裁定**：**做到 (c)**（与推荐的 (b) 不同）。皮肤生效深度做满三层。共存形状**对齐官方**：默认外观（含 HUD 版面）由设计系统定义、是**唯一真值来源**；皮肤覆盖走官方的「逐元素、未配置即回落」语义——`Skin.GetDrawableComponent` 对用户未配置的目标返回 `null`（注释 `It is important to return null if the user has not configured this yet`），回落到内置皮肤硬编码的默认布局，**不是整套二选一**。因此 (c) 不等于放弃自己的设计，两者是同一套机制的两端。mania `[Mania]` 节做满官方**实际消费**的键（列宽 / 列间距 / HitPosition / ScorePosition / ComboPosition / 逐列贴图与配色 / JudgementLine / KeysUnderNotes / LightFramePerSecond）；官方零消费的 9 个死键（ColumnStart、ColumnRight、UpsideDown、SeparateScore、SplitStages、StageSeparation、ComboBurstStyle、SpecialStyle、WarningArrow）不实现（观测行为与官方等价）；`NoteBodyStyle` 按官方实际的**两态**实现（官方自己就只区分 Stretch 与其余）；`Keys:` 分段照抄**精确列数匹配、无就近回退**。证据见 [research/20-round2-facts.md](research/20-round2-facts.md) §D / §E。

### Q3. 核心集之外的模式专属 mod 补不补（杠杆：高）

- **分叉**：官方在 EZ/HR/HD/DT/HT/FL/RX/AT 这套核心集之外还有一大批各模式专属 mod（osu! 的 Barrel Roll / Blinds / Bloom / Bubbles / Grow / Deflate / Magnetised / Repel / Wiggle / Traceable / FreezeFrame / Depth / Approach Different / Spin In / Transform / Target Practice / Strict Tracking，taiko 的 Simplified Rhythm，catch 的 Floating Fruits / Moving Fast，以及跨模式的 No Scope）——是明确宣布「只做核心集、这批一条不做」，还是承诺补齐（其中 Target Practice 要改写谱面结构、Strict Tracking 要改滑条跟踪判定，不只是视觉）。
- **覆盖区域**：MODS
- **backing 条目（20 条）**：F-MODS-032、F-MODS-035、F-MODS-036、F-MODS-037、F-MODS-038、F-MODS-039、F-MODS-040、F-MODS-041、F-MODS-042、F-MODS-043、F-MODS-044、F-MODS-045、F-MODS-046、F-MODS-047、F-MODS-048、F-MODS-049、F-MODS-050、F-MODS-051、F-MODS-052、F-MODS-053
- **为什么重要**：20 条一次性裁定，是本表条目数最多的一簇。答「不做」就把 mod 面板的最终形状钉死成一个可枚举的小集合，modCatalogue 也不必为这批 acronym 预留分支（CLAUDE.md 明令禁止发明计算器/ruleset 不会分支的 acronym）。
- **推荐**：只做核心集，这 20 条统一不做，但在 spec 里写明「不是不能做，是本轮不做」。理由：它们对功能 parity 的边际收益最低，且每条都要在四个模式的渲染/判定层各开一个分支。
- **裁定**：**只做核心集**（同推荐）。这 20 条统一不做，spec 写明「不是不能做，是本轮不做」。核实确认两件事：一、这 20 条里**没有一条属于 mania**（`No Scope` 只有 osu! 与 catch 子类，taiko / mania 官方就没有），故与 Q5 的「mania 全做」不构成不对称；二、**本题的 20 条不触及任何默认保留项**（NC/DC、DA、NF、SD/PF、MR、RD、mania 键位数 F-MODS-015、taiko Swap、**taiko 版** Constant Speed F-MODS-017、SO 均不在本题范围内——注意 taiko 的 CS 与 Q5 全做的 mania 版 CS 是两个不同的 mod）。**此处只担保 Q3 自己这 20 条**：F-MODS-015 同样是默认保留项，但它是被 Q4「不做转谱」击中的，不是被本题击中，见 Q4 与 Q39。见 §H。

### Q4. 跨模式转谱（converts）要不要做（杠杆：高）

- **分叉**：只做「每张谱面按它自己声明的模式来玩」（四个模式各自独立、谱面库互不借用），还是做官方的 converts 入口（任意谱面能按另一模式规则游玩）——后者要额外实现 taiko/catch/mania 三套 BeatmapConverter，其中 mania 一侧还带一整套有可复现随机种子的 Legacy Pattern Generator。
- **覆盖区域**：TAIKO / CATCH / MANIA / SBVC
- **backing 条目（5 条）**：F-TAIKO-024、F-CATCH-006、F-MANIA-013、F-SBVC-022、F-SBVC-023
- **为什么重要**：五个 agent 各自 escalate 的同一件事。答「不做」会连带删掉选歌页的 ShowConvertedBeatmaps 设置、mania 转谱专用的判定窗公式分支、taiko 的滑条→顺劈连打分支（见已路由到数值 parity 票的 F-SBVC-024），也让谱面库模型简化成「一张难度只属于一个模式」。
- **推荐**：不做转谱。证据：本轮验收线所依赖的四个 ppy golden 夹具（osu! 6.5243170265483581 / taiko 3.3190848563395079 / catch 4.039861734717169 / mania 2.3493769750220914）对应的 diffcalc-test.osu 分别写着 Mode: 0/1/2/3，全部原生，converts 不参与数值 parity 的验收线；而本项目谱面由用户自行导入，原生谱面本就够用。
- **裁定**：**不做转谱**（同推荐）。连带删掉选歌页 `ShowConvertedBeatmaps`、mania 转谱专用判定窗分支、taiko 滑条→顺劈连打分支，谱面库模型简化为「一张难度只属于一个模式」。**连带发现（本票核实）**：官方 `ManiaModDualStages` 与 `ManiaModKey1..10` 都带 `!IsForCurrentRuleset` 前提，故在无转谱前提下对原生谱面**恒无效**——处置见 Q5 与 Q39 的裁定。

### Q5. mania 专属模组与双舞台能力做不做（杠杆：高）

- **分叉**：mania 专属的 Dual Stages / Invert / Hold Off / No Release / Constant Speed(mania 版) / Cover / Fade In / Flashlight(矩形光带) 是整体做、只做「改谱面不改舞台结构」的低成本几个（IN/HO/NR/CS）、还是整体从面板移除；同一道题连带 11K+ 谱面是否自动拆双组（与 Dual Stages 共用同一套双舞台渲染能力）。
- **覆盖区域**：MANIA / MODS
- **backing 条目（10 条）**：F-MANIA-014、F-MANIA-015、F-MANIA-016、F-MANIA-017、F-MANIA-018、F-MANIA-022、F-MANIA-025、F-MANIA-026、F-MANIA-027、F-MODS-054
- **为什么重要**：决定 mania 舞台是否必须支持「同屏两组独立列区」这一渲染能力（Dual Stages 与 11K+ 自动拆组是同一件事），也决定 mania 的 Flashlight 要不要一套区别于其他模式圆形光斑的矩形实现。归档里这些是「能选但没效果」的空开关，必须给个结局。另注：mania 版 Constant Speed 与 taiko 同名 mod 共用 acronym CS，接面板要单独处理命名冲突。
- **推荐**：做 IN/HO/NR/CS 四个（纯谱面/时间变换，不动舞台结构），Cover/Fade In/Flashlight 跟随其他模式的可见性 mod 一起做，Dual Stages 与 11K+ 自动拆组一并不做（保持单组挤压显示）。理由：双舞台是唯一会改变 mania 舞台布局假设的一条，代价与收益最不成比例。
- **裁定**：**全都要做**（与推荐不同），落法分三条。**(1) 双舞台渲染能力必做，且理由与 Dual Stages 这个 mod 无关**：官方 `ManiaBeatmapConverter` 构造函数里有一条与任何 mod 无关的路径 `if (IsForCurrentRuleset && TargetColumns > MAX_STAGE_KEYS(10)) { TargetColumns /= 2; Dual = true; }`，而 `LegacyBeatmapDecoder` 把 mania 的 CircleSize 钳到 **[1, 18]** —— 原生 12/14/16/18K 谱面本就存在且官方就渲染成两组舞台。奇数 CS（11/13/15/17）**照抄**官方的整数除法截断（CS=11 → 两个 5 键 = 10 列、静默丢一列），上游注释自认这是已知缺陷，本项目不「修正」。**(2)** Invert / Hold Off / No Release / Constant Speed / Cover / Fade In / Hidden / Flashlight 全做。**(3) `Dual Stages` 照官方是面板里的普通可选 mod**（`ManiaModDualStages`：作用于转谱，原生谱面不受影响），面板组成对齐官方；第二批 Q39 的 1K–10K 十个键位 mod 同样处理，落法见 302。 **成本更正（本票核实）**：`ManiaModNoRelease` **不是**纯谱面变换，它给尾音符换自定义 `DrawableHoldNoteTail` 子类、在 `CheckForResult` 里整段绕过释放时机检查；全套里唯一真正的新渲染能力是 Cover 族共用的 `PlayfieldCoveringWrapper`（`BufferedContainer` + 手写减法混合，把已渲染内容挖空而非叠色块）；mania Flashlight 的 `"RectangularFlashlight"` 与其余三模式的 `"CircularFlashlight"` **着色器源码都不在 ppy/osu 源码树里**（属 osu-resources），自写是唯一路径，该约束对已默认保留的核心 Flashlight 同样成立。见 §A / §B。

### Q6. 要不要做 Classic / stable 旧版兼容层（杠杆：高）

- **分叉**：四选一：(a) 完全不做旧版兼容，只保留 lazer 现行判定与标准化计分；(b) 只做显示层——加一个把标准化分数换算成经典大数字的开关；(c) 做 Classic mod（判定与呈现整体回退，含 mania 的线性判定窗与 osu! 的按可视顺序严格阻挡 note lock）；(d) 在 (c) 之上再加一套 Score V2 计分公式可切换。
- **覆盖区域**：OSTD / MANIA / MODS / SCORING / SETTINGS
- **backing 条目（6 条）**：F-OSTD-004、F-MANIA-006、F-MODS-022、F-MODS-023、F-SCORING-013、F-SET-021
- **为什么重要**：四个 agent 各自 escalate。这条与 Note 6（难度计算只做 current、不做 classic）在同一条脉络上：如果旧版兼容整体不做，判定层就只有一套窗口公式、计分层只有一套公式、结算与设置各少一个开关，六条条目一次清空。反之则每个模式的判定路径都要长出第二条分支。
- **推荐**：选 (a)，完全不做。理由：Note 6 已经以「没有外部实现可交叉校验、验收线改用 ppy 自己的测试向量」为由砍掉了 classic 难度计算，同一条理由对 classic 判定/计分同样成立——本项目没有 stable 客户端可对齐，做出来无从验收。
- **裁定**：**选 (a)，完全不做**（同推荐）。判定层只有一套窗口公式、计分层只有一套公式，结算与设置各少一个开关；F-OSTD-004、F-MANIA-006、F-MODS-022、F-MODS-023、F-SCORING-013、F-SET-021 六条一次清空。

### Q7. 谱面自带素材能不能覆盖玩家皮肤（杠杆：高）

- **分叉**：整套做（谱面内嵌 skin.ini/贴图、谱面连击色、谱面自带打击音含 custom index≥1 与显式文件名，外加 BeatmapSkins/BeatmapColours/BeatmapHitsounds/忽略谱面皮肤/连击色饱和度归一化这一组开关），还是只认「玩家选的皮肤说了算」、谱面永远不能覆盖（则这一组开关全部不存在）。
- **覆盖区域**：SKIN / SETTINGS / AUDIO
- **backing 条目（6 条）**：F-SKIN-022、F-SKIN-023、F-SET-020、F-AUDIO-011、F-AUDIO-012、F-AUDIO-013
- **为什么重要**：这是归档里最有名的一条断链：SamplePlayer.setBeatmapFiles() 在 src/ 下没有任何调用点，谱面自带打击音永远静默回落到皮肤。答案决定 SamplePlayer.resolveSource() 的优先级链有几层、SkinSource 之上要不要再叠一层谱面皮肤、以及设置页要不要长出这一组开关。
- **推荐**：做谱面自带打击音（含 custom index 与显式文件名）与谱面连击色，并各提供一个关闭开关；谱面内嵌皮肤贴图不做。理由：打击音与连击色是谱面作者表达的一部分、且解析路径本就存在，内嵌贴图则会把皮肤优先级链变成三层。
- **裁定**：**对齐官方整套**（比推荐更宽）。`BeatmapSkins` / `BeatmapColours` / `BeatmapHitsounds` 三个开关全做、**默认全部 `true`**、**逐查询类别回退**（不是整套二选一），谱面皮肤在优先级链**最高位**，**且包含谱面内嵌皮肤贴图**——原推荐排除内嵌贴图的理由是「会把优先级链变成三层」，但事实是**官方本来就是三层**，且 Q2 答 (c) 已把这层接缝成本吃下，再排除反而要多写一条特例分支。`ComboColourNormalisationAmount` 一并做，默认 **0.2**（实现是朝 `HSPAColour{P=0.6}` 插值，**不是调饱和度**）。谱面自带打击音按官方优先级链实现：custom index ≥ 1、显式文件名，`FileHitSampleInfo` 强制 `customSampleBank: 1` 以免回落到用户皮肤。见 §D。

### Q8. 归档自创的观感元素与内置外观方向怎么处置（杠杆：高）

- **分叉**：把归档那批官方没有的观感发明（选歌页/过渡页的实时音乐可视化器、背景饱和度滤镜、游玩区两侧斜切色带氛围层、得分数字 score spin、过渡屏 3300ms 强制停留、mania 的双色调配色方案、「界面不允许彻底静止」的全站呼吸原则）现在就逐条锁成设计目标，还是统一不预先承诺、全部交给设计系统与逐屏静态稿阶段重新裁决；搭车的第二问：内置外观是做一套，还是像官方那样多套可切换风格（这一问与前者无依赖，但答案通常同源，故并列于此）。
- **覆盖区域**：REVERSE / IMPORT / SBVC / SETTINGS / SKIN / MANIA
- **backing 条目（9 条）**：R-IMPORT-001、F-SKIN-029、R-SBVC-001、R-SHELL-001、R-SONGSELECT-001、R-TRANSITION-001、R-GAMEPLAY-001、R-GAMEPLAY-002、R-MANIA-002
- **为什么重要**：Note 3 明确「设计系统先行、逐屏静态稿先行、确认之后才允许实现」，Note 4 又要求「每次从归档搬运都必须是写进 spec 的显式决定」。这两条合起来意味着：现在不给这批元素一个统一处置规则，设计阶段就会被逐条追问「这个还留吗」。答案还顺带决定 prefers-reduced-motion 要不要有关闭项。mania 双色调配色（七轮重设计后仍被评价为差）是这批里最该按同一规则处理的一条。
- **推荐**：统一不预先承诺、交设计阶段（Note 3）重新裁决——mania 配色一并不锁定、随静态稿重出；只把两条写成硬约束带进设计任务书：一是「无音乐时也要有静息动效」这条原则保留、二是必须提供 prefers-reduced-motion 关闭项；内置外观维持一套。理由：归档的失败正是「没有设计目标就开始迭代实现」，现在逐条锁定等于重犯。
- **裁定**：**本题前提被所有者推翻，并追加「官方没有的不做」**。**(1)** 所有者指出这批元素**不是「归档自创」**——官方本就有不少同类，归档里的实现是所有者逐条对着官方、让上一批会话改出来的，且本身有不少问题。核实证实：7 条里 **5 条有官方对应物且常量可逐字核对**（`LogoVisualisation` 200 条频谱 / 5 圈 / `decay_per_millisecond=0.0024f`；`DimLevel` 默认 0.7、`BlurLevel` 默认 0、`PlayerLoader.BACKGROUND_BLUR=15`；`PlayerLoader.PlayerPushDelay => 1800 + disclaimers.Count*500`（归档的过渡屏停留 `durationMs = 3300` 与 `1800+3×500` 数值相等，但推导关系无从证实）；`BeatSyncedContainer` 在时钟未跑时用 `TimingControlPoint.DEFAULT` 的 60 BPM 继续触发心跳，类注释明写；kiai 有 `MenuSideFlashes`/`KiaiMenuFountains`/`KiaiGameplayFountains`/`KiaiFlash`/`LegacyKiaiGlow` 一整套）。故裁定：**归档不作为来源，设计阶段直接对官方找对应物。** **(2)** 官方**确实没有**的三条——playfield 两侧常驻斜切色带、得分数字 spin / 缩放跳动、背景饱和度滤镜——**一律不做**。（附注：官方 Argon 的 `ArgonWedgePiece` 确有 `Shear=(0.8f,0f)` 的斜切背板，但用在 HUD 计数器后方、不是 playfield 氛围层。）**(3) `prefers-reduced-motion` 关闭项不做**，**推翻本题原推荐里的这条硬约束**——官方全树无「降低动效」总开关（只有 `MenuParallax`/`HitLighting`/`StarFountains`/`CursorRotation`/`SnakingInSliders` 等一批逐项开关），且所有者指出这条从来不是他提的。**(4)** 保留的原则「无音乐时也要有静息动效」**不是发明**，是 parity 项（同 `BeatSyncedContainer` 的 60 BPM 静息心跳）。**(5)** 内置外观**一套完整设计**，但皮肤接缝按「多套可切换」设计（Q2=(c) 已把成本吃下），将来加第二套是纯内容工作、不是架构改动。由此得到**设计阶段的默认立场：官方有的先做到，官方没有的不做**（要做需另有明确决定）。见 §F / §G。

### Q9. 音频延迟校准要用哪一套（或哪几套）（杠杆：中）

- **分叉**：官方路线（游玩后被动统计打击误差滚动平均→建议全局偏移、按谱面/曲目集独立覆盖偏移、可选自动采纳）与归档自创路线（节拍器敲击向导 + 设备预设按钮）是两套完全不同的思路；选一套、两套都留、还是再加官方那条要麦克风权限的回环认证。
- **覆盖区域**：SETTINGS / AUDIO
- **backing 条目（7 条）**：F-SET-019、R-SET-001、R-SET-002、F-AUDIO-023、F-AUDIO-024、F-AUDIO-025、F-AUDIO-026
- **为什么重要**：两个 agent 各自 escalate。答案决定持久化要不要新增「谱面级设置」这一维度（现在只有扁平全局 KV），也决定结算流程要不要向偏移系统回写每局的平均命中误差——两者都是跨子系统的结构性决定，不是一个设置项。
- **推荐**：保留归档的节拍器向导作为主入口 + 补官方的「按真实游玩历史给建议值」（不自动采纳，只给一键采纳），谱面级偏移覆盖与麦克风回环认证都不做。理由：向导对新玩家可解释性最好，历史统计是零操作补充；谱面级偏移是为一个新持久化维度付一次全站代价。
- **裁定**：**节拍器向导为主 + 官方历史统计为辅，谱面级偏移与麦克风回环均不做。** 保留归档的节拍器敲击向导作为主入口，补官方的「按真实游玩历史给建议值」（游玩后滚动平均命中误差 → 建议全局偏移，**只给一键采纳、不自动采纳**）；**谱面级 / 曲目集级偏移覆盖不做**——那要新增「谱面级设置」这一整个持久化维度，而本项目的设置层是扁平全局 KV，为一个设置项付全站代价不成比例；**麦克风回环认证不做**。连带（spec 需写明）：结算流程要向偏移系统回写每局平均命中误差，这是一条新的跨子系统写回路径，但它**只写统计、不改时钟**——唯一的 offset 仍是 `AudioClock.totalOffsetMs`，建议值必须经用户显式采纳才生效。

### Q10. 故事板支持要做到哪一档（杠杆：中）

- **分叉**：三档递进：(a) 只做画面基础层（归档现在的程度）；(b) 加合成正确性（Overlay 图层叠到玩法之上、ReplacesBackground 去重、内嵌 Video 接受动画命令、UseSkinSprites 从皮肤取材质）；(c) 再加与玩法的联动（触发组随打击/失败激活、故事板音频采样播放、Fail 图层切换、尾声未播完时延迟进结算并可跳过）。
- **覆盖区域**：SBVC
- **backing 条目（8 条）**：F-SBVC-007、F-SBVC-008、F-SBVC-009、F-SBVC-010、F-SBVC-011、F-SBVC-012、F-SBVC-013、F-SBVC-014
- **为什么重要**：(c) 会把故事板从「t 的纯函数」变成需要订阅玩法事件的有状态子系统，直接冲击「update(t) 无累积状态、seek/重开自动正确」这条归档教训；(b) 只是渲染层级与素材来源。这条线画在哪里决定 storyboard 与 ruleset 之间要不要新开一条事件通道。
- **推荐**：做到 (b)，(c) 只做故事板音频采样，触发组/Fail 图层/尾声延迟不做。理由：合成正确性是「有故事板的谱面看起来对不对」的分水岭，而玩法联动要求故事板知道判定结果，会毁掉纯函数性质这条最贵的架构保证。
- **裁定**：**做到 (c)，但四个子项只做三个——触发组不做，因为官方也没实现。** **(1) 故事板音频采样：做**，照官方 `DrawableStoryboardSample`：靠 `allowable_late_start = 100` 的容差窗防止快进后补放跳过区间的采样，并在 `Update()` 里按当前时刻把 `LifetimeStart` / `LifetimeEnd` 在 `MinValue ↔ StartTime ↔ MaxValue` 三态间切换，使快进与倒退都能被下一次 `Update()` 命中而正确 `Play()` / `Stop()`——**它是幂等的边界触发、不是计数器**，仍然只依赖「现在几点」。**(2) Fail / Pass 图层：做**。官方六个命名图层 Video / Background / Fail / Pass / Foreground / Overlay（Video 是独立子类 `StoryboardVideoLayer`），Fail / Pass 的显隐由 `health >= 0.5` 的 passing 状态驱动；**Overlay 图层用 `CreateProxy` 叠在 playfield 与 HUD 之上**，且是「即使用户把故事板完全调暗也必须保持渲染」的两个例外之一。`ReplacesBackground` 是 `Storyboard` 上的只读 bool（不是独立类），判据是 Background 图层里存在路径等于谱面 `BackgroundFile` 的元素。内嵌 Video 因 `StoryboardVideo : StoryboardSprite` 而**完整具备 move / scale / fade 等命令时间轴**，另有固定 500ms 淡入淡出。**(3) 尾声延迟进结算 + 可跳过：做**。`checkScoreCompleted()` 在 `ScoreProcessor.HasCompleted` 且未 fail 时，若 `DimmableStoryboard.ContentDisplayed && !HasStoryboardEnded` 即判定故事板仍在播，显示 skip overlay 并等待；跳过入口是 `SkipOverlay`（绑 `GlobalAction.SkipCutscene`）→ `RequestSkip` → **立即** `progressToResults(false)`；正常完成走 `progressToResults(true)`，固定 `RESULTS_DISPLAY_DELAY = 1000.0` ms 后再展示结算页（且展示前还要等成绩写入任务完成）。**(4) 触发组：不做——官方在 `b11b274d` 也没做。** `LegacyStoryboardDecoder` 的 `case "T"` 会把触发名、`startTime` / `endTime`（缺省 `double.MinValue` / `double.MaxValue`）与**取负后**的 group 号读进 `StoryboardTriggerGroup`（纯数据类，挂在 `StoryboardSprite.TriggerGroups` 上），`LegacyStoryboardEncoder` 能原样写回 `.osb`，但**运行期从未被求值**：唯一把命令接到 Drawable 上的 `StoryboardSprite.ApplyTransforms()` 只合并 `Commands` 与 `LoopingGroups` 两条序列，`TriggerGroups` 被排除在外（sprite / animation / video 三条路径调的是同一个方法）；`osu.Game/Storyboards` 全目录搜不到对 `Passing` / `Failing` / `HitSound` 触发名的任何字符串匹配，也搜不到 HitSound 触发参数（sampleSet / additions / bank / custom set / volume）的解析；唯一相关的测试只是编解码往返。**本项目照此：解析层可以保留（不丢数据、能原样写回），运行期不实现。** 三条理由：没有参照就等于自己发明语义（触发类型全集、触发后时间轴重定基、group 互斥、能否重复触发），而这批语义最容易做错且无从验收；它是四个子项里**唯一**会把「触发发生过」变成历史状态的，而官方在其余各处都严格无累积状态；Q8 的默认立场适用，此处的细微差别只是「官方有语法、没语义」。**(5) 由此，(c) 档不危及本项目的架构保证**——这正是所有者「看下官方怎么解决的」的答案：**官方的办法是什么状态都不留。** `LifetimeStart` / `EndTimeForDisplay` 在构造期由谱面静态数据一次算定，全部命令在 `load()` 时经 `BeginAbsoluteSequence` 一次性注册成框架 transform，之后只按 `Clock.CurrentTime` 求值；`osu.Game/Storyboards` 目录下 `IsRewinding` / `ClearTransformsAfter` / `ElapsedFrameTime` **零命中**。所以「`update(t)` 是 t 的纯函数、无累积状态，seek 与重开自动正确」这条最贵的架构保证**可以完整保留**——前提正是不做触发组。事实底稿见 [research/21-official-facts-2.md](research/21-official-facts-2.md)。

### Q11. 打击音系统的深度做到哪一档（杠杆：中）

- **分叉**：在「物件打击音能响」之上还有五件独立的事：滑条头/折返/尾各自独立的音色组解析、同一采样的并发上限（官方 6 路轮转）、滑条滑行与转盘旋转的循环音效、按键落空时的最近物件反馈音、按物件水平位置的左右声像——全做、只做其中几件、还是都不做。
- **覆盖区域**：AUDIO
- **backing 条目（6 条）**：F-AUDIO-014、F-AUDIO-015、F-AUDIO-016、F-AUDIO-017、F-AUDIO-018、F-AUDIO-019
- **为什么重要**：循环音效与落空反馈音会给 SamplePlayer 增加「持续发声源」和「多路轮转」两种新形态（现在只有 one-shot），并发上限则是密集谱面下的削波保护。决定了 SamplePlayer 的接口形状，越晚改越贵。
- **推荐**：做滑条分段音色组、并发上限、滑条/转盘循环音效；落空反馈音只在 taiko/mania 做；位置声像不做。理由：前三件是官方听感的骨架，位置声像是可调强度的锦上添花、在外放下几乎不可闻。
- **裁定**：**五件事全做，按官方实际形状落；原分叉对其中三件的转述是错的。** **(1) 滑条头 / 折返 / 尾独立音色组**：`.osu` slider 行 `split[8]`(edgeSounds) / `split[9]`(edgeSets)，节点数 = `RepeatCount + 2`，索引 0 = 头、`RepeatIndex + 1` = 各折返、`RepeatCount + 1` = 尾，越界回退物件默认 `Samples`；catch 的 `JuiceStream` 复用同一套。**(2) 并发上限**：常量确是 `OsuGameBase.SAMPLE_CONCURRENCY = 6`，但**两套语义不同的机制共用这个 6，「6 路轮转」不能一概而论**——普通命中音走 framework 的 `ISampleStore.PlaybackConcurrency`，淘汰策略是**踢掉播放最久的那一路**（BASS `SampleOverrideLongestPlaying`），粒度是**每个采样文件名各自计数**（framework 自身默认 2，osu.Game 覆盖成 6）；真正的 round-robin 只存在于 `GameplaySampleTriggerSource`（6 个播放器轮转），且只服务 taiko/mania 的按键反馈音。本项目两套都要有，不得混为一谈。**(3) 循环音效**：滑条 `sliderslide` / `sliderwhistle`（由 hitnormal / hitwhistle 派生，缺则不生成），只受 Tracking 驱动、**不调制音量与频率**，但每帧按小球屏幕位置更新 Balance；转盘 `spinnerspin`，音量 `VolumeTo(1, 300)` 入 / `VolumeTo(0, 240)` 出，频率 `0.5 + Progress`（0.5→1.5，随**完成度**不随瞬时转速），可被皮肤 `SpinnerFrequencyModulate` 关闭；转盘另有 `spinnerbonus-max`（回退 `spinnerbonus`），官方自注这条路径**没有任何并发处理**；mania 长条有同构 slidingSample，受 `HoldNote.PlaySlidingSamples` 开关控制。**(4) 落空反馈音——按模式区分，「taiko 是额外反馈」的说法是错的**：taiko 的鼓面是**唯一**打击音路径（`DrawableTaikoHitObject.GetSamples()` 恒返回空，命中音与空击音同一条路）；mania 是**互补**（命中走音符自己的 Samples，只有按键未被任何音符消费时 `Column.OnPressed` 才走轮转池）；**osu! / catch 没有**。「最近物件」判据含唯一数值常量 `getReferenceTime() >= h.StartTime - h.HitWindows.WindowFor(Miss) * 2`。**(5) 位置声像**：`PositionalHitsoundsLevel` 默认 **0.2**、范围 0–1、步进 0.01，公式 `balance = round(level * 2 * (position - 0.5), 2)`；osu! 取屏幕空间 X 比例、mania 取 `Column / TotalColumns`、catch 取 `EffectiveX / 512`、**taiko 未覆写恒 0.5**（taiko 另有鼓面 L/R 固定声像 `stereo_separation = 0.2`，但**只在 Argon 皮肤生效**——基类 `DrumSamplePlayer.CreateTriggerSource` 直接丢弃 balance 参数）。**(6) 追加一项原分叉漏判为「不存在」的**：官方有跨四模式通用的断连音 `ComboEffects` → 固定采样 `Gameplay/combobreak`，触发条件 `combo.NewValue == 0 && (combo.OldValue > 20 || (AlwaysPlayFirstComboBreak && 首次))`，开关默认 true，**rewind 与 seek 静音期不触发**——一并做。事实底稿见 [research/21-official-facts.md](research/21-official-facts.md)。

### Q12. 回放先要不要携带 mods，观看控制面做到哪一档（杠杆：中）

- **分叉**：两问一答，前者是后者的前提：(1) 回放要不要记录并在观看时重新施加原局的 mods（现在 startReplayWatch 硬编码 mods 为空、恒 nomod 原速，一局 DT 回放按 1x 重放会被改写成全 miss，观战因此只对 nomod 局有意义）；(2) 在此之上观看控制面停在「进度条 + 归档已有的键盘跳转（方向键 ±5 秒）」，还是补齐官方那一组（0.05x–2x 观看倍速滑块、逐帧步进、±1 秒/±10 秒按住连发、独立暂停继续按钮、「正在观看 X 演奏 Y」信息横幅）。
- **覆盖区域**：REPLAY
- **backing 条目（7 条）**：F-REPLAY-011、F-REPLAY-012、F-REPLAY-013、F-REPLAY-014、F-REPLAY-015、F-REPLAY-018、R-REPLAY-001
- **为什么重要**：携带 mods 不只是加个字段：回放头要真正存下 mod 列表（归档的 .osr mods 头恒为 0）、观战路径要长出施加 mod 与 clockRateForMods 的分支——这也是 Q13 里 .osr 互通能不能成立的前提。观看倍速与逐帧步进则要求 seek 路径能承受高频重建（归档 seek 是「从零重建再分块重放」，一次 2 分钟 seek 要吞掉约 7300 次采样播放），本质是在给新实现的 seek 架构提要求。
- **推荐**：(1) 必做——不携带 mods 的回放对开 mod 的局是错的，不是简化。(2) 做独立暂停/继续 + ±1 秒/±10 秒 + 保留键盘跳转；观看倍速滑块、逐帧步进、信息横幅不做。理由：暂停与粗调是复盘的最小可用集，倍速与逐帧要求 seek 达到「随时可重入」的强度，代价与本地单人复盘的收益不成比例。
- **裁定**：**按官方来：回放携带 mods 必做，观看控制面补齐官方那一组；随之接受官方的「逐物件判定回退」seek 架构。** **(1) 回放携带 mods**：官方存两层——`ScoreInfo.Mods`（运行时 `Mod[]`，惰性由 APIMods 反序列化）与 `ScoreInfo.APIMods`（**真值来源**，序列化成 `ModsJson`）。`.osr` 里也存两份：固定头部一个 **legacy 位标志 int**（`ConvertToLegacyMods`，精度有损、只覆盖 stable 时代的 mod），以及**文件尾部一段独立压缩的 JSON**（`LegacyReplaySoloScoreInfo.Mods = score.APIMods`），后者是 lazer-only mod（含具体 setting 值）的完整无损存档；解码时先用位标志重建一份粗略 Mods 兜底，若尾部 JSON 段存在（`version >= 30000001`）则**整个覆盖**为精确复原的 Mods。本项目照此形状：以 JSON 一段为真值来源，位标志段可写但不作为读取依据。观看时 `ReplayPlayerLoader` 直接把解码出的 `Score.Mods` 赋给与实况共用的 `Mods.Value`，**观战与实况走完全相同的消费路径**；变速 mod 经 `IApplicableToTrack.ApplyToTrack(GameplayClockContainer.AdjustmentsFromMods)` 作用到时钟，同一条代码路径不区分观战与实况。**归档的「`startReplayWatch` 硬编码 mods 为空、恒 nomod 原速」是错的，不得沿用。** **(2) 观看控制面全做**：倍速滑条 **0.05x–2x、步长 0.01、默认 1.0**（官方调的是 `Frequency`，**会变调**——与 Q18 的 DT/HT 默认不变调是两回事，不要统一）；**逐帧步进**（`StepFrame`，跳到**真实的前后一帧时间戳**，不是固定毫秒）；**±1s / ±10s**（`BASE_SEEK_AMOUNT = 1000ms` 的 1x / 10x），按住连发用 `RepeatingButtonBehaviour`（初始延迟 300ms、最小延迟 80ms、每次 ×0.9 衰减）；**独立暂停 / 继续按钮**；**信息横幅**做——官方是 ReplayPlayer 顶部一条滚动文本 `Watching {用户名} play {谱面标题} on {日期}`。面板组成照官方：`ReplaySettingsOverlay` = VisualSettings + AudioSettings，`PlaybackSettings` 由 ReplayPlayer 用 `AddAtStart` 额外插到最前；实况的 `PlayerLoader` 面板 = VisualSettings + AudioSettings + InputSettings，**没有** PlaybackSettings、也没有横幅。**(3) 随之而来的架构要求——本条是本批裁定里最重的一条**：官方 seek **不是从零重放**。`GameplayClockContainer.Seek()` 直接把底层时钟跳到目标时刻（不重建），随后 `FrameStabilityContainer` 把这个跳变摊成一串小步喂给下游（每次真实 Update 最多花 `max_catchup_milliseconds = 10` 的 CPU）。正确性靠**逐物件判定回退**：`Playfield` 用一个 `judgedEntries` 栈记录已判定物件，`Update()` 里比较 `Time.Current` 与栈顶 `JudgementResult.RawTime`，时间倒退越过谁就 **LIFO 撤销谁** → `JudgementProcessor.RevertResult` → `ScoreProcessor` / `HealthProcessor.RevertResultInternal`（用判定时快照的 `ComboAtJudgement` / `HealthAtJudgement` / `FailedAtJudgement` 做**差值回退**而非重算）→ `DrawableHitObject.onRevertResult` 把可视状态拨回 `ArmedState.Idle`。该机制**要求 `TrackHitEvents` 开启，否则 `RevertResultInternal` 直接抛异常**——官方自己也认定「不追踪命中事件就不能倒放」。**归档四个模式的 `update()` 只前推游标、不支持回退，因此 seek 只能整局重建重放（一次 2 分钟 seek 排队约 7300 次采样播放）；新实现必须从一开始就按官方形状设计逐物件回退与判定快照**，这是本票裁定对重建架构提出的唯一硬性要求，spec 必须写明。事实底稿见 [research/21-official-facts-2.md](research/21-official-facts-2.md)。

### Q13. 本地库要不要做成开放的文件通道（杠杆：中）

- **分叉**：只保留「拖入 .osz 导入」这一条最小入口，还是做双向互通：整个 Songs 文件夹批量导入（stable 迁移向）、谱面导出回 .osz、皮肤导出 .osk、回放导出成真正可被官方客户端/第三方工具打开的 .osr、导入外部 .osr（含 stable 历史格式兼容）。
- **覆盖区域**：IMPORT / REPLAY / SKIN
- **backing 条目（5 条）**：F-IMPORT-006、F-IMPORT-007、F-REPLAY-019、F-REPLAY-020、F-SKIN-027
- **为什么重要**：决定 .osr 编解码是「IndexedDB 的序列化格式」还是「必须逐字节对齐官方规范的互通格式」——后者会把 mods 头、四个模式的按键位定义、stable/lazer 历史差异全部变成硬约束。也决定要不要有一条「从 IndexedDB 打包回文件」的通用出口。
- **推荐**：只做整文件夹批量导入 + 谱面导出 .osz；.osr 导入导出与 .osk 导出都不做。理由：谱面导出是「用户数据不被锁死」的底线，.osr 互通要求逐字节对齐官方格式而本项目没有任何可验收的对端；皮肤编辑器既然 out of scope，导出 .osk 退化成把导入的包重新压一遍。
- **裁定**：**只做导入方向，导出方向与 `.osr` 互通全部不做。** 做单个 `.osz` 拖入**与整个 Songs 文件夹批量导入**（两者共用同一条解压通路，批量几乎是零增量）；**谱面导出 `.osz`、皮肤导出 `.osk`、回放导出 `.osr` 一律不做**；**外部 `.osr` 导入也不做**——它要求逐字节对齐官方格式，而本项目既无可验收的对端，Q6 又已定不做 Classic 兼容层（就算读进来，stable 那批回放的判定语义也无从对齐）。**连带（已在 19 号票上生效）**：该票 21 个验收面里两个「条件式」行——`.osr` 编解码、`.osr` mods 位标志映射——**清零**；`.osr` 编解码在本项目退化为纯 IndexedDB 序列化格式，不承担任何互通义务，spec 不得再把它写成「兼容格式」。（注意与 Q12 的分工：Q12 要求回放**内部**必须携带 mods，那是本项目自己的序列化格式要不要存 mod 列表的问题，与「能不能被官方客户端打开」无关。）

### Q14. 主菜单与开场向官方结构收拢到什么程度（杠杆：中）

- **分叉**：主菜单是向官方结构收拢（圆形按钮扇形菜单 + 启动 Intro 动画 + kiai 时的边缘闪光/星幕喷泉/曲名跑马灯 + logo 频谱环 + 闲置自动收起），还是保留归档自创的「声呐同心环 + 点击展开式导航轨」方向；Intro 与星尘喷泉要不要做成多风格可选。
- **覆盖区域**：SHELL / SETTINGS / REVERSE
- **backing 条目（6 条）**：F-SET-022、F-SHELL-002、F-SHELL-003、F-SHELL-004、F-SHELL-005、R-MENU-001
- **为什么重要**：主菜单是首屏，也是 Note 2「观感 parity 照结构不照像素」最直接的试金石——官方的圆形按钮布局是「结构」，归档的展开式导航轨是对结构本身的改写。这条答案定了，设计系统那一票的首屏静态稿才有起点。
- **推荐**：版式向官方结构收拢（圆形按钮布局、闲置自动收起），kiai 装饰与 logo 频谱环归入设计阶段的自由发挥，启动 Intro 只做一种、不做多风格。理由：Note 2 已经把「版式照官方」写成取向，主菜单是最不该例外的一屏。
- **裁定**：**主菜单整体向官方结构收拢，含 logo 频谱环与 kiai 装饰；归档自创的导航方向不保留。** 版式照官方（圆形按钮扇形菜单、闲置自动收起），归档的「声呐同心环 + 点击展开式导航轨」**不保留**——那是对结构本身的改写，而主菜单是「照结构不照像素」最不该例外的一屏。**logo 频谱环照官方结构做**：`LogoVisualisation` / `MenuLogoVisualisation`，`bars_per_visualiser = 200`、`visualiser_rounds = 5`、`bar_length = 600`、`time_between_updates = 50`、`decay_per_millisecond = 0.0024f`，kiai 时振幅倍数 0.5→1，挂在 logo 上、MainMenu 与 SongSelect 共用。**kiai 装饰照官方做**：`MenuSideFlashes` 与 `KiaiMenuFountains`，受 `StarFountains` 门控，该开关一并做成设置（官方默认 true）。启动 Intro **只做一种**、不做多风格。**原推荐（把这两样归入「设计阶段自由发挥」）成文于 Q8 的事实底稿之前，已按 Q8 的默认立场「官方有的先做到」改判**——两者都有官方实现且常量已在手。附注：CLAUDE.md「刻意不做 FFT/onset 分析」约束的是**节拍推算**（必须走谱面 timing points），频谱环是振幅显示，用途不同、不冲突；归档 `src/ui/MusicVisualizer.svelte` 已有 `AnalyserNode.getByteFrequencyData` 通路可作参考，只是从没接到主菜单 logo 上。

### Q15. 改键系统的范围（杠杆：中）

- **分叉**：只做「游玩动作 × 一个动作一个键」（归档现状），还是扩展到官方形状：一个动作可绑多个物理键（catch 官方默认左移同时绑 Z 与方向键左、冲刺同时绑 Shift 与鼠标左键），以及非游玩类全局快捷键（切歌/静音/截图/随机切换皮肤/开关 mod 面板等）也可在设置里重绑。
- **覆盖区域**：CATCH / SETTINGS / SHELL / SKIN
- **backing 条目（4 条）**：F-CATCH-029、F-SKIN-028、F-SET-024、F-SHELL-018
- **为什么重要**：「一个动作多个键」会改变 InputManager 的键位表结构，而键位表同时是回放录制/回放的 keyBits 来源（各 action 的 bit 必须互不重叠，ReplayPlayer 靠 prev ^ current 反推是哪个 action 变了）——这是回放格式层面的约束，不是设置页的事。
- **推荐**：保留「一动作一键」，但允许 catch 的默认绑定预置成官方那一套里的一支；全局快捷键固定不可重绑，只在文档里列出（含随机切换皮肤这一条，做成固定键）。理由：多键绑定直接触碰回放的 keyBits 契约，而全局快捷键重绑面板是纯粹的设置页工程量、没有玩家会因为它留下。
- **裁定**：**按官方来，而官方的形状与本题原推荐相反——两处都改。** **(1) 一动作多键：做**，但机制是**编译期固定槽位**而非运行时可无限追加——槽位数 = 该 action 在 `GetDefaultKeyBindings` 里出现的次数，改键 UI **没有「新增绑定」按钮**（只有 Cancel / Clear / Revert-to-default），`RealmKeyBindingStore.insertDefaults` 会把超出默认数的用户绑定行删掉对齐。默认键位逐条照抄：osu! `LeftButton = {Z, 鼠标左}`、`RightButton = {X, 鼠标右}`、`Smoke = {C}`（仅 1 槽）；taiko `LeftRim = {D, 鼠标右}`、`LeftCentre = {F, 鼠标左}`、`RightCentre = {J, 空槽}`、`RightRim = {K, 空槽}`；catch `MoveLeft = {Z, ←}`、`MoveRight = {X, →}`、`Dash = {Shift, 鼠标左}`；mania 每列 2 槽（主键 + 一个空槽），键位由 `VariantMappingGenerator` 确定性生成（4K = D,F,J,K；7K = S,D,F,Space,J,K,L；10K = A,S,D,F,V,N,J,K,L,;）。**(2) 全局快捷键：全部可重绑**——**推翻原推荐的「固定不可重绑、只在文档列出」**。官方 `GlobalAction` 90 条、分 8 个类别，`GlobalKeyBindingsSection` 为每类各建一个可重绑 Subsection，**没有**被排除在改键 UI 之外的硬编码子集（「默认无键位」≠「不可改」）。点名几条的官方默认：`MusicPrev` = TrackPrevious + F1、`MusicNext` = TrackNext + F5、`MusicPlay` = PlayPause + F3、`ToggleMute` = Ctrl+F4、`TakeScreenshot` = F12、`RandomSkin` = Ctrl+Shift+R、`ToggleModSelection` = F1（SongSelect 类）。**(3) 原推荐援引的 keyBits 契约冲突不成立**：官方回放帧记录的是 **action**（`*ReplayFrame.Actions`），不是物理键；多键绑同一 action 在输入层就 OR 掉了，action 位表不变。本项目沿用「bit 对应 action、不对应物理键」即可，多键绑定不触碰回放格式。**(4) spec 注意**：`ManiaKeyBindingVariantType` **这个符号在官方树里不存在**，K 数选择走 `PlayfieldType` / `AvailableVariants`，不要写进 spec。

### Q16. 音量与音色随场景变化要做哪些（杠杆：中）

- **分叉**：四件事打包：窗口/标签页失焦时音量淡出到可调档位、任意屏幕滚轮直接调总音量、屏幕内音量/设置变更提示条（OSD）、以及用真实低通滤波器做「闷声」过渡（失败瞬间、加载页扫频、弹层压低音色）——全做、只做其中几件、还是维持「只有设置页滑块」。
- **覆盖区域**：SETTINGS / AUDIO / SHELL
- **backing 条目（5 条）**：F-SET-018、F-AUDIO-020、F-AUDIO-021、F-SHELL-019、F-SHELL-020
- **为什么重要**：低通滤波这条直接纠正归档的一个结构性错误：失败演出现在靠 rampFrequencyTo 降速降调，而 CLAUDE.md 明令「不得碰 this.rate」——用 BiquadFilterNode 做闷声才是官方听感且完全不碰时钟。滚轮调音量则要在全站接一条统一的 wheel 通道。
- **推荐**：做失焦淡出 + 低通闷声过渡 + 滚轮调音量与音量 OSD；设置变更 OSD 不做。理由：前三件都是「浏览器里也成立」的官方听感/手感，且低通替换降速降调顺手拆掉一处与判定时钟耦合的隐患。
- **裁定**：**五件事全做，且官方的失败演出与本题原推荐的描述不同——更正在此。** **(1) 失焦淡出**：作用在 **master 总线**（`AdjustableProperty.Volume` 上叠一个可变 `BindableDouble`），默认淡出目标 **0.25**，淡出 **4000ms** / 淡入 **400ms**，均 `Easing.OutQuint`。**(2) 滚轮调音量**：官方**不是真正全局挂载**，而是每个屏幕各自把 `GlobalScrollAdjustsVolume` 容器加进自己的树（SongSelect / ResultsScreen / PlayerLoader / MainMenu / IntroScreen 等逐个 opt-in）；键盘的 `IncreaseVolume` / `DecreaseVolume` 才是在 `OsuGame` 顶层统一处理。本项目照此：滚轮逐屏 opt-in，键盘全局。**(3) 音量 OSD**：淡入 100ms / 淡出 100ms，**1000ms 无操作后自动隐藏**（hover / 拖动 / 滚轮重置计时器）；三条总线 = master / music / effect，默认值都是 **0.6**；数值是**线性 0..1**（Precision 0.01），官方代码里没有任何 dB 换算——**与本项目现有的线性口径一致，不要改成 dB 曲线**。**(4) 设置变更 OSD：做**（推翻原推荐的「不做」）。`OnScreenDisplay` 淡入 **500ms**（FadeIn + ResizeHeightTo，OutQuint）→ 停留 **500ms** → 淡出 **1500ms**（InQuint）；`height = 110` / `height_contracted = 99`；Toast 三段式：标题（Description，14px Bold）+ 居中数值（Value，24px Light）+ 可选快捷键提示（ExtraText，12px Bold）。**会弹 toast 的设置官方只有两处来源**：`OsuConfigManager.CreateTrackedSettings()` 共 7 项（ShowFpsDisplay / MouseDisableButtons / GameplayLeaderboard / HUDVisibilityMode / Scaling / Skin / UIScale）与 `ManiaRulesetConfigManager` 的 1 项（ScrollSpeed）——osu! / taiko / catch 的 ruleset config manager **都没有覆写**。连续变更同一设置是**替换而非排队**（单槽位，新 toast 覆盖旧的并重置淡出计时）。**(5) 低通闷声：做，但官方的失败演出是三者严格叠加、不是二选一——本条更正原推荐**。`AudioFilter` 是官方自研组件（`osu.Game/Audio/Effects/AudioFilter.cs`，基于 ManagedBass.Fx BiQuad + AudioMixer），常量 `MAX_LOWPASS_CUTOFF = 22049`，补间扩展 `CutoffTo(...)` 在 `ITransformableFilter.cs`。失败演出（文件名是 **`FailAnimationContainer`**，不是 `FailAnimation.cs`）同时做三件事：① 对 Track 加 `AdjustableProperty.Frequency` 的 Bindable，**2500ms 内从 1 补间到 0**（确实变调降速直至停止，用的是 Frequency **不是** Tempo）；② 同时用一对低通 + 高通 `AudioFilter`，低通 2500ms `OutCubic` 降到 **300Hz**、高通瞬时跳到 **300Hz**，形成收窄的带通；③ 音量**瞬时砍半**（0.5，不补间）。**所以「用低通替换降速降调」是错的，官方两者都做。** 但这不与 CLAUDE.md 的「`rampFrequencyTo()` 不得碰 `this.rate`」冲突——官方降的是**音轨的 Frequency**，判定时钟此时已经停了；本项目照做时同样只准动可听的播放速率、不得动判定时钟。另两处用途一并做：`PlayerLoader` 的进出场扫频用同一对滤镜（进场 650ms / 1250ms，退场 `CONTENT_OUT_DURATION = 300ms`，**不涉及** Frequency / Tempo / 音量）；弹层压低是 `MusicController` 的 **Duck** 机制（单个低通，默认截止 **300Hz**、音量 **25%**、时长 100ms / 500ms，多个请求方取**最小截止值**生效）。事实底稿见 [research/21-official-facts-2.md](research/21-official-facts-2.md)。

### Q17. 挑战类与输入限制类 mod 做不做（杠杆：中）

- **分叉**：Muted（随表现渐弱音乐，四模式通用）、Accuracy Challenge（准确度跌破阈值即失败）、Autopilot、Single Tap、Alternate 这一批「改玩法约束但不改物件」的 mod，是整体做、只做其中几个（Muted 与 Accuracy Challenge 最便宜）、还是整体不做。
- **覆盖区域**：MODS / MANIA
- **backing 条目（6 条）**：F-MANIA-023、F-MODS-024、F-MODS-028、F-MODS-029、F-MODS-030、F-MODS-031
- **为什么重要**：与「模式专属 mod」那题分开问，是因为这批的实现位置完全不同：它们不动渲染，只挂在音量总线（Muted）、失败判定（Accuracy Challenge）或输入路径（Single Tap/Alternate/Autopilot）上，其中输入限制类要往 InputManager 的同步分发路径里插入状态判断。
- **推荐**：只做 Muted 与 Accuracy Challenge，输入限制类（Single Tap/Alternate）与 Autopilot 不做。理由：前两个各自只挂一条现成总线，后三个要在判定输入路径上加状态机，而 CLAUDE.md 对输入路径的约束最严。
- **裁定**：**五个都做，但按官方的实际覆盖面逐模式落，不发明官方没有的版本。** `Muted` 与 `Accuracy Challenge` **四模式全做**；**`Autopilot` 仅 osu!**；**`Single Tap` 做 osu! 与 taiko**（taiko 那个是独立实现、不继承 `InputBlockingMod`——该基类在 osu! 命名空间下、按 `OsuAction` 硬编码）；**`Alternate` 仅 osu!**。mania / catch 不补官方没有的实现。拦截机制照官方：`IKeyBindingHandler.OnPressed` 返回 `true` **吃掉输入**，**不是**「收下再判 miss」；宽限只有「谱面开头」与「break 结束到下一物件前」两处，靠 `LastAcceptedAction` 状态机 + 倒放重置，**没有独立的重置计时器**。`Autopilot` 复用 `OsuAutoGenerator` 的帧接管光标（`AllowUserCursorMovement = false`），点击仍由玩家出，与 `Relax`、`Autoplay` 三者互斥。**代价提示**：输入限制类要在 InputManager 的同步分发路径上插状态判断，而 CLAUDE.md 对该路径的约束最严（不得插入 Promise / setTimeout）——照官方的「消费事件」形状实现即可满足，不要改成异步。

### Q18. 变速类 mod 的深度（杠杆：中）

- **分叉**：两件事一起定：DT/HT 要不要做成官方的「变速不变调」（需要时间伸缩 DSP，Web Audio 无原生实现），以及要不要支持整局中速度动态变化的一类 mod（Wind Up / Wind Down / Adaptive Speed）。
- **覆盖区域**：MODS
- **backing 条目（4 条）**：F-MODS-025、F-MODS-026、F-MODS-027
- **为什么重要**：「速率是时钟属性、不是 ruleset 属性」是全站不变量；动态变速会把 currentRate 从常量变成时间函数，而输入延迟回推、AR preempt、HP drain 全部依赖那个常量。这条答案决定 AudioClock 的接口形状。
- **推荐**：两条都不做（代价过高）。理由：时间伸缩 DSP 是一整个子系统且在 Web Audio 上没有免费实现，动态变速会把时钟从常量速率改成时间函数，两者都远超一个 mod 应有的代价。
- **裁定**：**两件都做；核实结果是好消息——与本项目的时钟不变量不冲突。** **(1) 变速不变调**：官方 `AdjustPitch` 默认 **false**，即**官方默认就是变速不变调**（走 `AdjustableProperty.Tempo`），勾选才切 `Frequency`；NC/DC 是另一条路，无 `AdjustPitch` 开关，恒用 Frequency 锁默认倍率 1.5 / 0.75 + Tempo 补偿到用户 `SpeedChange`（源码注释说明这是刻意不走 `RateAdjustModHelper`）。**(2) 动态变速**：`Wind Up` / `Wind Down` 走 `ModTimeRamp`（0–75% 谱面进度线性插值 `InitialRate`→`FinalRate`，之后保持 `FinalRate`），`Adaptive Speed` 走最近 8 次命中相对时机的滑动平均 + 一致性加权 + 指数阻尼；两者都经 `IUpdatableByPlayfield.Update` 每帧写回同一个 `RateAdjustModHelper` 通道，**连续作用在播放时钟上、不烤进 beatmap**。**(3) 关键连带——不存在**：命中窗口 / AR preempt / HP drain **完全不随速率联动**，`IApplicableToDifficulty` 全树只有 `ModDifficultyAdjust` / `ModEasy` / `ModHardRock` 三个实现，变速类一个都没有，也**不存在** `GetRateAt` 这个符号。这与本项目「速率是时钟属性、判定停留在 beatmap time」完全一致，因此**动态变速不要求把速率下推到 ruleset**，判定侧完全不受影响。原推荐里「毁掉输入延迟回推」这半个担忧**不成立**——`eventTrackTimeMs` 读的是 `clock.currentRate` 这个实时 accessor（归档 `AudioClock.ts:159` 就是 `return this.rate`），本就按当前值缩放。**但「AudioClock 无需改动」是错的，这里有一处必须做的引擎改造**：`getCurrentTimeMs()` 的形状是 `startedAtTrackTime + elapsedSeconds * 1000 * this.rate`（归档 `:170`），即**从单一锚点按一个常速率做线性外推**；播放途中直接改 `this.rate` 会把已经走过的整段时间一起重新缩放，时钟当场跳变。所以动态变速要求**每次速率变化都就地重锚**（把当前时刻的 `startedAtTrackTime` / `startedAtContextTime` 重置为「此刻」再换新速率），使时间函数变成分段线性而非单段线性。这条**必须写进 spec 的 AudioClock 契约**，漏掉不会报错、只会让 Wind Up/Down 与 Adaptive Speed 静默算错整局时间。**(4) 已知简化点照抄**：星级计算 `ModUtils.CalculateRateWithMods` 对可变速率 mod 只在 t = 0 取一次当常数，官方自带 TODO 承认是近似——本项目照做并保留同样的注释。**(5) 唯一未解决的实现风险，spec 必须显式列为待攻关项**：变速不变调需要时间伸缩 DSP，官方走 BASS 的 tempo 通道，Web Audio **无等价原生实现**（`HTMLMediaElement.preservesPitch` 能变速不变调，但 media element 不能当主时钟——`AudioClock` 建在 `AudioContext.currentTime` 上正是为了不漂移）。不得把这条当作已解决。**注意与 Q12 的区别**：Q12 的回放观看倍速滑条官方调的是 `Frequency`（会变调），与本题的 DT/HT 默认不变调是两套不同处理，不要统一。

### Q19. 归档自创的功能性反馈增强留不留（杠杆：中）

- **分叉**：归档有六处官方没有、但确实提高可读性的反馈（taiko 命中特效按 Great/Ok 与大小音符区分亮度尺寸、摇铃剩余次数数字倒计时、mania 判定线随节拍/kiai 呼吸、长条按住时的正弦呼吸高光）——是作为项目特色写进 spec 保留，还是一律收敛回官方形状。
- **覆盖区域**：TAIKO / MANIA / REVERSE
- **backing 条目（6 条）**：R-TAIKO-001、R-TAIKO-002、R-MANIA-001、R-MANIA-002、R-MANIA-001、R-MANIA-004
- **为什么重要**：与「自创装饰观感」那题故意分开：这六条不是装饰，它们承担着「玩家怎么知道自己打对了/正按着」的信息职能。若收敛回官方，等于承诺在默认皮肤里用别的方式补上同样的信息量（官方靠位图素材，而本项目不得照搬官方轮廓）。
- **推荐**：保留全部六条，并在 spec 里写明它们是「自绘素材约束下的等价信息通道」，不是自由发挥。理由：素材版权边界（不得照搬官方皮肤轮廓）意味着我们本来就必须自己解决可读性，这批已经解决了。
- **裁定**：**(b) 收敛回官方形状。** 所有者的理由「官方也有相关反馈机制」经核实**在 4 条里对 3 条**。逐条落点：**(1) taiko 命中特效——照官方做**：按 `HitResult` 分 `TaikoExplosionMiss / Ok / Great` 三套（Argon：Great `FadeIn(30, In)` 到满亮度 1.0 后 `FadeOut(450, OutQuint)`；Ok 只 `FadeTo(0.2f, 30, In)` 后 `FadeOut(200, OutQuint)`，亮度差 5 倍）。**大音符放大的触发条件必须写对**：`STRONG_SCALE = 1 / 0.65f` 由「大音符的**第二键在 `SECOND_HIT_WINDOW = 30`ms 内也命中**」触发，**不是**「这是大音符就放大」——照原分叉措辞实现会错。另照官方补 kiai 段内**叠加**的 `KiaiHitExplosion`（基底 `Alpha = 0.25f`、Additive、EdgeEffect Glow `Radius = 60`、`ScaleTo((1, 3f), 500, OutQuint)` 同时 `FadeOut(250)`）——即官方 taiko 命中特效是三维的（判定档位 × 是否 Strong 双击 × 是否 kiai）。**(2) 摇铃剩余次数——取 Argon / Default 的连续环形，不做数字倒计时**：`target_ring_scale = 5f`，`expandingRing.Alpha += clamp(completion / 16, 0.1, 0.6)`，Scale 插值到 `1 + min(4, 4 * completion * 1.3)`，中心星号图标按 `completion * Duration / 8` 旋转。官方的数字倒计时**只存在于 Legacy 皮肤、且要该皮肤自带 `spinner-circle` 贴图才生效**（否则回落到连续环形），是为 stable 位图皮肤而生的路径，与本项目自绘的现代默认皮肤不同源。**(3) mania 判定线呼吸——移除，改为纯静态**：官方 mania 三套判定线实现（Argon / Default / Legacy）全是加载期一次性设色、无 `Update()` 覆写、无节拍订阅。所有者在知悉两条反向旁证后仍选择收敛，两条旁证一并存档：官方 taiko 的 Legacy 皮肤有结构几乎同构的 `LegacyKiaiGlow`（`BeatSyncedContainer` + kiai 淡入淡出 + 命中脉冲），只是没移植到 mania；官方自己的 `LegacyColumnBackground` 留有注释 `// Todo: Should be 400 * 100 / CurrentBPM`。列内唯一保留的动效是**输入驱动**的按键闪光（三套皮肤都有：`FadeTo(1, 50, OutQuint).Then().FadeTo(0.5f, 250, OutQuint)`，抬起 `FadeTo(0, 250, OutQuint)`）。**(4) mania 长条按住高光——保留，照官方做**：官方三套皮肤都有。取 Argon 形态：独立 Additive 叠加层，`animation_length = 80`，对齐 160ms 同步栅格（`160 - Time.Current % 160`），`FadeTo(1, 80, OutSine).Then().FadeTo(0.5f, 80, InSine).Loop()`，颜色 `AccentColour.Lighten(0.2f).Opacity(0.3f)`。**本条同时裁定了 Q28 里「mania 判定线两侧洗光」的去留（同一段代码），Q28 不重复。** 事实与逐条核实见 [research/21-official-facts.md](research/21-official-facts.md)。

### Q20. 读谱辅助与时值染色做不做（杠杆：中）

- **分叉**：官方有三样读谱辅助：按节拍分数给音符上色（mania 的 Timing-based Note Colouring 与其他模式的 Synesthesia mod 是同一个配色决定）、mania 小节分隔线、osu! 的 playfield 边框样式——各自要不要做。
- **覆盖区域**：MANIA / SETTINGS / MODS / OSTD
- **backing 条目（5 条）**：F-OSTD-015、F-MANIA-012、F-MANIA-036、F-MODS-033、F-SET-035
- **为什么重要**：「按节拍分数上色」需要一套新的配色语义（1/1、1/2、1/3、1/4… 各一色），而配色属于设计系统的管辖范围；这条一旦要做，设计系统那一票就多一个必须交付的色板。小节线与边框则只是画线。
- **推荐**：做 mania 小节分隔线（成本最低、缺失时长条段落最难对拍），时值染色作为可选设置一并做（mania 与 Synesthesia 共用同一套色板），playfield 边框不做。理由：色板只需定义一次就能服务两个模式。
- **裁定**：**三样全做**（原推荐只做前两样，**playfield 边框已改判**）。**(1) mania 小节分隔线**做——成本最低，且缺失时长条段落最难对拍。**(2) 时值染色**做成可选设置，mania 的 Timing-based Note Colouring 与其他模式的 Synesthesia **共用同一套色板**（1/1、1/2、1/3、1/4… 各一色），该色板成为设计系统的一项必须交付物。**(3) osu! playfield 边框做**：官方 `PlayfieldBorder`（`corner_length = 0.05f`、`corner_thickness = 2`，四角线）+ 设置项 `PlayfieldBorderStyle`（三值 none / corners / full，官方默认 `None`）。改判理由：原推荐的「不做」成文于 Q8 的事实底稿之前，而它**不是自创物**、官方有、常量在手、成本是画 8 段短线 + 认一个三值设置——Q8 的默认立场「官方有的先做到」在这里没有成本取舍可言。**归档遗留**：`src/ui/settingsKeys.ts:89` 的 `OSU_PLAYFIELD_BORDER_KEY` 在归档里是个**渲染层零消费者的孤儿开关**（只出现在设置页），重建时要真正接上渲染。

### Q21. taiko 的反馈与设置缺口补不补（杠杆：中）

- **分叉**：taiko 有三处缺口：判定档位的飘字反馈（GREAT/OK/MISS 文字弹出，现在只有光环）、Don-chan 吉祥物动画、以及只存在于比钉住提交晚 5 天的 fc819e0 里的「命中动画开关」设置项——各自补不补。
- **覆盖区域**：TAIKO / SETTINGS
- **backing 条目（4 条）**：F-TAIKO-019、F-TAIKO-022、F-TAIKO-023、F-SET-034
- **为什么重要**：命中动画开关这条同时是地图 Notes 里「taiko 盘点票需额外核对 pinned-b11b274d 与 fetched-fc819e0 差异」那笔账的结清；吉祥物则是一个需要原创角色美术的独立工作量（官方素材不可照搬）。
- **推荐**：做飘字判定反馈，不做吉祥物；命中动画开关做（它就是这次核对差异的唯一产物，成本一个布尔）。理由：飘字是玩家判断「刚才是 GREAT 还是 OK」的唯一通道，吉祥物是一整套原创角色动画。
- **裁定**：**做飘字判定反馈与命中动画开关，不做吉祥物。** 判定档位飘字（GREAT / OK / MISS）做——它是玩家判断「刚才是 GREAT 还是 OK」的唯一通道，归档只有光环。「命中动画开关」做——它是 `pinned-b11b274d` 与 `fetched-fc819e0` 钉版差异核对的**唯一产物**，成本一个布尔，**这笔账（地图 Notes 里挂给 taiko 盘点票的那笔）就此结清**。**Don-chan 吉祥物不做**——官方素材不可照搬（`osu-resources` 非 MIT），自己做等于一整套原创角色动画，与本题其余两项不是一个量级。

### Q22. 选歌页的浏览 / 搜索 / 快捷操作细节（杠杆：中）

- **分叉**：五件小事一次定：随机选歌用真随机还是洗牌式不重复（官方默认 RandomPermutation）、mania 的 keys=N 搜索语法、Ctrl+Enter 直接以 Autoplay 开局、mod 面板呼出快捷键风格与搜索框默认展开、选歌页专属背景模糊；以及归档那条「滑块顶在量程最大值不算生效筛选」的语义要不要保留。
- **覆盖区域**：IMPORT / MANIA / SETTINGS
- **backing 条目（5 条）**：F-MANIA-038、F-IMPORT-024、F-IMPORT-029、R-IMPORT-003、F-SET-032
- **为什么重要**：都在选歌页一屏之内、彼此无依赖，合起来答一次即可；其中「是否显示转谱」一项由跨模式转谱那题决定，此处不重复问。
- **推荐**：随机改成洗牌式不重复（对齐官方默认）、keys=N 搜索做、Ctrl+Enter 做、滑块顶格不算筛选这条语义保留；mod 面板快捷键风格与背景模糊固定一种、不做成设置。理由：前四条是近乎零成本的体验提升，后两条是给选择困难加选项。
- **裁定**：**六件事全按官方，其中一项与原推荐不同。** **(1) 随机选歌**：`RandomSelectAlgorithm` 默认 **`RandomPermutation`**（洗牌式不重复），F2 = `GlobalAction.SelectNextRandom`、Shift+F2 = `SelectPreviousRandom`（回退上一次随机）；官方的去重集合叫 `previouslyVisitedRandomBeatmaps` + `randomHistory`。**(2) mania `keys=N`**：走 `IRulesetFilterCriteria.TryParseCustomKeywordCriteria`（**全仓唯一**使用该扩展点的 ruleset），支持 `=` `!=` `<` `<=` `>` `>=`，逗号列表只对 `=` / `!=` 生效。通用搜索键一并做：star/stars/sr、ar、dr/hp、cs、od、bpm、length、lastplayed、ranked、created/submitted、played、divisor、status、creator/author/mapper、artist、title、diff、source、tag。**(3) Ctrl+Enter 以 Autoplay 开局**做：官方**没有独立 GlobalAction**，是 `SoloSongSelect.OnStart()` 里对 `Keyboard.ControlPressed` 的运行时判断，叠在 `GlobalAction.Select` 的开局路径上，选的 mod 是 `ruleset.GetAutoplayMod()`。**(4) mod 面板：改判为两项都做成设置**（原推荐「固定一种、不做成设置」）——F1 = `GlobalAction.ToggleModSelection`；搜索框默认展开（`ModSelectTextSearchStartsActive` 默认 **true**）；热键风格 `ModSelectHotkeyStyle` 默认 **`Sequential`**（按可见顺序打字母、无固定绑定），另一支 `Classic` 是写死的 stable 1:1 映射表且允许一键命中多个互斥 mod。**(5) 背景模糊**：`BackgroundScreenBeatmap.USER_BLUR_FACTOR = 25` 只在 `IgnoreUserSettings == false` 时生效；SongSelect 恒设 `IgnoreUserSettings = true` 并用固定值 **20**（对应配置开关默认关闭、关闭时为 0）；游玩期 `PlayerLoader.BACKGROUND_BLUR = 15`，悬停设置面板时临时切到「完全按用户模糊等级预览」。**(6) 滑块顶格语义保留，且官方的实现不是数值比较**：官方用 `Bindable.IsDefault`——星级上限的默认值**故意设成 `10.1`**（比可视刻度 10.0 高半格），`FilterControl` 只在 `!IsDefault` 时才写入 Min / Max，未写入则 `OptionalRange.HasFilter == false`，等价于不筛选。官方**没有** `MAX_STAR_RATING` 这个常量；官方也**只有星级有滑块 UI**，length 等只能靠搜索框语法筛。归档那条语义与官方一致，保留。

### Q23. 谱面库的管理粒度（杠杆：中）

- **分叉**：三件事：重新导入同一谱面的新版本时是合并（迁移旧的本地成绩/收藏归属、整体替换）还是当成第二份独立谱面；单个难度能否软隐藏并恢复；能否手动标记某难度「已游玩/未游玩」。
- **覆盖区域**：IMPORT
- **backing 条目（3 条）**：F-IMPORT-005、F-IMPORT-011
- **为什么重要**：「合并」这条要求谱面身份不能只靠 .osu 字节的 MD5（回放绑定的正是那个 MD5），必须再引入一层「谱面集身份」——这是存储层的结构决定，比它看起来贵。
- **推荐**：重新导入一律当作新版本合并（旧成绩按 MD5 留在旧难度上、不迁移），难度软隐藏不做，手动标记已游玩不做。理由：合并是玩家更新谱面时唯一不丢库的行为；另外两条是为极少数场景加两个持久化字段。
- **裁定**：**重导入直接替换；软隐藏与手动标记已游玩两条改判为「做」。** **(1) 重导入 = 直接替换**，对齐官方的**普通导入路径**：按整集 `BeatmapSetInfo.Hash`（集内所有 `.osu` 按文件名排序拼接原始字节做 SHA-2）去重；任一字节变化即 Hash 变、`CheckForExisting` 找不到旧记录，新版本被当作全新谱面集导入，旧集合因 OnlineID 冲突被整体标记删除并重置在线关联——**旧成绩原地留在不可见的旧集合上**，新难度成绩数为 0。官方另有 `ImportAsUpdate` 的逐难度精确迁移路径（按单文件 `BeatmapInfo.Hash` 比对：字节相同的难度迁移成绩并删除旧记录，字节不同的保留在旧集合、成绩不迁移；官方测试 `TestScoreLostOnModification` 明确断言 `ScoreInfo` 总数不变），但其三个真实入口——在线「更新」下载、编辑器外部回写、谱面提交页——**在本项目全部不存在**，故不做。回放绑定键沿用本项目的**整份 `.osu` 字节 MD5**（官方用的是单文件 SHA-2 的 `BeatmapInfo.Hash`，`MD5Hash` 另作收藏夹与在线一致性判断之用；这是并行但不同的取舍，不改）。**(2) 难度软隐藏：做**——对齐 `BeatmapManager.Hide / Restore / RestoreAll` + `BeatmapInfo.Hidden`，含官方约束「不能隐藏到集合内一个可见难度都不剩」。**(3) 手动标记已游玩：做**——对齐 `BeatmapManager.MarkPlayed / MarkNotPlayed` + `BeatmapInfo.LastPlayed`；该字段另在进入游玩循环时与导入自己的成绩时**自动更新**；官方**没有**本地 PlayCount 计数字段（`PlayCount` 只是在线聚合值），本项目也不发明。**(2)(3) 两条是改判**：原推荐的「不做」理由是「官方没有、各要一个持久化字段」，而官方两样都有——所有者在得知该理由错误后按 Q8 的默认立场翻了过来。

### Q24. osu! 回放分析叠加层做不做（杠杆：中）

- **分叉**：做官方那套复盘叠层（点击标记点带判定结果、逐帧光标标记、可调时间窗口的光标轨迹描线、反过来隐藏光标只看轨迹），还是认为基础回放播放已够用。
- **覆盖区域**：REPLAY / SETTINGS
- **backing 条目（3 条）**：F-REPLAY-016、F-REPLAY-017、F-SET-033
- **为什么重要**：两个 agent 各自 escalate。做的话 HitEvent 必须携带光标坐标（现在不带），这会改动 ScoreState 这条跨边界数据契约，并顺带让结算页的命中热力图成为可能——两题共用同一个前提。
- **推荐**：不做。理由：它的价值建立在「有别人的回放可看」之上，而本项目没有观战与回放互通；本地自看的复盘需求已被命中误差条覆盖。
- **裁定**：**做，照官方的真实范围，不扩大。** **(1) 范围**：官方这套**只有 osu!**（taiko / mania / catch 一个都没有），且**只在观战 / 回放场景挂载**——`DrawableOsuRuleset.load()` 判断 `ReplayPlayer != null` 才构造叠加层与设置面板，**实况游玩时这组件根本不存在**。本项目照此，不做成实况可开的东西。**(2) 三层可视化**：点击标记（ClickMarker）、逐帧标记（FrameMarker）、光标轨迹（CursorPath）。**(3) 数据源 100% 是回放帧**（`OsuReplayFrame` 的 Time / Position / Actions），构造时一次性遍历整份回放生成条目序列，**从不接触 `HitEvent` / `JudgementResult` / `ScoreProcessor`**。**因此点击标记只表达「按的是左键还是右键、按在哪个坐标」，不表达判定结果**——「带命中结果着色的分析图」官方没有，本项目也不发明。（真正读 `HitEvent.Position` 的是另外两个组件：HUD 的 `AimErrorMeter` 与结算页的 `AccuracyHeatmap`，见 Q27。）**(4) 设置**：四个可见性开关 + 一个显示长度，共 5 个键，**默认全部关闭**，显示长度默认 **800ms**（可调 200–2000ms）。**(5) 性能守卫**：靠条目的 `LifetimeStart / LifetimeEnd = time / time + displayLength` 构成滑动时间窗，**没有**最大帧数 / 点数硬上限；标记走对象池（初始容量 ClickMarker 30 / FrameMarker 80，可扩容），轨迹每次窗口变化整条折线重建。

### Q25. 通知与错误反馈要不要有统一去处（杠杆：中）

- **分叉**：建一条统一的通知通道（可回看历史的通知中心 + 未读角标、批量导入的进度通知、IndexedDB 配额耗尽/读写失败的用户可见提示），还是维持「每处提示各自内联、看过即消失、存储异常静默失败」。
- **覆盖区域**：SHELL
- **backing 条目（3 条）**：F-SHELL-010、F-SHELL-011、F-SHELL-022
- **为什么重要**：存储异常这条是纯静态站的真实风险（谱面库、回放、皮肤全在 IndexedDB，配额耗尽是必然会遇到的），它需要一个能在任意屏幕出现的展示通道——这个通道存在与否，决定另外两条是几乎白送还是各自造一遍。
- **推荐**：做统一通道（进度通知 + 存储异常提示走同一条），但不做可回看的通知历史中心。理由：通道是必需品，历史列表是在没有社交/在线事件的产品里没有内容可列的空壳。
- **裁定**：**做统一通知通道，不做通知历史中心。** 批量导入进度通知与 IndexedDB 配额耗尽 / 读写失败提示走**同一条**能在任意屏幕出现的通道；**可回看的通知历史中心不做**（没有社交 / 在线事件的产品里它是没有内容可列的空壳）。存储异常是纯静态站的真实风险——谱面库、回放、皮肤全在 IndexedDB，配额耗尽是必然会遇到的，而归档的做法是静默失败。**本题不受 Q8「官方没有的不做」约束**：官方不需要这条通道是因为官方有服务器与桌面客户端，不是因为它不值得做。

### Q26. 全局工具栏与点唱机要不要跨屏统一（杠杆：中）

- **分叉**：收敛成一条跨屏共享的全局工具栏（含从任意屏幕唤出的音乐控制浮层），还是维持每个屏幕自己决定顶栏放什么、音乐面板只嵌在主菜单与选歌页。
- **覆盖区域**：SHELL
- **backing 条目（2 条）**：F-SHELL-008、F-SHELL-009
- **为什么重要**：这是官方 UI 结构里最骨架的一条（几乎每屏顶部固定），也是 Note 2「版式/层次照官方」在壳层的直接体现；答案定了，设计系统的组件清单就多/少一个必做组件，且每屏静态稿的顶部区域全部随之改写。
- **推荐**：做统一的全局工具栏并把点唱机挂在它上面。理由：它是官方结构里成本最低、收益最直接的一条，而归档「每屏各写一条 topbar」正是全站视觉不统一的老根因。
- **裁定**：**做跨屏共享的全局工具栏，点唱机挂在它上面。** 这是官方 UI 结构里最骨架的一条（几乎每屏顶部固定），也是 Note 2「版式 / 层次照官方」在壳层的直接体现；成本最低、收益最直接。归档「每屏各写一条 topbar」正是全站视觉不统一的老根因。结论进设计任务书：设计系统的组件清单**必须**含全局工具栏，每屏静态稿的顶部区域按它统一改写。

### Q27. 结算页要不要补统计图表（杠杆：中）

- **分叉**：补官方的两块统计图（pp 按技能分项的实得/满分对比条、osu! 的命中位置热力图），还是只保留现在的单一 pp 总数——注意 pp 分项图是官方 catch 结算统计面板里唯一的内容，不做则 catch 的统计面板全空。
- **覆盖区域**：SCORING
- **backing 条目（2 条）**：F-SCORING-023、F-SCORING-024
- **为什么重要**：热力图要求 HitEvent 携带光标坐标（与回放分析叠层同一个前提）；分项图要求 PerformanceCalculator 暴露分项而不只是总数——两者都是把结算的数据契约往外扩一格。
- **推荐**：做 pp 分项对比图（四个模式共用），热力图不做。理由：分项图让 pp 这个数字第一次变得可解释，且顺带填上 catch 的空面板；热力图只服务 osu! 且要改 HitEvent 契约。
- **裁定**：**两块都做，且已确认它与 Q24 不共用数据源。** **(1) pp 分项对比图**：四模式共用；官方的 `PerformanceBreakdownChart` 是 **catch 结算统计面板里唯一的一项**（`CatchRuleset.CreateStatisticsForScore` 只返回它），不做则 catch 面板全空。要求 `PerformanceCalculator` 暴露按技能分项的实得 / 满分，而不只是总数。**(2) osu! 命中位置热力图**：官方 `AccuracyHeatmap`，是 `OsuRuleset.CreateStatisticsForScore` 里的一个 `StatisticItem`，33×33 网格（`points_per_dimension = 33`），读 `score.HitEvents` 并**只取 `HitObject is HitCircle && !(SliderTailCircle)`**、要求 `e.Position != null && e.LastHitObject != null`，按 `AddPoint(上一物件位置, 本物件位置, 命中坐标, 半径)` 投影。**(3) 代价已如实告知并被接受——与 Q24 不共用数据源**：Q24 的分析叠层完全走回放帧，而热力图走 `HitEvent.Position`，**这是两条独立的路**。因此热力图要求 **`HitEvent` 增加一个可空 `Position` 字段**，并由 osu! ruleset 在圈判定时填入命中瞬间的光标坐标（官方对应物是 `OsuHitCircleJudgementResult.CursorPositionAtHit`；基类 `ScoreProcessor.CreateHitEvent` 的 `Position` **恒为 null**）。这是一次跨边界数据契约（`ScoreState.hitEvents`）扩展，但范围限定在一个模式、一种物件，且形状照抄官方。**本裁定更正了提问时「两者很可能共用数据、热力图接近白送」的说法——那句话是错的。**

- **裁定修订（2026-09-07，由 19 号票的 Q5=ii 推翻其一半）**：所有者裁定**整个 pp 功能不做**（`PerformanceCalculator` 四套一概不建、结算页不显示 pp）。⇒ **(1) pp 分项对比图随之取消**，「要求 `PerformanceCalculator` 暴露按技能分项」这条要求作废。**(2) osu! 命中位置热力图不受影响，维持做**（数据源是 `score.HitEvents` 的 `Position`，与 pp 无关）。**已知代价，明确接受**：官方 `CatchRuleset.CreateStatisticsForScore` 只返回 `PerformanceBreakdownChart` 一项，⇒ **catch 的结算统计面板将完全为空**。taiko / mania 同样失去其唯一或主要的统计项。若日后要回填，需为这三个模式自行设计统计项（官方无可照搬的替代物）。
### Q28. kiai 段落用什么视觉表现（杠杆：中）

- **分叉**：三选一：保留归档自创的跨模式全屏渐变「洗光」（osu! 径向 / taiko 纵向 / mania 判定线两侧，三处共用签名蓝）、改用官方形状（命中圈等既有元素周期性泛光闪烁）、或者干脆不做 kiai 专属表现。
- **覆盖区域**：OSTD / SKIN / REVERSE
- **backing 条目（3 条）**：F-OSTD-011、F-SKIN-031、R-GAMEPLAY-004
- **为什么重要**：三个 agent 从三个方向 escalate 的同一件事。官方的 kiai 闪烁是由皮肤驱动的元素级动画，自创洗光是画面级图层——两者在渲染层的位置完全不同，先定形状才好定皮肤接缝要不要暴露 kiai 状态。
- **推荐**：改用官方形状（既有元素随 kiai 泛光），自创的全屏洗光交给设计阶段判定是否作为附加层保留。理由：元素级闪烁是「结构」，全屏色彩图层是本项目自选的观感表达，按 Note 2 应分属两类处理。
- **裁定**：**(a) 官方形式的既有元素泛光，自创全屏洗光整体不做。** osu! / taiko 只做官方的 `KiaiFlash`（`flash_opacity = 0.25f`、`fade_length = 80`、Additive 混合、`EarlyActivationMilliseconds = 80`，用在命中圈上），taiko 另有 `LegacyKiaiGlow`；**归档自创的 osu! 径向渐变与 taiko 纵向渐变洗光层整体不做**——它们是画面级纯装饰图层、不承担信息职能，没有对 Q8 默认立场破例的理由，而采用官方常量还能让 kiai 表现与已确认要做的 `KiaiFlash` 风格统一。**mania 判定线两侧那一支是同一段代码（`ManiaRuleset.ts:519-547` / R-MANIA-001），已由 Q19 裁定为移除，本题不重复裁决。** 另附 Q14 的连带：菜单侧的 kiai 表现（`MenuSideFlashes` / `KiaiMenuFountains`）与游玩内的 `KiaiGameplayFountains` 都受 `StarFountains` 门控、官方默认 true，一并照官方做。

### Q29. 界面要不要支持多语言（杠杆：中）

- **分叉**：维持纯中文界面（这一整组本地化设置直接不存在），还是做界面语言切换（则谱面元数据的原始语言/转写显示偏好、24 小时制显示也要一并做）。
- **覆盖区域**：SETTINGS
- **backing 条目（1 条）**：F-SET-031
- **为什么重要**：答「要」会把全站每一处中文文案变成需要提取的 key，影响的是所有 UI 代码的写法而不是某个模块——越晚决定越贵；答「不要」则一次性关掉整组设置。
- **推荐**：不做多语言，界面保持中文，但文案集中在一处以便日后提取。理由：这是给自己用的纯静态站，翻译没有交付对象，而集中文案保留了后路。
- **裁定**：**做界面语言切换，语言集限定 `en` / `zh`（简体）/ `ja` / `ko` 四种，不做繁体。** 官方 `Language` 枚举共 34 个可用成员，中文有两个变体：`zh`（简体）与 `zh_hant`（繁体·台湾，枚举名不带连字符，`LanguageExtensions.ToCultureCode()` 硬编码映射成 `"zh-tw"`；曾存在的 `zh_hk` 已被注释掉，理由是没有对应翻译却会错误回退到简体）；日文只有 `ja`、韩文只有 `ko`，均无变体。**`zh_hant` 不做**——翻译维护成本按语言线性增长而不是按条目，且本站自用。**三条落点**：**(a)** 官方的「界面语言」**不是 `OsuSetting`**，而是 framework 层的 `FrameworkSetting.Locale`（culture code 字符串），经 `OsuGameBase.CurrentLanguage`（`Bindable<Language>`）双向转换——本项目要自建等价物并纳入 `ui/settingsKeys.ts`。**(b)** 「优先显示原始语言元数据」绑的也不是独立键，而是 `FrameworkSetting.ShowUnicode`，它决定 `BeatmapMetadata` 的 `Title` / `TitleUnicode`、`Artist` / `ArtistUnicode` 选哪一个（官方经 `GetDisplayTitleRomanisable()` 打包成 `RomanisableString` 交给 framework 选）——这一条**一并做**。**(c)** `Prefer24HourTime` 是真正的 `OsuSetting`，默认值由系统区域的 `ShortTimePattern` 动态推断——**一并做**。三项统一放在 General 分区下的 Language 子分区，顺序：语言下拉 → 原始语言复选 → 24 小时制复选。**文案承载照官方形状**：集中在若干 `*Strings.cs` 的等价物里，每条是「完整 key + 英文原文 + 插值参数」，缺翻译时回落英文原文——这同时满足原推荐「文案集中在一处以便日后提取」的意图，但现在是真做而不是留后路。

### Q30. mod 预设要不要做（杠杆：低）

- **分叉**：提供「保存常用 mod 组合、一键应用（含批量删除/撤销删除）」，还是每局手动勾选。
- **覆盖区域**：MODS / SETTINGS
- **backing 条目（2 条）**：F-MODS-021、F-SET-029
- **为什么重要**：两个 agent 各自 escalate。它需要一个新的持久化 store 与一套管理 UI，但不触碰任何玩法路径——是本表里最典型的「自成一体、答完不影响别人」的条目。
- **推荐**：做最小形态：保存/应用/删除三件事，不做撤销删除。理由：mod 面板是每局必经的路径，一键应用的收益天天兑现；回收站是给不存在的误删风险加一层。
- **裁定**：**做最小形态**：保存 / 应用 / 删除三件，不做撤销删除。mod 面板每局必经，一键应用的收益天天兑现；回收站是给不存在的误删风险加一层。

### Q31. 结算页的呈现细节（杠杆：低）

- **分叉**：三件事：失败时评级字母是整体换成官方的 F、还是保留「正常字母 + FAILED 角标」；开 HD/FL 打出的 SS/S 要不要显示成银色 XH/SH；总分要不要做官方那种「从 0 滚动到终值 + 打点音效」的揭晓动画（这条要重写现有「DOM 文本从第一帧起就是终值」的冻结测试契约）。
- **覆盖区域**：SCORING
- **backing 条目（3 条）**：F-SCORING-010、F-SCORING-011、F-SCORING-028
- **为什么重要**：滚动动画那条会推翻一条现存的冻结测试契约，需要同时给出新的可测判据（例如动画结束后再断言终值），否则结算页的跨局断言全部失效。
- **推荐**：失败改成官方的 F、银色 XH/SH 做、滚动揭晓动画不做。理由：前两条是评级语义的功能 parity（近乎零成本），滚动动画的代价是重写一条已被 spec 依赖的测试契约。
- **裁定**：**失败时改用官方的 F、银色 XH/SH 做、总分滚动揭晓动画不做。** 前两条是评级语义的功能 parity、近乎零成本；滚动动画要推翻现存的冻结测试契约（「DOM 文本从第一帧起就是终值」），需同时给出新的可测判据，否则结算页跨局断言全部失效——代价与收益不成比例。

### Q32. 防误操作与安全提示做哪几处（杠杆：低）

- **分叉**：三处「先确认再继续」：删除谱面/皮肤前的二次确认、失焦暂停后恢复游玩要先点击橙色光标（防止解除瞬间恰好按在圆圈上被误判命中）、标记了含快速闪烁画面的谱面开局前的癫痫警告屏。
- **覆盖区域**：SHELL / OSTD / SBVC
- **backing 条目（3 条）**：F-OSTD-027、F-SHELL-012、F-SBVC-015
- **为什么重要**：恢复游玩那条不是纯 UI：它决定「暂停恢复」路径上时钟与输入的启动顺序（归档里 togglePause 是全屏唯一一条停钟路径，插入一个确认态会多出一个中间状态）。
- **推荐**：三处都做。理由：删除确认与癫痫警告各自只是一个对话框，恢复确认则修掉一类真实的误判，三者合起来是产品「不坑用户」的底线。
- **裁定**：**三处都做**（删除二次确认、失焦恢复先点橙色光标、癫痫警告屏）。恢复确认那条不是纯 UI：它决定暂停恢复路径上时钟与输入的启动顺序，会多出一个中间状态，实现时需与「全屏唯一一条停钟路径」这条不变量一并设计。

### Q33. 官方游玩视觉细节要不要照做（杠杆：低）

- **分叉**：三件与官方有出入的细节：catch 果实按序号循环四种轮廓（归档统一形状是为了把所有果实合并成一次 draw call）、漏接物件是原地淡出旋转 250ms（官方）还是继续下落出屏（归档）、以及要不要补上官方默认关闭的光标点击涟漪。
- **覆盖区域**：CATCH / OSTD
- **backing 条目（3 条）**：F-OSTD-014、F-CATCH-007、F-CATCH-019
- **为什么重要**：果实四形状那条与「共享无彩色底图才让 Pixi 把所有 note 批成一个 draw call」这条素材/性能约束直接冲突，答案会写进默认皮肤的绘制规则里。
- **推荐**：漏接改成官方的原地淡出旋转（判定反馈应该发生在判定的位置）；果实维持统一形状、光标涟漪不做。理由：漏接淡出是信息正确性，另外两条是拿明确的性能/工作量换观感增量。
- **裁定**：**漏接改成官方的原地淡出旋转 250ms；catch 果实维持统一形状；光标点击涟漪**——原推荐「不做」，**已改判为做**。果实四形状与「共享无彩色底图才让 Pixi 把所有 note 批成一个 draw call」这条素材/性能约束直接冲突，是拿明确性能换观感增量，维持不做；漏接淡出是信息正确性（判定反馈应发生在判定的位置）。**涟漪改判的理由**：原推荐「性能 / 工作量代价」从未核实，实测是一个 20 容量对象池 + 700ms 缩放淡出（`CursorRippleVisualiser.cs`），成本量级与 Q20 那条「画 8 段短线 + 一个三值设置」相当，而 Q20 已被所有者改判为做；且 `ShowCursorRipples` 与 `PlayfieldBorderStyle` 属官方同一枚举分组。

### Q34. 游玩内的信息读数与本地诊断工具（杠杆：低）

- **分叉**：FPS 表（归档默认常显且没有关闭项）要不要改成默认关闭的设置项、要不要新增官方的按键计数器 HUD、以及要不要做一键截图下载与运行日志打包导出。
- **覆盖区域**：REVERSE / SKIN / SETTINGS
- **backing 条目（3 条）**：F-SKIN-017、F-SET-028、R-TOOLS-001
- **为什么重要**：FPS 表这条与「无 GPU 开发机」的验收方式绑在一起——真实设备上的帧率/帧时间读数是本项目把「本机测不了的东西交付到有 GPU 的机器上」的唯一手段，同时它必须留在 DOM 层（.stage-host 下只允许存在一个 canvas）。
- **推荐**：FPS 表改成默认关闭的设置项但保留（真机验收要用），按键计数器做，截图与日志导出不做。理由：前两个是玩家与验收都会用的读数，后两个浏览器自带的能力已经够用。
- **裁定**：**FPS 表改成默认关闭的设置项但保留、按键计数器 HUD 做、一键截图与日志导出不做。** FPS 表是「把本机测不了的东西交付到有 GPU 的机器上」的唯一手段，必须留；它须留在 DOM 层（`.stage-host` 下只允许一个 canvas）。附注：官方 `ShowFpsDisplay` 是 `OsuConfigManager.cs:256` 那 7 条 `TrackedSettings` 里的第一条，默认 false，与本裁定一致。

### Q35. 录制 / 展示向功能做不做（杠杆：低）

- **分叉**：Cinema（自动游玩，同时收起游玩区与界面元素；osu! 与 mania 各 escalate 过一次）与 Smoke（按住烟雾键在光标路径上画涂鸦，主要用于讲解标注）——在没有视频导出、没有在线观战的产品形态下做不做。
- **覆盖区域**：MODS / MANIA / OSTD
- **backing 条目（3 条）**：F-OSTD-028、F-MANIA-028
- **为什么重要**：Cinema 复用 Autoplay，成本低；Smoke 需要一条新的输入动作与一层绘制。两者的共同前提是「有人要录给别人看」。
- **推荐**：Cinema 照官方 `ModCinema` 做，Smoke 不做。理由：Cinema 复用 Autoplay、代价低，对截图验收也有用；Smoke 的唯一受众是讲解录制，而本项目没有视频导出。
- **裁定**：**Cinema 照官方 `ModCinema` 做成 CN mod**（mod 面板 Automation 栏，与 Autoplay 互斥，`MultiMod(AT, CN)`），效果照官方全部做：自动游玩，收起游玩区、HUD、休息层与回放面板，背景与故事板不受用户暗化设置影响，不会失败。**Smoke 不做。**（所有者 2026-11-19 定）

### Q36. 首次运行引导与官方外链怎么处理（杠杆：低）

- **分叉**：新用户第一次进来是走一段引导（欢迎 → 音量/皮肤等关键设置 → 引导导入谱面），还是直接落到空库主菜单由用户自己发现；设置页里指向官方 osu!lazer 的「了解更多/反馈问题」外链是替换成本项目仓库还是直接删掉。
- **覆盖区域**：SETTINGS / SHELL
- **backing 条目（2 条）**：F-SET-030、F-SHELL-021
- **为什么重要**：两个 agent 各自 escalate。空谱面库是本项目的必然初始状态（没有内置谱面、demo 夹具不进构建产物），所以「第一次进来看到什么」不是可选项而是必答题——只是形式可以从多步向导降级成一句引导文案。
- **推荐**：不做多步向导，只在谱面库为空时于主菜单/选歌页给一处明确的导入引导；外链替换成项目仓库地址。理由：向导是为多步配置存在的，而本项目第一次进来只有一件事要做——导入一个 .osz。
- **裁定**：**做瘦身版两步向导**（语言选择 + 导入引导），对齐官方的弹出/可重开机制；设置页外链替换成本项目仓库地址。**本题的分叉被重写过**：原推荐「不做多步向导」的论据是「官方大概没有正式向导」，核实后官方确有五步的 `FirstRunSetupOverlay`（`ShowFirstRunSetup` 门控、首次进主菜单自动弹、可从设置页重开）。五步里三步已死——`ImportFromStable` 被 Q6 排除、`UIScale` 与 Q37 的裁定冲突、`Behaviour`（新旧默认二选一）随 Q6 不做 Classic 而落空。**活着的两步恰好都成立**：`Welcome` 的语言选择因 Q29 已定 en/zh/ja/ko 四种而成为真正的首次选择（浏览器语言猜错的代价是整个界面看不懂）；`Beatmaps` 改造成本地导入引导，而空谱面库是本项目的**必然**初始状态（无内置谱面、demo 夹具不进构建产物）。两步的成本比「一句文案」只多一个容器。

### Q37. 桌面客户端遗留的系统级设置怎么处理（杠杆：低）

- **分叉**：官方有两组只在桌面客户端才成立的设置：音频输出设备选择、以及画面整体缩放/位置微调（UIScale、ScalingMode 那一组过扫描式调节）——是用浏览器的等价能力（setSinkId、CSS 缩放）补上，还是明确宣布浏览器语境下不需要。
- **覆盖区域**：SETTINGS
- **backing 条目（2 条）**：F-SET-017、F-SET-027
- **为什么重要**：这两条是「官方有但载体不同」的典型，答案会成为 spec 里同类条目的判例：凡是为桌面窗口/系统设备存在的设置，一律不照搬。
- **推荐**：两条都不做，并在 spec 里写成一条通则（为桌面窗口与系统设备存在的设置不照搬）。理由：setSinkId 浏览器支持参差且用户已有系统级音频切换，画面缩放则由现有的自适应 letterbox 覆盖。
- **裁定**：**两条都不做**（音频输出设备选择、画面整体缩放/位置微调），**并在 spec 里写成一条通则：凡是为桌面窗口与系统设备存在的设置，一律不照搬。** `setSinkId` 浏览器支持参差且用户已有系统级音频切换，画面缩放由现有自适应 letterbox 覆盖。**本条的价值在通则不在条目**——后续每遇「官方有但载体不同」的设置，按此判例裁。

### Q38. 光标与拖尾对齐官方的哪一套（杠杆：中）

- **分叉**：官方并存两套光标观感——`Skinning/Legacy/{LegacyCursor,LegacyCursorTrail}.cs`（stable 兼容那一支，拖尾 1.6x 缩放、加色叠加混合）与 `UI/Cursor/{OsuCursor,CursorTrail}.cs`（lazer 现代默认皮肤）。归档对齐的是**前者**（`renderer.ts:224-253` 明确 port 自 legacy 那支）。重建时要照哪一套？
- **覆盖区域**：OSTD / SKIN
- **backing 条目（1 条）**：`05-inventory-osu-standard.json` 的 reverseFindings「光标外观」
- **为什么重要**：Notes 第 2 条把观感 parity 定义为「照结构不照像素」，而这里**官方自己就有两套结构**——不选一套，"照官方"这句话在光标这一项上没有指称对象。它还和 Q2（.osk 生效深度）耦合：如果皮肤能覆盖光标，默认那套就只是默认值；如果不能，它就是唯一形态。
- **推荐**：对齐 **lazer 现代默认**（`UI/Cursor/*`），不沿用归档的 legacy 那支。理由：本项目的默认皮肤是自绘的现代风格，legacy 参数是为兼容 stable 的位图皮肤存在的，混搭会让默认观感自相矛盾；玩家想要 stable 手感可以走 Q2 的皮肤导入出口。
- **裁定**：**对齐 lazer 现代默认**（`UI/Cursor/{OsuCursor, CursorTrail}`），**不沿用归档 port 自 legacy 的那支**（`Skinning/Legacy/{LegacyCursor, LegacyCursorTrail}`，拖尾 1.6x 缩放、加色叠加混合）。理由：本项目的默认皮肤是自绘的现代风格，legacy 参数是为兼容 stable 的位图皮肤而存在的，混搭会让默认观感自相矛盾；想要 stable 手感的玩家走 Q2 已定的 `.osk` 导入出口（Q2 = (c) 做满三层，皮肤确实能覆盖光标，故默认那套只是默认值而非唯一形态）。与 Q6 无关——Q6 裁定的是判定 / 计分层面不做 stable 兼容，本题两支都是 lazer 代码库里现成的官方视觉实现，只是术语上都出现了 legacy / stable 字样。

### Q39. mania 键位数 mod 对原生 mania 谱面要不要生效（杠杆：中）

- **分叉**：官方的 1K–10K 键位 mod **刻意对原生 mania 谱面是空操作**，只对转谱生效——`ManiaKeyMod.cs` 里有一段提前返回，注释原文是 `for now let's not allow keymods for mania-specific beatmaps`。归档反其道而行，`src/difficulty/applyMods.ts` 的 `remapManiaKeyCount()` 明确设计成对原生 mania 谱面直接生效的按比例列重映射，并在文件头注释里自承这是「有意的范围 departure」。照官方语义（空操作），还是沿用归档的实际重映射？
- **覆盖区域**：MODS / MANIA
- **backing 条目（1 条）**：`09-inventory-mods.json` 的 reverseFindings
- **为什么重要**：这不是移植疏漏，是一处**明知故犯的偏离**，而 Q1 已确立功能 parity 与数值 parity 都算数。更关键的是它和 Q4 耦合：如果 Q4 答「不做跨模式转谱」，那么按官方语义这批 mod 就**对本项目的每一张谱面都是空操作**——即整组 1K–10K 应当从面板移除，而不是保留成无效开关。
- **推荐**：照官方语义（对原生 mania 空操作）。若 Q4 同时答「不做转谱」，则整组 1K–10K **从 mod 面板移除**。理由：CLAUDE.md 明令 `modCatalogue.ts` 禁止出现「可选却完全无效的 mod」，保留一个恒空操作的开关正是那条规则要防的东西。
- **前置事实（20 号票核实，非本题裁定）**：`ManiaKeyMod.ApplyToBeatmapConverter` 带与 `ManiaModDualStages` **同一句** `!mbc.IsForCurrentRuleset` 前提，注释理由也相同。Q4 已定不做转谱 ⇒ `1K`–`10K` 十个 mod 对原生 mania 谱面**恒无效**。这直接影响已列「默认保留」的 F-MODS-015，也与 Q5 的 `Dual Stages` 同一处境。
- **裁定**：**照官方：`1K`–`10K` 十个键位 mod 与 `Dual Stages` 一样，是面板里的普通可选 mod，效果照官方 `ManiaKeyMod`（作用于转谱，原生 mania 谱面不受影响）。** 两处处理一致，面板组成对齐官方；本仓没有转谱时它们怎样落地，由 302 核对官方后定。连带：已列「默认保留」的 F-MODS-015 按此处理。

### Q40. taiko 与 mania 的 Constant Speed 撞 acronym，怎么处理（杠杆：低，但与 Q5 强耦合）

- **分叉**：`TaikoModConstantSpeed.cs` 与 `ManiaModConstantSpeed.cs` 的 `Acronym` **都是字面量 `"CS"`**。这不是移植误差，是官方设计自身的重名。归档之所以没暴露冲突，只是因为它**只实现了 taiko 那个、完全没注册 mania 那个**——一旦两者都做，冲突立刻显现。处理方式：(a) 按模式分表存储 mod，acronym 只在模式内唯一；(b) 给其中一个改成非官方 acronym；(c) 只做其中一个。
- **覆盖区域**：MODS / TAIKO / MANIA
- **backing 条目（1 条）**：`09-inventory-mods.json` 的 reverseFindings
- **为什么重要**：**Q5 的推荐正是「做 mania 的 Constant Speed」**，所以这条会被 Q5 的答案直接激活。它同时触碰一条硬约束：CLAUDE.md 规定 `modCatalogue.ts` 不得发明任何计算器/ruleset 不会分支判断的 acronym——选项 (b) 会违反它。
- **推荐**：(a) 按模式分表，acronym 只在模式内唯一。理由：这本就是官方的数据模型（mod 挂在 ruleset 下，不存在全局 acronym 命名空间），把它做成全局唯一索引才是移植时自己引入的约束。
- **裁定**：**实质为空，不问。** `CreateModFromAcronym` 定义在 `osu.Game/Rulesets/Ruleset.cs:104`，是 `Ruleset` 的**实例方法**；全树 6 个调用点（`APIMod.cs:51`、`OsuGameBase.cs:748`、`TournamentModIcon.cs:51`、`BenchmarkRuleset.cs:60` 及两个测试）**无一例外先拿到某个具体 ruleset 实例**。官方没有全局 acronym 索引，taiko 与 mania 的 `"CS"` 撞名在官方架构里不可能发生。
- **前置事实（20 号票核实，非本题裁定）**：两处 `Acronym => "CS"` 属实，**但官方根本没有全局 acronym 查找**——`Ruleset.CreateModFromAcronym` 只在 `this.AllMods`（按 `RulesetInfo.ShortName` 分桶缓存）内查；`APIMod.ToMod(Ruleset ruleset)` 强制先拿到 Ruleset 实例；`.osr` 走 `ConvertToLegacyMods` 的位标志、压根不用字符串；`ModSelectOverlay.preselectMod` 只在当前 ruleset 的可见集里匹配。只要本项目也保持「先定 ruleset、再查 acronym」的两级查找，撞名不成立，本题实质为空题。

## 已被范围裁定，不需要你回答

| 条目 | 名称 | 覆盖它的边界 |
| --- | --- | --- |
| F-SKIN-024 / SKIN | 皮肤布局可视化编辑器（拖拽/缩放/旋转 HUD 组件） | Out of scope：编辑器边界。地图把编辑器判定为「第二个产品」、终点之外、不盘点不切票；HUD 布局编辑器是同一形状的可视化编辑工具。 |
| F-SKIN-025 / SKIN | HUD 组件工具箱（自由增删 HUD 元素） | Out of scope：编辑器边界。条目自称「若做布局编辑器则一并决定」，前提已被裁定。 |
| F-SKIN-026 / SKIN | 皮肤布局编辑的撤销/重做历史 | Out of scope：编辑器边界。撤销栈是编辑器的组成部分（归档的 History.svelte 1758 行正是随编辑器一并删除的）。 |

## 已路由到其他票

| 条目 | 名称 | 归属票与理由 |
| --- | --- | --- |
| F-IMPORT-012 / IMPORT | 清空某难度的全部本地成绩 | 「官方在线功能里，哪些有本地形态、要不要做」——条目自己写明取决于本地排行榜/本地成绩浏览是否成立。 |
| F-SET-023 / SETTINGS | 始终显示游玩内排行榜 / 收藏夹批量删除 | 同上票——两项都只在本地排行榜与本地收藏夹本身成立时才有意义，条目原文也是这么写的。 |
| R-IMPORT-002 / IMPORT | 把官方需登录的收藏改造成纯本地收藏（reverse） | 同上票——收藏夹的本地形态正是该票的裁定对象，归档的单一收藏是其中一种候选形态。 |
| F-SBVC-024 / SBVC | 太鼓滑条转换阈值（顺劈连打 vs 擂，含 ×1.4 速度倍率） | 「数值 parity 的验收线定到哪」——核对参照实现后：TaikoBeatmapConverter 的 VELOCITY_MULTIPLIER=1.4 与擂的时长/tick 数学对**原生** taiko 谱面同样生效（该段顶部写着「DO NOT CHANGE OR REFACTOR ANYTHING IN HERE」，误差量级 1e-2~1e-6），直接决定能不能打到 golden 值 3.3190848563395079 / 200；而「拆成顺劈连打」那一支被 isForCurrentRuleset 早退（return false）挡住、只对转谱生效，故随跨模式转谱题一并归零。 |

## 已被 Notes 决定，降级处理

降级规则（先写下来再统一套用，避免因人而异）：**某个已经默认保留的功能上的官方细节缺口，若缺的是一个常数或一条语义（数值 / 顺序 / 连击规则），按 Note 1「三层 parity 全部算数」降级；若补它需要一条新的代码路径或子系统，仍然留作问题。** 按这条规则被挡回问题列表的有两条，写在这里以免下一个人重复推演：变速不变调要时间伸缩 DSP，留在 Q18；F-REPLAY-018（回放携带 mods）要回放头存 mod 列表 + 观战路径新增施加 mod 的分支，留在 Q12（推荐仍是「必做」）。另有 R-MANIA-002（mania 双色调配色）属于「归档自创观感交设计阶段」这一类，与 Q8 是同一个决定，故并入 Q8 而非单独降级。

| 条目 | 名称 | 降级为 | 决定它的 Note |
| --- | --- | --- | --- |
| F-MODS-020 / MODS | mod 对最终得分的倍率 | 默认保留 | Note 1「三层 parity 全部算数」明列数值 parity 覆盖计分常数——官方每个 mod 的分数倍率就是计分常数的一部分，不是产品取舍。 |
| F-CATCH-008 / CATCH | catch 的 HR 果实位置随机扰动 | 默认保留 | Note 1（功能 + 数值 parity）：HR 在 catch 里的官方定义本就包含这套确定性位置扰动，缺了它 HR 就不是 HR；实现是 applyMods 里的一段确定性后处理，不引入新子系统。 |
| F-MODS-005 / MODS | Easy 的额外保命次数 | 默认保留 | Note 1：官方 Easy 的定义包含额外命，属于已保留 mod 的官方语义缺口，落在血量归零的现有分支里。 |
| F-SCORING-002 / SCORING | 长条提前松手立即 ComboBreak | 默认保留（**20 号票已向所有者展示本条、未被推翻**） | Note 1（数值 parity 含计分）：ComboBreak 是官方的连击/计分语义，归档的宽松处理是偏离。**这是本表最软的一条降级**——若你认为「更宽松」才是想要的手感，一个字就能把它拉回问题列表。 |

## 覆盖核对

**按记录序号（0–211）核对，不按 id 字符串核对。** 输入里的 id 并不唯一：`R-MANIA-001` 出现两次（#43 与 #208，内容相同）、`R-MANIA-002` 也出现两次（#44 与 #209，内容不同——前者是长条按住的呼吸高光，后者是 mania 双色调配色方案）；另有 5 条记录完全没有 `id`/`n`/`w`/`q` 字段。按 id 去重会得到 205 个而不是 212 个，看起来「少 7 条」，那是输入自身的重名与缺字段，不是漏项。

### 算术

```
37 个问题，共覆盖条目               196
已被范围裁定（编辑器边界）            3
已路由到其他票                        4
已被 Notes 决定、降级                  4
空记录（输入缺字段，无可裁定内容）     5
---------------------------------------
合计                                212   = 输入 212 ✅
```

输入数据的两处不一致，照实报告、不做调和：

1. 任务书说 15 条 reverse finding，数据里 `rev=true` 的有 16 条（含下述 5 条空记录），另有 11 条位于 `a="REVERSE"` 区域但 `rev=false`。
2. 空记录 #7 / #8 / #9（区域 OSTD）与 #83 / #84（区域 MODS）只有 `a`/`g`/`ar`/`rev` 四个字段（`g="REVERSE"`、`ar="自创"`），没有名称、描述与问题，**无法归入任何问题，也无法判断它们是否与其他 reverse 条目重复**。它们计入 212 的总数，但不构成待答问题；若这 5 条本应有内容，请重新导出后单独补一轮。

### 逐条去向

| # | 条目 | 区域 | 去向 |
| --- | --- | --- | --- |
| 0 | F-OSTD-004 | OSTD | Q6 要不要做 Classic / stable 旧版兼容层 |
| 1 | F-OSTD-011 | OSTD | Q28 kiai 段落用什么视觉表现 |
| 2 | F-OSTD-014 | OSTD | Q33 官方游玩视觉细节要不要照做 |
| 3 | F-OSTD-015 | OSTD | Q20 读谱辅助与时值染色做不做 |
| 4 | F-OSTD-027 | OSTD | Q32 防误操作与安全提示做哪几处 |
| 5 | F-OSTD-028 | OSTD | Q35 录制 / 展示向功能做不做 |
| 6 | F-OSTD-029 | OSTD | Q1 触屏 / 手柄 / 触控笔要不要进目标平台 |
| 7 | (无 id) | OSTD | 空记录（输入缺字段） |
| 8 | (无 id) | OSTD | 空记录（输入缺字段） |
| 9 | (无 id) | OSTD | 空记录（输入缺字段） |
| 10 | F-TAIKO-012 | TAIKO | Q1 触屏 / 手柄 / 触控笔要不要进目标平台 |
| 11 | F-TAIKO-019 | TAIKO | Q21 taiko 的反馈与设置缺口补不补 |
| 12 | F-TAIKO-022 | TAIKO | Q21 taiko 的反馈与设置缺口补不补 |
| 13 | F-TAIKO-023 | TAIKO | Q21 taiko 的反馈与设置缺口补不补 |
| 14 | F-TAIKO-024 | TAIKO | Q4 跨模式转谱（converts）要不要做 |
| 15 | R-TAIKO-001 | TAIKO | Q19 归档自创的功能性反馈增强留不留 |
| 16 | R-TAIKO-002 | TAIKO | Q19 归档自创的功能性反馈增强留不留 |
| 17 | F-CATCH-006 | CATCH | Q4 跨模式转谱（converts）要不要做 |
| 18 | F-CATCH-007 | CATCH | Q33 官方游玩视觉细节要不要照做 |
| 19 | F-CATCH-008 | CATCH | 降级（Notes 已决定） |
| 20 | F-CATCH-019 | CATCH | Q33 官方游玩视觉细节要不要照做 |
| 21 | F-CATCH-029 | CATCH | Q15 改键系统的范围 |
| 22 | F-CATCH-030 | CATCH | Q1 触屏 / 手柄 / 触控笔要不要进目标平台 |
| 23 | F-MANIA-006 | MANIA | Q6 要不要做 Classic / stable 旧版兼容层 |
| 24 | F-MANIA-012 | MANIA | Q20 读谱辅助与时值染色做不做 |
| 25 | F-MANIA-013 | MANIA | Q4 跨模式转谱（converts）要不要做 |
| 26 | F-MANIA-014 | MANIA | Q5 mania 专属模组与双舞台能力做不做 |
| 27 | F-MANIA-015 | MANIA | Q5 mania 专属模组与双舞台能力做不做 |
| 28 | F-MANIA-016 | MANIA | Q5 mania 专属模组与双舞台能力做不做 |
| 29 | F-MANIA-017 | MANIA | Q5 mania 专属模组与双舞台能力做不做 |
| 30 | F-MANIA-018 | MANIA | Q5 mania 专属模组与双舞台能力做不做 |
| 31 | F-MANIA-022 | MANIA | Q5 mania 专属模组与双舞台能力做不做 |
| 32 | F-MANIA-023 | MANIA | Q17 挑战类与输入限制类 mod 做不做 |
| 33 | F-MANIA-025 | MANIA | Q5 mania 专属模组与双舞台能力做不做 |
| 34 | F-MANIA-026 | MANIA | Q5 mania 专属模组与双舞台能力做不做 |
| 35 | F-MANIA-027 | MANIA | Q5 mania 专属模组与双舞台能力做不做 |
| 36 | F-MANIA-028 | MANIA | Q35 录制 / 展示向功能做不做 |
| 37 | F-MANIA-033 | MANIA | Q2 导入 .osk 的生效深度到哪一层 |
| 38 | F-MANIA-034 | MANIA | Q2 导入 .osk 的生效深度到哪一层 |
| 39 | F-MANIA-035 | MANIA | Q2 导入 .osk 的生效深度到哪一层 |
| 40 | F-MANIA-036 | MANIA | Q20 读谱辅助与时值染色做不做 |
| 41 | F-MANIA-037 | MANIA | Q1 触屏 / 手柄 / 触控笔要不要进目标平台 |
| 42 | F-MANIA-038 | MANIA | Q22 选歌页的浏览 / 搜索 / 快捷操作细节 |
| 43 | R-MANIA-001 | MANIA | Q19 归档自创的功能性反馈增强留不留 |
| 44 | R-MANIA-002 | MANIA | Q19 归档自创的功能性反馈增强留不留 |
| 46 | F-MODS-005 | MODS | 降级（Notes 已决定） |
| 47 | F-MODS-020 | MODS | 降级（Notes 已决定） |
| 48 | F-MODS-021 | MODS | Q30 mod 预设要不要做 |
| 49 | F-MODS-022 | MODS | Q6 要不要做 Classic / stable 旧版兼容层 |
| 50 | F-MODS-023 | MODS | Q6 要不要做 Classic / stable 旧版兼容层 |
| 51 | F-MODS-024 | MODS | Q17 挑战类与输入限制类 mod 做不做 |
| 52 | F-MODS-025 | MODS | Q18 变速类 mod 的深度 |
| 53 | F-MODS-026 | MODS | Q18 变速类 mod 的深度 |
| 54 | F-MODS-027 | MODS | Q18 变速类 mod 的深度 |
| 55 | F-MODS-028 | MODS | Q17 挑战类与输入限制类 mod 做不做 |
| 56 | F-MODS-029 | MODS | Q17 挑战类与输入限制类 mod 做不做 |
| 57 | F-MODS-030 | MODS | Q17 挑战类与输入限制类 mod 做不做 |
| 58 | F-MODS-031 | MODS | Q17 挑战类与输入限制类 mod 做不做 |
| 59 | F-MODS-032 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 60 | F-MODS-033 | MODS | Q20 读谱辅助与时值染色做不做 |
| 61 | F-MODS-034 | MODS | Q1 触屏 / 手柄 / 触控笔要不要进目标平台 |
| 62 | F-MODS-035 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 63 | F-MODS-036 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 64 | F-MODS-037 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 65 | F-MODS-038 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 66 | F-MODS-039 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 67 | F-MODS-040 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 68 | F-MODS-041 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 69 | F-MODS-042 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 70 | F-MODS-043 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 71 | F-MODS-044 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 72 | F-MODS-045 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 73 | F-MODS-046 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 74 | F-MODS-047 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 75 | F-MODS-048 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 76 | F-MODS-049 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 77 | F-MODS-050 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 78 | F-MODS-051 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 79 | F-MODS-052 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 80 | F-MODS-053 | MODS | Q3 核心集之外的模式专属 mod 补不补 |
| 81 | F-MODS-054 | MODS | Q5 mania 专属模组与双舞台能力做不做 |
| 83 | (无 id) | MODS | 空记录（输入缺字段） |
| 84 | (无 id) | MODS | 空记录（输入缺字段） |
| 85 | F-IMPORT-005 | IMPORT | Q23 谱面库的管理粒度 |
| 86 | F-IMPORT-006 | IMPORT | Q13 本地库要不要做成开放的文件通道 |
| 87 | F-IMPORT-007 | IMPORT | Q13 本地库要不要做成开放的文件通道 |
| 89 | F-IMPORT-011 | IMPORT | Q23 谱面库的管理粒度 |
| 90 | F-IMPORT-012 | IMPORT | 路由到其他票 |
| 91 | F-IMPORT-024 | IMPORT | Q22 选歌页的浏览 / 搜索 / 快捷操作细节 |
| 92 | F-IMPORT-029 | IMPORT | Q22 选歌页的浏览 / 搜索 / 快捷操作细节 |
| 93 | F-IMPORT-031 | IMPORT | Q1 触屏 / 手柄 / 触控笔要不要进目标平台 |
| 94 | R-IMPORT-001 | IMPORT | Q8 归档自创的观感元素与内置外观方向怎么处置 |
| 95 | R-IMPORT-002 | IMPORT | 路由到其他票 |
| 96 | R-IMPORT-003 | IMPORT | Q22 选歌页的浏览 / 搜索 / 快捷操作细节 |
| 97 | F-SCORING-002 | SCORING | 降级（Notes 已决定） |
| 98 | F-SCORING-010 | SCORING | Q31 结算页的呈现细节 |
| 99 | F-SCORING-011 | SCORING | Q31 结算页的呈现细节 |
| 100 | F-SCORING-013 | SCORING | Q6 要不要做 Classic / stable 旧版兼容层 |
| 101 | F-SCORING-023 | SCORING | Q27 结算页要不要补统计图表 |
| 102 | F-SCORING-024 | SCORING | Q27 结算页要不要补统计图表 |
| 103 | F-SCORING-028 | SCORING | Q31 结算页的呈现细节 |
| 104 | F-REPLAY-011 | REPLAY | Q12 回放先要不要携带 mods，观看控制面做到哪一档 |
| 105 | F-REPLAY-012 | REPLAY | Q12 回放先要不要携带 mods，观看控制面做到哪一档 |
| 106 | F-REPLAY-013 | REPLAY | Q12 回放先要不要携带 mods，观看控制面做到哪一档 |
| 107 | F-REPLAY-014 | REPLAY | Q12 回放先要不要携带 mods，观看控制面做到哪一档 |
| 108 | F-REPLAY-015 | REPLAY | Q12 回放先要不要携带 mods，观看控制面做到哪一档 |
| 109 | F-REPLAY-016 | REPLAY | Q24 osu! 回放分析叠加层做不做 |
| 110 | F-REPLAY-017 | REPLAY | Q24 osu! 回放分析叠加层做不做 |
| 111 | F-REPLAY-018 | REPLAY | Q12 回放先要不要携带 mods，观看控制面做到哪一档 |
| 112 | F-REPLAY-019 | REPLAY | Q13 本地库要不要做成开放的文件通道 |
| 113 | F-REPLAY-020 | REPLAY | Q13 本地库要不要做成开放的文件通道 |
| 114 | R-REPLAY-001 | REPLAY | Q12 回放先要不要携带 mods，观看控制面做到哪一档 |
| 115 | F-SKIN-008 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 116 | F-SKIN-009 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 117 | F-SKIN-010 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 118 | F-SKIN-011 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 119 | F-SKIN-012 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 120 | F-SKIN-013 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 121 | F-SKIN-014 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 122 | F-SKIN-015 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 123 | F-SKIN-016 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 124 | F-SKIN-017 | SKIN | Q34 游玩内的信息读数与本地诊断工具 |
| 125 | F-SKIN-018 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 126 | F-SKIN-019 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 127 | F-SKIN-020 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 128 | F-SKIN-021 | SKIN | Q2 导入 .osk 的生效深度到哪一层 |
| 129 | F-SKIN-022 | SKIN | Q7 谱面自带素材能不能覆盖玩家皮肤 |
| 130 | F-SKIN-023 | SKIN | Q7 谱面自带素材能不能覆盖玩家皮肤 |
| 131 | F-SKIN-024 | SKIN | 范围裁定（编辑器边界） |
| 132 | F-SKIN-025 | SKIN | 范围裁定（编辑器边界） |
| 133 | F-SKIN-026 | SKIN | 范围裁定（编辑器边界） |
| 134 | F-SKIN-027 | SKIN | Q13 本地库要不要做成开放的文件通道 |
| 135 | F-SKIN-028 | SKIN | Q15 改键系统的范围 |
| 136 | F-SKIN-029 | SKIN | Q8 归档自创的观感元素与内置外观方向怎么处置 |
| 137 | F-SKIN-031 | SKIN | Q28 kiai 段落用什么视觉表现 |
| 138 | F-SET-017 | SETTINGS | Q37 桌面客户端遗留的系统级设置怎么处理 |
| 139 | F-SET-018 | SETTINGS | Q16 音量与音色随场景变化要做哪些 |
| 140 | F-SET-019 | SETTINGS | Q9 音频延迟校准要用哪一套（或哪几套） |
| 141 | F-SET-020 | SETTINGS | Q7 谱面自带素材能不能覆盖玩家皮肤 |
| 142 | F-SET-021 | SETTINGS | Q6 要不要做 Classic / stable 旧版兼容层 |
| 143 | F-SET-022 | SETTINGS | Q14 主菜单与开场向官方结构收拢到什么程度 |
| 144 | F-SET-023 | SETTINGS | 路由到其他票 |
| 145 | F-SET-024 | SETTINGS | Q15 改键系统的范围 |
| 146 | F-SET-025 | SETTINGS | Q1 触屏 / 手柄 / 触控笔要不要进目标平台 |
| 147 | F-SET-026 | SETTINGS | Q1 触屏 / 手柄 / 触控笔要不要进目标平台 |
| 148 | F-SET-027 | SETTINGS | Q37 桌面客户端遗留的系统级设置怎么处理 |
| 149 | F-SET-028 | SETTINGS | Q34 游玩内的信息读数与本地诊断工具 |
| 150 | F-SET-029 | SETTINGS | Q30 mod 预设要不要做 |
| 151 | F-SET-030 | SETTINGS | Q36 首次运行引导与官方外链怎么处理 |
| 152 | F-SET-031 | SETTINGS | Q29 界面要不要支持多语言 |
| 153 | F-SET-032 | SETTINGS | Q22 选歌页的浏览 / 搜索 / 快捷操作细节 |
| 154 | F-SET-033 | SETTINGS | Q24 osu! 回放分析叠加层做不做 |
| 155 | F-SET-034 | SETTINGS | Q21 taiko 的反馈与设置缺口补不补 |
| 156 | F-SET-035 | SETTINGS | Q20 读谱辅助与时值染色做不做 |
| 157 | R-SET-001 | SETTINGS | Q9 音频延迟校准要用哪一套（或哪几套） |
| 158 | R-SET-002 | SETTINGS | Q9 音频延迟校准要用哪一套（或哪几套） |
| 159 | F-AUDIO-011 | AUDIO | Q7 谱面自带素材能不能覆盖玩家皮肤 |
| 160 | F-AUDIO-012 | AUDIO | Q7 谱面自带素材能不能覆盖玩家皮肤 |
| 161 | F-AUDIO-013 | AUDIO | Q7 谱面自带素材能不能覆盖玩家皮肤 |
| 162 | F-AUDIO-014 | AUDIO | Q11 打击音系统的深度做到哪一档 |
| 163 | F-AUDIO-015 | AUDIO | Q11 打击音系统的深度做到哪一档 |
| 164 | F-AUDIO-016 | AUDIO | Q11 打击音系统的深度做到哪一档 |
| 165 | F-AUDIO-017 | AUDIO | Q11 打击音系统的深度做到哪一档 |
| 166 | F-AUDIO-018 | AUDIO | Q11 打击音系统的深度做到哪一档 |
| 167 | F-AUDIO-019 | AUDIO | Q11 打击音系统的深度做到哪一档 |
| 168 | F-AUDIO-020 | AUDIO | Q16 音量与音色随场景变化要做哪些 |
| 169 | F-AUDIO-021 | AUDIO | Q16 音量与音色随场景变化要做哪些 |
| 170 | F-AUDIO-023 | AUDIO | Q9 音频延迟校准要用哪一套（或哪几套） |
| 171 | F-AUDIO-024 | AUDIO | Q9 音频延迟校准要用哪一套（或哪几套） |
| 172 | F-AUDIO-025 | AUDIO | Q9 音频延迟校准要用哪一套（或哪几套） |
| 173 | F-AUDIO-026 | AUDIO | Q9 音频延迟校准要用哪一套（或哪几套） |
| 174 | F-SHELL-002 | SHELL | Q14 主菜单与开场向官方结构收拢到什么程度 |
| 175 | F-SHELL-003 | SHELL | Q14 主菜单与开场向官方结构收拢到什么程度 |
| 176 | F-SHELL-004 | SHELL | Q14 主菜单与开场向官方结构收拢到什么程度 |
| 177 | F-SHELL-005 | SHELL | Q14 主菜单与开场向官方结构收拢到什么程度 |
| 178 | F-SHELL-008 | SHELL | Q26 全局工具栏与点唱机要不要跨屏统一 |
| 179 | F-SHELL-009 | SHELL | Q26 全局工具栏与点唱机要不要跨屏统一 |
| 180 | F-SHELL-010 | SHELL | Q25 通知与错误反馈要不要有统一去处 |
| 181 | F-SHELL-011 | SHELL | Q25 通知与错误反馈要不要有统一去处 |
| 182 | F-SHELL-012 | SHELL | Q32 防误操作与安全提示做哪几处 |
| 183 | F-SHELL-018 | SHELL | Q15 改键系统的范围 |
| 184 | F-SHELL-019 | SHELL | Q16 音量与音色随场景变化要做哪些 |
| 185 | F-SHELL-020 | SHELL | Q16 音量与音色随场景变化要做哪些 |
| 186 | F-SHELL-021 | SHELL | Q36 首次运行引导与官方外链怎么处理 |
| 187 | F-SHELL-022 | SHELL | Q25 通知与错误反馈要不要有统一去处 |
| 188 | F-SBVC-007 | SBVC | Q10 故事板支持要做到哪一档 |
| 189 | F-SBVC-008 | SBVC | Q10 故事板支持要做到哪一档 |
| 190 | F-SBVC-009 | SBVC | Q10 故事板支持要做到哪一档 |
| 191 | F-SBVC-010 | SBVC | Q10 故事板支持要做到哪一档 |
| 192 | F-SBVC-011 | SBVC | Q10 故事板支持要做到哪一档 |
| 193 | F-SBVC-012 | SBVC | Q10 故事板支持要做到哪一档 |
| 194 | F-SBVC-013 | SBVC | Q10 故事板支持要做到哪一档 |
| 195 | F-SBVC-014 | SBVC | Q10 故事板支持要做到哪一档 |
| 196 | F-SBVC-015 | SBVC | Q32 防误操作与安全提示做哪几处 |
| 197 | F-SBVC-022 | SBVC | Q4 跨模式转谱（converts）要不要做 |
| 198 | F-SBVC-023 | SBVC | Q4 跨模式转谱（converts）要不要做 |
| 199 | F-SBVC-024 | SBVC | 路由到其他票 |
| 200 | R-SBVC-001 | SBVC | Q8 归档自创的观感元素与内置外观方向怎么处置 |
| 201 | R-SHELL-001 | REVERSE | Q8 归档自创的观感元素与内置外观方向怎么处置 |
| 202 | R-MENU-001 | REVERSE | Q14 主菜单与开场向官方结构收拢到什么程度 |
| 203 | R-SONGSELECT-001 | REVERSE | Q8 归档自创的观感元素与内置外观方向怎么处置 |
| 204 | R-TRANSITION-001 | REVERSE | Q8 归档自创的观感元素与内置外观方向怎么处置 |
| 205 | R-GAMEPLAY-001 | REVERSE | Q8 归档自创的观感元素与内置外观方向怎么处置 |
| 206 | R-GAMEPLAY-002 | REVERSE | Q8 归档自创的观感元素与内置外观方向怎么处置 |
| 207 | R-GAMEPLAY-004 | REVERSE | Q28 kiai 段落用什么视觉表现 |
| 208 | R-MANIA-001 | REVERSE | Q19 归档自创的功能性反馈增强留不留 |
| 209 | R-MANIA-002 | REVERSE | Q8 归档自创的观感元素与内置外观方向怎么处置 |
| 210 | R-MANIA-004 | REVERSE | Q19 归档自创的功能性反馈增强留不留 |
| 211 | R-TOOLS-001 | REVERSE | Q34 游玩内的信息读数与本地诊断工具 |

## 补录说明（Q38–Q40 的来历）

生成本表时，输入 `decisions.json` 里有 5 条记录字段为空——合并 agent 照实报告了这一点，没有粉饰。
根因是**提取脚本的 bug**，不是盘点 agent 的问题：`05-inventory-osu-standard` 与 `09-inventory-mods`
两份产出把 `reverseFindings` 写成了 `summary` / `evidence` 字段，而提取脚本读的是 `name` / `whatItDoes`，
于是取到空值。**内容从未丢失**，一直在那两个 JSON 里。事后逐条取回，去向如下：

| 内容 | 去向 |
|---|---|
| osu! 全屏 kiai 氛围光效是本项目自创 | 归 **Q28**（不是 Q8——Q8 的 backing 9 条里没有 `F-OSTD-011` / `R-GAMEPLAY-004`，那两条正是 Q28 的 backing；Q8 管的是相近但不同的菜单侧翼光 `R-GAMEPLAY-001`）。**Q28 已裁定 (a)**：用官方既有元素泛光，两处自创洗光不做。 |
| 光标/拖尾 port 自 stable legacy 而非 lazer 现代默认 | → **Q38** |
| mania 1K–10K 键位 mod 对原生谱面生效与否 | → **Q39** |
| taiko 与 mania 的 Constant Speed 共用 acronym `"CS"` | → **Q40** |
| 官方对滑条 tick 与 repeat 的计分/掉血档位**不做区分**（同为 `LargeTickHit`），归档却给了 `smallTickHit` +0.015 与 `largeTickHit` +0.02 两档 | **不立题，降级为数值 parity 事实**：`map.md` `## Notes` 第 1 条已定数值 parity 算数（不是 Q1——Q1 是触屏题），照官方即可，无可决策之处。重建时按 `SliderTickJudgement.cs` / `SliderEndCircle.cs` 的 `MaxResult` 统一为 `LargeTickHit`。 |

另一处照实记录：`R-MANIA-001` / `R-MANIA-002` 这两个 id 在 `08-inventory-mania.json` 的
`reverseFindings` 与 `18-inventory-reverse.json` 的 `features` 里**各出现一次**，其中 `R-MANIA-002`
两处内容不同（长条呼吸高光 vs mania 双色调配色）。合并 agent 因此改用记录序号而非 id 核账。
这是十四个 agent 隔离作业、各自独立编号的必然结果，不影响覆盖完整性。
