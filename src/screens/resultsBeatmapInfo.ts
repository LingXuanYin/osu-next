// 51 R3 / T1-9：谱面元数据 → 结算页头部的谱面信息（`ResultsBeatmapInfo`）。`App.svelte` 里实况结算与看成绩详情两处原来各写了一遍逐字段搬运。
import type { MetadataSection } from '../beatmap/types.ts'
import type { ResultsBeatmapInfo } from './resultsTypes.ts'

export function resultsBeatmapInfoOf(metadata: MetadataSection): ResultsBeatmapInfo {
  return {
    title: metadata.title,
    titleUnicode: metadata.titleUnicode,
    artist: metadata.artist,
    artistUnicode: metadata.artistUnicode,
    creator: metadata.creator,
    version: metadata.version,
  }
}
