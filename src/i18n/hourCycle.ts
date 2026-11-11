// 33 段 A：「强制 24 小时制」开关的初值（spec 故事 331）。
//
// 官方（`osu.Game/Configuration/OsuConfigManager.cs:138`）：
//   SetDefault(OsuSetting.Prefer24HourTime, !CultureInfoHelper.SystemCulture.DateTimeFormat.ShortTimePattern.Contains(@"tt"))
// 即「系统区域的短时间格式里没有 am/pm 记号（`tt`）⇒ 默认 24 小时制」。
//
// Web 端的等价取法：浏览器没有 .NET 那样的 pattern 字符串，改用 `Intl.DateTimeFormat(locale, { hour: 'numeric' })` 把一个下午三点
// 格式化成 parts，看有没有 `dayPeriod` 部分——只有 12 小时制的区域才会带上上下午记号（`en-US` 的 `3 PM`、`ko-KR` 的 `PM 3시`），
// `en-GB` / `de-DE` / `zh-CN` / `ja-JP` 的输出里没有。`locale` 缺省时就是 `Intl` 的默认区域（浏览器的界面区域；Playwright 的 `locale` 选项改的也是它）。

/** 下午三点：保证 12 小时制的区域一定有上下午记号（上午十点之类也行，选下午是为了不碰「12 点」的特例）。 */
const PROBE = new Date(2026, 0, 1, 15, 0, 0)

export function inferPrefer24HourTime(locale?: string | readonly string[]): boolean {
  const parts = new Intl.DateTimeFormat(locale as string | string[] | undefined, { hour: 'numeric' }).formatToParts(PROBE)
  return !parts.some((part) => part.type === 'dayPeriod')
}
