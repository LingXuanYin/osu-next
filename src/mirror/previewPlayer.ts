// #31 卡片上的试听按钮背后的播放器：同一时刻只响一个，开始前让点唱机让位（官方 `PreviewTrackManager`：开始新预览会停掉别的）。
// 试听文件来自官方域名的 `b.ppy.sh/preview/<id>.mp3`，用 `<audio>` 播（不经 `fetch`，不受 CORS 限制）。

export interface PreviewAudio {
  src: string
  volume: number
  currentTime: number
  play(): Promise<void>
  pause(): void
  addEventListener(type: 'ended' | 'error', listener: () => void): void
  removeEventListener(type: 'ended' | 'error', listener: () => void): void
}

export interface PreviewState {
  /** 正在试听的集合号。 */
  readonly playing: number | null
  /** 最近一次试听失败的集合号（下一次试听开始时清掉）。 */
  readonly failed: number | null
}

export interface PreviewPlayer {
  /** 点同一个集合停掉它，点另一个换过去。 */
  toggle(setId: number, url: string): Promise<void>
  stop(): void
  state(): PreviewState
  subscribe(listener: (state: PreviewState) => void): () => void
}

export interface PreviewPlayerDeps {
  create(url: string): PreviewAudio
  /** 开始试听之前调用：让点唱机让位。 */
  beforePlay(): void
  /** 试听音量（0..1，随主音量与音乐音量）。 */
  volume(): number
}

export function createPreviewPlayer(deps: PreviewPlayerDeps): PreviewPlayer {
  let playing: number | null = null
  let failed: number | null = null
  let audio: PreviewAudio | null = null
  let detach: (() => void) | null = null
  const listeners = new Set<(state: PreviewState) => void>()

  const emit = (): void => {
    const s = { playing, failed }
    for (const l of [...listeners]) l(s)
  }

  function halt(): void {
    detach?.()
    detach = null
    audio?.pause()
    audio = null
    playing = null
  }

  function stop(): void {
    if (playing === null && audio === null) return
    halt()
    emit()
  }

  async function toggle(setId: number, url: string): Promise<void> {
    if (playing === setId) {
      stop()
      return
    }
    halt()
    failed = null
    deps.beforePlay()
    const el = deps.create(url)
    el.volume = deps.volume()
    const finish = (): void => {
      if (audio !== el) return
      halt()
      emit()
    }
    const fail = (): void => {
      if (audio !== el) return
      halt()
      failed = setId
      emit()
    }
    el.addEventListener('ended', finish)
    el.addEventListener('error', fail)
    detach = () => {
      el.removeEventListener('ended', finish)
      el.removeEventListener('error', fail)
    }
    audio = el
    playing = setId
    emit()
    try {
      await el.play()
    } catch {
      // 地址不可用、解码失败、浏览器拒绝自动播放：回到空闲，按钮上说明一句（不弹通知，试听是顺手功能）。
      fail()
    }
  }

  return {
    toggle,
    stop,
    state: () => ({ playing, failed }),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
