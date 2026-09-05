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

import { loadOsz } from '../beatmap/osz'
import { library, libraryMeta } from '../storage/db'
import { lazyTrackFor, type PreviewTrack } from './previewPlayer.svelte'

/** 把 storage/db.ts 里整份谱面库转成菜单点唱机队列。
 *
 *  2026-07 OOM 复查修复：这里以前对每个谱面集都 `await loadOsz(stored.data)`——完整解压 +
 *  逐难度重新算一遍星级，在 MainMenu **每次 mount**（含用户刷新页面）都跑一遍，覆盖库里
 *  *全部* 谱面集，不只是刚导入的那个。这正是"导入阶段"OOM/卡死 fix（osz.ts/SongSelect.svelte
 *  的惰性难度解析、有界 LRU 缓存）刻意要避免的同一个模式，只是搬到了菜单这里、且每次都对
 *  整个库重放一遍——单个物件数极端的谱面集（如社区里真实存在的、单难度六万+物件的
 *  troll/marathon 谱）留在库里之后，会让*每一次*刷新页面都重新触发一次那次导入同等量级的
 *  阻塞，而不只是导入的那一刻。
 *
 *  改用 libraryMeta（导入时已经算好、随谱面集一起持久化的轻量元数据：标题/艺术家/BPM/
 *  audioFilename/previewTime/星级，外加预渲染好的封面 Blob）——不解压、不重算难度，纯粹
 *  读一份已经在 IndexedDB 里的小对象。真正需要完整 archive（audio 字节本身）的时刻只有
 *  "这首歌真的被点唱机播放"那一下，用 `lazyTrackFor` 的 `resolveArchive` 推迟到那时才
 *  `library.get()`+`loadOsz()`一次——参见 previewPlayer.svelte.ts 自己的文档。
 *  库为空则返回空数组——调用方（MainMenu）据此保持静默，绝不报错、绝不崩溃。单条记录
 *  没有难度（sets 为空，理论上不会发生，防御性处理）直接跳过，不拖垮整条队列构建。 */
export async function buildMenuQueue(): Promise<PreviewTrack[]> {
  const metas = await libraryMeta.getAll()
  const tracks: PreviewTrack[] = []
  for (const meta of metas) {
    const rep = meta.sets[0]
    if (!rep) continue
    const thumbnail = meta.thumbnail ? URL.createObjectURL(meta.thumbnail) : null
    tracks.push(
      lazyTrackFor({
        entryId: meta.id,
        filename: rep.difficultyFilename,
        audioFilename: rep.audioFilename,
        previewTime: rep.previewTime,
        title: rep.titleUnicode || rep.title,
        artist: rep.artistUnicode || rep.artist,
        creator: rep.creator,
        version: rep.version,
        mode: rep.mode,
        thumbnail,
        resolveArchive: async () => {
          const stored = await library.get(meta.id)
          return stored ? loadOsz(stored.data) : null
        },
      }),
    )
  }
  return tracks
}
