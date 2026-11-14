// 48t：游玩时故事板的独立 `.osb`，只读文件名等于「主故事板文件名」的那一份。纯函数，不碰归档字节、DOM、皮肤。
//
// 官方（`pinned-b11b274d`）：
// - `WorkingBeatmapCache.cs:306-312`：`BeatmapSetInfo.Files.FirstOrDefault(f => f.Filename.Equals(mainStoryboardFilename, OrdinalIgnoreCase))`，
//   找到才读它并与 `.osu` 自带的故事板事件合并；找不到只用 `.osu` 自己的事件。比的是集内完整文件名，不是「第一个 `.osb`」。
// - `:354-361`（`getMainStoryboardFilename`）：`(Artist 非空 ? Artist + " - " + Title : Path.GetFileNameWithoutExtension(AudioFile))`
//   `+ (Author.Username 非空 ? " (" + Author.Username + ")" : "") + ".osb"`，再 `GetValidFilename`（"matches stable"）。
// - `BeatmapSetInfo.cs:41`：集的元数据取集内第一个难度的元数据。`Artist` / `Title` 是罗马字字段（Unicode 字段另有）。
// - `ModelExtensions.cs:158-162`、`:179-184`：`GetValidFilename` 逐个删掉 41 个非法文件名字符，本仓已有移植（`skinLibrary.ts` 的 `validFilename`）。

import { validFilename } from '../skin/skinLibrary.ts'

/** 算主故事板文件名用的集元数据。`DifficultyMeta`（`beatmap/osz.ts`）的这四个字段形状相同，可直接传。 */
export interface MainStoryboardMetadata {
  /** 罗马字艺术家（`[Metadata] Artist`）。 */
  readonly artist: string
  /** 罗马字标题（`[Metadata] Title`）。 */
  readonly title: string
  /** 谱师（`[Metadata] Creator`，官方 `Author.Username`）。 */
  readonly creator: string
  /** `[General] AudioFilename`。 */
  readonly audioFilename: string
}

/** C# `Path.GetFileNameWithoutExtension`：取最后一个路径分隔符之后的部分，再去掉最后一个 `.` 起的扩展名。 */
function fileNameWithoutExtension(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return dot < 0 ? name : name.slice(0, dot)
}

/** 官方 `getMainStoryboardFilename`（`WorkingBeatmapCache.cs:354-361`）。 */
export function mainStoryboardFilename(metadata: MainStoryboardMetadata): string {
  const baseFilename =
    (metadata.artist.length > 0 ? `${metadata.artist} - ${metadata.title}` : fileNameWithoutExtension(metadata.audioFilename)) +
    (metadata.creator.length > 0 ? ` (${metadata.creator})` : '') +
    '.osb'
  return validFilename(baseFilename)
}

/**
 * 从归档的文件名列表里选出主故事板 `.osb`：文件名（大小写不敏感，路径分隔符统一为 `/`）等于 `mainStoryboardFilename` 的第一份，返回它在归档里的原写法；
 * 没有相符的返回 `null`（这时只用 `.osu` 自己的故事板事件）。子目录里的同名文件不算：主故事板文件名里没有路径分隔符（`GetValidFilename` 把 `/`、`\` 都删了），
 * 官方比的是集内完整文件名。
 */
export function pickMainStoryboardFile(fileNames: Iterable<string>, metadata: MainStoryboardMetadata): string | null {
  const wanted = mainStoryboardFilename(metadata).toLowerCase()
  for (const name of fileNames) {
    if (name.replace(/\\/g, '/').toLowerCase() === wanted) return name
  }
  return null
}
