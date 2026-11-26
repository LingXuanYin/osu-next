// 43h 号追加票：选歌页随机选择——页脚 Random 按钮、F2 / Shift+F2、35c 的「没有选中项 ⇒ 随机」
// 三个入口共用这一份状态与取样规则（DEBTS D71）。纯函数、不读 UI 状态、随机源可注入；
// `SongSelect.svelte` 只负责接线。
//
// 官方规则（`pinned-b11b274d`，`osu.Game/Screens/Select/` 下的文件省略目录）：
//
// | 规则 | 出处 | 本仓 |
// | --- | --- | --- |
// | 状态：`previouslyVisitedRandomBeatmaps`（难度集合）+ `randomHistory`（`GroupedBeatmap` 列表） | `BeatmapCarousel.cs:969-971` | `RandomSelectionState` 的 `visited` / `history` |
// | 默认算法 `RandomPermutation` | `osu.Game/Configuration/OsuConfigManager.cs:55` | 只移植这一种；`RandomSelectAlgorithm.Random`（`BeatmapCarousel.cs:1054-1056,1102-1104`）是官方的用户设置，本仓没有这项设置，不移植 |
// | Next：列表为空 ⇒ 失败 | `:978-981` | `nextRandom` 返回 `row: null`，状态不变 |
// | Next：先把**取样前**的选中项（只认它在当前列表里的那一项 `CurrentSelectionItem`）记进历史与已访问 | `:983-995` | 选中项不在可见行里 ⇒ 什么都不记 |
// | Next：按集合还是按难度取样，看 `grouping.BeatmapSetsGroupedTogether` | `:997-1000`；判据 `BeatmapCarouselFilterGrouping.cs:64,154-167` | 调用方传 `setsTogether`，值来自 `songSelectCarousel.ts` 的 `setsGroupedTogether(sort, group)`（43o 起 R1 只有那一份） |
// | Next 失败：撤回刚记的历史，已访问不撤 | `:1002-1007` | 同 |
// | 按难度：池 = 可见难度减已访问；池空 ⇒ 已访问里去掉全部可见难度，池 = 全部可见难度再去掉当前选中项 | `:1037-1045` | 同 |
// | 按集合：池 = 可见集合减「已访问难度所属的集合」；池空 ⇒ 已访问里去掉可见集合的**全部**难度，池 = 全部可见集合再去掉当前选中项所在集合 | `:1084-1093` | 同 |
// | 池仍空 ⇒ 失败；否则 `RNG.Next(count)` 等概率取一项 | `:1047-1050`、`:1095-1098` | `floor(random() × n)`，只在池非空时调用一次随机源 |
// | 抽中集合 ⇒ 选它的推荐难度 | `:1110` → `:509-517` → `SongSelect.cs:336-340` | 推荐器的映射只由在线成绩统计填充（`osu.Game/Beatmaps/DifficultyRecommender.cs:59-87`），本仓无账号 ⇒ `GetRecommendedBeatmap` 恒 null（`:100-118`）⇒ `First()` = 该集合在显示顺序里的第一个难度 |
// | 有分组展开时只在展开的分组里取样；展开的分组已不存在（陈旧）⇒ 按没有展开分组处理 | `:1022-1029`、`:1068-1076`（R31、R33） | 43o：`nextRandom` 的 `pool` = `poolForExpandedGroup(candidates, 展开的分组键)`；`candidates`（全部项）只用于 `before` 与 Previous |
// | Previous：列表为空 ⇒ 失败；历史为空 ⇒ 失败 | `:1116-1121`、`:1150` | 同 |
// | Previous：弹出最后一条；在**全部**项里按难度找它（同分组优先），不受展开分组限制（R32） | `:1123-1130` | 同 |
// | Previous：找不到（被筛掉、隐藏、删除、重导入换了新集合）⇒ 失败，**这一条已被弹出**，下次回退取更早的一条 | `:1132-1133` | 同 |
// | Previous：找到 ⇒ 当前选中项从已访问里移除，选中那一条 | `:1135-1138`、`:1146` | 同 |
// | 可见 = 通过筛选；隐藏的难度不在列表里 | `BeatmapCarouselFilterMatching.cs:41-42` | 调用方传入的候选 = `groups` 展开后的行（已过软隐藏 / 搜索 / 星级） |
//
// 输入（Shift / 右键 / F2 / Shift+F2）的规则表在 `SongSelect.svelte` 的随机按钮处理函数头注释里。
//
// 难度身份 = 集合 id + 难度文件名（与 `songSelectReacquire.ts` 的 `sameIdentity` 同一口径，对应官方
// `BeatmapInfo` 按 ID 相等）。本仓重导入替换会生成新的集合 id（`songSelectReacquire.ts` 头注释），
// 官方替换同样新建 `BeatmapSetInfo` / `BeatmapInfo`——所以「重导入后旧历史找不到」两边一致。

import type { RandomSource, SongSelectRow } from './songSelectFilter.ts'
import type { PhysicalKey, Slot } from '../settings/keybinds.ts'
import { slotMatches } from './songSelectKeys.ts'

/** 列表里的一项：难度行 + 它所在的分组键（不分组时是空串）。官方 `GroupedBeatmap`。 */
export interface RandomCandidate {
  readonly row: SongSelectRow
  readonly group: string
}

/** 一个难度的身份（官方 `BeatmapInfo` 的相等判据）。 */
export interface RandomBeatmapRef {
  readonly setId: string
  readonly difficultyFilename: string
}

export interface RandomHistoryEntry {
  readonly beatmap: RandomBeatmapRef
  readonly group: string
}

export interface RandomSelectionState {
  /** 官方 `previouslyVisitedRandomBeatmaps`：键 = `randomBeatmapKey`。 */
  readonly visited: ReadonlyMap<string, RandomBeatmapRef>
  /** 官方 `randomHistory`，末尾是最近一条。 */
  readonly history: readonly RandomHistoryEntry[]
}

export const EMPTY_RANDOM_STATE: RandomSelectionState = { visited: new Map(), history: [] }

/** 一步的结果。`row === null` = 官方返回 `false`（调用方不改选中项）；`state` 无论成败都要写回
 *  （失败也可能改了状态：Next 失败保留已访问，Previous 失败已弹出一条历史）。 */
export interface RandomStepResult {
  readonly state: RandomSelectionState
  readonly row: SongSelectRow | null
}

export function randomBeatmapKey(ref: RandomBeatmapRef): string {
  return `${ref.setId}\u0000${ref.difficultyFilename}`
}

function refOf(row: SongSelectRow): RandomBeatmapRef {
  return { setId: row.set.id, difficultyFilename: row.diff.difficultyFilename }
}

function sameBeatmap(row: SongSelectRow, ref: RandomBeatmapRef): boolean {
  return row.set.id === ref.setId && row.diff.difficultyFilename === ref.difficultyFilename
}

/**
 * 取样池（R31、R33）：展开的分组还存在（有候选属于它）⇒ 该分组里的项；没有展开的分组、或它已陈旧（分组不存在了）⇒ 全部项。
 * 官方 `BeatmapCarousel.cs:1022,1068`：`ExpandedGroup != null && grouping.GroupItems.TryGetValue(ExpandedGroup, …)`。
 * 不分组（分组键恒为空串）时展开的分组键是 null ⇒ 全部。
 */
export function poolForExpandedGroup(candidates: readonly RandomCandidate[], expandedGroupKey: string | null): readonly RandomCandidate[] {
  if (expandedGroupKey === null) return candidates
  const inGroup = candidates.filter((c) => c.group === expandedGroupKey)
  return inGroup.length > 0 ? inGroup : candidates
}

function pickIndex(random: RandomSource, count: number): number {
  return Math.min(Math.floor(random() * count), count - 1)
}

/** `:1020-1064` `nextRandomBeatmap`（`RandomPermutation` 分支）。会改 `visited`。 */
function nextRandomBeatmap(
  candidates: readonly RandomCandidate[],
  visited: Map<string, RandomBeatmapRef>,
  current: SongSelectRow | null,
  random: RandomSource,
): SongSelectRow | null {
  let pool = candidates.filter((c) => !visited.has(randomBeatmapKey(refOf(c.row))))
  if (pool.length === 0) {
    for (const c of candidates) visited.delete(randomBeatmapKey(refOf(c.row)))
    // `:1043-1044` 去掉的是当前选中的那一项。本仓一个难度只在列表里出现一次，按身份去掉即可。
    pool = current ? candidates.filter((c) => !sameBeatmap(c.row, refOf(current))) : [...candidates]
  }
  if (pool.length === 0) return null
  return pool[pickIndex(random, pool.length)].row
}

/** `:1066-1112` `nextRandomSet`（`RandomPermutation` 分支）。会改 `visited`。 */
function nextRandomSet(
  candidates: readonly RandomCandidate[],
  visited: Map<string, RandomBeatmapRef>,
  current: SongSelectRow | null,
  random: RandomSource,
): SongSelectRow | null {
  // 官方 `grouping.SetItems.Keys`：(分组, 集合) 对，按显示顺序首次出现排列；同一集合出现在两个分组里就是两项。
  // 每项记下它在显示顺序里的第一个难度——`:509-517` 的推荐难度（离线 ⇒ 第一个）。
  const sets: Array<{ setId: string; first: SongSelectRow }> = []
  const seen = new Set<string>()
  for (const c of candidates) {
    const key = `${c.group}\u0000${c.row.set.id}`
    if (seen.has(key)) continue
    seen.add(key)
    sets.push({ setId: c.row.set.id, first: c.row })
  }

  const visitedSetIds = new Set([...visited.values()].map((r) => r.setId))
  let pool = sets.filter((s) => !visitedSetIds.has(s.setId))
  if (pool.length === 0) {
    const visibleSetIds = new Set(sets.map((s) => s.setId))
    for (const [key, ref] of [...visited]) if (visibleSetIds.has(ref.setId)) visited.delete(key)
    pool = current ? sets.filter((s) => s.setId !== current.set.id) : [...sets]
  }
  if (pool.length === 0) return null
  return pool[pickIndex(random, pool.length)].first
}

export interface NextRandomInput {
  /** 全部项（官方 `GetCarouselItems()` 里的 `GroupedBeatmap`，显示顺序，含当前不可见的，已过全部筛选）。只用来找取样前的选中项（`before`）。 */
  readonly candidates: readonly RandomCandidate[]
  /** 取样池（R31）：缺省 = `candidates`。调用方用 `poolForExpandedGroup` 把它限制到展开的分组。 */
  readonly pool?: readonly RandomCandidate[]
  /** 当前选中项（官方 `CurrentSelection`），可能已不在列表里。 */
  readonly current: SongSelectRow | null
  readonly setsTogether: boolean
  readonly random: RandomSource
}

/** 官方 `NextRandom()`（`BeatmapCarousel.cs:976-1018`）。 */
export function nextRandom(state: RandomSelectionState, input: NextRandomInput): RandomStepResult {
  const { candidates, current, setsTogether, random } = input
  const pool = input.pool ?? candidates
  if (candidates.length === 0) return { state, row: null }

  const visited = new Map(state.visited)
  const history = [...state.history]
  // `:983-995`：`CurrentSelectionItem` 只在选中项还在列表里时非空。
  const before = current ? candidates.find((c) => sameBeatmap(c.row, refOf(current))) ?? null : null
  if (before) {
    history.push({ beatmap: refOf(before.row), group: before.group })
    visited.set(randomBeatmapKey(refOf(before.row)), refOf(before.row))
  }

  const row = setsTogether ? nextRandomSet(pool, visited, current, random) : nextRandomBeatmap(pool, visited, current, random)

  if (!row) {
    if (before) history.pop()
    return { state: { visited, history }, row: null }
  }
  return { state: { visited, history }, row }
}

export interface PreviousRandomInput {
  readonly candidates: readonly RandomCandidate[]
  readonly current: SongSelectRow | null
}

/** 官方 `PreviousRandom()`（`BeatmapCarousel.cs:1114-1151`）。`candidates` 是**全部**项，不受展开分组限制（R32）。 */
export function previousRandom(state: RandomSelectionState, input: PreviousRandomInput): RandomStepResult {
  const { candidates, current } = input
  if (candidates.length === 0 || state.history.length === 0) return { state, row: null }

  const history = state.history.slice(0, -1)
  const entry = state.history[state.history.length - 1]
  const matches = candidates.filter((c) => sameBeatmap(c.row, entry.beatmap))
  const item = matches.find((c) => c.group === entry.group) ?? matches[0]
  if (!item) return { state: { visited: state.visited, history }, row: null }

  const visited = new Map(state.visited)
  if (current) visited.delete(randomBeatmapKey(refOf(current)))
  return { state: { visited, history }, row: item.row }
}

export type RandomAction = 'next' | 'previous'

/**
 * 按键 → 随机动作。绑定来自 32 号票的改键表（`selectNextRandom` 默认 F2、`selectPreviousRandom` 默认
 * Shift+F2，`src/settings/keybinds.ts` 的 songSelect 类，出处 `GlobalActionContainer.cs:213-214`），
 * 玩家改过键就按改过的来。
 *
 * 命中条件与 `keybinds.ts` 的 `matchActions` 相同（绑定里的键都按着、且包含这次按下的键），另加一条：
 * 修饰键必须**完全一致**。官方 `GlobalActionContainer` 用 `KeyCombinationMatchingMode.Modifiers`
 * （`GlobalActionContainer.cs:22`）——按住 Shift 时 F2 那条绑定不命中、只有 Shift+F2 命中；Ctrl+F2
 * 两条都不命中。`matchActions` 不比修饰键（按住 Shift 按 F2 两条都会命中），所以这里自己判。
 * 按下的若是修饰键本身（例如按住 F2 再按 Shift），只认纯修饰键的绑定（osu-framework
 * `osu.Framework/Input/Bindings/KeyBindingContainer.cs:239-247`，`pinned-framework-2026.629.0`）。
 * 两条都命中（玩家把两个动作绑到同一组合上）时取 Next：官方默认表里它排在前面（`:213-214`）。
 */
export function matchRandomAction(
  bindings: ReadonlyMap<string, readonly Slot[]>,
  pressedKeys: ReadonlySet<PhysicalKey>,
  triggerKey: PhysicalKey,
): RandomAction | null {
  // 43m：修饰键精确匹配、触发键是修饰键时只认纯修饰键槽位、单字母键槽位丢弃，这几条与选歌页其余动作共用 `slotMatches`（`songSelectKeys.ts`），修一处同步全部。
  const exact = (action: string): boolean => (bindings.get(action) ?? []).some((slot) => slotMatches(slot, pressedKeys, triggerKey))
  if (exact('selectNextRandom')) return 'next'
  if (exact('selectPreviousRandom')) return 'previous'
  return null
}
