// 35b 号追加票：谱面库变化（重导入替换）之后，选歌页重新取选中项——官方规则的纯逻辑移植。
//
// **缺陷**（`.scratch/DEBTS.md` D14）：`SongSelect.svelte` 的 `refresh()` 只替换 `sets`，从不重新
// 绑定 `selected`。先选中旧难度、再导入同一谱面集的替换版之后，详情面板仍指向已被删除的旧难度，
// 旧成绩的 md5 恰好等于这份过期 `selected` 的 md5，于是旧版本的成绩照样列在榜上，「开始」玩的却是新内容。
//
// **官方怎么做**（`git show pinned-b11b274d:<path>`，逐行核对过）——重导入在官方是一次 realm 事务：
// 旧集合标 `DeletePending`、新集合入库（`RealmArchiveModelImporter.cs:398-435`，其中
// `BeatmapImporter.cs:207-223` 的 `PreImport` 把同 OnlineID 的旧集合标删，`:215`）。
// `RealmDetachedBeatmapStore.cs:85-111` 把「一删一增且 OnlineID 相同」识别成**替换**
// （`MoveAndReplace`），于是选歌页收到的是两段逻辑：
//   ① `BeatmapCarousel.cs:240-290`（Replace 分支）：按旧集合的难度顺序逐个在新集合里找对应难度——
//      先按 `OnlineID > 0` 相等，再按 `DifficultyName` + `Ruleset` 相等（`:258-260`）；被认领的新难度
//      从候选池里移除（`:278`）。若旧难度正是当前选中项且找到了对应，就直接选中这份新难度（`:271-275`）。
//   ② `SongSelect.cs:588-640` `ensureGlobalBeatmapValid`：重新取当前选中项并检查是否仍可选
//      （`:600-608`；可选判据 `:642-657`：未隐藏、所属集合未标删）。不可选时先在**同一集合**里挑
//      别的可选难度（`:618-633`，`difficultyRecommender?.GetRecommendedBeatmap(...) ?? validBeatmaps.First()`；
//      推荐器的映射只由在线成绩统计填充（`DifficultyRecommender.cs:59-85`），本项目无账号，
//      `:100-118` 恒返回 null ⇒ 取集合内第一个可选难度）；仍没有就
//      `Beatmap.SetDefault()`（`:635-637`），下一轮 `ensureGlobalBeatmapValid` 见到默认谱面便
//      `carousel.NextRandom()`（`:610-615`）——**随机**。
//   注意 ② 的「同一集合」是**重取到的那份难度所在的集合**（`:622` `currentBeatmap.BeatmapSetInfo`）：
//   ① 没找到对应时，重取到的仍是旧难度，它的集合是已标删的旧集合，里面没有任何可选难度 ⇒ 不会
//   回落到新版本的别的难度，而是随机。只有 ① 找到了对应、但那份新难度本身不可选（例如被隐藏）时，
//   ② 才会在新集合里挑第一个可选难度。
//
// **本项目的对应物**：「集合」= `StoredBeatmapSetMeta`（`id` 每次导入新生成，替换是硬删除旧集合，见
// `storage/import.ts`）；替换关系不靠 OnlineID 去猜，直接用导入结果里的 `replaced` 记录
// （`replacedId → id`）——那正是 `RealmDetachedBeatmapStore` 那条启发式要还原的同一个事实。
// 「可选」= 未被软隐藏（官方 `Hidden`）；标删在这里表现为整份集合已不在库里。官方的
// `AllowGameplayWithRuleset` 那一项不在这里判：301 起全局模式存在，调用方把它并进 `isSelectable`（只看模式与隐藏，同 `SongSelect.svelte` 的 `ensureSelectionInRuleset`）。
//
// **刻意不在本模块里的**：选中项为空（没选过任何东西）时官方会随机选一个（`:611`，`Beatmap.IsDefault`），
// 本项目的选歌页允许「有行但没有选中」这个状态（`tests/library-management.spec.ts` 的 Delete 键
// 用例依赖它），调用方只在**确有选中项**时才调本模块。删除整份集合后的「按显示顺序就近重选」
// （`BeatmapCarousel.cs:160-234`，Remove 分支）是另一条路径，不在 35b 范围。

import type { SongSelectRow } from './songSelectFilter.ts'
import type { CarouselItem } from './songSelectCarousel.ts'
import type { StoredDifficultyMeta } from '../storage/library.ts'
import type { ImportOutcome } from '../storage/import.ts'

export type SelectionReacquireOutcome =
  /** 原选中项仍可选——换成刷新后那份行对象（官方 `:601` 的 refetch），身份不变。 */
  | { kind: 'keep'; row: SongSelectRow }
  /** 选中项换成了另一份难度：`replacement-match` = ① 在替换版里找到的对应难度；
   *  `same-set` = ② 同一集合里的第一个可选难度。 */
  | { kind: 'select'; row: SongSelectRow; via: 'replacement-match' | 'same-set' }
  /** ② 的最后一档：`SetDefault` → `NextRandom`。调用方走 `songSelectRandom.ts` 的 `nextRandom`（失败就保持无选中）。 */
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

/** ② `SongSelect.cs:618-632` 的离线取值：同一集合里第一个可选难度。
 *
 *  43o（R24）：这里按**存储顺序**（`activeSet.Beatmaps.Where(有效)` 的顺序，`:621-630`）取第一个，**不是**轮播的显示顺序（ruleset 再星级）——
 *  调用方传 `flattenLibrary` 出来的行（存储顺序），不要传排序后的行。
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
 * ② 删除当前选中的整份谱面集（`BeatmapCarousel.cs:160-234` Remove 分支）：从**删除前**选中项在全部项里的位置起，按显示顺序向后找最近的
 * 一个「可选为集合选中」的项（`:186-194`），向后找不到再向前（`:199-204`）。
 *
 * ⚠️ **入参必须是删除前的模型项 + 同一份项里的下标**（`items` / `oldIndex`），不是删除后的。
 * 这不是风格问题，是官方那条分支的实际语义：`BeatmapCarousel.cs:180` 里 `GetCarouselItems()`
 * 读的是 `Carousel.cs:346-348` 的 `carouselItems`，而它**只在** `Carousel.cs:400-403` 那条异步
 * 滤波的 `Schedule` 里被赋值 ⇒ 在这个同步的 `CollectionChanged` 回调里，`items` 还是**删除前**
 * 的项列表。`:837` 的 `CurrentSelectionIndex => currentSelection.Index` 同理——`Selection.Index`
 * 是 `FindCarouselItemsForSelection`（`Carousel.cs:881`，同样只在那次滤波里跑）按**当时那份** `items`
 * 的位置填的，所以它也是删除前的下标。
 * 于是 `:187` 的 `for (int i = CurrentSelectionIndex.Value + 1; i < items.Count; i++)` 是
 * 「从删除前下标 +1 起扫**删除前**的表」，被删掉的项靠 `:210-211` 的
 * `if (!Items.Contains(groupedBeatmap.Beatmap)) return false` 与 `:222-223` 的 `oldItems.Contains(groupedSet.BeatmapSet)`
 * 跳过——**那两句守卫的存在本身就说明扫的是旧表**。
 *
 * 43o 起扫的是**模型的全部项**（`CarouselModel.items`：含分组标题、集合面板、集内难度、当前不可见的项），下标是选中难度项在其中的位置——
 * 与官方 `GetCarouselItems()` / `CurrentSelectionIndex` 逐项对应。可选判据 `CheckValidForSetSelection`（`:569-585`）：
 *   · 集合面板 ⇒ 真（选它的推荐难度 = 显示顺序里第一个可选的难度行，`SongSelect.cs:336-340`）；
 *   · 难度项 ⇒ 仅当单独成行（`kind === 'standalone'`；集内难度 `kind === 'beatmap'` 在成组时为假）；
 *   · 分组标题 ⇒ 假。
 * 成组时向前扫因此落到前一个集合的**集合面板**、选它的第一个难度（旧实现按扁平行扫，落到前一个集合的**最后**一个难度）。
 *
 * `oldIndex === null`（选中项不在项表里：被搜索筛掉了、或根本没有选中项）⇒ 官方 `CurrentSelectionIndex != null` 为假，整段跳过（`:178`）⇒ 返回 null，
 * 由调用方按「没有选中项」走 35c 的 ⑤③（单结果 / 随机）。旧实现把「找不到」当 0 往后扫，是偏差。
 *
 * `excludedSetIds` = 本次操作里一并被删掉的集合：官方 `:222-223` 对「同一批里也被删掉的集合」
 * 显式 `return false` 跳过（`oldItems.Contains(groupedSet.BeatmapSet)`），照做。
 *
 * 与 35b 的差别（票面第 2 条）：官方选的是「显示顺序上最近的一项」，**不是**同一集合里的另一份
 * 难度——被删的整个集合里已经没有难度可挑，这一点与本项目 35b 的实现不同，不要混。
 */
export function pickFallbackAfterSetRemoval(
  items: readonly CarouselItem[],
  oldIndex: number | null,
  excludedSetIds: ReadonlySet<string>,
  isSelectable: (row: SongSelectRow) => boolean,
): SongSelectRow | null {
  if (oldIndex === null || items.length === 0) return null

  /** `attemptSelection`（`:206-231`）：这一项能不能当回落目标，能的话返回要选中的行。 */
  const attempt = (item: CarouselItem): SongSelectRow | null => {
    switch (item.kind) {
      case 'group':
      case 'beatmap':
        return null // `CheckValidForSetSelection`：分组标题恒假；集内难度在成组时为假
      case 'standalone':
        return !excludedSetIds.has(item.setId) && isSelectable(item.row) ? item.row : null
      case 'set':
        return excludedSetIds.has(item.setId) ? null : (item.rows.find(isSelectable) ?? null)
    }
  }

  // `:187`：从删除前下标 +1 起向后扫。
  for (let i = Math.max(0, oldIndex) + 1; i < items.length; i++) {
    const row = attempt(items[i]!)
    if (row) return row
  }
  // `:199-204`：向前扫从 `min(count-1, CurrentSelectionIndex)` 起——**含删除前那个下标本身**。
  for (let i = Math.min(items.length - 1, oldIndex); i >= 0; i--) {
    const row = attempt(items[i]!)
    if (row) return row
  }
  return null
}

// ③④（「没有选中项 ⇒ 随机」与随机的取样单位 / 历史）：43h 起与页脚随机按钮、F2 / Shift+F2 共用
// `songSelectRandom.ts` 的同一份实现（官方 `BeatmapCarousel.NextRandom()`），不在本模块里。

/** ⑤ `BeatmapCarousel.cs:519-565` `attemptSelectSingleFilteredResult()`（由
 *  `HandleFilterCompleted` `:477-481` 调用）：「If we don't have a selection and there's a single
 *  beatmap set returned, select it for the user.」
 *
 *  43o：`visibleRows` 必须是**显示顺序**的行（`displayRows(model)`，分组后的顺序），不是排序后、分组前的行——
 *  「推荐难度 = 第一个」按分组后的第一个算（`:564` `RequestRecommendedSelection(beatmaps)`，`beatmaps` 来自 `GetCarouselItems()` 的顺序）。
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
