# c-ssdetail340：340 第二轮收尾（星级胶囊滚动、分组星级与配色、斜切按钮按下）

分支 `impl/c-ssdetail340`，基于集成分支 `rebuild/lanes-2026-10-01` 的 `<pruned>`。交付时集成分支仍是这个提交，已是本分支的祖先，无需再合并。

- 代码末次提交：`e2a2758f0`（代码树与 `<pruned>` 完全相同；`e2a2758f0` 只是把组标题诊断撤掉，诊断的结论已写在下面）。本报告另起一个只改 `.scratch/` 的提交。
- 远端 e2e：`final-a` / `final-b` 跑在 `0f5b7c6f2`；340 整文件跑在 `a7b09c463`，`a7b09c463` 到 `<pruned>` 之间 340 文件没有变化。`0f5b7c6f2` 到 `a7b09c463` 之间只改了 `src/designTokenUsage.test.mts`（白名单）和 `tests/340-songselect-polish.spec.ts`（第 5 项的 9 星用例与新增的 6 星用例）；`<pruned>` 只改 `tests/43o-songselect-set-panels-group-folding.spec.ts` 的一处断言（第 2 项的连带，见「远端门禁」）。
- 证据在同名子目录 `c-ssdetail340/`。

## 结论

- 第 3 项（星级胶囊滚动）：绿。量到切 DT 时目标只变了一次，不是两次（分叉 A）。滚动时钟读的是 rAF 时间戳，主线程卡住后它停在卡住之前，显示整段落后。改为每帧读 `performance.now()`（`c90bf70d4`）。修后 DT 曲线对模型的最坏偏差 0.03 星，超出取整的理论上界 0.01。中段截图的显示值是 8.61，夹在 6.52 与 9.47 之间。
- 第 4 项（斜切按钮按下）：绿，本轮没有产品改动。按住中途的截图已看：整块缩小，斜切角度保留。拍前拍后缩放读数 0.957、0.932。
- 第 5 项（分组与配色）：绿。分组照官方 `(int)stars`；9 星以上的组用灰（字面量断言）；远端合成谱面得到 10 星的组；6 星的组已拍，折角图标的对比见下。
- 第 6 项（对象统计淡入淡出）：不改代码，依据见下。
- `npm run check`：代码末次提交 `e2a2758f0` 上退出 0（单测 9865 条，9864 通过，0 失败，1 跳过（既有）；test:tools 9/9）。

## 逐张票

| 项 | 处置 | 先红 | 绿（远端） |
| --- | --- | --- | --- |
| 3 星级胶囊滚动 | 修（分叉 A）：时钟改读实时；中段截图改为页内冻结时钟判定 | 曲线：`m3-1` 红（修前）；中段截图：`m3-2` 等待超时 | `r5-1` DT 绿；`r6-1` 中段截图绿 |
| 4 斜切按钮按下 | 核对，实现在第一轮已完成；本轮补按住中途截图 | 无行为改动 | `r4-1` 绿 |
| 5 分组与配色 | 做：整数星分组、四语言标题、9 星以上灰、标题 Content1；同步 43h 注释 | 单测 `bb9b730f9`，该提交上单跑为红（见下）；9 星 e2e 用例是实现之后加的，没有先红，补救见「未做到的」 | `r5-1` 配色与 9 星用例绿（旧期望）；`full-f50` 字面量版本与 6 星用例：340 整文件 14 通过 |
| 6 对象统计淡入淡出 | 接受判断，不改代码 | — | — |

## 第 3 项：星级胶囊滚动

- 量（`7d5804aab`）：采样器用 MutationObserver 记 `data-star-target` 每次变化的时刻、旧值、新值，不靠 rAF。修前 `m3-1` 的变化记录（`item3-dt-changes-before-fix.json`）只有一次：6.5243 → 9.4678（started 2，hits 0）。所以不是两次改目标。
- 修前的逐帧（rAF 采样）：正常帧落后约 18 ms（采样本身滞后一帧）；+130.5 ms、+146.6 ms 两帧落后 45 ms，之后一直落后。这是主线程卡住让 rAF 时间戳停住的表现。
- 修（`c90bf70d4`）：`stepStarRolls` 每帧读 `performance.now()`；起算时把时钟接上。
- 修后（`r5-1`，`item3-dt-samples-after-fix.json`）：变化之后 14 个显示采样，最坏 |显示 − floor2(模型)| = 0.0300 星。DT 用例的 ±1 帧带没有放宽。
- 中段截图，两次失败的原因不同：
  - `m3-2` 红：等待挂在 DT 切换之后才开始，错过了中段，超时。
  - `r5-1` 红（`13b3f2648` 已把等待挂到切换之前）：进度判定在页内做，但从判定通过到 Node 侧截图之间的往返，慢于 335 ms 的整段滚动，截到的是终值 9.46。
  - 改为页内检测进度 0.5–0.95 的那一刻冻结 `performance.now()`（`355e4152e`），截图与读值都在冻结中做，截完还原；拍前拍后读数应当相同。`r6-1` 绿：`item3-mid-roll-capsule.png` 显示 8.61，拍前拍后都是 8.61。
- 官方依据：
  - `osu.Game/Beatmaps/Drawables/StarRatingDisplay.cs:147-153`：每次目标变化都从当前显示值补间，时长 `100 + 80 × |新 − 旧|`，`Easing.OutQuint`（:151）。
  - `osu.Game/Beatmaps/BeatmapDifficultyCache.cs:76-87`：切 mod 只排一次 `updateTrackedBindables`（:87）。
  - 帧时钟读实时：`osu.Framework/Timing/FramedClock.cs:108-109`（每帧 `LastFrameTime = CurrentTime; CurrentTime = SourceTime;`）；源时钟 `StopwatchClock.cs:30`（`CurrentTime` 由 stopwatch 的 `ElapsedTicks` 得出，:35–37）。
- 未查清：m3-1 里 +130–147 ms 那 27 ms 额外的卡顿来源没有做 profile。星级计算在 Worker 里（`src/screens/songSelectStarRating.ts` 的注释），不是它。

## 第 4 项：斜切按钮按下

- 实现在第一轮（`93f5de5a6`）。本轮只补按住中途的截图（`1a9788bc9`）：用 `page.screenshot` 配固定 clip，不用 `locator.screenshot`（它会等过渡结束）；拍前拍后各读一次缩放。
- `r4-1`：1 通过（16.1 s）。`item4-rest.png`（静止，缩放 1）、`item4-mid-press.png`（按住中途，拍前 0.957、拍后 0.932，见 `item4-press.json`）。
- 官方：`osu.Game/Graphics/UserInterface/ShearedButton.cs:161-170`：按下 `Content.ScaleTo(0.9f, 2000, OutQuint)`（:163），松开 `ScaleTo(1, 1000, OutElastic)`（:169）。

## 第 5 项：分组与配色

- 分组（`d78e65a09`）：`difficultyGroup` 照官方 `osu.Game/Screens/Select/BeatmapCarouselFilterGrouping.cs:369-382`：`(int)stars` 截断；0 → 低于 1 星；1–14 → N 星；≥15 → 15 星以上。标题字符串对应 `BeatmapCarouselFilterGroupingStrings.cs:75`（BelowStars）、`:80`（Stars）、`:85`（OverStars），四语言都已补。身份是星数的数字串，与语言无关。
- 旧的 `difficultyBucket`：六个分界、七个区间（0.0-1.25 / 1.25-2.0 / 2.0-2.7 / 2.7-4.0 / 4.0-5.3 / 5.3-6.5 / 6.5+），被整数星取代。
- 同步的期望：
  - `src/screens/songSelectFilter.test.mts`：原来「按星级分组 = 七个区间」的用例换成 `defineGroupByStars` 的用例：键 `['0','1','2','6','14','15']`，计数 `[3,2,1,1,1,2]`，zh 标题。
  - `tests/43h-songselect-random.spec.ts`：注释里的「< 1.25」改成整数星的一档（行为不变：九个难度都 < 1）。43h 不在工单的受影响列表里，它按难度分组，所以加入了最终运行。
  - 43o 的 `apply('title','difficulty')` 断言的是集合类型，不依赖档名，未改。
  - 全仓搜过：`tests`、`src` 里没有旧区间的字面量；`tests` 里 `'difficulty'` 字符串的全部用法是 340、43h、43o 三个文件的分组调用，以及 43m、49z 里别的概念（选中种类、加载页字段），后两者不受影响。
- 先红：`bb9b730f9` 只含两个单测文件。在该提交的源码上单跑：`songSelectFilter.test.mts` 红（分组实际键 `['0.0-1.25','1.25-2.0','2.7-4.0','6.5+']`，期望 `['0','1','2','6','14','15']`）；`songSelectStarColour.test.mts` 红（`groupStarPalette` 尚不存在）。
- 配色（`d78e65a09`、`<pruned>`）：按 `osu.Game/Screens/Select/PanelGroupStarDifficulty.cs:150-159`：
  - 9 星以上的边框、底色、发光用 `OsuColour.Gray(0.2f)`（`groupStarPalette` 的 `GROUP_STAR_GRAY` = `rgb(51 51 51)`），否则用星级色；
  - 底色 = 星级色的 `Darken(1f)`，即 `color-mix(in srgb, <色> 50%, black)`；
  - 折角图标：≥7 用 Content1，否则 Background5（:158）；
  - 标题恒为 Content1（:159）；
  - 展开的发光与边缘强调色用星级色（:157；`--ss-edge-colour`）。
- 三角纹理（`PanelGroupStarDifficulty.cs:164-169`，≥8 与 <8 两种渐变）：本仓没有对应元素，按工单没有新加，见「旁支」。
- 9 星以上的 e2e 用例（`13b3f2648` 加，`a7b09c463` 改）：合成谱面（diffcalc 夹具的物件与定时点按 0.6 压缩）在 `r5-1` 得到 10 星的组。`a7b09c463` 起断言改为字面量：边框 `rgb(51 51 51)`、底色 `color-mix(in srgb, rgb(51 51 51) 50%, black)`、标题 `var(--ov-content1)`，不再用产品的 `groupStarPalette` 算期望值。
- 6 星的组（`a7b09c463` 新增的用例）：未压缩的 diffcalc 夹具，无 mod 星级 6.52，分组键 6。折角是 Background5（< 7 星），压在减半后的底色上，这一档最容易看不清，所以单独拍一张。
- 视觉（看过的图）：
  - `item5-difficulty-header.png`、`item5-difficulty-header-9plus.png`：`r5-1` 拍的。拍摄时的鼠标位置没有核实，所以它们不能用来判断悬停。右半边偏亮的来源见「未做到的」。
  - `full-f50` 的静止图（`item5-difficulty-header-9plus-unhovered.png`、`item5-difficulty-header-unhovered.png`）：鼠标移到 (0,0) 后等了 30 帧再拍，右半边仍然渐亮，所以不是悬停层。`item5-header-layers-9plus.json`：`::after` 透明度为 0，`keyboardSelected` 为 null，所以也不是键盘选中层。右半边的来源见「未做到的」。
  - 6 星（`item5-difficulty-header-6star.png`）：折角可见但弱，见「旁支」。

## 第 6 项：对象统计淡入淡出

- 不改代码。官方 `osu.Game/Screens/Select/BeatmapTitleWedge.DifficultyDisplay.cs`：
  - `:241-245`：谱面为空（`beatmap.IsDefault`）时，`ratingAndNameContainer` 与 `countStatisticsDisplay` FadeOut 300（:243–244）；
  - `:260-265`：`updateCountStatistics` 在空谱面时同样 FadeOut 300（:264）；
  - `:282`：统计算好后 `countStatisticsDisplay.FadeIn(200)`。
- 已经显示的统计再 FadeIn(200) 没有可见变化；只有从空谱面切过来时才有淡入。

## 检查

- `npm run check` 在 `e2a2758f0` 上拿锁跑，退出 0：单测 9865 条，9864 通过，0 失败，1 跳过（既有）；test:tools 9/9。`a7b09c463` 上也跑过一次，同样退出 0。
- 较早的 check 红在 `designTokenUsage.test.mts`（`--ss-group-glow`、`--ss-group-icon`、`--ss-group-title` 是第 5 项新加的组标题运行期变量，没有进 `LOCAL_VARIABLES` 白名单）。已在 `<pruned>` 补上；此后的 check 全绿。
- impeccable `detect --json`：`src/screens/SongSelect.svelte`、`src/screens/ModPresetPopover.svelte` 都是 `[]`。这两个文件自 detect 之后没有改动。检测器有效性：同一脚本对一个探针文件（侧边色条、渐变文字、弹跳缓动）报出三条。零发现只说明静态规则没有命中，不等于无障碍或版式通过。未加忽略项。

## 远端门禁

| 标签 | 提交 | 内容 | 结果 |
| --- | --- | --- | --- |
| `m3-1` | `7d5804aab` | 340 DT 曲线（修前） | 1 失败（预期的红） |
| `m3-2` | `c90bf70d4` | DT 曲线 + 中段截图（修时钟后） | 1 失败（中段截图等待超时），1 通过（DT） |
| `r4-1` | `1a9788bc9` | 第 4 项按下中途截图 | 1 通过 |
| `r5-1` | `13b3f2648` | 第 3 项 DT、第 5 项配色、9 星 | 3 通过，1 失败（中段截图在冻结之前截到终值 9.46） |
| `r6-1` | `<pruned>` | 第 3 项中段截图（冻结） | 1 通过（8.61） |
| `final-a` | `0f5b7c6f2` | 340 整文件 + 9 个存量 spec | 1 失败、78 通过。失败是 43o N1 的谱师文字：第 2 项的「谱师」前缀让它从 `Cr-A` 变成「谱师 Cr-A」，期望已改（`<pruned>`）。340 整文件在这次运行里全绿（含 DT 与中段截图） |
| `c-f2d` | `<pruned>`（与 `m2b` 同时跑） | 43o N1（`:512`）+ 252 + 120（整文件） | 1 失败、27 通过。失败是 120:535（B-05 的 midFrame 变体，拟合误差 0.248，阈值 0.12）；43o N1、252 全绿。见下面「B-05」 |
| `120base` | `<pruned>`（集成基线，单跑） | 120 整文件 | rc 0，`:533`、`:535` 都绿 |
| `120rep` | `<pruned>` | 120 整文件（重复） | rc 0，21 通过（3.3 分钟），`:535` ✓ |
| `535a` | `<pruned>` | 120:535 单跑（独占，无并发） | rc 0，1 通过（15.1 秒） |
| `final-b` | `0f5b7c6f2` | 12 个存量 spec（分两块） | 68 通过（59 + 9），rc 0 |
| `full-f50` | `a7b09c463` | 340 整文件（字面量 9 星、6 星、冻结中段） | 14 通过，rc 0（2.5 分钟） |
| `m2b` | 临时提交 `e9ae35834`（`a7b09c463` 上拔掉灰） | 9 星用例：字面量断言应当红 | 红，符合预期：边框期望 `rgb(51, 51, 51)`，实际 `rgb(24, 9, 32)`（即 10 星的分组色） |
| `diag` | `d6507eba1`（诊断，之后已撤掉） | 9 星与 6 星两条用例，只记录层来源（不断言） | 2 通过，rc 0（21.7 秒）；层结构见 `item5-layers-deep-*.json` |

`m2b` 的 SHA 只在对象库里，不在分支上。拔灰的本地单测对照：`d66df8b6c`（`<pruned>` 上）单跑 `songSelectStarColour.test.mts` 红，底色 `var(--star-11)` 对 `rgb(51 51 51)`。分组的人为缺陷 M1（`c19dfd520`：`starInt` 固定为 0）本地单跑 `songSelectFilter.test.mts` 红，实际键 `['0']`；远端没有跑它，因为 9 星用例会在前提行 `≥9` 上红，证明不了灰。

## 受影响的 spec 面

- 340（整文件）。
- 存量：43i、22h4（6 个文件）、250、56、46d2b（5 个）、73、43e、244、43d、43o（2 个）。
- 加上 43h（按难度分组，注释改了）。
- 第 2 项（第一轮实现）的连带：难度面板的谱师文字多了「谱师」前缀，`row-mapper` 的精确比对在 43o N1 上红了一次。改为只断言谱师名（`/Cr-A$/`），同一元素的 252（版式、溢出，逐行记录谱师文字）与 120（逐行记录）也进了运行。
- 结果：`final-a`（`0f5b7c6f2`，10 个文件：340 整文件 + 9 个存量）、`final-b`（`0f5b7c6f2`，12 个存量：68 通过）。340 整文件在 `a7b09c463` 上另跑（`full-f50`）。`0f5b7c6f2` 到 `a7b09c463` 之间存量 spec 没有改动，它们的结果按 diff 推断仍然有效，没有在 `a7b09c463` 上重跑。

## 未做到的 / 未核实

- 9 星 e2e 用例没有先红：它是实现之后加的（`13b3f2648`）。补救是人为缺陷 `m2b`（上表，红在它应当红的断言上）。第 527 行的配色用例仍用产品的 `groupStarPalette` 算期望值，只验证接线；取值的判别靠单测 `songSelectStarColour.test.mts`（拿掉灰的本地单跑，`d66df8b6c`，红）。
- 视觉的截图轮次：第 3、4 项工单各要一张，已满足（`r6-1`、`r4-1`）。第 5 项看了两轮（`r5-1`、`full-f50`），中间没有改动，所以没有第三轮可以对比；工单与仓库规则要求的「三轮」在第 5 项没有达到。是否需要第三轮，由 leader 定。
- 组标题右半边偏亮：10 星静止时 `::after` 透明度为 0、没有键盘选中，移开鼠标后渐亮仍在（`item5-header-layers-9plus.json`）。来源已定位：展开的组标题被选中层点亮（`isLit = selected || expanded`，`SongSelect.svelte:1087-1090`）。`PanelLayers.svelte:190` 的 `.pl-pulse` 从透明渐变到 `--pl-accent` 的一半，右半边因此变亮；组标题没有设 `--pl-accent`（只有难度面板设，`SongSelect.svelte:7814`），脉冲回落到白色。它的不透明度会变（快照 0.40、0.47）。6 星同样有这一层（`item5-layers-deep-6star.json`）。左半边的光晕是组标题自己的渐变（`.ss-group-header.is-expanded`，灰 0.4 到 50% 透明）。证据：`item5-layers-deep-9plus.json`。
- 第 3 项 m3-1 里 +130–147 ms 的 27 ms 额外卡顿来源未查清。
- 第 3 项的 DT 与中段截图没有做 `--repeat-each` 的重复跑。修后的运行里 DT 用例共 4 次绿（`m3-2`、`r5-1`、`final-a`、`full-f50`），中段截图（冻结版）共 3 次绿（`r6-1`、`final-a`、`full-f50`）。
- B-05（120:535，midFrame 变体，`c-f2d`）：在 `<pruned>` 上红一次，拟合误差 0.248，阈值 0.12（产物 `b05-fit-red-under-contention.json`）。那次运行与 `m2b` 在时间上重叠，两个槽位同时在跑。同一提交上另有两次绿：整文件重跑（21 通过）与单跑（1 通过），两次运行期间远端没有其它运行。基线 `<pruned>` 整文件绿。120 spec 文件自基线以来没有改动。结论：没有稳定重现，不能定为本票回归；也没有证明是抖动，那一次红的原因没有查清。若 leader 要定论，在独占槽位上对 `:535` 跑 5 次以上，并和基线对照。

## 旁支（范围外，未动）

- `src/designTokenUsage.test.mts`（`LOCAL_VARIABLES`）：`--lb-card-gap`、`--ss-filter-chevron-h`、`--ss-filter-chevron-w` 等在当前树里没有任何文件引用它们，单测打印「陈旧条目」（info，不失败）。与 340 无关，是白名单里的历史条目。
- 三角纹理（`PanelGroupStarDifficulty.cs:164-169`）未画：本仓没有对应元素。要不要加，另开票。
- 6 星组的折角对比（需要 leader 裁定）：折角 `rgb(34, 42, 42)` 压在 `color(srgb 0.197 0.347 0.099)` 上（`item5-header-6star.json`），按 WCAG 相对亮度公式算对比度约 1.8:1（计算值，没有读屏）。图上可见但弱。官方的折角挂在 `Panel.cs:353` 留出的左侧条上，那一条露出的是完整的星级色（`PanelGroupStarDifficulty.cs:150-159` 的 `backgroundBorder.Colour = ratingColour`）；我们的折角压在减半后的底色上，所以「<7 星用 Background5」这条规则的前提在我们这里不成立。选项：(a) 照现行规则，接受低对比；(b) <7 星也用 Content1，偏离官方字面，但可读，不加元素；(c) 另开票做官方式的左侧色条，要加一个新元素，需要 leader 同意。推荐 (b)。
- 展开的组标题右半边泛白：选中层脉冲（`PanelLayers.svelte:190`）的颜色是 `--pl-accent`，组标题没设，回落到白。9+ 的灰头最明显（`item5-difficulty-header-9plus-unhovered.png`）。推荐：给组标题设 `--pl-accent` 为组色（`SongSelect.svelte` 组标题的内联样式处加一行），脉冲就跟组色走。这是口味与方向的问题，本票没改，留给 leader 定。
- 切 DT 之后约 1.9 s 目标才变化（m3-1：点击 8165.9 ms，变化 10023.0 ms）。星级计算在 Worker 里，这是计算时长，不是主线程阻塞。要不要优化，另议。

## 证据

子目录 `c-ssdetail340/`：

- 第 3 项：`item3-dt-changes-before-fix.json`、`item3-dt-changes-after-fix.json`、`item3-dt-samples-after-fix.json`、`item3-mid-roll-capsule.png`、`item3-mid-roll-capsule.json`
- 第 4 项：`item4-rest.png`、`item4-mid-press.png`、`item4-press.json`
- 第 5 项：`item5-difficulty-header.png`、`item5-difficulty-header-9plus.png`、`item5-difficulty-header-9plus-unhovered.png`、`item5-header-layers-9plus.json`、`item5-difficulty-header-6star.png`、`item5-header-6star.json`、`item5-layers-deep-9plus.json`、`item5-layers-deep-6star.json`（组标题的层结构，诊断）；120 B-05 那次红的拟合产物：`b05-fit-red-under-contention.json`
