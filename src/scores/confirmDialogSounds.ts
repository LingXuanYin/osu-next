// 44 段 A：确认对话框的声音规则（纯函数）。出处见 `.scratch/rebuild/lane-reports-2026-10-01/44-evidence/rules.md`。
//
// 危险钮按住确认时的刻度音，官方 `PopupDialogDangerousButton.DangerousConfirmContainer.progressChanged`（`PopupDialogDangerousButton.cs:112-128`）：
// 进度每涨一次试响一次，距上次刻度音不足 40 ms 不响；音高 = 1 + 进度，音量 = 0.1 + 进度 / 2。

/** 官方 `Clock.CurrentTime - lastTickPlaybackTime < 40` 时返回（`PopupDialogDangerousButton.cs:117`）。 */
export const DANGER_TICK_DEBOUNCE_MS = 40

export interface DangerTickInput {
  /** 这一帧的按住进度 0..1。 */
  readonly progress: number
  /** 上一帧的按住进度。 */
  readonly previousProgress: number
  /** 上一次刻度音的时刻（毫秒）；还没响过为 `null`。 */
  readonly lastTickMs: number | null
  readonly nowMs: number
}

/** 这一帧要不要响刻度音，要响返回音高与音量，不响返回 `null`。 */
export function dangerTickSound(input: DangerTickInput): { pitch: number; volume: number } | null {
  if (!(input.progress > input.previousProgress)) return null
  if (input.lastTickMs !== null && input.nowMs - input.lastTickMs < DANGER_TICK_DEBOUNCE_MS) return null
  return { pitch: 1 + input.progress, volume: 0.1 + input.progress / 2 }
}
