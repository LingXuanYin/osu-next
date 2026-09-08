// 难度计算 skill 框架的模式无关基类，逐字对照 ppy/osu 的
// osu.Game/Rulesets/Difficulty/Skills/{Skill,StrainSkill,StrainDecaySkill,HarmonicSkill,
// VariableLengthStrainSkill}.cs（`git show pinned-b11b274d:<path>` 只读核对）。
//
// 本票（12 号，osu!）是第一个消费者，但这几个类本身不含任何模式专属逻辑——官方也是四个模式共享
// 同一份基类——所以整个 `src/difficulty/` 目录下建成模式无关的公共层，13 号票（taiko/catch/mania）
// 应当直接复用，不要各自重新移植。
//
// C# 版本用具体的 `DifficultyHitObject` 类 + 显式向下转型（`(OsuDifficultyHitObject)current.Previous(0)`）
// 表达"跨模式共享导航、模式内消费专属字段"；这里用 TypeScript 泛型 `T extends MinimalDifficultyHitObject`
// 表达同一件事——各模式的具体 DifficultyHitObject 类型作为类型参数传入，调用方拿到的 `previous()`/
// `next()` 已经是具体类型，不需要 C# 那种运行时转型。

export interface MinimalDifficultyHitObject {
  readonly index: number
  readonly startTime: number
  previous(skipCount?: number): MinimalDifficultyHitObject | null
  next(skipCount?: number): MinimalDifficultyHitObject | null
}

/**
 * 对应 `Skill`：Mods 的成员访问改成 `hasMod(acronym)`——官方用 `Mods.Any(m => m is XxxMod)`
 * 按运行时类型判断，本仓库的 mod 目录（22 号票范围）还没有类实例形态，直接按 acronym 字符串判断，
 * 与 CLAUDE.md《四条接缝》里"ruleset 一律按 acronym 字符串分支，没有别的护栏"的既有约定一致。
 */
export abstract class Skill<T extends MinimalDifficultyHitObject> {
  protected readonly objectDifficulties: number[] = []
  protected readonly mods: ReadonlySet<string>

  constructor(mods: readonly string[]) {
    this.mods = new Set(mods)
  }

  protected hasMod(acronym: string): boolean {
    return this.mods.has(acronym)
  }

  process(current: T): void {
    const difficultyValue = this.processInternal(current)
    this.objectDifficulties.push(difficultyValue)
  }

  protected abstract processInternal(current: T): number

  abstract difficultyValue(): number

  getObjectDifficulties(): readonly number[] {
    return this.objectDifficulties
  }
}

/** 对应 `StrainSkill`：定长（`SectionLength`，默认 400ms）strain 分段 + 峰值加权求和。 */
export abstract class StrainSkill<T extends MinimalDifficultyHitObject> extends Skill<T> {
  protected readonly decayWeight: number = 0.9
  protected readonly sectionLength: number = 400

  private currentSectionPeak = 0
  private currentSectionEnd = 0
  private readonly strainPeaks: number[] = []

  protected abstract strainValueAt(current: T): number
  protected abstract calculateInitialStrain(time: number, current: T): number

  protected processInternal(current: T): number {
    if (current.index === 0) this.currentSectionEnd = Math.ceil(current.startTime / this.sectionLength) * this.sectionLength

    while (current.startTime > this.currentSectionEnd) {
      this.strainPeaks.push(this.currentSectionPeak)
      this.currentSectionPeak = this.calculateInitialStrain(this.currentSectionEnd, current)
      this.currentSectionEnd += this.sectionLength
    }

    const strain = this.strainValueAt(current)
    this.currentSectionPeak = Math.max(strain, this.currentSectionPeak)
    return strain
  }

  /** 对应 `StrainSkill.CountTopWeightedStrains`。 */
  countTopWeightedStrains(difficultyValue: number): number {
    if (this.objectDifficulties.length === 0) return 0.0
    const consistentTopStrain = difficultyValue * (1 - this.decayWeight)
    if (consistentTopStrain === 0) return this.objectDifficulties.length
    let sum = 0
    for (const s of this.objectDifficulties) sum += 1.1 / (1 + Math.exp(-10 * (s / consistentTopStrain - 0.88)))
    return sum
  }

  getCurrentStrainPeaks(): number[] {
    return [...this.strainPeaks, this.currentSectionPeak]
  }

  difficultyValue(): number {
    let difficulty = 0
    let weight = 1
    const peaks = this.getCurrentStrainPeaks()
      .filter((p) => p > 0)
      .sort((a, b) => b - a)
    for (const strain of peaks) {
      difficulty += strain * weight
      weight *= this.decayWeight
    }
    return difficulty
  }
}

// 注：官方还有一个 `StrainDecaySkill`（`StrainSkill` 的常见特化，指数衰减 + 每帧叠加评估值）。
// osu! 的四个 skill（Aim/Speed/Reading/Flashlight）实际上全都不用它——各自的衰减常数、叠加方式
// 都在 `CalculateInitialStrain`/`StrainValueAt`（或 `ObjectDifficultyOf`）里各写各的，均直接继承
// `VariableLengthStrainSkill`/`HarmonicSkill`/`StrainSkill`。这里不移植 `StrainDecaySkill`——它在
// 本票没有消费方也没有验证手段；13 号票如果需要，届时照官方源码单独补，不要复用一个没被跑过的实现。

/**
 * 对应 `HarmonicSkill`：不做分段 strain，而是把每个物件的难度值收集起来，按降序做调和级数加权求和。
 */
export abstract class HarmonicSkill<T extends MinimalDifficultyHitObject> extends Skill<T> {
  protected objectWeightSum = 0
  protected readonly harmonicScale: number = 1.0
  protected readonly decayExponent: number = 0.9

  protected abstract objectDifficultyOf(current: T): number

  protected processInternal(current: T): number {
    return this.objectDifficultyOf(current)
  }

  /** 子类可覆盖：在求和前对难度值数组做变换（例如 Reading 的"前 N 秒按记忆曲线打折"）。 */
  protected getTransformedDifficulties(difficulties: number[]): number[] {
    return difficulties
  }

  difficultyValue(): number {
    this.objectWeightSum = 0
    if (this.objectDifficulties.length === 0) return 0

    const transformed = this.getTransformedDifficulties([...this.objectDifficulties])

    let difficulty = 0
    let index = 0
    const sorted = transformed.filter((v) => v > 0).sort((a, b) => b - a)
    for (const obj of sorted) {
      const weight = (1 + this.harmonicScale / (1 + index)) / (Math.pow(index, this.decayExponent) + 1 + this.harmonicScale / (1 + index))
      this.objectWeightSum += weight
      difficulty += obj * weight
      index += 1
    }
    return difficulty
  }

  /** 对应 `HarmonicSkill.CountTopWeightedObjectDifficulties`。 */
  countTopWeightedObjectDifficulties(difficultyValue: number): number {
    if (this.objectDifficulties.length === 0) return 0.0
    if (this.objectWeightSum === 0) return 0.0
    const consistentTopObject = difficultyValue / this.objectWeightSum
    if (consistentTopObject === 0) return 0
    let sum = 0
    for (const d of this.objectDifficulties) sum += 1.1 / (1 + Math.exp(-10 * (d / consistentTopObject - 0.88)))
    return sum
  }

  static difficultyToPerformance(difficulty: number): number {
    return 4.0 * Math.pow(difficulty, 3)
  }
}

/** 对应 `VariableLengthStrainSkill.StrainPeak`：section 的强度与（四舍五入到整数的）长度。 */
export interface StrainPeak {
  value: number
  sectionLength: number
}

/**
 * 对应 `VariableLengthStrainSkill`：每个物件各自开一段 strain 区间（而不是 `StrainSkill` 的定长
 * 400ms 分段），用于 osu! 的 Aim skill。
 */
export abstract class VariableLengthStrainSkill<T extends MinimalDifficultyHitObject> extends Skill<T> {
  protected readonly decayWeight: number
  protected readonly maxSectionLength: number

  private currentSectionPeak = 0
  private currentSectionBegin = 0
  private currentSectionEnd = 0
  private readonly maxStoredLength: number
  private readonly strainPeaks: StrainPeak[] = []
  private totalLength = 0
  private readonly queuedStrains: Array<{ strainValue: number; startTime: number }> = []
  private finalPeak: StrainPeak | null = null

  constructor(mods: readonly string[], decayWeight = 0.9, maxSectionLength = 400) {
    super(mods)
    this.decayWeight = decayWeight
    this.maxSectionLength = maxSectionLength
    this.maxStoredLength = 11 / (1 - decayWeight)
  }

  protected abstract strainValueAt(current: T): number
  protected abstract calculateInitialStrain(time: number, current: T): number

  protected processInternal(current: T): number {
    if (current.index === 0) {
      this.currentSectionBegin = current.startTime
      this.currentSectionEnd = this.currentSectionBegin + this.maxSectionLength
      this.currentSectionPeak = this.strainValueAt(current)
      return this.currentSectionPeak
    }

    this.backfillPeaks(current)

    const currentStrain = this.strainValueAt(current)

    if (currentStrain > this.currentSectionPeak) {
      this.queuedStrains.length = 0
      this.saveCurrentPeak(current.startTime - this.currentSectionBegin)
      this.currentSectionBegin = current.startTime
      this.currentSectionEnd = this.currentSectionBegin + this.maxSectionLength
      this.currentSectionPeak = currentStrain
    } else {
      while (this.queuedStrains.length > 0 && this.queuedStrains[this.queuedStrains.length - 1].strainValue < currentStrain) {
        this.queuedStrains.pop()
      }
      this.queuedStrains.push({ strainValue: currentStrain, startTime: current.startTime })
    }

    return currentStrain
  }

  private backfillPeaks(current: T): void {
    while (current.startTime > this.currentSectionEnd) {
      this.saveCurrentPeak(this.currentSectionEnd - this.currentSectionBegin)
      this.currentSectionBegin = this.currentSectionEnd

      if (this.queuedStrains.length > 0) {
        const { strainValue: strain, startTime } = this.queuedStrains.shift()!
        this.currentSectionEnd = startTime + this.maxSectionLength
        this.currentSectionPeak = this.calculateInitialStrain(this.currentSectionBegin, current)
        this.currentSectionPeak = Math.max(this.currentSectionPeak, strain)
      } else {
        this.currentSectionEnd = this.currentSectionBegin + this.maxSectionLength
        this.currentSectionPeak = this.calculateInitialStrain(this.currentSectionBegin, current)
      }
    }
  }

  /**
   * 对应官方 `strainPeaks.AddInPlace(peak)`：`strainPeaks` 是 `List<StrainPeak>`，但
   * `AddInPlace`（osu.Framework 的 `IList<T>` 扩展）按 `IComparable` 维持有序插入，而
   * `StrainPeak.CompareTo` 反向比较——意味着这个列表全程按
   * **Value 降序**排列，不是插入/时间顺序。这一点直接决定了两处消费方的正确性：`saveCurrentPeak`
   * 末尾淘汰的是当前**最小**的贡献（`maxStoredLength` 容量保留策略），`getReducedStrainPeaks`
   * （`skills/aim.ts`）按下标 `strains[skipCount]` 递增读取，读到的必须是"当前最大的若干个"才能
   * 对应"优先削峰"这条官方注释——如果这里退化成按处理顺序（时间序）存储，削峰会削错对象，
   * 星级系统性偏高（本票在对 diffcalc-test golden 值时实测到约 9% 的持续偏差，定位到这里）。
   *
   * **已由源码坐实（leader，2026-09-08），不再是推断**——本票交付时标注为「有实证支持、
   * 未被源码直接证实」，因为 osu.Framework 当时不在参照树里。那棵树现已建好
   * （`$OW_REF_ROOT/osu-framework`，tag `pinned-framework-2026.629.0`），两处直接证据：
   *   1. `osu.Framework/Extensions/ExtensionMethods.cs:34` —— `AddInPlace` 用 `list.BinarySearch(item)`
   *      求插入位再 `Insert`，即**按 `IComparable` 维持有序**。
   *   2. `osu.Game/Rulesets/Difficulty/Skills/VariableLengthStrainSkill.cs:262` ——
   *      `public int CompareTo(StrainPeak other) => other.Value.CompareTo(Value);`
   *      **注意是 `other` 比 `this`，方向反的** ⇒ 降序。
   */
  private insertPeakSorted(peak: StrainPeak): void {
    let lo = 0
    let hi = this.strainPeaks.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.strainPeaks[mid].value >= peak.value) lo = mid + 1
      else hi = mid
    }
    this.strainPeaks.splice(lo, 0, peak)
  }

  private saveCurrentPeak(sectionLength: number): void {
    if (this.finalPeak !== null) {
      const idx = this.strainPeaks.indexOf(this.finalPeak)
      if (idx >= 0) this.strainPeaks.splice(idx, 1)
      this.finalPeak = null
    }

    const peak: StrainPeak = { value: this.currentSectionPeak, sectionLength: Math.round(sectionLength) }
    this.insertPeakSorted(peak)
    this.totalLength += peak.sectionLength

    while (this.totalLength > this.maxStoredLength * this.maxSectionLength) {
      // 末尾 = 排序后 Value 最小的一个——对应官方淘汰"最不重要的贡献"，不是"最早处理的"。
      const removed = this.strainPeaks.pop()!
      this.totalLength -= removed.sectionLength
    }
  }

  /** 对应 `GetCurrentStrainPeaks`：返回值按 Value 降序排列，见 `insertPeakSorted` 头注释。 */
  getCurrentStrainPeaks(): StrainPeak[] {
    if (this.finalPeak === null) {
      this.finalPeak = { value: this.currentSectionPeak, sectionLength: this.currentSectionEnd - this.currentSectionBegin }
      this.insertPeakSorted(this.finalPeak)
    }
    return this.strainPeaks
  }

  countTopWeightedStrains(difficultyValue: number): number {
    if (this.objectDifficulties.length === 0) return 0.0
    const consistentTopStrain = difficultyValue * (1 - this.decayWeight)
    if (consistentTopStrain === 0) return this.objectDifficulties.length
    let sum = 0
    for (const s of this.objectDifficulties) sum += 1.1 / (1 + Math.exp(-10 * (s / consistentTopStrain - 0.88)))
    return sum
  }
}
