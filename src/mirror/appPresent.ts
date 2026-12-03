// 73a：`presentAfterDownload.ts` 接真实的下载管理、谱面库与选歌信箱。单例写法同 `appMirror.ts`。
// `App.svelte` 把当前屏幕名交进来（`setPresentScreenName`）并挂上监听（`startPresentAfterDownload`）；谱面列表浮层的卡片点击调 `presentLocalSet`。

import { requestPresentBeatmapSet } from '../shell/presentBeatmap.ts'
import { library } from '../storage/library.ts'
import { downloads, previews } from './appMirror.ts'
import { librarySetIdOf } from './downloadManager.ts'
import { autoPresentAllowedFor, createPresenter } from './presentAfterDownload.ts'

/** `App.svelte` 交进来的两个读数（现读，不存副本）。 */
export interface PresentState {
  screenName(): string
  listingOpen(): boolean
}
let state: PresentState = { screenName: () => 'intro', listingOpen: () => false }

const presenter = createPresenter({
  canAutoPresent: () => autoPresentAllowedFor(state.screenName(), state.listingOpen()),
  findLibrarySetId: async (onlineSetId) => {
    const id = librarySetIdOf(await library.meta.values(), onlineSetId)
    if (id === null) console.error(`[present] set ${onlineSetId} is not in the library; nothing to present`)
    return id
  },
  settleBeforePresent: (onlineSetId) => {
    if (previews.state().playing === onlineSetId) previews.stop()
  },
  present: (librarySetId, options) => requestPresentBeatmapSet(librarySetId, options),
})

/** 一批下载全部结束、列表还开着、不在游玩屏上时，在背后跳到选歌页并选中这一批里最后导入成功的那个（列表保持开着，点唱机换成它的音乐）。返回退订函数。 */
export function startPresentAfterDownload(readState: PresentState): () => void {
  state = readState
  const off = downloads.subscribeBatchImported(
    (setId) => void presenter.onBatchImported(setId).catch((error) => console.error(`[present] jumping to set ${setId} after the download failed`, error)),
  )
  return () => {
    off()
    state = { screenName: () => 'intro', listingOpen: () => false }
  }
}

/** 点谱面列表里库里已有的卡片：收起浮层、跳到选歌页并选中那一集（点唱机换成它的音乐）。 */
export const presentLocalSet = (onlineSetId: number): Promise<boolean> =>
  presenter.presentLocal(onlineSetId).catch((error) => {
    console.error(`[present] jumping to set ${onlineSetId} from its card failed`, error)
    return false
  })
