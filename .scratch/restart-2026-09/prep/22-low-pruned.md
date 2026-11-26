# 22 号票开场剔除 — Q30–Q37、Q40 逐题去向表

输入：[issues/21-walk-decisions-medium.md](../issues/21-walk-decisions-medium.md) `## Answer`（Q9–Q29、Q38–Q39 裁定，
含已列出的「对其他票的影响」）、[issues/20-walk-decisions-high.md](../issues/20-walk-decisions-high.md) `## Answer`
（Q1–Q8 裁定）、[research/21-official-facts.md](../research/21-official-facts.md)/
[research/21-official-facts-2.md](../research/21-official-facts-2.md)（21 路调研 + 42 个核实镜头，含证伪）、
[research/20-round2-facts.md](../research/20-round2-facts.md)（Q1–Q8 事实底稿）、
[decision-sheet.md](../decision-sheet.md) Q30–Q37/Q40 原文与已追加的裁定行、[map.md](../map.md) Notes/Decisions so far，
以及参照树 `$OW_REF_ROOT/osu`（`pinned-b11b274d`，全程只读，用于核实两处「推荐需要复审」的具体实现成本）。

本票只做机械剔除/改写判断，**不代所有者拍板**。格式与严格程度沿用
[prep/21-medium-pruned.md](21-medium-pruned.md)。

## 逐题去向表

| 题号 | 原题一句话 | 去向 | 依据 | 若仍需问：改写后的问法与推荐 |
| --- | --- | --- | --- | --- |
| Q30 | mod 预设（保存常用组合/一键应用）要不要做 | 原样保留 | backing（F-MODS-021 decision-sheet.md:465、F-SET-029:567）与 Q1–Q29/Q38–Q39 全部已裁定 backing 逐 ID 核对零重叠；research 全文检索「预设/preset」零命中。**FYI（team-lead 预告的连带，核实为加固而非改判）**：Q17（5 个挑战/输入限制 mod）、Q18（变速不变调+动态变速）都已扩大或明确了 mod 面板的最终形状，面板选项变多、变复杂，这提高了「保存组合一键应用」的收益，但没有任何一条裁定文本触及「要不要做预设」本身——不构成剔除或改写理由，原推荐（做最小形态：保存/应用/删除，不做撤销删除）不受影响。 | — |
| Q31 | 结算页呈现细节：失败评级字母改官方 F / HD+FL 打出 SS·S 显银色 XH·SH / 总分要不要滚动揭晓动画 | 原样保留（附强关联说明） | backing（F-SCORING-010:515、F-SCORING-011:516、F-SCORING-028:520）与 Q27 的 backing（F-SCORING-023:518、F-SCORING-024:519）逐 ID 核对零重叠——Q27 答的是结算页要不要新增两块统计图表（pp 分项对比图、命中热力图），本题答的是评级字母/银色 rank/总分动画三件呈现细节，是结算页上完全不同的三个视觉面，Q27 的裁定文本未提及评级字母、XH/SH 或总分动画中的任何一条。**关联但不构成剔除**：Q27 已裁定「两块都做」且承认热力图需要给 `HitEvent` 加可空 `Position`（issue 21 `## Answer` 表 Q27 行），意味着结算页本身已经要接受一轮较大改造（新增两块图表 + 契约变更）；本题里最贵的一条（总分滚动揭晓动画）恰好也要求重写「DOM 文本从第一帧起就是终值」这条冻结测试契约（decision-sheet.md:285）。两票都在动同一张结算页与相邻的测试契约，适合排在同一实现窗口一并处理，但这是排期建议，不改变本题的分叉选项或推荐。 | — |
| Q32 | 防误操作：删除谱面/皮肤二次确认 / 恢复游玩前先点橙色光标 / 癫痫警告屏，三处做不做 | 原样保留 | backing（F-OSTD-027:421、F-SHELL-012:599、F-SBVC-015:613）与 Q1–Q29/Q38–Q39 全部已裁定 backing 零重叠；research 全文检索「癫痫/二次确认/误判命中/恢复游玩」零命中。**FYI（team-lead 预告的 Q13 连带，核实为加固而非改判）**：Q13 已定「本地库只做导入，导出与 `.osr` 导入全不做」（issue 21 `## Answer` 表 Q13 行）——删除后没有任何找回或重新导出的通道，这个事实只是让本题「删除谱面/皮肤前二次确认」这一条推荐的必要性论据更硬，不构成剔除或改写理由，三处推荐（都做）不受影响。 | — |
| Q33 | 官方游玩视觉细节：catch 果实按序号循环四种轮廓 / 漏接物件原地淡出旋转 vs 下落出屏 / 要不要补光标点击涟漪，三处要不要照官方做 | **原样保留（附「推荐需要复审」标记，未据此重判）** | backing（F-OSTD-014:419、F-CATCH-007:435、F-CATCH-019:437）与 Q1–Q29/Q38–Q39 全部已裁定 backing 零重叠，形式上不需要剔除。但核对时发现第三条分叉（光标点击涟漪）的推荐前提可能站不住，与前一批 Q14/Q20 同一形状——**参照树复核**（`pinned-b11b274d`）：官方确有 `CursorRippleVisualiser.cs`（`osu.Game.Rulesets.Osu/UI/Cursor/`），机制是一个容量 20 的 `DrawablePool<CursorRipple>`，按键按下时生成一枚 `RingPiece`，`ScaleTo(0.1f)→ScaleTo(1, 700, Easing.Out)` 同时 700ms 淡出；受设置 `OsuRulesetSetting.ShowCursorRipples` 门控，`OsuRulesetConfigManager.cs:23` 确认默认值 `false`（关闭）——decision-sheet.md 原文「官方默认关闭的光标点击涟漪」这句事实本身没错，但本题「光标涟漪不做，理由：明确的性能/工作量换观感增量」这条推荐，与已被 Q20 改判的 playfield 边框（同样是「官方有、默认关闭、成本是几行绘制 + 一个设置项」）是**同一类型的取舍**，Q20 的改判理由「Q8 的默认立场在成本 trivial 时没有取舍可言」（decision-sheet.md:189）同样适用于此，而本题的推荐没有迹象核实过 `CursorRippleVisualiser` 的实际实现体量就直接假定它「明确」有性能/工作量代价。**未据此把本题计入「需改写」**：team-lead 的预告连带（Q19/Q28→Q33）没有点名这一条，是本票核对时自行发现的推论链，代所有者把「不做」改判成「做」超出本票「机械剔除」的授权，处理方式对齐上一轮对 Q14/Q20 的克制——只标注、不改判。另两条分叉核实无问题：果实四形状「维持统一形状」这条推荐受 CLAUDE.md 明文的无彩色底图/单 draw call 素材约束保护（是已确立的硬约束，不是未审视的默认值），不受 Q19/Q28「收敛回官方形状」这条大方向的影响；漏接物件推荐本身就是「做」（改成官方的原地淡出旋转），方向已经是向官方靠拢。 | — |
| Q34 | 游玩内信息读数：FPS 表改默认关闭设置项 / 按键计数器 HUD 做不做 / 截图与日志导出做不做 | 原样保留 | backing（F-SKIN-017:541、F-SET-028:566、R-TOOLS-001:628）与 Q1–Q29/Q38–Q39 全部已裁定 backing 零重叠。核实到两条支持性事实，均加固而非推翻现有推荐：`research/21-official-facts-2.md:734/738` 确认 `ShowFpsDisplay` 是官方 `OsuConfigManager.CreateTrackedSettings()` 追踪的 7 项设置之一（会弹 OSD toast，Q16 已定"设置变更 OSD 做"覆盖这个机制本身，但 Q16 没有回答"FPS 表默认开关状态"这个具体值）；`research/20-round2-facts.md:151` 确认 `ArgonKeyCounterDisplay` 是官方 Argon 默认皮肤 HUD 清单的一项（Q8 裁定「归档不作为观感来源、设计阶段直接对官方找对应物」的同一份底稿）。两条都印证「FPS 表做成设置项」「按键计数器做」这两条推荐方向正确，不构成需要复审的矛盾。**FYI（team-lead 预告的 Q13 连带）**：Q13「不做导出」可以作为「截图与日志导出不做」的额外一致性论据，但本题该结论本就是原推荐（理由是"浏览器自带能力已经够用"），不因 Q13 改变判断，只是多一条同向证据。 | — |
| Q36 | 首次运行引导要不要走多步向导 / 设置页的官方外链怎么处理 | **需改写（前半段）** | backing（F-SET-030:568、F-SHELL-021:603）与 Q1–Q29/Q38–Q39 全部已裁定 backing 零重叠，形式上不需要剔除。但本题前半段（是否做多步引导向导）的推荐「不做多步向导，只在库空时给一处引导文案」，其论据「本项目第一次进来只有一件事要做——导入一个 .osz」**从未核对过官方是否真的有这类向导**——而这正是团队消息点名的两处「推荐需要复审」（Q14/Q20）的同一种缺口，只是这次是本票核对时新发现的第三处，且证据比前两处更直接、更完整，故与 Q33 不同，本条判定为需要正式改写（附证据请所有者定夺，而不只是留 FYI）：**参照树复核**（`pinned-b11b274d`）确认官方存在正式的多步向导子系统 `FirstRunSetupOverlay`（`osu.Game/Overlays/FirstRunSetupOverlay.cs`，`WizardOverlay` 子类），固定步骤为 `AddStep<ScreenWelcome>() → AddStep<ScreenUIScale>() → AddStep<ScreenBeatmaps>() → [AddStep<ScreenImportFromStable>()，仅当 `LegacyImportManager.SupportsImportFromStable` 为真] → AddStep<ScreenBehaviour>()`；由 `config.BindWith(OsuSetting.ShowFirstRunSetup, showFirstRunSetup)` 门控，`LoadComplete()` 里若该值为真则在**首次到达 MainMenu 后**自动 `Show()`；`PopOut()` 里若中途关闭（`CurrentStepIndex != null`）会 `notificationOverlay.Post` 一条「随时可继续」的提醒。其中 `ScreenWelcome.cs` 内嵌 `LanguageSelectionFlow`（按钮网格式语言选择器，`research/21-official-facts.md:1193`）是 Q29（已定 en/zh/ja/ko 四种）的官方入口之一；`ScreenBeatmaps.cs` 的语义是"下载官方在线谱面包/教程谱"（`BundledBeatmapDownloader`），纯服务器功能，本项目没有对应物；`ScreenImportFromStable` 已被 Q6（不做 Classic/stable 兼容）整体排除；`ScreenUIScale` 与本批 Q37 的推荐（桌面缩放设置不做）方向冲突；`ScreenBehaviour.cs` 是"新默认 vs 旧默认"两个按钮的行为预设二选一。即：官方向导五步里至少两步（`ImportFromStable`、`UIScale`）在本项目语境下已经被前面的裁定排除，`Beatmaps` 步骤若保留也需要整段改造语义（从"下载在线谱面包"变成"引导导入本地 .osz"）——但"要不要保留一个瘦身版多步向导"这件事本身，原推荐从未在知晓官方有这套正式子系统的前提下被评估过。 | **问法**：官方的首次运行引导不是零散提示文案，而是一个正式的、可从设置页随时重新打开的五步向导子系统 `FirstRunSetupOverlay`（Welcome[含语言选择] → UIScale → Beatmaps[下载在线谱面包] → ImportFromStable[仅桌面] → Behaviour[新旧默认二选一]），由 `ShowFirstRunSetup` 开关门控。本项目在 Q6（不做 stable 兼容）与本批 Q37（桌面缩放设置推荐不做）之后，五步里至少 2 步没有对应物，`Beatmaps` 步骤若保留需要整段改造成"引导导入本地 .osz"。是否比照这套结构做一个瘦身版多步向导（Welcome/语言选择 → 引导本地导入 → 行为默认二选一），而不是原推荐的"只给一句引导文案"？<br>**两端**：(a) 做瘦身版多步向导，对齐官方结构（保留 Welcome/语言选择、改造版 Beatmaps 步、Behaviour 二选一，砍掉 UIScale 与 ImportFromStable 两步）；(b) 维持原推荐，只在谱面库为空时给一处引导文案（理由：本项目第一次进来的复杂度远小于官方——没有在线谱面包、没有 stable 迁移、没有桌面缩放，五步里真正适用的内容单薄到不足以撑起一个独立向导子系统，一句引导文案已经覆盖唯一要做的事）。**推荐**：不代所有者给出——这正是需要拍板的分叉张力（官方结构 vs 本项目实际复杂度悬殊），仅提示若选 (a)，Behaviour 步骤的"新旧默认"二选一需要额外的设计输入（目前决策表未定义"旧默认"在本项目里对应什么）。外链替换那半句不受影响，维持原推荐（换成项目仓库地址）。 |
| Q37 | 桌面客户端遗留系统设置：音频输出设备选择 / UIScale·ScalingMode 缩放，做不做 | 原样保留 | backing（F-SET-017:555、F-SET-027:565）与 Q1–Q29/Q38–Q39 全部已裁定 backing 零重叠。本题与 Q33/Q36 不同：其推荐本身已经承认"官方确有这两项设置"，理由是"载体不同——为桌面窗口/系统设备存在的设置不照搬"，不是建立在"官方没有"这个错误前提上，因此不适用 Q14/Q20/Q33/Q36 那种「因未核对官方前提而需复审」的情形，不标记推荐需要复审。**FYI（team-lead 预告的 Q1 连带，核实为同源加固）**：Q1 已定"触屏/手柄/笔压本期不进"（issue 20 `## Answer` 表 Q1 行），其判例形状（设备相关但在浏览器语境下不适用）与本题"为桌面窗口/系统设备存在的设置不照搬"这条通则（decision-sheet.md:333）同源、互相印证，但 Q1 的裁定文本没有提及音频输出设备或 UIScale，不构成剔除或改写理由，本题两条推荐（都不做）不受影响。 | — |
| Q40 | taiko 与 mania 的 `ConstantSpeed` 撞 acronym `"CS"` 怎么处理 | **实质为空** | Q1–Q8 的「对其他票的影响」已明确标注（issue 20 `## Answer` 末段：「官方根本没有全局 acronym 查找，`"CS"` 撞名不成立，本题实质为空题」），decision-sheet.md 自身也已追加同一结论的「前置事实」段（decision-sheet.md:362，20 号票核实，非本题裁定）。**本票按团队消息要求，参照树复核该论断**：`Ruleset.CreateModFromAcronym`（`osu.Game/Rulesets/Ruleset.cs:104-107`）逐字为 `AllMods.FirstOrDefault(m => string.Equals(m.Acronym, acronym, ...))?.CreateInstance()`——是**实例方法**，只在调用它的那个 `Ruleset` 实例的 `AllMods` 集合内查找，不存在跨 ruleset 的全局索引；`TaikoModConstantSpeed.cs`（`osu.Game.Rulesets.Taiko/Mods/`）与 `ManiaModConstantSpeed.cs`（`osu.Game.Rulesets.Mania/Mods/`）是两个独立文件、互不引用。核实通过，论断成立。Q5 已定"mania 专属模组全做"含 `Constant Speed`（issue 20 `## Answer` 表 Q5 行），若本项目的 mod 存储/查找同样"先定 ruleset、再查 acronym"（即本题原推荐 (a)「按模式分表存储」的形状——这也是官方自己的数据模型，mod 挂在 ruleset 下，不存在全局 acronym 命名空间），两个 `"CS"` 天然落在不同的表里，互不冲突，撞名问题不成立，不需要所有者在 (a)/(b)/(c) 之间选择。 | — |

## 批次缩水结果

- 已被答掉：**0** 题
- 需改写：**1** 题（Q36，前半段"首次运行引导"；外链那半句不受影响）
- 原样保留：**7** 题（Q30、Q31、Q32、Q33、Q34、Q35、Q37），其中 **Q33 附「推荐需要复审」标记但未改判**
- 实质为空：**1** 题（Q40）

核对算式：0 + 1 + 7 + 1 = 9 ✓

**这批同样几乎没有缩水，但耦合比中杠杆批更紧，正如任务预告**：Q30–Q37/Q40 的 backing 条目与 Q1–Q29/Q38–Q39
全部已裁定的 backing 逐 ID 核对，**零 ID 级重叠**——445→196→40 的合并阶段的正交性在低杠杆批依然成立，
所以没有一题是"被直接答掉"。但低杠杆批的题目在**语义/机制层面**与已裁定内容的关联明显更多（Q31↔Q27、
Q35↔Q24、Q30↔Q17/18/39、Q32↔Q13、Q34↔Q13/Q16、Q37↔Q1 共 6 组），逐一核实后全部只构成加固现有推荐的
FYI，没有一组推翻或需要重画分叉。真正需要动作的是两处独立于 team-lead 预告清单之外、由本票自行核对
Q1–Q8/Q9–Q29 的官方事实底稿时发现的问题：**Q33 的光标涟漪一条**（官方 `ShowCursorRipples` 是与已被
Q20 改判的 `PlayfieldBorderStyle` 同一枚举分组、同一数量级实现成本的设置项，`CursorRippleVisualiser.cs`
只是一个 20 容量的对象池 + 700ms 缩放淡出）与 **Q36 的首次运行向导整体前提**（官方确有正式的
`FirstRunSetupOverlay` 五步向导子系统，而不是原推荐假定的"零散引导文案"）。两处都遵循了上一轮对 Q14/Q20
的处理原则：**不代所有者改判**。区别在于处理力度——Q33 只标「推荐需要复审」留在「原样保留」桶内（因为
team-lead 未点名，且证据强度与 Q14/Q20 同级：一个设置项、一段可估算的实现代价），Q36 因证据显示原推荐的
论据（"本项目只有一件事要做"）在完全没有核对过官方存在对应子系统的情况下写成，且分叉的实质内容（做多步
向导 vs 只给引导文案）会直接决定后续设计任务书的范围，故判定为需要正式改写问出、而不只是留 FYI。
Q40 维持团队消息与决策表已有的「实质为空」结论，本票用参照树独立复核 `CreateModFromAcronym` 的实例方法
性质，论断成立。

## 建议的提问顺序

**第一轮 — 需要所有者先看证据再答的题**：Q36。
本题的分叉选项本身就依赖所有者对新证据（官方五步向导）的知情判断，建议单独放在第一轮，避免像上一批
Q14/Q20 那样把证据拖到下一批才补问；Q36 的答案（做瘦身向导 vs 只给引导文案）也会决定"首批上面板的组件
清单"这类下游设计任务书要不要多一个向导流程的输入，宜尽早问出。

**第二轮 — 附「推荐需要复审」标记、但原样保留问出的题**：Q33。
问出时应把光标涟漪的证据（与 Q20 playfield 边框同类的实现成本）一并说明，让所有者在知情前提下决定是否
比照 Q20 先例改判；果实形状与漏接反馈两条分叉按原推荐直接问，不受影响。

**第三轮 — 与已裁定内容共享界面/系统、适合成组问出（无强制顺序，只是主题相邻）**：Q31、Q30、Q35。
Q31（结算页呈现细节）与已定的 Q27（结算 pp 分项图 + 命中热力图）共享同一张页面与相邻的测试契约改动，
适合同一实现窗口规划；Q30（mod 预设）与已定的 Q17/Q18/Q39（面板组成扩大）共享 mod 面板这一子系统；
Q35（Smoke）与已定的 Q24（回放分析叠加层）共享观战/展示 UI。三题彼此不互相依赖，只是分别与
外部已裁定内容有语义关联，合并问出可以让实现规划一次性拿到完整的关联上下文。

**第四轮 — 彼此独立、可任意穿插**：Q32、Q34、Q37。
这三题各自只覆盖一个不与本批其余题目重叠的子系统（防误操作/安全提示、游玩内诊断读数、桌面遗留系统设置），
没有跨题依赖，可以按所有者的精力任意顺序问，也可以拆散插进前三轮之间调节节奏。

**不问**：Q40（实质为空，直接把"按模式分表存储 mod、acronym 仅模式内唯一"这条约束记进 spec 即可）。

<!-- prep for: 走决策表 · 低杠杆（Q30–Q37、Q40） -->
