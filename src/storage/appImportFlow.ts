// 34c 段 B：全站共用的那一个导入流程（`importFlow.ts`）。选歌页的文件输入与目录入口、`App.svelte` 的窗口级拖放都调它；
// 游玩状态由 `App.svelte` 经 `setImportPlayingState` 交进来（`Gameplay.svelte` 交出的 `LocalUserPlayingState`）。
// 单例写法同 `notifications.ts`：模块级状态 + 订阅者集合，零框架依赖。

import { calculateDifficulty } from '../difficulty/workerClient.ts'
import { importSkin, selectSkin } from '../skin/currentSkin.ts'
import type { Beatmap } from '../beatmap/types.ts'
import type { StarRatingCalculator } from '../beatmap/osz.ts'
import type { LocalUserPlayingState } from '../screens/localPlayingState.ts'
import { createImportFlow } from './importFlow.ts'
import { createImportGate } from './importGate.ts'
import { library } from './library.ts'
import { hiddenDifficultiesStore, lastPlayedStore } from './libraryFlags.ts'

let playingState: LocalUserPlayingState = 'notPlaying'
const playingSubscribers = new Set<(s: LocalUserPlayingState) => void>()

/** `App.svelte` 在游玩状态变化时调用；不在游玩屏上时传 `notPlaying`。 */
export function setImportPlayingState(next: LocalUserPlayingState): void {
  playingState = next
  for (const cb of [...playingSubscribers]) cb(next)
}

/** 一个难度算不出星级不该拖垮导入/浏览（见 osz.ts 对 `StarRatingCalculator` 的文档），
 *  这里吞掉错误退回 0，与"还没接上难度计算模块"同一个语义。
 *
 *  34b 修复轮（核实方指出的诊断缺口）：2026-09-13 那次 `DataCloneError` 就是被这个 catch 悄悄
 *  吃掉、界面只显示 0.00★、完全看不出哪里出了问题，直到真机浏览器手动排查才现形——`try/catch`
 *  本身（"一个病态谱面不拖垮整批导入"）是正确的降级策略，缺的只是一条诊断信息。加一行
 *  `console.warn` 不改变返回值/控制流（不影响任何既有断言），只是让下一次同类回归能在浏览器
 *  控制台里立刻看见，而不是要靠"星级莫名其妙全是 0"倒推。
 *  34c：从 `SongSelect.svelte` 挪到这里——窗口级拖放不经过选歌页，导入流程与选歌页的刷新（`reconcileLibrary`）要用同一份。 */
export const calculateStarRating: StarRatingCalculator = async (beatmap: Beatmap) => {
  try {
    const attrs = await calculateDifficulty(beatmap, beatmap.general.mode)
    return attrs.starRating
  } catch (error) {
    console.warn(`[SongSelect] Star rating calculation failed, falling back to 0.00 stars (beatmap: ${beatmap.metadata.title} [${beatmap.metadata.version}]):`, error)
    return 0
  }
}

/** 游玩闸门（游玩中、暂停中不导入）。#87：漫游缓存的写入（`roam/appRoamCache.ts`）等的也是它。 */
export const importGate = createImportGate({
  get: () => playingState,
  subscribe: (cb) => {
    playingSubscribers.add(cb)
    return () => {
      playingSubscribers.delete(cb)
    }
  },
})

export const appImportFlow = createImportFlow({
  store: library,
  gate: importGate,
  calculateStarRating,
  // 核实方证伪：替换时旧集合的隐藏/已游玩状态按 md5 存活会导致新集合"整份消失"（0 可见难度）却没有任何提示——
  // 见 `import.ts` `ImportOptions.hiddenStore` 文档与官方 `BeatmapImporter.cs:44-135`。
  hiddenStore: hiddenDifficultiesStore,
  lastPlayedStore,
  // 34c 段 C：窗口拖入的皮肤只进库，点完成通知才切到成功导入的第一个（官方 `RealmArchiveModelImporter.cs:181-189`，见 `importFlow.ts` 头注释）。
  skins: {
    importSkin: (fileName, bytes) => importSkin(fileName, bytes),
    presentSkin: (id) => void selectSkin(id),
  },
})
