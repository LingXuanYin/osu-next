// 43p（DEBTS D80）：成绩卡上的日期文字。
//
// 官方卡片用 `DateLabel`（`BeatmapLeaderboardScore.cs:651-660`）：`Date.ToShortRelativeTime(TimeSpan.FromSeconds(30))`，
// 即「刚刚 / 12 秒 / 5 分 / 3 小时 / 2 天 / 3 月 / 1 年」这样的短相对时间；精确日期只在悬停提示里
// （`BeatmapLeaderboardScore.Tooltip.cs:229-230`，`d MMMM yyyy HH:mm`）。
//
// 本文件是 `osu.Game/Extensions/TimeDisplayExtensions.cs:60-105` 的逐段移植，只做两处改动：
//   1. 单位文字走 `ScoresStrings`（官方自己在 `:75` 写了「TODO: support localisation」，英文单位是它的占位；en 沿用官方简写，zh / ja / ko 自译）；
//   2. `now` 与 `time` 都是入参（官方读 `DateTime.Now`），所以可以注入时钟做纯函数测试。
// 月份的加减按 .NET `DateTime.AddMonths` 的语义：目标月份没有那一天时夹到该月最后一天。
//
// 本站没有悬停提示（原因见 `LeaderboardPanel.svelte` 头注释），所以绝对日期由 `formatAbsoluteDateTime` 写进卡片的
// `title`——这是官方悬停提示里那一行的本地对应物，不是第二种日期显示。

import { t } from '../i18n/index.ts'
import { ScoresStrings } from '../i18n/strings/scores.ts'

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
  if (difference < lowerCutoffMs) return t(ScoresStrings.timeJustNow)

  if (difference < MINUTE_MS) return secondsText(Math.trunc(difference / SECOND_MS))
  if (difference < HOUR_MS) return minutesText(Math.trunc(difference / MINUTE_MS))
  if (difference < DAY_MS) return hoursText(Math.trunc(difference / HOUR_MS))

  // 日历月没有固定长度：和官方一样，逐个加月份、拿截止日期比较。
  const now = new Date(nowMs)
  if (playedAtMs > addMonths(now, -1).getTime()) return daysText(Math.trunc(difference / DAY_MS))

  for (let months = 1; months <= 11; ++months) {
    if (playedAtMs > addMonths(now, -(months + 1)).getTime()) return monthsText(months)
  }

  let years = 1
  while (playedAtMs <= addMonths(now, -12 * (years + 1)).getTime()) years += 1
  return yearsText(years)
}

// 单复数两条文案按个数挑（官方 `PluralisableString`：个数为 1 取单数）。zh / ja / ko 两条是同一句。
const secondsText = (count: number): string => t(count === 1 ? ScoresStrings.timeSecondsOne : ScoresStrings.timeSecondsMany, { count })
const minutesText = (count: number): string => t(count === 1 ? ScoresStrings.timeMinutesOne : ScoresStrings.timeMinutesMany, { count })
const hoursText = (count: number): string => t(count === 1 ? ScoresStrings.timeHoursOne : ScoresStrings.timeHoursMany, { count })
const daysText = (count: number): string => t(count === 1 ? ScoresStrings.timeDaysOne : ScoresStrings.timeDaysMany, { count })
const monthsText = (count: number): string => t(count === 1 ? ScoresStrings.timeMonthsOne : ScoresStrings.timeMonthsMany, { count })
const yearsText = (count: number): string => t(count === 1 ? ScoresStrings.timeYearsOne : ScoresStrings.timeYearsMany, { count })

const MONTH_NAMES = [
  ScoresStrings.month1,
  ScoresStrings.month2,
  ScoresStrings.month3,
  ScoresStrings.month4,
  ScoresStrings.month5,
  ScoresStrings.month6,
  ScoresStrings.month7,
  ScoresStrings.month8,
  ScoresStrings.month9,
  ScoresStrings.month10,
  ScoresStrings.month11,
  ScoresStrings.month12,
] as const

/** 官方悬停提示里的绝对日期（`BeatmapLeaderboardScore.Tooltip.cs:230` 与 `PlayedOnText.cs:50`：`d MMMM yyyy HH:mm`，24 小时制开关为假时是 `d MMMM yyyy h:mm tt`），
 *  取本机时区，写法随界面语言（`ScoresStrings.date*`：en `14 October 2026 08:05`、zh / ja `2026年10月14日 08:05`、ko `2026년 10월 14일 08:05`）。
 *  `prefer24Hour` 取「24 小时制」设置（`prefer24HourTime()`，33 段 A）：真 `HH:mm`；假 12 小时制，上午 / 下午记号，小时不补零、0 点与 12 点显示 12。 */
export function formatAbsoluteDateTime(playedAtMs: number, prefer24Hour = true): string {
  if (!Number.isFinite(playedAtMs) || playedAtMs <= 0) return '-'
  const date = new Date(playedAtMs)
  const pad = (value: number): string => String(value).padStart(2, '0')
  const day = t(ScoresStrings.dateLong, { year: date.getFullYear(), month: t(MONTH_NAMES[date.getMonth()]!), day: date.getDate() })
  if (prefer24Hour) return t(ScoresStrings.dateTime24, { date: day, hour: pad(date.getHours()), minute: pad(date.getMinutes()) })
  const hour12 = date.getHours() % 12 === 0 ? 12 : date.getHours() % 12
  return t(ScoresStrings.dateTime12, {
    date: day,
    hour: hour12,
    minute: pad(date.getMinutes()),
    period: t(date.getHours() < 12 ? ScoresStrings.dateAm : ScoresStrings.datePm),
  })
}
