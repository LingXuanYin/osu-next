// 300：模组预设被设置页的「删除全部模组预设」改动之后的通知。只有 `ModPresetColumn.svelte` 订阅它。
// 预设与谱面库无关，所以不走 `localLibraryChanged.ts`：选歌页不因此整体刷新，轮播不重挂载。

import { createChangeChannel } from '../storage/changeChannel.ts'

const channel = createChangeChannel()

export const onModPresetsChanged = channel.subscribe
export const notifyModPresetsChanged = channel.notify
/** 包住一次预设的改动：不论成功失败都通知（见 `changeChannel.ts` 的 `after`）。 */
export const afterModPresetsChange = channel.after
