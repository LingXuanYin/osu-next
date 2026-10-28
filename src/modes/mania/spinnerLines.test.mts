// 20i 号票：mania 转盘行照官方转成长条或单点（`columnObjects.ts` 的 `spinnerColumn` / `spinnerToColumnObject`）。
//
// 数值验收对照 ppy 的夹具 `fixtures/mania-specific-spinner.osu` 与 `fixtures/mania-specific-spinner-expected-conversion.json`
// （官方 `osu.Game.Rulesets.Mania.Tests/Resources/Testing/Beatmaps/`，pinned-b11b274d；JSON 逐字节照搬，.osu 只多第 2 行出处注释）。
// 比较口径照官方 `ManiaBeatmapConversionTest.cs`：起止刻允许 2 ms（`conversion_lenience`），列精确相等；RNG 快照在
// `OnConversionGenerated` 里记（`:62-67`），即该物件转换之后的状态（第一条的 `RandomX` = `Y0`，说明已抽过一次）。
//
// 拔线（每条用例末尾的注释写了改哪一行、哪条断言会红；变异副本由 `tools/local/mut-copy.mjs` 建，本文件不改源码）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap, HitSample, Spinner } from '../../beatmap/types.ts'
import { LegacyRandom } from '../catch/legacyRandom.ts'
import { applyModsToBeatmap } from '../../mods/applyModsToBeatmap.ts'
import { toColumnObjects, maniaConversionSeed, spinnerColumn, NO_PREVIOUS_PATTERN, type ColumnHoldObject, type ColumnTapObject } from './columnObjects.ts'

const FIXTURE_OSU = fileURLToPath(new URL('./fixtures/mania-specific-spinner.osu', import.meta.url))
const FIXTURE_JSON = fileURLToPath(new URL('./fixtures/mania-specific-spinner-expected-conversion.json', import.meta.url))

/** 官方 `ManiaConvertMapping` 的 JSON 形状（只列用到的字段）。 */
interface ExpectedMapping {
  RandomW: number
  RandomX: number
  RandomY: number
  RandomZ: number
  StartTime: number
  Objects: Array<{ StartTime: number; EndTime: number; Column: number }>
}
interface ExpectedJson {
  Mappings: ExpectedMapping[]
}

const LENIENCE_MS = 2

function loadFixture(): Beatmap {
  return parseBeatmap(readFileSync(FIXTURE_OSU, 'utf8'), { onWarning: () => {} })
}

function loadExpected(): ExpectedJson {
  return JSON.parse(readFileSync(FIXTURE_JSON, 'utf8')) as ExpectedJson
}

/**
 * 一张只有指定物件行的谱（默认 4 键，HP 5、CS 4、OD 5、AR 5；`opts` 只改给出的项）。`hitLines` 直接是 `[HitObjects]` 里的行。
 * 注意：种子由 HP、CS、OD、AR 决定，这里的 AR 与夹具不同，所以需要 RNG 快照的用例只用夹具本身。
 */
function beatmapWith(hitLines: string, opts: { circleSize?: number; hp?: number; od?: number; ar?: number } = {}): Beatmap {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'Mode: 3',
    '',
    '[Difficulty]',
    `HPDrainRate:${opts.hp ?? 5}`,
    `CircleSize:${opts.circleSize ?? 4}`,
    `OverallDifficulty:${opts.od ?? 5}`,
    `ApproachRate:${opts.ar ?? 5}`,
    'SliderMultiplier:1',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,1,1,100,1,0',
    '',
    '[HitObjects]',
    hitLines,
    '',
  ].join('\n')
  return parseBeatmap(text, { onWarning: () => {} })
}

/** 转盘行 `x,y,time,type,hitSound,endTime,...`：`hitSound` 0 = 只有普通音。 */
function spinnerLine(time: number, endTime: number, hitSound = 0): string {
  return `256,192,${time},12,${hitSound},${endTime}`
}

function columnsOf(beatmap: Beatmap, totalColumns: number): number[] {
  return toColumnObjects(beatmap, totalColumns).map((o) => o.column)
}

// ------------------------------------------------------------------------------------------ 期望 JSON 逐项比（夹具）

test('夹具 mania-specific-spinner：每个转盘的 RNG 快照（W/X/Y/Z）、起止刻、列，逐个等于官方期望 JSON', () => {
  const beatmap = loadFixture()
  const expected = loadExpected()
  const snapshots: Array<{ W: number; X: number; Y: number; Z: number }> = []
  const columns = toColumnObjects(beatmap, 4, {
    onObjectConverted: (_index, random: LegacyRandom) => {
      // `LegacyRandom` 的状态字段在 TS 里是 private，测试读取用下标（与 `catch/legacyRandom` 的其它测试一致）。
      const r = random as unknown as { w: number; x: number; y: number; z: number }
      snapshots.push({ W: r.w, X: r.x, Y: r.y, Z: r.z })
    },
  })

  assert.equal(columns.length, expected.Mappings.length, '物件数等于官方映射数')
  expected.Mappings.forEach((exp, i) => {
    const snap = snapshots[i]!
    const ours = columns[i]!
    const tag = `#${i}`
    assert.equal(snap.W, exp.RandomW, `${tag} RandomW`)
    assert.equal(snap.X, exp.RandomX, `${tag} RandomX`)
    assert.equal(snap.Y, exp.RandomY, `${tag} RandomY`)
    assert.equal(snap.Z, exp.RandomZ, `${tag} RandomZ`)
    assert.equal(ours.kind, 'hold', `${tag} 类型（时长 ≥ 100 ms，转成长条）`)
    const hold = ours as ColumnHoldObject
    const o = exp.Objects[0]!
    assert.equal(hold.column, o.Column, `${tag} 列`)
    assert.ok(Math.abs(hold.headTime - o.StartTime) <= LENIENCE_MS, `${tag} 起 ${hold.headTime} 对官方 ${o.StartTime}`)
    assert.ok(Math.abs(hold.tailTime - o.EndTime) <= LENIENCE_MS, `${tag} 止 ${hold.tailTime} 对官方 ${o.EndTime}`)
  })
  // 拔线：列恒为中间列 → 第 #0、#2、#3 条的列号红；种子少一项 → RandomX 与快照红；时长门槛改 `>` 只在 100 ms 时红（见下方专门用例）。
})

test('夹具的种子：HP 5、CS 4、OD 5、AR 0 ⇒ round(9)·20 + trunc(5·41.2) + round(0) = 386（官方 `ManiaBeatmapConverter.cs:64`）', () => {
  // 手算：180 + 206 + 0 = 386；第一次抽取后 X 应为 Y0 = 842502087（期望 JSON 第 0 条的 RandomX）。
  const beatmap = loadFixture()
  assert.equal(maniaConversionSeed(beatmap.difficulty), 386)
  const random = new LegacyRandom(386)
  // 对照：只抽一次 `Next(0, 4)`，X 应当已经是 Y0（说明 `NextUInt` 把 X 推进到了 Y0；见 `legacyRandom.ts` nextUInt）。
  random.nextRange(0, 4)
  assert.equal((random as unknown as { x: number }).x, 842502087)
  // 拔线：种子公式少乘 20 或少一项 → 386 变，本用例与上一条快照都红。
})

test('种子公式逐项：HP+CS 银行家舍入（8.5→8）、OD 截断（5.5·41.2=226.6→226）、AR 银行家舍入（2.5→2，3.5→4）（官方 `ManiaBeatmapConverter.cs:64`）', () => {
  const d = (hp: number, cs: number, od: number, ar: number) => ({ hpDrainRate: hp, circleSize: cs, overallDifficulty: od, approachRate: ar })
  assert.equal(maniaConversionSeed(d(1, 0, 0, 0)), 20, 'HP+CS 的 ·20 项')
  assert.equal(maniaConversionSeed(d(4, 4.5, 0, 0)), 160, 'round(8.5)=8（ToEven），不是 9')
  assert.equal(maniaConversionSeed(d(0, 0, 5.5, 0)), 226, 'trunc(226.6)=226（向零截断）')
  assert.equal(maniaConversionSeed(d(0, 0, 0, 2.5)), 2, 'round(2.5)=2（ToEven）')
  assert.equal(maniaConversionSeed(d(0, 0, 0, 3.5)), 4, 'round(3.5)=4（ToEven）')
  // 拔线：去掉 OD 项 → 226 与 386 都红；去掉 AR 项 → 2、4 红；把 ToEven 换成 Math.round → 8.5 与 2.5 红。
})

test('烤 HR 的谱面：种子用原谱难度（seedDifficulty）时，快照与期望 JSON 一致（官方转谱用转谱前的原谱，`WorkingBeatmap.cs:284`）', () => {
  const raw = loadFixture()
  const expected = loadExpected()
  const hr = applyModsToBeatmap(raw, ['HR'])
  const snaps: Array<{ W: number; X: number; Y: number; Z: number }> = []
  const columns = toColumnObjects(hr, 4, {
    seedDifficulty: raw.difficulty,
    onObjectConverted: (_i, random) => {
      const r = random as unknown as { w: number; x: number; y: number; z: number }
      snaps.push({ W: r.w, X: r.x, Y: r.y, Z: r.z })
    },
  })
  expected.Mappings.forEach((exp, i) => {
    assert.deepEqual(snaps[i], { W: exp.RandomW, X: exp.RandomX, Y: exp.RandomY, Z: exp.RandomZ }, `#${i} 快照`)
    assert.equal(columns[i]!.column, exp.Objects[0]!.Column, `#${i} 列`)
  })
  // 拔线：`toColumnObjects` 忽略 `seedDifficulty`、一律用 `beatmap.difficulty`，本条红（烤 HR 后 HP 7 ⇒ 种子 426，快照偏离官方）。
})

test('烤 HR 的谱面，toColumnObjects 缺省种子取烤后的难度：种子 426（官方 386），快照偏离官方，列号仍一致——本夹具上只有快照能分辨（缺省路径的偏差；游玩路径已传 seedDifficulty，见下面「游玩」用例）', () => {
  // 这是 `toColumnObjects` 不传 `seedDifficulty` 时的行为：种子取谱面自己的难度，烤过 mod 就是烤后的值。游玩路径（`ManiaRuleset.ts:239`）传了原谱的难度，不走这里。
  // 4 键取列只看随机数的高两位，种子只改低位，所以列号不变；快照（RNG 状态）会变。
  const raw = loadFixture()
  const hr = applyModsToBeatmap(raw, ['HR'])
  assert.equal(maniaConversionSeed(hr.difficulty), 426)
  assert.equal(maniaConversionSeed(raw.difficulty), 386)
  const expected = loadExpected()
  const ws: number[] = []
  const columns = toColumnObjects(hr, 4, { onObjectConverted: (_i, random) => ws.push((random as unknown as { w: number }).w) })
  assert.notEqual(ws[0], expected.Mappings[0]!.RandomW, '种子不同 ⇒ 快照不同')
  assert.deepEqual(
    columns.map((o) => o.column),
    expected.Mappings.map((m) => m.Objects[0]!.Column),
    '列号仍与官方一致',
  )
  // 拔线：无（这是缺省行为的记录）。游玩路径的拔线见下面「游玩」用例。
})

/**
 * 游玩用的 7 键谱物件行：圆圈 1 个（列 0，不抽随机数）+ 转盘 12 个：前 10 个长条（各 1000 ms），第 11 个 50 ms 单点，第 12 个长条。
 * 转盘要有这么多。探针实测：只有 3 个转盘时，HP 1–10、OD 0–10、AR 0–10、HR 与 EZ 共 2420 组合里没有一个让烤后的种子改列；
 * 推断（未逐步核对 PRNG）：种子只影响随机数的低位，前几次输出的列不随它变，要抽到更后面的输出列才会变。
 */
const SEVEN_KEY_HITS = [
  '64,192,500,1,0,0:0:0:0:',
  ...Array.from({ length: 10 }, (_, k) => spinnerLine(1000 + k * 2000, 2000 + k * 2000)),
  spinnerLine(21000, 21050),
  spinnerLine(23000, 24000),
].join('\n')

test('游玩：烤 HR 的 7 键谱（HP 5 ⇒ 7）传 rawDifficulty 时，转盘的列等于原谱种子选出的列（`ManiaRuleset.ts:239`；官方转谱在 mod 之前，`WorkingBeatmap.cs:284`）', async () => {
  const { ManiaRuleset } = await import('./ManiaRuleset.ts')
  const raw = beatmapWith(SEVEN_KEY_HITS, { circleSize: 7, hp: 5, od: 8, ar: 9 })
  const baked = applyModsToBeatmap(raw, ['HR'])
  const correct = columnsOf(raw, 7)
  // 前提：烤 HR 确实改了种子，烤后的种子选出的列也与原谱不同；否则下一条断言分不出游玩用的是哪个种子。
  assert.notEqual(maniaConversionSeed(baked.difficulty), maniaConversionSeed(raw.difficulty), '前提：烤 HR 改了种子')
  assert.notDeepEqual(columnsOf(baked, 7), correct, '前提：烤后的种子选出的列与原谱不同')
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(baked, { mods: ['HR'], rawDifficulty: raw.difficulty })
  assert.deepEqual(ruleset.columnObjects.map((o) => o.column), correct, '游玩的列 = 原谱种子选出的列')
  // 拔线：`ManiaRuleset.ts:239` 去掉 `{ seedDifficulty: … }`，游玩改用烤后的种子，列变成 `columnsOf(baked, 7)`，本条红（最后一个断言）。
})

// ------------------------------------------------------------------------------------------ 时长门槛 99 / 100 ms

test('时长 99 ms 的转盘：单点（门槛是 ≥ 100 ms，官方 `SpinnerPatternGenerator.cs:42`）', () => {
  const [o] = toColumnObjects(beatmapWith(spinnerLine(1000, 1099)), 4)
  assert.equal(o!.kind, 'tap')
  assert.equal((o as ColumnTapObject).time, 1000)
  // 拔线：门槛改成 `> 100`（或 `> 99`）时，本条与下一条中的一条会红；把 99 改成 100 也会红。
})

test('时长 100 ms 的转盘：长条，止 = 起 + 100（门槛含 100，官方 `:42` 的 `>=`）', () => {
  const [o] = toColumnObjects(beatmapWith(spinnerLine(1000, 1100)), 4)
  assert.equal(o!.kind, 'hold')
  const hold = o as ColumnHoldObject
  assert.equal(hold.headTime, 1000)
  assert.equal(hold.tailTime, 1100)
  assert.equal(hold.playSlidingSamples, false, '转盘转成的长条不发滑行音（HoldNote 默认 false）')
  // 拔线：门槛改成 `>`，本条红（100 ms 变单点）。
})

test('转盘的止刻先截成整数（官方 `SpinnerPatternGenerator.cs:26` 的 `(int)`，时长与尾刻都用截断后的值）：EndTime 1100.9 ⇒ 尾刻 1100、时长 100', () => {
  // 不截断时尾刻是 1100.9、时长 100.9；截断后尾刻 1100、时长 100。尾刻能区分两种写法，所以断言尾刻。
  const [o] = toColumnObjects(beatmapWith('256,192,1000,12,0,1100.9'), 4)
  assert.equal(o!.kind, 'hold')
  assert.equal((o as ColumnHoldObject).tailTime, 1100)
  // 拔线：去掉 `Math.trunc`（`columnObjects.ts` 的 spinnerDurationMs 与 tailTime 同用它），本条红（尾刻变 1100.9）。
})

// ------------------------------------------------------------------------------------------ 8 键带 finish 的特例

test('8 键、带 finish、时长 < 1 s 的转盘：固定第 0 列，不抽随机数（官方 `SpinnerPatternGenerator.cs:46-48`）', () => {
  // 采样 4 = hitfinish（HitSound 位 4 = finish），时长 500 ms < 1000。
  const beatmap = beatmapWith('256,192,1000,12,4,1500', { circleSize: 8 })
  const obj = beatmap.hitObjects[0] as Spinner
  assert.ok(obj.samples.some((s: HitSample) => s.name === 'hitfinish'), '前提：转盘带 hitfinish')
  const random = new LegacyRandom(1)
  const before = (random as unknown as { w: number }).w
  assert.equal(spinnerColumn(random, 8, obj, NO_PREVIOUS_PATTERN), 0)
  assert.equal((random as unknown as { w: number }).w, before, '不消耗随机数')
  // 拔线：去掉 `case 8 when … hitfinish … < 1000` 的特例，本条红（列不再恒为 0，且 W 变了）。
})

test('8 键、带 finish 的转盘：时长 999 ms 走特例（第 0 列、不抽），1000 ms 不走（抽一次）——边界 `< 1000`（官方 `:46`）', () => {
  const W = (r: LegacyRandom) => (r as unknown as { w: number }).w
  const short = beatmapWith('256,192,1000,12,4,1999', { circleSize: 8 }).hitObjects[0] as Spinner
  const r1 = new LegacyRandom(1)
  const w1 = W(r1)
  assert.equal(spinnerColumn(r1, 8, short, NO_PREVIOUS_PATTERN), 0)
  assert.equal(W(r1), w1, '999 ms 不抽')
  const edge = beatmapWith('256,192,1000,12,4,2000', { circleSize: 8 }).hitObjects[0] as Spinner
  const r2 = new LegacyRandom(1)
  spinnerColumn(r2, 8, edge, NO_PREVIOUS_PATTERN)
  assert.notEqual(W(r2), w1, '1000 ms 不走特例，抽了一次')
  // 拔线：`< 1000` 改成 `<= 1000`，本条的第二个断言红（1000 ms 也走特例，不抽）。
})


test('8 键、带 finish、时长 ≥ 1 s 的转盘：不走特例，按随机抽列（列范围 [1, 8)，官方 RandomStart = 1）', () => {
  const beatmap = beatmapWith('256,192,1000,12,4,2100', { circleSize: 8 })
  const obj = beatmap.hitObjects[0] as Spinner
  const random = new LegacyRandom(1)
  const before = (random as unknown as { w: number }).w
  const column = spinnerColumn(random, 8, obj, NO_PREVIOUS_PATTERN)
  assert.ok(column >= 1 && column < 8, `列 ${column} 应落在 [1, 8)`)
  assert.notEqual((random as unknown as { w: number }).w, before, '消耗了随机数')
  // 拔线：把 1 ms 的时长门槛 `< 1000` 改成 `< 2000`，本条红（2100 不在特例里，若被误判则列为 0）。
})

test('8 键、不带 finish、时长 < 1 s 的转盘：不走特例，列范围 [1, 8)（下界 RandomStart = 1）', () => {
  const beatmap = beatmapWith('256,192,1000,12,0,1500', { circleSize: 8 })
  const obj = beatmap.hitObjects[0] as Spinner
  for (let seed = 1; seed <= 20; seed++) {
    const column = spinnerColumn(new LegacyRandom(seed), 8, obj, NO_PREVIOUS_PATTERN)
    assert.ok(column >= 1 && column < 8, `种子 ${seed}：列 ${column} 应落在 [1, 8)`)
  }
  // 拔线：下界改成 0，20 个种子里大概率有 0 出现，本条红。
})

// ------------------------------------------------------------------------------------------ 上一个图案占满所有列时不避开

test('上一个图案占满所有列：不避开，初始列直接落地（官方 `SpinnerPatternGenerator.cs:28-30` 的 `None`）', () => {
  // 4 键，上一个图案占了 0、1、2、3 四列：若走避开分支，`findAvailableColumn` 会因为没有空列而抛错；`None` 时直接用初始列。
  const beatmap = beatmapWith(spinnerLine(1000, 2000), { circleSize: 4 })
  const obj = beatmap.hitObjects[0] as Spinner
  const full = new Set<number>([0, 1, 2, 3])
  const random = new LegacyRandom(7)
  const column = spinnerColumn(random, 4, obj, full)
  assert.ok(column >= 0 && column < 4)
  // 拔线：把 `previousColumns.size >= totalColumns` 的早退删掉，本条抛 NotEnoughColumnsError 而红。
})

test('上一个图案未占满时避开它：初始列落在被占的列上就重抽，直到落在空列（官方 `FindAvailableColumn` 的 do-while）', () => {
  // 4 键，上一个图案占 0、1 两列 ⇒ 结果必须落在 2 或 3。
  const beatmap = beatmapWith(spinnerLine(1000, 2000), { circleSize: 4 })
  const obj = beatmap.hitObjects[0] as Spinner
  const occupied = new Set<number>([0, 1])
  for (let seed = 1; seed <= 50; seed++) {
    const column = spinnerColumn(new LegacyRandom(seed), 4, obj, occupied)
    assert.ok(column === 2 || column === 3, `种子 ${seed}：列 ${column} 必须避开 0、1`)
  }
  // 拔线：`FindAvailableColumn` 不避开上一个图案（直接返回初始列），50 个种子里必有落在 0 或 1 的，本条红。
})

// ------------------------------------------------------------------------------------------ 不消耗随机数的物件

test('只有转盘消耗随机数：圆圈、类型 128 长条不消耗，转盘消耗一次（官方 `PassThroughPatternGenerator` 只调 `GetColumn`，`SpinnerPatternGenerator` 抽一次）', () => {
  // 圆圈 → 类型 128 长条 → 转盘。前两个物件转完之后 W 都应等于初态（种子推进前的 W0），第三个（转盘）之后才变。
  const beatmap = beatmapWith(['64,192,1000,1,0', '64,192,1500,128,0,2000:0:0:0:0:', spinnerLine(2500, 3500)].join('\n'))
  const w0 = (new LegacyRandom(maniaConversionSeed(beatmap.difficulty)) as unknown as { w: number }).w
  const ws: number[] = []
  toColumnObjects(beatmap, 4, { onObjectConverted: (_i, random) => ws.push((random as unknown as { w: number }).w) })
  assert.equal(ws[0], w0, '圆圈不消耗')
  assert.equal(ws[1], w0, '类型 128 长条不消耗')
  assert.notEqual(ws[2], w0, '转盘消耗一次')
  // 拔线：圆圈也抽一次（`toColumnObject` 的圆圈分支加一句 `random.nextRange(0, totalColumns)`），本条第一条断言红（W 变了）。
})

// ------------------------------------------------------------------------------------------ 四个调用方给出相同的列

test('四个调用方对同一张谱（无 mod）给出相同的列：游玩（ManiaRuleset.loadBeatmap）与星级（buildManiaBeatmapModel）核列；满连击与选歌页只数个数，核个数', async () => {
  const { ManiaRuleset } = await import('./ManiaRuleset.ts')
  const { buildManiaBeatmapModel } = await import('../../difficulty/mania/objectModel.ts')
  const { maniaAchievableCombo } = await import('../../scores/scoreMaxCombo.ts')
  const { buildSongSelectDetails } = await import('../../screens/songSelectDetails.ts')
  const beatmap = loadFixture()
  const direct = columnsOf(beatmap, 4)
  // C1：游玩（`ManiaRuleset.ts:239`）。无 mod 时烤谱 = 原谱，传 rawDifficulty 与不传结果相同。
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap, { rawDifficulty: beatmap.difficulty })
  assert.deepEqual(ruleset.columnObjects.map((o) => o.column), direct, 'C1 游玩的列')
  // C2：星级（`objectModel.ts:58`）。按 `legacySort` 排序，本夹具已按起点排好，列序列与输入一致。
  assert.deepEqual(buildManiaBeatmapModel(beatmap).objects.map((o) => o.column), direct, 'C2 星级的列')
  // C3：满连击（`scoreMaxCombo.ts:40`）只数个数：四个长条各 2。种子错也不影响，所以只核个数。
  assert.equal(maniaAchievableCombo(beatmap), 8, 'C3 满连击')
  // C4：选歌页（`songSelectDetails.ts:100`）只数个数：音符 0、长条 4。
  assert.deepEqual(buildSongSelectDetails(beatmap).objectStats, [{ label: '音符', value: 0 }, { label: '长条', value: 4 }], 'C4 选歌页计数')
  // 拔线：`buildManiaBeatmapModel` 不调 `toColumnObjects`、直接按 `kind === 'spinner'` 单点，C2 的列断言红（列序列与 direct 不同，或计数不同）。
})

// ------------------------------------------------------------------------------------------ 期望 JSON 与 RNG 的全程对齐

test('期望 JSON 的映射数与夹具物件数一致，且每条映射的起点与夹具转盘起点一致（防止夹具与 JSON 漂开）', () => {
  const beatmap = loadFixture()
  const expected = loadExpected()
  assert.equal(expected.Mappings.length, beatmap.hitObjects.length)
  expected.Mappings.forEach((exp, i) => {
    const spinner = beatmap.hitObjects[i] as Spinner
    assert.equal(spinner.kind, 'spinner')
    assert.equal(spinner.time, exp.StartTime)
  })
})
