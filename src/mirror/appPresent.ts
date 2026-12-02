// 73a：`presentAfterDownload.ts` 接真实的下载管理、谱面库与选歌信箱。单例写法同 `appMirror.ts`。
// `App.svelte` 把当前屏幕名交进来（`setPresentScreenName`）并挂上监听（`startPresentAfterDownload`）；谱面列表浮层的卡片点击调 `presentLocalSet`。

import { requestPresentBeatmapSet } from '../shell/presentBeatmap.ts'
import { library } from '../storage/library.ts'
import { downloads } from './appMirror.ts'
import { librarySetIdOf } from './downloadManager.ts'
import { autoPresentAllowedFor, createPresenter } from './presentAfterDownload.ts'

let screenName = 'intro'
export function setPresentScreenName(name: string): void {
  screenName = name
}

let listingOpen = false
/** 谱面列表浮层开着没有（`App.svelte` 从 `Toolbar` 的开关回报里同步）。 */
export function setPresentListingOpen(open: boolean): void {
  listingOpen = open
}

const presenter = createPresenter({
  canAutoPresent: () => autoPresentAllowedFor(screenName, listingOpen),
  findLibrarySetId: async (onlineSetId) => librarySetIdOf(await library.meta.values(), onlineSetId),
  present: requestPresentBeatmapSet,
})

/** 下载导入完成且队列空时跳到选歌页并选中。返回退订函数。 */
export function startPresentAfterDownload(): () => void {
  return downloads.subscribeImported((setId, info) => void presenter.onImported(setId, info))
}

/** 点谱面列表里库里已有的卡片：跳到选歌页并选中那一集。 */
export const presentLocalSet = (onlineSetId: number): Promise<boolean> => presenter.presentLocal(onlineSetId)
