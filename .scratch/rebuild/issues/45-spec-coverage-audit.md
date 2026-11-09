# 45：spec 故事 → 票据覆盖对账（全量，追加票）

**Status:** done

**阻塞**：无。只读，可与实现票并行（不跑浏览器、不改产品代码）。
**性质**：计划完整性。**起因**：DEBTS **D116**、**D117**（2026-10-14 leader 关 22c 时查出）。

## 现象

spec 的 541 条用户故事，有的从来没有承接票，有的被一张票按更窄的范围关掉。已经查出两处：

- **故事 214**（选歌页键盘遍历）从未开票，2026-10-14 审 43g 时查出，已补 43m（DEBTS D106）。
- **故事 146–154**（mods 核心集）：DA、HD、FL、NF、RX、SO、MR、RD、SD、PF 都没有承接票，面板上也没有（DEBTS D117）。
  - 22 号票关票时面板上只有 HR / EZ / DT / HT / NC / DC，`src/mods/catalogue.ts` 头注释写着其余「尚未分票」，此后没有任何票接。
  - 22b、24、24b 补的是已经上面板的那几个 mod 的接线。

逐张票碰到才发现，成本太高，也不知道还剩多少。本票做一次全量对账。

## 要建什么

1. **对账表**：spec 的每一条故事一行，列出：
   - 故事号；
   - 一句话摘要；
   - 承接票：哪张票的「要建什么 / 验收条件」写了它，给票号与票面行号；
   - 承接票状态：✅ / 未关；
   - 产品里是否已有实现：只看能指到的代码或 spec 文件，给 `file:line` 或 `tests/<spec>:<line>`；
   - 分类：
     - **已交付**（有票、已关、能指到实现）；
     - **在途**（有未关的票承接）；
     - **部分交付**（票已关，但实现只覆盖了故事的一部分，写明缺哪一部分）；
     - **无承接**；
     - **裁定不做**：spec「不做」一节或决策地图里有裁定，写明出处。
2. **缺口清单**：「部分交付」与「无承接」的故事，按区域分组，每组给出：
   - 涉及的故事号；
   - 官方出处的入口（`pinned-b11b274d` 的目录或类名，供开票时深读）；
   - 建议的承接：并进某张未关的票，写明理由；或新开一张票，写明大致范围与依赖。
3. **判据**：
   - 「承接」只认票面正文。故事号出现在别的票的引用里不算，在 DEBTS 的「来源」栏里也不算。
   - 「已交付」要能指到实现。实现里注释写着「不在本票范围」「尚未分票」的，算部分交付。
   - 拿不准的不要猜，归为「待 leader 判断」，并写清是哪里拿不准。

## 怎么做

- 只读：spec、票面、README、DEBTS、源码与 `tests/`、决策地图。不改任何已跟踪文件。
- 产出写进 `.tmp/45-audit/`：对账表 `coverage.tsv`，制表符分隔，一行一条故事；缺口清单 `gaps.txt`。由 leader 落盘为 `audits/` 下的正式文档，并据此开票、登记 DEBTS。
- 区域划分照 spec 的章节标题。

## 验收条件

1. 541 条故事每条都有一行，故事号连续、不重不漏（用脚本核对）。
2. 每条「已交付」都有能打开的 `file:line`；每条「裁定不做」都有出处。
3. leader 抽查，每个分类至少 5 条，写进本票「关票」一节，抽查不符的整组重做。
4. 关票时：缺口清单里的每一组都已经变成一张票，或并进了一张票；DEBTS 里有对应的行；D116、D117 交给对应的实现票。

## 产出与关票条件（2026-10-14 更新）

**对账结果已入库**：`.scratch/rebuild/lane-reports-2026-10-01/45-audit/`
（`README.md` 结论与抽查、`coverage.tsv` 541 行覆盖表、`gaps-{a,b,c}.txt` 三段缺口清单、`plan.tsv` 缺口→票的映射、`plan-notes.md` leader 亲读的补充事实）。

分类：`delivered` 307 / `in-flight` 55 / `partial` 58 / `uncovered` 107 / `ruled-out` 8 / `needs-leader` 6。
⇒ 有承接 362 条（67%），需处置 179 条，已全部落到 **28 张新票 + 7 处并入**（见 `plan.tsv`），每条缺口同时登记 DEBTS。

**关票前还要做完的**：

1. 28 张新票的票面与 DEBTS 行落盘（22e–22l、23c、17b、17c、18b、20b、20c、25d、39g、39h、39i、07b、34c、34d、43q、09b、38f、28b、32d、37c、10b）。
2. 7 处并入的「范围追加」写进各自的票面（43j、33、41、37b、27、39f、19f）。
3. spec 文字按裁定 1–3、5–7 改（35、68、380、437、469 加注）。
4. DEBTS 规则 4 已改（去掉「相位声码器 / WSOLA 永久不做」这句无出处的写法，见该节）。
5. 每条新票开票后跑一次反向审计：`coverage.tsv` 里 `class` 为 `partial` / `uncovered` 的 165 条，逐条在 `plan.tsv` 里能指到一张票号或一处并入；指不到的当场补。

## 裁定（2026-10-14，leader；对账进行中，逐条追加）

依据都是 leader 亲读的官方源码（`pinned-b11b274d`）或决策原文；对应 spec 文字的修改在关票时一并落。

1. **故事 35**：照实现，改 spec 文字。官方在判定窗内敲错类型时调 `ApplyMinResult()`，判 Miss 并消耗这个音符（`osu.Game.Rulesets.Taiko/Objects/Drawables/DrawableHit.cs:120-127`）。我们照官方实现（`src/modes/taiko/TaikoRuleset.test.mts:105`）。故事里「敲错类型不会消耗这次判定」与官方相反。
2. **故事 68**：照实现，改 spec 文字。官方 taiko 结算有三项（`osu.Game.Rulesets.Taiko/TaikoRuleset.cs:258-277`）：pp 分项图（我们不做），时间分布，平均误差与 UR。后两项与 pp 无关，实现照官方显示了（`src/screens/Results.svelte:3-8`）。故事 144 对 mania 已做过同样的更正。
3. **故事 155、156（DT / HT 默认变速不变调）不是「裁定不做」，是部分交付**。
   - 所有者 Q18 的裁定是「两件都做」（`.scratch/restart-2026-09/decision-sheet.md` Q18）。spec 写明这是「待攻关项，不得当作已解决」（`spec.md` 1718 行）。
   - 23 号票按票面允许的降级关了，`src/mods/pitchPreservation.ts` 头注释写明「不是架构上做不到，是本轮没有可用的合规实现」。
   - DEBTS 规则 4 把「相位声码器 / WSOLA」列为「永久裁定不做」。这句是 leader 2026-09-22 建表时写的（`<pruned>`），找不到所有者原话支撑，要改掉。
   - 开实现票。许可证约束：SoundTouch（LGPL）、Rubber Band（GPL）这类 copyleft 实现不可用；候选库的许可证开工时逐个核实，或者原创实现。
4. **故事 188（标出不可排名的成绩）照官方结构做，并进 43j**。官方在选 mod 时标出不可排名：
   - 页脚 Mods 按钮上的 Unranked 徽标（`osu.Game/Screens/Select/FooterButtonMods.cs:63,101,223-231`）；
   - Mods 浮层页脚的 Ranked / Unranked 文字与说明（`osu.Game/Overlays/Mods/RankingInformationDisplay.cs:136-150`）；
   - 都由各 mod 官方的 `Ranked` 标志驱动，有的带条件，例如 `ModEasy.Ranked => UsesDefaultConfiguration`，要逐个照搬。

   本地成绩行官方不另加标记，照旧只显示 mod 列表。「没有在线排名」不是不做的理由：这个标记说的是「官方不承认这组 mod 的成绩」，正是故事 188 要的事实。`src/screens/SongSelect.svelte:2578` 那句没有理由也没登记的「不做官方的 Unranked 徽标」，由 43j 一并去掉。

5. **故事 380 照官方加注，不改实现**：「判定窗 / AR 预读时间 / HP 掉血速率不随播放速率联动」对 osu! / taiko / catch 成立，**mania 是例外**——官方的 mania 变速 mod 把 `ManiaHitWindows` 按 `SpeedMultiplier` 缩放（`osu.Game.Rulesets.Mania/Mods/IManiaRateAdjustmentMod.cs:18-33`，由其 DT / NC / HT / DC 实现），使判定窗在**真实时间**里保持不变（`osu.Game.Rulesets.Mania/ManiaRuleset.cs:427-451`）。22d 按官方实现，spec 在关票时加例外注。
6. **故事 437 照官方加注，不改实现**：官方的触发组（`T` 指令）**解析并保存**触发名、时间窗与分组号（`osu.Game/Storyboards/LegacyStoryboardDecoder.cs:206-213` 读取，`StoryboardSprite.cs:17,131-134` 暴露），但它们**从不影响** `StartTime` / `EndTime` / `HasCommands`——运行时不求值。我们照官方：解析并保留数据，不实现运行时语义（Q13 不做导出，故该数据在产品里不可观测）。36 号票面写的「显式忽略」只对**求值**成立，对**解析保留**不成立，spec 在关票时改成与官方一致的说法。
7. **故事 469 登记为已接受的偏差，不补稿**：spec 的「设计先行」要求逐屏静态稿按「主菜单 → 选歌页 → 游玩HUD → 结算 → 设置 → 其余」推进。结算、设置与其余屏没有静态稿也没有票——31（结算）、32 / 32c（设置）直接实现。**不追补静态稿**：那几屏已经在产品里，追溯出稿只产出无人使用的稿子。后续屏的设计闸门由 CLAUDE.md「本机 GPU 与视觉验证循环」（改 → 截图 → 亲自看图 → 再改，≥3 轮）加上所有者批次末抽查承担，与本条不冲突。代价如实登记：**这几屏的观感 parity 没有在实现前过所有者的眼**。出处：这条「固定顺序」本身是 leader 裁定（`issues/25-first-batch-components-and-comp-order.md`「Answer（**leader 裁定，非所有者裁定**，2026-09-07）」），leader 有权改判。
8. **故事 524（皮肤覆盖版面与 HUD 组件）是所有者裁定，开票做**：Q2 的裁定是「皮肤生效深度做满三层」，(c) 层明确含「版面与 HUD（位图数字三套图集、血条/计分/准确度/排名等 HUD **组件整体替换**）」（`decision-sheet.md` Q2 裁定原文），且共存形状对齐官方——未配置即逐元素回落，不是整套二选一。⇒ 新票 **39i**：旧版皮肤替换 HUD 组件与位图布局，含 `SkinLayoutInfo` 那一层；依赖 07b（HUD 先按组件分好才谈得上被替换）与 39e（数字图集是它的零件）。39e 已有的进展不重复。
9. **故事 270（回放失败）与 286（切皮肤快捷键）也算裁定**：
   - **270 照官方**：官方回放**不用**实况那套失败演出（`ReplayPlayer.PerformFail` 故意抑制基类逻辑，`osu.Game/Screens/Play/ReplayPlayer.cs:240-245`），改用 `ReplayFailIndicator`——「Replay failed / Go to results」文字、音轨频率补间到 0、低通到 300 Hz（1000 ms）、一个失败音效；整套写在相对失败时刻的绝对变换序列里，所以 seek 会把它回退（`ReplayFailIndicator.cs:44` 的注释自陈这就是这么写的目的）。非 autoplay 的回放要**把回放帧走完**才允许失败（`ReplayPlayer.cs:55-68`）。**故事 270 里的「画面重现变灰」与之一致**（指示器自己也补间音轨频率），但它描述的**不是**实况失败演出（`FailAnimationContainer`）那一整套。归给 **27**（观战控制面，同一屏、同一 seek 语义），关票时按官方措辞改写故事。
   - **286 照官方**：官方有三个全局动作 `RandomSkin` / `PreviousSkin` / `NextSkin`（`osu.Game/Input/Bindings/GlobalActionContainer.cs:103-109,343-344,529-533`；处理在 `OsuGame.cs:1636-1657`，切皮肤时另有一条追踪设置提示条，见 `OsuConfigManager.cs:291-303`）。我们只在改键表里登记了 `randomSkin`，没有处理器，也没有上一个/下一个。归给 **38f**（全局动作处理器与 OSD、提示条本就是一张票的范围）。

10. **故事 25 的涟漪默认值照官方改**：故事写「设置里可开，**默认关闭**」，官方 `osu.Game.Rulesets.Osu/UI/Cursor/CursorRippleVisualiser.cs:22` 是 `new Bindable<bool>(true)`——**默认开**。实现（17c）照官方默认开，spec 文字在关票时改。同一轮核过 `PlayfieldBorder.cs:26-27` 的 `corner_length = 0.05f`、`corner_thickness = 2` 与 `fade_duration = 500`，与 Q20 的裁定一致。
11. **故事 524 的「skin.json 一类」不存在**：官方没有叫 `skin.json` 的文件。机制是**每个可换肤容器一个同名 JSON**——`MainHUDComponents.json` / `SongSelect.json` / `Playfield.json`（`osu.Game/Skinning/Skin.cs:130-137` 的 `$"{skinnableTarget}.json"`，枚举三值见 `GlobalSkinnableContainers.cs:11-24`），解析成 `SkinLayoutInfo`。39i 做这一层，不发明 `skin.json`。
12. **故事 154 的连带**：`src/scoring/modScoreMultiplier.ts` 的 osu! 表有 NF 的 0.5，SD / PF 只有一行注释占位、没有表项。这两个 mod 上面板时（22e）按官方把倍率表补齐——属 11 号票的范围，随 22e 一并核。

## 关票（2026-10-14）

**验收条件逐条**

| 条件 | 结果 |
| --- | --- |
| 1 541 条每条一行、故事号连续不重不漏 | ✅ 合并表 541 行；三份 `check.txt` 与合并校验各 0 条结构问题、0 条引用问题（行号越界与文件不存在都查过） |
| 2 每条「已交付」能指到 `file:line`，每条「裁定不做」有出处 | ✅ 307 条 `delivered` 全带证据；8 条 `ruled-out` 全带 spec 行或 Q 编号 |
| 3 leader 抽查每类 ≥5 条 | ✅ 每类 5 条（共 30 条）逐条回源头核，无一条不符；明细见 [`45-audit/README.md`](../lane-reports-2026-10-01/45-audit/README.md)「leader 抽查」一节 |
| 4 每组缺口已成票或并入，DEBTS 有对应行，D116/D117 交出去 | ✅ 28 张新票 + 6 处并入；D116 → 22h，D117 → 22e/22f/22g/22h/22k，追加 D124–D160 |

**销票前跑的机器核对（都在工作树实况上跑，不看计划表）**

1. **反向审计**（`45-audit/reverse-check.mjs.txt`）：165 条 `partial` / `uncovered` → 新票 150 + 并入 15，**指不到 0 条**。这一跑当场查出 `plan.tsv` 漏写的 6 条故事（60 / 61 / 119–122 / 125 / 506 被「58 59」式连写掩盖），已补。
2. **DEBTS 覆盖**：165 条缺口逐条能在 DEBTS 里查到行与承接票，**未覆盖 0 条**。这一跑查出 12 条只在范围写法里被带过（「58–63」式），已逐条写明。
3. **票面点名**（`verify-45-tickets.tmp.mjs`）：165 条缺口逐条在其承接票的**正文**里被点名，**缺 0 条**，且票面故事列与 `plan.tsv` 无冲突。
4. **账本审计** `audit-debts-vs-readme.py`：A / B / C / D 四节**全空**（155 行 DEBTS × 134 行票表）。

**定死的归属冲突**（原始 plan 里两处会写两遍）

- 故事 **61**（taiko Relax）→ **22g**：与 RX 同一份自动点击语义（官方 `TaikoModRelax : ModRelax, IApplicableToDrawableHitObject`）。
- 故事 **125**（mania Mirror / Random）→ **22f**：与 MR / RD 同一份物件变换，`applyModsToBeatmap.ts` 同一处。
- 两处都只在票面留一行指针，不重述实现细节。

**过程中改正的三处前提**（都写了出处）

- 故事 25 的涟漪：官方默认**开**（`CursorRippleVisualiser.cs:22`），spec 文字「默认关闭」错。
- 故事 524 的「`skin.json`」：官方**没有**这个概念，真实机制是每个可换肤容器一个同名 JSON（`Skin.cs:130-137`）。
- 故事 332 的语言预选：**不在首启屏里猜**，猜发生在框架 locale 一层（`OsuGameBase.cs:180,317,443`）。

**审计留下的边界**（写在 `45-audit/README.md`，不重复）：对账是快照，55 条 `in-flight` 依赖未关的票，那些票面若改窄会失效；「已交付」只证明能指到实现，不证明玩家用得到。
