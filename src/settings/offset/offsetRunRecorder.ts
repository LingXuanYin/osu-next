// 游玩屏「局末交一个点」的接线逻辑（09b 乙段）。`Gameplay.svelte` 在一局开始时建一个，离开游玩的每条路径
// （通关、失败后退出或重开、暂停里退出或重开）都调 `submit`；取点的口径与筛选在 `offsetSuggestion.ts`。
//
// 官方：一局离开时写一次「上一局」（`SubmittingPlayer.OnExiting`，`SubmittingPlayer.cs:240-246`），只有玩家自己的局写；
// 所以回放与 autoplay 不交（`live: false`），同一局只算一次（退出按钮连点两下、通关后又收到卸载，不能产生两个点）。

import type { HitEvent } from '../../scoring/hitEvent.ts'
import { offsetSuggestionStore, type OffsetSuggestionStore } from './offsetSuggestion.ts'

export interface RunOffsetRecorder {
  /** 交这一局的全部判定事件。第二次起什么都不做；被筛掉的局（事件不足、带变速 mod）也算交过。 */
  submit(hitEvents: readonly HitEvent[]): void
}

export function createRunOffsetRecorder(params: {
  /** 玩家自己的局（不是回放、不是 autoplay）。 */
  live: boolean
  /** 这一局的 mod acronym。 */
  mods: readonly string[]
  /** 这一局开始时的全局偏移（官方符号）。局中设置抽屉打不开，开始值就是局末值（票面甲段审查裁定 2）。 */
  globalOffsetMs: number
  store?: OffsetSuggestionStore
}): RunOffsetRecorder {
  const store = params.store ?? offsetSuggestionStore
  let submitted = false
  return {
    submit(hitEvents) {
      if (submitted) return
      submitted = true
      if (!params.live) return
      store.recordPlay({ hitEvents, mods: params.mods, globalOffsetMs: params.globalOffsetMs })
    },
  }
}
