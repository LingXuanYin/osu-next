# 43i：选中mods驱动星级与本地排行过滤

**Status:** done

**状态**：✅ 2026-10-14 关闭（`d7c8d703`，见 README）。下面这句是开票时的状态：未开工。2026-10-14 leader 开工前核对后重划了范围，以文末「裁定（2026-10-14，leader，开工前）」为准。
**阻塞**：43h ✅（同一SongSelect文件）；**22c** ✅（mod 星级的数值以它为准）；**22d**（D119：显示要收敛到的 `applyModsToDifficulty` 先与官方逐项一致，D118）。**起因**：D72/D73；43d当前只保留明确无mod星级和既有本地排行。

## 官方与范围

固定pinned-b11b274d：BeatmapTitleWedge.DifficultyDisplay.cs:254读difficultyCache bindable；BeatmapDifficultyCache.cs:76-89,126-145,260-264将当前ruleset/mods与settings变化接入重算。BeatmapDetailsArea.Header.cs:75-83,109有SelectedMods toggle/config；BeatmapLeaderboardWedge.cs:245-253对Local同样传选中mods过滤。

接入选中mods的真实星级/计算中/错误状态与请求失效、缓存key；复用已移植难度模块，不新造公式。接入本地排行selected-mods条件并保留Date/Score、回放、清空语义。没有后端不是不做本地条件的理由。开工先亲验规则/mod比较与统计更新边界，缺数据不以0伪装结果。

## 验收

选图/切mods/settings/快速切图异步旧结果不覆盖；真实数值golden与UI显示、关闭过滤/按选中mods过滤两组本地成绩夹具，均有拔线。计算开销与缓存策略按真实云测记录，不宣称性能；现有43系列与成绩回归按触及边界串行，strict类型与check均走云端。关票核销D72/D73，视觉编辑反馈如实登记。

## 范围追加（2026-10-07，DEBTS D80 / D81，由 43d 对抗性核实转来）

1. ~~**D80 排行榜成绩列表外观**~~（2026-10-14 拆到 [43p](43p-songselect-leaderboard-look.md)，本票不做）：43d 沿用 29 号票的 `LeaderboardPanel`（表格式行）。官方 `BeatmapLeaderboardWedge` 是斜切滚动列表（`Shear = OsuGame.SHEAR`、左内边距 80、底部留 3 张卡高）配 `BeatmapLeaderboardScore` 成绩卡，个人最佳栏带 `WedgeBackground`（`osu.Game/Screens/Select/BeatmapLeaderboardWedge.cs:104-175`）。本票改本地排行过滤时一并把列表外观移植过来（规则表带 `file:line`，视觉循环 ≥ 3 轮，PNG 入 `<remote-share>/evidence/43i/`）；个人最佳栏按 43d 规则表 `official-rules.md:90` 的裁定（本地单用户、不重复 PB 栏）先复核再决定。
2. **D81 无红线谱面的 BPM**：官方 `BPMMaximum` / `BPMMinimum` 回落到 `TimingControlPoint.DEFAULT`（60 BPM，`osu.Game/Beatmaps/ControlPoints/ControlPointInfo.cs:94-102`），我方 `src/screens/songSelectDetails.ts:59` 显示「—」。改成照官方回落，单测加一条无红线夹具。

关票核销 D81（D80 随 43p 核销）。

## 裁定（2026-10-14，leader，开工前）

依据：leader 逐段读了下列官方出处（`pinned-b11b274d`）。上面「验收」段里「按真实云测记录」「strict类型与check均走云端」这类执行地点的说法，已被所有者 2026-10-12 的本机裁定取代（`CLAUDE.md`「执行环境」）。

1. **数值以 22c 为准**。开工核对查出两件事：
   - 难度计算器根本不应用 HR / EZ（D112）；
   - taiko 开 HR / EZ 时转谱读的是烤过的难度（D111，游玩同样受影响）。
   两件都交 22c 修，并用官方实跑 oracle 验收。本票只负责「选歌页显示的星级 = `calculateDifficulty(原谱, 模式, 当前 mods)` 的结果」，以及下面第 2 条的跟随语义。
2. **D72 的范围照官方扩到轮播难度行**：
   - 标题楔形（`osu.Game/Screens/Select/BeatmapTitleWedge.DifficultyDisplay.cs:254`）和轮播的难度面板（`PanelBeatmap.cs:245`、`PanelBeatmapStandalone.cs:269`）都跟随当前 mods，计算延迟都是 `SongSelect.DIFFICULTY_CALCULATION_DEBOUNCE = 150` ms（`SongSelect.cs:76`）。
   - 跟随语义照 `osu.Game/Beatmaps/BeatmapDifficultyCache.cs`：
     - 初值取导入时存下的无 mod 星级作近似（`:134-138`）；
     - 没有缓存时先等计算延迟再算；
     - mods 变化时取消在途的计算，所有跟随方按新 mods 重新请求（`:76-98`、`:209-243`）；
     - 被取消的结果不写回（`:270`）；
     - 算失败时保留原值（`:274-275`），失败不进缓存（`:196`）；
     - 缓存键 = 难度身份 + 模式 + 按缩写排序的 mods（`:371-401`），只在本次会话内有效（`:34`）。
   - 轮播行离开可见范围就取消它的请求（官方面板回收时取消）。
   - 排序和星级筛选照官方仍用无 mod 星级（`BeatmapCarouselFilterSorting.cs:78,139`、`BeatmapCarouselFilterMatching.cs:81,143`）。
3. **不做单独的「计算中 / 错误」界面**。官方在计算期间显示近似值，失败时保留原值并记日志，没有这两种状态的界面。上面「官方与范围」段里的「计算中/错误状态」按这一条理解。「缺数据不以0伪装结果」仍然有效：近似值本身未知（导入时没算出来）时照旧显示「未知」。
4. **D73 照官方**：
   - 排行标签页的控件里加「Selected Mods」开关（`BeatmapDetailsArea.Header.cs:75-84`）。开关状态持久化（`:109`；默认关，`OsuConfigManager.cs:46`）。
   - 过滤（`osu.Game/Online/Leaderboards/LeaderboardManager.cs:178-193`）：没选 mod 时只留无 mod 成绩；选了 mod 时，按缩写集合完全相等过滤。
   - 刷新时机（`BeatmapLeaderboardWedge.cs:200-222`）：切开关就重新取成绩；mods 变化只在开关打开时重新取。
5. **D80 拆到 43p**：本票是数据正确性，验收靠数值与夹具；D80 是整块界面移植，验收靠视觉循环。
6. **D81 不变**。

## 范围追加（2026-10-14，DEBTS D119，由 22c 关票转来）

7. **详情的 CS / AR / OD / HP 改取单一出处**：
   - `src/screens/songSelectMods.ts:158` 的 `applyDifficultyMods` 是 HR / EZ 公式的第二份独立移植（文件头写明「独立移植一份而不是 import」），没有 float32 语义。
   - 22c 之后，公式的单一出处是 `src/mods/applyModsToBeatmap.ts` 的 `applyModsToDifficulty`；22d 关票后它与官方 `IApplicableToDifficulty` 逐项一致（D118）。
   - 显示层只保留官方显示独有的那一层：`Ruleset.GetAdjustedDisplayDifficulty` 的变速换算，以及 mania 把 HR / EZ 乘在判定窗上再反推 OD（`osu.Game.Rulesets.Mania/ManiaRuleset.cs:427-451`）。
   - 显示值逐项对照改前；有变化的，每一处写明官方出处。

## 关票（2026-10-14）

实现 sonnet xhigh，起点 `fc011f1`；[报告](../../lane-reports-2026-10-01/43i-report.md)、[证据](../../lane-reports-2026-10-01/43i-evidence/)（118 文件）。

验收：

| 条件 | 结果 |
| --- | --- |
| 规则表逐条带出处 | 模块头注释逐条列 `file:line`（`BeatmapDifficultyCache` 11 处、`SongSelect.cs:76`、`PanelBeatmap.cs:245,267-272`、`LeaderboardManager.cs:178-193` 等） |
| 单测 | `songSelectStarRating.test.mts`(13) + `scoreModFilter.test.mts`(6) + `songSelectRawBeatmap.test.mts`(10，leader 关票时补) + 改动到的两个测试文件共 **53 条全过**（leader 复跑 `node --test`）；`RawBeatmapLoader` 的在途去重与会话缓存各做一次拔线（1 红 / 4 红） |
| 端到端 | `tests/43i-songselect-mod-star-rating.spec.ts` 12/12（1.7 min），其中 2 条另跑 `--repeat-each 4` 各 8/8 |
| 拔线 | 16 组变异只在 `mut-copy` 副本里做；**12 条用例每条都至少被一组变异打红** |
| 视觉循环 | 3 轮，预测先落盘，34 张 PNG 逐张开过，leader 亲自抽看 3 张 |
| 回归 | 29 个 spec：基线 195 过 / 0 红，终稿 195 过 / 0 红，逐文件计数一致 |
| `npm run check` | 退出 0 |

核销 D72、D73、D81、D119；另登记 D162（`RawBeatmapLoader.forget()` 零调用点，交 43o）。轮播行副标题星级在 1024×768 下被省略号截断（基线如此）另立 **D161**，交 43o。

**一处判别力缺口（已定性，不是未完成）**：`m15`（撤销 D119 → 换回 HEAD 的 `songSelectMods.ts`）端到端全绿，只有逐位单测抓到（2 红）。leader 实测：旧公式（纯 double）与新公式（`applyModsToDifficulty` 的 float32 语义）在 CS 1.0–20.0、HP 1.0–10.0 步长 0.1 上 `toFixed(2)` 无一处不同 ⇒ 两位小数的显示层在**原理上**分辨不了这两份公式；「旧公式已被换掉」只能由逐位单测钉住。
