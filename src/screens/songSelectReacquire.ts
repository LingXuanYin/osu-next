
import { pickRandomRow, type RandomSource, type SongSelectRow } from './songSelectFilter.ts'
import type { StoredDifficultyMeta } from '../storage/library.ts'
import type { ImportOutcome } from '../storage/import.ts'

export type { RandomSource }

export type SelectionReacquireOutcome =
  /** 原选中项仍可选——换成刷新后那份行对象（官方 `:601` 的 refetch），身份不变。 */
  | { kind: 'keep'; row: SongSelectRow }
  /** 选中项换成了另一份难度：`replacement-match` = ① 在替换版里找到的对应难度；
   *  `same-set` = ② 同一集合里的第一个可选难度。 */
  | { kind: 'select'; row: SongSelectRow; via: 'replacement-match' | 'same-set' }
  /** ② 的最后一档：`SetDefault` → `NextRandom`。调用方从当前可见列表里随机挑一行（没有可见行就清空选中）。 */
  | { kind: 'random' }

/** 从一批导入结果里取出「旧集合 id → 新集合 id」。 */
export function replacementsFromOutcomes(outcomes: readonly ImportOutcome[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const outcome of outcomes) {
    if (outcome.kind === 'replaced') map.set(outcome.replacedId, outcome.id)
  }
  return map
}

function sameIdentity(a: SongSelectRow, b: SongSelectRow): boolean {
  return a.set.id === b.set.id && a.diff.difficultyFilename === b.diff.difficultyFilename
}

/** ① `BeatmapCarousel.cs:251-279`：按旧集合的难度顺序逐个认领新集合里的对应难度，返回「选中的那个
 *  旧难度」认领到的新难度（没认领到 ⇒ `null`）。逐个认领而不是只为选中项单独查找，是为了复现
 *  官方 `newSetBeatmaps.Remove(matchingNewBeatmap)`（`:278`）的消耗语义：旧集合里两个同名难度
 *  （官方注释 `:256-257` 提到的「外部编辑」情形）只有排在前面的那个能认领到新集合里唯一的同名难度。 */
function matchInReplacementSet(
  oldSetDiffs: readonly StoredDifficultyMeta[],
  selectedFilename: string,
  newSetRows: readonly SongSelectRow[],
): SongSelectRow | null {
  const pool = [...newSetRows]
  for (const oldDiff of oldSetDiffs) {
    let index = pool.findIndex((r) => r.diff.beatmapId > 0 && r.diff.beatmapId === oldDiff.beatmapId)
    if (index < 0) index = pool.findIndex((r) => r.diff.version === oldDiff.version && r.diff.mode === oldDiff.mode)
    const match = index >= 0 ? pool[index] : null
    if (oldDiff.difficultyFilename === selectedFilename) return match
    if (index >= 0) pool.splice(index, 1)
  }
  return null
}

/**
 * 谱面库刷新后，为**已有的**选中项重新取值（见文件头注释的 ① + ②）。
 *
 * @param previous 刷新前的选中行——它的 `set` 仍是刷新前那份元数据对象，①要靠它拿到旧集合的难度顺序。
 * @param rows 刷新后的全库难度行，**未经软隐藏过滤**（①的认领不看是否隐藏，官方同样是先认领、
 *   再由 ② 判可选），顺序 = 各集合内难度的存储顺序（`flattenLibrary` 的输出）。
 * @param isSelectable 官方 `checkBeatmapValidForSelection` 的对应物（本项目：未被软隐藏）。
 * @param replacements 本次刷新前发生的替换（`replacementsFromOutcomes`）。同一批里同一集合被连续
 *   替换两次（A→B→C）时顺着链走到最终的集合，用 A 的难度直接在 C 里认领——中间的 B 已经不在库里，
 *   拿不到它的难度列表；官方是两次 Replace 事件各认领一次，绝大多数情况下结果相同。
 */
export function reacquireSelection(
  previous: SongSelectRow,
  rows: readonly SongSelectRow[],
  isSelectable: (row: SongSelectRow) => boolean,
  replacements: ReadonlyMap<string, string>,
): SelectionReacquireOutcome {
  let candidate = previous
  let via: 'replacement-match' | null = null

  // ①：所在集合被替换 ⇒ 在替换版里认领对应难度（顺着替换链走到最终集合；`hops` 只防环）。
  let replacementSetId: string | undefined
  let next = replacements.get(previous.set.id)
  for (let hops = 0; next !== undefined && hops <= replacements.size; hops++) {
    replacementSetId = next
    next = replacements.get(next)
  }
  if (replacementSetId !== undefined) {
    const newSetRows = rows.filter((r) => r.set.id === replacementSetId)
    const match = matchInReplacementSet(previous.set.sets, previous.diff.difficultyFilename, newSetRows)
    if (match) {
      candidate = match
      via = 'replacement-match'
    }
  }

  // ② `:600-608`：重取并判可选。
  const fresh = rows.find((r) => sameIdentity(r, candidate))
  if (fresh && isSelectable(fresh)) {
    return via === null ? { kind: 'keep', row: fresh } : { kind: 'select', row: fresh, via }
  }

  // ② `:618-632`：同一集合（重取到的那份难度所在的集合）里的第一个可选难度。
  const sameSet = rows.find((r) => r.set.id === candidate.set.id && isSelectable(r))
  if (sameSet) return { kind: 'select', row: sameSet, via: 'same-set' }

  // ② `:635-637` + `:610-615`：SetDefault → NextRandom。
  return { kind: 'random' }
}

// ---------------------------------------------------------------------------------------------
// 35c 号追加票（DEBTS D51 的 ⑤ 条 + D54 之外的四条）：上面 `reacquireSelection` 只覆盖
// 「**已有**选中项，库刷新后它是否还成立」。下面几条覆盖其余四种「当前没有可用的选中项」的
// 情形——官方都在 `SongSelect.cs:588-640` / `BeatmapCarousel.cs` 里，逐条给行号。
//
// 与 35b 同一条纪律：纯函数、不读 UI 状态、随机源可注入，`SongSelect.svelte` 只负责接线。
// ---------------------------------------------------------------------------------------------

/** 「这个谱面集在库里还有没有行」——② 与 ③ 共用的「集合是否仍存在」判据。 */
/** ② `SongSelect.cs:618-632` 的离线取值：同一集合里第一个可选难度。
 *  `difficultyRecommender` 在无账号时恒为 null（`DifficultyRecommender.cs:100-118`），
 *  所以官方那行的实际结果是 `validBeatmaps.First()`；这里的 `Rows.find(...)` 与
 *  `reacquireSelection` 第二档用的是同一条规则，只是入口不同（那条从 `candidate.set.id` 走，
 *  这条由调用方直接给集合 id）。
 *
 *  注意与 `pickFallbackAfterSetRemoval` **不是**同一条规则：删除整份集合之后那个集合里已经
 *  没有难度可挑，官方在那里改按**显示顺序**就近选（`BeatmapCarousel.cs:186-204`），不是同集合。 */
export function pickFirstSelectableInSet(
  rows: readonly SongSelectRow[],
  setId: string,
  isSelectable: (row: SongSelectRow) => boolean,
): SongSelectRow | null {
  return rows.find((r) => r.set.id === setId && isSelectable(r)) ?? null
}

/**
 * ① 隐藏当前选中的难度（`SongSelect.cs:618-633`）：先在同集合里找别的可选难度，找不到才随机。
 *
 * 与 35b 的 `reacquireSelection` 分开是因为**判可选的口径不同**：那条路径上「不可选」包含
 * 「整份集合已被替换删除」，而这里是「这份难度刚被标隐藏，集合还在」。混在一起会让
 * 「隐藏」也走进替换认领分支——那条分支要求调用方提供 `replacements` 映射，隐藏时是空的，
 * 结果是同集合第一档正好被跳过、直接掉到随机。官方的两条分支也确实分开（`:618-633` 与
 * `:635-637`），这里照分支拆函数。
 */
export function reacquireAfterHide(
  hiddenRow: SongSelectRow,
  rows: readonly SongSelectRow[],
  isSelectable: (row: SongSelectRow) => boolean,
): SelectionReacquireOutcome {
  // `handleHideRow` 的 `canHideDifficulty` 已经保证集合里至少还剩一个可见难度，所以这一档
  // 在实践中总能命中；保留随机兜底是因为它是纯函数，不能依赖调用方一定守住了那个前提
  // （官方这里也是 `if (validBeatmaps.Any())` 先判空再回落，不是无条件取 First）。
  const sameSet = pickFirstSelectableInSet(rows, hiddenRow.set.id, isSelectable)
  if (sameSet) return { kind: 'select', row: sameSet, via: 'same-set' }
  return { kind: 'random' }
}

/**
 * ② 删除当前选中的整份谱面集（`BeatmapCarousel.cs:160-234` Remove 分支）：从**删除前**选中的
 * 那个位置起，按显示顺序向后找最近的一项（`:186-194`），向后找不到再向前（`:199-204`）。
 *
 * ⚠️ **入参必须是删除前的列表 + 同一个列表里的下标**（`beforeRows` / `oldIndex`），不是删除后的。
 * 这不是风格问题，是官方那条分支的实际语义：`BeatmapCarousel.cs:180` 里 `GetCarouselItems()`
 * 读的是 `Carousel.cs:346-348` 的 `carouselItems`，而它**只在** `Carousel.cs:400-403` 那条异步
 * 滤波的 `Schedule` 里被赋值 ⇒ 在这个同步的 `CollectionChanged` 回调里，`items` 还是**删除前**
 * 的显示列表。`:837` 的 `CurrentSelectionIndex => currentSelection.Index` 同理——`Selection.Index`
 * 是 `FindCarouselItemsForSelection`（`Carousel.cs:881`，同样只在那次滤波里跑）按**当时那份** `items`
 * 的位置填的，所以它也是删除前的下标。
 * 于是 `:187` 的 `for (int i = CurrentSelectionIndex.Value + 1; i < items.Count; i++)` 是
 * 「从删除前下标 +1 起扫**删除前**的表」，被删掉的项靠 `:210-211` 的
 * `if (!Items.Contains(groupedBeatmap.Beatmap)) return false` 跳过——**那句守卫的存在本身就说明
 * 扫的是旧表**（扫新表的话被删项根本不在里面，不需要这个判断）。
 *
 * 拿"删除前下标"去索引"删除后的列表"会算错：删除前 `[A1,B1,B2,C1,D1]` 选中 `B2`（下标 2）、
 * 删掉 `B` 之后，正确回落是 `C1`（从 3 起扫旧表、跳过已删的 B2），而按下标 2 去索引删除后的
 * `[A1,C1,D1]` 会得到 `D1`。单难度集合看不出差别（被删块的起点恰好等于 oldIndex），所以夹具里
 * 必须有**一个集合多个难度**的用例——见 `songSelectReacquire.test.mts` 的判别性用例。
 *
 * `excludedSetIds` = 本次操作里一并被删掉的集合：官方 `:222-223` 对「同一批里也被删掉的集合」
 * 显式 `return false` 跳过（`oldItems.Contains(groupedSet.BeatmapSet)`），照做。
 *
 * 与 35b 的差别（票面第 2 条）：官方选的是「显示顺序上最近的一项」，**不是**同一集合里的另一份
 * 难度——被删的整个集合里已经没有难度可挑，这一点与本项目 35b 的实现不同，不要混。
 */
export function pickFallbackAfterSetRemoval(
  beforeRows: readonly SongSelectRow[],
  oldIndex: number,
  excludedSetIds: ReadonlySet<string>,
  isSelectable: (row: SongSelectRow) => boolean,
): SongSelectRow | null {
  // 候选 = 既没被本批删掉、又仍然可选（`:208-231` 的两个守卫：`CheckValidForSetSelection`
  // 与 `!Items.Contains(...)`）。两个守卫在本项目的数据形状下合并成一句——本站显示列表里
  // 每一项都是难度行（没有 `GroupedBeatmapSet` 面板），所以「留下一个集合面板、再由
  // `selectRecommendedDifficultyForBeatmapSet`（`:509-517`）挑它的第一个可见难度」在结果上
  // 等价于「挑这个集合在显示顺序里第一次出现的那一行」。
  const candidates = (row: SongSelectRow): boolean => !excludedSetIds.has(row.set.id) && isSelectable(row)

  // `:187`：从删除前下标 +1 起向后扫。
  for (let i = Math.max(0, oldIndex) + 1; i < beforeRows.length; i++) {
    if (candidates(beforeRows[i])) return beforeRows[i]
  }
  // `:199-204`：向前扫从 `min(count-1, CurrentSelectionIndex)` 起——**含删除前那个下标本身**。
  // 扫的是旧表，所以那个位置上的项如果正好是被删的，会被 `candidates` 挡掉，继续往前。
  for (let i = Math.min(beforeRows.length - 1, oldIndex); i >= 0; i--) {
    if (candidates(beforeRows[i])) return beforeRows[i]
  }
  return null
}

/**
 * ③ `SongSelect.cs:610-615`：**完全没有选中项**时官方随机选一个（`carousel.NextRandom()`）。
 * ④ `BeatmapCarousel.cs:976-1000`：随机单位是**谱面集**（`grouping.BeatmapSetsGroupedTogether`
 * 为真时走 `nextRandomSet()`），不是难度行——比 35b 无对应分支走的 `pickRandomRow`（在可见难度
 * 行上均匀抽）粒度更粗。判据出处 `BeatmapCarouselFilterGrouping.cs:154-167`
 * `ShouldGroupBeatmapsTogether`：默认排序/分组下为真（本项目默认 sort=title、group=none）。
 *
 * `BeatmapCarousel.cs:1082-1099` 的 `RandomPermutation` 语义（`OsuConfigManager.cs:55` 的默认值）：
 * 先在「本轮还没抽过的集合」里等概率抽一个；都抽过之后**清空历史重来**（`:1089`），并且这一次
 * 排除掉当前所在的集合（`:1091-1092`，避免"重来"那一轮第一次就抽回刚刚那首）。
 *
 * `setIdFor` 取每一行的集合 id——用 `random` 抽到的集合里，官方 `selectRecommendedDifficultyForBeatmapSet`
 * （`:1066-1112` 末尾 → `:509-517`）取的是**该集合里第一个可见难度**（离线推荐器恒 null）。
 *
 * **照的是什么、刻意不照什么**（未照的部分是决定，不是遗漏）：
 *   照：已抽集合的排除（`:1084-1085`）、抽完一轮清空历史（`:1089`）、重来那一轮排除当前集合
 *       （`:1091-1092`）、池空即失败返回 false（`:1095-1096`）、抽到的集合取首个难度（`:1110`）。
 *   不照：`randomHistory` 与 `PreviousRandom()` 回退（`:1114-1146`，本项目选歌页没有"上一张随机"
 *       这个入口，属于另一张票）；`spinSample`/`visiblePanelCountBetweenItems` 那套轮盘音效与
 *       面板间滚动（`:1013-1015`，观感面，不在本票）；`RandomSelectAlgorithm.Random` 分支
 *       （`:1102-1104`，本项目设置里没有这一项，默认即 `RandomPermutation`，
 *       `OsuConfigManager.cs:55`）。
 */
export function pickRandomSetThenFirstDifficulty(
  rows: readonly SongSelectRow[],
  visitedSetIds: ReadonlySet<string>,
  random: RandomSource,
  currentSetId?: string,
): { row: SongSelectRow; setId: string; reset: boolean } | null {
  if (rows.length === 0) return null

  // 显示顺序上的集合顺序（首次出现即代表它的位置），与 `uniqueSetRows` 同序。
  const setOrder: string[] = []
  const firstRowOfSet = new Map<string, SongSelectRow>()
  for (const row of rows) {
    if (firstRowOfSet.has(row.set.id)) continue
    firstRowOfSet.set(row.set.id, row)
    setOrder.push(row.set.id)
  }

  let pool = setOrder.filter((id) => !visitedSetIds.has(id))
  let reset = false

  if (pool.length === 0) {
    // `:1089`：本轮抽完，清空历史重来；`:1091-1092` 排除当前集合。
    reset = true
    pool = setOrder.filter((id) => id !== currentSetId)
    // 库里只剩当前这一个集合时官方也会 `notYetVisitedSets.Count == 0` ⇒ 返回 false（`:1095-1096`），
    // 即"随机"失败、不动选中项——不是硬挑回当前那一首。
    if (pool.length === 0) return null
  }

  const index = Math.min(Math.floor(random() * pool.length), pool.length - 1)
  const setId = pool[index]
  const row = firstRowOfSet.get(setId)
  return row ? { row, setId, reset } : null
}

/** ⑤ `BeatmapCarousel.cs:519-565` `attemptSelectSingleFilteredResult()`（由
 *  `HandleFilterCompleted` `:477-481` 调用）：「If we don't have a selection and there's a single
 *  beatmap set returned, select it for the user.」
 *
 *  与官方的两处对齐（`:528-546`）：① 只要可见行里有**两个不同的集合**就整个放弃（`:542-545`）；
 *  ② 如果当前选中项本来就在这个唯一集合里，不要重新推荐（`:550-564` 的
 *  `preexistingSelection`），保留它自己——但「它所在的那一行已经不在可见列表里」时要把它捞回来
 *  （`:556-559`）。本项目 `selected` 是行对象、`sortedRows` 是每次重算的新数组，所以②的
 *  「还在不在」按身份（集合 id + 难度文件名）判，而不是按对象引用。
 *
 *  返回 `null` = 官方那条「>1 个集合 ⇒ 不选」的分支，调用方什么都不做。 */
export function pickSingleSetResult(
  visibleRows: readonly SongSelectRow[],
  selected: SongSelectRow | null,
): SongSelectRow | null {
  if (visibleRows.length === 0) return null

  const first = visibleRows[0]
  if (visibleRows.some((r) => r.set.id !== first.set.id)) return null

  const preexisting = selected === null
    ? null
    : visibleRows.find((r) => sameIdentity(r, selected))
  if (preexisting) return preexisting

  // `:564` `RequestRecommendedSelection(beatmaps)` —— 离线推荐器恒 null ⇒ 首个难度。
  return first
}
