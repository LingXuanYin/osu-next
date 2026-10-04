
import type { SongSelectRow } from './songSelectFilter.ts'
import type { StoredDifficultyMeta } from '../storage/library.ts'
import type { ImportOutcome } from '../storage/import.ts'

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
