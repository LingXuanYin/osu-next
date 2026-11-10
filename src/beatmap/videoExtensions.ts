// 视频扩展名白名单的唯一一份（37b，D369）。官方 `SupportedExtensions.VIDEO_EXTENSIONS`（`osu.Game/Utils/SupportedExtensions.cs:8`，pinned-b11b274d）：
// `.mp4 .mov .avi .flv .mpg .wmv .m4v`，没有 `.webm`。
// 三个入口都从这里取：谱面解析（`parser.ts`，官方 `LegacyBeatmapDecoder.cs:462`）、故事板解析（`storyboard/parser.ts`，官方 `LegacyStoryboardDecoder.cs:147`）、
// 背景播放（`Gameplay.svelte` 用扩展名猜 MIME）。扩展名一律是 `Path.GetExtension(path).ToLowerInvariant()`：文件名里最后一个点起的部分，大小写不敏感。
//
// MIME 表与集合同源（集合 = 表的键），所以不会出现「表里有、集合里没有」的漂移。
// `.avi`/`.flv`/`.wmv`/`.mpg` 是官方 stable 时代遗留的谱面视频格式，Chromium 没有内建解码器：MIME 猜对了 `<video>` 仍会触发 `error`，
// 实体按失败处理、退回静态背景（DEBTS D367；各格式的实测读数在 37b 的探针里）。

const VIDEO_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv',
  '.wmv': 'video/x-ms-wmv',
  '.mpg': 'video/mpeg',
}

export const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set(Object.keys(VIDEO_MIME_BY_EXTENSION))

/** 官方 `Path.GetExtension(path).ToLowerInvariant()`：文件名（最后一个 `/` 或 `\` 之后）里最后一个点起的部分，没有点时为空串。 */
export function videoExtensionOf(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot).toLowerCase()
}

/** 路径的扩展名在官方白名单里。 */
export function isVideoPath(path: string): boolean {
  return VIDEO_EXTENSIONS.has(videoExtensionOf(path))
}

/** 已知视频扩展名 → MIME；未知返回 `null`（这个文件名不该走视频路径）。 */
export function guessVideoMimeType(path: string): string | null {
  return VIDEO_MIME_BY_EXTENSION[videoExtensionOf(path)] ?? null
}
