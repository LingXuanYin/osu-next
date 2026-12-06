// 22c 号票验收：四个难度计算器对照**官方实跑 oracle**（`src/difficulty/fixtures/oracle/`，由
// `tools/ref/diffcalc-oracle/` 编译钉住版本 `2026.1117.0-lazer` 的官方代码实际运行得出，字段说明见该目录的
// `README.md`）。oracle JSON 在本票只读；数字在测试运行时从 JSON 读，测试里不抄任何一个值。
//
// - 容差：星级沿用 ppy `DifficultyCalculatorTest.CHECK_PRECISION = 0.00001`（与各 `calculator.test.mts`
//   相同），最大连击精确相等。
// - 调用走产品入口 `getDifficultyCalculator(mode).calculate(原谱, mods)`：调用方传**原谱**，mods 在计算器内部
//   按官方顺序施加（D112 HR/EZ、catch HR 偏移，D114 AP）。另有一条走 worker 消息路径
//   （`buildWorkerRequest` → `handleDifficultyWorkerRequest`），证明后台线程算的是同一个数。
// - **转谱行不进验收**（票面「A 段完成与 B 段裁定」第 1 条）：`difficulty.json` 里 osu! 谱转 taiko / mania
//   的行只作参考——所有者 Q4 裁定不做转谱（spec 1471 行），本仓难度代码也没有这两条路径。catch 留在验收里：
//   catch 原生谱本来就是 osu! 格式物件、走转谱路径，osu!→catch 的行与产品路径相同。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { Beatmap } from '../beatmap/types.ts'
import { getDifficultyCalculator } from './registry.ts'
import { buildWorkerRequest } from './workerClient.ts'
import { handleDifficultyWorkerRequest } from './worker.ts'
import { buildTaikoBeatmapModel } from './taiko/objectModel.ts'
import type { DifficultyAttributes, RulesetId } from './types.ts'
import { coreModsForRuleset, EXCLUSION_GROUPS } from '../mods/catalogue.ts'
import { challengeExclusionGroupsForRuleset, challengeModsForRuleset } from '../mods/challengeCatalogue.ts'

/** ppy `DifficultyCalculatorTest.CHECK_PRECISION`。 */
const CHECK_PRECISION = 1e-5

const REPO_ROOT = new URL('../../', import.meta.url)
const ORACLE_DIR = new URL('./fixtures/oracle/', import.meta.url)

interface OracleMod {
  readonly acronym: string
}

interface DifficultyEntry {
  readonly fixture: string
  readonly sourceRuleset: RulesetId
  readonly targetRuleset: RulesetId
  readonly mods: readonly OracleMod[]
  readonly starRating?: number
  readonly maxCombo?: number
  readonly difficultyCalculatorVersion?: number
  readonly error?: string
}

interface TaikoPlayableObject {
  readonly type: string
  readonly startTime: number
  readonly endTime: number
}

interface PlayableJob<TObject> {
  readonly fixture: string
  readonly sourceRuleset: RulesetId
  readonly targetRuleset: RulesetId
  readonly mods: readonly OracleMod[]
  readonly objects: readonly TObject[]
}

function readOracle<T>(name: string): T {
  return JSON.parse(readFileSync(fileURLToPath(new URL(name, ORACLE_DIR)), 'utf8')) as T
}

const parsed = new Map<string, Beatmap>()
/** 每次返回同一个解析结果——顺带验证计算器不改写调用方传进来的原谱（见下面「不改写原谱」一条）。 */
function loadFixture(repoRelativePath: string): Beatmap {
  let beatmap = parsed.get(repoRelativePath)
  if (!beatmap) {
    beatmap = parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
    parsed.set(repoRelativePath, beatmap)
  }
  return beatmap
}

const acronyms = (mods: readonly OracleMod[]): string[] => mods.map((m) => m.acronym)
const label = (e: { fixture: string; sourceRuleset: RulesetId; targetRuleset: RulesetId; mods: readonly OracleMod[] }): string =>
  `${e.targetRuleset}${e.sourceRuleset === e.targetRuleset ? '' : ` (${e.sourceRuleset}→${e.targetRuleset})`} ${e.fixture.split('/').pop()} [${acronyms(e.mods).join('+') || 'nomod'}]`

const isConvert = (e: { sourceRuleset: RulesetId; targetRuleset: RulesetId }): boolean => e.sourceRuleset !== e.targetRuleset
/** 验收范围：四个 ruleset 的原生谱 + catch 的全部行（见文件头）。 */
const inAcceptance = (e: { sourceRuleset: RulesetId; targetRuleset: RulesetId }): boolean => !isConvert(e) || e.targetRuleset === 'catch'

const difficulty = readOracle<{
  generator: { officialCommit: string }
  officialMods: Readonly<Record<RulesetId, readonly string[]>>
  entries: readonly DifficultyEntry[]
}>('difficulty.json')
const accepted = difficulty.entries.filter(inAcceptance)
const excluded = difficulty.entries.filter((e) => !inAcceptance(e))

function assertMatchesOracle(e: DifficultyEntry, attrs: DifficultyAttributes): void {
  assert.equal(typeof e.starRating, 'number', `oracle 这一行没有星级（error=${e.error ?? '无'}）`)
  const diff = attrs.starRating - e.starRating!
  assert.ok(Math.abs(diff) <= CHECK_PRECISION, `${label(e)}：星级 ours=${attrs.starRating} oracle=${e.starRating} diff=${diff}`)
  assert.equal(attrs.maxCombo, e.maxCombo, `${label(e)}：最大连击`)
}

test('oracle 来自钉住版本，计算器版本戳与官方 DifficultyCalculator.Version 一致', () => {
  assert.ok(difficulty.generator.officialCommit.startsWith('078f5a22'), `officialCommit=${difficulty.generator.officialCommit}`)
  for (const e of accepted) {
    assert.equal(getDifficultyCalculator(e.targetRuleset).version, e.difficultyCalculatorVersion, label(e))
  }
})

test('转谱行被排除且只排除 osu!→taiko、osu!→mania：所有者 Q4 裁定不做转谱（spec 1471 行），本仓难度代码没有这两条路径', () => {
  assert.ok(excluded.length > 0, '前提：oracle 里有转谱参考行')
  for (const e of excluded) {
    assert.ok(isConvert(e), label(e))
    assert.equal(e.sourceRuleset, 'osu', label(e))
    assert.ok(e.targetRuleset === 'taiko' || e.targetRuleset === 'mania', label(e))
  }
  // catch 的 osu! 格式谱留在验收里（catch 原生谱本来就走这条转谱路径）。
  assert.ok(accepted.some((e) => isConvert(e) && e.targetRuleset === 'catch'), 'osu!→catch 的行应当在验收范围内')
})

test('验收覆盖面：四个 ruleset 的原生谱 × 本仓 mod 面板上的每个 mod，外加 HR+DT、EZ+HT、HD+FL、HD+HR、HD+DT（互斥的不要求）', () => {
  // 与 tools/ref/diffcalc-oracle/run.mjs 的 exclusive() 同一写法：两者同在任一张互斥表的一组里即互斥。
  const exclusive = (r: RulesetId, a: string, b: string): boolean =>
    [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(r)].some((g) => g.includes(a) && g.includes(b))
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    const native = accepted.filter((e) => e.targetRuleset === mode && !isConvert(e))
    assert.ok(native.length > 0, `${mode} 没有原生谱的行`)
    // 22f：RD 不在默认 oracle 里——它的 Seed 缺省为空，官方每次处理谱面都随机抽一个（`Seed.Value ??= RNG.Next()`），没有可复现的星级；RD 的行在 `--profile 22f`（每个作业都带种子）。
    // 与 run.mjs 的 SEED_DEPENDENT 同一条。
    // 本仓面板上、oracle 所钉官方版本里还没有的 mod（官方后来才加的）不要求有行：oracle 生成时跳过这类作业（README「作业矩阵」），
    // 判据是 difficulty.json 头部的 officialMods（官方各 ruleset 的 CreateAllMods）。
    const panel = [...coreModsForRuleset(mode), ...challengeModsForRuleset(mode)]
      .map((m) => m.acronym)
      .filter((a) => a !== 'RD' && difficulty.officialMods[mode].includes(a))
    const required: string[][] = [[], ...panel.map((a) => [a]), ['HR', 'DT'], ['EZ', 'HT']]
    // 与 run.mjs 的 modSets 同一条件（22h-3c、22h-3d）：两者都在面板上，且不互斥。
    if (panel.includes('HD') && panel.includes('FL') && !exclusive(mode, 'HD', 'FL')) required.push(['HD', 'FL'])
    if (panel.includes('HD') && panel.includes('HR') && !exclusive(mode, 'HD', 'HR')) required.push(['HD', 'HR'])
    if (panel.includes('HD') && panel.includes('DT') && !exclusive(mode, 'HD', 'DT')) required.push(['HD', 'DT'])
    for (const fixture of new Set(native.map((e) => e.fixture))) {
      for (const mods of required) {
        const key = mods.join('+')
        assert.ok(
          native.some((e) => e.fixture === fixture && acronyms(e.mods).join('+') === key),
          `${mode} ${fixture} 缺 mods=[${key || 'nomod'}] 的 oracle 行`,
        )
      }
    }
  }
})

for (const e of accepted) {
  test(`${label(e)}：星级在 1e-5 内、最大连击精确（产品入口 calculate(原谱, mods)）`, async () => {
    const attrs = await getDifficultyCalculator(e.targetRuleset).calculate(loadFixture(e.fixture), acronyms(e.mods))
    assertMatchesOracle(e, attrs)
  })
}

test('worker 消息路径（结构化克隆后的原谱 + mods）算出同样与 oracle 一致的结果', async () => {
  let id = 0
  for (const e of accepted) {
    const request = structuredClone(buildWorkerRequest(++id, loadFixture(e.fixture), e.targetRuleset, acronyms(e.mods)))
    const response = await handleDifficultyWorkerRequest(request)
    assert.ok(response.ok, `${label(e)}：worker 报错 ${response.ok ? '' : response.error}`)
    assertMatchesOracle(e, response.attributes as DifficultyAttributes)
  }
})

test('计算器不改写调用方传进来的原谱（HR 的标量与翻转只作用在内部的可玩谱面上）', async () => {
  const fixtures = [...new Set(accepted.map((e) => `${e.targetRuleset}|${e.fixture}`))]
  for (const key of fixtures) {
    const [mode, fixture] = key.split('|') as [RulesetId, string]
    const raw = loadFixture(fixture)
    const before = JSON.stringify({ difficulty: raw.difficulty, hitObjects: raw.hitObjects })
    await getDifficultyCalculator(mode).calculate(raw, ['HR'])
    await getDifficultyCalculator(mode).calculate(raw, ['EZ'])
    assert.equal(JSON.stringify({ difficulty: raw.difficulty, hitObjects: raw.hitObjects }), before, `${key} 的原谱被改写`)
  }
})

// D113 的难度路径一半：`src/difficulty/taiko/objectModel.ts` 自己的鼓卷时长（与游玩转谱分开的一份实现）
// 也要与官方转谱逐个一致。星级对鼓卷时长不敏感（该文件头注释），所以这里直接比时长。
const playableTaiko = readOracle<{ jobs: readonly PlayableJob<TaikoPlayableObject>[] }>('playable-taiko.json')
for (const job of playableTaiko.jobs.filter((j) => !isConvert(j) && j.mods.length === 0)) {
  test(`taiko 难度物件模型 ${job.fixture.split('/').pop()}：每个物件的起止时间等于官方转谱（VELOCITY_MULTIPLIER 是 float，D113）`, () => {
    const model = buildTaikoBeatmapModel(loadFixture(job.fixture))
    assert.equal(model.objects.length, job.objects.length)
    job.objects.forEach((o, i) => {
      const u = model.objects[i]!
      assert.equal(u.kind === 'hit', o.type === 'Hit', `#${i} 类型`)
      assert.equal(u.startTime, o.startTime, `#${i} 起始时间`)
      assert.equal(u.endTime, o.endTime, `#${i}（${o.type}）结束时间`)
    })
  })
}
