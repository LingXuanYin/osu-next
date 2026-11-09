// 从 .osz 的原始字节里只取一个文件（选歌页大背景、面板条带用）：只 inflate 点名的那一个条目，音频、视频、故事板素材一个字节都不解。
// 名字比较与 `src/beatmap/osz.ts` 的 `getArchiveFile` 一致（忽略大小写与斜杠方向；那边的 `normalizeArchiveName` 没导出，这一行不值得为它改 osz.ts）。

import { unzipSync } from 'fflate'

const normalize = (name: string): string => name.replace(/\\/g, '/').toLowerCase()

/** 找不到返回 `null`。 */
export function readArchiveEntry(zip: ArrayBuffer | Uint8Array, filename: string): Uint8Array | null {
  const target = normalize(filename)
  const entries = unzipSync(zip instanceof Uint8Array ? zip : new Uint8Array(zip), { filter: (file) => normalize(file.name) === target })
  return Object.values(entries)[0] ?? null
}
