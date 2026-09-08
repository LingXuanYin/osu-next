// 谱面身份：官方谱面哈希是原始 .osu 文件字节的 MD5（不是音频、不是重新编码过的文本）。
//
// 这条哈希是回放绑定的键——一局游玩记下的是"当时打的是这份字节"，不是"当时打的是这个结构体"。
// 因此这里**绝不能**从 `parseBeatmap` 的解析结果、或任何"解析→序列化"往返的输出重新计算：
// 那样的话，两份逐字节不同、但解析结构等价的 .osu 文件（例如只差一行注释、一处行尾空白）会算出
// 相同的哈希，而同一份字节在"原样保留"与"走过一次序列化"之后也会算出不同的哈希，孤立掉所有已经
// 绑定在原始字节上的历史回放。`beatmapHash.test.mts` 用一对刻意只有惰性差异的字节固化了这条边界。
import SparkMD5 from 'spark-md5'
import type { BeatmapArchive } from './osz.ts'
import { getArchiveFile } from './osz.ts'

/** 返回 `null` 表示归档里找不到这个相对路径（正常情况下，一个刚从同一份归档里选出来的难度不会
 *  出现这种情况，但调用方要自己处理这个假设不成立的分支）。 */
export function computeBeatmapMd5(archive: BeatmapArchive, difficultyFilename: string): string | null {
  const bytes = getArchiveFile(archive, difficultyFilename)
  if (!bytes) return null
  // .slice() 既只拷出这一个文件自己的字节范围（bytes.buffer 可能是 fflate unzip 输出共享的一块更
  // 大的 ArrayBuffer），也保证拿到的确实是一个真正的 ArrayBuffer（而不是 Uint8Array.buffer 类型上
  // 更宽的 ArrayBufferLike/SharedArrayBuffer 联合类型）。
  return SparkMD5.ArrayBuffer.hash(bytes.slice().buffer as ArrayBuffer)
}
