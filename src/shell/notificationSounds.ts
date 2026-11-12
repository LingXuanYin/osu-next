// 44 段 E：E10 通知的声音（规则表见 `.scratch/rebuild/lane-reports-2026-10-01/44-evidence/rules.md` E10）。官方（`pinned-b11b274d`）：
//   · 弹出样本按种类（`Notification.PopInSampleName`）：默认 `Notification.cs:64`、错误 `SimpleErrorNotification.cs:10`、完成 `ProgressCompletionNotification.cs:13`；
//     弹出在 `NotificationOverlay.Post` 里播（`:186`，含放进 toast 托盘的），刚发出的进度卡没有覆写，沿用默认；
//   · 关闭样本 `PopOutSampleName`（`Notification.cs:65`）：进度卡只在取消态响，进行中的进度卡 `Close` 是「请求取消」（`ProgressNotification.cs:37,266-281`），不是关闭；
//   · 弹出与关闭共用一个时间戳、严格 `>` 20 ms（`NotificationOverlay.cs:173,259-269`，`:254-255` 注释写明共用）；
//   · 取消音 `UI/notification-cancel`：进度卡进入取消态时直接 `Play()`（`ProgressNotification.cs:137,255`），不经上面的节流。
// 设置变更提示条（`TrackedSettingToast`）不是 `Notification`、不经 `NotificationOverlay`（E11，`OnScreenDisplay.svelte`），所以它不会走到这里。

import type { UiSampleId } from '../audio/ui/uiSamples.ts'
import { SAMPLE_DEBOUNCE_MS, SFX_STEREO_STRENGTH } from '../audio/ui/uiSoundRules.ts'
import type { UiGate, UiSoundHub } from '../audio/ui/uiSoundHub.ts'

/** 弹出时的通知种类：`progress` 是刚发出的进度卡，`done` 是完成通知（官方另发的 `ProgressCompletionNotification`）。 */
export type NotificationPopInKind = 'info' | 'error' | 'progress' | 'done'

export function popInSampleFor(kind: NotificationPopInKind): UiSampleId {
  switch (kind) {
    case 'error':
      return 'notificationError'
    case 'done':
      return 'notificationDone'
    case 'info':
    case 'progress':
      return 'notificationDefault'
  }
}

/** 关闭时看的卡片形态（本站的通知项，见 `notifications.ts` 的 `NotificationItem`）。 */
export interface ClosedNotification {
  readonly kind: 'progress' | 'error' | 'info'
  readonly done?: boolean
  readonly cancelled?: boolean
}

export class NotificationSounds {
  readonly #hub: UiSoundHub
  /** 官方 `lastSamplePlayback`：弹出与关闭共用，严格 `>`。 */
  readonly #shared: UiGate

  constructor(hub: UiSoundHub) {
    this.#hub = hub
    this.#shared = hub.gate(SAMPLE_DEBOUNCE_MS, false)
  }

  popIn(kind: NotificationPopInKind): void {
    if (this.#shared.attempt()) this.#hub.play({ sample: popInSampleFor(kind), tag: `notification-pop-in:${kind}` })
  }

  /** 进行中的进度卡关不掉（`ProgressNotification.PopOutSampleName` 只在取消态非空），其余形态的卡关闭时响收起样本。 */
  popOut(item: ClosedNotification): void {
    if (item.kind === 'progress' && !item.done && !item.cancelled) return
    if (this.#shared.attempt()) this.#hub.play({ sample: 'overlayPopOut', tag: 'notification-pop-out' })
  }

  /**
   * 托盘开合（工具栏的通知按钮）：本站托盘是官方 `NotificationOverlay`（`OsuFocusedOverlayContainer`）里用户能开合的那一层，
   * 弹出 / 收起用基类的缺省样本，声像 `SFX_STEREO_STRENGTH`（`NotificationOverlay.cs:36`）；基类只在可见状态真的变了时播（`didChange`，
   * `OsuFocusedOverlayContainer.cs:124-151`），调用方保证。不经 20 ms 节流（节流只管通知的弹出 / 关闭）。
   */
  trayToggled(visible: boolean): void {
    this.#hub.play({ sample: visible ? 'overlayPopIn' : 'overlayPopOut', pan: SFX_STEREO_STRENGTH, tag: 'notification-tray-toggle' })
  }

  /** 进度卡进入取消态：直接播，不占用共用时间戳。 */
  cancel(): void {
    this.#hub.play({ sample: 'notificationCancel', tag: 'notification-cancel' })
  }
}
