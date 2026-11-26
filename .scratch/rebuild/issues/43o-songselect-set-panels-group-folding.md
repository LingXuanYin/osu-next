# 43o：轮播的谱面集面板与分组折叠（spec 故事 208、213）（追加票）

**Status:** done

**阻塞**：**43l**（同一文件 `src/screens/SongSelect.svelte`，必须串行）。排在 43m（键盘遍历）、43n（面板选中态与过渡）之前：这两张票的集合 / 分组语义和面板间距都建立在本票的列表结构上。
**性质**：功能与观感 parity（列表结构）。**起因**：DEBTS **D108**（2026-10-14 leader 审 43g 时查出）。

## 现象

- 本仓轮播一行一个难度。分组模式下的分组标题只是一行标签：不能点，不能收起或展开。
- spec 故事 213「点开谱面集卡片能展开显示每个难度、用小色块条一览星级高低」和 208「按上述维度把谱面折叠分组显示而不是一份份平铺」都没有交付。
- 34 号票的「What to build」写了「谱面集卡片与难度行」，但它的验收清单里没有这一条，关票时也没有交付，之后一直没登记。

## 官方（`pinned-b11b274d`；实现方开工时逐行亲验）

- `osu.Game/Screens/Select/BeatmapCarouselFilterGrouping.cs:154-166` `ShouldGroupBeatmapsTogether`：
  - 按难度排序、按难度分组、按成绩等级分组、「按最近游玩排序且按最近游玩分组」这几种情形下，难度单独成行；
  - 其余情形（包括默认按标题排序），同一谱面集的难度收在集合面板下。
  - ⇒ 本仓现在的平铺只对应前一种情形。
- 面板高度（单位）：
  - `PanelBeatmapSet.cs:39` 集合面板 72（45 × 1.6）；
  - `PanelBeatmap.cs:36` 集合内的难度面板 45；
  - `PanelBeatmapStandalone.cs:32` 单独成行的难度面板 72；
  - `PanelGroup.cs:29` 分组标题 54。
  - 分组的可见性见 `BeatmapCarouselFilterGrouping.cs:126,140`。
- `osu.Game/Screens/Select/BeatmapCarousel.cs:353-395` `HandleItemActivated`：
  - 点分组标题：展开它，或收起已展开的那个；
  - 点集合面板：选它的推荐难度；
  - 点难度：选中它，或者它已是选中项时开局。「已选中再点 = 开局」这一条归 43m（输入），本票不做。
- 集合面板展开后的难度面板、星级色块：`PanelBeatmapSet.cs`、`PanelBeatmap.cs`，开工时亲读。

## 要建什么

1. **官方规则表**：哪种排序 / 分组下成集合面板、展开与收起的规则、推荐难度、各面板高度，逐条带 `file:line`。
2. **列表结构**：
   - 集合面板、集合内的难度面板、分组标题，照官方的层次与高度。
   - 43g 的虚拟列表假设行高统一（D74）；面板高度不一后，内容坐标与可见范围要改成按前缀和计算。
   - 滚动几何仍只有 `songSelectLayout.ts` 的 `carouselGeometry` 一份；43g 的居中、首尾留白、弧形偏移照常成立。
   - 43g 用 `carouselScrollTarget` 的 `toTopOfItem` 照官方 `BeatmapCarousel.GetScrollTarget`（`:684-701`）回落到展开的集合或分组；本票有了真正的展开态以后，要按官方语义重新核对这条回落。
3. **分组折叠**：照官方，同一时刻只展开一个分组。
4. **谱面集内的难度顺序照官方**（2026-10-14 由 43h 查出）：按集合显示时，集内先按 ruleset、再按星级（`BeatmapCarouselFilterSorting.cs:40-46,134-142`），集合之间按聚合值排序。离线时「推荐难度 = 显示顺序里的第一个难度」（43h 的随机与 35c 的回落都用它）取决于这个顺序。
5. **分组可折叠后，随机只在展开的分组里取样**（`BeatmapCarousel.cs:1022-1029,1068-1076`）：43h 按「分组全部展开」实现（`src/screens/songSelectRandom.ts`），本票落地折叠后改成照官方，并补判别测试。
6. **不改筛选逻辑**；集外的排序规则不动（集内顺序见第 4 条）。
7. 43h（随机）、43i（星级与排行）、43l（搜索框常驻焦点）落地的行为不得回退。

## 验收条件

1. 规则表逐条带出处；另附输入表，覆盖每种排序 × 分组组合下是否成集合面板。
2. 新 spec，覆盖集合面板展开 / 收起、推荐难度、分组折叠、各面板高度随 u。每条都有拔线对照，必须红。
3. 视觉循环至少 3 轮，预测先落盘。
4. 回归：43g、43f、43d 的 spec 与 43c 的 20 份清单。`npm run check` 退出 0。

## 裁定（2026-10-16，leader，审第一阶段报告后）

第一阶段报告全文在 [`43o-evidence/phase1-design.md`](../lane-reports-2026-10-01/43o-evidence/phase1-design.md)，下文的 R、Q、N、M、U 编号都指那份报告。

leader 回源头核过的出处：
- `BeatmapCarouselFilterGrouping.cs:154-167,170-200,274-285`；
- `BeatmapCarousel.cs:353-413,509-517`；
- `BeatmapCarouselFilterSorting.cs:27-50,52-131,134-157`；
- `SongSelect.cs:336-340,618-633`；
- `DifficultyRecommender.cs:95-118`（离线时返回 null）；
- `BeatmapSetInfo.cs:41`（`Metadata` 取第一个难度）；
- `MusicController.cs:269`（`playableSet.Value.Beatmaps.First()`）；
- `PanelBeatmap.cs:96-112,211-305`；
- `OsuColour.cs:33-62`、`ColourUtils.cs:18-35`；
- 框架 `Interpolation.cs:258-278`（颜色先 `ToLinear` 再插值，最后 `ToSRGB`）。

1. **认可扁平面板列表、前缀和、单一几何出处的设计（报告 §4.1、§4.3、§4.4）**，以及：
   - 居中触发 2 改为依赖「模型」，不依赖可见层（§4.6）；
   - 新增滚动焦点 `scrollFocus` 与单入口 `activateItem`（§4.5），43m 在它上面做键盘遍历；
   - DOM 契约照 §4.7b，集合面板不用 `ss-row`；
   - R26 里不可见项的 y 不复刻，单测里写明。

2. **展开状态改为派生，不用 `$effect.pre`（改 §4.2）。**
   - 存储的值：`{ groupKey, setKey, anchor }`。`anchor` 是写入那一刻的「选中难度键 + 它所在的分组键」。
   - 生效的展开状态是纯函数：
     - 当前的 anchor 与存储的不同（选中变了，或者选中项所在的分组变了）时，取选中项所在的分组和集合，对应 R17，也覆盖 R19 的重映射；
     - 相同时，取存储的值。
   - 点分组标题时，写入新值，并带上当前的 anchor。
   - 理由：
     - 去掉了报告 §7 第 2 条「`$effect.pre` 与模板求值的先后」这个没验证过的前提；
     - 状态机成为纯函数，放进 `songSelectCarousel.ts`，用表驱动单测覆盖每个转移。

3. **Q2–Q6。**
   - **Q2 数量胶囊**：做（`PanelGroup.cs:96-118,153`），`song-select-lastplayed-search` 的整串相等改为取 `group-header-title`。
   - **Q3 集合面板版式**：照官方两行，标题、艺术家，再下面一行色块。单独难度面板的内容不动。
   - **Q4 集合元数据**：取 `set.sets[0]`，即存储顺序里的第一个难度。依据是 `BeatmapSetInfo.cs:41`。
   - **Q5 单独难度面板的 SpreadDisplay**：并入本票（`PanelBeatmapStandalone.SpreadDisplay.cs:150-229`，`max_difficulties_total = 11`），和集合面板的色块共用同一个取色与色块模型。
   - **Q6 既有 spec 的迁移**：
     - **选歌页功能的 spec**（`35*`、`43*`、`song-select-*`、`library-management`、`local-scores`）在默认的集合面板结构下改写断言。期望值按官方重推，例如 35c 的删除回落照 R23。
     - **43g 的统一几何用例**改在「按星级排序」下继续守，变高几何由 N7、N8 守。
     - **其他 spec**（游玩、点唱机、gen、皮肤、mods），如果只需要选中某个难度，改用一个新 helper：在默认结构下先展开集合，再点难度，例如 `selectDifficulty(page, { set, version })`。不用改排序的写法。
     - `useFlatCarousel` 只用在确实需要逐难度平铺语义的地方，报告逐个说明理由。
     - **注释写法**：每个改动过的 spec 在文件头写一段说明，含原因码 C1–C8 与改法。逐处的「文件:行 → 改动 → 原因」写进报告的表格，不在 spec 里逐行注释。

4. **难度面板的内容（R37）并入本票。**
   - 要做的元素：
     - ruleset 图标：自绘，无彩色，着色用星级文字色（`PanelBeatmap.cs:280-283`）；
     - mania 的变体文字 `[4K]`（`:286-303`，本仓只按谱面的键数）；
     - 难度名、谱师、星级显示；
     - 星级计数器（`StarCounter`，缩放 0.4）。
   - 背景照官方的两层结构：
     - 面板底色 `backgroundBorder` 取星级色；
     - 水平渐变 `diffColour.Opacity(0.25) → 0`（`:274-275`）。
   - 三角纹 `TrianglesV2` 不在本票，见第 7 条的 D195。
   - 本地成绩等级 `PanelLocalRankDisplay` 不在本票，见第 7 条的 D194。

5. **星级取色。**
   - 断点照 `OsuColour.cs:33-48`，取色前四舍五入到两位小数（`AwayFromZero`）。
   - 插值在**线性 RGB** 里做，照框架 `Interpolation.cs:269-278`：用 `color-mix(in srgb-linear, …)`，不用 `in srgb`（改 §4.10）。
   - 颜色只在 `app.css` 的 `--star-*` 里出现一次，TS 只算断点下标与比例。
   - N9 独立重算的时候也要按线性 RGB 算。

6. **把两处集外的排序 / 分组语义并入本票。** 本票本来就要重写排序与分组，分开做会让同一批文件和 spec 再改一轮、再跑一轮回归。
   - **D192 分组**：艺术家、谱师、标题三种分组照官方 `defineGroupAlphabetically`（`:274-285`）：
     - 取集合元数据；
     - 按首字符分成 0-9、A–Z、「其他符号」三类，空串归「其他符号」。
     - 这样就不存在没有标题的空键分组，报告 §3.4 那条随之解决。
   - **D193 排序**：比较器照官方 `compare`（`:52-131`）：
     - 艺术家、标题、谱师取集合元数据；艺术家相同时比标题；
     - 添加日期、最近游玩是新的在前；
     - 平手依次比标题、添加日期（新的在前）、集合 ID。
     - 本仓多出来的「方向」开关保留，作用是把官方顺序整体反过来。
     - 集内顺序仍是 ruleset 再星级，不受方向影响。
   - 两条都登记在 DEBTS，承接方是本票。

7. **转出与登记。**
   - **D110 追加**：激活音 `select-group`、`select-expand`、`select-difficulty`（`BeatmapCarousel.cs:716-747`）与遍历音（`Carousel.cs:807-823`）→ 44。
   - **D194**：面板的右键菜单（`PanelBeatmapSet.cs:228-284`、`PanelBeatmap.cs` 的 `ContextMenuItems`）、点色块「仅看这一集」（`SongSelect.cs:1265-1282`）、难度面板上的本地成绩等级（`PanelBeatmap.cs:122-127`）→ 新票 **43v**，排在 43r（右键菜单组件）之后。
   - **D195**：面板的点击闪光（`Panel.cs:391-394`）与三角纹装饰层（`PanelBeatmap.cs:105-111,277`）→ 43n。
   - D161（星级在 1024×768 被截断）在本票做，N13 照报告。

8. **第二阶段分两段，同一个实现方。**
   - **2a（现在开始）：不开浏览器，不碰工作树。**
     - 为什么不碰工作树：36c 第二阶段占着工作树与浏览器通道，它的 `npm run check` 会扫 `src/**`。
     - 在 HEAD 的副本里做：`git archive HEAD index.html src public svelte.config.js tsconfig.json tsconfig.app.json tsconfig.node.json tsconfig.tests.json | tar -x -C .tmp/43o-wt`。
     - 内容：报告 §4 的全部纯函数模块，包括轮播模型与派生的展开状态、变高布局与可见范围、按集合排序与分组语义（D192、D193）、随机取样池、删除回落（R23）、星级取色、色块模型，以及 `uniqueSetRows` 的代表难度规则。
     - 每个模块配 node 单测，包括 80 格 R1 真值表、展开状态机的每个转移、前缀和对逐项累加的扫描比对。
     - 跑单测变异 U1–U8，再加上第 2、5、6 条新增的部分。
     - 在副本里跑全部单测、`tsc` 与 `svelte-check`。
     - 交付：
       - 文件清单与每个文件的 diff 摘要；
       - 单测结果与单测变异结果；
       - 2b 的接线计划：逐处写出 `SongSelect.svelte` 的改法，以及受影响的既有 spec 清单。
   - **2b：36c 关票后由 leader 放行。**
     - 把 2a 的文件拷进工作树并接线，改写既有 spec。
     - 然后依次做：红绿、浏览器变异 M01–M32（只跑点名的用例，加 1 条对照）、回归、视觉循环、`npm run check`。
     - 回归范围：报告 R1 的 72 份文件取全集，基线和终稿逐文件对照，不缩小。
     - 视觉循环至少 3 轮，预测先落盘，1280×720、1920×1080 两档，再加 1024×768 看 D161。展开收起时的跳位属于 43n（报告 §0 第 5 条），不算本票缺陷。

### 2a 交付与 2b 补充裁定（2026-10-16，leader）

2a 报告全文在 [`43o-evidence/phase2a-report.md`](../lane-reports-2026-10-01/43o-evidence/phase2a-report.md)。
- 纯函数模块与单测在 HEAD 副本 `.tmp/43o-wt/` 里完成。
- 单测 2734/2734；`tsc` 退出 0；41 个单测变异全红，其中 R2c 是补了用例之后才变红的。
- `svelte-check` 有 9 个错误，都在还没接线的 `SongSelect.svelte` 里，由 2b 接线时消除。
- leader 抽查过三处：`compareOrdinalSortByCase` 对照 `osu.Game/Utils/OrdinalSortByCaseStringComparer.cs`，`defineGroupAlphabetically` 对照 `:274-285`，以及派生展开与提交。

2b 照报告 §4 的接线计划做，另外补两条裁定：

1. **anchor 加选中序号，堵住同一批里 A→B→A 的缺口（报告 §3 第 7 条）。**
   - 官方只在选中项真的变了时才调用 `HandleItemSelected`，展开它所在的分组和集合（`osu.Game/Graphics/Carousel/Carousel.cs:115-125`）；重选同一个难度不会重新展开。
   - 做法：
     - 所有写 `selected` 的地方都走一个入口 `setSelected(row)`；
     - 难度键和当前的不同时，`selectionSeq` 加一，相同则不加；
     - anchor 改为「序号 + 选中难度键 + 它所在的分组键」。
   - 这样同一批里 A→B→A 的序号会变，按「跟随选中」走，与官方一致；重选同一个难度序号不变，展开状态不动。
   - `commitExpansion` 可以保留，但正确性不再依赖它。
   - 补单测：同批 A→B→A 跟随选中；重选同一难度不跟随。补变异：序号在重选同一难度时也加一，必须红。
   - 2a 报告提的 MutationObserver 探针仍要跑，作为运行时证据。
2. **点唱机队列的集合顺序保持现状（报告 §3 第 8 条）**：
   - `jukeboxRepresentatives` 传 `sortedRows`，队列顺序不随分组模式变化；
   - 代表难度照官方取存储顺序里的第一个（`MusicController.cs:269`）。

## 裁定追加（2026-10-16，leader，2b 中途，审排序方向标签）

**背景**：2b 的 72 文件回归里 `tests/song-select-lastplayed-search.spec.ts` 翻红，实现方查出是 D193 并入的直接后果：官方对**添加日期**（`BeatmapCarouselFilterSorting.cs:81-82`）、**最近游玩**（`:93-97`）本来就是**新的在前**，其余键升序。本仓的方向开关是整体反转官方顺序（本票「裁定」第 6 条），于是切到这两个键时默认显示「↑ 升序」，实际却是新的在前——**标签与顺序相反**。D193 合并之前这里是一致（旧的在前，正好是升序），所以这个偏差是本票引入的。

**裁定**：标签要说实话，开关语义不变。
- 「把官方顺序整体反过来」保留，不改。状态与参数随语义改名：`SongSelect.svelte` 的 `sortDescending` → `sortReversed`，`sortRows` 的 `descending` 参数 → `reversed`（一个概念一个词：它现在表示「是否反转官方顺序」，不再是「是否降序」）。
- 标签改成反映当前键的实际方向，单一出处：键的官方方向表放在 `src/screens/songSelectFilter.ts`，与 `sortRows` 同文件；由它派生 `effectiveDescending(mode, reversed)` 与那段按钮文案。按钮文案照旧是「升序」/「降序」；
  - 官方默认降序的键（`dateAdded`、`lastPlayed`）：默认读「↓ 降序」（新的在前），点一下读「↑ 升序」（旧的在前）；
  - 其余键：默认「↑ 升序」，点一下「↓ 降序」；
  - 官方那边没有方向开关，这条不涉及官方出处，只要求标签与实际顺序一致。
- 覆盖：单测对每个 `SortMode` × 开关两态，把 `effectiveDescending` 与 `sortRows` 的实际顺序绑在一起断言，防止两者漂移；变异：把标签逻辑改成与键表无关（写死），必须红。
- `tests/song-select-lastplayed-search.spec.ts`：默认态读「↓ 降序」且最新的排最前，点一下读「↑ 升序」且顺序反过来——**标签与顺序都要断言**。2b 已写的「原值 → 新值 + 理由」按本条改。
- 不登记 43n / 43v：默认顺序被改成新的在前是本票做的，标签跟着改正是本票范围，不让错的标签留在 `master` 上。

**对回归的影响**：改的只是按钮文案与一条派生函数，排序顺序、分组、集内顺序都不变。读 `sort-direction` 的 spec 是 `43c-songselect-columns`、`43f-songselect-filter-controls`、`43g-songselect-carousel-scroll`、`43l-songselect-search-hold-focus`、`43o-songselect-set-panels-group-folding`、`shell-toolbar-jukebox`、`song-select-lastplayed-search` 这七份。若 72 份终稿回归已经跑过，改完只需补跑这七份加 `npm run check`；报告里写明 72 份是在改动前还是改动后跑的。

## 裁定追加（2026-10-16，leader，2b 中途，审 43e 对比度回退）

**背景**
- 2b 给难度面板换了新背景：16% 强调色淡染，加一道向右的星级色渐变，透明度 25% → 0。行本身没有不透明底。
- 实现方补了 `tests/helpers/textContrast.mjs`，加上多层、`to right`、预乘插值。补完后两个视口读数相同：
  - 选中行标题 10.30:1；
  - 谱师名 `.ss-row-mapper` 与副行文字 `.ss-row-sub-text` 是 3.46:1。这两处用 `--text-muted`（`--gray-400`），背景相对亮度约 0.041。
- 改动前是 `surface-1` 加淡染，4.95:1。
- 43e 的验收第 1 条要求选中行的标题与副行都不低于 4.5:1。所以这是本票带进来的回退。

**裁定：在本票里改。** 两处改用 `--text-secondary`（`--gray-200`）。证据照下面几条，阈值不放宽：

1. **仪器先证明可信**。
   - 扩展后的仪器跑 43e 的旧测点（激活标签、改前的选中行），读数与扩展前相同，两边并排列出。
   - 在新面板背景上没有文字的地方取至少 3 个点（渐变最浓的左端、中段、右端），把仪器算的合成色和截图像素对照，写明最大差多少级（0..255）。超过 2 级，先查清再用。
   - 渐变按 CSS 实际写的插值色彩空间算。
2. **最坏情况覆盖整个星级色域**。用同一个合成函数写一条 node 单测：
   - 星级 0 到 10，步长 0.1；
   - 在渐变最浓处，即各文字元素左边缘的位置，合成背景；
   - 覆盖选中行可能叠加的状态（选中 + 悬停）；
   - 标题、谱师名、副行文字逐一断言不低于 4.5:1。

   不达标时，报告最低点在哪个星级、读数多少，再改。
3. **43e 的选中行测点逐元素量**：标题、谱师名、副行文字、星级胶囊的字（对胶囊底色）。带文字的元素不能少量。「原值 → 新值 + 理由」逐条写。
4. **拔线**：副本里把两处改回 `--text-muted`，43e 必须红。
5. **视觉循环**加一张选中的难度面板，星级色取最亮的一档，预测先落盘。

## 裁定追加（2026-10-16，leader，2b 中途，审星级胶囊字色）

**背景**
- 本票新加的星级胶囊 `.ss-star-pill` 和难度色条上的 ruleset 图标，字色都取 `--ss-diff-text`。它照官方 `ForStarDifficultyText` 的 6.5 星分界分两档：
  - 6.5 星以下深字，`rgb(0 0 0 / 0.75)`；
  - 6.5 星及以上浅字，`--star-1` 琥珀色。

  见 `osu.Game/Graphics/OsuColour.cs:26,67-76`。
- 官方的分界是给官方色板定的：官方色板中段是亮黄绿，6.7 星以上转成深蓝。本仓色板是 03 号票原创的（`src/app.css` 中 `--star-*` 上方的注释），明暗走向不同：
  - 3.06–3.34 星是一段偏暗的蓝紫；
  - 6.5–7.8 星是亮橄榄色。
- 实现方报出，leader 独立复算（`<leader-scratch>/pill-check.tmp.mts`，色值读 `app.css`，混色在 srgb-linear 里做，对比度另写一遍）：
  - 深档最低 3.52:1，在 3.3 星；
  - 浅档最低 1.02:1，在 6.6 星；7.5 星 1.73:1，8.0 星 2.60:1，8.5 星 4.00:1。

**裁定：字色按对比度取，在本票改。**
- **规则**：两档改为**纯黑 `#000` 与纯白 `#fff`**，每个星级取对比度高的那一档。
- **理由**：对任意底色，`max((L+0.05)/0.05, 1.05/(L+0.05)) ≥ √21 ≈ 4.58`，所以全星级都不低于 4.5:1，以后改色板也成立。leader 复算 0.00–11.00 星（步长 0.01）最低 4.5829:1，在 3.05 星。
  - 任何半透明或非纯色的档（例如黑 75%，或 `--gray-50` 一类近白色）都会让这个下界跌破 4.5，所以不用。
- **分界的出处**：色值仍只写在 `app.css`。`songSelectStarColour.ts` 只保存由色板推出的分界（按复算在 3.06、3.34、7.85 星）。node 单测读 `app.css` 的 `--star-*`，用与 CSS 相同的方式混色（`color-mix(in srgb-linear, …)`，星级先按 `roundStarForColour` 取两位小数），扫 0.00–11.00 星每个两位小数，以及「未知」（按 0 星）。断言两件事：
  1. 表里每个星级的档，都等于两档里对比度高的那一档；
  2. 所取档的对比度都不低于 4.5:1。

  色板一改、分界没跟着改，这条单测就会红。
- **与官方的差异写进报告的「有意差异」**：官方是黑 75% / `Orange1` / 9 星以上文字渐变，本仓是按对比度取纯黑或纯白。原因是本仓色板原创、明暗走向不同；结构上「字与胶囊底形成反差」不变。
- **9 星以上的文字渐变**（官方 `STAR_DIFFICULTY_TEXT_SPECTRUM`，`OsuColour.cs:50-57`）不在本票做。2a 的代码注释里写了「待 leader 登记」，现登记为 **D198**，承接方 **43n**；补做时文字色自选，并同样逐星级不低于 4.5:1。
- **覆盖**：
  - 变异：分界改回 6.5，或浅档改回 `--star-1`，单测都必须红。
  - 43e 的胶囊测点照常在浏览器里量夹具星级，按新档改预期，写「原值 → 新值 + 理由」。
  - 视觉循环里看清夹具里有的每个胶囊和图标。全星级的保证由单测给出。

## 裁定追加（2026-10-16，leader，2b 交付后，D162）

**背景**：D162 是 43i 关票时登记的，承接方本来就是本票，但 brief 漏写了，2b 也没处理。
- `src/screens/songSelectRawBeatmap.ts` 的 `RawBeatmapLoader.forget(contentHash)` 在全仓没有调用点。
- 删除集合、导入替换这两条路径都没接上它。
- D162 那一行给了两个选项：接上，或者删掉这个方法。

**裁定：在本票接上，不删方法。**

- 删除一份集合时，调用一次 `forget(被删集合的 contentHash)`；导入替换掉旧版本时，调用一次 `forget(旧集合的 contentHash)`。
- 位置：`SongSelect.svelte` 的删除路径（`await deleteBeatmapSet(library, id)`，目前在 `:1395`）与导入的 `outcome.kind === 'replaced'` 分支（目前在 `:2513`）。
- 替换路径现在**拿不到旧集合的 contentHash**：`ImportOutcome` 的 `replaced` 只带 `replacedId`，而旧 meta 在 `import.ts` 里已经 `store.meta.del(collision.id)` 删掉了。谁提供这个值，由实现方决定（在 `ImportOutcome` 里加 `replacedContentHash`，或在 `SongSelect.svelte` 里于删除前留一份），但**必须在票面或代码注释里写明选法和理由**。
- 理由：
  - 删掉方法，等于把「旧的解析结果一直留到会话结束」这个泄漏定成设计；
  - 删除和替换正是本票改过的选择生命周期，接上只要几行。

**顺带修一个真缺陷（在途读取的竞态）**：`get()` 在 `await` 之后无条件 `this.resolved.set(key, beatmap)`（`songSelectRawBeatmap.ts:60-62`），所以在途读取期间调 `forget(key)`，解析完成时会把已失效的条目**写回**缓存，`forget` 被撤销。要求：`forget` 之后在途读取不得再落进缓存（例如给 `forget` 记一个代次，`get` 落盘前比对），并给一条**确定性单测**——用可控的 `yieldToEventLoop` 把读取卡在 await 上，其间 `forget`，放行后断言该键不在缓存里、且仍返回解析结果给调用方。

**证据要求**：要证明的是接线本身，只测 loader 的单测不够。
- **端到端**：加一个只读钩子，例如按 `contentHash` 返回 loader 里缓存的条目数，不暴露内容，`dispose` 时成对删除。
  - 先让某个集合的某个难度真的被解析进缓存，比如选中它；
  - 删除这个集合后，它的 `contentHash` 条目数为 0；
  - 导入替换后，旧 `contentHash` 的条目数为 0，新版本可以正常解析。
- **反证**：在副本里分别去掉两处调用，对应断言必须变红。
- **回归**：重跑 `library-management`、`35b-selection-after-replacement`、`35c-selection-fallbacks`、43o 新 spec，以及其他经过删除或替换路径的 spec，再跑 `npm run check`。

## 关票（2026-10-17）

[报告](../lane-reports-2026-10-01/43o-report.md)、[证据](../lane-reports-2026-10-01/43o-evidence/)。实现方交付原文：2a `43o-evidence/phase2a-report.md`，2b `43o-evidence/phase2b-report.md`，D162 与第 5 轮 `43o-evidence/phase2b-d162-report.md`。

- 核销 D108、D161、D162、D192、D193。
- 新登记三条：
  - **D198**：9 星以上的文字渐变，交 43n，票面已追加；
  - **D199**：页面错误收集器把第三方内嵌资源的加载失败算成页面错误，交新票 02i；
  - **D200**：搜索里同一个数值键写两次只剩后一个条件，交 34d，票面已追加。
- **leader 复跑**：
  - D162 之后在新构建上复跑 6 份，37/37 通过；`npm run check` 退出 0。
- **视觉循环登记为偏离**：第 1–4 轮是一次截完的四组场景，中间没有改动，观察记录也没写。补救：
  - 实现方补写观察记录，并做第 5 轮，第一次在浏览器里渲染白字档；
  - leader 亲眼看了 15 张，并独立重算第 5 轮的 11 个读数，选档全部一致。
  - 详见报告「视觉」与「偏离」第 5 条。
