// ScoreMultiplierCalculator：mod 分数倍率的通用注册引擎，逐字移植自
// osu.Game/Rulesets/Scoring/ScoreMultiplierCalculator.cs（pinned-b11b274d）。
//
// 官方用 C# 泛型 `typeof(TMod)` 做类型身份键；本仓库没有真实的 Mod 类层级（那是 22/23/24 号票
// MODS 区域的范围），这里改用官方 mod 自带的 acronym 字符串（"HR"/"DT"/... 全局唯一，是官方自己
// 用来在 UI/回放里标识 mod 的字段）做键——`Single`/`Combination` 按 acronym 注册，`calculateFor`
// 按 acronym 匹配，语义与官方逐条对应：
//   - 单个 mod 各自独立相乘；
//   - 组合倍率按*注册顺序*优先匹配（`combinationMultipliers` 是有序数组，不是集合），命中后把
//     涉及的 acronym 从"待处理"里移除，不会再被单独的 Single 倍率重复计算；
//   - 组合倍率只在 mods.length > 1 时才尝试匹配（官方同名判断）；
//   - 没有注册任何倍率的 acronym（"平表"的 mod，如 SuddenDeath/Autoplay 等）贡献隐式 ×1，
//     不需要显式注册 `single(acronym, 1)`。
//
// 11 号票 spec 2.4/§0 的接线点：本模块只提供"给定一批 mod 算出总分倍率"这个引擎与四模式各自的
// 具体倍率表（`modScoreMultiplier.ts`），`ScoreProcessor.setScoreMultiplier()` 消费计算结果——
// mod 的具体游玩行为（HR 改 CS、DT 变速等）不在本模块范围内，那是 MODS 区域接线点。

/**
 * 一个"看起来像 mod"的最小接口：acronym 身份 + 可选设置值 + 可选"是否全部保持默认配置"标记。
 * 未来 MODS 区域的真实 Mod 对象只需满足这个形状即可直接喂给本引擎，不需要改造引擎本身。
 */
export interface ModLike {
  readonly acronym: string;
  /** 设置项的当前值，键名对应官方 Bindable 属性名（camelCase）。未提供的设置按"未覆盖"处理，
   *  具体默认值由调用方决定——本模块不为任何 mod 发明默认值表。 */
  readonly settings?: Readonly<Record<string, number | boolean | string | null | undefined>>;
  /** 等价官方 `Mod.UsesDefaultConfiguration`：本实例的可配置项是否全部仍是默认值。
   *  未提供时按 `true` 处理（对应"直接构造一个不覆写任何设置的 mod 实例"这一最常见场景，
   *  与官方 `new SomeMod()` 的隐含含义一致）。 */
  readonly usesDefaultConfiguration?: boolean;
}

/** 等价官方 `IBeatmapDifficultyInfo`（应用 mod 之前的谱面难度四维）。 */
export interface ScoreMultiplierDifficulty {
  readonly circleSize: number;
  readonly approachRate: number;
  readonly overallDifficulty: number;
  readonly drainRate: number;
}

/** 等价官方 `ScoreInfo` 里与倍率计算相关的那一小撮字段（向后兼容场景用）。 */
export interface ScoreMultiplierScoreInfo {
  readonly totalScoreVersion?: number;
  readonly clientVersion?: string;
  /** 成绩完成时间，mania key-mod 倍率在 `clientVersion` 缺失时的兜底判据用它。 */
  readonly date?: Date;
}

/** 等价官方 `ScoreMultiplierContext`。 */
export interface ScoreMultiplierContext {
  readonly difficultyWithoutMods: ScoreMultiplierDifficulty;
  readonly score?: ScoreMultiplierScoreInfo | null;
}

type SingleMultiplierFn = (mod: ModLike) => number;
type CombinationMultiplierFn = (mods: readonly ModLike[]) => number;

interface CombinationEntry {
  readonly acronyms: readonly string[];
  readonly multiplier: CombinationMultiplierFn;
}

export class ScoreMultiplierCalculator {
  protected readonly context: ScoreMultiplierContext;

  private readonly combinationMultipliers: CombinationEntry[] = [];
  private readonly singleMultipliers = new Map<string, SingleMultiplierFn>();

  constructor(context: ScoreMultiplierContext) {
    this.context = context;
  }

  /** 等价官方 `Single<TMod>(double)`/`Single<TMod>(Func<TMod,double>)` 两个重载合并成一个。 */
  protected single(acronym: string, hasMultiplier: number | SingleMultiplierFn): void {
    this.singleMultipliers.set(acronym, typeof hasMultiplier === 'function' ? hasMultiplier : () => hasMultiplier);
  }

  /** 等价官方 `Combination<T1,T2>`：只在全部列出的 acronym 同时出现时生效，按注册顺序优先匹配。 */
  protected combination(acronyms: readonly string[], hasMultiplier: CombinationMultiplierFn): void {
    this.combinationMultipliers.push({ acronyms, multiplier: hasMultiplier });
  }

  /** 等价官方 `CalculateFor`。 */
  calculateFor(mods: readonly ModLike[]): number {
    const byAcronym = new Map<string, ModLike>();
    for (const m of mods) byAcronym.set(m.acronym, m);

    if (byAcronym.size === 0) return 1;

    const remaining = new Set(byAcronym.keys());
    let result = 1;

    if (byAcronym.size > 1) {
      for (const { acronyms, multiplier } of this.combinationMultipliers) {
        if (acronyms.every((a) => remaining.has(a))) {
          const instances = acronyms.map((a) => byAcronym.get(a)!);
          result *= multiplier(instances);
          for (const a of acronyms) remaining.delete(a);
        }
      }
    }

    for (const acronym of remaining) {
      const fn = this.singleMultipliers.get(acronym);
      if (fn) result *= fn(byAcronym.get(acronym)!);
    }

    return result;
  }
}
