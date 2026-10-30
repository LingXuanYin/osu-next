// 27-3a-1：按住连发（SeekButton 按住时反复点击）的时间逻辑。时间与调度全部注入，不认识帧、不认识 Svelte。
// 官方出处（pinned-b11b274d）：osu.Game/Screens/Edit/Timing/RepeatingButtonBehaviour.cs:19-93。

/** 按下后的初值，:19 `initial_delay`。注意：第一次点击之后就乘了 0.9，第二次点击的间隔已经是 300 × fround(0.9)，不是 300。 */
export const REPEAT_INITIAL_DELAY_MS = 300
/** 延迟下限，:20 `minimum_delay`。 */
export const REPEAT_MIN_DELAY_MS = 80
/** :77 `adjustDelay * 0.9f`：0.9f 是 float 字面量，乘在 double 上，等价于 fround(0.9)。 */
const DECAY = Math.fround(0.9)
/** :83 `0.05f * (...)`：同理，等价于 fround(0.05)。 */
const PITCH_SLOPE = Math.fround(0.05)

/** 衰减一步：`max(80, prev × 0.9f)`（:77）。积在 double 上，不再 fround。 */
export function nextRepeatDelayMs(prev: number): number {
  return Math.max(REPEAT_MIN_DELAY_MS, prev * DECAY)
}

/**
 * 点击音的音高（倍率）：`1 + 0.05f × (|delay − 300| / 80) + modifier`（:83-84）。
 * delay 是衰减之后的延迟（官方先衰减、再算音高，:77 在 :83 之前）。modifier 对应 SampleFrequencyModifier，默认 0（:33）。
 */
export function repeatPitch(delayMs: number, modifier = 0): number {
  return 1 + PITCH_SLOPE * (Math.abs(delayMs - REPEAT_INITIAL_DELAY_MS) / REPEAT_MIN_DELAY_MS) + modifier
}

export interface HoldRepeatDeps {
  /** 排一次调用，返回取消函数。 */
  readonly schedule: (fn: () => void, delayMs: number) => () => void
  /** 悬停时的一次点击（官方 button.TriggerClick()，:76）。 */
  readonly onClick: () => void
  /** 指针是否悬停在按钮上（官方 IsHovered，:74）。 */
  readonly isHovered: () => boolean
  /** 点击音的音高（倍率）；未悬停时不调用。 */
  readonly onTick: (pitch: number) => void
}

export interface HoldRepeat {
  press(): void
  release(): void
}

/**
 * 按住连发的状态机（:48-93）：
 *  - press：取消旧的，延迟回到 300，同步执行一次「调整」（:65-70）。
 *  - 调整：悬停时点击、衰减、以新延迟算音高并出声；未悬停时延迟回到 300，不点击、不出声（:74-91）。
 *    无论如何都以当前延迟排下一次（:93）。
 *  - release：取消排队的调用（:55-60）。release 不重置延迟，下一次 press 才重置（与官方一致）。
 */
export function createHoldRepeat(deps: HoldRepeatDeps): HoldRepeat {
  let delay = REPEAT_INITIAL_DELAY_MS
  let cancelQueued: (() => void) | null = null

  const adjust = (): void => {
    cancelQueued = null
    if (deps.isHovered()) {
      deps.onClick()
      delay = nextRepeatDelayMs(delay)
      deps.onTick(repeatPitch(delay))
    } else {
      delay = REPEAT_INITIAL_DELAY_MS
    }
    cancelQueued = deps.schedule(adjust, delay)
  }

  return {
    press(): void {
      cancelQueued?.()
      cancelQueued = null
      delay = REPEAT_INITIAL_DELAY_MS
      adjust()
    },
    release(): void {
      cancelQueued?.()
      cancelQueued = null
    },
  }
}
