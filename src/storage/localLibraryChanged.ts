// 300：谱面库被设置页的「维护」动作改动之后的通知（`changeChannel.ts` 的一条实例）。涵盖谱面集、隐藏与已游玩记录、成绩。
//
// 订阅它的有：选歌页（抽屉开在选歌页上时改了库，列表、隐藏与已游玩记录、成绩要照新的读，但轮播不重挂载，`SongSelect.svelte`）；
// 点唱机（队列里不在库里的曲目拿掉，`shell/jukeboxLibrarySync.ts`）。
// 模组预设不走这里（预设与谱面库无关，见 `mods/modPresetsChanged.ts`）；皮肤库有自己的 `onLibraryChanged`（`skin/currentSkin.ts`）。
//
// 改动的收尾用 `afterLocalLibraryChange`：不论成功失败都通知一次（删到一半失败时，订阅者要照已经变了的库重读）。

import { createChangeChannel } from './changeChannel.ts'

const channel = createChangeChannel()

/** 订阅；返回的函数取消订阅。 */
export const onLocalLibraryChanged = channel.subscribe
/** 通知所有当前订阅者各一次。 */
export const notifyLocalLibraryChanged = channel.notify
/** 包住一次谱面库的改动：成功或失败都通知一次，结果（或错误）原样交给调用方。 */
export const afterLocalLibraryChange = channel.after
