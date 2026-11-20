# c-fav315 报告（315：244 favourites 两例间歇红）

分支 `impl/c-fav315`，基于集成分支 `<pruned>`（交付时集成分支仍是这个提交，无需并入）。证据在 `c-fav315/315/`。

## 结论

**用例前置不稳，不是产品问题。** 产品行为与官方一致：切到「收藏」分组后分组头在模型里、收藏库读回正常，只是列表滚在中段时分组头（轮播第一项）被虚拟化卸载，`getByTestId('group-header').first()` 找不到。

## 核对（brief 说法 vs 当前代码）

- brief 假设之一「收藏库读取与分组计算的时序」：不成立。`SongSelect.svelte:3272` 挂载时 `refreshFavorites()`，`favoriteKeys` 是 `$state`，读回后 `groupRows`（`songSelectFilter.ts:1200`）重算，不存在「读晚了就永远没有分组头」的路径。
- brief 假设之二「收藏还没写进库就切分组」：不成立。`favouriteAll` 在 `tx.oncomplete` 之后才 resolve，再 `reloadToSongSelect`。

## 先红（诊断，远端 ×5）

在 spec 里临时加了诊断（失败时转储收藏库键数、谱面库键数、DOM 状态；提交 `5f2d7a77`，在临时分支 `impl/c-fav315-diag`，不并入），远端 `c-fav315-diag-1`：30 例里 6 例红，全是 favourites（top / deep），日志 `315/red-diag-remote-x5.txt`。6 次转储一致：

- 收藏库 `n=19`（库里 19 个难度全在），谱面库 `n=16`；
- 搜索框状态行「19 个匹配」，即 `carouselModel.rowCount = 19`，收藏分组有行；
- `group-select` 已是「收藏」，但 `headers = 0`，页面上只有 11–15 个 `beatmap-set`。

失败现场快照（`315/red-error-context-favourites-top.md`）：列表从「43m 04 Dogwood」开始，展开的是第 13 个集合 Maple，即列表已居中在选中项上，第 1–3 项与分组头都被卸载。

原因链：`favouriteAll` 刷新页面 → 刷新后没有「刚打的难度」可恢复，选中走空选补位，落在列表第几位每次不同（各次失败可见的集合数 11–15 不一，说明窗口位置不同）→ 选中项居中，列表滚到中段 → 分组头被虚拟化卸载。lastPlayed / source 两种模式没有刷新，选中的集合在顶部，所以只有 favourites 受影响。补位具体怎么选到第 13 个，我没有继续追（`runEmptySelectionFallback` 在 `SongSelect.svelte:1762-1795` 一带，随机源 `__ow35cRandom` 钉成 0 但落点仍不是首项），属于旁支，不影响结论。

## 改动

`tests/244-group-panel-key-language-stable.spec.ts`：`selectOption` 之后、读分组头之前，`quiet(page)` 等换组引起的滚动落定，再把 `beatmap-sets` 的 `scrollTop` 置 0 并 `settle`。不加固定等待。提交 `<pruned>`。

## 改后（远端 ×5）

`c-fav315-fix-1`：`tests/244-group-panel-key-language-stable.spec.ts --repeat-each=5`，30 passed（9.0m），日志 `315/green-fix-remote-x5.txt`。

## 回归面

只改了这一份 spec，没有改产品代码和 helper，没有别的 spec 受影响。

## 其他

- `npm run check` 退出 0（末 20 行 `315/check-tail20.txt`）。
- 未跑 impeccable、未截图：没有改 `.svelte` / CSS，用户看不见的测试改动。
- 本机 e2e 未跑：按工单走远端，远端结果作验收依据。

## 旁支

- 补位选中项在刷新后落点不定（见上），若 leader 想让这类用例天然确定，可单开票查 `runEmptySelectionFallback` 在 `__ow35cRandom = () => 0` 下为何不选首项。官方依据未核，属推断。
