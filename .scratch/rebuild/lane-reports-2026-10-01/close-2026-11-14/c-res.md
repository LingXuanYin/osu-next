# c-res 段报告：47a → 48m → 56 → 48o

分支 `impl/c-res`：从 `53260b82` 起（集成分支当时的头），一票一提交；交付前并入集成分支 `5880645f`（合并提交见 `git log`）。证据在同名子目录 `c-res/`。

| 票 | 处置 | 提交 | 先红用例 |
| --- | --- | --- | --- |
| 47a | 做了 | `2238a693` | `uiSoundHub.test.mts` 4 条（`play()` 没有可停的句柄）；44d 端到端「掌声起播后离开结算页」：停止记录为 `[]`，期望 `['results-applause']` |
| 48m | 做了 | `55e636d7` | 48m 端到端三条（实况 / 观看回放 / autoplay 局点结算页「重试」）：过渡屏读数 `live/none`、`replay/none`，期望 `live/normal`、`replay/normal` |
| 56 | 做了 | `92aae11a` | 单测 `detailStarRating.test.mts`（模块不存在）；端到端带 DT 的历史成绩：详情页星级「—」，期望 4.19 |
| 48o | 做了（按所有者裁定 C） | `16c44a10` | 单测（storedStatistics / scoreStore / failedScoreInput / scoreDetail）；端到端能重新模拟的成绩：显示重算值 0，期望存档值 99 |

四张票的 brief 都与代码、官方源码对得上，没有跳过的。`npm run check` 退出 0：改前 9095（47a 提交后）、三票合并后工作树 9119、并入集成分支后 9132，全部通过。

## 47a 结算页离开时停掉掌声

### 核对

- 官方 `ResultsScreen.cs`：`OnExiting` 里 `rankApplauseSound?.Stop()`；掌声在 `:423` 起播。
- 本仓改前：`AccuracyCircle.svelte` 的入场时间线（`$effect.pre` 里的 rAF）按 cue 逐个 `uiSounds.play`，`play` 不返回句柄，卸载时只取消 rAF，起播了的掌声会一直放到样本结束。与 brief 一致。

### 改动

`UiSoundHub.play` 返回可停的句柄（`stop` 幂等，停止记一条 `playStop` 进事件日志，带起播时的样本与来源标记）；输出端 `play` 可返回 `UiOneShotVoice`，旧式输出端不返回时 `stop` 为空操作；`WebAudioUiOutput` 的 `stop` 停掉 `AudioBufferSourceNode` 并断开节点。`AccuracyCircle` 只持有掌声（`cue.kind === 'applause'`）的句柄，卸载时停。swoosh / dink / impact 不停，没到时刻的 cue 照旧不再触发。

已知偏离（写在代码注释里）：官方只在 `OnExiting` 停，本仓是 `AccuracyCircle` 卸载时停（离开结算页即卸载）。

### 先红 / 改后

`c-res/47a-red-unit.txt`、`47a-red-e2e.txt`；`47a-green-unit.txt`、`47a-green-e2e-44d.txt`（44d 整文件 16/16）；`47a-check-tail.txt`（check 9095/9095）；`47a-impeccable.txt`（`AccuracyCircle.svelte`：`[]`）。

## 48m 结算页「重试」走普通重开

### 核对

- 官方 `RetryButton.cs:51`：`Action = () => player.Restart()`，即 `Restart(quickRestart: false)`（`Player.cs:769-782`），经 `PrepareLoaderForRestart(false)` 进过渡屏 `prepareForRestart(false)`（`PlayerLoader.cs:570-580`，`hideOverlays = true`）；恢复时播重开音效（`:406`），重试次数续数（`:556`）。
- 本仓改前：`App.svelte` 的 `retryFromResults` 调 `handleResultsRetry()` 不带重开类型，`beginPlay` 把它当首次进场，过渡屏 `data-loader-restart` 为空（`live/none`）。只有按住 `quickRetry` 的热键路径带了 `'quick'`。与 brief 一致。

### 改动

`retryFromResults` 显式传 `'normal'`；`handleResultsRetry` / `handleResultsWatchReplay` 的重开参数类型收成 `'normal' | 'quick'`（回放的默认 `null` = 首次进场，只有结算页「重试」传值）。快速重开路径不动。

### 验收项的落实

- 实况 / 观看回放 / autoplay 三种局：`tests/48m-results-retry-restart.spec.ts` 三条，读过渡屏的 `data-loader-entry` / `data-loader-restart`（MutationObserver 记下出现过的全部组合，只要出现过 `live/none` 就红）、工具栏隐藏、重开音效响一次（皮肤没有 `pause-retry-click` 时的 180 ms 合成兜底）、重试次数 +1（实况局，进暂停菜单读）。
- 「设置抽屉关闭」这一项在结算页上没有可点的前提：抽屉盖住整屏，`#app` 拦截指针事件，点不到底栏的「重试」，所以抽屉不可能开着点它。本票没写这条用例；重开分支关抽屉走的是 `beginPlay` 同一处（`closeSettings()`），按住 `quickRetry` 途中开抽屉的那条由 `16d-restart-loader.spec.ts` 守着（本次并入后重跑通过）。
- 最近游玩时间照常写入（回归）：`handleFinish` 里的 `markPlayed` 不在这条路径上，`46e-results-structure.spec.ts`（裁定 3）重跑通过。
- 成绩详情页仍然没有「重试」：`30-score-detail.spec.ts` / `46e` 重跑通过。

## 56 成绩详情页星级按 mods 现算

### 核对

- 官方 `ExpandedPanelMiddleContent.cs:67-72`：谱面在库时按成绩的 ruleset 与 mods 向难度缓存要星级，算不出才用谱面信息里的无 mod 星级。
- 本仓改前：`App.svelte` 的 `storedStarRatingFor` 只查全局缓存，没有这组 mods 时带 mod 的成绩是「—」；刷新页面后缓存为空，所有带 mod 的历史成绩都是「—」。与 brief 一致。

### 改动

新增 `src/scores/detailStarRating.ts` 的 `resolveDetailStarRating(deps, input)`：库里没有的难度 → `null`；缓存命中直接用；缓存没有则按 ruleset、mods、mod 设置值现算（`calculateStarRatingForDisplay`，选歌页同一个入口、同一把 `starRatingCacheKey`）并写回缓存；谱面读不到或计算抛错 → 退回库里存的无 mod 星级（为 0 时 `null`），不写缓存。`handleOpenScore` 在 `await` 之后才切到详情页，所以详情页第一帧就是终值。`storedStarRatingFor` 换成调用它的 `detailStarRatingFor`。

### 先红 / 改后

- 单测 8 条（`detailStarRating.test.mts`：缓存命中不重算、没命中现算并写缓存、无 mod 同一条路、抛错退回无 mod 星级且不写缓存、无可用无 mod 星级、谱面读不到、不在库等）。
- 端到端 `tests/56-score-detail-live-star-rating.spec.ts`：期望值由 Node 里同一份难度计算器独立算出（`expectedDisplay`），再与选歌页对同一组 mods 的 `selected-star` 交叉核对；`MutationObserver` 记下详情页星级元素出现过的每一个文字，要求只有终值一个。另一条无 mod 成绩是护栏（改前也是绿）。

## 48o 成绩记录存判定计数

### 核对

- 官方 `ScoreInfo.Statistics` / `MaximumStatistics` 存库；结算页判定计数读它（`ExpandedPanelMiddleContent.cs:29` 的 `score.GetStatisticsForDisplay()`）。

### 改动

- 记录：`StoredScoreRecord` 新增可选 `statistics` / `maximumStatistics`（按 `HitResult` 名作键的计数表，同官方）；`src/scores/storedStatistics.ts` 负责 `Map<HitResult, number>` 与存档形态互转，读取时对外部数据宽容（不认识的键、非整数、负数、非数值一律忽略，字段不是对象当作没有）。`None` 不存。
- 落库：`handleFinish` 的 `saveScore` 带当局的 `scoreResultCounts` / `maximumResultCounts`；失败局（`failedScoreInput`）同样存。
- 旧记录没有这两个字段：能重新模拟时用重算值（同改前），不能时照旧不显示并给原说明。没有批量迁移、也没有回写。
- `Results.svelte` 新增 `judgementCountsStored` 属性：判定计数、最大连击满数、`comboPerfect` 看它；时间分布、热力图仍看 `statsUnavailable`。

### 先红 / 改后

- 单测：`storedStatistics.test.mts` 7 条、`scoreStore.test.mts` 新增 2 条（存档形态与旧调用方）、`failedScoreInput.test.mts` 新增 1 条、`scoreDetail.test.mts` 新增 6 条（`stored` / `resimulated` / `none` 各路径与说明措辞）。本段新增 / 改动的五个单测文件合计 37 条，`c-res/56-48o-green-unit.txt`。

### 浏览器里看（截图在 `c-res/shots/`，用 `tools/local/shot.mjs` 拍，PNG 逐张看过）

- 第 1 轮（`r1-*`，改后第一版）：旧记录（没存计数）只有准确率与最大连击，保留原来的整句说明（连判定计数一并算不出）。版式无溢出、无重叠，两个分辨率下底栏没有压住内容。
- 第 2 轮（`r3-*`，并入集成分支之后的构建）：加上能重新模拟的带 DT 成绩（`r3-resim-DT-stored-counts-1280.png`）星级 1.43 + DT，无 mod 成绩（`r3-resim-nomod-stored-counts-1280.png`）1.19 + 「无 Mod」（56），两者判定计数都是存档的 8/1/0/1、7/2/0/1（空回放重算会是全 Miss），「判定分布」组件仍在、空态文字正常；1280 / 1920 无变化。这一轮发现脚本按行号取成绩的顺序假设错了（列表按分数排序），所以 r3 的原始文件名与页面内容错位了一格，入库时已按页面内容改名；脚本改为给每条成绩定不同的总分。
- 第 3 轮（`r4-*`，协调方要求补拍，在并入集成分支之后的构建上）：见文末「第 3 轮截图」。
- 三轮都没有发现要改的版式问题，所以三轮之间没有改产品代码。
- 「SLIDER END」同时是 SmallTickHit 与 SliderTailHit 的显示名：官方 `OsuRuleset.cs:316-318` 两者都返回 `"slider end"`，一致，不是缺陷。
- 带存档计数、又能重新模拟的页面里，总分 / 准确率 / 最大连击是回放重算的、判定计数是存档的：真实数据里两者一致；截图里不一致是因为种子数据故意让存档计数与空回放不同，用来证明读的是存档。

### impeccable

`c-res/48m-56-48o-impeccable.txt`：`Results.svelte`、`App.svelte` 均为 `[]`（退出 0）。

## 验证

- `npm run check`（并入集成分支之后）：退出 0，9132/9132，最后 20 行在 `c-res/merged-check-tail.txt`；并入前三票合计 9119/9119（`48m-56-48o-check-tail.txt`）。
- 本机端到端（并入集成分支之后的构建，`node tools/local/e2e.mjs c-res2 42671 --gpu --reporter=line <19 个 spec>`）：137 条，**134 通过、3 跳过、0 失败**，43.4 分钟，完整输出 `c-res/final-e2e.txt`。3 条跳过是 `21b-2`（1 条）与 `46e`（2 条）里要设 `OW_21B_SHOTS` / `OW_46E_SHOTS` 才跑的视觉取证用例，改前就跳过。spec 清单见「受影响的 spec 面」，其中 48m 3/3、48o 2/2、56 2/2、44d 全文件、16d、46e、30、local-scores、21b-2 都在里面。
- 远端复跑（协调方新开的 RTX 4090 D 门禁槽位，Linux + NVIDIA）：48m、48o、56、44d 四个 spec 各 ×3（`--repeat-each=3`），**69 条全部通过**，块返回 0，约 18 分钟；用的是与 `757b8109` 相同的代码（之后只加了报告与证据文件），输出 `c-res/remote-repeat3.txt`。目的是查本段新增用例（48m 的计时探针、48o 的存档计数用例）稳不稳，没有发现不稳定。远端读数与本机以本机 `--gpu` 为准，这里两边一致。
- 本机已知红的 `42-confirm-dialog`（按住时长）与 `17e-menu-cursor` R1 不在本段的 spec 面里，没有跑。
- 先红输出：`47a-red-*`、`48m-56-48o-red-e2e.txt`（48m / 56 / 48o 的端到端先红合在一次运行里：6 条红、1 条绿——绿的是 56 的无 mod 护栏；用的是改动之前构建的 dist）、`56-red-unit.txt`、`48o-red-unit.txt`。
- 48m 的用例有一次需要修的测试自身问题（不是产品问题）：观看回放局在手动时钟下用 `waitForAssembled` 等不到装配完成，改为 `advanceToAssembled`。修后合入提交。

## 受影响的 spec 面

结算页重试：`16d-restart-loader`、`09b-audio-offset`、`40-gameplay-leaderboard`、`43r-leaderboard-score-context-menu`、`44c-ui-sounds-mods-shell`；结算页 / 详情页：`30-score-detail`、`46e-results-structure`、`46g-results-look`、`46h-results-statistics`、`results-screen`、`local-scores`、`21b-2-save-failed-score`、`22h4-silver-rank`、`35b-selection-after-replacement`、`43i-songselect-mod-star-rating`；掌声：`44d-ui-sounds-play`。

## 第 3 轮截图

项目硬规则要求最少三轮。第一次交付时我因为浏览器锁队列太长（前面 6 个槽位）撤了排队，只交了两轮；协调方要求补拍，于是在 `impl/c-res`（已快进到集成分支 `9bfaa0bb`，`src` 与 `tests` 与集成分支逐字相同）上用 `node tools/local/shot.mjs c-res3 42672 .tmp/c-res-shot-48o.tmp.mjs --gpu` 补拍，排队十几分钟拿到锁，退出码 0。脚本留在 `c-res/shots/shot-48o.tmp.mjs.txt`（这一轮用的版本）。

- 56：带 DT 的历史成绩（`r4-live-dt-*`）星级 1.43 + DT，无 mod 成绩（`r4-live-nomod-*`）1.19 + 「无 Mod」，两张都是页面一打开就是终值；与第 2 轮一致。
- 48o 能重新模拟的两页：判定计数是存档的 8/1/0/1 与 7/2/0/1（空回放重算会是全 Miss），「判定分布」组件在，空态文字正常。
- 没发现要改的版式问题；这一轮没有改产品代码，只提交证据与报告。

## 范围外发现

- brief 48m 的验收项「设置抽屉关闭」在结算页上无法点到「重试」去验证（见上）；建议把这一项在验收里改成「由 16d 守着」，已在 48m 的 spec 头注释里写明。
