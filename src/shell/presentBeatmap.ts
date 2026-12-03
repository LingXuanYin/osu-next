// 38h（D392）：完成通知点开后「跳到导入的第一张谱面集」的信箱。
//
// 官方：导入完成通知可点（`RealmArchiveModelImporter.cs:181-189`），点了走 `OsuGame.PresentBeatmap`（`OsuGame.cs:704-772`）：
// 用 `PerformFromScreen` 等到当前屏幕是选歌页或主菜单再执行（`PerformFromMenuRunner.cs:70-129`，离开游玩、结算要先退出来；
// 主菜单在合法目标里）。到了选歌页就把全局选中换成它，到了主菜单先设选中再 `loadSongSelect`（`MainMenu.cs:455-463`）。
//
// 本仓的屏幕由 `App.svelte` 持有，点击发生时选歌页不一定挂着（完成通知可以在主菜单、结算页、游玩暂停时被点到）。信箱的分工：
//   · 通知的点击只写一条请求（`requestPresentBeatmapSet`），不关心当前在哪个屏幕；
//   · `App.svelte` 订阅它，屏幕不是选歌页就先切到选歌页（官方 `PerformFromScreen` 的退屏那一半）；
//   · `SongSelect.svelte` 订阅它，库与选中项就绪后取走请求、选中那一集（官方 `PresentBeatmap` 的选中那一半）。
// 请求留存到被取走：选歌页还没挂上、库还没读完时，请求不丢。后一个请求顶掉前一个（官方 `PerformFromScreen` 先 `Cancel` 上一个 runner，`OsuGame.cs:1000`）。
// 请求里的谱面集 id 是随机生成的、删除后不会再出现，所以对一个已不存在的集合，留存的请求永远不会误选别的东西。

let pendingSetId: string | null = null
let pendingKeepOverlays = false
let pendingBeatmapId: number | null = null
let pendingMd5: string | null = null
let pendingStart = false
const listeners = new Set<() => void>()

export interface PresentRequestOptions {
  /** 在背后换屏、选中，但不收起开着的浮层（设置、谱面列表）。只有「下载完成自动跳转」传真：用户还在谱面列表里翻、下，不该被收掉。
   *  官方 `PresentBeatmap` 一律先关掉所有浮层（`PerformFromMenuRunner.cs:70-129`），点通知与点库里已有的卡片仍走那条路（缺省假）。 */
  keepOverlays?: boolean
  /** #87：要选中的那张难度（在线难度号，库 meta 每张难度都有）。官方 `PresentBeatmap(set, difficultyCriteria)` 的难度谓词（`OsuGame.cs:704`、`:732`）。
   *  选歌页在这一集里找不到它时退回现有规则（当前模式的第一张）。 */
  beatmapId?: number
  /** #87：同一张难度的 md5（镜像的 checksum；实测等于本地 `.osu` 原始字节的 md5）。在线难度号认不出来（库里那张的 `BeatmapID` 是 0）时按它认。 */
  md5?: string
  /** #87：选中之后就绪即开局（漫游的 ▶ 与 Next）。官方没有「选中即开局」的入口，有意偏离官方，见 #87：漫游要一键开下一局。
   *  只在带了 `beatmapId` 或 `md5` 时成立；选歌页找不到完全匹配的难度时只选中、绝不开局（免得开错图）。 */
  start?: boolean
}

/** 留存请求的全貌（`peekPresentTarget`）。 */
export interface PresentTarget {
  readonly setId: string
  readonly beatmapId: number | null
  readonly md5: string | null
  readonly start: boolean
  readonly keepOverlays: boolean
}

/** 请求跳到某个谱面集（谱面库里的集合 id）。订阅者同步收到通知。 */
export function requestPresentBeatmapSet(setId: string, options: PresentRequestOptions = {}): void {
  pendingSetId = setId
  pendingKeepOverlays = options.keepOverlays === true
  pendingBeatmapId = typeof options.beatmapId === 'number' && options.beatmapId > 0 ? options.beatmapId : null
  pendingMd5 = typeof options.md5 === 'string' && options.md5 !== '' ? options.md5 : null
  pendingStart = (pendingBeatmapId !== null || pendingMd5 !== null) && options.start === true
  for (const listener of [...listeners]) listener()
}

/** 留存的请求要不要保留开着的浮层（`App.svelte` 的 `routePresentRequest` 在通知里同步读）。 */
export function presentRequestKeepsOverlays(): boolean {
  return pendingKeepOverlays
}

/** 看一眼当前留存的请求，不清。 */
export function peekPresentRequest(): string | null {
  return pendingSetId
}

/** #87：看一眼留存请求的全貌（集合、目标难度、要不要开局），不清。 */
export function peekPresentTarget(): PresentTarget | null {
  if (pendingSetId === null) return null
  return { setId: pendingSetId, beatmapId: pendingBeatmapId, md5: pendingMd5, start: pendingStart, keepOverlays: pendingKeepOverlays }
}

function clear(): void {
  pendingSetId = null
  pendingKeepOverlays = false
  pendingBeatmapId = null
  pendingMd5 = null
  pendingStart = false
}

/** 取走当前留存的请求（取走即清空）。没有则 `null`。 */
export function consumePresentRequest(): string | null {
  const setId = pendingSetId
  clear()
  return setId
}

export function subscribePresentRequests(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 仅供测试：清掉留存的请求与全部订阅者。 */
export function resetPresentRequestsForTest(): void {
  clear()
  listeners.clear()
}
