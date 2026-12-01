// 选歌页「按获得评级」分组（官方 `GroupMode.RankAchieved`）的组定义与组标题配色。
//
// 官方（`pinned-b11b274d`）：
//   · `osu.Game/Screens/Select/BeatmapCarousel.cs:1208` `RankDisplayGroupDefinition(rank) : GroupDefinition(-(int)rank, rank.GetLocalisableDescription())`：
//     order = 评级枚举值取负（XH 最前，D 为 0，F = -1 取负后为 +1，排在 D 后面）；
//   · `BeatmapCarouselFilterGrouping.cs:469-475` 没有成绩的难度进 `GroupDefinition(int.MaxValue, Unplayed)`，垫底；
//   · `PanelGroupRankDisplay.cs:142-192` 组标题是专用面板：边框与发光取该评级的颜色，底色 = 它 Darken(1f)；标题字 SH / XH / X / S / F 取评级的字母色
//     （`DrawableRank.GetRankLetterColour`），其余白色；折角图标 F 用 Content1，其余 Background5。
// 本仓的对应：**结构照官方，颜色不照官方**。评级色取 `app.css` 的 `--rank-*`（本仓自选的色值，与结算页、排行榜、评级小牌同一份，全站一致；不引入官方的 hex，版权规则见 CLAUDE.md），
// 字母色取 `--rank-letter-*`（`rankBadgeStyle.ts`）。官方 SH / XH 与 X / S 的标题字是纵向渐变（银、金），这里取渐变的上端令牌，单色。
// 写进组标题已有的 `--ss-group-*` 变量（按难度分组的星级配色走同一条路，`songSelectStarColour.ts` 的 `groupStarPalette`）。

import { t } from '../i18n/index.ts'
import { SongSelectStrings } from '../i18n/strings/songSelect.ts'
import { ScoreRank } from '../scoring/rank.ts'
import { rankLetter, scoreRankName } from './resultsRank.ts'

/** 「Unplayed」组的身份键与 order（官方 `int.MaxValue`）。 */
export const RANK_UNPLAYED_KEY = 'rank:unplayed'
export const RANK_UNPLAYED_ORDER = Number.MAX_SAFE_INTEGER

const KEY_PREFIX = 'rank:'

/** 评级组的身份：与界面语言无关（`rank:XH`、`rank:A`…）。 */
export function rankGroupKey(rank: ScoreRank): string {
  return KEY_PREFIX + scoreRankName(rank)
}

/** 组身份键 → 评级；不是评级组（含 Unplayed）返回 null。 */
export function rankFromGroupKey(key: string): ScoreRank | null {
  if (!key.startsWith(KEY_PREFIX)) return null
  const name = key.slice(KEY_PREFIX.length)
  return Object.hasOwn(ScoreRank, name) ? ScoreRank[name as keyof typeof ScoreRank] : null
}

/** 官方 `-(int)rank`（`BeatmapCarousel.cs:1208`）。 */
export function rankGroupOrder(rank: ScoreRank): number {
  return -rank
}

/** 组标题：字母与评级小牌同一份（`rankLetter`：X、XH 都是 SS），银色两档加前缀以示区分。 */
export function rankGroupTitle(rank: ScoreRank): string {
  if (rank === ScoreRank.XH) return t(SongSelectStrings.groupRankSilverSs)
  if (rank === ScoreRank.SH) return t(SongSelectStrings.groupRankSilverS)
  return rankLetter(rank)
}

const RANK_COLOUR: Readonly<Record<keyof typeof ScoreRank, string>> = {
  XH: '--rank-xh',
  X: '--rank-x',
  SH: '--rank-sh',
  S: '--rank-s',
  A: '--rank-a',
  B: '--rank-b',
  C: '--rank-c',
  D: '--rank-d',
  F: '--rank-f',
}

/** 与 `groupStarPalette` 同形（`songSelectStarColour.ts`）：写进 `--ss-group-colour` / `-surface` / `-icon` / `-title`。 */
export interface GroupRankPalette {
  readonly colour: string
  readonly surface: string
  readonly icon: string
  readonly title: string
}

export function groupRankPalette(rank: ScoreRank): GroupRankPalette {
  const colour = `var(${RANK_COLOUR[scoreRankName(rank) as keyof typeof ScoreRank]})`
  let title = 'var(--ov-content1)'
  if (rank === ScoreRank.XH || rank === ScoreRank.SH) title = 'var(--rank-letter-silver-top)'
  else if (rank === ScoreRank.X || rank === ScoreRank.S) title = 'var(--rank-letter-gold-top)'
  else if (rank === ScoreRank.F) title = 'var(--rank-letter-f)'
  return {
    colour,
    surface: `color-mix(in srgb, ${colour} 50%, black)`,
    icon: rank === ScoreRank.F ? 'var(--ov-content1)' : 'var(--ov-background5)',
    title,
  }
}
