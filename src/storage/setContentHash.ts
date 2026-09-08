// 谱面集内容去重键：整份归档里所有 .osu 难度按文件名排序后依次拼接原始字节，做一次 MD5。
//
// 与 beatmap/beatmapHash.ts 的 computeBeatmapMd5 是两回事、故意分开：那一个是单个难度的官方式
// 身份哈希（回放绑定用，逐难度）；这一个只用于导入层判断"整份谱面集是不是跟库里已有的某一份完全
// 没变过"（storage/import.ts 的去重与"新版本替换"判据），算法不必跟官方 SHA-2 逐字节对齐——它从不
// 作为任何互通载荷（Q13 已定不做导出/互通），只是本地判重用的一个稳定值。
//
// 只看 .osu 字节，不看背景/音频/视频：`loadOszNarrow` 窄归档本就只解压前者，reconcileLibrary 的
// 自愈重建路径也只有窄归档可用，两处必须能算出同一个值。
import SparkMD5 from 'spark-md5'
import type { BeatmapArchive } from '../beatmap/osz.ts'

export function computeSetContentHash(archive: BeatmapArchive): string {
  // 排序是关键：Map 的插入顺序是 zip 归档里的 entry 顺序，同一份内容重新打包（或来源不同的打包
  // 工具）很容易产出不同顺序的 entry——按文件名排序后拼接，保证"内容完全相同"总能得到相同哈希，
  // 不受打包顺序影响。
  const names = [...archive.difficulties.keys()].sort()
  const spark = new SparkMD5.ArrayBuffer()
  for (const name of names) {
    const bytes = archive.files.get(name)
    if (!bytes) continue
    spark.append(bytes.slice().buffer as ArrayBuffer)
  }
  return spark.end()
}
