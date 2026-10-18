// 16b S2：过渡屏对 `Gameplay` 起播的放行闸。
//
// 官方 `PlayerLoader` 只在 `CurrentPlayer.LoadState == Ready` 且就绪判定通过之后才 `Push` 玩家屏
// （`PlayerLoader.cs:681-734`）；本仓的 `Gameplay` 在加载页后面已经挂载、装配完成，只差「起播」这一步，
// 所以闸放在它装配完成之后、挂输入与窗口监听之前（`Gameplay.svelte` 的 `startGate` prop）。
//
// 契约（票面裁定 R1）：
//   - `promise`：`Gameplay` `await` 它。
//   - `release()`：放行。`Gameplay` 往下走（挂输入、`clock.play`、`backgroundPhase = 'playing'`）。
//   - `cancel()`：加载页被卸载（Esc、工具栏「首页」……）。同样让 `promise` 兑现，好让 `Gameplay` 的 async 函数
//     走到 `if (cancelled) return` 干净退出，不留悬挂的 promise。
//     **调用方必须先让 `Gameplay` 卸载（它的 `cancelled` 置位）再 `cancel()`**，否则 `Gameplay` 会当成放行继续起播。
//   - 两者都幂等，先到先赢。

export interface StartGate {
  /** 供 `Gameplay` 的 `startGate` prop。 */
  readonly promise: Promise<void>
  /** 放行。已经兑现过就什么也不做。 */
  release(): void
  /** 取消（加载页卸载）。已经兑现过就什么也不做。 */
  cancel(): void
  /** 兑现的方式：还没兑现是 `'pending'`。 */
  readonly state: 'pending' | 'released' | 'cancelled'
}

export function createStartGate(): StartGate {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  let state: StartGate['state'] = 'pending'
  return {
    promise,
    release(): void {
      if (state !== 'pending') return
      state = 'released'
      resolve()
    },
    cancel(): void {
      if (state !== 'pending') return
      state = 'cancelled'
      resolve()
    },
    get state(): StartGate['state'] {
      return state
    },
  }
}
