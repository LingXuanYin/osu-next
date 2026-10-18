// 模式无关 skill 框架的行为测试，用一个最小假 DifficultyHitObject 驱动——不依赖任何具体模式，
// 因为 skillBase.ts 本身也不含任何模式专属逻辑（本票是第一个消费者，13 号票会直接复用）。
//
// `VariableLengthStrainSkill` 部分是本票开发期间真正抓到 bug 的地方（`strainPeaks` 一度按处理
// 顺序而非按 Value 降序存储，见该类 `insertPeakSorted` 头注释），下面用构造出来的强度序列直接验证
// 排序不变量，不依赖跑一整个真实谱面才能看出差异。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Skill, StrainSkill, HarmonicSkill, VariableLengthStrainSkill, type MinimalDifficultyHitObject } from './skillBase.ts'

class FakeObject implements MinimalDifficultyHitObject {
  readonly index: number
  readonly startTime: number
  private readonly all: FakeObject[]

  constructor(index: number, startTime: number, all: FakeObject[]) {
    this.index = index
    this.startTime = startTime
    this.all = all
  }
  previous(skipCount = 0): MinimalDifficultyHitObject | null {
    return this.all[this.index - 1 - skipCount] ?? null
  }
  next(skipCount = 0): MinimalDifficultyHitObject | null {
    return this.all[this.index + 1 + skipCount] ?? null
  }
}

function makeChain(startTimes: number[]): FakeObject[] {
  const all: FakeObject[] = []
  startTimes.forEach((t, i) => all.push(new FakeObject(i, t, all)))
  return all
}

// 最简单的具体化：每个物件难度值恒为常数序列里对应的值，不做任何衰减，用来单独测 Skill 基类的
// process/getObjectDifficulties 记账行为。
class ConstantSkill extends Skill<FakeObject> {
  private readonly values: number[]
  constructor(mods: readonly string[], values: number[]) {
    super(mods)
    this.values = values
  }
  protected processInternal(current: FakeObject): number {
    return this.values[current.index]
  }
  difficultyValue(): number {
    return this.objectDifficulties.reduce((a, b) => a + b, 0)
  }
}

test('Skill.process 按处理顺序把 processInternal 的返回值记进 objectDifficulties，hasMod 按 acronym 精确匹配', () => {
  const chain = makeChain([0, 100, 200])
  const skill = new ConstantSkill(['HD', 'DT'], [1, 2, 3])
  for (const obj of chain) skill.process(obj)
  assert.deepEqual(skill.getObjectDifficulties(), [1, 2, 3])
  assert.equal(skill.difficultyValue(), 6)
  // hasMod 是 protected，用子类间接验证：构造两个 skill，一个带 mod 一个不带，行为应可观察地不同。
  class ModAwareSkill extends Skill<FakeObject> {
    processInternal(): number {
      return this.hasModPublic('DT') ? 1 : 0
    }
    hasModPublic(acronym: string): boolean {
      return this.hasMod(acronym)
    }
    difficultyValue(): number {
      return 0
    }
  }
  const withDT = new ModAwareSkill(['DT'])
  const withoutDT = new ModAwareSkill(['HD'])
  assert.equal(withDT.hasModPublic('DT'), true)
  assert.equal(withoutDT.hasModPublic('DT'), false)
})

// StrainSkill：定长 400ms 分段，峰值加权求和（降序 + decayWeight 几何衰减）。
class FixedStrainSkill extends StrainSkill<FakeObject> {
  private readonly strains: number[]
  constructor(mods: readonly string[], strains: number[]) {
    super(mods)
    this.strains = strains
  }
  protected strainValueAt(current: FakeObject): number {
    return this.strains[current.index]
  }
  protected calculateInitialStrain(): number {
    return 0
  }
}

test('StrainSkill：单个 400ms 分段内取最大值作为该段峰值', () => {
  // 首个物件故意不落在 t=0（见下一条测试对 t=0 边界特例的单独说明），ceil(10/400)*400=400，
  // 之后 50/90/150 都 < 400，全部落在同一个分段，只有一个 peak = 段内最大值 5。
  const chain = makeChain([10, 50, 90, 150])
  const skill = new FixedStrainSkill([], [1, 5, 3, 2])
  for (const obj of chain) skill.process(obj)
  assert.equal(skill.difficultyValue(), 5)
})

test('StrainSkill：跨分段边界产生多个 peak，降序加权求和', () => {
  const chain = makeChain([10, 500, 900])
  const skill = new FixedStrainSkill([], [10, 20, 5])
  for (const obj of chain) skill.process(obj)
  const peaks = skill.getCurrentStrainPeaks()
  // 首段 [0,400) 峰值 10（物件在 t=10）；第二段 [400,800) 峰值 20（物件在 t=500）；
  // 第三段（当前未闭合）峰值 5（物件在 t=900，已跨过 800）。
  assert.equal(peaks.length, 3)
  assert.deepEqual([...peaks].sort((a, b) => b - a), [20, 10, 5])
  // difficultyValue 按降序加权：20*1 + 10*0.9 + 5*0.81
  assert.ok(Math.abs(skill.difficultyValue() - (20 + 10 * 0.9 + 5 * 0.81)) < 1e-9)
})

test('StrainSkill：首个物件恰好落在 t=0 时，"当前分段末尾"被官方算法初始化为 0 本身（ceil(0/400)*400=0），\
下一个物件只要 startTime>0 就会立刻触发一次分段收尾——这是对照官方 StrainSkill.ProcessInternal 逐行核对后的既有行为，不是本仓库引入的偏差', () => {
  const chain = makeChain([0, 100])
  const skill = new FixedStrainSkill([], [7, 3])
  for (const obj of chain) skill.process(obj)
  // index0 产出的 7 被立刻收尾进 strainPeaks（不是留在 currentSectionPeak 里等 400ms 分段线），
  // 随后 currentSectionPeak 从 calculateInitialStrain()=0 开始重新在同一个"新段"里累积到 3。
  const peaks = skill.getCurrentStrainPeaks()
  assert.deepEqual([...peaks].sort((a, b) => b - a), [7, 3])
})

// HarmonicSkill：不分段，收集全部物件难度值，按降序做调和级数加权。
class ConstantHarmonicSkill extends HarmonicSkill<FakeObject> {
  private readonly values: number[]
  constructor(mods: readonly string[], values: number[]) {
    super(mods)
    this.values = values
  }
  protected objectDifficultyOf(current: FakeObject): number {
    return this.values[current.index]
  }
}

test('HarmonicSkill：difficultyValue 与顺序无关（内部按降序重排），index=0 权重最大', () => {
  const chain = makeChain([0, 100, 200])
  const ascending = new ConstantHarmonicSkill([], [1, 5, 3])
  for (const obj of chain) ascending.process(obj)
  const v = ascending.difficultyValue()
  // 手算：降序 [5,3,1]，权重 w(i) = (1 + 1/(1+i)) / (i^0.9 + 1 + 1/(1+i))
  const weight = (i: number) => (1 + 1 / (1 + i)) / (Math.pow(i, 0.9) + 1 + 1 / (1 + i))
  const expected = 5 * weight(0) + 3 * weight(1) + 1 * weight(2)
  assert.ok(Math.abs(v - expected) < 1e-9)
})

test('HarmonicSkill：值为 0 或负的物件被 difficultyValue 的求和过滤掉（filter v>0）', () => {
  const chain = makeChain([0, 100, 200])
  const skill = new ConstantHarmonicSkill([], [0, -1, 4])
  for (const obj of chain) skill.process(obj)
  assert.equal(skill.difficultyValue(), 4) // 只剩一个正值，权重 index=0 时为 1
})

test('HarmonicSkill.difficultyToPerformance(x) = 4x^3（星级合并用到，非 pp 专属）', () => {
  assert.equal(HarmonicSkill.difficultyToPerformance(2), 32)
  assert.equal(HarmonicSkill.difficultyToPerformance(0), 0)
})

// VariableLengthStrainSkill：每物件独立开一段（不定长），核心是本票修过的 sorted-peak 不变量。
class FixedVariableStrainSkill extends VariableLengthStrainSkill<FakeObject> {
  private readonly strains: number[]
  constructor(mods: readonly string[], strains: number[]) {
    super(mods)
    this.strains = strains
  }
  protected strainValueAt(current: FakeObject): number {
    return this.strains[current.index]
  }
  protected calculateInitialStrain(): number {
    return 0
  }
  difficultyValue(): number {
    throw new Error('FixedVariableStrainSkill 只测 peaks，不测 difficultyValue')
  }
  getPeaksPublic() {
    return this.getCurrentStrainPeaks()
  }
}

test('VariableLengthStrainSkill：getCurrentStrainPeaks 恒按 Value 降序排列（回归本票修过的 sorted-insert bug）', () => {
  const chain = makeChain([0, 500, 1000, 1500, 2000])
  // 强度序列刻意非单调：3, 9, 1, 7, 5——如果 strainPeaks 退化成按处理顺序（时间序）存储，
  // 下面的降序断言会失败。
  const skill = new FixedVariableStrainSkill([], [3, 9, 1, 7, 5])
  for (const obj of chain) skill.process(obj)
  const peaks = skill.getPeaksPublic().map((p) => p.value)
  const sorted = [...peaks].sort((a, b) => b - a)
  assert.deepEqual(peaks, sorted, `strainPeaks 必须按 Value 降序排列，实际顺序 ${JSON.stringify(peaks)}`)
})

test('VariableLengthStrainSkill：单调递增的强度序列、且都落在同一个 maxSectionLength 窗口内时，每个物件各自开新段', () => {
  // 起点都在 [0,400) 窗口内（不触发 backfillPeaks 的跨窗口补段逻辑，那部分逻辑单独由
  // "sorted-insert" 那条测试的非单调序列间接覆盖），每次 currentStrain 都比 currentSectionPeak
  // 更强，因此每个物件各自成为一个新段的起点。
  const chain = makeChain([0, 50, 100])
  const skill = new FixedVariableStrainSkill([], [1, 2, 3])
  for (const obj of chain) skill.process(obj)
  const peaks = skill.getPeaksPublic()
  assert.equal(peaks.length, 3)
  assert.deepEqual(
    peaks.map((p) => p.value),
    [3, 2, 1],
  )
})

test('VariableLengthStrainSkill.countTopWeightedStrains 在 difficultyValue 为 0 时返回物件总数（consistentTopStrain=0 分支）', () => {
  const chain = makeChain([0, 500])
  const skill = new FixedVariableStrainSkill([], [0, 0])
  for (const obj of chain) skill.process(obj)
  assert.equal(skill.countTopWeightedStrains(0), 2)
})
