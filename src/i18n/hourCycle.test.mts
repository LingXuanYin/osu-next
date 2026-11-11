// 33 段 A：24 小时制默认值的地区推断（spec 故事 331；官方 `OsuConfigManager.cs:138`
// `SetDefault(OsuSetting.Prefer24HourTime, !CultureInfoHelper.SystemCulture.DateTimeFormat.ShortTimePattern.Contains(@"tt"))`）。
//
// 期望值的来源与实现无关：.NET 各区域的 `ShortTimePattern`（en-US `h:mm tt`、en-GB `HH:mm`、de-DE `HH:mm`、fr-FR `HH:mm`、zh-CN `HH:mm`、
// zh-TW `tt hh:mm`、ja-JP `H:mm`、ko-KR `tt h:mm`、es-MX `hh:mm tt`）里有没有 `tt`（上下午记号）。
// 浏览器端的取法是 `Intl.DateTimeFormat(locale, { hour: 'numeric' }).formatToParts(…)` 里有没有 `dayPeriod` 部分；
// 下面第二条用例直接读 `Intl` 在本机的真实输出，证明这条探测在这些区域上确实分得出来（不是猜）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { inferPrefer24HourTime } from './hourCycle.ts'

const DOTNET_SHORT_TIME_HAS_TT: ReadonlyArray<readonly [locale: string, hasTt: boolean]> = [
  ['en-US', true],
  ['en-GB', false],
  ['de-DE', false],
  ['fr-FR', false],
  ['zh-CN', false],
  ['zh-TW', true],
  ['ja-JP', false],
  ['ko-KR', true],
  ['es-MX', true],
]

test('地区推断：系统短时间格式里没有上下午记号 ⇒ 默认 24 小时制（与 .NET 的 ShortTimePattern 结论一致）', () => {
  for (const [locale, hasTt] of DOTNET_SHORT_TIME_HAS_TT) {
    assert.equal(inferPrefer24HourTime(locale), !hasTt, locale)
  }
})

test('探测依据：Intl 的真实输出里，12 小时制的区域有 dayPeriod 部分，24 小时制的没有', () => {
  const probe = new Date(2026, 0, 1, 15, 0, 0)
  const hasDayPeriod = (locale: string): boolean =>
    new Intl.DateTimeFormat(locale, { hour: 'numeric' }).formatToParts(probe).some((part) => part.type === 'dayPeriod')
  assert.equal(hasDayPeriod('en-US'), true)
  assert.equal(hasDayPeriod('ko-KR'), true)
  assert.equal(hasDayPeriod('de-DE'), false)
  assert.equal(hasDayPeriod('zh-CN'), false)
})

test('locale 缺省 = 运行环境自己的区域（Intl 的默认）：不抛错、返回布尔', () => {
  assert.equal(typeof inferPrefer24HourTime(), 'boolean')
  assert.equal(inferPrefer24HourTime(undefined), inferPrefer24HourTime())
})
