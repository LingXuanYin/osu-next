// 34c 段 B：导入流程（票面「第一阶段审查」裁定 9）。选歌页的文件输入、窗口级拖放、目录导入三个入口调同一个流程：
// 分类（`classifyImportName`）→ 游玩中排队（`createImportGate`）→ 逐个读字节、交给导入本体 `importOszFiles` → 进度卡与通知。
//
// 几条约束（出处在票面与段 A 模块头注释）：
//   · 一次只读一份字节：读一个文件（目录导入里是一个集合文件夹的全部文件，打成 zip）、交给导入本体、释放，再读下一个。
//     以前 `handleFiles` 逐个捕获读失败、仍 `Promise.all` 并行读入，一批大 .osz 会同时占满内存（10b 修复轮 2c 审查）。
//   · 非目标文件静默（裁定 1，官方 `OsuGameBase.Importing.cs:35-42`）：拖放与目录里不认的扩展名既不通知也不读。
//     选歌页的文件输入不分类——对话框的 `accept` 已经限定，选中的全部照收。
//   · 皮肤（段 C，裁定 5）：`.osk` 另成一批，走注入的皮肤端口（设置页同一条 `importSkin`），一次只读一份、多个全部进库。
//     导入只进库；点完成通知才切到成功导入的第一个（`RealmArchiveModelImporter.cs:181-189`、`OsuGame.cs:1069` 的 `items.First()`、`:677-688`），
//     已是当前皮肤时再点什么也不发生。
//     皮肤批次同样排在游玩闸门后面（官方 `OsuGame.cs:450-452` 三个导入器一起暂停，通知文案同 `RealmArchiveModelImporter.cs:626`）。
//   · 游玩中排队（裁定 6，官方 `RealmArchiveModelImporter.cs:619-640`）：本地游玩状态不是 notPlaying 时，进度卡写「因游玩暂停」，
//     等状态回来再开始读字节；卡片的取消（`pushProgress` 的 onCancel）在排队期间同样有效。
//   · 两次导入首尾相接：同一时刻只有一批在导入，否则两批各自「先读库再写库」会让同一份内容各进库一次（去重靠每次重新读 meta，见 import.ts）。
//   · 进度按完成计，结束形态照官方 `RealmArchiveModelImporter.cs:158-191`（判断本体在 `importSummary.ts`）。
//
// 选歌页的界面反应（重新取选中项、忘掉被替换谱面的缓存）留在 `SongSelect.svelte`，用 `subscribe` 订阅每批的结果；
// 订阅者的异步反应会被等到，才算这一批结束。通知（导入完成、已跳过）不依赖界面，由流程自己发，主菜单上拖入也一样。

import type { ImportFile, ImportOutcome, ImportResult } from './import.ts'
import { importOszFiles } from './import.ts'
import type { LibraryStore, StoredBeatmapSetMeta } from './library.ts'
import type { HiddenStore, LastPlayedStore } from './libraryFlags.ts'
import type { ImportGate } from './importGate.ts'
import { classifyImportName, packFolderSet, planDirectoryImport } from './importSources.ts'
import { firstImportedSetId, summarizeImport } from './importSummary.ts'
import { isStorageFailure } from './storageFailure.ts'
import { claimUnhandledFiles } from '../channel/hooks.ts'
import type { StarRatingCalculator } from '../beatmap/osz.ts'
import { completeProgress, dismiss, endCancelledProgress, isOngoingProgress, pushError, pushInfo, pushProgress, type NotificationItem } from '../shell/notifications.ts'
import { requestPresentBeatmapSet } from '../shell/presentBeatmap.ts'
import { t } from '../i18n/index.ts'
import { StorageStrings } from '../i18n/strings/storage.ts'

/** `File` 的最小形状：流程只用名字、目录选择给的相对路径与读字节。 */
export interface ImportSourceFile {
  readonly name: string
  readonly webkitRelativePath?: string
  arrayBuffer(): Promise<ArrayBuffer>
}

/** 一批导入结束后交给订阅者的结果。 */
/** #87：这一批是谁发起的。`roam` = 漫游下载（▶ 或预下载）进库：选歌页不因它跳到刚导入的集合、不切模式（漫游自己经信箱选中要开的那张）。 */
export type ImportOrigin = 'user' | 'roam'

export interface ImportRunReport {
  /** 导入本体的逐文件结果（取消时没处理的不在里面）。 */
  readonly outcomes: readonly ImportOutcome[]
  /** 失败文件的汇总句（无法读取、坏 .osz、没有可解析的难度）；没有失败为 `null`。存储失败由存储边界另出卡片，不计在内。 */
  readonly importError: string | null
  /** #87：发起方；缺省按 `user`。 */
  readonly origin?: ImportOrigin
}

export type ImportReportListener = (report: ImportRunReport) => void | Promise<void>

export interface ImportFlow {
  /** 选歌页的文件输入：选中的全部文件都交给导入本体，不看扩展名。 */
  importPickedFiles(files: readonly ImportSourceFile[], options?: { readonly origin?: ImportOrigin }): Promise<void>
  /** 窗口级拖放：谱面归档（.osz、.olz）与皮肤包（.osk）各成一批；其余静默忽略，一个目标都没有就什么也不发生。 */
  /** `quietSuccess`：谱面批全部成功时只收起进度卡、不出完成卡（调用方自己出通知，如渠道的「Agent 写的谱面已导入」）；有失败、取消时照常。 */
  importDroppedFiles(files: readonly ImportSourceFile[], options?: { readonly quietSuccess?: boolean }): Promise<void>
  /** 目录选择（`webkitdirectory` 给的文件列表，带相对路径）：规划见 `planDirectoryImport`（顶层的皮肤包也导入）；什么都没找到时给一句提示。 */
  importDirectory(files: readonly ImportSourceFile[]): Promise<void>
  /** 订阅每一批的结果；返回退订函数。 */
  subscribe(listener: ImportReportListener): () => void
}

/** 皮肤库的最小接口（实现是 `currentSkin.ts`，由 `appImportFlow.ts` 接上）。 */
export interface SkinImportPort {
  /** 导入一份皮肤包：只进库、不切换（切换只发生在用户点完成通知时，由流程交给 `presentSkin`）。失败不抛出，返回原因。
   *  `name` 是名字，`displayName` 是显示名（48x，官方 `SkinInfo.ToString`：`名字 (作者)`）。 */
  importSkin(fileName: string, bytes: Uint8Array<ArrayBuffer>): Promise<{ ok: true; name: string; displayName: string; id: string } | { ok: false; error: string }>
  /** 切到这一套（官方 `PresentSkin`）：只在完成通知被点时对成功导入的第一个调用（已是当前就什么也不发生）。 */
  presentSkin(id: string): void
}

export interface ImportFlowDeps {
  readonly store: LibraryStore
  readonly gate: ImportGate
  readonly skins: SkinImportPort
  readonly calculateStarRating?: StarRatingCalculator
  readonly hiddenStore?: HiddenStore
  readonly lastPlayedStore?: LastPlayedStore
}

/** `queued` 交给一批导入的上下文。 */
interface RunContext {
  readonly notificationId: string
  readonly signal: AbortSignal
  /** 进度按完成计：写「正在导入 k/共 N 个」并推进度条。 */
  reportCompleted(completed: number): void
}

/** 一个导入单元：谱面归档，或一个集合文件夹。`load` 才读字节，读完的字节只活到导入本体返回。 */
interface ImportItem {
  load(): Promise<ImportFile>
}

// 官方：`RealmArchiveModelImporter.cs:626`「import is paused due to gameplay...」。文案走 `StorageStrings`，用到时才取词（通知发出那一刻的语言）。
const beatmapPausedText = (): string => t(StorageStrings.beatmapImportPaused)
const skinPausedText = (): string => t(StorageStrings.skinImportPaused)

/** 谱面集的显示名（官方 `BeatmapMetadataInfoExtensions.GetDisplayTitle`，`:57-65`）：「艺术家 - 标题 (谱师)」，空的用 unknown 补，没有谱师不写括号。
 *  读不到 meta（库读写失败）时退回文件名。 */
async function setDisplayName(store: LibraryStore, setId: string): Promise<string> {
  let meta: StoredBeatmapSetMeta | undefined
  try {
    meta = await store.meta.get(setId)
  } catch {
    meta = undefined
  }
  const first = meta?.sets[0]
  if (!first) return meta?.filename ?? setId
  const artist = first.artist || 'unknown artist'
  const title = first.title || 'unknown title'
  const author = first.creator ? ` (${first.creator})` : ''
  return `${artist} - ${title}${author}`.trim()
}

export function createImportFlow(deps: ImportFlowDeps): ImportFlow {
  const listeners = new Set<ImportReportListener>()
  let tail: Promise<void> = Promise.resolve()
  let runSeq = 0

  async function emit(report: ImportRunReport): Promise<void> {
    await Promise.all([...listeners].map((listener) => listener(report)))
  }

  /** 一批导入的外壳（谱面批、皮肤批共用）：进度卡、首尾相接的队列、游玩闸门、取消。`body` 在轮到这一批、闸门放行之后才执行。 */
  async function queued(total: number, kind: 'beatmap' | 'skin', body: (ctx: RunContext) => Promise<void>): Promise<void> {
    const notificationId = `${IMPORT_CARD_PREFIX}${Date.now()}-${runSeq++}`
    const controller = new AbortController()
    const aborted = new Promise<void>((resolve) => controller.signal.addEventListener('abort', () => resolve(), { once: true }))
    const pausedText = kind === 'beatmap' ? beatmapPausedText : skinPausedText
    // 118 E-16：一个都还没完成时是「准备中」，之后是「已完成 k/N」（官方 `RealmArchiveModelImporter.cs:116`、`:139`）。
    const progressText = (completed: number): string =>
      completed === 0
        ? t(kind === 'beatmap' ? StorageStrings.beatmapInitialising : StorageStrings.skinInitialising)
        : t(kind === 'beatmap' ? StorageStrings.beatmapProgress : StorageStrings.skinProgress, { completed, total })
    pushProgress(notificationId, deps.gate.isPaused() ? pausedText() : progressText(0), { current: 0, total }, () => controller.abort())

    const previous = tail
    let release!: () => void
    tail = new Promise<void>((resolve) => (release = resolve))
    try {
      await Promise.race([previous, aborted])
      if (!controller.signal.aborted && deps.gate.isPaused()) {
        pushProgress(notificationId, pausedText(), { current: 0, total })
        await Promise.race([deps.gate.whenIdle(), aborted])
      }
      if (!controller.signal.aborted) pushProgress(notificationId, progressText(0), { current: 0, total })
      await body({
        notificationId,
        signal: controller.signal,
        // 取消之后不再推进度：卡片已经是取消态（或已被移出），再推只会把它改回进行中。
        reportCompleted: (completed) => {
          if (!controller.signal.aborted) pushProgress(notificationId, progressText(completed), { current: completed, total })
        },
      })
    } finally {
      release()
    }
  }

  function run(items: readonly ImportItem[], origin: ImportOrigin = 'user', quietSuccess = false): Promise<void> {
    const total = items.length
    return queued(total, 'beatmap', async ({ notificationId, signal, reportCompleted }) => {
      const outcomes: ImportOutcome[] = []
      let completed = 0
      let readFailed = 0
      let processed = 0
      for (const item of items) {
        if (signal.aborted) break
        let file: ImportFile
        try {
          file = await item.load()
        } catch {
          // 读失败（选了之后被移走、改动）只让这一个算坏文件：计进失败数，不进导入本体，没有 outcome（10b 修复轮 2c 裁定 2）。
          readFailed++
          processed++
          continue
        }
        const result = await importOszFiles(deps.store, [file], {
          calculateStarRating: deps.calculateStarRating,
          signal,
          hiddenStore: deps.hiddenStore,
          lastPlayedStore: deps.lastPlayedStore,
          onProgress: (progress) => {
            completed += progress.completed // 单个文件的一次调用：0（库读写失败，不计）或 1
            reportCompleted(completed)
          },
        })
        if (result.outcomes.length === 0) break // 写库之前查到取消：这一份没有处理
        outcomes.push(...result.outcomes)
        processed++
      }

      const result: ImportResult = { outcomes, cancelled: signal.aborted, unprocessed: total - processed }
      const summary = summarizeImport({ result, total, readFailed })
      // 存储失败由边界出了分类卡片（配额/读写/不可用/未知），这里只计非存储失败，不再推第二张。
      const badFileCount = outcomes.filter((o) => o.kind === 'failed' && !isStorageFailure(o.error)).length + readFailed
      const importError =
        badFileCount > 0 ? t(badFileCount === 1 ? StorageStrings.badFilesOne : StorageStrings.badFilesOther, { count: badFileCount }) : null
      if (importError !== null) pushError(importError)
      if (summary.state === 'done' && quietSuccess && summary.failedCount === 0 && !summary.someUnprocessed) {
        dismiss(notificationId)
      } else if (summary.state === 'done') {
        // 确实有文件因取消没处理时写已导入的个数（裁定 R6）；否则写完成文案，失败数按全部失败计（票面裁定 8 / D6）。
        // 118 E-16：全部成功时照官方写导入了什么——一个写它的名字，多个写个数（`RealmArchiveModelImporter.cs:176-179`）；可点时末尾提示（`:181-183`）。
        const presentSetId = firstImportedSetId(outcomes)
        const text = summary.someUnprocessed
          ? t(StorageStrings.importedPartial, { count: summary.successCount, total: summary.total })
          : summary.failedCount > 0
            ? t(StorageStrings.importCompleteWithFailures, { count: summary.failedCount })
            : summary.successCount === 1 && presentSetId !== null
              ? t(StorageStrings.beatmapImportedOne, { name: await setDisplayName(deps.store, presentSetId) })
              : t(StorageStrings.beatmapImportedMany, { count: summary.successCount })
        completeProgress(
          notificationId,
          presentSetId === null ? text : `${text}${t(StorageStrings.beatmapClickToView)}`,
          presentSetId === null ? {} : { onActivate: () => requestPresentBeatmapSet(presentSetId) },
        )
      } else if (summary.state === 'failed') {
        endCancelledProgress(notificationId, t(StorageStrings.importFailed))
      } else {
        // 零成功的取消：取消态外观，保留最后的进度文字（官方 RealmArchiveModelImporter.cs:162-165）。
        endCancelledProgress(notificationId)
      }
      reportReimportOutcomes(outcomes)
      await emit({ outcomes, importError, origin })
    })
  }

  /** 皮肤批：逐个读字节、交给皮肤端口（只进库）。结束形态与谱面批同构，只是完成通知带「点击使用」，点它才切到成功导入的第一个。 */
  function runSkins(files: readonly ImportSourceFile[]): Promise<void> {
    const total = files.length
    return queued(total, 'skin', async ({ notificationId, signal, reportCompleted }) => {
      const imported: { id: string; name: string; displayName: string }[] = []
      for (const file of files) {
        if (signal.aborted) break
        let bytes: Uint8Array<ArrayBuffer>
        try {
          bytes = new Uint8Array(await file.arrayBuffer())
        } catch {
          pushError(t(StorageStrings.skinReadFailed, { name: file.name }))
          continue
        }
        const result = await deps.skins.importSkin(file.name, bytes)
        if (result.ok) {
          imported.push({ id: result.id, name: result.name, displayName: result.displayName })
          reportCompleted(imported.length)
        } else {
          pushError(t(StorageStrings.skinLoadFailed, { name: file.name, reason: result.error }))
        }
      }
      if (imported.length === 0) {
        if (signal.aborted) endCancelledProgress(notificationId)
        else endCancelledProgress(notificationId, t(StorageStrings.importFailed))
        return
      }
      const first = imported[0]
      // 官方完成文案的形状（`RealmArchiveModelImporter.cs:172-181`）：没有全部导入（有失败或被取消）写「k of N」，只有一个写它的名字，否则写个数；
      // 失败的每个文件各有一张带文件名与原因的错误卡，这里不再重复失败数。末尾「点击使用」对应 `Click to view.`。
      // 48x：只有一个时写的是显示名「名字 (作者)」（`:179` 的 `GetDisplayString()`，对 SkinInfo 落到 `ToString()`）；其余两种文案不变。
      const n = imported.length
      const onlyOne = n === 1 && total === 1
      const text = n < total
        ? t(StorageStrings.importedPartial, { count: n, total })
        : onlyOne
          ? t(StorageStrings.skinImportedOne, { name: first.displayName })
          : t(StorageStrings.skinImportedMany, { count: n })
      // #170：只拖了一个皮肤、导入成功时直接切到它，通知写明已在用（有意偏离官方：官方导入完只进库，点完成通知才切，`RealmArchiveModelImporter.cs:183-190`、
      // `OsuGame.cs:1076`）；换回去仍是设置页「当前皮肤」下拉一步。一次拖多个照官方：点通知才切到成功导入的第一个。
      // 批中途才进了游玩的话，画面套用由 `setSkinApplyDeferred` 挂到离开游玩。
      if (onlyOne) {
        deps.skins.presentSkin(first.id)
        completeProgress(notificationId, `${text}${t(StorageStrings.skinNowUsing)}`)
        return
      }
      completeProgress(notificationId, `${text}${t(StorageStrings.skinClickToUseNamed, { name: first.name })}`, { onActivate: () => deps.skins.presentSkin(first.id) })
    })
  }

  function fileItems(files: readonly ImportSourceFile[]): ImportItem[] {
    return files.map((f) => ({
      load: async () => ({ filename: f.name, data: await f.arrayBuffer() }),
    }))
  }

  return {
    importPickedFiles: async (picked, options) => {
      const files = claimUnhandledFiles(picked) // 渠道扩展点（src/channel/hooks.ts）；没有渠道时原样返回
      if (files.length > 0) await run(fileItems(files), options?.origin ?? 'user')
    },
    importDroppedFiles: async (dropped, options) => {
      const files = claimUnhandledFiles(dropped) // 同上
      const beatmaps = files.filter((f) => classifyImportName(f.name) === 'beatmap')
      const skins = files.filter((f) => classifyImportName(f.name) === 'skin')
      // 两批的 `queued` 在同一个同步段里登记进队列：各一张进度卡，谱面在前，不必等前一批结束才出第二张卡。
      await Promise.all([beatmaps.length > 0 ? run(fileItems(beatmaps), 'user', options?.quietSuccess === true) : undefined, skins.length > 0 ? runSkins(skins) : undefined])
    },
    importDirectory: async (files) => {
      const byPath = new Map<string, ImportSourceFile>()
      for (const f of files) if (f.webkitRelativePath) byPath.set(f.webkitRelativePath, f)
      const plan = planDirectoryImport([...byPath.keys()])
      const items: ImportItem[] = [
        ...plan.archives
          .filter((a) => a.kind === 'beatmap')
          .map((a) => {
            const file = byPath.get(a.path)!
            return { load: async () => ({ filename: file.name, data: await file.arrayBuffer() }) }
          }),
        ...plan.folderSets.map((set) => ({
          load: async () => {
            // 集合文件夹：文件逐个读，读完立刻放进 zip 的条目表；任何时刻手里只有这一个集合的字节。
            const entries: { path: string; data: Uint8Array }[] = []
            for (const path of set.paths) entries.push({ path, data: new Uint8Array(await byPath.get(path)!.arrayBuffer()) })
            return packFolderSet(set.root, entries)
          },
        })),
      ]
      const skins = plan.archives.filter((a) => a.kind === 'skin').map((a) => byPath.get(a.path)!)
      if (items.length === 0 && skins.length === 0) {
        pushInfo(t(StorageStrings.nothingFound))
        return
      }
      await Promise.all([items.length > 0 ? run(items) : undefined, skins.length > 0 ? runSkins(skins) : undefined])
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** 35 号票：重复导入（`duplicate`）给一条确认性提示：完全相同的内容被跳过，成绩不受任何影响。
 *  34c：从 `SongSelect.svelte` 挪到这里——窗口级拖放在主菜单上也会跳过重复导入，不该只在选歌页挂着时才说清楚。 */
/** 每一批导入的进度卡 id 前缀（`createImportFlow` 里每批一张）。 */
const IMPORT_CARD_PREFIX = 'import-'

/**
 * 335：还有导入没有完成——进度卡还在进行中（含「因游玩暂停」排队中）。刷新页面会中断它，刷新提示里要说一句。
 * 传入的是通知队列当前的内容（`getAll()`，或订阅时拿到的列表）：进度卡的状态以队列为准。
 */
export function hasOngoingImportCard(items: readonly NotificationItem[]): boolean {
  return items.some((item) => item.id.startsWith(IMPORT_CARD_PREFIX) && isOngoingProgress(item))
}

export function reportReimportOutcomes(outcomes: readonly ImportOutcome[]): void {
  for (const outcome of outcomes) {
    if (outcome.kind === 'duplicate') pushInfo(t(StorageStrings.reimportDuplicate, { filename: outcome.filename }))
  }
}
