// 43p（DEBTS D80）：成绩卡上的日期文字。
//
// 官方卡片用 `DateLabel`（`BeatmapLeaderboardScore.cs:651-660`）：`Date.ToShortRelativeTime(TimeSpan.FromSeconds(30))`，
// 即「刚刚 / 12 秒 / 5 分 / 3 小时 / 2 天 / 3 月 / 1 年」这样的短相对时间；精确日期只在悬停提示里
// （`BeatmapLeaderboardScore.Tooltip.cs:229-230`，`d MMMM yyyy HH:mm`）。
//
// 本文件是 `osu.Game/Extensions/TimeDisplayExtensions.cs:60-105` 的逐段移植，只做两处改动：
//   1. 单位文字改成中文（官方自己在 `:75` 写了「TODO: support localisation」，英文单位是它的占位）；
//   2. `now` 与 `time` 都是入参（官方读 `DateTime.Now`），所以可以注入时钟做纯函数测试。
// 月份的加减按 .NET `DateTime.AddMonths` 的语义：目标月份没有那一天时夹到该月最后一天。
//
// 本站没有悬停提示（原因见 `LeaderboardPanel.svelte` 头注释），所以绝对日期由 `formatAbsoluteDateTime` 写进卡片的
// `title`——这是官方悬停提示里那一行的本地对应物，不是第二种日期显示。

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** `FromSeconds(30)`：`BeatmapLeaderboardScore.cs:659`。 */
export const SHORT_RELATIVE_LOWER_CUTOFF_MS = 30 * SECOND_MS

/** .NET `DateTime.AddMonths`：保留时分秒，日数夹到目标月份的最后一天。 */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime())
  const day = result.getDate()
  result.setDate(1)
  result.setMonth(result.getMonth() + months)
  const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate()
  result.setDate(Math.min(day, lastDay))
  return result
}

/**
 * `TimeDisplayExtensions.ToShortRelativeTime`（`TimeDisplayExtensions.cs:60-105`）。
 * `playedAtMs` 不是有限正数时（官方 `time.Date == default` 那一支）返回 `-`。
 */
export function formatShortRelativeTime(playedAtMs: number, nowMs: number, lowerCutoffMs: number = SHORT_RELATIVE_LOWER_CUTOFF_MS): string {
  if (!Number.isFinite(playedAtMs) || playedAtMs <= 0) return '-'

  const difference = nowMs - playedAtMs
  if (difference < lowerCutoffMs) return '刚刚'

  if (difference < MINUTE_MS) return `${Math.trunc(difference / SECOND_MS)} 秒前`
  if (difference < HOUR_MS) return `${Math.trunc(difference / MINUTE_MS)} 分钟前`
  if (difference < DAY_MS) return `${Math.trunc(difference / HOUR_MS)} 小时前`

  // 日历月没有固定长度：和官方一样，逐个加月份、拿截止日期比较。
  const now = new Date(nowMs)
  if (playedAtMs > addMonths(now, -1).getTime()) return `${Math.trunc(difference / DAY_MS)} 天前`

  for (let months = 1; months <= 11; ++months) {
    if (playedAtMs > addMonths(now, -(months + 1)).getTime()) return `${months} 个月前`
  }

  let years = 1
  while (playedAtMs <= addMonths(now, -12 * (years + 1)).getTime()) years += 1
  return `${years} 年前`
}

/** 官方悬停提示里的绝对日期（`BeatmapLeaderboardScore.Tooltip.cs:230` 与 `PlayedOnText.cs:50`：`d MMMM yyyy HH:mm`，24 小时制开关为假时是 `d MMMM yyyy h:mm tt`）的
 *  中文写法，取本机时区。`prefer24Hour` 取「24 小时制」设置（`prefer24HourTime()`，33 段 A）：真 `HH:mm`；假 12 小时制，`上午` / `下午` 记号，小时不补零、0 点与 12 点显示 12。 */
export function formatAbsoluteDateTime(playedAtMs: number, prefer24Hour = true): string {
  if (!Number.isFinite(playedAtMs) || playedAtMs <= 0) return '-'
  const date = new Date(playedAtMs)
  const pad = (value: number): string => String(value).padStart(2, '0')
  const day = `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
  if (prefer24Hour) return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  const hour12 = date.getHours() % 12 === 0 ? 12 : date.getHours() % 12
  return `${day} ${date.getHours() < 12 ? '上午' : '下午'}${hour12}:${pad(date.getMinutes())}`
}
