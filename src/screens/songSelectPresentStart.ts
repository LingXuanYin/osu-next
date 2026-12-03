// #87 选歌页「选中即开局」的闩（纯函数）。漫游的 ▶ 与结算页 Next 经信箱（`shell/presentBeatmap.ts`）带 `{ beatmapId, start: true }` 过来：
// 选歌页按在线难度号选中那一张（官方 `PresentBeatmap(set, difficultyCriteria)` 的难度谓词，`OsuGame.cs:704`、`:732`），然后等开局条件就绪
// （`canStartSelected`：谱面读完、没有对话框、没在开局中）再开局，用选歌页当前的 mods（官方 `SongSelect.OnStart`，`Screens/Select/SongSelect.cs:347`）。
// 「选中即开局」官方没有，有意偏离官方，见 #87：漫游要一键开下一局。
//
// 闩的规矩：
//   · 只在找到完全匹配的难度时才上闩（`exactPresentRow`）；找不到只选中、不开局，免得开错图；
//   · 选中落到目标行、且可以开局的那一刻开局，闩随即解除（只开一次）；
//   · 落地之后玩家换了选中：撤销；一直没落地（被筛掉、被删）超过 `PRESENT_START_LAND_TIMEOUT_MS`：撤销；
//   · 选歌页挂起或退场（离开）：撤销。

/** 目标一直没被选中时，闩最多挂这么久。 */
export const PRESENT_START_LAND_TIMEOUT_MS = 5000

export interface PresentStartLatch {
  /** 目标行的身份（集合 id + 难度文件名，同选歌页的行键）。 */
  readonly key: string
  readonly armedAt: number
  /** 已经看见过目标被选中。 */
  readonly landed: boolean
}

export interface PresentStartObservation {
  /** 选歌页此刻轮播选中的行键；没有选中为 `null`。 */
  readonly selectedKey: string | null
  /** `canStartSelected`。 */
  readonly canStart: boolean
  /** 选歌页是当前屏（没挂起、没退场）。 */
  readonly active: boolean
  readonly now: number
}

export function armPresentStart(key: string, now: number): PresentStartLatch {
  return { key, armedAt: now, landed: false }
}

export function stepPresentStart(latch: PresentStartLatch | null, o: PresentStartObservation): { latch: PresentStartLatch | null; start: boolean } {
  if (latch === null || !o.active) return { latch: null, start: false }
  if (o.selectedKey === latch.key) {
    if (o.canStart) return { latch: null, start: true }
    return { latch: latch.landed ? latch : { ...latch, landed: true }, start: false }
  }
  if (latch.landed) return { latch: null, start: false }
  if (o.now - latch.armedAt > PRESENT_START_LAND_TIMEOUT_MS) return { latch: null, start: false }
  return { latch, start: false }
}

/** 这一集里在线难度号等于 `beatmapId` 的那一行；按号找不到（没有号、库里那张的 `BeatmapID` 是 0）时按 `md5` 认（镜像 checksum 实测等于本地 `.osu` 原始字节的 md5）。
 *  都认不出是 `undefined`。 */
export function exactPresentRow<T extends { readonly diff: { readonly beatmapId: number; readonly beatmapMd5?: string } }>(
  sameSet: readonly T[],
  beatmapId: number | null,
  md5: string | null = null,
): T | undefined {
  const byId = beatmapId !== null && beatmapId > 0 ? sameSet.find((row) => row.diff.beatmapId === beatmapId) : undefined
  if (byId !== undefined) return byId
  if (md5 === null || md5 === '') return undefined
  return sameSet.find((row) => row.diff.beatmapMd5 === md5)
}
