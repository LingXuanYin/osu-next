# 34d：选歌页搜索语法、排序与星级范围滑块（追加票）

**Status:** done

**阻塞于**：**43f 已关**，无未关的阻塞票。滑块部分动 `SongSelect.svelte`，排在 43 系列串行链末尾；纯函数部分（`songSelectFilter.ts`）可先做。
**性质**：功能 parity（功能）。**起因**：45 号对账（2026-10-14）查出 spec 故事 203、204、205、483、487 从未开票，故事 134、202、207 部分交付。

## 现象

`src/screens/songSelectFilter.ts` 现在是官方语法的**子集**：

- **数值键**（`:166`）只有 `star/ar/od/cs/hp/bpm/length`；`KEY_ALIASES`（`:144-163`）有 `star/stars/sr/ar/od/cs/hp/dr/bpm/length/creator/author/mapper/artist/title/diff/source/tag/lastplayed`。
- **缺**：`divisor`、`status`、`created`/`submitted`、`played`、`ranked`（故事 202）。
- **缺 mania 专属语法**（故事 204、134、483）：没有 `key:` / `keys:` / `ln>`。故事 483 要求 `keys=N` 还要支持 `<` / `<=` / `>` / `>=` / 逗号列表。
- **没有方括号解析**（故事 203）：粘贴 `Artist - Title [Insane]` 时方括号里的内容应被识别成难度名筛选。官方 `FilterQueryParser` 有这条。
- **排序缺「来源」**（故事 207）：`SortMode`（`src/screens/songSelectFilter.ts:401` 一带）没有 Source；其余维度齐。
- **没有星级范围滑块**（故事 205、487）：`SongSelect.svelte:2314` 的筛选栏只有文本框、排序、分组；**43f:24 自陈本仓没有难度滑条且没计划建**。
  - ⚠️ **故事 205 的 BPM 滑块要先核官方有没有**（plan.tsv 的 filenote 点名）。见「待核」。

## 待核（开工时先做）

- **官方有没有 BPM 范围滑块**：故事 205 要求星级与 BPM 两个滑块。官方 `FilterControl.DifficultyRangeSlider.cs` 已核实存在；BPM 滑块是否存在要回参照树读 `FilterControl.cs`。**若官方没有 BPM 滑块，票面记为「官方无对应物」，只做星级滑块并在验收里写明这条偏离。**
- 故事 487 的「滑块停在最大值不计入筛选」对齐官方 `IsDefault` 语义——核实 `DifficultyRangeSlider` 里 `IsDefault` 的判定是不是「拉到顶端」。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Screens/Select/FilterQueryParser.cs`：**每个关键字的精确语义**——`divisor`（BPM 除数？与 mania 的关系？）、`status`（哪些值）、`created` / `submitted`（两个都做吗？本地谱面有这两个时间点吗？）、`played`、`ranked`。逐条抄。
   - **方括号语法**：`Artist - Title [Insane]` 的解析规则（方括号一定是难度名吗？多个方括号怎么办？与现有的 `diff:` 键怎么并存？）。
   - mania 的 `key:` / `keys:` / `ln:`：`osu.Game.Rulesets.Mania/ManiaFilterCriteria.cs`（已核实存在）。`ln>` 的语义（长条占比？）。
   - `osu.Game/Screens/Select/Filter/SortMode.cs`：官方全部的排序维度，确认 Source 的准确语义（艺术家？来源网站？）。
   - `osu.Game/Screens/Select/FilterControl.cs` + `FilterControl.DifficultyRangeSlider.cs`：滑块的范围、步进、`IsDefault` 语义、与搜索框的关系（同时生效还是互斥）。
2. **纯函数部分先做**（`songSelectFilter.ts` + 单测）：所有语法解析。
3. **滑块部分**：`SongSelect.svelte` 的筛选栏加星级滑块（+ BPM 滑块若官方有）。⚠️ **43f:24 自陈「没计划建」——本票是推翻那条自述的票，开工时要在 43f 的票面或本票写明这条范围变更。**
4. **排序**：加 Source。

## 验收条件

1. 规则表逐条带出处，含每个关键字与官方语义的对照。
2. 单测：每个新关键字各一条（含边界：无效值、空值、与别的键组合、比较符）；方括号解析若干夹具；`keys=N` 的 `=`/`!=`/`<`/`<=`/`>`/`>=`/逗号列表全覆盖。
3. 🔴 **端到端从真实入口**（首页 → 选歌）：在搜索框里打一个 `keys=4`，读列表真的被筛过（数量与内容，不是只读筛选状态）；打 `Artist - Title [Insane]` 读难度名被识别；拖星级滑块到底读不筛掉高星谱面。三处各自拔线必须红。
4. 回归：34 / 34b 的选歌搜索 spec、`tests/song-select-lastplayed-search.spec.ts`、43f 的筛选栏 spec；`npm run check` 退出 0。
5. 视觉循环 ≥3 轮：滑块在筛选栏里的比例与三档视口。

## 红线 / 约束

- port 块：**42500**。
- `src/screens/SongSelect.svelte` 排在 43 系列串行链末尾。
- **前提待核**：故事 205 的 BPM 滑块——官方是否存在未核实前不得写进「要建什么」当既成要求。

## 范围追加（2026-10-17，leader 审 43o 第 5 轮，DEBTS D200）

- **同一个数值键写两次，要合成一个区间**。
  - 官方 `StarDifficulty` 等数值键是 `OptionalRange`（`osu.Game/Screens/Select/FilterCriteria.cs:27`）。每个条件只改它的一端：`>` / `>=` 写 `Min`，`<` / `<=` 写 `Max`，`=` 两端都写（`osu.Game/Screens/Select/FilterQueryParser.cs:334-379`）。所以 `star>2.5 star<5` 是 [2.5, 5]。
  - 本仓 `parseSearchQuery` 每个键只存一个 `{op, value}`，后一个条件覆盖前一个。复现见 `lane-reports-2026-10-01/43o-evidence/leader/range-probe.out.txt`：`star>2.5 star<5` 解析成 `{op:'lt', value:5}`。
- **做法**：数值键改成与官方同构的区间——Min、Max、两端各自是否闭区间、`InvertRange`——逐个条件更新同一个区间。容差与闭区间的规则沿用 `numericMatch` 头注释里已经对过官方的那几条。
- **验收追加**：
  - 单测：以下组合各对照一次官方语义（官方行号写进用例名或注释）：
    - `>` 加 `<`；
    - `>=` 加 `<=`；
    - `=` 之后再 `>`；
    - `!=` 之后再接别的条件（官方每次更新都先把 `InvertRange` 置回 false，`:339`）。
  - 端到端：在搜索框里打 `star>2 star<4`，读列表里真的只剩区间内的难度。数量和内容都要读，不能只读筛选状态。

## 补充（2026-10-29，leader）

- 承接 DEBTS **D324**：选歌列表的谱面长度（`osz.ts` 的 `estimateLengthMs`）取的是最后一个物件、滑条取起点，官方是到所有物件结束时刻的最大值（`IBeatmap.cs:189-204`）。按长度筛选、排序都读它，本票一并改，配单测（滑条结尾、mania 长条不是最后一个的两种谱面）。

## 派发（2026-10-29，leader）

- 第一阶段派出，不开浏览器，haiku max，[brief](../lane-reports-2026-10-01/34d-evidence/seg1-brief.md)。工作树 `.claude/worktrees/34d`，分支 `lane/34d`，起于集成分支 `1b308d00`。
- 拆段：纯函数（搜索语法、区间、排序「来源」）、谱面长度、旧数据重建放第一阶段；星级滑块要改 `SongSelect.svelte`，放第二阶段，排在选歌页串行链之后。
- **旧数据**：已导入谱面的 meta 是导入时算的，长度是旧算法，新关键字要的字段也没有。照官方 `BackgroundDataStoreProcessor.cs` 按版本号触发重算的思路，给 meta 加版本号，启动对账时版本低的从 raw 重建（复用 `library.ts` 现有的重建分支）。
- 依赖在线信息的关键字（状态、上架与提交时间）：本仓没有在线信息，照官方对「没有在线信息」的谱面给的值处理，规则表写明。
- 查过各道的三点 diff，没有别的道在改 `songSelectFilter.ts`、`osz.ts`、`library.ts`。

## 第一阶段中途裁定（2026-10-29，leader）

实现方中途中断，掐断前把六个待裁定点写进了 `lane/34d` 工作树的 `.tmp/34d/evidence/seg1/notes-06-blockers-for-leader.txt`。leader 回源核过第 2、3、6 点：`IBeatmap.cs:189-206`（长度 = 所有物件结束时刻的最大值 − 第一个物件的起点），`BeatmapCarouselFilterGrouping.cs:155-166`（按来源排序照常成组）。

1. **meta 版本号挂在每份难度的 meta 上**（实现方的 B 案）。导入与重建都经 `library.ts` 的 `buildStoredDifficultyMetas`，挂在这里不用改 `import.ts`（10b 在改）。对账时一组里任何一份缺版本号或版本低，就整组从 raw 重建。
2. `osz.ts` 从 `src/modes/osu/sliderObjects.ts` import `buildSliderModel` 取滑条结束时刻：允许，与 `songSelectDetails.ts:72-79` 同一份算法。
3. `star>N`、`star<N` 等照官方改成开区间：接受。边界上的谱面从显示变成隐藏，这是对齐官方，单测钉住。
4. `ranked`、`created`、`submitted`、`status`：照官方语法解析；本仓没有在线信息，本地谱面这些字段为空、状态为 None，所以带这些条件的筛选照官方不匹配（`status!=ranked` 照官方匹配全部）。接受。
5. `DifficultyMeta.source` 设为可选：接受，旧记录缺这个字段。
6. 授权改 `src/screens/songSelectCarousel.test.mts`：`Record<SortMode, string>` 补 `source` 一行，与 artist、creator、bpm 同样成组；排序列表与三个计数照算。只改这几处。

接着派一位新的实现方，做完第 1、6 条与对账的拔线，交第一阶段报告。

## 第一阶段审查（2026-10-29，leader）

接手的实现方交了第一阶段：检查链退出 0，单测 4352 条。leader 在 `lane/34d` 上逐文件单独跑过：`library.test.mts` 8/8、`songSelectFilterKeywords.test.mts` 53/53、`songSelectFilter.test.mts` 85/85、`osz.test.mts` 11/11、`songSelectCarousel.test.mts` 58/58。按路径提交为 `lane/34d` `43ceea24`（新 spec 与 helper 一并提交，未跑，第二阶段开浏览器）。证据在该工作树的 `.tmp/34d/evidence/seg1/`，第二阶段收尾时入库。

1. **`ln` 对旧记录不匹配**（`songSelectFilter.ts:763`，brief 外的改动）：接受。旧记录没有 `longNotePercent`，按「没有值可比」处理，与 `divisor` 同一口径；对账按 meta 版本号重建之后，旧记录会补上这个字段。
2. **选歌轮播单测的标题计数**：接受，只是补了 `source` 一组之后的计数。
3. **`keys`、`ln` 只对 mania 谱面生效，非 mania 谱面在条件存在时不命中**：接受，依据补上（实现方标的是「未核」）。官方 `ManiaFilterCriteria.Matches`（`osu.Game.Rulesets.Mania/ManiaFilterCriteria.cs:26-34`）只在选中 mania 时参与过滤，非 mania 谱面在那里是转谱，列数由转谱算出；本仓没有转谱（spec Q39），非 mania 谱面没有可比的列数。选中别的模式时，官方把 `keys=4` 留在自由文本里，同样什么都匹配不上。两条路结果一样：不命中。
4. **键位 mod 相关的分支不移植**：官方 `TestKeysNotEqualMultipleValues` 等用例的最后一段带 `ManiaModKey1`，列数随 mod 变。spec Q39 定了键位 mod 和 Dual Stages 只对转谱生效，本仓恒不生效，这几段没有对应的路径。
5. **修复轮 1**（不开浏览器，haiku max，[brief](../lane-reports-2026-10-01/34d-evidence/seg1-fix1-brief.md)）：
   - 移植官方 `FilterQueryParserTest.TestDifficultySearch` 的全部 19 个用例（`osu.Game.Tests/NonVisual/Filtering/FilterQueryParserTest.cs:481-530`），夹具就是用例里那 7 个（标题，难度名）；
   - 移植 `ManiaFilterCriteriaTest.TestKeysNotEqualMultipleValues` 不带 mod 的三段（`:95-117`），以及 `TestLnsGreaterOrEqual` 剩下的几段（`:252-296`）；
   - `songSelectCarousel.test.mts` 两处排序清单（`:789`、`:873`）补 `source`，计数照算；
   - 用例与官方不一致的，先停下报 leader，不改用例去迁就实现。
6. **第二阶段的回归清单**：票面原先写的「34/34b 系列」在本仓没有这些文件。改成所有用到选歌页搜索框（`search-input`）的 spec：34d 新 spec、35c、42、43c（两份）、43d、43e、43f、43g、43h、43j、43l、43m-c、43m、43o、46a、`shell-toolbar-jukebox`、`song-select-lastplayed-search`。

## 修复轮 1 审查（2026-10-29，leader）

实现方报告写在返回文本里，证据在 `lane/34d` 工作树的 `.tmp/34d/evidence/seg1-fix1/`。接受，提交为 `lane/34d` `<pruned>`。

- 官方 `TestDifficultySearch` 剩下的 15 条在官方 7 谱夹具上逐字移植；`keys!=1,3,5,7` 不带 mod 的三段；`lns>=` 四段（百分比照官方 `ManiaFilterCriteria.cs:122-128` 换算）。轮播两处排序清单补 `source`，组合数 80 → 90。没有与官方不一致的用例，产品代码没动。
- leader 复核：逐文件复跑 `songSelectFilter.test.mts` 102/102、`songSelectCarousel.test.mts` 58/58。之前已移植的 4 条（`[Favourite]`、`Title1 [Diff]`、`Title1[Diff]`、`[Diff in title]`）用的是自己的小夹具，leader 在副本里拿官方 7 谱夹具再跑一遍，4 条都过。拔线：副本里让 `ln` 条件恒放行，红 4 条（`lns=` 边界、容差、`lns>=` 负例、非 mania 不命中），说明新移植的正例之外有负向对照。副本已删。
- 留给第二阶段的小改（机械，写进第二阶段 brief）：`songSelectFilter.test.mts:516` 的用例名写的是 `lns>=0.1`、跑的是 `lns>=1`，改名；方向按钮单测的 `SORT_MODES`（`:192`）补 `source`；上面 4 条并进官方 7 谱夹具的表。

## 第二阶段（brief 已写好，2026-10-29，leader）

[brief](../lane-reports-2026-10-01/34d-evidence/seg2-brief.md)，haiku max，开浏览器，排在浏览器队列第 25 项（32c 并入之后）。内容：

- 星级范围滑块照官方（`OsuConfigManager.cs:49-50` 两端与步进、`FilterControl.cs:155` 最小间距 0.1、`:313-317` 默认值不写进条件、上界默认显示「∞」）；滑块区间与 `star` 关键字是两个区间，同时生效。官方没有 BPM 滑块（第一阶段规则表 G5），票面「待核」结案，不做。
- **范围变更**：43f 票面第 24 行把「没有难度滑条」列为本仓控件集与官方的差异之一，照那时的控件集定外观。本票照 spec 故事 205、487 建星级滑块，补上这项差异；43f 的外观裁定对新控件照样适用（照结构不照像素）。
- 排序下拉加「按来源」。
- **排序方式、分组方式照官方记住**（DEBTS **D330**，2026-10-29 leader 写 brief 时查出）：官方存进设置（`OsuConfigManager.cs:52-53`，`FilterControl.cs:227`、`:430`），本仓是页面状态（`SongSelect.svelte:437`、`:440`），离开选歌页就回到默认。同改 `SongSelect.svelte` 的筛选栏，并进本票第二阶段。
- 修复轮 1 留下的三处单测、新 spec 首跑与拔线、视觉循环、回归（「第一阶段审查」第 6 条的清单）。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `7b54179e`。impl/34d c71c86fb（含 lane/34d 第一阶段与修复轮 1）；并入后 leader npm run check 7317/7317、impeccable detect --json（StarRangeSlider.svelte、SongSelect.svelte）[]；tests/34d-search-syntax.spec.ts 6/6（--gpu）；视觉三轮（1280×720、1920×1080，第 3 轮加 1024×768）。未取得先红：filteredRows 接滑块值、setSetting 接线、range oninput（只有端到端能证）。BPM 滑块官方没有，不做。发现：官方比较星级前 FloorToDecimalDigits(2)，本仓 star 关键字比原值（滑块不受影响）；端点双击复位未做。回归交门禁：43c（改了 FILTER_ROWS 未跑）、43f、43d、35c、42、43e、43g、43h、43j、43l、43m、43o、46a、shell-toolbar-jukebox、song-select-lastplayed-search、32d-settings-entries。
