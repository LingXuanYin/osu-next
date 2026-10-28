// 结算页评级呈现：失败闩锁 F + HD/FL 银色升级（票 31，spec 2.9 / Q31；46g 裁定补记 2026-10-28）。
//
// `ScoreRank` 本身（`src/scoring/rank.ts`）只是纯枚举 + `adjustRankForSilverMods` 这一个纯函数——
// 银色判定要不要生效，取决于调用方是否知道"这局开没开 HD/FL"，而 `ModeRulesetScoreState`
// 目前完全不携带 mods 信息（22 号票"核心 mod"还没落地，见本票报告的 wiringForLeader）。
// 这里把"给定 rank + hasFailed + hasHiddenOrFlashlight 求最终显示文本"收成一个纯函数，
// 一旦调用方能喂真实的 hasHiddenOrFlashlight，显示就会自动跟着对，不需要再改这个模块。
//
// 显示文本照官方 `DrawableRank.GetRankLetter`（`osu.Game/Online/Leaderboards/DrawableRank.cs:70-84`）：
// X 与 XH 显示 "SS"，S 与 SH 显示 "S"。银色只换颜色（同文件 `:93-95` 的银色渐变），字母不变，
// 所以银色不能从文本认出来：圈心字母与排行榜行各带一个 `data-rank`（枚举名，见 `scoreRankName`），颜色走 `--rank-xh` / `--rank-sh`。
// D/C/B/A 原样，失败恒为 "F" 且不再看 rank 本身（`hasFailed` 是结算呈现层的职责，不是 `ScoreProcessor` 自己的评级）。

import { ScoreRank, adjustRankForSilverMods } from '../scoring/rank.ts'

/**
 * 评级字母的字距，字号比例（46e，DEBTS D271）：官方 `osu.Game/Screens/Ranking/Expanded/Accuracy/RankText.cs` 的
 * `Spacing = new Vector2(-15, 0)`（`:49`）配字号 76（`:51`），换算成 −15/76 em。
 * 注意：本仓格宽取的是 `0` 的前进宽（`FixedWidthText.svelte` 头注释），不是官方的 `m`，压字的观感要在第二阶段的 SS 截图里看。
 */
export const RANK_LETTER_SPACING_EM = -15 / 76

export interface RankDisplay {
  /** 展示文本。 */
  readonly text: string
  /** 是否应该套银色视觉（HD/FL 升级得到的 XH/SH）。 */
  readonly silver: boolean
  /** 对应 `design/_tokens.css` / `src/app.css` 里已存在的 `--rank-*` 变量名，直接拿去做
   *  `style:color`——这批变量在两份 tokens 文件里已经存在（`--rank-f` … `--rank-xh`），
   *  本模块只读取，不新增。 */
  readonly cssVar: string
}

/**
 * 评级的展示字母，全仓只这一份（46g 裁定 4）：圈心字母、评级徽章、结算文本都经它。
 * 照官方 `DrawableRank.GetRankLetter`（`DrawableRank.cs:70-84`）：X、XH 显示 SS，S、SH 显示 S（46g 裁定补记，2026-10-28）。
 * F 与未知值落到 F。
 */
export function rankLetter(rank: ScoreRank): string {
  switch (rank) {
    case ScoreRank.X:
    case ScoreRank.XH:
      return 'SS'
    case ScoreRank.S:
    case ScoreRank.SH:
      return 'S'
    case ScoreRank.A:
      return 'A'
    case ScoreRank.B:
      return 'B'
    case ScoreRank.C:
      return 'C'
    case ScoreRank.D:
      return 'D'
    default:
      // ScoreRank.F 本身（-1）或任何未来新增值：结算页不应该走到这里（`getRank()`/`rankFromScore` 从不产出 F），保险落回 F。
      return 'F'
  }
}

/**
 * 评级的枚举名（`ScoreRank` 的键，如 `SH`），给 `data-rank` 用：银色的字母和普通 S/X 一样，只能靠它和颜色认出来（46g 裁定补记）。
 * 未知值落到 `F`，与 `rankLetter` 一致。
 */
export function scoreRankName(rank: ScoreRank): string {
  return (Object.keys(ScoreRank) as (keyof typeof ScoreRank)[]).find((k) => ScoreRank[k] === rank) ?? 'F'
}

/**
 * 给定"非失败态下的评级"（通常来自 `ScoreProcessor.getRank()`）、是否失败、是否开了 HD/FL，
 * 算出结算页应该显示的文本与颜色变量名。
 *
 * `hasFailed` 优先级最高——一旦失败，无条件显示 F，不再看 rank/mods（spec 2.9：
 * "评级字母整体显示为 F，不再叠加独立的 FAILED 角标"）。
 */
export function computeRankDisplay(rank: ScoreRank, hasFailed: boolean, hasHiddenOrFlashlight: boolean): RankDisplay {
  if (hasFailed) return { text: rankLetter(ScoreRank.F), silver: false, cssVar: '--rank-f' }

  const adjusted = adjustRankForSilverMods(rank, hasHiddenOrFlashlight)
  return {
    text: rankLetter(adjusted),
    silver: adjusted === ScoreRank.XH || adjusted === ScoreRank.SH,
    cssVar: rankCssVar(adjusted),
  }
}

/** 评级的颜色变量（`--rank-*`，名字见 `RankDisplay.cssVar`）。 */
function rankCssVar(rank: ScoreRank): string {
  switch (rank) {
    case ScoreRank.X:
      return '--rank-x'
    case ScoreRank.XH:
      return '--rank-xh'
    case ScoreRank.S:
      return '--rank-s'
    case ScoreRank.SH:
      return '--rank-sh'
    case ScoreRank.A:
      return '--rank-a'
    case ScoreRank.B:
      return '--rank-b'
    case ScoreRank.C:
      return '--rank-c'
    case ScoreRank.D:
      return '--rank-d'
    default:
      return '--rank-f'
  }
}
