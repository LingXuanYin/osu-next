// 118 A-15：工具栏时钟（官方 `ToolbarClock.cs`、`DigitalClockDisplay.cs`、`AnalogClockDisplay.cs`、`ClockDisplay.cs`，`pinned-b11b274d`）的纯函数。
// 显示模式存在设置 `toolbarClockDisplayMode`（官方 `OsuSetting.ToolbarClockDisplayMode`，缺省 Full，`OsuConfigManager.cs:66`），12 / 24 小时制跟 `prefer24HourTime`。

export type ToolbarClockMode = 'full' | 'digitalWithRuntime' | 'digital' | 'analog'

/** 点一下换到下一个模式（`ToolbarClock.cs:148-168`）。 */
export function nextClockMode(mode: ToolbarClockMode): ToolbarClockMode {
  switch (mode) {
    case 'analog':
      return 'full'
    case 'digital':
      return 'analog'
    case 'digitalWithRuntime':
      return 'digital'
    case 'full':
      return 'digitalWithRuntime'
  }
}

/** 各模式显示哪几块（`ToolbarClock.cs:110-117`）。 */
export function clockModeParts(mode: ToolbarClockMode): { analog: boolean; digital: boolean; runtime: boolean } {
  return {
    analog: mode === 'analog' || mode === 'full',
    digital: mode !== 'analog',
    runtime: mode === 'digitalWithRuntime' || mode === 'full',
  }
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** 数字时间：`HH:mm:ss` 或 `h:mm:ss tt`（`DigitalClockDisplay.cs:97`；`tt` 取英文 AM / PM）。 */
export function formatClockTime(now: Date, use24Hour: boolean): string {
  const h = now.getHours()
  const rest = `${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`
  if (use24Hour) return `${pad2(h)}:${rest}`
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${rest} ${h < 12 ? 'AM' : 'PM'}`
}

/** 游戏运行时长：取整秒，.NET `TimeSpan` 的 `c` 格式（`[d.]hh:mm:ss`，`DigitalClockDisplay.cs:98`）。 */
export function formatRuntime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const days = Math.floor(total / 86_400)
  const hms = `${pad2(Math.floor((total % 86_400) / 3600))}:${pad2(Math.floor((total % 3600) / 60))}:${pad2(total % 60)}`
  return days > 0 ? `${days}.${hms}` : hms
}

/** 三根指针的角度（度，0 = 3 点钟方向，顺时针为正；`AnalogClockDisplay.cs:56-71`）。秒针只按整秒走（官方取 `now.Second`）。 */
export function clockHandAngles(now: Date): { hour: number; minute: number; second: number } {
  const secondFractional = now.getSeconds() / 60
  const minuteFractional = (now.getMinutes() + secondFractional) / 60
  const hourFractional = ((minuteFractional + now.getHours()) % 12) / 12
  const toDeg = (f: number): number => f * 360 - 90
  return { hour: toDeg(hourFractional), minute: toDeg(minuteFractional), second: toDeg(secondFractional) }
}

/** 指针从 `current` 转到 `target`：跨过一整圈时先朝前转到 `target + 180k`（不小于当前角），再瞬间落回 `target`（`AnalogClockDisplay.cs:73-86`）。 */
export function nextHandRotation(current: number, target: number): { animateTo: number; settleTo: number | null } {
  if (Math.abs(current - target) <= 180) return { animateTo: target, settleTo: null }
  let animateTo = target
  while (animateTo < current) animateTo += 180
  return { animateTo, settleTo: target }
}

/** 指针每次转动的时长与缓动：320 ms OutElastic（`AnalogClockDisplay.cs:69`）。 */
export const CLOCK_HAND_ROTATE_MS = 320
