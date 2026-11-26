# 25 号票备料：屏幕与组件底账

Type: prep（AFK 预备材料，非答案）
For: [issues/25-first-batch-components-and-comp-order.md](../issues/25-first-batch-components-and-comp-order.md)

本文件**不裁定**票面四问，只把「有哪些屏、有哪些组件」这份底账做出来，供所有者面对可勾选清单而非白纸。
所有「要不要有」均引用 [decision-sheet.md](../decision-sheet.md) 的 `- **裁定**：` 原文或官方参照树路径；
查不到出处的一律写「未核实」，不推测。**不设计任何视觉内容**——不定颜色、不定间距、不画稿。

---

## 一、屏幕清单

| 屏幕 | 官方对应（`b11b274d`） | 要不要有 / 依据 | 备注 |
| --- | --- | --- | --- |
| 主菜单 MainMenu | `osu.Game/Screens/Menu/MainMenu.cs` + `ButtonSystem`/`IntroScreen`/`OsuLogo` | **要**。Q14 裁定：「主菜单整体向官方结构收拢，含 logo 频谱环与 kiai 装饰；归档自创的导航方向不保留」 | 唯一允许顶层 static import 的三个屏幕之一（CLAUDE.md「App.svelte 的屏幕组件」条）。启动 Intro **只做一种**（Q14）。 |
| 加载 / 游玩前设置 LoadingScreen | `osu.Game/Screens/Play/PlayerLoader.cs` | **要**。CLAUDE.md 明确 LoadingScreen 是必须存在的顶层 static import 屏幕之一（"必须瞬时出现"）；内容由 Q16（背景 dim/blur、扫频过渡）与 Q12/Q9（游玩前设置面板分组）填充 | 官方面板组成 = VisualSettings + AudioSettings + InputSettings（无 PlaybackSettings、无横幅，那两者是回放观看专属，见 Q12 裁定）。`AudioSettings` 里的 `BeatmapOffsetControl`（谱面级偏移）**不做**——Q9 裁定「谱面级偏移覆盖不做」，本项目该面板要去掉这一项。 |
| 过渡 GameplayTransition | 无直接官方类名对应（官方是 `PlayerLoader` 内部状态，非独立屏） | **要**。CLAUDE.md：GameplayTransition 是三个必须顶层 static import 的屏幕之一（"必须瞬时出现") | 归档 `durationMs=3300` 与官方 `PlayerLoader.PlayerPushDelay=1800+3×500` 数值巧合相等但推导关系未证实（`research/20-round2-facts.md` §F）；本轮不作为视觉依据来源，具体停留时长交设计/实现阶段另定。 |
| 选歌 SongSelect | `osu.Game/Screens/Select/SongSelect.cs` + `SoloSongSelect.cs` | **要**。Q22 裁定「六件事全按官方」；Q4 裁定「不做转谱」简化了谱面库模型；Q23 裁定库管理粒度 | 票面自己举例的「一屏全部件」候选（set-card + diff-row + 详情区）。 |
| 游玩 Player（四模式） | `osu.Game/Screens/Play/Player.cs` + `HUDOverlay` | **要**，核心屏 | 四模式共用同一套 `ModeRuleset` 接口（CLAUDE.md「四条接缝」）。 |
| 游玩 · 观看回放 ReplayPlayer | `osu.Game/Screens/Play/ReplayPlayer.cs` + `ReplayPlayerLoader.cs` | **要**。Q12 裁定「回放携带 mods 必做 + 观看控制面按官方补齐」；Q24 裁定「osu! 回放分析叠层做」 | 与实况 Player 是**同一套渲染/判定实现的变体**，不是从零另起的屏幕；差异集中在观看控制面（倍速/逐帧/±1s±10s/独立暂停/信息横幅）与 osu! 专属的回放分析叠层。 |
| 结算 Results | `osu.Game/Screens/Ranking/ResultsScreen.cs`（`SoloResultsScreen`） | **要**。Q27 裁定「两块统计图表都做」（pp 分项对比图 + osu! 命中位置热力图） | pp 分项图是官方 catch 结算面板**唯一**内容（Q27 原文）。 |
| 设置 Settings | `osu.Game/Overlays/Settings/*`（官方是 overlay，本项目按 CLAUDE.md 现状是独立屏幕） | **要**，且内容显著扩容 | 新增分区来源：Q9（音频校准）、Q15（改键，含全局快捷键重绑）、Q29（语言）、Q2/Q7（皮肤/谱面素材开关）、Q16（音量/OSD 相关设置）、Q10（故事板设置）、Q20（读谱辅助设置）、Q24（回放分析开关）。 |
| 音频延迟校准向导 | 无独立官方屏幕对应（官方是被动统计+建议值，无强制向导 UI） | **要**，但形状是归档的敲击向导为主。Q9 裁定「节拍器向导为主 + 官方历史统计为辅」 | 是 Settings 内的子流程还是独立弹层，未核实——归档现状 `OffsetWizard.svelte` 是一个可复用组件而非顶层屏幕，本票不代为定形状。 |
| 全局工具栏 Toolbar（壳层） | `osu.Game/Overlays/Toolbar/Toolbar.cs` | **要**。Q26 裁定「做跨屏共享的全局工具栏，点唱机挂在它上面」 | 不是「一屏」而是跨屏挂载的壳层组件，因票面第 1 问明确把「跨屏共用基础件」与「一屏专属件」对立，此处单独列出以标注其跨屏性质。 |
| 点唱机 / 播放列表 | `osu.Game/Overlays/Music/*`（`NowPlayingOverlay`/`PlaylistOverlay`） | **要**，挂在 Toolbar 上。Q26 裁定原文同上 | |
| 通知通道 | `osu.Game/Overlays/Notifications/*` 的削减版 | **要**统一通道，**不要**历史中心。Q25 裁定「做统一通知通道，不做通知历史中心」 | 官方的 `NotificationOverlay` 本身就是历史列表形态，本项目**不照抄**这部分结构，只取「进度通知 + 错误提示」的 toast/条形展示。 |
| mod 选择面板 | `osu.Game/Overlays/Mods/ModSelectOverlay.cs` 及族 | **要**，挂在 SongSelect 的 Footer 与 Gameplay 前置流程之间 | 由 Q3（核心集范围）、Q5（mania 专属）、Q17（挑战/输入限制类）、Q18（变速类）共同决定面板最终收录哪些 mod；Q22 裁定面板呼出快捷键风格与搜索框默认展开都做成设置。 |

**明确排除 / 未核实的屏幕**：

- 触屏专属版式（Q1 裁定「不做」，本期不进）。
- 编辑器（地图 Notes 已裁定 out of scope，`src/editor/` 已被删除，CLAUDE.md「文档与代码的漂移」一节确认）。
- 联机大厅 / 聊天 / 排行榜 / 每日挑战 / 账号 / 新闻 / 更新日志等官方 Overlay 分类（`OnlinePlay`/`Chat`/`Dashboard`/`Login`/`AccountCreation`/`News`/`Changelog`/`Rankings`）——项目定位「无后端、无账号、无联机」（CLAUDE.md 项目定位），未见任何裁定推翻这点，故不列入清单。
- **本地成绩浏览面**：`21-walk-decisions-medium.md` 的"对其他票的影响"一节提到 04 号票"该票第一条 bullet 收窄为「本地成绩的浏览面要不要做」"——**该问题本身尚未裁定**（04 号票仍开放），本票不代拍板，暂不列入屏幕清单正表，仅在此处标注为待定项。

---

## 二、组件清单

### 跨屏共用的基础件

| 组件 | 出现在哪几屏 | 官方对应 | 由哪条裁定引入/保留 | 跨屏共用 | 复杂度 |
| --- | --- | --- | --- | --- | --- |
| 按钮（主/次/危险三态） | 几乎全部 | `SettingsButton`/`PopupDialogButton`族/`DangerousActionDialog` | 结构性必需，未见专门裁定否决 | 是 | 低 |
| 面板/卡片容器 | SongSelect、Settings、结算、通知 | `Panel.cs`（Select 基类） | 结构性必需 | 是 | 低 |
| 列表行 | Settings 分区项、通知列表、mod 面板 | `SettingsItem`/`Notification.cs` | 结构性必需 | 是 | 低 |
| 标签页 TabControl | SongSelect 排序/分组、mod 面板 ruleset 切换 | `OverlayRulesetSelector`/`OverlayTabControl` | 结构性必需 | 是 | 低 |
| 确认对话框 | SongSelect（删除谱面/成绩）、Settings（批量删除/放弃更改） | `ConfirmDialog`/`DeletionDialog`/`PopupDialog` | Q23（重导入/软隐藏需要确认交互） | 是 | 低 |
| 危险操作对话框 | 同上，破坏性动作专用变体 | `DangerousActionDialog`/`PopupDialogDangerousButton` | 同上 | 是 | 低 |
| 提示条 / OSD Toast | 全站（音量、设置变更、变速切换） | `OSD/Toast.cs`/`TrackedSettingToast`/`SpeedChangeToast` | Q16 裁定「设置变更 OSD 做」，官方常量已在手（淡入 500ms/停留 500ms/淡出 1500ms） | 是 | 中（三段式：标题/数值/快捷键提示） |
| 通知条目 | 全站（导入进度、存储异常） | `ProgressNotification`/`SimpleErrorNotification`削减版 | Q25 裁定「做统一通知通道」 | 是 | 中 |
| 滑块 Slider | Settings（音量/变速/回放倍速）、SongSelect（星级筛选） | `SettingsSlider`/`MultiplierSettingsSlider` | 结构性必需 + Q22（星级滑块 `IsDefault` 语义）+ Q12（回放倍速 0.05x–2x） | 是 | 低 |
| 开关 Checkbox/Toggle | Settings 各分区 | `SettingsCheckbox` | 结构性必需 | 是 | 低 |
| 下拉 Dropdown | Settings（皮肤/语言选择）、SongSelect（收藏分组） | `SettingsDropdown`/`FormDropdown` | Q29（语言下拉）、Q8（皮肤切换 UI，`SkinSection` 的 `FormDropdown<Live<SkinInfo>>`） | 是 | 低 |
| 输入框 TextBox | SongSelect 搜索、Settings 部分数值项 | `OutlinedTextBox`/`SettingsTextBox` | 结构性必需 | 是 | 低 |
| 侧栏导航 Sidebar | Settings 分区导航 | `SettingsSidebar`/`SidebarButton` | 结构性必需 | 是 | 低 |
| 全局工具栏 Toolbar | 除 Gameplay 全屏演出外的几乎所有屏 | `Toolbar.cs` | Q26 裁定 | 是 | 中 |
| 点唱机浮层 | 挂在 Toolbar 上，可从任意屏唤出 | `NowPlayingOverlay`/`PlaylistOverlay` | Q26 裁定 | 是 | 中 |
| 改键行 KeyBindingRow | Settings 输入分区（游玩动作 + 全局快捷键两组） | `KeyBindingRow.cs`/`GlobalKeyBindingsSubsection` | Q15 裁定「一动作多键做（编译期固定槽位）+ 全局快捷键全部可重绑」 | 是（多个改键分区复用同一行组件） | 中（要表达多槽位 + 冲突提示） |
| 游玩前设置面板组（Visual/Audio/Input 三组） | LoadingScreen、回放观看 | `PlayerSettings/VisualSettings.cs`/`AudioSettings.cs`/`InputSettings.cs` | Q12 裁定面板组成；Q9 裁定需去掉 `BeatmapOffsetControl` | 是（两屏复用，非全站） | 中 |
| mod chip / mod 展示条 | SongSelect Footer、Gameplay HUD | `ModDisplay.cs`/`SkinnableModDisplay.cs` | 由 Q3/Q5/Q17/Q18/Q39 共同决定内容，组件本身结构性必需 | 是 | 低 |

### 屏幕专属件

| 组件 | 出现在哪几屏 | 官方对应 | 由哪条裁定引入/保留 | 复杂度 |
| --- | --- | --- | --- | --- |
| 圆形按钮扇形菜单 | MainMenu | `ButtonSystem.cs`/`ButtonArea.cs`/`MainMenuButton.cs` | Q14 裁定「版式照官方」 | 中 |
| logo 频谱环 | MainMenu、SongSelect（官方两屏共用同一 logo 挂件） | `LogoVisualisation`/`MenuLogoVisualisation` | Q14 裁定，常量已在手：`bars_per_visualiser=200`/`visualiser_rounds=5`/`bar_length=600`/`decay_per_millisecond=0.0024f` | 高（振幅驱动的实时绘制） |
| kiai 侧闪光 + 星幕喷泉 | MainMenu | `MenuSideFlashes`/`KiaiMenuFountains`/`StarFountain` | Q14 裁定；受 `StarFountains` 设置门控（默认 true） | 中 |
| 曲名跑马灯 | MainMenu | `SongTicker.cs`/`MarqueeContainer.cs` | Q14 裁定「版式照官方」隐含（官方结构组成部分），未见单独裁定文字，标注**未核实是否必做** | 低 |
| 启动 Intro（仅一种） | MainMenu 首次进入 | `IntroScreen.cs`（官方多种如 `IntroCircles`/`IntroTriangles`/`IntroWelcome`，本项目只选一种） | Q14 裁定「启动 Intro 只做一种、不做多风格」 | 中 |
| set-card（谱面集卡片） | SongSelect | `PanelBeatmapSet.cs` | Q22 裁定 | 中 |
| diff-row（难度行） | SongSelect | `PanelBeatmap.cs` | Q22 裁定 | 低 |
| 筛选控件（含星级滑块/keys=N/通用搜索键） | SongSelect | `FilterControl.cs`/`FilterQueryParser.cs` | Q22 裁定「keys=N 与通用搜索键全做」 | 中 |
| 谱面详情区 | SongSelect | `BeatmapDetailsArea`/`BeatmapMetadataWedge`/`BeatmapTitleWedge` | Q22 裁定「六件事全按官方」范围内 | 高（多个子面板：难度统计、标签、评分分布——**本项目无在线评分/标签数据源，需要确认是否降级**，未核实降级方案） |
| 底部功能条（mods/random/options） | SongSelect | `FooterButtonMods`/`FooterButtonRandom`/`FooterButtonOptions` | Q22 裁定（随机算法、Ctrl+Enter Autoplay 开局） | 中 |
| 收藏 / 分组下拉 | SongSelect | `CollectionDropdown.cs` | 未见专门裁定否决，结构性存在于官方选歌页；**未核实**本项目是否需要收藏分组（无在线同步场景下的必要性存疑） | 低 |
| 判定误差条 | Gameplay HUD | `HitErrorMeters/BarHitErrorMeter.cs`（Argon 默认双份） | 官方内置外观清单确认（`research/20-round2-facts.md` §G） | 中 |
| 血条 | Gameplay HUD | `ArgonHealthDisplay.cs` + `ArgonHealthDisplayParts/*` | §G 确认 | 中 |
| 连击数 | Gameplay HUD | `ArgonComboCounter.cs` | §G 确认；Q19 裁定其呼吸动效范围（mania 判定线呼吸移除，但连击数本身的 pop/miss 闪红效果官方存在，见 `research/20-round2-facts.md` §F「pop 效果在连击数上」） | 中 |
| 分数 / 准确度 / pp 计数 | Gameplay HUD | `ArgonScoreCounter.cs`/`ArgonAccuracyCounter.cs`/`ArgonPerformancePointsCounter.cs` | §G 确认 | 低 |
| 按键计数 | Gameplay HUD | `ArgonKeyCounterDisplay.cs` | §G 确认 | 低 |
| 游玩内进度条 | Gameplay HUD | `ArgonSongProgress.cs`/`ArgonSongProgressBar.cs`/`ArgonSongProgressGraph.cs` | §G 确认 | 中 |
| mod 展示条（游玩内） | Gameplay HUD | 见跨屏基础件表 | 同上 | 低 |
| Break 覆盖层 | Gameplay | `BreakOverlay.cs`/`BreakInfo.cs`/`BreakArrows.cs` | 结构性必需，未见专门否决裁定 | 中 |
| Pause / Fail / Skip / Resume overlay | Gameplay | `PauseOverlay.cs`/`FailOverlay.cs`/`SkipOverlay.cs`/`ResumeOverlay.cs`/`GameplayMenuOverlay.cs` | 结构性必需 | 中 |
| playfield 边框 | Gameplay（osu!） | `PlayfieldBorder`（`corner_length=0.05f`/`corner_thickness=2`） | Q20 裁定「三样全做」之一 | 低 |
| 时值染色 | Gameplay（mania + Synesthesia mod） | 官方 Timing-based Note Colouring / Synesthesia 共用配色 | Q20 裁定「时值染色做成可选设置」，**色板本身是设计系统的必须交付物** | 中 |
| mania 小节分隔线 | Gameplay（mania） | 官方小节线渲染 | Q20 裁定 | 低 |
| taiko 判定飘字 | Gameplay（taiko） | 官方 GREAT/OK/MISS 弹出文字 | Q21 裁定「做飘字判定反馈」 | 低 |
| taiko 命中特效（三态×是否 Strong×是否 kiai） | Gameplay（taiko） | `TaikoExplosionMiss/Ok/Great` + `KiaiHitExplosion` | Q19 裁定「照官方做」，触发条件与常量已在手 | 高（判定档位×大音符双击×kiai 三维叠加） |
| taiko 摇铃环形进度 | Gameplay（taiko） | Argon/Default 连续环形（`target_ring_scale=5f`） | Q19 裁定「取连续环形，不做数字倒计时」 | 中 |
| mania 长条按住高光 | Gameplay（mania） | Argon 呼吸叠加层 | Q19 裁定「保留，照官方做」 | 中 |
| mania 双舞台渲染 | Gameplay（mania，CS 11–18） | `ManiaBeatmapConverter` 双 Stage + `GridContainer` 并排 | Q5 裁定「双舞台渲染能力必做」 | 高 |
| catch HyperDash 配色元素 | Gameplay（catch） | `[CatchTheBeat]` 三个纯色键 | Q2 裁定（.osk 深度做满 (c)，catch HyperDash 配色属于该范围） | 低 |
| 回放播放控制条（倍速/逐帧/±1s±10s/独立暂停） | Gameplay·观看回放 | `PlayerSettings/PlaybackSettings.cs` | Q12 裁定「观看控制面按官方补齐」，常量已在手 | 中 |
| 「正在观看 X 演奏 Y」信息横幅 | Gameplay·观看回放 | `ReplayPlayer` 顶部滚动文本 | Q12 裁定 | 低 |
| 回放分析叠层（点击标记/逐帧标记/光标轨迹） | Gameplay·观看回放（仅 osu!） | `ClickMarker`/`FrameMarker`/`CursorPathContainer` | Q24 裁定，5 个可见性开关默认全关 | 高 |
| 结算总览面板（含 rank 徽章/准确度圆环） | Results | `ScorePanel.cs`/`Expanded/Accuracy/AccuracyCircle.cs`/`RankBadge.cs` | 结构性必需 | 高 |
| pp 分项对比图 | Results（四模式共用） | `Statistics/PerformanceBreakdownChart.cs` | Q27 裁定 | 中 |
| 命中位置热力图 | Results（仅 osu!） | `Statistics/AccuracyHeatmap`（33×33 网格） | Q27 裁定，要求 `HitEvent` 增加可空 `Position` 字段 | 高 |
| 结算重试 / 收藏按钮 | Results | `RetryButton.cs`/`FavouriteButton.cs` | **未核实**——`FavouriteButton` 依赖在线收藏概念，本项目无在线场景下是否需要「本地收藏」等价物待定 | 低 |
| 音频延迟校准向导（敲击 UI） | 校准向导 | 无直接官方对应（归档自创敲击向导形状） | Q9 裁定「保留归档的节拍器敲击向导作为主入口」 | 中 |
| 校准建议值一键采纳提示 | 校准向导 / 设置 | 官方历史统计给建议值机制（无独立 UI 组件，落点未定） | Q9 裁定「官方历史统计为辅，只给一键采纳」 | 低 |

**明确排除的组件**：Touch Device 相关虚拟操作层（Q1）、Classic 计分/判定切换开关（Q6）、`prefers-reduced-motion` 关闭项（Q8）、playfield 两侧斜切色带 / 得分数字 spin / 背景饱和度滤镜（Q8）、mania 判定线呼吸与自创全屏洗光（Q19/Q28）、通知历史中心（Q25）、Don-chan 吉祥物动画（Q21）。

---

## 三、两端的成本对照（票面第 1 问）

### 端 A：先推跨屏共用基础件

**第一批候选名单**（14 个，全部标记「低」复杂度）：按钮、面板容器、列表行、标签页、确认对话框、危险操作对话框、提示条 Toast、通知条目、滑块、开关、下拉、输入框、侧栏导航、mod chip。

- 优点：这批组件几乎是后续所有屏幕静态稿的地基，一次定型后不会因为「先做的那一屏推翻」而返工；且每个组件本身职责单一，出稿速度快，适合验证 token（色板/间距/圆角/动效）在最小单元上是否自洽。
- 缺点：所有者在面板里看到的是一批孤立控件（一个按钮、一个滑块……），**无法评判「整体感觉对不对」**——而票面原文明确所有者的价值正在于「在一个面板里一次看完成体系的东西」。基础件单独看几乎不带信息量（对比色/间距是否协调，只有拼进真实场景才看得出来）。

### 端 B：先推一屏的全部件（以 SongSelect 为例，票面自己的示例）

**第一批候选名单**（约 8–9 个，复杂度中到高）：set-card、diff-row、筛选控件、谱面详情区、底部功能条、mod chip、全局工具栏（顶部必然可见）、按钮与下拉等零件（被迫现造）。

- 优点：一次出稿即成体系，所有者能看到「一个真实屏幕长什么样」，最贴近票面「一次看完」的验收诉求；SongSelect 恰好是组件数量最多、最能体现基础件复用需求的一屏。
- 缺点：SongSelect 的专属件几乎全部依赖尚未定义的基础件（按钮、下拉、滑块、标签页、对话框）——若先做专属件，等于被迫现造一批「临时基础件」，一旦后续基础件批次的正式定义与这批临时版本不一致，**会产生返工**，而且返工范围会波及已经交付确认的这一整屏静态稿。此外 SongSelect 是四个候选首屏里复杂度最高的一个（谱面详情区含多个子面板），首批出稿量偏大，与票面「又不能大到出不来」的另一半要求冲突。

### 推荐

两端各有一个无法回避的短板：端 A 没有「一次看完」的整体感，端 B 有返工风险且量偏大。给一条折中但仍偏向端 A 的建议：**第一批优先做端 A 名单里最窄的一个子集**——按钮、面板容器、对话框（确认+危险两态）、提示条 Toast、滑块、下拉、输入框（约 7 个，全部低复杂度）——**并立刻用这批零件拼出一屏最简单的专属静态稿**（见下节候选排序的推荐：主菜单）作为「验收整体感」的载体。这样第一批面板里既有可复用的零件卡片，也有一张用这些零件搭出来的完整小屏，成本落在端 A 与端 B 之间但更贴近端 A 的返工安全性。**这不是发明第三端，而是端 A 子集 + 端 B 的最小可行screen 的组合**，仍需所有者在票面第 1 问里明确认领。

---

## 四、出稿顺序的候选排序（票面第 2 问）

### 候选 1：主菜单优先

理由：Q14 已经给出具体结构与常量（圆形按钮扇形菜单、logo 频谱环 `bars_per_visualiser=200` 等、kiai 侧闪光/星幕喷泉、仅一种 Intro），票面原文自己也说「Q14 这条答案定了，设计系统那一票的首屏静态稿才有起点」——是四个候选里唯一已经有官方结构与数值可直接对照验收的一屏。复杂度也最低（无列表、无表格、无多状态判定 UI）。

代价：主菜单专属件复用性最低（`ButtonSystem`/`OsuLogo`/`IntroScreen` 几乎不出现在其他屏），对后续屏幕的组件积累贡献小，出完这一屏后第二批仍要从头攒基础件。

### 候选 2：选歌页优先

理由：组件数量最多、最能体现「跨屏基础件」在真实场景里的观感（面板/卡片/列表行/标签页/滑块/下拉/对话框全部在此登场），一次出稿即可验证大部分基础件；也是票面自己举的例子。

代价：复杂度最高、依赖最多尚未定义的基础件（见上节端 B 的返工风险），且顶部工具栏（Q26）与 mod 面板样式在这一屏就必须先决，等于把好几张票的组件同时摊开。

### 候选 3：游玩 HUD 优先

理由：HUD 是四个模式共享的核心屏，且 Q11/Q19/Q20/Q27/Q28 等大量裁定的视觉落点都汇聚于此，一次静态稿能验证最多裁定项的实际观感（判定反馈、血条、连击、pp 分项、时值染色、taiko/mania 专属反馈）。

代价：HUD 强依赖具体游玩画面（物件/谱面背景）作为承载，很难像主菜单或选歌页那样脱离具体场景单独摆出「静态稿」；且首批就要覆盖四个模式的专属子件（taiko 摇铃、mania 判定线/双舞台等），范围天然比「一屏」更大，与票面「又不能大到出不来」冲突最明显。

### 推荐

**候选 1（主菜单优先）**。核心理由：Q14 是四个候选里唯一已经把结构和数值锁定到可直接核对的程度的一屏，复杂度最低、返工风险最小，适合作为「设计基调校准」的试出稿——先在一个简单场景里验证 token 的默认用法站不站得住，再把验证过的用法带进选歌页与 HUD 这两个更复杂、专属件更多的场景，比反过来（先啃最复杂的屏、再回头发现基调不对）风险低。

---

## 五、`design/` 目录结构的三个候选（票面第 4 问）

### 候选 1：按屏分目录

`design/main-menu/`、`design/song-select/`、`design/gameplay/`……每屏一个目录放该屏用到的组件预览。

- 优点：本地浏览顺序与实际出稿顺序（本票第四节）一一对应，符合「现在在做哪一屏」的心智。
- 缺点：跨屏共用的基础件（按钮/对话框/提示条等）归属哪个目录不明确——放进第一个用到它的屏目录里会显得随意，重复放多份又违背「组件只有一个真值来源」。

### 候选 2：按组件分目录

`design/button/`、`design/panel/`、`design/set-card/`……每个组件一个目录，不区分归属屏幕。

- 优点：每个组件路径唯一、不产生「先属于哪屏」的归属纠结，天然对应「组件库」而非「页面」的心智模型，与远端设计系统项目的定位（`PROJECT_TYPE_DESIGN_SYSTEM`）更贴合。
- 缺点：屏幕级的整屏拼装预览（例如「选歌页看起来是什么样」）没有天然容身之处，要么另建 `design/screens/` 破坏统一性，要么放弃整屏预览、只留零件预览。

### 候选 3：扁平 + `@dsCard group=` 分组

所有预览 HTML 平铺在 `design/` 下，用文件名前缀区分（如 `button.html`、`song-select-set-card.html`），分组信息完全交给每个文件首行的 `<!-- @dsCard group="…" -->`。

- 优点：与远端面板的分组机制完全对应，不会出现「本地目录」与「面板分组」两套彼此独立、可能不同步的分类体系；[design/README.md](../../design/README.md) 已经明确指出 `group` 承担了面板侧分组，目录结构「只服务本地可读性与 diff」；改一个组件的所属分组只需改文件首行一个字符串，不需要移动文件（对 `DesignSync` 工具「同一 `planId` 下 writes/deletes 可以是同一路径」的增量同步模型也更省事，见 README 的「怎么同步」一节）。
- 缺点：文件一多，扁平目录在文件管理器 / IDE 侧栏里不便浏览，需要良好的命名前缀规范弥补（例如统一 `<屏幕或分组>-<组件名>.html`）。

### 推荐

**候选 3（扁平 + `@dsCard group=`）**。README 已经把这条路走通并明确写出理由——远端分组与本地目录若各自一套，后来者要同时维护两份心智模型；而候选 1/2 都不可避免地引入第二套分类维度（按屏 vs 按组件），与远端已经存在的 `group` 分类产生潜在冲突或重复劳动。扁平结构把「信息该放哪个目录」这个判断成本降到零。

<!-- prep for: 第一批上面板的组件清单与逐屏静态稿的出稿顺序 -->
