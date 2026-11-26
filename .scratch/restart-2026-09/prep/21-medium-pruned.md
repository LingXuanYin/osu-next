# 21 号票开场剔除 — Q9–Q29、Q38–Q39 逐题去向表

输入：[issues/20-walk-decisions-high.md](../issues/20-walk-decisions-high.md) `## Answer`（Q1–Q8 裁定）、
[research/20-round2-facts.md](../research/20-round2-facts.md)（八节事实底稿）、
[decision-sheet.md](../decision-sheet.md) Q9–Q29/Q38–Q39 原文、[map.md](../map.md) Notes/Decisions so far，
以及 `inventory/*.json` 原始条目（用于核实 backing ID 的实际内容，decision-sheet.md 本身不含条目正文）。

本票只做机械剔除/改写判断，**不代所有者拍板**。

## 逐题去向表

| 题号 | 原题一句话 | 去向 | 依据 | 若仍需问：改写后的问法与推荐 |
| --- | --- | --- | --- | --- |
| Q9 | 音频延迟校准走官方被动统计路线还是归档节拍器向导（或两者结合） | 原样保留 | backing（F-SET-019、R-SET-001/002、F-AUDIO-023~026）与 Q1–Q8 的全部 backing ID（含 Q8 的 9 条）无重叠；`research/20-round2-facts.md` 未涉及音频延迟校准。归档的「节拍器向导」虽是自创 UX，但它是校准工具而非 Q8 裁定范围限定的「观感元素」，Q8 决定文本与团队消息都只点名 Q19/Q28 被改写，未提及 Q9——未强行套用。 | — |
| Q10 | 故事板支持做到画面基础层 / 合成正确性 / 玩法联动三档中的哪一档 | 原样保留 | backing（F-SBVC-007~014）与 Q1–Q8 全部 backing 无重叠。Q8 的 backing 里唯一 SBVC 相关条目 R-SBVC-001（背景饱和度滤镜，`inventory/17-inventory-storyboard-video-conversion.json`）是 `GameplayBackground.svelte` 的 CSS `saturate()` 滤镜，与 Q10 讨论的 Overlay 图层/Video/触发组/UseSkinSprites 是完全不同的机制，不构成重叠。 | — |
| Q11 | 打击音系统要不要做滑条分段音色、并发上限、循环音效、落空反馈音、位置声像 | 原样保留 | backing（F-AUDIO-014~019）与 Q7（谱面自带素材覆盖皮肤）backing（F-SKIN-022/023、F-SET-020、F-AUDIO-011~013）不重叠。Q7 答的是"采样从哪里取"（谱面 vs 皮肤 vs 默认，优先级链），Q11 答的是"系统本身有哪些发声行为"（并发轮转、循环声源、位置声像），两者正交，Q7 的裁定不改变 Q11 的选项。 | — |
| Q12 | 回放要不要携带 mods 重放、观看控制做到哪一档 | 原样保留 | backing（F-REPLAY-011~015、018、R-REPLAY-001）与 Q1–Q8 无重叠。与 Q13 有单向依赖（见文末排序），但不改写 Q12 本身。 | — |
| Q13 | 本地库要不要做成开放文件通道（批量导入 / 谱面导出 / `.osk` 导出 / `.osr` 互通） | 原样保留（附强下游依赖说明） | Q6「完全不做 Classic/stable 兼容层」（issue 20 `## Answer` 表 Q6 行）与本题「Songs 文件夹批量导入（stable 迁移向）」「导入外部 `.osr`（含 stable 历史格式兼容）」两个子选项在术语上直接相关，但只是加固原推荐（不做 `.osr` 互通）的论据，不改变选项或推荐本身——原推荐已经是「不做 `.osr` 导入导出」，Q6 只是让"就算做也没有 stable 判定语义可对齐"这条理由更硬，不构成需要重画分叉。必须标注的强下游影响（本题自身对外的影响，非 Q1–Q8 触发）：issue [19-numeric-parity-acceptance-line.md:113-114,121](../issues/19-numeric-parity-acceptance-line.md) 明确记录「`.osr` 互通仍未裁定」使该票 21 个验收面里有 2 个（第 16 行 `.osr` 编解码、第 17 行 `.osr` mods 位标志映射）维持「条件式」、不阻塞该票但悬而未决——回答 Q13 会直接把这两行钉死或清零，答本题时需让所有者知道这个连带。 | — |
| Q14 | 主菜单与开场向官方结构收拢到什么程度 | 原样保留（附待核实的 FYI，未据此重判） | backing（F-SET-022、F-SHELL-002~005、R-MENU-001）与 Q8 的 9 条 backing（R-IMPORT-001、F-SKIN-029、R-SBVC-001、R-SHELL-001、R-SONGSELECT-001、R-TRANSITION-001、R-GAMEPLAY-001/002、R-MANIA-002）逐 ID 核对后确认零重叠——Q8 从未被要求、也从未裁定 F-SHELL-004/005 这两个 ID。但核实时发现一处机制层面（非裁定层面）的关联：Q8 裁定文本把 `LogoVisualisation`（`bars_per_visualiser=200`、`decay_per_millisecond=0.0024f` 等）与"kiai 有 MenuSideFlashes/KiaiMenuFountains/…一整套"列为「5/7 条有官方对应物」的两项，`research/20-round2-facts.md` §F 写明 `LogoVisualisation` 挂在 OsuLogo 上、MainMenu 与 SongSelect 共用；`inventory/16-inventory-shell-navigation.json` 的 F-SHELL-005 印证"归档已有 `MusicVisualizer.svelte` 用在 SongSelect/Transition，但从未接到 MainMenu logo"，F-SHELL-004 的 officialEvidence 也正是 `MenuSideFlashes.cs`/`KiaiMenuFountains.cs`。即 Q8 已对同一官方组件在 SongSelect/Transition 侧的应用裁定（对齐官方常量重做），F-SHELL-004/005 问的是同一组件在 MainMenu 侧要不要接——高度同源，但 Q8 的 backing 里不含这两个 ID，团队消息也未点名 Q14。未把这条计入"需改写"：这是我在核对过程中发现的推论链，不是 Q1–Q8 任一裁定文字直接覆盖的范围；据此改写 Q14 的推荐等于代替所有者做一次新裁定，超出本票"机械剔除"的授权。已列入最不确定项上报。 | — |
| Q15 | 改键系统要不要支持一动作多键与全局快捷键重绑 | 原样保留 | backing（F-CATCH-029、F-SKIN-028、F-SET-024、F-SHELL-018）与 Q1–Q8 无重叠；内容是键盘/鼠标物理按键绑定，与 Q1 的触屏/手柄/笔压是完全不同的输入形态，不构成 Q1 的连带。 | — |
| Q16 | 音量/音色要不要随失焦、滚轮、OSD、低通闷声等场景变化 | 原样保留 | backing（F-SET-018、F-AUDIO-020/021、F-SHELL-019/020）与 Q1–Q8 无重叠。 | — |
| Q17 | Muted / Accuracy Challenge / Autopilot / Single Tap / Alternate 这批挑战与输入限制类 mod 做不做 | 原样保留 | backing（F-MANIA-023、F-MODS-024、028~031）与 Q3 的 20 条 novelty mod 名单（Barrel Roll、Blinds、Bloom、Bubbles、Grow、Deflate、Magnetised、Repel、Wiggle、Traceable、FreezeFrame、Depth、Approach Different、Spin In、Transform、Target Practice、Strict Tracking、Simplified Rhythm、Floating Fruits、Moving Fast、No Scope）逐一核对零重叠——Q17 的五个 mod 均不在 Q3 的裁定范围内，Q3 的核实段落（issue 20 `## Answer` 表 Q3 行 §H 引用）也只担保了它自己那 20 条。`research/20-round2-facts.md` §H 确认 Autopilot/Single Tap/Alternate 只属于 osu!（部分含 taiko），与 Q5「mania 全做」不构成对照。 | — |
| Q18 | DT/HT 变速不变调、以及 Wind Up/Down/Adaptive Speed 动态变速要不要做 | 原样保留 | backing（F-MODS-025~027）与 Q1–Q8 无重叠；与 Q6（无 Classic 兼容）、Q3（20 条不做）均无 mod 名重叠。 | — |
| Q19 | 归档 4 处自创功能性反馈增强留不留 | **需改写** | 团队消息已明确点名。原 backing 列表「R-TAIKO-001、R-TAIKO-002、R-MANIA-001、R-MANIA-002、R-MANIA-001、R-MANIA-004」核对后发现列印错误：R-MANIA-001 重复列出，R-MANIA-002 实际是 Q8 backing 的「mania 双色调配色方案」（`inventory/18-inventory-reverse.json`），与本题分叉描述无关。逐条核实 `inventory/06-inventory-taiko.json`（R-TAIKO-001 命中特效按 Great/Ok 与音符大小区分亮度尺寸、R-TAIKO-002 摇铃剩余次数数字倒计时，均"默认保留"）与 `inventory/18-inventory-reverse.json`（R-MANIA-001 判定线呼吸、R-MANIA-004 长条正弦高光，均"需要拍板"）后确认：本题真实 backing 恰为 4 条，与分叉原文列出的 4 项一一对应，无缺项、无多余。Q8 裁定（issue 20 `## Answer` Q8 行）确立"官方有的先做到，官方没有的不做（要做需另有明确决定）"，使原推荐（保留全部四条）不再是中立分叉，而是一次需要所有者对该默认立场明确开例外的请求。**另需与 Q28 联动**：R-GAMEPLAY-004（Q28 backing）的 archiveReference 明确包含 `ManiaRuleset.ts:519-547（判定线呼吸光，含 kiai ×1.8）`——与 R-MANIA-001 的 archiveReference 是同一段代码。也就是说 Q28 原分叉里"mania 判定线两侧"的洗光效果，其实就是本题的 R-MANIA-001。若两题分别裁定（如本题保留、Q28 又单独否决"mania 判定线两侧"），会对同一段代码给出矛盾结论。处理方式：本题裁定 R-MANIA-001 的去留，Q28 的范围收窄为只裁 osu! 径向与 taiko 纵向两处，不重复讨论 mania 判定线（见 Q28 行与文末排序）。 | **问法**：Q8 已定"官方没有的不做，要做需另有明确决定"。归档有 4 处经核实"官方无对应"的反馈增强：taiko 命中特效按 Great/Ok 与音符大小区分亮度尺寸（R-TAIKO-001）、摇铃剩余次数数字倒计时（R-TAIKO-002）、mania 判定线随节拍/kiai 呼吸的常驻光效（R-MANIA-001，kiai 时放大 1.8 倍——**本条同时决定 Q28 里"mania 判定线两侧洗光"的去留，两题不重复问**）、长条按住时的正弦呼吸高光（R-MANIA-004）。是否同意把这 4 条列为 Q8 默认立场的明确例外（理由：它们传递"有没有打对/是否正按着"的必要信息，缺了要在默认皮肤里另找等价表达）？<br>**两端**：(a) 批准例外，4 条全部保留，spec 里注明"自绘素材约束下的等价信息通道，非自由发挥"；(b) 服从 Q8 默认，收敛回官方形状（taiko 命中特效简化为官方仅按 don/kat 区分颜色的朴素样式、摇铃倒计时移除只留官方原有进度环、mania 判定线与长条改回静态）。<br>**推荐**：(a)。理由不变——素材版权边界本就要求自己解决可读性，这批已经解决了，且与已被 Q8 明确砍掉的纯装饰三项（斜切色带/得分 spin/饱和度滤镜）性质不同，那三项没有信息职能。 |
| Q20 | 按拍分数染色 / mania 小节线 / osu! playfield 边框这三项读谱辅助做不做 | 原样保留（附待核实的 FYI，未据此重判） | backing（F-OSTD-015、F-MANIA-012/036、F-MODS-033、F-SET-035）与 Q8 的 9 条 backing 零重叠。核实时发现：本题 osu! playfield 边框（F-OSTD-015，`Configuration/OsuRulesetConfigManager.cs` 的 `PlayfieldBorderStyle`，默认 None）与 `research/20-round2-facts.md` §F 里作为"官方确实有的简单氛围层"提到的 `PlayfieldBorder`（四角线，`corner_length=0.05f`）很可能是同一个官方组件，且 §F 引用它只是为了反衬 Q8 否决的"playfield 两侧斜切色带"——但 `PlayfieldBorderStyle` 本身从未作为 backing ID 出现在 Q8 里，Q8 没有对它下任何裁定，团队消息也未点名 Q20。同 Q14 的处理原则：不据此把本题的"不做"推荐改判——把"官方有的先做到"当成推翻本题原有成本/收益取舍推荐的理由，会让 Q8 变成一条能反过来推翻整张决策表里所有"效率取舍型不做"的万能条款，超出 Q8 实际拍板的范围（Q8 处理的是"归档自创要不要保留"，不是"所有官方有但归档没做的东西都要做"）。已列入最不确定项上报。 | — |
| Q21 | taiko 判定飘字 / 吉祥物 / 命中动画开关三处缺口补不补 | 原样保留 | backing（F-TAIKO-019/022/023、F-SET-034）与 Q1–Q8 无重叠；"命中动画开关"是 `fetched-fc819e0` 相对 `pinned-b11b274d` 多出的唯一 taiko 设置项（map.md Notes 已预告），与本轮 Q1–Q8 无关，是地图既定的独立事实。 | — |
| Q22 | 选歌页随机方式 / keys=N 搜索 / Ctrl+Enter / mod 面板快捷键 / 背景模糊 / 滑块顶格语义五件小事 | 原样保留 | backing（F-MANIA-038、F-IMPORT-024/029、R-IMPORT-003、F-SET-032）与 Q1–Q8 无重叠。本题原文已明确自行排除"是否显示转谱"子项、转交给 Q4（"其中『是否显示转谱』一项由跨模式转谱那题决定，此处不重复问"，decision-sheet.md:192），Q4 裁定"不做转谱"不需要再对 Q22 做任何剔除——Q22 从写出的那一刻起就不包含这个子项，不是"被作废"，是本来就没进来。 | — |
| Q23 | 谱面库重导入合并策略 / 难度软隐藏 / 手动标记已游玩这三项管理粒度 | 原样保留 | backing（F-IMPORT-005/010/011）与 Q1–Q8 无重叠。 | — |
| Q24 | osu! 回放分析叠加层（判定标记 / 光标轨迹描线）做不做 | 原样保留 | backing（F-REPLAY-016/017、F-SET-033）与 Q1–Q8 无重叠。与 Q27 共享"HitEvent 携带光标坐标"前提，见文末排序建议，但不改写本题内容。 | — |
| Q25 | 要不要建统一通知通道（进度通知 / 存储异常提示 / 历史中心） | 原样保留 | backing（F-SHELL-010/011/022）与 Q1–Q8 无重叠；本题是纯静态站无后端场景下的防御性基础设施（IndexedDB 配额耗尽），与 Q8 讨论的"官方没有的观感发明"不同类——官方不需要它是因为官方有服务器，不是因为它不值得做，Q8 的默认立场不适用于这类条目。 | — |
| Q26 | 全局工具栏与点唱机要不要跨屏统一 | 原样保留 | backing（F-SHELL-008/009）与 Q1–Q8 无重叠。原推荐已经是"做，对齐官方结构"，方向与 Q8 的默认立场一致，不需要因 Q8 改写。 | — |
| Q27 | 结算页要不要补 pp 分项对比图与命中热力图 | 原样保留 | backing（F-SCORING-023/024）与 Q1–Q8 无重叠。与 Q24 共享前提，见文末排序建议。 | — |
| Q28 | kiai 段落用跨模式自创全屏洗光 / 官方既有元素泛光 / 不做，三选一 | **需改写** | 团队消息已明确点名。backing（F-OSTD-011、F-SKIN-031、R-GAMEPLAY-004）里 R-GAMEPLAY-004（`inventory/18-inventory-reverse.json`）原文是"官方部分对应但呈现方式不同……不是本项目这种跨三模式统一的自定义渐变洗光层"，与 Q8 裁定文本核实的官方证据（`KiaiFlash`：`flash_opacity=0.25f`、`fade_length=80`、Additive 混合、`EarlyActivationMilliseconds=80`，用在 `CirclePiece`/`ArgonMainCirclePiece`；另有 taiko `LegacyKiaiGlow`）来自同一份研究（`research/20-round2-facts.md` §F），Q8 的默认立场"官方有的先做到、官方没有的不做"直接适用。**范围收窄**：R-GAMEPLAY-004 的 archiveReference 里"mania 判定线两侧"一段（`ManiaRuleset.ts:519-547`）与 Q19 的 R-MANIA-001 是同一段代码，已在 Q19 处理，本题不重复裁决，只裁 osu! 径向与 taiko 纵向两处，避免两题对同一段代码给出矛盾结论。 | **问法**：kiai 段落的视觉表现，`research/20-round2-facts.md` §F 已核实官方用的是既有元素周期性泛光（`KiaiFlash`：`flash_opacity=0.25`、`fade_length=80ms`、Additive 混合、提前 80ms 起效，用在命中圈上；taiko 另有 `LegacyKiaiGlow`），而归档的 osu! 径向渐变与 taiko 纵向渐变（跨模式"洗光"层的另外两支）经核实（R-GAMEPLAY-004）没有官方结构对应物。**本题范围仅裁 osu!/taiko 两处**——mania 判定线两侧的效果是同一段代码在 Q19 里作为 R-MANIA-001 被单独处理，此处不重复问，沿用 Q19 的裁定。是否同意：osu!/taiko 只做官方形式的既有元素泛光（用已核实的官方常量），不做这两个模式的自创渐变洗光层？<br>**两端**：(a) osu!/taiko 改用官方泛光形式，两处自创径向/纵向洗光整体不做；mania 判定线维持 Q19 的裁定。(b) 官方泛光 + 保留 osu!/taiko 两处自创洗光作为附加层（需给出与 Q19 同等的信息职能理由，但径向/纵向洗光缺乏信息职能、纯属装饰，比 Q19 那四条更难够格）。<br>**推荐**：(a)。理由：Q8 已把"官方没有的不做"设为默认立场，洗光层是纯装饰性图层、不像 Q19 那四条承担判定/按住状态的信息职能，没有理由破例；采用官方常量还能让 kiai 表现和已确认要做的 `KiaiFlash`/`LegacyKiaiGlow` 风格统一。 |
| Q29 | 界面要不要支持多语言切换 | 原样保留 | backing（F-SET-031）与 Q1–Q8 无重叠。 | — |
| Q38 | 光标与拖尾对齐官方 legacy 支还是 lazer 现代默认支 | 原样保留 | backing 是 `05-inventory-osu-standard.json` 的 reverseFindings「光标外观」条目，与 Q1–Q8 无重叠。本题分叉描述里出现的"stable 兼容那一支"字样容易与 Q6 的"Classic/stable 兼容层"混淆，但两者是完全不同的轴：Q6 裁定的是判定/计分层面要不要做 stable 兼容（已定不做），Q38 问的是官方并存的两套视觉光标实现该对齐哪一套，都是 lazer 代码库里现成的官方代码，不涉及判定/计分兼容——只是术语巧合，不构成需要重判的连带。另外 Q2=(c)（皮肤深度做满三层）确认了本题推荐里"玩家想要 stable 手感可以走皮肤导入出口"这句话的前提成立（皮肤确实能覆盖光标），不改变分类，仅作补充确认。 | — |
| Q39 | mania 1K–10K 键位 mod 对原生谱面要照官方空操作语义还是沿用归档实际重映射 | **需改写** | 团队消息已明确点名，且 decision-sheet.md 自身在 20 号票核实后已追加「前置事实」段：`ManiaKeyMod` 与 `ManiaModDualStages` 共享同一句 `!IsForCurrentRuleset` 前提，对原生谱面同样不起作用；Q5 对 `Dual Stages` 的处置是照官方列为可选 mod，不是原 Q39 推荐的「整组移除」。本题因此不再是「删或留」的开放选择，而是「是否与 Q5 同样处理」。 | **问法**：Q5 已经对处境完全相同的 `Dual Stages`（同一句 `!IsForCurrentRuleset` 前提）裁定照官方列为可选 mod，而不是原 Q39 推荐的「整组从面板移除」。`1K`–`10K` 十个键位 mod 是否同样处理？<br>**两端**：(a) 与 Q5 同样，照官方列为可选 mod；(b) 仍按原推荐整组移除。<br>**推荐**：(a)。理由：同一句代码前提，两处若给出不同处理，会让 spec 里「面板组成对齐官方」这条规则自相矛盾。 |

## 批次缩水结果

- 已被答掉：**0** 题
- 需改写：**3** 题（Q19、Q28、Q39）
- 原样保留：**20** 题（Q9、Q10、Q11、Q12、Q13、Q14、Q15、Q16、Q17、Q18、Q20、Q21、Q22、Q23、Q24、Q25、Q26、Q27、Q29、Q38）
- 实质为空：**0** 题

核对算式：0 + 3 + 20 + 0 = 23 ✓

**这批缩水幅度很小，是真实结果不是漏检**：Q1–Q8 是刻意挑出的"答一句话能连带删掉/改写一整片"的高杠杆题（触屏、转谱、Classic 兼容三条线本身就是跨区域重复最多的三件事），而 Q9–Q29/Q38–Q39 在原始 212 条 escalated 条目按区域合并时，已经被去重成互相正交的独立决策面（每题覆盖不同的子系统：音频校准、故事板、打击音、回放、本地库、菜单结构、改键、音量场景、两组 mod、归档反馈、读谱辅助、taiko 缺口、选歌页、库管理、回放分析、通知、工具栏、结算图表、kiai、多语言、光标、mania 键位）。本票逐 backing-ID 核对后确认：Q1（触屏）在 445→40 的合并阶段就已把所有触屏相关条目完全收拢进自己的 8 个 backing ID，Q9–Q39 范围内全文检索"触屏/触控/手柄/mobile"零命中（除 Q1 自己的裁定文本与覆盖核对表）；Q4（转谱）的连带只精确命中 Q22（已自行排除，无需动作）与 Q39（需改写，已处理）；Q6（Classic/stable）的连带只精确命中 Q13（加固但不改判）与一处 Q38 的术语巧合（核实后排除）。真正需要改写的三题（Q19/Q28/Q39）全部由 Q8 或 Q4+Q5 精确触发，且都是团队消息已预告的条目；核对中额外发现 Q19 与 Q28 的 backing 有一段代码重叠（mania 判定线呼吸），已在两题的改写问法里做出范围切分，避免所有者对同一段代码给出矛盾裁定。本票没有在这三题之外发现被 Q1–Q8 直接裁定的新剔除项。

## 建议的提问顺序

**第一轮 — Q8/Q4+Q5 的直接延伸，逻辑上是上一批的收尾**：Q19 → Q28、Q39（Q19 与 Q28 有顺序要求，Q17/Q18/Q39 之间无顺序要求）。
Q19 必须先于或与 Q28 同轮问出：两题的 backing 里 mania 判定线呼吸效果（`ManiaRuleset.ts:519-547`）是同一段代码，Q28 的改写问法已把该效果的裁定权让给 Q19，若顺序颠倒会让 Q28 无法引用 Q19 的结论。Q39 与这两题主题相邻（都是"Q8/Q4+Q5 确立的默认立场/先例该不该套用到具体条目"），适合放在同一轮问完，尽早让"官方没有的不做"默认立场和"保留禁用态"先例在 spec 里没有悬案。

**第二轮 — 回放/本地库依赖链**：Q12 → Q13。
Q12 决定回放要不要真正携带并重新施加 mods（decision-sheet.md:112 明写"这也是 Q13 里 `.osr` 互通能不能成立的前提"）；若 Q12 答"不做"（回放不带 mods），Q13 的 `.osr` 互通选项会进一步失去意义。且 Q13 的答案会直接决定 [19 号票](../issues/19-numeric-parity-acceptance-line.md) 两行验收面的去留，宜尽快问出，为该票解锁。

**第三轮 — mod 面板收尾**：Q17、Q18。
与第一轮问过的 Q39 同属"mod 面板最终形状"这一批，紧跟第一轮问可以让 modCatalogue.ts 只需要改一次；Q17/Q18 彼此独立、也不依赖 Q39 的结果，只是主题相邻，合并成一轮减少来回切换上下文的成本。

**第四轮 — 壳层结构（设计系统的前提）**：Q14、Q26。
两题都属于"跨屏共享的壳层结构要不要向官方收拢"，是设计系统逐屏静态稿能否开始画的前提（map.md Notes 第 3 条"设计系统先行、逐屏静态稿先行"）；两题互不依赖，但结论都会进同一份设计任务书，合并问可以让设计阶段一次性拿到完整的壳层输入。

**第五轮 — 结算/回放共享前提**：Q24 → Q27。
两题共用同一个前提"HitEvent 要不要携带光标坐标"（decision-sheet.md:208/232 都点明这一点）。建议先问 Q24：若所有者推翻推荐、要做回放分析叠加层，HitEvent 契约就要扩展，Q27 的命中热力图选项也随之从"不值得单独扩契约"变成"契约反正要扩、顺手做"，两题的推荐会联动变化；若 Q24 维持"不做"，Q27 按原推荐只做 pp 分项图即可。

**第六轮 — 彼此独立、可任意穿插**：Q9、Q10、Q11、Q15、Q16、Q20、Q21、Q22、Q23、Q25、Q29、Q38。
这 12 题各自只覆盖一个不与本批其余题目重叠的子系统（核实结果见上表"依据"列），没有跨题依赖，可以按所有者的精力/兴趣任意顺序问，也可以拆散插进前五轮之间调节节奏。

<!-- prep for: 走决策表 · 中杠杆（Q9–Q29、Q38–Q39） -->
