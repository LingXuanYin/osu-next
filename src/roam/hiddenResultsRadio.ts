// #87 Q12：漫游的一局在隐藏的标签页里打完（电台自动代打，游玩屏每秒推进一次），结算页照常到了，但没人在看。
// 这时让点唱机的电台接着放下一首完整的歌：等会话记完这一局（游标前进到下一张卡），这一局的音轨在结算页放完之后，放在播的那张（`radio.playInBackground()`）。
// 别的动作（自动下一首之类）都等回到前台；回到前台之前切走了，或已经不在结算页，就作废。
// 纯逻辑（标签页可见性、结算页音轨、电台都由调用方注入，装配在 `App.svelte`），单测在旁边。

export interface HiddenResultsRadioDeps {
  /** 标签页此刻隐藏着。 */
  hidden(): boolean
  /** 订阅「回到前台」。 */
  onVisible(listener: () => void): () => void
  /** 结算页接手的那条游玩音轨（`results/resultsTrack.ts`）。 */
  readonly resultsTrack: {
    state(): 'idle' | 'playing' | 'ended'
    onEnded(listener: () => void): () => void
  }
  /** 还在这一局的结算页上。 */
  stillOnResults(): boolean
  /** 电台放在播的那张（会话已经前进到下一张卡）。 */
  playNext(): void
}

/** 进结算页时调用（`recorded`：会话记完这一局）。标签页不是隐藏的就什么也不做。返回取消函数（幂等）。 */
export function handOffHiddenResultsToRadio(recorded: Promise<unknown>, deps: HiddenResultsRadioDeps): () => void {
  if (!deps.hidden()) return () => {}
  let done = false
  let offEnded: (() => void) | null = null
  const offVisible = deps.onVisible(() => cancel())
  function cancel(): void {
    if (done) return
    done = true
    offVisible()
    offEnded?.()
    offEnded = null
  }
  function go(): void {
    if (done) return
    const play = deps.stillOnResults() && deps.hidden()
    cancel()
    if (play) deps.playNext()
  }
  void recorded.then(
    () => {
      if (done) return
      if (deps.resultsTrack.state() === 'playing') offEnded = deps.resultsTrack.onEnded(go)
      else go()
    },
    () => cancel(),
  )
  return cancel
}
