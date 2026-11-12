// 43f：选歌页搜索框底部「匹配数」状态行的文案。
//
// 官方：`osu.Game/Localisation/SongSelectStrings.cs:275`
//   `MatchesCount(int quantity)` = `{0:#,0} match|{0:#,0} matches`
// 数字部分的 .NET 格式串 `#,0` = 整数、千分位分组、无小数；`|` 之间是英文的单复数两条。
// 中文没有单复数，只留一条（33 段 B：en 单复数分开，两条 `SongSelectStrings.matchesOne` / `matchesMany`；zh / ja / ko 两条是同一句）；千分位用固定的 `en-US`（逗号），不跟随运行环境的区域设置，
// 这样同一个数在任何机器上渲染出同一串字（也便于 spec 逐字比对）。
//
// 数的来源（官方 `SongSelect.cs:896` ← `BeatmapCarousel.cs:64`）：通过全部筛选后的**难度**个数，
// 不是谱面集个数；调用方传 `SongSelect.svelte` 的 `sortedRows.length`。

import { t } from '../i18n/index.ts'
import { SongSelectStrings } from '../i18n/strings/songSelect.ts'

export function formatMatchCount(count: number): string {
  const shown = Math.max(0, Math.trunc(count))
  return t(shown === 1 ? SongSelectStrings.matchesOne : SongSelectStrings.matchesMany, { count: shown.toLocaleString('en-US') })
}
