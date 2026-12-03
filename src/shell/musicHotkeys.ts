// 38f 第一阶段：音乐热键（上一首、下一首、播放暂停）的纯逻辑。
//
// 官方出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`）`osu.Game/Overlays/Music/MusicKeyBindingHandler.cs`：
//   · :34-35  `e.Repeat || !AllowTrackControl` → 不处理（三个动作都适用）；
//   · :39-45  MusicPlay：`TogglePause()` 为真时弹 `PauseTrack` / `PlayTrack`（按切换前的 IsPlaying 选），返回 true；
//             TogglePause 只看 AllowTrackControl，不看 beatmap.Disabled（MusicController.cs:212-223）；
//   · :47-53  MusicNext：`beatmap.Disabled` → 不处理（不消费键）；否则 NextTrack，**成功才**弹 MusicNext，返回 true；
//   · :55-73  MusicPrev：同上；PreviousTrack 的结果 Restart 弹 RestartTrack、Previous 弹 MusicPrev、None 不弹，都返回 true；
//   · :83-97  MusicActionToast：标题 ToastStrings.MusicPlayback，值见上，快捷键提示 = 该动作的全部绑定。
//
// 两把锁不在这里另做判断：`selectionLocked`（官方 beatmap.Disabled）与 `trackControlAllowed`（官方 AllowTrackControl）
// 都由调用方从 `jukebox.ts` 的快照读出后传入（jukebox.ts:323、:327）。
//
// 本仓 jukebox 的 next()/prev() 返回 void，所以"成功"用快照镜像它们的前置条件（jukebox.ts #step :875-877）：
//   · 换曲：未锁 && 队列非空；
//   · 上一首的重播分支：`#element` 存在 && 本次起播后已播时长 ≥ 5000（`jukebox.ts` `prev()` / `playedSinceStartMs()`）。快照没有 `#element`，
//     这里用 `currentIndex >= 0` 近似（有当前曲目时元素就在）。

import type { Message } from '../i18n/core.ts'
import { ShellStrings } from '../i18n/strings/shell.ts'

export type MusicAction = 'musicPlay' | 'musicNext' | 'musicPrev'

/** 官方 `MusicController.restart_cutoff_point`（MusicController.cs:39）。与 jukebox.ts 的 RESTART_CUTOFF_MS 同值。 */
export const RESTART_CUTOFF_MS = 5000

export interface MusicLocks {
  /** 官方 `beatmap.Disabled`：全局选中被锁（jukebox.ts `selectionLocked`）。 */
  readonly selectionLocked: boolean
  /** 官方 `AllowTrackControl`（jukebox.ts `trackControlAllowed`）。 */
  readonly trackControlAllowed: boolean
}

export interface MusicSnapshot {
  readonly playing: boolean
  readonly queueLength: number
  /** 当前曲目在队列中的下标，`-1` 表示没有当前曲目。 */
  readonly currentIndex: number
  /** 本次起播后已播的时长（`jukebox.playedSinceStartMs()`，`prev()` 的 5 秒判据；字段名沿用旧称）。 */
  readonly currentTimeMs: number
}

export type MusicToast = 'play' | 'pause' | 'next' | 'prev' | 'restart'

export interface MusicOutcome {
  /** 官方 OnPressed 的返回值：是否消费这个键。 */
  readonly handled: boolean
  /** 成功时要弹的提示；`null` 表示不弹。 */
  readonly toast: MusicToast | null
}

/** 提示的值文案（文案条目，显示时 `t()`，随界面语言）；标题是 `MUSIC_TOAST_TITLE`。英文原文是官方 `ToastStrings` / `GlobalActionKeyBindingStrings` 的值（见 `strings/shell.ts`）。 */
export const MUSIC_TOAST_TEXT: Readonly<Record<MusicToast, Message>> = {
  play: ShellStrings.musicToastPlay,
  pause: ShellStrings.musicToastPause,
  next: ShellStrings.musicToastNext,
  prev: ShellStrings.musicToastPrev,
  restart: ShellStrings.musicToastRestart,
}

export const MUSIC_TOAST_TITLE: Message = ShellStrings.musicToastTitle

const NOT_HANDLED: MusicOutcome = { handled: false, toast: null }

/**
 * 一次音乐热键按下的结果（官方 MusicKeyBindingHandler.OnPressed 的等价物）。
 * `repeat` 为真时不处理，与官方 :34-35 一致。
 */
export function musicOutcome(action: MusicAction, repeat: boolean, locks: MusicLocks, snapshot: MusicSnapshot): MusicOutcome {
  if (repeat || !locks.trackControlAllowed) return NOT_HANDLED

  switch (action) {
    case 'musicPlay':
      // 切换前的状态决定文案（官方 :41 的 wasPlaying）；TogglePause 在 AllowTrackControl 为真时总是生效。
      return { handled: true, toast: snapshot.playing ? 'pause' : 'play' }

    case 'musicNext': {
      if (locks.selectionLocked) return NOT_HANDLED
      const moved = snapshot.queueLength > 0
      return { handled: true, toast: moved ? 'next' : null }
    }

    case 'musicPrev': {
      if (locks.selectionLocked) return NOT_HANDLED
      if (snapshot.currentIndex >= 0 && snapshot.currentTimeMs >= RESTART_CUTOFF_MS) {
        return { handled: true, toast: 'restart' }
      }
      return { handled: true, toast: snapshot.queueLength > 0 ? 'prev' : null }
    }
  }
  return NOT_HANDLED
}
