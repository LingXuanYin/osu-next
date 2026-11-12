// 44 段 A：界面音效的纯规则——触发条件、音高随机、节流比较、声像。不碰 DOM、不读时钟、不依赖 Web Audio，单测直接断言输出。
// 每个常量与条件的官方出处（`pinned-b11b274d`）见 `.scratch/rebuild/lane-reports-2026-10-01/44-evidence/rules.md`。
// 官方样本文件属 `osu-resources`、不是 MIT，这里只有「什么时候出声、用什么参数」，没有任何样本内容或样本名。

/** `OsuGameBase.SFX_STEREO_STRENGTH`（`OsuGameBase.cs:95`）。 */
export const SFX_STEREO_STRENGTH = 0.6
/** `OsuGameBase.SAMPLE_DEBOUNCE_TIME`（`OsuGameBase.cs:100`），毫秒。 */
export const SAMPLE_DEBOUNCE_MS = 20
/** `HoverSounds.PlayHoverSample` 的音高随机幅度（`HoverSounds.cs:46`）。 */
export const HOVER_PITCH_VARIATION = 0.02
/** `HoverClickSounds.PlayClickSample` 的音高随机幅度（`HoverClickSounds.cs:59`）。 */
export const CLICK_PITCH_VARIATION = 0.01
/** `MenuCursorContainer.playTapSample` 的 `random_range`（`MenuCursorContainer.cs:239`）。 */
export const CURSOR_TAP_RANDOM_RANGE = 0.02
/** 光标按下音的基准（`playTapSample()` 缺省参数 1，`:237`）与松开音的基准（`playTapSample(0.8)`，`:213`）。 */
export const CURSOR_TAP_DOWN_BASE = 1
export const CURSOR_TAP_UP_BASE = 0.8

/** 官方 `SamplePlaybackHelper.PlayWithRandomPitch`（`SamplePlaybackHelper.cs:23`）：`RNG.NextDouble(1 - v, 1 + v)`，落在 `[1 - v, 1 + v)`。 */
export function randomPitch(variation: number, rng: () => number): number {
  return 1 - variation + rng() * 2 * variation
}

/**
 * 「距上一次播放够不够久」：没有上一次必过。`inclusive` 为真时用 `>=`（悬停 `HoverSampleDebounceComponent.cs:36`、轮播遍历 `Carousel.cs:818`、
 * 光标 / mod 开关 30 ms `ModSelectPanel.cs:205`），为假时用 `>`（通知 `NotificationOverlay.cs:264`、音量条与滑条刻度音 `VolumeMeter.cs:290`、`OsuSliderBar.cs:66`）。
 */
export function enoughTimePassed(lastMs: number | null, nowMs: number, thresholdMs: number, inclusive: boolean): boolean {
  if (lastMs === null) return true
  const elapsed = nowMs - lastMs
  return inclusive ? elapsed >= thresholdMs : elapsed > thresholdMs
}

export interface HoverInput {
  /** 进入控件时是否已按着鼠标键（拖动、滚动，官方 `e.HasAnyButtonPressed`）。 */
  readonly buttonsPressed: boolean
  /** 控件是否启用（官方 `HoverSounds.Enabled`）。 */
  readonly enabled: boolean
  /** 全局悬停时间戳（官方 `SessionStatics.LastHoverSoundPlaybackTime`），毫秒；没有为 `null`。 */
  readonly lastPlaybackMs: number | null
  readonly nowMs: number
}

export interface HoverOutcome {
  /** 这一次要不要出声。 */
  readonly play: boolean
  /** 要不要把全局悬停时间戳更新为 now。 */
  readonly markTimestamp: boolean
}

/**
 * 官方 `HoverSampleDebounceComponent.OnHover`（`HoverSampleDebounceComponent.cs:30-45`）加 `HoverSounds.PlayHoverSample` 的禁用判断（`HoverSounds.cs:43-44`）：
 * 按着鼠标键进入时整个跳过；节流过了才调 `PlayHoverSample` 并更新时间戳——更新发生在 `PlayHoverSample` 之外，所以禁用态的控件虽然不出声，也会占用时间戳。
 */
export function hoverOutcome(input: HoverInput): HoverOutcome {
  if (input.buttonsPressed) return { play: false, markTimestamp: false }
  if (!enoughTimePassed(input.lastPlaybackMs, input.nowMs, SAMPLE_DEBOUNCE_MS, true)) return { play: false, markTimestamp: false }
  return { play: input.enabled, markTimestamp: true }
}

export interface ClickInput {
  /** DOM `MouseEvent.button`：0 左、1 中、2 右。 */
  readonly button: number
  readonly enabled: boolean
  /** 哪些键触发点击音；省略只有左键（`HoverClickSounds.cs:37`）。 */
  readonly buttons?: readonly number[]
}

/** 官方 `HoverClickSounds.OnClick` + `PlayClickSample`（`HoverClickSounds.cs:50-59`）：按键在集合里才响，启用播点击样本，禁用播禁用样本。 */
export function clickOutcome(input: ClickInput): 'select' | 'disabled' | null {
  const buttons = input.buttons ?? [0]
  if (!buttons.includes(input.button)) return null
  return input.enabled ? 'select' : 'disabled'
}

/**
 * 界面音效此刻能不能出声：全部界面音效走 effect 总线，受现有设置 `volumeEffect` 控制（不新增设置项），所以 effect 为 0 时不播；
 * 主音量为 0、或音频上下文还没在运行（页面没有过用户手势，一旦播就会在手势之后成串地补响）时同样不播。
 */
export function uiSoundsAudible(state: { effect: number; master: number; contextRunning: boolean }): boolean {
  return state.contextRunning && state.effect > 0 && state.master > 0
}

/** 横向位置占宽度的比例（0..1）→ 声像：`(ratio × 2 − 1) × SFX_STEREO_STRENGTH`（`MenuCursorContainer.cs:243`）。 */
export function panFromRatio(ratio: number): number {
  return (ratio * 2 - 1) * SFX_STEREO_STRENGTH
}

/** E12 按下：菜单光标是当前光标（官方 `State.Value == Visibility.Visible`，`MenuCursorContainer.cs:177`）时播，基准 1；否则 `null`。 */
export function cursorTapOnDown(menuCursorActive: boolean): number | null {
  return menuCursorActive ? CURSOR_TAP_DOWN_BASE : null
}

/** E12 松开：所有鼠标键都松开（`!e.HasAnyButtonPressed`，`:201`）且菜单光标是当前光标（`:212`）时播，基准 0.8；否则 `null`。 */
export function cursorTapOnUp(menuCursorActive: boolean, anyButtonStillPressed: boolean): number | null {
  if (anyButtonStillPressed) return null
  return menuCursorActive ? CURSOR_TAP_UP_BASE : null
}

export interface CursorTapSound {
  readonly pitch: number
  readonly volume: number
  readonly pan: number
}

/** 官方 `playTapSample(baseFrequency)`（`MenuCursorContainer.cs:237-248`）：音高 = 基准 − random_range / 2 + 随机[0, random_range)，音量 = 基准，声像随光标横向位置。 */
export function cursorTapSound(base: number, cursorX: number, viewportWidth: number, rng: () => number): CursorTapSound {
  const pan = viewportWidth > 0 ? panFromRatio(cursorX / viewportWidth) : 0
  return { pitch: base - CURSOR_TAP_RANDOM_RANGE / 2 + rng() * CURSOR_TAP_RANDOM_RANGE, volume: base, pan }
}
