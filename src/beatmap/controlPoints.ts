// 控制点存储：分组、冗余判定、按时间二分查找。移植自 ppy/osu 的
// osu.Game/Beatmaps/ControlPoints/{ControlPoint,ControlPointGroup,ControlPointInfo,
// Timing/Difficulty/Effect/SampleControlPoint}.cs 与 osu.Game/Beatmaps/Legacy/LegacyControlPointInfo.cs。
//
// 简化：官方把"基础四类点"(ControlPointInfo：timing/effect) 与"再加 difficulty/sample 两类"
// (LegacyControlPointInfo) 拆成两个类，是因为 lazer 自己的编辑器格式可以不含 legacy 专属的
// difficulty/sample 点。本项目只解析 `.osu`，从不需要"没有 difficulty/sample 点种类"这个中间态，
// 因此这里合并成一个类，四类点一起管——ControlPointInfoTest 里两个类各自的测试方法在本仓库对着
// 同一个类跑，行为并不会因为合并而改变（逐条核对过：两个类都用到的字段/方法完全一致）。
//
// 官方也没有对 SampleControlPoint 与 LegacySampleControlPoint（内部类，多一个 CustomSampleBank
// 字段的冗余判定）做区分——同理简化成一种：SampleControlPoint 的冗余判定恒把 customSampleBank
// 一起比较。ControlPointInfoTest 里两次添加的 customSampleBank 恰好都是默认值 0，因此这个合并
// 不影响任何已核对的测试结果。

export type EqualitySelection = 'firstFound' | 'leftmost' | 'rightmost'

export interface TimingControlPoint {
  kind: 'timing'
  time: number
  beatLength: number
  /** 拍号分子，官方 TimeSignature.Numerator；SimpleQuadruple = 4。 */
  timeSignature: number
  omitFirstBarLine: boolean
}

export interface DifficultyControlPoint {
  kind: 'difficulty'
  time: number
  sliderVelocity: number
  /** 是否生成滑条 tick——为兼容 stable 上靠 NaN SV 关闭 tick 的谱面而存在。 */
  generateTicks: boolean
}

export interface SampleControlPoint {
  kind: 'sample'
  time: number
  sampleBank: string
  sampleVolume: number
  customSampleBank: number
}

export interface EffectControlPoint {
  kind: 'effect'
  time: number
  kiaiMode: boolean
  scrollSpeed: number
}

export type ControlPoint = TimingControlPoint | DifficultyControlPoint | SampleControlPoint | EffectControlPoint
export type ControlPointKind = ControlPoint['kind']

export const DEFAULT_BEAT_LENGTH = 1000
/** TimingControlPoint.DEFAULT 只在 timingPoints 列表整体为空时才会被用到。 */
export const TIMING_DEFAULT: TimingControlPoint = { kind: 'timing', time: 0, beatLength: DEFAULT_BEAT_LENGTH, timeSignature: 4, omitFirstBarLine: false }
export const DIFFICULTY_DEFAULT: DifficultyControlPoint = { kind: 'difficulty', time: 0, sliderVelocity: 1, generateTicks: true }
export const SAMPLE_DEFAULT_BANK = 'normal'
export const SAMPLE_DEFAULT: SampleControlPoint = { kind: 'sample', time: 0, sampleBank: SAMPLE_DEFAULT_BANK, sampleVolume: 100, customSampleBank: 0 }
export const EFFECT_DEFAULT: EffectControlPoint = { kind: 'effect', time: 0, kiaiMode: false, scrollSpeed: 1 }

function isRedundant(point: ControlPoint, existing: ControlPoint | null): boolean {
  switch (point.kind) {
    // 计时点永远不冗余——它可能改变拍号，任何一次显式声明都有意义。
    case 'timing':
      return false
    case 'difficulty':
      return existing?.kind === 'difficulty' && point.generateTicks === existing.generateTicks && point.sliderVelocity === existing.sliderVelocity
    case 'sample':
      return (
        existing?.kind === 'sample' &&
        point.sampleBank === existing.sampleBank &&
        point.sampleVolume === existing.sampleVolume &&
        point.customSampleBank === existing.customSampleBank
      )
    case 'effect':
      return existing?.kind === 'effect' && point.kiaiMode === existing.kiaiMode && point.scrollSpeed === existing.scrollSpeed
  }
}

/**
 * 二分查找一个按时间升序排列的控制点列表。逐字对应 ControlPointInfo.BinarySearch<T>(list,time,selection)。
 * 返回值：找到则返回下标；没找到则返回 `~插入点`（插入点是"第一个时间大于 time 的下标"）。
 */
export function binarySearchByTime<T>(list: readonly T[], time: number, timeOf: (item: T) => number, selection: EqualitySelection = 'firstFound'): number {
  const n = list.length
  if (n === 0) return -1
  if (time < timeOf(list[0])) return -1
  if (time > timeOf(list[n - 1])) return ~n

  let l = 0
  let r = n - 1
  let equalityFound = false

  while (l <= r) {
    const pivot = l + ((r - l) >> 1)
    const pivotTime = timeOf(list[pivot])

    if (pivotTime < time) l = pivot + 1
    else if (pivotTime > time) r = pivot - 1
    else {
      equalityFound = true
      if (selection === 'leftmost') r = pivot - 1
      else if (selection === 'rightmost') l = pivot + 1
      else return pivot
    }
  }

  if (!equalityFound) return ~l
  return selection === 'leftmost' ? l : l - 1
}

/** "time 时刻生效的控制点"下标——取 <= time 的最后一个（Rightmost 二分 + 回退一格）。 */
function activeIndexAt<T>(list: readonly T[], time: number, timeOf: (item: T) => number): number {
  let index = binarySearchByTime(list, time, timeOf, 'rightmost')
  if (index < 0) index = ~index - 1
  return index
}

/** 恰好对应官方 ControlPointInfo.BinarySearch<T>(list,time) 的两参数重载：没有回退默认值。 */
function activeAt<T>(list: readonly T[], time: number, timeOf: (item: T) => number): T | null {
  const index = activeIndexAt(list, time, timeOf)
  return index >= 0 ? list[index] : null
}

function insertSortedByTime<T extends { time: number }>(list: T[], item: T): void {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].time < item.time) lo = mid + 1
    else hi = mid
  }
  list.splice(lo, 0, item)
}

function removeByReference<T>(list: T[], item: T): void {
  const idx = list.indexOf(item)
  if (idx >= 0) list.splice(idx, 1)
}

/**
 * 一组共享同一个时间点的控制点（每种 kind 至多一个）。逐字对应 ControlPointGroup，但把
 * "加入/移出时同步更新所属 ControlPointInfo 的按类型列表"这件事从事件订阅换成了构造时传入的回调
 * ——JS 没有 C# event，效果一致。
 */
export class ControlPointGroup {
  readonly time: number
  private readonly points: ControlPoint[] = []
  private readonly onAdded: (point: ControlPoint) => void
  private readonly onRemoved: (point: ControlPoint) => void

  constructor(time: number, onAdded: (point: ControlPoint) => void, onRemoved: (point: ControlPoint) => void) {
    this.time = time
    this.onAdded = onAdded
    this.onRemoved = onRemoved
  }

  get controlPoints(): readonly ControlPoint[] {
    return this.points
  }

  /** 组内同类型的点会被直接替换（哪怕替换后的值与旧值完全一样也会走一遍替换）。 */
  add(point: ControlPoint): void {
    const existing = this.points.find((p) => p.kind === point.kind)
    if (existing) this.remove(existing)

    const attached = { ...point, time: this.time } as ControlPoint
    this.points.push(attached)
    this.onAdded(attached)
  }

  remove(point: ControlPoint): void {
    const idx = this.points.indexOf(point)
    if (idx < 0) return
    this.points.splice(idx, 1)
    this.onRemoved(point)
  }
}

/** 逐字对应 ControlPointInfo + LegacyControlPointInfo 合并后的产物，见文件头简化说明。 */
export class ControlPointInfo {
  private readonly _groups: ControlPointGroup[] = []
  private readonly _timingPoints: TimingControlPoint[] = []
  private readonly _difficultyPoints: DifficultyControlPoint[] = []
  private readonly _samplePoints: SampleControlPoint[] = []
  private readonly _effectPoints: EffectControlPoint[] = []

  get groups(): readonly ControlPointGroup[] {
    return this._groups
  }

  get timingPoints(): readonly TimingControlPoint[] {
    return this._timingPoints
  }

  get difficultyPoints(): readonly DifficultyControlPoint[] {
    return this._difficultyPoints
  }

  get samplePoints(): readonly SampleControlPoint[] {
    return this._samplePoints
  }

  get effectPoints(): readonly EffectControlPoint[] {
    return this._effectPoints
  }

  get allControlPoints(): readonly ControlPoint[] {
    return this._groups.flatMap((g) => g.controlPoints)
  }

  timingPointAt(time: number): TimingControlPoint {
    return activeAt(this._timingPoints, time, (p) => p.time) ?? (this._timingPoints[0] ?? TIMING_DEFAULT)
  }

  /** 严格晚于 time 的第一个计时点，没有则为 null。 */
  timingPointAfter(time: number): TimingControlPoint | null {
    let index = binarySearchByTime(this._timingPoints, time, (p) => p.time, 'rightmost')
    index = index < 0 ? ~index : index + 1
    return index < this._timingPoints.length ? this._timingPoints[index] : null
  }

  difficultyPointAt(time: number): DifficultyControlPoint {
    return activeAt(this._difficultyPoints, time, (p) => p.time) ?? DIFFICULTY_DEFAULT
  }

  samplePointAt(time: number): SampleControlPoint {
    return activeAt(this._samplePoints, time, (p) => p.time) ?? (this._samplePoints[0] ?? SAMPLE_DEFAULT)
  }

  effectPointAt(time: number): EffectControlPoint {
    return activeAt(this._effectPoints, time, (p) => p.time) ?? EFFECT_DEFAULT
  }

  clear(): void {
    this._groups.length = 0
    this._timingPoints.length = 0
    this._difficultyPoints.length = 0
    this._samplePoints.length = 0
    this._effectPoints.length = 0
  }

  groupAt(time: number, addIfNotExisting = false): ControlPointGroup | null {
    const idx = binarySearchByTime(this._groups, time, (g) => g.time, 'firstFound')
    if (idx >= 0) return this._groups[idx]
    if (!addIfNotExisting) return null

    const group = new ControlPointGroup(
      time,
      (point) => this.addToTypedList(point),
      (point) => this.removeFromTypedList(point),
    )
    insertSortedByTime(this._groups, group)
    return group
  }

  private addToTypedList(point: ControlPoint): void {
    switch (point.kind) {
      case 'timing':
        insertSortedByTime(this._timingPoints, point)
        return
      case 'difficulty':
        insertSortedByTime(this._difficultyPoints, point)
        return
      case 'sample':
        insertSortedByTime(this._samplePoints, point)
        return
      case 'effect':
        insertSortedByTime(this._effectPoints, point)
        return
    }
  }

  private removeFromTypedList(point: ControlPoint): void {
    switch (point.kind) {
      case 'timing':
        removeByReference(this._timingPoints, point)
        return
      case 'difficulty':
        removeByReference(this._difficultyPoints, point)
        return
      case 'sample':
        removeByReference(this._samplePoints, point)
        return
      case 'effect':
        removeByReference(this._effectPoints, point)
        return
    }
  }

  removeGroup(group: ControlPointGroup): void {
    for (const point of [...group.controlPoints]) group.remove(point)
    removeByReference(this._groups, group)
  }

  /**
   * 添加一个控制点。如果它相对"当前在 time 时刻生效的同类点"是冗余的（见 isRedundant），
   * 整个添加会被丢弃，返回 false；否则并入 time 对应的分组（同组同类型点会被替换）。
   */
  add(time: number, point: ControlPoint): boolean {
    if (this.checkAlreadyExisting(time, point)) return false
    this.groupAt(time, true)!.add(point)
    return true
  }

  private checkAlreadyExisting(time: number, point: ControlPoint): boolean {
    let existing: ControlPoint | null = null

    switch (point.kind) {
      case 'timing':
        existing = activeAt(this._timingPoints, time, (p) => p.time)
        break
      case 'effect':
        existing = this.effectPointAt(time)
        break
      case 'sample':
        // 故意不用 samplePointAt（它会回退到 samplePoints[0]）——第一个采样点必须总能通过，
        // 见 LegacyControlPointInfo.CheckAlreadyExisting 的原注释。
        existing = activeAt(this._samplePoints, time, (p) => p.time)
        break
      case 'difficulty':
        existing = this.difficultyPointAt(time)
        break
    }

    return isRedundant(point, existing)
  }

  deepClone(): ControlPointInfo {
    const clone = new ControlPointInfo()
    for (const point of this.allControlPoints) clone.add(point.time, { ...point })
    return clone
  }
}
