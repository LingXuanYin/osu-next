// 43v：评级小牌（`DrawableRank.svelte`）的字母色、描边色与可读名称——小牌的组件与对比度单测（`rankBadgeContrast.test.mts`）共用这一份映射，
// 免得两边各写一遍 switch。颜色本身在 `src/app.css` 的令牌里（`--rank-letter-*`、`--rank-edge-*`），这里只回答「这一档用哪几个令牌」。
//
// 字母色照官方 `DrawableRank.cs:89-117`：X、S 金色竖直渐变；XH、SH 白到银蓝竖直渐变；A、B、C、D 纯色；F 是官方的默认色。
// 描边是 43v 加的（官方没有）：理由与量法见 `rankBadgeContrast.test.mts` 头注释与 `app.css` 的 `--rank-edge-*`。

import { t } from '../i18n/index.ts'
import { ScoresStrings } from '../i18n/strings/scores.ts'
import { ScoreRank } from '../scoring/rank.ts'
import { rankLetter } from '../screens/resultsRank.ts'

export interface RankBadgeStyle {
  /** 字母竖直渐变的令牌名，从上到下；纯色的档只有一个。 */
  readonly letterTokens: readonly [string] | readonly [string, string]
  /** 字母外面那圈实心描边的令牌名。 */
  readonly edgeToken: string
}

export function rankBadgeStyle(rank: ScoreRank): RankBadgeStyle {
  switch (rank) {
    case ScoreRank.X:
      return { letterTokens: ['--rank-letter-gold-top', '--rank-letter-gold-bottom'], edgeToken: '--rank-edge-x' }
    case ScoreRank.S:
      return { letterTokens: ['--rank-letter-gold-top', '--rank-letter-gold-bottom'], edgeToken: '--rank-edge-s' }
    case ScoreRank.XH:
      return { letterTokens: ['--rank-letter-silver-top', '--rank-letter-silver-bottom'], edgeToken: '--rank-edge-xh' }
    case ScoreRank.SH:
      return { letterTokens: ['--rank-letter-silver-top', '--rank-letter-silver-bottom'], edgeToken: '--rank-edge-sh' }
    case ScoreRank.A:
      return { letterTokens: ['--rank-letter-a'], edgeToken: '--rank-edge-a' }
    case ScoreRank.B:
      return { letterTokens: ['--rank-letter-b'], edgeToken: '--rank-edge-b' }
    case ScoreRank.C:
      return { letterTokens: ['--rank-letter-c'], edgeToken: '--rank-edge-c' }
    case ScoreRank.D:
      return { letterTokens: ['--rank-letter-d'], edgeToken: '--rank-edge-d' }
    default:
      return { letterTokens: ['--rank-letter-f'], edgeToken: '--rank-edge-f' }
  }
}

/**
 * 描边宽度，单位 cqh（小牌自己高度的百分比，与 `DrawableRank.svelte` 里字号等尺寸同一个换算）：官方 64 × 32 排版里的 2.5 单位 = 2.5 ÷ 32。
 * 最小的小牌是结算页的 28 × 14，这个宽度在上面是 1.09 px（单测钉着 ≥ 1 px）。
 */
export const RANK_EDGE_CQH = (2.5 / 32) * 100

/** 小牌的可读名称：评级 + 字母；银色（XH、SH）字母与普通的一样，只靠颜色区分，所以名称里写出来。 */
export function rankAriaLabel(rank: ScoreRank): string {
  const silver = rank === ScoreRank.XH || rank === ScoreRank.SH
  return t(silver ? ScoresStrings.rankAriaSilver : ScoresStrings.rankAria, { letter: rankLetter(rank) })
}
