// 难度详情区随 mod 实时更新——34 号票验收面 2。22 号票（核心 mod）尚未落地，本模块不等它：
// 只吃 `readonly string[]` acronym（与 `difficulty/registry.ts`/`difficulty/rateMods.ts` 的
// `mods` 参数同一个形状），不引入任何还不存在的 mod 类型系统。目前只认 HR/EZ（CS/AR/OD/HP 标量
// 调整）与 DT/NC/HT/DC（`rateMods.ts` 的 `clockRateForMods`）——这四组是官方 `IApplicableToDifficulty`
// 全仓唯一改写 `BeatmapDifficulty` 的组合（`ModDifficultyAdjust` 除外，那是 24 号票的自定义面板，
// 本模块不猜它的参数形状）。HR 与 EZ 官方互斥（`ModHardRock.IncompatibleMods`/`ModEasy.IncompatibleMods`
// 都互相排斥），两个 acronym 同时出现时本模块以 HR 优先，不报错——选歌页的 mod 复选框在 22 号票落地
// 前是本票临时搭的最小 UI，不代表真的允许同时打开两个互斥 mod。
//
// 星级不在本模块重算：`getDifficultyCalculator(mode).calculate(beatmap, mods)` 目前只吃 mods 影响
// `clockRate`（12 号票范围边界，见 `rateMods.ts` 头注释——HR/EZ 的 CS/AR/OD/HP 标量变换"不在 12 号票
// 范围内"），HR/EZ 对星级本身的影响需要重新解析并变换整份 `Beatmap`（22 号票落地后的范围），本模块
// 只负责"详情区显示的 CS/AR/OD/HP 数字"这一层，不冒充星级也跟着变了。
//
// 公式来源（`$OW_REF_ROOT/osu`，`pinned-b11b274d`）：
//   - `osu.Game/Rulesets/Mods/ModHardRock.cs` / `ModEasy.cs`（基础标量：HR 只动 HP*1.4 封顶 10；
//     EZ 动 CS/AR/HP*0.5）
//   - `osu.Game.Rulesets.{Osu,Catch}/Mods/*ModHardRock.cs`/`*ModEasy.cs`（osu!/catch 额外动 OD、
//     CS 用专属 1.3 倍率）
//   - `osu.Game.Rulesets.Taiko/Mods/*`（taiko 额外动 OD，不动 CS/AR——taiko UI 本来就不展示这两项）
//   - `osu.Game.Rulesets.Mania/Mods/*`（mania 的 HR/EZ **不**通过 `IApplicableToDifficulty` 改 OD，
//     而是直接乘"命中窗口时长"这个更下游的量，见 `applyManiaOd` 的文档）
//   - `osu.Game.Rulesets.{Osu,Catch,Taiko}Ruleset.GetAdjustedDisplayDifficulty`（AR/OD 的"有效值"
//     还要叠加变速 mod 对 preempt/命中窗口的影响：先转到 ms 维度、除以 clockRate、再转换回难度值——
//     直接把 AR/OD 数值乘 rate 是错的，见下面 `applyRateToApproachRate`/`applyRateToHitWindowDifficulty`
//     的文档）
//   - `osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs`（`DifficultyRange`/`InverseDifficultyRange`
//     互为反函数，本模块 `linearDifficultyRange`/`inverseLinearDifficultyRange` 是它们的直接移植）

import type { RulesetId } from '../beatmap/types.ts'
import { clockRateForMods } from '../difficulty/rateMods.ts'

export interface DifficultyStats {
  cs: number
  ar: number
  od: number
  hp: number
}

function hasAcronym(mods: readonly string[], acronym: string): boolean {
  return mods.includes(acronym)
}

/**
 * 官方 `IBeatmapDifficultyInfo.DifficultyRange(value, min, mid, max)`：以 5 为中点的分段线性映射，
 * `min`/`mid`/`max` 分别是难度 0/5/10 时的值（按**声明位置**而非数值大小排序，见 `difficultyRanges.ts`
 * 里同一份公式的移植对这一点的详细注释——本模块独立移植一份而不是 import 那个文件，因为那个文件属于
 * `src/difficulty/`，本票不允许跨越那条文件所有权边界，即使只是读一个纯函数）。
 */
function linearDifficultyRange(value: number, min: number, mid: number, max: number): number {
  if (value > 5) return mid + (max - mid) * ((value - 5) / 5)
  if (value < 5) return mid + (mid - min) * ((value - 5) / 5)
  return mid
}

/** 官方 `IBeatmapDifficultyInfo.InverseDifficultyRange`：上面那个函数的反函数。 */
function inverseLinearDifficultyRange(mappedValue: number, min: number, mid: number, max: number): number {
  const sameSign = Math.sign(mappedValue - mid) === Math.sign(max - mid)
  return sameSign ? ((mappedValue - mid) / (max - mid)) * 5 + 5 : ((mappedValue - mid) / (mid - min)) * 5 + 5
}

const PREEMPT_MIN = 450
const PREEMPT_MID = 1200
const PREEMPT_MAX = 1800

/** osu!/catch 共用——两个模式的 `HitObject.PREEMPT_{MIN,MID,MAX}` 数值完全相同
 *  （`CatchHitObject.cs`/`OsuHitObject`，见头注释引用）。 */
function applyRateToApproachRate(ar: number, clockRate: number): number {
  const preemptMs = linearDifficultyRange(ar, PREEMPT_MAX, PREEMPT_MID, PREEMPT_MIN) / clockRate
  return inverseLinearDifficultyRange(preemptMs, PREEMPT_MAX, PREEMPT_MID, PREEMPT_MIN)
}

/** great 判定窗（未 floor、未减 0.5 的原始线性值——`odToHitWindows`/`OsuHitWindows.SetDifficulty`
 *  那个 floor-0.5 是**渲染成毫秒整数供玩家读**的版本，官方 `GetAdjustedDisplayDifficulty` 显式
 *  说明这里必须用变速前的原始线性值再除以 rate，floor 要放在最后，否则两次舍入顺序错了会跟官方
 *  显示的 AR/OD 数字不一致——`applyRateToHitWindowDifficulty` 之后如果要再转成"多少毫秒"展示，
 *  才是 floor-0.5 的时机，本模块目前只展示难度值本身，不需要走到那一步）。 */
// ⚠️ **catch 不在这张表里，是刻意的**：官方 `CatchHitObject.CreateHitWindows() => HitWindows.Empty`
// ——catch 是纯位置判定，**根本没有时间判定窗**。相应地 `CatchRuleset.GetAdjustedDisplayDifficulty`
// 只对 AR 做变速换算、从不碰 OD，`GetBeatmapAttributesForDisplay` 产出的属性只有 CS / AR / HP，
// **没有 OD 这一项**。
// 此前这里给 catch 填了与 osu! 相同的 [80,50,20] 并让 OD 走同一条变速换算，等于**凭空造了一个
// 官方不存在的数字**给玩家看（选 catch 难度 + 开 DT/HR 时选歌页会显示一个编出来的 OD）。
const GREAT_WINDOW_RANGE_BY_MODE: Partial<Record<RulesetId, readonly [number, number, number]>> = {
  osu: [80, 50, 20],
  taiko: [50, 35, 20],
}

/** 该模式在选歌页到底展不展示 OD——官方 `GetBeatmapAttributesForDisplay` 里 catch 没有 OD 项。 */
export function modeShowsOverallDifficulty(mode: RulesetId): boolean {
  return mode !== 'catch'
}

function applyRateToHitWindowDifficulty(od: number, clockRate: number, mode: RulesetId): number {
  const range = GREAT_WINDOW_RANGE_BY_MODE[mode]
  if (!range) return od
  const [min, mid, max] = range
  const windowMs = linearDifficultyRange(od, min, mid, max) / clockRate
  return inverseLinearDifficultyRange(windowMs, min, mid, max)
}

/** mania 的 perfect 判定窗范围，`ManiaHitWindows.PERFECT_WINDOW_RANGE`。 */
const MANIA_PERFECT_WINDOW_RANGE: readonly [number, number, number] = [22.4, 19.4, 13.9]

/** `ManiaModHardRock/ModEasy.HIT_WINDOW_DIFFICULTY_MULTIPLIER`：mania 的 HR/EZ 直接乘窗口时长
 *  （不是乘 OD 本身），是全仓四个模式里唯一一个"标量作用在时长维度、不作用在难度值维度"的特例——
 *  官方源码原话："because the duration of hit window durations as a function of OD is not a linear
 *  function, this means that multiplying the OD is not the same thing as multiplying the hit window
 *  duration". mania 不随变速 mod 缩放判定窗（`ManiaHitWindows.SpeedMultiplier` 官方就是固定 1），
 *  所以这里没有 `applyRateToHitWindowDifficulty` 的等价物。 */
function applyManiaOd(od: number, mods: readonly string[]): number {
  const perfectWindow = linearDifficultyRange(od, ...MANIA_PERFECT_WINDOW_RANGE)
  const adjusted = hasAcronym(mods, 'HR')
    ? perfectWindow / 1.4
    : hasAcronym(mods, 'EZ')
      ? perfectWindow / (1 / 1.4)
      : perfectWindow
  return inverseLinearDifficultyRange(adjusted, ...MANIA_PERFECT_WINDOW_RANGE)
}

/**
 * HR/EZ 的基础标量变换——官方 `Ruleset.GetAdjustedDisplayDifficulty` 里"modAdjustedDifficulty"这一层，
 * 还没叠加变速 mod 的 preempt/命中窗效果。CS 与 HP 全部在这一层定案（两者都不随变速 mod 变化，
 * 官方任何一个 ruleset override 都没有再动过它们）；AR/OD 在 osu!/catch/taiko 上还需要再过一遍
 * `applyRateTo*`，在 mania 上 OD 走 `applyManiaOd`、AR 官方本来就不展示（mania 没有近似圈机制）。
 */
function applyHrEzScalars(mode: RulesetId, stats: DifficultyStats, mods: readonly string[]): DifficultyStats {
  const { cs, ar, od, hp } = stats
  if (hasAcronym(mods, 'HR')) {
    const hpAdjusted = Math.min(hp * 1.4, 10)
    if (mode === 'osu' || mode === 'catch') {
      return { cs: Math.min(cs * 1.3, 10), ar: Math.min(ar * 1.4, 10), od: Math.min(od * 1.4, 10), hp: hpAdjusted }
    }
    if (mode === 'taiko') {
      return { cs, ar, od: Math.min(od * 1.4, 10), hp: hpAdjusted }
    }
    // mania：OD 走 applyManiaOd（在 applyDifficultyMods 里叠加），这里只落地 HP；CS 是键数，
    // HR/EZ 不改（官方 mania CS 显示的是 `GetColumnCount`，与转谱 mod 相关，本票不实现转谱）。
    return { cs, ar, od, hp: hpAdjusted }
  }
  if (hasAcronym(mods, 'EZ')) {
    const csAdjusted = mode === 'mania' ? cs : cs * 0.5
    const hpAdjusted = hp * 0.5
    if (mode === 'osu' || mode === 'catch' || mode === 'taiko') {
      return { cs: csAdjusted, ar: ar * 0.5, od: od * 0.5, hp: hpAdjusted }
    }
    return { cs, ar, od, hp: hpAdjusted }
  }
  return stats
}

/**
 * 主入口：给定原始 CS/AR/OD/HP + 所选 mod 列表，算出选歌页详情区应该显示的"有效值"。
 * 顺序固定为「HR/EZ 标量 → 变速对 AR/OD 的换算」，与官方
 * `effectiveDifficulty = GetAdjustedDisplayDifficulty(...)`（内部先 `base.GetAdjustedDisplayDifficulty`
 * 应用 `IApplicableToDifficulty`，再叠加变速）一致。
 */
export function applyDifficultyMods(mode: RulesetId, stats: DifficultyStats, mods: readonly string[] = []): DifficultyStats {
  const afterHrEz = applyHrEzScalars(mode, stats, mods)
  const clockRate = clockRateForMods(mods)

  if (mode === 'mania') {
    return { ...afterHrEz, od: applyManiaOd(afterHrEz.od, mods) }
  }

  const ar = mode === 'osu' || mode === 'catch' ? applyRateToApproachRate(afterHrEz.ar, clockRate) : afterHrEz.ar
  const od = applyRateToHitWindowDifficulty(afterHrEz.od, clockRate, mode)
  return { ...afterHrEz, ar, od }
}
