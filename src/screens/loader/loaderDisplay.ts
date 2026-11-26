// 16b S1：游玩前过渡屏的展示项（纯函数）。只做官方 BeatmapMetadataDisplay 有的几项：标题、艺术家、难度名、Source、Mapper、星级。
//
// 官方出处（`pinned-b11b274d`，`osu.Game/Screens/Play/BeatmapMetadataDisplay.cs`）：
//   - `:101-236` 展示内容：logo 占位、标题、艺术家、300×60 缩略图、难度名、星级、Source、Mapper、mod 图标。
//   - `:118` 标题 `new RomanisableString(metadata.TitleUnicode, metadata.Title)`；`:126` 艺术家同理。
//     框架 `osu.Framework/Localisation/RomanisableString.cs:46-52`：`GetPreferred(preferUnicode)`——缺一项用另一项，
//     两项都有时按偏好。框架 `FrameworkConfigManager.cs:45`：`ShowUnicode` 默认 false，所以默认显示 `Title`（罗马字）。
//   - `:188` 难度名；`:221` Source；`:226` Mapper；`:278` 空字符串显示 `-`（`MetadataLineInfo`）。
//   - 星级跟随 mods：`osu.Game/Beatmaps/BeatmapDifficultyCache.cs:62-65,126-137`（`GetBindableDifficulty`），
//     S2 用 `StarRatingFollower`（`src/screens/songSelectStarRating.ts:84`）算好再传进来。
//
// 复用的现有导出：`formatStarRating`（`src/screens/songSelectStarRating.ts:324`）。

import { pickRomanisable } from '../../i18n/romanisable.ts'
import { formatStarRating } from '../songSelectStarRating.ts'

export interface LoaderDisplayInput {
  /** 罗马字标题（`Title`）。 */
  title: string
  /** 原文标题（`TitleUnicode`），可缺。 */
  titleUnicode?: string
  artist: string
  artistUnicode?: string
  difficultyName: string
  source: string
  mapper: string
  /** 已经算好的星级（S1 不做异步计算，见上）。 */
  stars: number
  /** 官方 `ShowUnicode` 偏好。缺省 false（罗马字优先，与官方默认一致）。 */
  preferOriginal?: boolean
}

export interface LoaderDisplay {
  title: string
  artist: string
  difficultyName: string
  source: string
  mapper: string
  stars: string
}

// 官方 `RomanisableString.GetPreferred` 的移植搬到了 `src/i18n/romanisable.ts`（33 段 A：全仓谱面元数据显示共用一个出处）；这里转出口，原有的导入路径不变。
export { pickRomanisable }

/** `BeatmapMetadataDisplay.cs:278`：`string.IsNullOrEmpty(text) ? "-" : text`。 */
function dashIfEmpty(text: string): string {
  return text === '' ? '-' : text
}

export function buildLoaderDisplay(input: LoaderDisplayInput): LoaderDisplay {
  const preferOriginal = input.preferOriginal === true

  return {
    title: pickRomanisable(input.title, input.titleUnicode, preferOriginal),
    artist: pickRomanisable(input.artist, input.artistUnicode, preferOriginal),
    difficultyName: input.difficultyName,
    source: dashIfEmpty(input.source),
    mapper: dashIfEmpty(input.mapper),
    stars: formatStarRating(input.stars),
  }
}
