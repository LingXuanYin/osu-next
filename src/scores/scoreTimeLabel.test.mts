// 43p（DEBTS D80）：成绩卡日期文字。官方 `TimeDisplayExtensions.ToShortRelativeTime`（`:60-105`）的移植，
// 单位改中文、时钟可注入；构造日期一律用本地时区的 `new Date(y, m, d, h, mi)`，不依赖运行机器的时区。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addMonths, formatAbsoluteDateTime, formatShortRelativeTime } from './scoreTimeLabel.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = new Date(2026, 9, 14, 12, 0, 0).getTime()
const label = (ago: number): string => formatShortRelativeTime(NOW - ago, NOW)

test('无效时间戳显示 "-"（官方 time.Date == default 那一支）', () => {
  assert.equal(formatShortRelativeTime(0, NOW), '-')
  assert.equal(formatShortRelativeTime(-5, NOW), '-')
  assert.equal(formatShortRelativeTime(Number.NaN, NOW), '-')
})

test('30 秒内（含未来时间）是「刚刚」，30 秒起按秒', () => {
  assert.equal(label(0), '刚刚')
  assert.equal(label(29 * SECOND + 999), '刚刚')
  assert.equal(formatShortRelativeTime(NOW + 5 * MINUTE, NOW), '刚刚')
  assert.equal(label(30 * SECOND), '30 秒前')
  assert.equal(label(59 * SECOND + 999), '59 秒前')
})

test('分钟 / 小时 / 天的边界按整数截断', () => {
  assert.equal(label(MINUTE), '1 分钟前')
  assert.equal(label(59 * MINUTE + 59 * SECOND), '59 分钟前')
  assert.equal(label(HOUR), '1 小时前')
  assert.equal(label(23 * HOUR + 59 * MINUTE), '23 小时前')
  assert.equal(label(DAY), '1 天前')
  assert.equal(label(2 * DAY - 1), '1 天前')
  assert.equal(label(2 * DAY), '2 天前')
  assert.equal(label(13 * DAY + 5 * HOUR), '13 天前')
})

test('「天」与「月」的分界是日历月：晚于 now.AddMonths(-1) 才按天', () => {
  // now = 10 月 14 日 12:00；上一个日历月的同一时刻 = 9 月 14 日 12:00。
  const monthAgo = new Date(2026, 8, 14, 12, 0, 0).getTime()
  // 9 月 14 日 → 10 月 14 日正好 30 天，早 1 ms 就是 29.99… 天，官方 `(int)difference.TotalDays` 截断成 29。
  assert.equal(formatShortRelativeTime(monthAgo + 1, NOW), '29 天前')
  assert.equal(formatShortRelativeTime(monthAgo, NOW), '1 个月前')
})

test('月：1..11 个月逐档，边界取 now.AddMonths(-(m+1))', () => {
  const at = (month: number, day = 14): number => new Date(2026, month, day, 12, 0, 0).getTime()
  // 8 月 14 日 12:00 = now.AddMonths(-2)：不严格晚于它 ⇒ 落到下一档（2 个月）。
  assert.equal(formatShortRelativeTime(at(7, 14) + 1, NOW), '1 个月前')
  assert.equal(formatShortRelativeTime(at(7, 14), NOW), '2 个月前')
  assert.equal(formatShortRelativeTime(at(0, 20), NOW), '8 个月前')
  assert.equal(formatShortRelativeTime(new Date(2025, 10, 20, 12, 0, 0).getTime(), NOW), '10 个月前')
})

test('年：12 个月起是 1 年，边界取 now.AddYears(-(y+1))', () => {
  const yearAgo = new Date(2025, 9, 14, 12, 0, 0).getTime()
  assert.equal(formatShortRelativeTime(yearAgo + 1, NOW), '11 个月前')
  assert.equal(formatShortRelativeTime(yearAgo, NOW), '1 年前')
  assert.equal(formatShortRelativeTime(new Date(2024, 9, 14, 12, 0, 1).getTime(), NOW), '1 年前')
  assert.equal(formatShortRelativeTime(new Date(2024, 9, 14, 12, 0, 0).getTime(), NOW), '2 年前')
  assert.equal(formatShortRelativeTime(new Date(2020, 0, 1).getTime(), NOW), '6 年前')
})

test('lowerCutoff 可调：官方签名里的第二个参数', () => {
  assert.equal(formatShortRelativeTime(NOW - 45 * SECOND, NOW, 60 * SECOND), '刚刚')
  assert.equal(formatShortRelativeTime(NOW - 45 * SECOND, NOW, 10 * SECOND), '45 秒前')
})

test('addMonths 照 .NET DateTime.AddMonths：目标月没有那一天时夹到月末，保留时分秒', () => {
  const clamped = addMonths(new Date(2027, 2, 31, 10, 30, 15), -1)
  assert.deepEqual([clamped.getFullYear(), clamped.getMonth(), clamped.getDate(), clamped.getHours(), clamped.getMinutes(), clamped.getSeconds()], [2027, 1, 28, 10, 30, 15])
  const leap = addMonths(new Date(2028, 2, 31, 10, 0, 0), -1)
  assert.deepEqual([leap.getFullYear(), leap.getMonth(), leap.getDate()], [2028, 1, 29])
  const crossYear = addMonths(new Date(2026, 0, 31, 9, 0, 0), -2)
  assert.deepEqual([crossYear.getFullYear(), crossYear.getMonth(), crossYear.getDate()], [2025, 10, 30])
  const feb29 = addMonths(new Date(2028, 1, 29, 12, 0, 0), -12)
  assert.deepEqual([feb29.getFullYear(), feb29.getMonth(), feb29.getDate()], [2027, 1, 28])
})

test('绝对日期：官方悬停提示那一行的中文写法，24 小时制，补零', () => {
  assert.equal(formatAbsoluteDateTime(new Date(2026, 9, 14, 8, 5).getTime()), '2026年10月14日 08:05')
  assert.equal(formatAbsoluteDateTime(new Date(2026, 0, 3, 23, 59).getTime()), '2026年1月3日 23:59')
  assert.equal(formatAbsoluteDateTime(0), '-')
})

test('绝对日期：24 小时制开关（33 段 A；官方 `PlayedOnText.cs:50` `HH:mm` 与 `h:mm tt` 两个分支）', () => {
  const at = (hour: number, minute: number): number => new Date(2026, 9, 14, hour, minute).getTime()
  // 开关为真（缺省）：与上面一致
  assert.equal(formatAbsoluteDateTime(at(8, 5), true), '2026年10月14日 08:05')
  assert.equal(formatAbsoluteDateTime(at(0, 5), true), '2026年10月14日 00:05')
  // 开关为假：12 小时制，上午 / 下午记号，小时不补零，0 点与 12 点显示 12
  assert.equal(formatAbsoluteDateTime(at(8, 5), false), '2026年10月14日 上午8:05')
  assert.equal(formatAbsoluteDateTime(at(23, 59), false), '2026年10月14日 下午11:59')
  assert.equal(formatAbsoluteDateTime(at(0, 5), false), '2026年10月14日 上午12:05')
  assert.equal(formatAbsoluteDateTime(at(12, 30), false), '2026年10月14日 下午12:30')
  assert.equal(formatAbsoluteDateTime(0, false), '-')
})
