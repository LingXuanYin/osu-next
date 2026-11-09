// 背景图的缓存键，以及面板取哪张图（43q）。选歌页大背景与面板条带用同一个键函数：同一个集合内容哈希 + 同一个背景文件名 = 同一份素材。

import { pickPanelBackgroundDifficulty } from '../songSelectBackground.ts'
import type { StripRequest } from '../panelBackgroundStrips.ts'

export function backgroundKey(contentHash: string, file: string): string {
  return `${contentHash}|${file}`
}

interface PanelSet {
  id: string
  contentHash: string
  sets: ReadonlyArray<{ beatmapId: number; backgroundFile: string | null }>
}

/** 面板的背景：取谱面 id 最小的难度（`PanelBeatmapSet.cs:202` 的 `MinBy(OnlineID)`），它没有背景文件就没有图。 */
export function panelBackgroundRequest(set: PanelSet): StripRequest | null {
  const file = pickPanelBackgroundDifficulty(set.sets)?.backgroundFile
  return file ? { key: backgroundKey(set.contentHash, file), setId: set.id, file } : null
}
