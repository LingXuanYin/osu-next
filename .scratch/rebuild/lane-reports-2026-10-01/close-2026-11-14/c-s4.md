# c-s4 段报告：201（16b-s4 列表加载层三条「从游玩回来」用例红）

分支 `impl/c-s4`。合同：`.scratch/rebuild/issues/201-16b-s4-return-loading-layer-red.md` Agent Brief。证据在同名目录 `c-s4/`。

## 结论

- **产品不动，改测试**。官方从游玩 / 结算回到选歌页时不显示列表加载层、不重新读库；三条红的断言写的是 129 之前「整页重挂」的行为。
- **引入提交：`a87bfb24`（129 并入）**。其第一父 `0f07f726` 远端跑 `tests/16b-s4-shared-parts.spec.ts` 12/12 绿；`a87bfb24` 起 `:452 / :478 / :531` 三条红、其余 9 条绿（`c-s4/c-s4-bisect-pre129.txt`、`c-s4-bisect-post129.txt`）。177（`a93ed7ad`）不是原因，不必再二分。

## 官方依据（`pinned-b11b274d`）

- 加载层只在 `BeatmapCarousel.Filter` 里出现：`BeatmapCarousel.cs:780-803`（`loadingDebounce` 延迟 `showLoadingImmediately ? 0 : 250`，到点 `Scroll.FadeColour(Gray(0.5), 1000, OutQuint)` + `loading.Show()`；`FilterAsync` 完成后 `FadeColour(Gray(1), 500, OutQuint)` + `loading.Hide()`）。
- `Filter` 的唯一调用点是 `SongSelect.criteriaChanged`（`SongSelect.cs:874-885`，`FilterControl.CriteriaChanged` 事件，`:391` 订阅）：`showLoadingImmediately = !isSelectionValid`。
- 从游玩回来是 `SongSelect.OnResuming`（`SongSelect.cs:671-689`）：`FadeIn(fade_duration, OutQuint)`、`onArrivingAtScreen`、`ensureGlobalBeatmapValid`、`detailsArea.Refresh`、`music.Play`。不触发 `CriteriaChanged`，不调 `Filter`，没有 `loading.Show()`。
- 所以「官方回来时不显示 → 按官方改写」那一支成立。产品这边：`SongSelect.svelte:3353` 的 `listLoadingGate.begin(initialSelection === null)` 只在挂载（`arrivals === 0`）时跑，恢复走 `refreshOnResume()`，与官方一致，不改。

## 核对（分诊说法对当前代码）

- `src/screens/SongSelect.svelte` `arriveAtScreen`：挂载读库 + `begin`；恢复 `refreshOnResume()` 不读库：成立。
- `App.svelte:1834-1836` 选歌页只在 `selectInStack` 时存在，`initialSelection={lastSelection}`；`lastSelection` 在 `handleStart` / 重看时写入、跨挂载保留（`App.svelte:186` 注释）：从主菜单再进选歌页是新实例且带可恢复选中——这是现在唯一一条「新挂载 + 有可恢复选中」的路径，对应官方 `isSelectionValid` 为真、250 ms 去抖那一支。

## 改法（只改 `tests/16b-s4-shared-parts.spec.ts`）

- 新增一条：「从游玩回来（官方 OnResuming，不重新过滤）」——过渡屏上清空索引并把 worker 拖到 2 s，回来后列表立即在 DOM 里、没有外框 `list-loading`，等过 900 ms（超过去抖）仍没有层；探针里回来之后 `frame-in / layer-in / list-in / list-out` 都为空。
- 原 `:452`（读得快不闪）、`:478`（读库慢，层在外框之后 ≥ 245 ms）、`:531`（恢复补间起点亮度）：流程由「过渡屏 Esc 回来」改为「过渡屏 Esc 回来 → 工具栏首页 → 主菜单开始游玩」（新 helper `reenterSongSelectFromMenu`），判据一字不放宽（≥ 245 ms 的下界、< 900 的上界、层可见 100–430 ms 带、60 ms 时间域容差都原样）。
- 首次进入（`list-loading` 立即出现那条）不动。

## 先红 / 判别力

产品代码没有改动，所以没有「先红」。按工单对纯测试票的要求，用人为缺陷证明新判据抓得到：临时分支 `tmp/c-s4-defect`（`bc7d0510`，不并入）在恢复分支里加 `loading = true; listLoadingGate.begin(false); refresh()`（即旧行为的再现）。远端 `c-s4-defect-1`：新增的「从游玩回来」一条红（探针记录出现 `frame-in / list-out / layer-in / list-in`，`c-s4/c-s4-defect-1-1.txt`），其余 12 条绿（它们走的是新挂载路径，与缺陷无关）。

## 改后

- 远端 `c-s4-new-1`（`ee61ca09`，改测试后、并入集成分支前）：16b-s4 全文件 13/13 绿。
- 远端 ×10 与 129 / 177：见下方「回归」。
- `npm run check` 退出 0，9794/9794（并入 `cbf851bd` 之后，`<pruned>`）。

## 回归

- 远端 `c-s4-x10`（`<pruned>`，16b-s4 全文件 ×10）：130/130 全绿（22.7 分钟，`c-s4/c-s4-x10.txt`）。
- 远端 `c-s4-s129`（同一提交）：`129-songselect-stack` + `177-songselect-reshow` 6/6 绿（`c-s4/c-s4-s129.txt`）。
- 本机浏览器没有跑（只改测试，远端结果即验收依据；本机浏览器锁排队长）。

## 受影响的 spec 面

只改了 `tests/16b-s4-shared-parts.spec.ts`，没有 src 改动、没有新 helper 文件（`playFromMainMenu` 是 `tests/helpers/navigation.ts` 已有导出）。

## impeccable

未改 `.svelte` / CSS，不适用。

## check（末尾）

```
ℹ tests 9794
ℹ suites 0
ℹ pass 9794
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 58415.321
rc=0
```

## 范围外发现

- 新用例在人为缺陷下的失败发生在最后一条探针断言，前面的 `toHaveCount(0)` 没来得及抓到：缺陷版里外框 / 层是在选歌页「醒来」之后才出现，`data-suspended` 撤掉与外框出现之间有间隔。判据没问题（最终探针断言稳定抓到），但如果以后要把这条用例的失败信息做得更直接，可以在等待之前先等「醒来完成」的信号。不影响本票。
