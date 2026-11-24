// 43o（2a）：难度色块（SpreadDisplay）的模型——集合面板一份、单独难度面板一份，共用 `songSelectStarColour.ts` 的取色。
// 纯函数；DOM 与 CSS 由 2b 接线。颜色只给 `StarColourMix`（两端下标 + 比例），具体色值在 `app.css` 的 `--star-*`。
//
// 官方出处（`pinned-b11b274d`，`osu.Game/Screens/Select/`）：
//   · 集合面板：`PanelBeatmapSet.SpreadDisplay.cs:116-210` `updateBeatmapSet`。
//   · 单独难度面板：`PanelBeatmapStandalone.SpreadDisplay.cs:150-229` `updateBeatmap`。
//
// 本仓与官方的两处不同（有意）：
//   · 官方先按「当前 ruleset 能否玩」滤一遍（`AllowGameplayWithRuleset`）。301 起本仓也有全局模式，调用方（`SongSelect.svelte` 的色块）先按它滤，
//     `allDiffs` 只剩当前模式的难度；本函数本身不看模式。
//   · 官方点色块「仅看这一集」（`ScopeToBeatmapSet`）与 `scopedBeatmapSet` 时淡出——归 43v（D194），这里不建模。

import type { RulesetId } from '../beatmap/types.ts'
import { RULESET_ONLINE_ID } from './songSelectFilter.ts'
import { starColourMix, type StarColourMix } from './songSelectStarColour.ts'

// ---- 集合面板 -----------------------------------------------------------------------------------------

/** 官方 `max_difficulties_before_collapsing`（`:128`）。 */
export const SET_SPREAD_COLLAPSE_THRESHOLD = 12

export interface SpreadDiff {
  /** 难度身份（`diffKeyOf` 的值）。 */
  readonly key: string
  readonly mode: RulesetId
  /** `beatmap.StarRating`：静态星级（不跟随 mods）。 */
  readonly star: number
}

export interface SetSpreadChip {
  readonly key: string
  readonly star: number
  readonly colour: StarColourMix
  /** 通过筛选（且在这个分组里）。尺寸 7×12、不透明；否则 5×10、alpha 0.5（`:162-170`）。 */
  readonly visible: boolean
  /** 圆块的左外边距（px）：与前一个圆块的可见性不同时为 1（`:169`）。 */
  readonly marginLeft: 0 | 1
}

/** 一个 ruleset 的一段：先 14 px 的图标，再按星级升序的圆块，再可选的两个数字。 */
export interface SetSpreadSegment {
  readonly rulesetId: number
  readonly mode: RulesetId
  /** 图标的左外边距（px）：流里已有内容时 9，否则 0（`:152`）。 */
  readonly iconMarginLeft: 0 | 9
  readonly chips: readonly SetSpreadChip[]
  /** 因为太多而没画出来的「通过筛选」难度数；`> 0` 时画一个数字文本（`:187-196`），不透明。 */
  readonly overflowVisible: number
  /** 因为太多（或总数 > 12）而没画出来的「没通过」难度数；`> 0` 时画 `+N`，alpha 0.7（`:198-208`）。 */
  readonly overflowHidden: number
}

export interface SetSpread {
  /** 难度数为 0 时整个控件隐藏（`:144`）。 */
  readonly shown: boolean
  readonly segments: readonly SetSpreadSegment[]
}

/**
 * 集合面板的色块（`:116-210`）。
 * @param allDiffs 该集合的全部难度（官方 `BeatmapSet.Beatmaps`，不看筛选、不看隐藏——存储里有的都算）。
 * @param visibleKeys 通过筛选的难度键（官方 `VisibleBeatmaps`）；`null` = 全部可见（官方 `VisibleBeatmaps.Value == null`）。
 *   「通过的数量 > 12」的判据看这个集合的大小（`:140` `VisibleBeatmaps.Value?.Count`）。
 */
export function setSpread(allDiffs: readonly SpreadDiff[], visibleKeys: ReadonlySet<string> | null): SetSpread {
  if (allDiffs.length === 0) return { shown: false, segments: [] }

  const showVisible = visibleKeys === null || visibleKeys.size <= SET_SPREAD_COLLAPSE_THRESHOLD
  const showHidden = allDiffs.length <= SET_SPREAD_COLLAPSE_THRESHOLD

  const byRuleset = new Map<number, SpreadDiff[]>()
  for (const diff of allDiffs) {
    const id = RULESET_ONLINE_ID[diff.mode]
    const list = byRuleset.get(id)
    if (list) list.push(diff)
    else byRuleset.set(id, [diff])
  }

  const segments: SetSpreadSegment[] = []
  let flowCount = 0
  for (const rulesetId of [...byRuleset.keys()].sort((a, b) => a - b)) {
    const diffs = byRuleset.get(rulesetId)!
    const iconMarginLeft = flowCount > 0 ? 9 : 0
    flowCount++

    // `OrderBy(StarRating)`：稳定升序。
    const ordered = diffs.map((d, i) => ({ d, i })).sort((x, y) => (x.d.star < y.d.star ? -1 : x.d.star > y.d.star ? 1 : x.i - y.i))

    const chips: SetSpreadChip[] = []
    let overflowVisible = 0
    let overflowHidden = 0
    let lastVisible: boolean | null = null
    for (const { d } of ordered) {
      const visible = visibleKeys === null || visibleKeys.has(d.key)
      if ((visible && showVisible) || (!visible && showHidden)) {
        chips.push({
          key: d.key,
          star: d.star,
          colour: starColourMix(d.star),
          visible,
          marginLeft: lastVisible !== null && lastVisible !== visible ? 1 : 0,
        })
        flowCount++
        lastVisible = visible
      } else if (visible) overflowVisible++
      else overflowHidden++
    }
    if (overflowVisible > 0) flowCount++
    if (overflowHidden > 0) flowCount++

    segments.push({ rulesetId, mode: diffs[0]!.mode, iconMarginLeft, chips, overflowVisible, overflowHidden })
  }
  return { shown: true, segments }
}

// ---- 单独难度面板 -------------------------------------------------------------------------------------

/** 官方 `max_difficulties_total`（`PanelBeatmapStandalone.SpreadDisplay.cs:201`）。 */
export const STANDALONE_SPREAD_MAX_TOTAL = 11

/** 容器的 alpha（`preceding` / `succeeding` 都是 0.5，`:77,91`），与圆块自己的 alpha 相乘。 */
export const STANDALONE_SPREAD_CONTAINER_ALPHA = 0.5

export interface StandaloneSpreadChip {
  readonly star: number
  readonly colour: StarColourMix
  /** 圆块自己的 alpha（不含容器的 0.5）：两端被截断的那一侧逐个渐隐（`:236-251`）。 */
  readonly alpha: number
}

export interface StandaloneSpread {
  /** 同集其余难度为 0 时整个控件隐藏（`:196-198`）。 */
  readonly shown: boolean
  /** 星级低于当前难度的色块，升序。 */
  readonly preceding: readonly StandaloneSpreadChip[]
  /** 当前难度的色块（7×12），颜色取当前星级。 */
  readonly currentColour: StarColourMix
  /** 星级不低于当前难度的色块，升序。 */
  readonly succeeding: readonly StandaloneSpreadChip[]
  /** 没画出来的个数；`> 0` 时画 `+N`（`:233-235`）。 */
  readonly notShown: number
}

/**
 * .NET `List<double>.BinarySearch(value)`（`Array.BinarySearch` 的非泛型比较路径；选歌列表按 `CarouselYPosition` 找起止下标用的是同一个，`Carousel.cs:1057-1065`）：
 * 找不到返回 `~应插入位置`；有重复值时返回的是二分过程中**先碰到**的那一个，不一定是第一个——逐行照 `ArraySortHelper` 的写法来，
 * 免得边界恰好等于某个顶时差一项；单测按这个精确语义写。`songSelectTraversal.ts` 也用它。
 */
export function dotnetBinarySearch(sorted: ArrayLike<number>, value: number): number {
  let lo = 0
  let hi = sorted.length - 1
  while (lo <= hi) {
    const i = lo + ((hi - lo) >> 1)
    const order = sorted[i]! < value ? -1 : sorted[i]! > value ? 1 : 0
    if (order === 0) return i
    if (order < 0) lo = i + 1
    else hi = i - 1
  }
  return ~lo
}

/** C# `float` 运算：每一步都过 `Math.fround`。 */
function f32(n: number): number {
  return Math.fround(n)
}

/**
 * 单独难度面板的色块（`:150-251`）。
 * @param currentStar 当前这个难度的星级（官方 `StarDifficulty.Value.Stars`：跟随 mods）。
 * @param others 同一集合里其余难度（已排除当前这个）的星级，任意顺序；本函数按 `OrderBy` 升序。
 */
export function standaloneSpread(currentStar: number, others: readonly number[]): StandaloneSpread {
  const currentColour = starColourMix(currentStar)
  const stars = [...others].sort((a, b) => a - b)
  const count = stars.length
  if (count === 0) return { shown: false, preceding: [], currentColour, succeeding: [], notShown: 0 }

  let startIndex: number
  let endIndex: number
  if (count <= STANDALONE_SPREAD_MAX_TOTAL) {
    startIndex = 0
    endIndex = count - 1
  } else {
    startIndex = dotnetBinarySearch(stars, currentStar)
    if (startIndex < 0) startIndex = ~startIndex - 1
    // C# `max_difficulties_total / 2` 是整数除法 = 5。
    startIndex = Math.min(Math.max(startIndex - Math.trunc(STANDALONE_SPREAD_MAX_TOTAL / 2), 0), count - 1)
    endIndex = Math.min(Math.max(startIndex + STANDALONE_SPREAD_MAX_TOTAL, 0), count - 1)
  }

  const preceding: { star: number; alpha: number }[] = []
  const succeeding: { star: number; alpha: number }[] = []
  for (let i = startIndex; i <= endIndex; i++) {
    const star = stars[i]!
    ;(star < currentStar ? preceding : succeeding).push({ star, alpha: 1 })
  }

  const notShown = count - (preceding.length + succeeding.length)

  if (startIndex > 0) {
    for (let i = 0; i < preceding.length; i++) {
      // `(1 + 4 * (float)(i + 1) / preceding.Count) / 5`，全程 float。
      preceding[i]!.alpha = f32(f32(1 + f32(f32(4 * f32(i + 1)) / preceding.length)) / 5)
    }
  }
  if (endIndex < count - 1) {
    for (let i = 0; i < succeeding.length; i++) {
      succeeding[i]!.alpha = f32(f32(1 + f32(f32(4 * f32(succeeding.length - i)) / succeeding.length)) / 5)
    }
  }

  const toChip = (c: { star: number; alpha: number }): StandaloneSpreadChip => ({ star: c.star, colour: starColourMix(c.star), alpha: c.alpha })
  return { shown: true, preceding: preceding.map(toChip), currentColour, succeeding: succeeding.map(toChip), notShown }
}
