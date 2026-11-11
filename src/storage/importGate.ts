// 34c 段 A：游玩中导入闸门（票面裁定 6）。官方：本地游玩状态不是 NotPlaying（Playing 或 Break）时，三个导入器都暂停
// （OsuGame.cs:448-453，break 也算在游玩里）；导入循环每 500 ms 轮询，回到 NotPlaying 才继续
// （RealmArchiveModelImporter.cs:619-642）。本仓的状态是 src/screens/localPlayingState.ts 的 LocalUserPlayingState。
// 纯逻辑：状态源由调用方注入，这里不碰游玩页。

import type { LocalUserPlayingState } from '../screens/localPlayingState.ts'

/** 状态源：读当前值，订阅变化。订阅时是否同步回报当前值都可以。 */
export interface ImportGateSource {
  get(): LocalUserPlayingState
  subscribe(cb: (s: LocalUserPlayingState) => void): () => void
}

export interface ImportGate {
  /** 现在是否该暂停导入（游玩中或 break 中）。 */
  isPaused(): boolean
  /** 不在游玩就立即兑现；否则等状态回到 notPlaying 再兑现，兑现后退订。 */
  whenIdle(): Promise<void>
}

export function createImportGate(source: ImportGateSource): ImportGate {
  return {
    isPaused: () => source.get() !== 'notPlaying',
    whenIdle: () => {
      if (source.get() === 'notPlaying') return Promise.resolve()
      return new Promise<void>((resolve) => {
        let settled = false
        let unsubscribe: (() => void) | undefined
        unsubscribe = source.subscribe((s) => {
          if (s !== 'notPlaying' || settled) return
          settled = true
          unsubscribe?.()
          resolve()
        })
        // 订阅时若同步回报了 notPlaying，上面的回调执行时 unsubscribe 还没拿到，这里补退订。
        if (settled) unsubscribe()
      })
    },
  }
}
