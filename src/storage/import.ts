// 导入编排层：接收一批 .osz 字节，写入/替换谱面库记录。
//
// 10 号票的三条约束都落在这里：
//   1. 走 `loadOszNarrow` 的分块解压——大包（尤其是视频/storyboard 很重的归档）不会冻结主线程，
//      也不会在只是导入这一步就白白解压游玩才需要的视频/贴图字节（见 osz.ts 头注释）。
//   2. 谱面身份用 `beatmapHash.computeBeatmapMd5`（原始字节），不从解析结构重算——统一由
//      `library.ts` 的 `buildStoredDifficultyMetas` 负责，这里不重新实现一遍。
//   3. raw 与 meta 是两次独立写入、不可能原子——写 raw 成功、写 meta 失败/中断时，下次
//      `reconcileLibrary()` 能从 raw 重建出 meta，见 library.ts。

import type { LibraryStore, StoredBeatmapSet, StoredBeatmapSetMeta } from './library.ts'
import { buildStoredDifficultyMetas } from './library.ts'
import { generateId } from './kvStore.ts'
import { computeSetContentHash } from './setContentHash.ts'
import type { StarRatingCalculator } from '../beatmap/osz.ts'
import { loadOszNarrow } from '../beatmap/osz.ts'
import type { HiddenStore, LastPlayedStore } from './libraryFlags.ts'

export interface ImportFile {
  filename: string
  data: ArrayBuffer
}

export interface ImportProgress {
  /** 截至本文件为止计入进度的个数（计入规则见 `ImportOutcome` 的 `phase`）。 */
  completed: number
  total: number
  filename: string
  /** 刚处理结束的这个文件的结果。 */
  outcome: ImportOutcome
}

export interface ImportOptions {
  calculateStarRating?: StarRatingCalculator
  /**
   * 逐文件进度回调，每个文件处理结束后恰好调一次（官方 `RealmArchiveModelImporter.cs:131-140`：`Import`
   * 返回之后才 `current++`）。被取消而没处理的文件不调。
   */
  onProgress?: (progress: ImportProgress) => void
  /**
   * 取消：已 abort 就不再处理后面的文件；循环顶与写库之前各查一次（官方 `ProgressNotification.CancellationToken`，
   * `ProgressNotification.cs:91-93`；循环顶对应 `RealmArchiveModelImporter.cs:125`）。已写进库的不回滚。
   */
  signal?: AbortSignal
  /** 供测试注入可控时钟；缺省 `Date.now`。 */
  now?: () => number
  /**
   * 核实方证伪：替换（`kind: 'replaced'`）发生时，旧集合的软隐藏/已游玩状态若按 `beatmapMd5`
   * 存活到新集合（本项目 md5 是主键，见 `libraryFlags.ts` 头注释），会产生官方没有的行为——
   * `BeatmapImporter.cs:44-135`（`ImportAsUpdate`）里，md5 没变的难度也是"整个旧 `BeatmapInfo`
   * 被彻底移除、新建一份全新的 `updatedBeatmap`，只搬运 `Scores`"（:94-116 的
   * `original.Beatmaps.Remove(beatmap)` + `realm.Remove(beatmap)`），`Hidden`/`LastPlayed` 都
   * 不在被转移之列，新难度永远从"未隐藏、未标记已游玩"起步。传这两个 store 进来，让替换发生时
   * 旧集合**全部**难度（不分 md5 是否在新集合里还能找到）的隐藏/已游玩状态都被清空，
   * 复现过的反例：v1=Alpha+Beta、隐藏 Beta，重导入只含未变的 Beta 的 v2——不清空的话新集合
   * 会 0 可见难度、从选歌列表里整份消失。缺省不传时行为不变（向后兼容旧调用点/测试）。
   */
  hiddenStore?: HiddenStore
  lastPlayedStore?: LastPlayedStore
}

export type ImportOutcome =
  | { kind: 'imported'; id: string; filename: string }
  | {
      kind: 'replaced'
      id: string
      replacedId: string
      /**
       * 被替换掉的旧集合的内容身份（`StoredBeatmapSetMeta.contentHash`），供调用方丢弃按它建的会话缓存
       * （选歌页的 `RawBeatmapLoader.forget`，DEBTS D162）。
       *
       * 为什么放进 outcome、而不是让调用方在导入前自己留一份：旧 meta 在下面 `store.meta.del(collision.id)`
       * 里已经删掉了，**只有这里**同时握着「哪个旧集合被判为同一谱面集」和它的 meta。调用方若在导入前按
       * `sets` 快照去猜，要自己重做一遍碰撞判定（`beatmapSetId` 交集），快照还可能已经过期（别的导入刚改过库）；
       * 两处判定一旦不一致，缓存丢错对象而没有任何报错。放在 outcome 里，值和判定是同一次计算的产物，
       * 各条导入路径自然共用。
       */
      replacedContentHash: string
      filename: string
    }
  | { kind: 'duplicate'; filename: string; existingId: string }
  | {
      kind: 'failed'
      filename: string
      error: unknown
      /**
       * 失败发生在库的读写那一段（读已有的集合清单、写 raw/meta、删旧的）时为 `'store'`。缺省是解析失败
       * （坏 .osz、没有可解析的难度），两者都计入进度；`'store'` 不计，官方 `ImportModel` 抛错时 `current`
       * 不加（`RealmArchiveModelImporter.cs:152-155`，notes-01e E2）。
       */
      phase?: 'store'
    }

export interface ImportResult {
  outcomes: ImportOutcome[]
  /**
   * 循环结束时 `signal` 已 abort（令牌状态）。与有没有文件被跳过无关：最后一个文件处理完之后才取消，也是真。
   * 官方 `RealmArchiveModelImporter.cs:162` 的 `CancellationToken.IsCancellationRequested` 看的也是令牌。
   */
  cancelled: boolean
  /**
   * 因取消没有处理的文件数（循环顶或写库之前查到 abort 时，这一份及后面的都算）。没有取消时恒为 0。
   * 读文件失败的不在这里：它们不进 importOszFiles，调用方自己计。
   */
  unprocessed: number
}

/**
 * 批量导入一组 .osz 字节。逐个处理、互不影响——单个文件解压失败（坏 .osz：不是合法 zip）或整份
 * 归档一个可解析的难度都没有，只让**这一个**文件的结果是 `failed`，不影响其余文件继续导入
 * （10 号票验收清单"坏 .osz 或坏难度不中断整包导入"；单个难度解析失败的情形由 `loadOszNarrow`
 * 自己吞掉、只影响它自己，见 osz.ts）。
 *
 * 去重/替换判据（对齐 Q23 的"官方普通导入路径"，见 drafts/06-import-library-songselect.md §2.2）：
 *   - 整份内容跟库里已有某个集合完全相同（`computeSetContentHash` 相等）⇒ 跳过，标记 `duplicate`；
 *   - 否则，只要这份归档任意一个难度的 `beatmapSetId > 0`（谱面已提交过官网，非本地默认值 -1）且
 *     跟库里已有某个集合的某个难度相同 ⇒ 判定为"同一谱面集的新版本"，整份替换旧集合，标记
 *     `replaced`；
 *   - `beatmapSetId` 缺失/是默认值（自制/未提交谱面）⇒ 永远当独立新集合导入，不触发任何替换——
 *     对齐官方对 `OnlineID <= 0` 的处理。
 *
 * 替换是硬删除旧集合的 raw+meta，不保留"已被替换"标记：本项目的成绩记录按 `beatmapMd5`（内容级键）
 * 关联，不按这个集合的内部 id 关联。内容没变的难度 md5 不变，成绩照旧列出（官方把成绩转到新难度上，
 * `Beatmaps/BeatmapImporter.cs:93-103`）；内容变了的难度，旧成绩的 md5 从此对不上任何难度，不再列出，
 * 记录本身留在成绩库里（官方旧难度软删除、成绩跟着它走，`:117-120`；排行榜的口径见 `scores/scoresOfDifficulty.ts`）。
 *
 * 取消与进度（38h）：`options.signal` 已 abort 时，循环顶与写库之前各查一次，之后的文件不处理（没有 outcome、
 * 不调 `onProgress`）；`unprocessed` 给出没处理的个数。`cancelled` 取令牌状态（官方 `RealmArchiveModelImporter.cs:162`），
 * 与有没有文件被跳过无关。已写进库的不回滚。`onProgress` 每个文件处理结束后恰好调一次，`completed` 计入解析段与
 * 去重/替换段的结果，库读写失败不计（官方 `RealmArchiveModelImporter.cs:131-155`）。
 */
export async function importOszFiles(
  store: LibraryStore,
  files: ImportFile[],
  options: ImportOptions = {},
): Promise<ImportResult> {
  const now = options.now ?? (() => Date.now())
  const outcomes: ImportOutcome[] = []
  let completed = 0

  for (let i = 0; i < files.length; i++) {
    // 循环顶：已取消就停。后面的文件不处理，没有 outcome，也不调 onProgress；已写进库的不回滚。
    if (options.signal?.aborted) break
    const file = files[i]
    const result = await processFile(store, file, options, now)
    // 写库之前的取消检查没过：这份没有写，同样不算处理过。
    if (result === ABORTED) break
    outcomes.push(result)
    if (countsTowardProgress(result)) completed++
    options.onProgress?.({ completed, total: files.length, filename: file.filename, outcome: result })
  }

  return {
    outcomes,
    // 令牌状态，不看有没有文件被跳过（官方 RealmArchiveModelImporter.cs:162）。
    cancelled: options.signal?.aborted === true,
    unprocessed: files.length - outcomes.length,
  }
}

/** `processFile` 在写库之前查到取消时的返回值：这份文件没有处理，不产生 outcome。 */
const ABORTED = Symbol('aborted')
type FileResult = ImportOutcome | typeof ABORTED

/** 计入进度的 outcome：解析失败（坏 .osz、没有难度）计入，官方 `CreateModel` 返回 null 也计入
 *  （`RealmArchiveModelImporter.cs:137`）；库读写失败不计（`:152-155`）。 */
function countsTowardProgress(outcome: ImportOutcome): boolean {
  return !(outcome.kind === 'failed' && outcome.phase === 'store')
}

/** 处理一个文件：解析、去重/替换判定、写库。失败落在哪一段见 `ImportOutcome` 的 `phase`。 */
async function processFile(store: LibraryStore, file: ImportFile, options: ImportOptions, now: () => number): Promise<FileResult> {
  let phase: 'parse' | 'store' = 'parse'
  try {
    const archive = await loadOszNarrow(file.data, { calculateStarRating: options.calculateStarRating, rejectCaseOnlyDuplicates: true })
    if (archive.difficulties.size === 0) {
      return {
        kind: 'failed',
        filename: file.filename,
        error: new Error('archive contains no parseable .osu difficulty'),
      }
    }

    const contentHash = computeSetContentHash(archive)
    phase = 'store'
    // 每次都重新读——不在循环外缓存一份，这样同一批里把同一个 .osz 拖了两次也能互相识别为重复
    // （批内自去重），不需要额外的批内特判。
    const existingMetas = await store.meta.values()

    const duplicate = existingMetas.find((m) => m.contentHash === contentHash)
    if (duplicate) {
      return { kind: 'duplicate', filename: file.filename, existingId: duplicate.id }
    }

    const incomingSetIds = new Set(
      [...archive.difficulties.values()].map((h) => h.meta.beatmapSetId).filter((setId) => setId > 0),
    )
    const collision =
      incomingSetIds.size > 0
        ? existingMetas.find((m) => m.sets.some((s) => incomingSetIds.has(s.beatmapSetId)))
        : undefined

    const id = generateId()
    const addedAt = now()
    const setMeta: StoredBeatmapSetMeta = {
      id,
      addedAt,
      filename: file.filename,
      contentHash,
      sets: buildStoredDifficultyMetas(archive),
    }
    const setRaw: StoredBeatmapSet = { id, addedAt, filename: file.filename, data: file.data }

    // 旧集合的难度 md5 要在写入之前取下来——旧 meta 一旦被删就再也拿不到，替换后清隐藏 / 已游玩标记要用（见下）。
    const oldMd5s = new Set<string>(collision ? collision.sets.map((d) => d.beatmapMd5).filter((md5) => md5 !== '') : [])

    // 写入之前的取消检查（循环顶之外的第二处）：已取消就不写这份。写入一旦开始，就一直写完。
    if (options.signal?.aborted) return ABORTED

    // 替换的写入顺序（10b 裁定 5、6）：先写新的（raw、meta），再删旧的（raw、meta），最后清旧标记（故事 536「数据凭空消失」）。
    // 旧顺序是先删旧 raw/meta、再写新的：新集合写不进去（典型是配额满）时，旧版本已经没了，玩家什么都没留下。
    // 现在新的写失败就直接失败，旧集合原封不动。代价：接近配额时替换要同时放得下新旧两份，可能在旧顺序能成功
    // 的地方失败——接受，失败时玩家看到配额提示，旧版本还在（第一阶段审查裁定 5）。
    // 新 id 由 generateId() 生成，与旧 id 不重合，两份可以同时存在而不互相覆盖。
    await store.raw.set(id, setRaw)
    try {
      await store.meta.set(id, setMeta)
    } catch (err) {
      // meta 写失败：把刚写的新 raw 删掉，空间还回去（裁定 6）。留着它只会占着配额、界面上看不到也删不掉；
      // reconcileLibrary 补 meta 时配额还满就补不上，正是故事 411 说的「明明导入了却找不到」。
      // 回滚本身失败只记一行，照常把这次导入记成失败（边界已经上报过写入失败）。
      try {
        await store.raw.del(id)
      } catch (rollbackErr) {
        console.warn('Import rollback failed: the newly written beatmap raw was not deleted, leaving it to reconcileLibrary', rollbackErr)
      }
      throw err
    }

    if (collision) {
      // 新集合已经落库。这里删旧的；删失败时新旧两份并存、新的不回滚（裁定 5），边界已报读写失败。
      await store.raw.del(collision.id)
      await store.meta.del(collision.id)

      // 参见 `ImportOptions.hiddenStore` 文档：无论 md5 是否在新集合里"存活"下来，旧集合
      // 挂在这些 md5 上的隐藏/已游玩标记一律清空——内容没变的那部分若不清，会让
      // 官方"新难度永远从未隐藏起步"这条被绕开；内容变了的那部分本来就跟着旧
      // meta 一起硬删除、在当前库里已经找不到对应难度，顺带清掉是避免它们变成永远打不开的
      // 死键（未来若真有另一份内容恰好算出相同 md5 会被误继承，虽然内容级 md5 撞车概率可忽略，
      // 但清空比留着更贴近官方"这份 BeatmapInfo 已经不存在了"的语义）。
      if (options.hiddenStore || options.lastPlayedStore) {
        for (const md5 of oldMd5s) {
          await options.hiddenStore?.del(md5)
          await options.lastPlayedStore?.del(md5)
        }
      }
    }

    return collision
      ? {
          kind: 'replaced',
          id,
          replacedId: collision.id,
          replacedContentHash: collision.contentHash,
          filename: file.filename,
        }
      : { kind: 'imported', id, filename: file.filename }
  } catch (err) {
    return phase === 'store'
      ? { kind: 'failed', filename: file.filename, error: err, phase: 'store' }
      : { kind: 'failed', filename: file.filename, error: err }
  }
}
