// 43p（N5）：满连击判据的等价性核实——**用真实 ruleset 满分模拟对照**，不是读代码推断。
// 官方定义：`GetMaximumAchievableCombo()` = `MaximumStatistics` 里 `AffectsCombo` 的判定数之和
// （`ScoreInfoExtensions.cs:69`）；本站对应物是各 ruleset 的 `getScoreState().maximumResultCounts`
// （`ScoreProcessor.applyBeatmap` 里的满分模拟，与官方 `SimulateAutoplay` 同构）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../beatmap/types.ts'
import { OsuRuleset } from '../modes/osu/OsuRuleset.ts'
import { TaikoRuleset } from '../modes/taiko/TaikoRuleset.ts'
import { CatchRuleset } from '../modes/catch/CatchRuleset.ts'
import { ManiaRuleset } from '../modes/mania/ManiaRuleset.ts'
import type { ModeRuleset } from '../modes/types.ts'
import { getDifficultyCalculator } from '../difficulty/registry.ts'
import { affectsCombo } from '../scoring/hitResult.ts'
import { CORE_MODS } from '../mods/catalogue.ts'
import { CHALLENGE_MODS } from '../mods/challengeCatalogue.ts'
import { achievableMaxCombo, maniaAchievableCombo } from './scoreMaxCombo.ts'

const header = (mode: number): string => `osu file format v14

[General]
Mode: ${mode}
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:${mode === 3 ? 4 : 5}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
`

// 每个模式一份「什么物件都有」的谱面：圆圈 / 带重复与 tick 的滑条 / 转盘 / 大音符 / 长条。
const FIXTURES: Record<RulesetId, string> = {
  osu: header(0) + ['100,100,1000,1,0,0:0:0:0:', '200,100,1500,2,0,L|400:100,3,200', '300,200,3200,1,0,0:0:0:0:', '256,192,4000,12,0,6000,0:0:0:0:', '100,300,6500,1,0,0:0:0:0:', '300,300,7000,1,0,0:0:0:0:'].join('\n'),
  taiko: header(1) + ['256,192,1000,1,0,0:0:0:0:', '256,192,1500,1,2,0:0:0:0:', '256,192,2000,1,4,0:0:0:0:', '256,192,2500,2,0,L|400:192,1,200', '256,192,4000,12,0,5000,0:0:0:0:', '256,192,5500,1,0,0:0:0:0:'].join('\n'),
  catch: header(2) + ['100,200,1000,1,0,0:0:0:0:', '256,200,1500,1,0,0:0:0:0:', '100,200,2000,2,0,L|280:200,2,300', '256,192,4000,12,0,5000,0:0:0:0:', '300,200,5500,1,0,0:0:0:0:'].join('\n'),
  mania: header(3) + ['64,192,1000,1,0,0:0:0:0:', '192,192,1000,128,0,2350:0:0:0:0:', '320,192,1500,1,0,0:0:0:0:', '448,192,2000,128,0,2150:0:0:0:0:', '64,192,3000,1,0,0:0:0:0:'].join('\n'),
}

const RULESETS: Record<RulesetId, () => ModeRuleset> = {
  osu: () => new OsuRuleset(),
  taiko: () => new TaikoRuleset(),
  catch: () => new CatchRuleset(),
  mania: () => new ManiaRuleset(),
}

function parse(mode: RulesetId): Beatmap {
  return parseBeatmap(FIXTURES[mode], { onWarning: () => {} })
}

/** 官方 `GetMaximumAchievableCombo()` 的本站实现：满分模拟里影响连击的判定数之和。 */
function simulatedMaximumCombo(mode: RulesetId): number {
  const ruleset = RULESETS[mode]()
  ruleset.loadBeatmap(parse(mode))
  let combo = 0
  for (const [result, count] of ruleset.getScoreState().maximumResultCounts) if (affectsCombo(result)) combo += count
  return combo
}

/** 同 `simulatedMaximumCombo`，但对任意一张 mania 谱面（夹具之外的也行）：满分模拟里影响连击的判定数之和。 */
function simulatedManiaCombo(beatmap: Beatmap): number {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  let combo = 0
  for (const [result, count] of ruleset.getScoreState().maximumResultCounts) if (affectsCombo(result)) combo += count
  return combo
}

/** ppy 的 `mania-slider.osu`（`src/difficulty/mania/fixtures/`）：一个原生 mania 谱面里的滑条行。 */
const MANIA_SLIDER = fileURLToPath(new URL('../difficulty/mania/fixtures/mania-slider.osu', import.meta.url))

for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
  test(`${mode}：achievableMaxCombo 等于 ruleset 满分模拟里影响连击的判定数之和`, async () => {
    const simulated = simulatedMaximumCombo(mode)
    assert.ok(simulated > 0, '夹具必须真的产生连击，否则这条对照是空的')
    assert.equal(await achievableMaxCombo(parse(mode)), simulated)
  })
}

for (const mode of ['osu', 'taiko', 'catch'] as const) {
  test(`${mode}：难度属性的 maxCombo 本身就等于满分模拟（官方 GetMaxCombo() 同一个量）`, async () => {
    const attributes = await getDifficultyCalculator(mode).calculate(parse(mode), [])
    assert.equal(attributes.maxCombo, simulatedMaximumCombo(mode))
  })
}

test('mania：难度属性的 maxCombo 量的是另一个东西（官方长条写 1 + 时长/100，满分模拟 = 官方 GetMaximumAchievableCombo 里长条是头尾两次）——所以不能用它，按判定数数才是官方的比较', async () => {
  const beatmap = parse('mania')
  const attributes = await getDifficultyCalculator('mania').calculate(beatmap, [])
  // 3 个单击 + 长条 1000..2350（1 + 13）+ 长条 2000..2150（1 + 1）= 19；满分模拟 = 3 + 2 × 2 = 7。
  assert.equal(attributes.maxCombo, 19)
  assert.equal(simulatedMaximumCombo('mania'), 7)
  assert.equal(maniaAchievableCombo(beatmap), 7)
})

test('mania：没有长条的谱面两个口径恰好相等', async () => {
  const text = header(3) + ['64,192,1000,1,0,0:0:0:0:', '192,192,1500,1,0,0:0:0:0:', '320,192,2000,1,0,0:0:0:0:', '448,192,2500,1,0,0:0:0:0:'].join('\n')
  const beatmap = parseBeatmap(text, { onWarning: () => {} })
  const attributes = await getDifficultyCalculator('mania').calculate(beatmap, [])
  assert.equal(attributes.maxCombo, 4)
  assert.equal(maniaAchievableCombo(beatmap), 4)
})

test('mania：原生谱面里写成滑条的行也数 2（与 ManiaRuleset 满分模拟一致；拔线：maniaAchievableCombo 回到只看 maniaHold ⇒ 这里红）', () => {
  const beatmap = parseBeatmap(readFileSync(MANIA_SLIDER, 'utf8'), { onWarning: () => {} })
  assert.equal(maniaAchievableCombo(beatmap), 2)
  assert.equal(simulatedManiaCombo(beatmap), 2)
})

test('mania：类型 128 与滑条行混排——单点 1，两种长条各 2（拔线同上 ⇒ 这里红）', () => {
  const beatmap = parseBeatmap(header(3) + ['64,192,1000,1,0,0:0:0:0:', '192,192,1500,128,0,2350:0:0:0:0:', '320,192,2500,2,0,L|320:100,1,100'].join('\n'), { onWarning: () => {} })
  assert.equal(maniaAchievableCombo(beatmap), 5)
  assert.equal(simulatedManiaCombo(beatmap), 5)
})

test('注入的计算函数只在非 mania 时被调用，且传的是无 mod', async () => {
  const calls: Array<{ mode: RulesetId; mods: readonly string[] }> = []
  const fake = async (_beatmap: Beatmap, mode: RulesetId, mods: readonly string[]) => {
    calls.push({ mode, mods })
    return { starRating: 1, maxCombo: 42 }
  }
  assert.equal(await achievableMaxCombo(parse('osu'), fake), 42)
  assert.equal(await achievableMaxCombo(parse('mania'), fake), 7)
  assert.deepEqual(calls, [{ mode: 'osu', mods: [] }])
})

// 前提核对：本站 mod 目录里没有 mod 改变物件个数，所以无 mod 的结果可以拿来比对带 mod 的成绩。
// 22g：AT（整局由回放驱动）、RX（点击 / 键位 / 接盘位置的输入）、SO（转盘旋转）都只改输入，不增删物件。
// CN 与 AT 同类（回放驱动），另外只改显示（游玩区与 HUD 隐藏、背景压暗），不增删物件。
// 22l：SY 只改物件的填色（时值染色），不增删物件、不改位置，osu! / catch 上与无 mod 逐个相同。
// 22h-3：HD/FL/CO/FI 只改显示（遮罩、光斑、淡出）与星级，不增删物件；CO/FI 只在 mania 出现，这里仍把它们列进来，
// 在 osu!/taiko/catch 上算一遍，等于再核一次「不认识的 mod 不改连击」。
// #158：RF（catch 的 Rotten Fruits）只清掉冲刺目标、把判定取反，不增删物件（官方 `CatchModRottenFruits.cs:104-118` 只改 `HyperDashTarget` 与 `DistanceToHyperDash`）。
const MOD_ACRONYMS = [...CORE_MODS.map((mod) => mod.acronym), ...CHALLENGE_MODS.map((mod) => mod.acronym)]

// 302：DS 与 1K–10K 在原生 mania 谱上官方都早退、不改物件（`ManiaKeyMod.cs:24-25`、`ManiaModDualStages.cs:30-31`），
// 所以不进 CHANGES_OBJECT_COUNT_IN_MANIA；下面 mania 的逐 mod 核对照常覆盖它们。
test('mod 目录就是已核对过的那 46 个（36 个核心 + 10 个挑战；298 增 CN，22g 增 AT/RX/SO，22e 增 NF/SD/PF、22h 增 FI/HD/CO/FL、22k 增 NR/SW/IN/CS/HO、22f 增 DA/MR/RD、22l 增 SY、302 增 DS 与 1K–10K、#158 增 RF 时改数字；目录变了，下面的 mod 无关性要重审）', () => {
  assert.deepEqual(
    [...MOD_ACRONYMS].sort(),
    [...['AC', 'AL', 'AP', 'AS', 'AT', 'CN', 'CO', 'CS', 'DA', 'DC', 'DS', 'DT', 'EZ', 'FI', 'FL', 'HD', 'HO', 'HR', 'HT', 'IN', 'MR', 'MU', 'NC', 'NF', 'NR', 'PF', 'RD', 'RF', 'RX', 'SD', 'SG', 'SO', 'SW', 'SY', 'WD', 'WU', '1K', '2K', '3K', '4K', '5K', '6K', '7K', '8K', '9K', '10K']].sort(),
  )
})

// 22k 的重审结论：新增的五个里，**HO 与 IN 在 mania 会改物件个数**（HO：长条的两次判定变成单点的一次；IN：整列重排、每列少一个），
// 所以「无 mod 的结果可以拿来比对带 mod 的成绩」这条前提对它们不成立：`maniaAchievableCombo` 与下面 mania 的逐 mod 核对都不含 HO、IN。
// 22f 的重审结论：DA、MR、RD 都不增删物件（DA 只改难度值，MR 改位置 / 列，RD 改位置 / 列 / 咚咔），所以不在这张表里；下面各模式的逐 mod 核对把它们一并算过。
// 后果只在成绩卡的满连击点亮：带 HO / IN 的 mania 成绩拿不到点亮（漏点亮，不会误点亮）。NR、CS（两个模式）、SW 不改物件个数；
// 在 osu!/taiko/catch 的难度计算里它们本来就不被认识，下面三个模式的逐 mod 核对照常覆盖。
const CHANGES_OBJECT_COUNT_IN_MANIA: readonly string[] = ['HO', 'IN']

test('22k：改物件个数的 mod 只有 mania 的 HO、IN；其余 mod 在 mania 的满分模拟里与无 mod 逐个相同', () => {
  const beatmap = parse('mania')
  const baseline = new ManiaRuleset()
  baseline.loadBeatmap(beatmap, { mods: [] })
  const baselineTotal = baseline.getScoreState().totalCount
  for (const acronym of MOD_ACRONYMS) {
    if (CHANGES_OBJECT_COUNT_IN_MANIA.includes(acronym)) continue
    const ruleset = new ManiaRuleset()
    ruleset.loadBeatmap(beatmap, { mods: [acronym] })
    assert.equal(ruleset.getScoreState().totalCount, baselineTotal, `mania + ${acronym}`)
  }
  const ho = new ManiaRuleset()
  ho.loadBeatmap(beatmap, { mods: ['HO'] })
  assert.notEqual(ho.getScoreState().totalCount, baselineTotal, 'HO 确实改了物件个数（前提不成立的证据）')
})

for (const mode of ['osu', 'taiko', 'catch'] as const) {
  test(`${mode}：逐个 mod 计算，maxCombo 都与无 mod 相同`, async () => {
    const calculator = getDifficultyCalculator(mode)
    const beatmap = parse(mode)
    const baseline = (await calculator.calculate(beatmap, [])).maxCombo
    for (const acronym of MOD_ACRONYMS) {
      assert.equal((await calculator.calculate(beatmap, [acronym])).maxCombo, baseline, `${mode} + ${acronym}`)
    }
  })
}
