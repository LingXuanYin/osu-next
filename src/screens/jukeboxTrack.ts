// 51 R3 / T1-7：点唱机曲目的构造，选歌页（`SongSelect.svelte` 的 `trackForRow`）与主菜单（`MainMenu.svelte` 的 `trackFor`）共用。
//
// 两处原来各写了一份字段搬运和 `load` 体，只差归档怎么取：选歌页走自己带缓存的 `loadArchive`（连续点同一个集合里的不同难度，不重复解压），
// 主菜单每首只放一次、缓存没有用处，且缓存要随库的改动作废、要常驻一份整包解压的内存，所以用不带缓存的取法。取法由调用方传进来，其余只有这一份。
import { getArchiveFile, loadOszEntries, type BeatmapArchive } from '../beatmap/osz.ts'
import { guessImageMime } from '../engine/backdrop/imageTexture.ts'
import type { JukeboxTrack } from '../shell/jukebox.ts'
import { library, type StoredBeatmapSetMeta, type StoredDifficultyMeta } from '../storage/library.ts'

/**
 * 给一个集合里的一个具体难度建点唱机曲目：`id` 是集合 id（队列按集合去重），`diffKey` 标出具体是集合里哪个难度（`JukeboxTrack.diffKey`）。
 * `load` 惰性——只有这个集合真正轮到播放时才会被调用，见 `JukeboxTrack.load` 头注释。
 */
export function jukeboxTrackFor(
  setId: string,
  diff: StoredDifficultyMeta,
  /** 取归档。第二个参数是这首曲目要用到的文件（音频、这一份难度）：取法可以只解出它们（124 / F-01，`osz.ts` 的 `loadOszEntries`），也可以给整份。 */
  loadArchive: (setId: string, wanted: readonly string[]) => Promise<BeatmapArchive | null>,
): JukeboxTrack {
  return {
    id: setId,
    title: diff.title,
    artist: diff.artist || undefined,
    titleUnicode: diff.titleUnicode,
    artistUnicode: diff.artistUnicode,
    previewTime: diff.previewTime,
    lengthMs: diff.lengthMs,
    diffKey: diff.difficultyFilename,
    // 148：播放器背景（官方 `WorkingBeatmap.GetBackground()`）。惰性：浮层显示到这首时才取；只解出背景这一个文件，取不到（没有背景、归档缺文件）回 `null`，
    // 浮层保持纯色底。取法与音频 / 难度同一条（`loadArchive` 的点名解压）。
    loadBackground: async () => {
      const file = diff.backgroundFile
      if (!file) return null
      try {
        const archive = await loadArchive(setId, [file])
        const bytes = archive ? getArchiveFile(archive, file) : undefined
        if (!bytes) return null
        return new Blob([bytes as BlobPart], { type: guessImageMime(file) })
      } catch {
        return null
      }
    },
    load: async () => {
      const archive = await loadArchive(setId, [diff.audioFilename, diff.difficultyFilename])
      if (!archive) throw new Error(`Raw data of beatmap set ${setId} not found`)
      const audioBytes = getArchiveFile(archive, diff.audioFilename)
      if (!audioBytes) throw new Error(`Beatmap set ${setId} is missing audio file ${diff.audioFilename}`)
      const handle = archive.difficulties.get(diff.difficultyFilename)
      const beatmap = handle ? await handle.load() : null
      if (!beatmap) throw new Error(`Failed to parse difficulty ${diff.difficultyFilename} of beatmap set ${setId}`)
      return { audioBytes, controlPoints: beatmap.controlPoints }
    },
  }
}

/** 124 / F-01：只解出这首要用的音频与那一份难度（在后台线程上），不解整份归档、不逐个解析集里的难度。不带缓存：库里每首只放一次，缓存要随库的改动作废、要常驻整包解压的内存。 */
export async function loadArchiveUncached(setId: string, wanted: readonly string[]): Promise<BeatmapArchive | null> {
  const raw = await library.raw.get(setId)
  return raw ? loadOszEntries(raw.data, wanted) : null
}

/** 库里一个集合的点唱机曲目：取它存储顺序里的第一个难度（官方 `Beatmaps.FirstOrDefault()`，`MusicController.cs:363`）；一个难度都没有返回 `null`。主菜单起播与库变更同步（`App.svelte`）共用。 */
export function jukeboxTrackForSetMeta(setMeta: StoredBeatmapSetMeta): JukeboxTrack | null {
  const diff = setMeta.sets[0]
  if (!diff) return null
  return jukeboxTrackFor(setMeta.id, diff, loadArchiveUncached)
}

/** 整座库的点唱机曲目（每个集合一条）。 */
export async function jukeboxTracksFromLibrary(): Promise<JukeboxTrack[]> {
  const metas = await library.meta.values()
  return metas.map(jukeboxTrackForSetMeta).filter((t): t is JukeboxTrack => t !== null)
}
