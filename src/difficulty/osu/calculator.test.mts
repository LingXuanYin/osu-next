// osu!standard 难度计算器的验收测试，对照官方
// osu.Game.Rulesets.Osu.Tests/OsuDifficultyCalculatorTest.cs + osu.Game/Tests/Beatmaps/DifficultyCalculatorTest.cs
// （`git show pinned-b11b274d:<path>` 只读核对）逐条移植其中的 golden 用例。
//
// **容差策略**：官方 `DifficultyCalculatorTest.CHECK_PRECISION = 0.00001`（即 1e-5），`MaxCombo`
// 用精确匹配。**曾经的已知偏离已修复**：12 号票交付时 `src/beatmap/sliderPath.ts` 对 PerfectCurve
// 弧线与 Bezier 曲线用折线近似而非真实曲线求值，含真实曲线的谱面星级会偏离官方 1e-5 容差，
// `zero-length-sliders` 的 `maxCombo` 也因此算错（63 vs 官方 54）。该问题已在 sliderPath.ts 里
// 补上真正的贝塞尔自适应细分（De Casteljau）/ Catmull-Rom / 圆弧拟合（逐字对应 osu-framework
// `PathApproximator.cs`，见该文件头注释），本文件全部用例——含真实曲线的 `diffcalc-test` /
// `zero-length-sliders` / 801165 真实谱面——现在都落在官方 1e-5 容差内，`zero-length-sliders`
// 的 `maxCombo` 也已精确匹配 54，不再需要分层放宽的容差或 `{ todo: true }`。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { calculateOsuDifficulty, calculateOsuDifficultyTimed } from './calculator.ts'

/** 官方 `DifficultyCalculatorTest.CHECK_PRECISION`。 */
const OFFICIAL_TOLERANCE = 1e-5

/** 纯圆圈/退化直线滑条场景下已验证可达到的精度——不是随便放宽，是本票实测的实际水平。 */
const EXACT_TOLERANCE = 1e-9

function loadFixture(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`./fixtures/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

// ---------------------------------------------------------------------------
// 基础 golden 用例（nomod）
// ---------------------------------------------------------------------------

test('diffcalc-test nomod：maxCombo 与星级都落在官方 1e-5 容差内（含真实 PerfectCurve/Bezier 曲线）', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const attrs = await calculateOsuDifficulty(beatmap, [])
  assert.equal(attrs.maxCombo, 239)
  assert.ok(Math.abs(attrs.starRating - 6.5243170265483581) < OFFICIAL_TOLERANCE)
})

test('very-fast-slider nomod：maxCombo 与星级都精确匹配（LegacyLastTick 边缘场景，且滑条是纯直线，不受曲线近似缺口影响）', async () => {
  const beatmap = loadFixture('very-fast-slider')
  const attrs = await calculateOsuDifficulty(beatmap, [])
  assert.equal(attrs.maxCombo, 4)
  assert.ok(Math.abs(attrs.starRating - 0.40867325147697559) < EXACT_TOLERANCE)
})

test('nan-slider nomod：GenerateTicks=false（NaN beatLength）路径，maxCombo 与星级都精确匹配', async () => {
  const beatmap = loadFixture('nan-slider')
  const attrs = await calculateOsuDifficulty(beatmap, [])
  assert.equal(attrs.maxCombo, 6)
  assert.ok(Math.abs(attrs.starRating - 0.87058175794353554) < EXACT_TOLERANCE)
})

test('zero-length-sliders nomod：maxCombo 精确匹配官方 54，星级落在官方 1e-5 容差内', async () => {
  const beatmap = loadFixture('zero-length-sliders')
  const attrs = await calculateOsuDifficulty(beatmap, [])
  assert.equal(attrs.maxCombo, 54)
  assert.ok(Math.abs(attrs.starRating - 1.3280410795791415) < OFFICIAL_TOLERANCE)
})

// ---------------------------------------------------------------------------
// DT（DoubleTime，clockRate=1.5）变体
// ---------------------------------------------------------------------------

test('diffcalc-test DT：maxCombo 不受速率影响、精确匹配，星级落在官方 1e-5 容差内', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const attrs = await calculateOsuDifficulty(beatmap, ['DT'])
  assert.equal(attrs.maxCombo, 239)
  assert.ok(Math.abs(attrs.starRating - 9.4677607900646308) < OFFICIAL_TOLERANCE)
})

test('very-fast-slider DT：精确匹配', async () => {
  const beatmap = loadFixture('very-fast-slider')
  const attrs = await calculateOsuDifficulty(beatmap, ['DT'])
  assert.equal(attrs.maxCombo, 4)
  assert.ok(Math.abs(attrs.starRating - 0.53588473186572561) < EXACT_TOLERANCE)
})

test('zero-length-sliders DT：同 nomod 版本，maxCombo 精确匹配、星级落在官方 1e-5 容差内', async () => {
  const beatmap = loadFixture('zero-length-sliders')
  const attrs = await calculateOsuDifficulty(beatmap, ['DT'])
  assert.equal(attrs.maxCombo, 54)
  assert.ok(Math.abs(attrs.starRating - 1.6856612715618886) < OFFICIAL_TOLERANCE)
})

// ---------------------------------------------------------------------------
// TestTimedExtended：验证「逐时刻星级收敛到总星级」这条隐藏不变量。diffcalc-test 前 8 个时间点
// （到 t=18125，共 64 个物件）全部落在滑条出现（t=20500）之前，是纯圆圈场景——这三个点用
// EXACT_TOLERANCE，能验证到这个精度本身就是"circle-only 判定链路完全正确"这条结论的直接证据
// （本票开发期间曾在这个区域测出真实 bug——AR/OD 范围换算参数顺序传反，修复前这些点的星级偏差
// 一度到 +30%，见 `difficultyRanges.test.mts` 头注释）。后 3 个点（t=61500/70000/74600）已经在
// 滑条出现之后，含真实曲线，用官方 1e-5 容差。
// ---------------------------------------------------------------------------

test('diffcalc-test TestTimedExtended：11 个官方时刻快照', async (t) => {
  const beatmap = loadFixture('diffcalc-test')
  const timed = calculateOsuDifficultyTimed(beatmap, [])
  const byTime = new Map(timed.map((snapshot) => [snapshot.time, snapshot.attributes]))

  const exactPoints: Array<[time: number, combo: number, starRating: number]> = [
    [500, 1, 0],
    [1000, 2, 0.16948857823852109],
    [1500, 3, 0.26606949612932967],
    [2000, 4, 0.35775631754708426],
    [2500, 5, 0.56319343599556226],
    [17000, 62, 5.6685465406782036],
    [18000, 63, 5.7272669362777702],
    [18125, 64, 5.7347762555961532],
  ]

  await t.test('纯圆圈区间（t<=18125，滑条要到 t=20500 才出现）：精确匹配', () => {
    for (const [time, combo, starRating] of exactPoints) {
      const attrs = byTime.get(time)
      assert.ok(attrs, `缺少 t=${time} 的快照`)
      assert.equal(attrs!.maxCombo, combo, `t=${time} 的 maxCombo`)
      assert.ok(Math.abs(attrs!.starRating - starRating) < EXACT_TOLERANCE, `t=${time} 的星级 ${attrs!.starRating} 与期望 ${starRating} 相差过大`)
    }
  })

  const postSliderPoints: Array<[time: number, combo: number, starRating: number]> = [
    [61500, 160, 6.5240565852553738],
    [70000, 176, 6.5240609777925842],
    [74600, 195, 6.5240617806983261],
  ]

  await t.test('滑条出现之后（t>=61500）：含真实曲线，落在官方 1e-5 容差内', () => {
    for (const [time, combo, starRating] of postSliderPoints) {
      const attrs = byTime.get(time)
      assert.ok(attrs, `缺少 t=${time} 的快照`)
      assert.equal(attrs!.maxCombo, combo, `t=${time} 的 maxCombo`)
      assert.ok(Math.abs(attrs!.starRating - starRating) < OFFICIAL_TOLERANCE, `t=${time} 的星级 ${attrs!.starRating} 与期望 ${starRating} 相差过大`)
    }
  })
})

test('逐时刻星级收敛到总星级：TestTimedExtended 最后一条快照与整谱 calculateOsuDifficulty 逐字段相等（官方 TestTimedExtended 隐藏不变量）', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const timed = calculateOsuDifficultyTimed(beatmap, [])
  const total = await calculateOsuDifficulty(beatmap, [])
  assert.deepEqual(timed[timed.length - 1].attributes, total)
})

test('逐时刻星级收敛到总星级：DT 变体同样成立', async () => {
  const beatmap = loadFixture('diffcalc-test')
  const timed = calculateOsuDifficultyTimed(beatmap, ['DT'])
  const total = await calculateOsuDifficulty(beatmap, ['DT'])
  assert.deepEqual(timed[timed.length - 1].attributes, total)
})

// ---------------------------------------------------------------------------
// 真实谱面 801165：动态拉取 + 本地缓存（gitignored，`.tmp/` 已被仓库根 .gitignore 覆盖）+ 无网跳过。
// 官方 golden：TestCase(6.3059767387139756d, 2359, "801165")（OsuDifficultyCalculatorTest.cs）。
// ---------------------------------------------------------------------------

const REALWORLD_BEATMAP_ID = 801165
const REALWORLD_EXPECTED_STAR_RATING = 6.3059767387139756
const REALWORLD_EXPECTED_MAX_COMBO = 2359

async function fetchRealWorldBeatmapText(id: number): Promise<string> {
  const cacheDir = fileURLToPath(new URL('../../../.tmp/beatmap-cache/', import.meta.url))
  const cachePath = join(cacheDir, `${id}.osu`)

  if (existsSync(cachePath)) return readFileSync(cachePath, 'utf8')

  // 公开端点，无需鉴权；8s 超时避免在真正无网环境里把整条测试拖到 node:test 的默认超时。
  const response = await fetch(`https://osu.ppy.sh/osu/${id}`, { signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching beatmap ${id}`)
  const text = await response.text()

  mkdirSync(dirname(cachePath), { recursive: true })
  writeFileSync(cachePath, text, 'utf8')
  return text
}

test('真实谱面 801165：动态拉取 + 本地缓存 + 无网跳过', async (t) => {
  let text: string
  try {
    text = await fetchRealWorldBeatmapText(REALWORLD_BEATMAP_ID)
  } catch (error) {
    t.skip(`无网络访问（或拉取失败），跳过真实谱面用例：${error instanceof Error ? error.message : String(error)}`)
    return
  }

  const beatmap = parseBeatmap(text, { onWarning: () => {} })
  const attrs = await calculateOsuDifficulty(beatmap, [])

  // maxCombo 精确匹配——连击数只取决于物件计数与滑条 tick 生成。
  assert.equal(attrs.maxCombo, REALWORLD_EXPECTED_MAX_COMBO)
  assert.ok(Math.abs(attrs.starRating - REALWORLD_EXPECTED_STAR_RATING) < OFFICIAL_TOLERANCE)
})
