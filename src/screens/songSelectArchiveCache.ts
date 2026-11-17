// 152：选歌页的单份归档缓存——试听与开局共用。
//
// 官方试听与开局是同一个 `WorkingBeatmap`（`BeatmapManager.GetWorkingBeatmap` 经 `WorkingBeatmapCache` 带缓存）：试听的音轨就是开局的音轨，
// 开局不为它再读一次存储。本仓的归档原样落在 IndexedDB，选中时要读库、解压：124 / F-01 起试听只解音频与这一份难度（`entries`），
// 开局要整份（`full`，背景、故事板素材、谱面自带音效都从这里取）。两者都落在这一份缓存上：同一集先试听再开局，开局不再读库，
// 只补解试听还没解过的那些文件；已经解过的字节原样进整份归档。
//
// 只缓存**一集**：选歌页浏览时通常是连续点同一集里的不同难度；换到别的集合时旧的一份整个丢掉，不维护更大的 LRU。
// 还没解成整份时留着这一集的原始字节（开局补解要用），解成整份之后就放掉。
// 同一集上的操作串行（试听的解压还在飞时点开始，开局等它解完再补解，不会把同一批文件解两遍）。
// 库里的这一集被删除或被重新导入替换时，调用方 `forget(setId)`。

import { archiveFromFiles, unzipOsz, type BeatmapArchive } from '../beatmap/osz.ts'
import { normalizeArchiveName, type EntrySelector } from '../beatmap/oszWorkerProtocol.ts'

export interface SetArchiveSource {
  /** 读这一集的原始 .osz 字节；库里没有时为 null。 */
  readonly readRaw: (setId: string) => Promise<ArrayBuffer | null>
  /** 解出选中的条目，以归档内原名为键。缺省 `unzipOsz`（有 Worker 时在后台线程上）。 */
  readonly unzip?: (data: ArrayBuffer, selector: EntrySelector) => Promise<Map<string, Uint8Array>>
}

interface Entry {
  readonly setId: string
  /** 原始字节（读过一次就留着，直到解成整份）。 */
  raw: ArrayBuffer | null
  /** 已经解出的文件。 */
  readonly files: Map<string, Uint8Array>
  /** 已经要求解过的名字（规范化）：归档里没有的名字也记下，不为它反复解压。 */
  readonly requested: Set<string>
  /** 解成整份之后的归档（之后两种取法都直接给它）。 */
  whole: BeatmapArchive | null
  /** 这一集上排队的操作。 */
  queue: Promise<unknown>
}

export class SetArchiveCache {
  readonly #readRaw: SetArchiveSource['readRaw']
  readonly #unzip: NonNullable<SetArchiveSource['unzip']>
  #entry: Entry | null = null

  constructor(source: SetArchiveSource) {
    this.#readRaw = source.readRaw
    this.#unzip = source.unzip ?? unzipOsz
  }

  /** 试听：至少含 `wanted` 这几个文件（音频、这一份难度）的归档；已经解成整份时直接给整份。 */
  entries(setId: string, wanted: readonly string[]): Promise<BeatmapArchive | null> {
    return this.#run(setId, async (entry) => {
      if (entry.whole) return entry.whole
      const missing = [...new Set(wanted.map(normalizeArchiveName))].filter((name) => !entry.requested.has(name))
      if (missing.length > 0) {
        const raw = await this.#raw(entry)
        if (!raw) return null
        this.#merge(entry, await this.#unzip(raw, { kind: 'names', names: missing }))
        for (const name of missing) entry.requested.add(name)
      }
      return archiveFromFiles(new Map(entry.files), false)
    })
  }

  /** 开局：整份归档。之前试听解过的文件不再解，只补解其余的。 */
  full(setId: string): Promise<BeatmapArchive | null> {
    return this.#run(setId, async (entry) => {
      if (entry.whole) return entry.whole
      const raw = await this.#raw(entry)
      if (!raw) return null
      const selector: EntrySelector = entry.files.size === 0 ? { kind: 'all' } : { kind: 'exceptNames', names: [...entry.files.keys()].map(normalizeArchiveName) }
      this.#merge(entry, await this.#unzip(raw, selector))
      entry.whole = archiveFromFiles(entry.files, true)
      entry.raw = null
      return entry.whole
    })
  }

  /** 丢掉这一集的缓存（它在库里被删除、或被重新导入替换时）。 */
  forget(setId: string): void {
    if (this.#entry?.setId === setId) this.#entry = null
  }

  #run<T>(setId: string, op: (entry: Entry) => Promise<T>): Promise<T> {
    let entry = this.#entry
    if (entry?.setId !== setId) {
      entry = { setId, raw: null, files: new Map(), requested: new Set(), whole: null, queue: Promise.resolve() }
      this.#entry = entry
    }
    const target = entry
    const result = target.queue.then(() => op(target))
    target.queue = result.catch(() => undefined)
    return result
  }

  async #raw(entry: Entry): Promise<ArrayBuffer | null> {
    if (!entry.raw) entry.raw = await this.#readRaw(entry.setId)
    return entry.raw
  }

  #merge(entry: Entry, files: Map<string, Uint8Array>): void {
    for (const [name, bytes] of files) entry.files.set(name, bytes)
  }
}
