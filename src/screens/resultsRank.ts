// 结算页评级呈现：失败闩锁 F + HD/FL 银色升级（票 31，spec 2.9 / Q31）。
//
// `ScoreRank` 本身（`src/scoring/rank.ts`）只是纯枚举 + `adjustRankForSilverMods` 这一个纯函数——
// 银色判定要不要生效，取决于调用方是否知道"这局开没开 HD/FL"，而 `ModeRulesetScoreState`
// 目前完全不携带 mods 信息（22 号票"核心 mod"还没落地，见本票报告的 wiringForLeader）。
// 这里把"给定 rank + hasFailed + hasHiddenOrFlashlight 求最终显示文本"收成一个纯函数，
// 一旦调用方能喂真实的 hasHiddenOrFlashlight，显示就会自动跟着对，不需要再改这个模块。
//
// 显示文本按票面原话字面读法：非银色 X/S 显示成 "SS"/"S"（沿用归档已冻结的
// `results-rank` 断言 `toHaveText('SS')`，见 `tests/gameplay-osu-tracer.spec.ts`），银色 XH/SH
// **直接显示成 "XH"/"SH" 两个字母**（票面原文"SS/S 显示成银色 XH/SH"最直白的读法：文本本身换成
// XH/SH，再叠加银色视觉）。D/C/B/A 原样，失败恒为 "F" 且不再看 rank 本身（`hasFailed` 是结算
// 呈现层的职责，不是 `ScoreProcessor` 自己的评级，见 `src/scoring/rank.ts` 与归档
// `Results.svelte` 头注释）。
//
// **另一种读法**（未采用，记在这里供复核）：官方游戏内 SS/S 图标开 HD/FL 时只换配色（金→银），
// 文字本身仍是 "SS"/"S"（对应官方 API `grade` 字段 ssh/sh 只是内部枚举名，UI 不显示这两个字母）。
// 若后续验收认定这个读法更贴近官方，只需要把下面两个 case 的 text 从 'XH'/'SH' 改回 'SS'/'S'，
// 不影响其余逻辑。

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
 * X/S 显示成 SS/S；银色的 XH/SH 照 Q31 字面写成两个字母（银色视觉由调用方另加，读法待所有者答复）。
 * F 与未知值落到 F。
 */
export function rankLetter(rank: ScoreRank): string {
  switch (rank) {
    case ScoreRank.X:
      return 'SS'
    case ScoreRank.XH:
      return 'XH'
    case ScoreRank.S:
      return 'S'
    case ScoreRank.SH:
      return 'SH'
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
