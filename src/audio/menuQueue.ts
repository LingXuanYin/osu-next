// 主菜单开机自动播放的"菜单点唱机"队列构建。
//
// 点唱机 previewPlayer.svelte.ts 的播放队列此前只由 SongSelect.svelte 那个随 `entries`
// 变化持续同步的 $effect 填充（见该文件 trackFor()/setQueue() 调用处）——SongSelect 是
// 唯一读 storage/db.ts library 的屏。这就意味着全新启动直接停在主菜单、从未进过选歌页时，
// previewPlayer.hasQueue 恒为 false，点唱机无曲可放，菜单一片静音。官方 osu! 主菜单是
// 自动放背景音乐的，这不该是"进过选歌页才有音乐"的行为。
//
// 本模块是给 MainMenu 的一条独立于 SongSelect 的"library -> PreviewTrack[]"路径，复刻
// SongSelect.trackFor()/buildThumbnail() 对同一份 library 数据的映射，但刻意更简单：
//   - 只在 MainMenu mount 时跑一次性构建，不像 SongSelect 那样随库变化持续重算——菜单
//     音乐只需要"有得放"，不需要实时反映导入/删除，没必要背上一个常驻 $effect。
//   - 没有模式筛选/排序/搜索——那些是选歌页的浏览体验，跟"给菜单垫音乐"无关。
// 两边独立维护是刻意的：previewPlayer.svelte.ts 自己的注释里说得很清楚，它没有 IndexedDB
// 访问权，"library 行 -> track"的转换只应该出现在少数几个明确的生产者里，这里就是第二个。

import { loadOsz, getArchiveFile } from '../beatmap/osz'
import type { Beatmap, BeatmapArchive } from '../beatmap/types'
import { library } from '../storage/db'
import { trackFor, type PreviewTrack } from './previewPlayer.svelte'

/** 与 SongSelect.svelte 的 buildThumbnail 同一套做法：取第一个带 backgroundFile 的难度，
 *  抠出封面字节转成 blob URL。失败（缺帧/损坏/找不到文件）时静默返回 null——封面纯装饰，
 *  菜单背景有 procedural 渐变兜底（MainMenu.svelte 的 .bloom/.bands），不值得为它打断
 *  整条队列的构建。 */
async function buildThumbnail(archive: BeatmapArchive): Promise<string | null> {
  try {
    for (const beatmap of archive.difficulties.values()) {
      if (!beatmap.backgroundFile) continue
      const bytes = getArchiveFile(archive, beatmap.backgroundFile)
      if (!bytes) continue
      // 同 SongSelect：拷贝成新的 ArrayBuffer 视图，fflate 的输出类型是 ArrayBufferLike，
      // Blob 构造函数不直接收。
      return URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
    }
  } catch {
    // 同 SongSelect：封面纯装饰，坏封面不该打断队列构建。
  }
  return null
}

/** 取一个谱面集的代表难度——同 SongSelect.representativeDifficulty，archive 里的第一个
 *  难度，没有模式/星级偏向，只是"随便给点唱机一个可放的音频源"。 */
function representativeDifficulty(archive: BeatmapArchive): [string, Beatmap] | null {
  return archive.difficulties.entries().next().value ?? null
}

/** 把 storage/db.ts 里整份谱面库转成菜单点唱机队列。库为空则返回空数组——调用方
 *  （MainMenu）据此保持静默，绝不报错、绝不崩溃。单条 library 记录解析失败（损坏的
 *  .osz、压缩包内没有可解析的难度、IndexedDB 读取异常等）直接跳过而不是让整个构建
 *  失败：宁可少一首歌，也不能因为库里一条坏数据让全新启动的主菜单继续静音。 */
export async function buildMenuQueue(): Promise<PreviewTrack[]> {
  const ids = await library.listIds()
  const tracks: PreviewTrack[] = []
  for (const id of ids) {
    try {
      const stored = await library.get(id)
      if (!stored) continue
      const archive = await loadOsz(stored.data)
      const rep = representativeDifficulty(archive)
      if (!rep) continue
      const [filename, beatmap] = rep
      const thumbnail = await buildThumbnail(archive)
      tracks.push(trackFor(id, filename, beatmap, archive, thumbnail))
    } catch {
      // 见上：单个谱面集解析失败不该拖垮整条队列，跳过它，继续处理库里的其它条目。
    }
  }
  return tracks
}
