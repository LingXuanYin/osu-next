// #31 全站共用的镜像客户端、下载管理、库内集合号与试听播放器（把 `src/mirror/` 的纯逻辑接上真实的 fetch、通知、导入流程、谱面库、点唱机）。
// 单例写法同 `appImportFlow.ts`。**这是本站除自己以外唯一的联网出口**：只有用户打开谱面列表或漫游（#87，`src/roam/appRoam.ts` 用同一个客户端与下载管理）、
// 搜索或点下载时才会调到这里的 `fetch`（启动、选歌、游玩、回放都不碰；`tests/31-mirror-listing.spec.ts` 守着）。
// 唯一的例外（#87）：漫游台上的预下载窗口（`src/roam/prefetch.ts`：在播的那张上台即下，最多 3 张）在漫游的局里照常下（来源 `roam`，优先无视频版）；导入仍由游玩闸门挡到结算页。
// 离开漫游时漫游来源的下载整批取消（`appRadio.ts` 的 `leaveRoam`），非漫游的游玩零请求。
// #87：漫游来源的下载进漫游缓存（`src/roam/appRoamCache.ts`），不进谱面库：选歌页、点唱机的库队列与库内计数都看不到它，玩家点「保存到曲库」才搬进库。
// 漫游先要、谱面列表再点的那一次升级成 `listing`，照旧进谱面库。

import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { getSetting, setSetting } from '../settings/store.ts'
import { endCancelledProgress, dismiss, pushError, pushProgress } from '../shell/notifications.ts'
import { jukebox } from '../shell/jukebox.ts'
import { volumeController } from '../shell/volumeShell.ts'
import { appImportFlow } from '../storage/appImportFlow.ts'
import { library } from '../storage/library.ts'
import { onLocalLibraryChanged } from '../storage/localLibraryChanged.ts'
import { createDownloadManager, localSetIds } from './downloadManager.ts'
import { createMirrorClient } from './mirrorClient.ts'
import { resolveDownloadMirrorSetting, sanitizeMirrorSetting } from './policy.ts'
import { createPreviewPlayer } from './previewPlayer.ts'
import { roamCache } from '../roam/appRoamCache.ts'
import type { MirrorSetting } from './types.ts'

// `fetch` 包一层：直接传 `window.fetch` 会在某些环境丢 `this`；随机数同理，调用时才取（模块加载时不碰 `Math.random`）。
export const mirrorClient = createMirrorClient({
  fetch: (url, init) => globalThis.fetch(url, init),
  random: () => Math.random(),
})

/** #122 浏览源（搜索 / 列表；不认识的值回到自动）。 */
export const currentBrowseMirrorSetting = (): MirrorSetting => sanitizeMirrorSetting(getSetting(SETTINGS_SCHEMA.listingMirror))

/** #122 下载源（没存过时取浏览源的值，见 `resolveDownloadMirrorSetting`）。 */
export const currentDownloadMirrorSetting = (): MirrorSetting => resolveDownloadMirrorSetting(getSetting(SETTINGS_SCHEMA.listingDownloadMirror), getSetting(SETTINGS_SCHEMA.listingMirror))

/** #122 改浏览源。下载源还没存过（它此刻跟着浏览源）时先把它定成现在的生效值，免得改浏览源顺带改了下载源。 */
export function setBrowseMirrorSetting(next: MirrorSetting): void {
  if (getSetting(SETTINGS_SCHEMA.listingDownloadMirror) === null) setSetting(SETTINGS_SCHEMA.listingDownloadMirror, currentDownloadMirrorSetting())
  setSetting(SETTINGS_SCHEMA.listingMirror, sanitizeMirrorSetting(next))
}

export function setDownloadMirrorSetting(next: MirrorSetting): void {
  setSetting(SETTINGS_SCHEMA.listingDownloadMirror, sanitizeMirrorSetting(next))
}

// ---- 库里已有的集合号 --------------------------------------------------------------------------------------------------
let localIds: ReadonlySet<number> = new Set()
const localListeners = new Set<(ids: ReadonlySet<number>) => void>()

/** 重读谱面库的 meta，算出已有的集合号并通知订阅者。读失败时保留旧值（存储失败由存储边界另出卡片）。 */
export async function refreshLocalSetIds(): Promise<void> {
  try {
    localIds = localSetIds(await library.meta.values())
  } catch (error) {
    console.error('[mirror] could not read the library to mark sets already downloaded', error)
    return
  }
  for (const l of [...localListeners]) l(localIds)
}

export const currentLocalSetIds = (): ReadonlySet<number> => localIds

/** 订阅库内集合号的变化；挂上时先读一次库。谱面库被改（导入、删除、维护动作）都会触发。返回退订函数。 */
export function subscribeLocalSetIds(listener: (ids: ReadonlySet<number>) => void): () => void {
  localListeners.add(listener)
  void refreshLocalSetIds()
  const offLibrary = onLocalLibraryChanged(() => void refreshLocalSetIds())
  const offImports = appImportFlow.subscribe(() => refreshLocalSetIds())
  return () => {
    localListeners.delete(listener)
    offLibrary()
    offImports()
  }
}

// ---- 下载 ----------------------------------------------------------------------------------------------------------------
export const downloads = createDownloadManager({
  download: (card, options) => mirrorClient.download(card, options),
  importFile: async (file, source, setId) => {
    if (source === 'roam') await roamCache.ingest({ name: file.name, data: await file.arrayBuffer() }, setId)
    else await appImportFlow.importPickedFiles([file], { origin: 'user' })
  },
  afterImport: refreshLocalSetIds,
  getPrefs: () => ({ setting: currentDownloadMirrorSetting(), noVideo: getSetting(SETTINGS_SCHEMA.listingNoVideo) }),
  notify: {
    progress: (id, message, progress, onCancel) => pushProgress(id, message, progress, onCancel),
    dismiss: (id) => dismiss(id),
    cancelled: (id) => endCancelledProgress(id),
    error: (message) => void pushError(message),
  },
})

// ---- 试听 ----------------------------------------------------------------------------------------------------------------
export const previews = createPreviewPlayer({
  create: (url) => new Audio(url),
  // 试听占用 / 放回音频：点唱机的让位与还原由它自己的 hold 状态机管（官方 `PreviewTrackManager.cs:47-63`；`jukebox.ts` `holdForPreview`），这里不手动暂停。
  acquire: () => jukebox.holdForPreview(),
  release: () => jukebox.releaseFromPreview(),
  volume: () => volumeController.volumeOf('master') * volumeController.volumeOf('music'),
})
