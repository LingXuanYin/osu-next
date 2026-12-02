// 结算页音轨与壳层的接线（#17 PR-1），从 `App.svelte` 抽出来，好在单测里注入假的点唱机、试听、屏幕名。
//
// 三件事：
//   1. 点唱机挂着它（`jukebox.setExternalTrack`）：工具栏音乐按钮、Now Playing、音乐热键因此能暂停、继续它，状态也显示得对；下一首、上一首把它换掉（`jukebox.ts` 的 `JukeboxExternalTrack`）。
//   2. 谱面列表试听占用音频（#74）时，它让位：停掉。
//   3. 屏幕离开「结算页或过渡加载页」就停（兜底，幂等）。过渡加载页期间歌照常放，到放行（`handleLoaderRelease`）才交出去，与 #73 / #74 的模型一致。

import type { JukeboxExternalTrack } from '../../shell/jukebox.ts'

export interface ResultsTrackLike extends JukeboxExternalTrack {
  active(): boolean
  subscribe(listener: () => void): () => void
}

export interface ResultsTrackWiringDeps {
  readonly track: ResultsTrackLike
  readonly jukebox: { setExternalTrack(track: JukeboxExternalTrack | null): void }
  readonly previews: { subscribe(listener: (state: { playing: unknown }) => void): () => void }
}

/** 结算页音轨该不该继续放：只有结算页，和重试 / 回放前的过渡加载页（`screen.name === 'play'`，放行时才停）。 */
export function resultsTrackBelongsTo(screenName: string): boolean {
  return screenName === 'results' || screenName === 'play'
}

/** 接上线；返回拆线函数。 */
export function wireResultsTrack(deps: ResultsTrackWiringDeps): () => void {
  const { track, jukebox, previews } = deps
  const offTrack = track.subscribe(() => jukebox.setExternalTrack(track.active() ? track : null))
  const offPreviews = previews.subscribe((state) => {
    if (state.playing !== null) track.stop()
  })
  return () => {
    offTrack()
    offPreviews()
    jukebox.setExternalTrack(null)
  }
}

/**
 * `App.handleFinish` 的入口：只有屏幕确实还在游玩（真的要进结算页）时才执行音轨交接，返回真；屏幕早已离开游玩（回了选歌页、主菜单）就什么也不做，返回假，
 * 时钟留在游玩屏手里随卸载销毁——先交再判断的话，它就成了没人管、一直响着的孤儿。
 */
export function handOffIfEnteringResults(screenName: string, handOff: (() => void) | undefined): boolean {
  if (screenName !== 'play') return false
  handOff?.()
  return true
}
