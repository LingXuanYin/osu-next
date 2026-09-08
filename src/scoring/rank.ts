// 评级枚举与 mod 银色升级钩子。移植自 osu.Game/Scoring/ScoreRank.cs 与
// osu.Game/Rulesets/Mods/IApplicableToScoreProcessor.cs 的 AdjustRank（pinned-b11b274d）。
//
// F（失败）是结算页呈现层的职责（见 spec 2.9），本模块只提供"给定准确率/判定统计算出非失败态
// 评级"的纯函数，以及"给定 mods 把 S/X 升级成 SH/XH"的银色钩子——两者组合起来才是完整的
// computeRank，闩锁语义（一旦 F 就不再被后续前进方向的判定改写）留给调用方（结算页/HealthProcessor
// 的消费方）处理，因为那是"当前状态"而不是"给定输入求值"的纯函数。

export const ScoreRank = {
  F: -1,
  D: 0,
  C: 1,
  B: 2,
  A: 3,
  S: 4,
  SH: 5,
  X: 6,
  XH: 7,
} as const;

export type ScoreRank = (typeof ScoreRank)[keyof typeof ScoreRank];

/**
 * Hidden / Flashlight 把 S/X 升级为银色版本 SH/XH，其余 mod（Muted/NoScope/
 * AccuracyChallenge 等视野干扰类）原样返回——移植自官方三份 `AdjustRank` 实现
 * （ModHidden/ModFlashlight 相同逻辑，ModMuted/ModNoScope/ModAccuracyChallenge 恒等）。
 * 只需要知道"这局是否开了 HD 或 FL"，不需要认识其它 mod。
 */
export function adjustRankForSilverMods(rank: ScoreRank, hasHiddenOrFlashlight: boolean): ScoreRank {
  if (!hasHiddenOrFlashlight) return rank;
  switch (rank) {
    case ScoreRank.X:
      return ScoreRank.XH;
    case ScoreRank.S:
      return ScoreRank.SH;
    default:
      return rank;
  }
}
