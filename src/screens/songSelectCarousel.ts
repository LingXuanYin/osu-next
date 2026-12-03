// 43o（2a）：选歌页轮播的模型与状态——全部是纯函数，`SongSelect.svelte` 只接线（2b）。
//
// 官方出处（`pinned-b11b274d`，目录省略；规则编号 R* 见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §1）：
//   · `Screens/Select/BeatmapCarouselFilterGrouping.cs:64,84-141,154-167`：项列表怎么形成、哪些初始可见、R1。
//   · `Screens/Select/BeatmapCarousel.cs:353-413`：激活（点分组 / 点集合 / 点难度）与选中后的展开。
//   · `Screens/Select/BeatmapCarousel.cs:477-507,587-704`：筛选完成后保留展开、可见性规则、滚动目标回落。
//   · `Screens/Select/BeatmapCarousel.cs:160-234`：删除选中整集后的回落（R23，实现在 `songSelectReacquire.ts`）。
//
// 本文件的结构：
//   1. `setsGroupedTogether`：R1，全仓唯一一份（`songSelectRandom.ts` 不再持有）。
//   2. 模型 `buildCarouselModel`：官方「全部项」的扁平列表（含不可见项），由行、排序、分组决定。
//   3. 展开状态：**派生**（leader 裁定 2026-10-16 第 2 条）——存一个 `{groupKey, setKey, anchor}`，生效值是 `effectiveExpansion` 的纯函数：
//      选中变了（或选中项所在分组变了）就跟随选中（R17、R19），没变就取存储值（点分组标题写入的）。
//   4. 可见性 `visibleIndices`：R7、R18。
//   5. 激活 `activateItem` 与滚动焦点：R14、R15、R16（选中那一半）、R27。
//   6. 随机候选、点唱机代表难度、难度面板的变体文字。
//
// 边界：键盘遍历（43m）在 `songSelectTraversal.ts`、键位解析与守卫在 `songSelectKeys.ts`，它们读本文件的模型与 `ScrollFocus`，激活仍走这里的 `activateItem`；
// `Activation.present` 是「点已选中的难度面板 ⇒ 开局」这一事实（`BeatmapCarousel.cs:380-385`），开局由 `SongSelect.svelte` 接线；
// 选中偏移、面板间距、Y 阻尼、点击闪光归 43n；激活音归 44；右键菜单、仅看这一集归 43v。
//
// 已知取舍（单测里各有一条写明）：
//   · R26「不可见项的 y 等于当时的 offset」是官方的副产物，**不复刻**：滚动焦点落在不可见项上时，当作「不在项表里」，走 R27 的回落。
//   · 派生的展开状态在 A → B → A（同一份存储 anchor 被「回到」）时需要一次**提交**（`commitExpansion`）才完全对：见该函数注释。

import type { RandomCandidate } from './songSelectRandom.ts'
import type { GroupMode, SongSelectGroup, SongSelectRow, SortMode } from './songSelectFilter.ts'
import type { PanelKind } from './songSelectLayout.ts'
import { maniaKeyCount } from '../modes/mania/columns.ts'

// ---- 1. R1 ---------------------------------------------------------------------------------------------

/**
 * 官方 `ShouldGroupBeatmapsTogether`（`BeatmapCarouselFilterGrouping.cs:154-167`）：为真 ⇒ 集合面板（难度收在集合里）；
 * 为假 ⇒ 每个难度单独成行（面板高 72）。只看排序与分组，不看别的。随机取样、列表形态、集合聚合排序都用它。
 *
 * 本仓模式 → 官方枚举（`osu.Game/Screens/Select/Filter/SortMode.cs`、`GroupMode.cs`）：
 *   排序 title→Title、artist→Artist、creator→Author、bpm→BPM、dateAdded→DateAdded、difficulty→Difficulty、
 *   length→Length、lastPlayed→LastPlayed；
 *   分组 none→None、artist→Artist、creator→Author、bpm→BPM、difficulty→Difficulty、length→Length、
 *   title→Title、favourites→Favourites、lastPlayed→LastPlayed。
 * 第三条 `GroupMode.RankAchieved`（`:162-163`）→ rankAchieved：每个难度各有各的评级，所以单独成行。
 * 按键数（`GroupMode.Variant`）不在表里：它不改变集合成组。
 */
export function setsGroupedTogether(sort: SortMode, group: GroupMode): boolean {
  if (sort === 'difficulty' || group === 'difficulty') return false
  if (sort === 'lastPlayed' && group === 'lastPlayed') return false
  if (group === 'rankAchieved') return false
  return true
}

// ---- 2. 模型 ---------------------------------------------------------------------------------------------

/** 键里的分隔符（NUL，用 `fromCharCode` 拼，不在源码里写转义序列）。 */
const SEP = String.fromCharCode(0)

/** 一个难度的身份：集合 id + 难度文件名（与 `songSelectRandom.ts` 的 `randomBeatmapKey`、`songSelectReacquire.ts` 的 `sameIdentity` 同一口径）。 */
export function diffKeyOf(row: SongSelectRow): string {
  return row.set.id + SEP + row.diff.difficultyFilename
}

/** 集合项的键。`groupKey` 为 null（不分组）时用空串。同一集合出现在两个分组里就是两个集合项（官方 `GroupedBeatmapSet(Group, BeatmapSet)`）。 */
export function setItemKeyOf(groupKey: string | null, setId: string): string {
  return 's:' + (groupKey ?? '') + SEP + setId
}

export function groupItemKeyOf(groupKey: string): string {
  return 'g:' + groupKey
}

/** 分组标题。`count` = 官方 `NestedItemCount`（R6）：成组时是集合数，单独成行时是难度数。 */
export interface GroupItem {
  readonly kind: 'group'
  readonly key: string
  /** 分组的身份（`SongSelectGroup.key`）：与界面语言无关，项键、展开状态、滚动焦点都用它（244）。 */
  readonly groupKey: string
  /** 显示文字（`SongSelectGroup.title`）：随界面语言，只给标题行画字，不进任何键。 */
  readonly title: string
  readonly count: number
}

/** 集合面板（只在成组时存在）。`rows` = 该（分组，集合）下的难度行，显示顺序；`rows[0]` 是推荐难度（R22：离线推荐器恒空 ⇒ 第一个）。 */
export interface SetItem {
  readonly kind: 'set'
  readonly key: string
  readonly groupKey: string | null
  readonly setId: string
  readonly rows: readonly SongSelectRow[]
}

/** 难度面板：成组时是集内难度（`beatmap`，高 45），单独成行时是 `standalone`（高 72）。`setKey` 两种情形都给（见 `ExpansionStored` 的注释）。 */
export interface DiffItem {
  readonly kind: 'beatmap' | 'standalone'
  readonly key: string
  readonly groupKey: string | null
  readonly setId: string
  readonly setKey: string
  readonly diffKey: string
  readonly row: SongSelectRow
}

export type CarouselItem = GroupItem | SetItem | DiffItem

export interface CarouselModelInput {
  /** `groupRows` 的输出，桶内已按排序序排好。 */
  readonly groups: readonly SongSelectGroup[]
  /** 分组模式不是 `none`。`none` 时 `groups` 只有一个 key 为空串的桶，不画标题。 */
  readonly hasGroups: boolean
  readonly setsTogether: boolean
}

export interface CarouselModel {
  /** 官方 `GetCarouselItems()`：全部项（含当前不可见的），显示顺序。 */
  readonly items: readonly CarouselItem[]
  readonly hasGroups: boolean
  readonly setsTogether: boolean
  readonly indexByKey: ReadonlyMap<string, number>
  /** 难度键 → 难度项下标。每个难度行恰好进一个桶，所以至多一个实例。 */
  readonly diffIndexByKey: ReadonlyMap<string, number>
  /** 分组键 → 标题项下标。 */
  readonly groupIndexByKey: ReadonlyMap<string, number>
  /** 难度行总数（= 难度项数）。 */
  readonly rowCount: number
}

/**
 * 官方 `BeatmapCarouselFilterGrouping.cs:69-142` 的复现：每个分组先一个标题（有分组时），再逐行建项；成组时集合面板在该集合的第一行之前出现一次，
 * 其后的难度行都是集内难度。前置条件：成组时同一集合的行在同一分组内相邻（`sortRows` 在 `setsTogether` 下保证；官方同样依赖它）。
 * 不相邻时（不应出现）只保留第一个集合面板，后面的难度行仍挂在它名下，键不重复。
 */
export function buildCarouselModel(input: CarouselModelInput): CarouselModel {
  const { groups, hasGroups, setsTogether } = input
  const items: CarouselItem[] = []
  const indexByKey = new Map<string, number>()
  const diffIndexByKey = new Map<string, number>()
  const groupIndexByKey = new Map<string, number>()
  let rowCount = 0
  const push = (item: CarouselItem): void => {
    indexByKey.set(item.key, items.length)
    items.push(item)
  }

  for (const group of groups) {
    const groupKey = hasGroups ? group.key : null

    // 先按集合归拢（首次出现的顺序），算出集合面板的 rows 与分组标题的数量。
    const rowsBySet = new Map<string, SongSelectRow[]>()
    for (const row of group.rows) {
      const list = rowsBySet.get(row.set.id)
      if (list) list.push(row)
      else rowsBySet.set(row.set.id, [row])
    }

    if (hasGroups) {
      groupIndexByKey.set(group.key, items.length)
      push({ kind: 'group', key: groupItemKeyOf(group.key), groupKey: group.key, title: group.title, count: setsTogether ? rowsBySet.size : group.rows.length })
    }

    const emittedSets = new Set<string>()
    for (const row of group.rows) {
      const setId = row.set.id
      const setKey = setItemKeyOf(groupKey, setId)
      if (setsTogether && !emittedSets.has(setId)) {
        emittedSets.add(setId)
        push({ kind: 'set', key: setKey, groupKey, setId, rows: rowsBySet.get(setId)! })
      }
      const diffKey = diffKeyOf(row)
      diffIndexByKey.set(diffKey, items.length)
      push({
        kind: setsTogether ? 'beatmap' : 'standalone',
        key: 'd:' + (groupKey ?? '') + SEP + diffKey,
        groupKey,
        setId,
        setKey,
        diffKey,
        row,
      })
      rowCount++
    }
  }
  return { items, hasGroups, setsTogether, indexByKey, diffIndexByKey, groupIndexByKey, rowCount }
}

export function panelKindOf(item: CarouselItem): PanelKind {
  return item.kind
}

/** 显示顺序的难度行（官方 `GetCarouselItems()` 里全部 `GroupedBeatmap`）。给回落、单结果、`displayIndex` 用。 */
export function displayRows(model: CarouselModel): SongSelectRow[] {
  const rows: SongSelectRow[] = []
  for (const item of model.items) if (item.kind === 'beatmap' || item.kind === 'standalone') rows.push(item.row)
  return rows
}

// ---- 3. 展开状态（派生）-------------------------------------------------------------------------------

/** 生效的展开状态：哪个分组展开（`ExpandedGroup`）、哪个集合展开（`ExpandedBeatmapSet`）。 */
export interface Expansion {
  readonly groupKey: string | null
  readonly setKey: string | null
}

/**
 * 当前选中：难度键 + 选中序号。序号 `seq` 只在难度键**变了**时加一（`advanceSelection`）：官方只在选中项真的变了时才调用 `HandleItemSelected`
 * 展开它所在的分组与集合，重选同一个难度不会重新展开（`Graphics/Carousel/Carousel.cs:115-125` `CheckModelEquality`，2b 裁定 1）。
 * 所有写 `selected` 的地方都要走同一个入口（`SongSelect.svelte` 的 `setSelected`），由它调 `advanceSelection`——这是序号的唯一写入点。
 */
export interface SelectionState {
  readonly diffKey: string | null
  readonly seq: number
}

export const NO_SELECTION: SelectionState = { diffKey: null, seq: 0 }

/** 选中设为 `nextDiffKey`：键与当前相同 ⇒ 原样返回（同一个引用，序号不动）；不同（含 → null、null →）⇒ 序号加一。 */
export function advanceSelection(prev: SelectionState, nextDiffKey: string | null): SelectionState {
  return prev.diffKey === nextDiffKey ? prev : { diffKey: nextDiffKey, seq: prev.seq + 1 }
}

/**
 * 写入存储值那一刻的「选中序号 + 选中难度键 + 它所在的分组键」。选中缺席时 `groupKey` 沿用上一份 anchor（见 `currentAnchor`）。
 * 序号让「同一批里 A → B → A」也算作选中变了（序号 +2，与存储的不同）⇒ 按「跟随选中」走，与官方一致；难度键与分组键只在序号相同时才起作用
 * （序号相同 = 同一次选中；这时分组键变了 = 同一个难度换了分组，R19）。
 */
export interface Anchor {
  readonly seq: number
  readonly diffKey: string | null
  readonly groupKey: string | null
}

/**
 * 存储的值。`setKey` 不分「成不成组」，一律记选中项所在集合的键——官方 `setExpandedSet` 在不成组时也记录
 * `ExpandedBeatmapSet`（`BeatmapCarousel.cs:650-659`），所以成组性翻转（如标题排序 ⇄ 按星级排序）再翻回来时那个集合仍然展开（R21）。
 */
export interface ExpansionStored extends Expansion {
  readonly anchor: Anchor
}

export const INITIAL_EXPANSION: ExpansionStored = { groupKey: null, setKey: null, anchor: { seq: 0, diffKey: null, groupKey: null } }

function sameAnchor(a: Anchor, b: Anchor): boolean {
  return a.seq === b.seq && a.diffKey === b.diffKey && a.groupKey === b.groupKey
}

function selectedInstance(model: CarouselModel, selectedDiffKey: string | null): DiffItem | null {
  if (selectedDiffKey === null) return null
  const index = model.diffIndexByKey.get(selectedDiffKey)
  return index === undefined ? null : (model.items[index] as DiffItem)
}

/**
 * 此刻的 anchor。选中在模型里：选中键 + 它所在分组。选中缺席（被筛掉）：键照旧、分组沿用存储的 anchor（只在键相同时沿用，否则 null）——
 * 官方 `CurrentSelection` 存的是 `GroupedBeatmap(分组, 难度)`，被筛掉时那一对不变（`BeatmapCarousel.cs:313-315`「selection is never reset」）。
 * 没有选中：`{seq, null, null}`。
 */
export function currentAnchor(model: CarouselModel, stored: ExpansionStored, selection: SelectionState): Anchor {
  const selectedDiffKey = selection.diffKey
  if (selectedDiffKey === null) return { seq: selection.seq, diffKey: null, groupKey: null }
  const instance = selectedInstance(model, selectedDiffKey)
  if (instance) return { seq: selection.seq, diffKey: selectedDiffKey, groupKey: instance.groupKey }
  return { seq: selection.seq, diffKey: selectedDiffKey, groupKey: stored.anchor.diffKey === selectedDiffKey ? stored.anchor.groupKey : null }
}

/**
 * 生效的展开状态——纯函数。
 *   · anchor 与存储的相同：取存储值（点分组标题写入的，或上一次跟随的结果）。
 *   · 不同（选中变了——序号不同；或同一次选中、选中项所在的分组变了）：选中在模型里 ⇒ 展开它所在的分组与集合（R17，也覆盖 R19 的「分组定义变了，换成新分组里的实例」）；
 *     选中不在模型里 ⇒ 都不展开（官方 `CurrentBeatmap` setter 在项表未就绪时给的是 `GroupedBeatmap(null, …)`，
 *     `BeatmapCarousel.cs:344-349`，它在分组下不匹配任何集合项）。
 *   · 没有选中：取存储值（官方 `CurrentSelection = null` 不触发 `HandleItemSelected` 的展开）。
 */
export function effectiveExpansion(model: CarouselModel, stored: ExpansionStored, selection: SelectionState): Expansion {
  const selectedDiffKey = selection.diffKey
  if (selectedDiffKey === null) return { groupKey: stored.groupKey, setKey: stored.setKey }
  const anchor = currentAnchor(model, stored, selection)
  if (sameAnchor(anchor, stored.anchor)) return { groupKey: stored.groupKey, setKey: stored.setKey }
  const instance = selectedInstance(model, selectedDiffKey)
  if (instance) return { groupKey: instance.groupKey, setKey: instance.setKey }
  return { groupKey: null, setKey: null }
}

/**
 * 把「跟随选中」的结果提交回存储值（anchor 一致时原样返回 `stored`，调用方据 `!==` 决定要不要写）。
 *
 * 2b 裁定 1 之后，「同一批里 A → B → A」的正确性不再依赖它：序号会变，派生值直接按「跟随选中」走。提交仍有两个用处：
 *   · 选中之后被筛掉（不在模型里）时，`currentAnchor` 靠存储 anchor 里记着的分组键保持展开状态（官方 `CurrentSelection` 不因筛掉而重置，R19）——
 *     这份记忆要在选中变化那一刻之后、筛选变化之前写进存储，提交就是做这件事；
 *   · 存储值与派生值保持一致，后续点分组标题（`toggleGroup`）写入的值建立在生效的状态上。
 * 提交是幂等的，派生值在提交前后相同，不依赖 effect 的先后顺序。
 * 2b：用一个普通 `$effect`（不是 `$effect.pre`）调用它并在结果不同于存储值时写回。
 */
export function commitExpansion(model: CarouselModel, stored: ExpansionStored, selection: SelectionState): ExpansionStored {
  const anchor = currentAnchor(model, stored, selection)
  if (sameAnchor(anchor, stored.anchor)) return stored
  const effective = effectiveExpansion(model, stored, selection)
  return { groupKey: effective.groupKey, setKey: effective.setKey, anchor }
}

/**
 * 49m：选中项**不在模型里**（恢复选中时目标已被当前筛选筛掉）时，记下它所在集合的展开位。
 *
 * 官方：`CurrentBeatmap` 的 setter 在项表未就绪或正在筛选时给 `GroupedBeatmap(null, …)`（`BeatmapCarousel.cs:344-349`），选中变化照样走 `HandleItemSelected`
 * 记下 `ExpandedGroup = null`、`ExpandedBeatmapSet = (null, 它的集合)`（`:407-411`）；筛选完成时 `HandleFilterCompleted` 把这份记录套回新模型（`:502-503`），
 * 选中项重新可见时它所在的集合已经是展开的。本仓的 `effectiveExpansion` 在选中缺席时一律「什么都不展开」（单测 ⑨），不分组时选中项重新出现，
 * anchor（分组键 null → null）没变，取到的就是那份空的存储值，集合不会展开、选中的难度面板也不会挂载。
 *
 * 做法：缺席时把集合键（不分组的键）与当下的 anchor 一并写进存储值。分组时 anchor 的分组键之后会从 null 变成真分组，生效值按「跟随选中」展开分组与集合，
 * 这里记的集合键不影响它。选中在模型里、或没有选中：原样返回同一个引用（可见的选中仍由 `commitExpansion` 跟随）。
 */
export function rememberAbsentSelection(model: CarouselModel, stored: ExpansionStored, selection: SelectionState): ExpansionStored {
  const diffKey = selection.diffKey
  if (diffKey === null || model.diffIndexByKey.has(diffKey)) return stored
  const setId = diffKey.split(SEP)[0]!
  return { groupKey: null, setKey: setItemKeyOf(null, setId), anchor: currentAnchor(model, stored, selection) }
}

// ---- 4. 可见性 -----------------------------------------------------------------------------------------

/**
 * 当前可见的项在 `model.items` 里的下标（升序）。官方：初始可见 `Grouping.cs:140`（R7），展开分组 `BeatmapCarousel.cs:598-644` 与展开集合
 * `:665-682`（R18，`canMakeVisible = 没有分组 || ExpandedGroup == set.Group`）。
 *   · 有分组：标题恒可见；其余项只在所属分组展开时可见——集合面板与单独难度可见，集内难度还要它的集合展开。
 *   · 无分组：集合面板与单独难度恒可见，集内难度要它的集合展开。
 * 分组键在模型里不存在（筛选后消失，陈旧的 `ExpandedGroup`）⇒ 没有任何分组展开（R33 / R19 末句）。
 */
export function visibleIndices(model: CarouselModel, expansion: Expansion): number[] {
  const out: number[] = []
  const { items, hasGroups } = model
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!
    if (item.kind === 'group') {
      out.push(i)
      continue
    }
    if (hasGroups && item.groupKey !== expansion.groupKey) continue
    if (item.kind === 'beatmap' && item.setKey !== expansion.setKey) continue
    out.push(i)
  }
  return out
}

/** `visible`（升序）里值为 `itemIndex` 的位置；不在里面 ⇒ -1。 */
export function visiblePosition(visible: readonly number[], itemIndex: number): number {
  let lo = 0
  let hi = visible.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const v = visible[mid]!
    if (v === itemIndex) return mid
    if (v < itemIndex) lo = mid + 1
    else hi = mid - 1
  }
  return -1
}

// ---- 5. 激活与滚动焦点 -----------------------------------------------------------------------------------

/**
 * 官方 `currentKeyboardSelection` 里**显式设置**的那一部分：点任何面板、键盘遍历落在任何面板上，都把它设为那一项（`Carousel.cs:147-158,847-851`）。
 * `null` = 光标跟着选中项：选中变化时重置为选中项（`:115-139`，调用方负责清）。三种项各占一种：难度面板、集合面板（43m 起，成组时键盘能停在上面）、分组标题。
 */
export type ScrollFocus =
  | { readonly kind: 'diff'; readonly diffKey: string }
  | { readonly kind: 'set'; readonly setKey: string }
  | { readonly kind: 'group'; readonly groupKey: string }

export type Activation =
  /** 点分组标题（R14）：不改选中，只改存储的展开状态；`focus` = 标题，选中项在展开后可见时拉回选中项。 */
  | { readonly kind: 'toggle-group'; readonly stored: ExpansionStored; readonly focus: ScrollFocus }
  /** 点集合面板（R15：选推荐难度，已展开也不收起）或难度面板（R16 的「选中」一半）。`reselect` = 要选的就是当前选中项（官方每次激活都重新居中，`Carousel.cs:147-158`）。
   *  `present` = 点的是**难度面板**且它已是选中项 ⇒ 开局（`BeatmapCarousel.cs:380-385` `RequestPresentBeatmap`）；集合面板的 `reselect` 不开局（`:376-378` 只是重选推荐难度）。 */
  | { readonly kind: 'select'; readonly row: SongSelectRow; readonly reselect: boolean; readonly present: boolean; readonly focus: ScrollFocus }

/**
 * 点分组标题（`HandleItemActivated` 的 `GroupDefinition` 分支，`BeatmapCarousel.cs:359-374`）。
 * 已展开 ⇒ 收起（`ExpandedGroup = null`，**不选任何东西**）；否则展开它，旧分组随之收起。集合的展开位不动（`ExpandedBeatmapSet` 不变）。
 */
export function toggleGroup(model: CarouselModel, stored: ExpansionStored, selection: SelectionState, groupKey: string): Extract<Activation, { kind: 'toggle-group' }> {
  const selectedDiffKey = selection.diffKey
  const effective = effectiveExpansion(model, stored, selection)
  const anchor = currentAnchor(model, stored, selection)
  const collapsing = effective.groupKey === groupKey
  const next: ExpansionStored = { groupKey: collapsing ? null : groupKey, setKey: effective.setKey, anchor }
  let focus: ScrollFocus = { kind: 'group', groupKey }
  if (!collapsing) {
    const instance = selectedInstance(model, selectedDiffKey)
    if (instance) {
      const visible = visibleIndices(model, { groupKey: next.groupKey, setKey: next.setKey })
      const position = visiblePosition(visible, model.diffIndexByKey.get(instance.diffKey)!)
      if (position >= 0) focus = { kind: 'diff', diffKey: instance.diffKey }
    }
  }
  return { kind: 'toggle-group', stored: next, focus }
}

/**
 * 官方 `Activate`（`Carousel.cs:147-158` → `HandleItemActivated`）的单入口。43m 的 Enter 与遍历直接复用它。
 * 集合面板：选它的推荐难度 = `rows[0]`（R22）。难度面板：选它自己；已是选中项 ⇒ `present`（开局）。
 */
export function activateItem(model: CarouselModel, stored: ExpansionStored, selection: SelectionState, item: CarouselItem): Activation {
  if (item.kind === 'group') return toggleGroup(model, stored, selection, item.groupKey)
  const row = item.kind === 'set' ? item.rows[0]! : item.row
  const key = diffKeyOf(row)
  const reselect = key === selection.diffKey
  return { kind: 'select', row, reselect, present: reselect && (item.kind === 'beatmap' || item.kind === 'standalone'), focus: { kind: 'diff', diffKey: key } }
}

/** 滚动焦点在 `model.items` 里的下标（全部项，不看可见性）；不在表里 ⇒ undefined。集合焦点还要核对那一项真是集合面板（键的前缀不同，这里是第二道防线）。 */
export function scrollFocusIndex(model: CarouselModel, focus: ScrollFocus): number | undefined {
  switch (focus.kind) {
    case 'diff':
      return model.diffIndexByKey.get(focus.diffKey)
    case 'group':
      return model.groupIndexByKey.get(focus.groupKey)
    case 'set': {
      const index = model.indexByKey.get(focus.setKey)
      return index !== undefined && model.items[index]!.kind === 'set' ? index : undefined
    }
  }
}

/** 滚动目标：要滚到居中线的项在**可见列表**里的位置，以及取项的顶（回落）还是中心。 */
export interface ScrollTarget {
  readonly position: number
  readonly toTop: boolean
}

/**
 * 官方 `GetScrollTarget`（`Carousel.cs:889-893,1026` + `BeatmapCarousel.cs:684-704`）：
 *   1. 滚动焦点（缺省 = 选中项）在可见列表里 ⇒ 取它的**中心**。
 *   2. 否则（焦点被筛掉）⇒ 回落：展开集合的项**顶**，再展开分组的标题**顶**（R27）。成组时才有集合项；不成组又无分组 ⇒ null（不滚）。
 * 焦点项在模型里、但当前不可见（所属分组或集合收起）：官方给出的是「不可见项的 y」这个副产物（R26），不复刻；这里当作不在项表里，走回落。
 */
export function scrollTargetOf(
  model: CarouselModel,
  expansion: Expansion,
  visible: readonly number[],
  focus: ScrollFocus | null,
  selectedDiffKey: string | null,
): ScrollTarget | null {
  const effectiveFocus: ScrollFocus | null = focus ?? (selectedDiffKey !== null ? { kind: 'diff', diffKey: selectedDiffKey } : null)
  if (effectiveFocus) {
    const index = scrollFocusIndex(model, effectiveFocus)
    if (index !== undefined) {
      const position = visiblePosition(visible, index)
      if (position >= 0) return { position, toTop: false }
    }
  }
  if (expansion.setKey !== null) {
    const index = model.indexByKey.get(expansion.setKey)
    if (index !== undefined && model.items[index]!.kind === 'set') {
      const position = visiblePosition(visible, index)
      if (position >= 0) return { position, toTop: true }
    }
  }
  if (expansion.groupKey !== null) {
    const index = model.groupIndexByKey.get(expansion.groupKey)
    if (index !== undefined) {
      const position = visiblePosition(visible, index)
      if (position >= 0) return { position, toTop: true }
    }
  }
  return null
}

// ---- 6. 随机候选、点唱机代表难度、变体文字 -------------------------------------------------------------------

/**
 * 官方 `GetCarouselItems()` 里的 `GroupedBeatmap`（含当前不可见的，显示顺序），带分组键（不分组为空串）。
 * 随机的 `before`（取样前的选中项）与回退在**全部**里找（R32）；取样池要先过 `poolForExpandedGroup`（R31、R33）。
 */
export function randomCandidates(model: CarouselModel): RandomCandidate[] {
  const out: RandomCandidate[] = []
  for (const item of model.items) {
    if (item.kind === 'beatmap' || item.kind === 'standalone') out.push({ row: item.row, group: item.groupKey ?? '' })
  }
  return out
}

/**
 * 点唱机队列的「集合 → 代表难度」（原 `SongSelect.svelte` 的 `uniqueSetRows`）：集合的顺序 = 在显示顺序里**首次出现**的顺序；
 * 代表难度 = 传入行里该集合在**存储顺序**（`set.sets`）里最靠前的那一行——官方 `MusicController.cs:269` 取的是 `playableSet.Value.Beatmaps.First()`，
 * 与轮播里的显示顺序无关。入参是通过筛选的行（显示顺序）。
 */
export function jukeboxRepresentatives(rows: readonly SongSelectRow[]): SongSelectRow[] {
  const order: string[] = []
  const best = new Map<string, { row: SongSelectRow; storeIndex: number }>()
  for (const row of rows) {
    const setId = row.set.id
    const storeIndex = row.set.sets.findIndex((d) => d.difficultyFilename === row.diff.difficultyFilename)
    const rank = storeIndex < 0 ? Number.MAX_SAFE_INTEGER : storeIndex
    const current = best.get(setId)
    if (!current) {
      order.push(setId)
      best.set(setId, { row, storeIndex: rank })
    } else if (rank < current.storeIndex) {
      best.set(setId, { row, storeIndex: rank })
    }
  }
  return order.map((setId) => best.get(setId)!.row)
}

/**
 * 点唱机队列的行（整座库）：官方 `MusicController` 的上一首 / 下一首候选是全库可用谱面集（`getBeatmapSets()`，`MusicController.cs:459-464`：`!DeletePending`，再去掉受保护 / 季节性的），
 * 完全不看选歌页的搜索、筛选与模式——队列因此不能只由「通过筛选的行」决定，否则选歌页搜到一首、回主菜单就只剩单曲循环。
 *
 * 顺序：先是 `visible`（通过筛选的行，显示顺序里的集合代表难度，即 `jukeboxRepresentatives` 的结果，保持 43o 裁定的「队列顺序按排序后的行」），
 * 再是 `fallbackTiers` 里依次补上的、前面没出现过的集合（每个集合取该层里存储顺序最靠前的难度）。层的用法：先传未被软隐藏的全部行（隐藏的难度不当代表，除非整个集合都被隐藏），
 * 再传含隐藏的全部行。每个集合恰好一条。
 */
export function jukeboxLibraryQueue(
  visible: readonly SongSelectRow[],
  ...fallbackTiers: ReadonlyArray<readonly SongSelectRow[]>
): SongSelectRow[] {
  const out = [...visible]
  const seen = new Set(out.map((r) => r.set.id))
  for (const tier of fallbackTiers) {
    for (const row of jukeboxRepresentatives(tier)) {
      if (seen.has(row.set.id)) continue
      seen.add(row.set.id)
      out.push(row)
    }
  }
  return out
}

/**
 * 难度面板上的变体文字（`PanelBeatmap.cs:286-303` `updateKeyCount`）：只有 mania 有「变体」（`AvailableVariants.Count() > 1`），
 * 文字是 `[{GetVariantName(GetKeyCount)}] `。`GetKeyCount` = `ManiaBeatmapConverter.TotalColumns`（`ManiaRuleset.cs:519-523`）：
 * 源谱面本就是 mania ⇒ `(int)Math.Max(1, Math.Round(CS))`，超过 10 列拆双舞台后取每舞台列数 × 2（奇数损失一列，`ManiaBeatmapConverter.cs:68-73`）；
 * 总数恒小于 1000（`PlayfieldType.Dual`），所以名字就是 `{n}K`（`ManiaRuleset.cs:359-372` 的 default 分支）。
 * 键位 mod 对原生 mania 谱面早退（`ManiaKeyMod.cs:19-28`），所以与选中的 mods 无关（`maniaKeyCount` 同一处算）。非 mania ⇒ null（不显示）。
 */
export function difficultyVariantLabel(row: SongSelectRow): string | null {
  if (row.diff.mode !== 'mania') return null
  return `[${maniaKeyCount(row.diff.cs)}K]`
}
