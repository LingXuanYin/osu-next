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
 * 触发银色升级（S→SH、X→XH）的 mod。官方四个类都有 `AdjustRank`：HD 与 FL 各自实现（`ModHidden.cs:23-36`、
 * `ModFlashlight.cs:64-77`，逐字相同）；CO 与 FI 是 mania 的 `ModHidden` 子类（`ManiaModWithPlayfieldCover.cs:17`），
 * 没有覆写，继承的就是 HD 的那份。AccuracyChallenge、Muted、NoScope 等的 `AdjustRank` 恒等（`ModAccuracyChallenge.cs:91`），不在此列。
 * 22h 号票（2026-10-18 裁定）把这个集合收成一处；两个调用点（`App.svelte`、`LeaderboardPanel.svelte`）改接这里，
 * 归 22h-4（见 `.scratch/rebuild/issues/22h-visibility-mods.md` 补充裁定二）。在那之前，CO/FI 打出的 S/X 不会升银。
 */
export const SILVER_RANK_MODS: readonly string[] = ['HD', 'FL', 'CO', 'FI'];

/** 这局的 mods（acronym 列表）里是否含有触发银色的 mod。 */
export function hasSilverRankMod(mods: readonly string[]): boolean {
  return mods.some((acronym) => SILVER_RANK_MODS.includes(acronym));
}

/**
 * 银色升级的纯函数：`hasHiddenOrFlashlight` 为真时把 S/X 升级为 SH/XH，其余评级原样返回。
 * 调用方用 `hasSilverRankMod(mods)` 算出这个布尔值，不再各自写 `includes('HD') || includes('FL')`。
 * 签名与 22h-3 之前一致（只换了判定来源，不改语义）。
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
