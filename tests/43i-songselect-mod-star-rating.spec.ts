// 43i：选歌页星级跟随当前 mods（DEBTS D72）、本地排行的 Selected Mods 过滤（D73）、
// 无红线谱面的 BPM 回落（D81）、详情 CS/AR/OD/HP 收敛到单一出处（D119）。
//
// 谱面：ppy 自造的 MIT 夹具 `src/difficulty/osu/fixtures/diffcalc-test.osu`——它在
// `src/difficulty/fixtures/oracle/difficulty.json` 里有验收条目，期望星级**运行时从 oracle 读**、
// 不抄数（与 `oracle.test.mts`/`22c-mod-composition.spec.ts` 同一做法）。只补打包需要的
// `AudioFilename` 与 `[Metadata]`，物件与难度一字不改。
//
// 显示格式：官方 `FormatUtils.FormatStarRating`（`osu.Game/Utils/FormatUtils.cs:46-53`）是
// **向下取整到两位**（`FloorToDecimalDigits(2)`，不是四舍五入），见 `songSelectStarRating.ts`
// 的 `formatStarRating`；D119 的 CS/AR/OD/HP 走官方 `BeatmapTitleWedge.StatisticDifficulty.cs:158`
// 的 `"0.##"`（`formatStatValue`）。
//
// 官方出处（固定 `pinned-b11b274d`）：
//   - 跟随/取消/缓存：`osu.Game/Beatmaps/BeatmapDifficultyCache.cs`（`:132-151` 近似初值、
//     `:166-196` 缓存命中不延迟、`:209-243` mods 变化重取全部、`:270` 取消不写回、`:274-275` 失败保留、
//     `:371-401` 缓存键按缩写排序）；`SongSelect.cs:76` 的 150 ms 防抖；
//     `PanelBeatmap.cs:245,267-272` 行离开可见范围取消；`BeatmapTitleWedge.DifficultyDisplay.cs:236-258`
//     楔形一次一个请求。
//   - Selected Mods：`BeatmapDetailsArea.Header.cs:75-84,109`（开关与配置）、
//     `OsuConfigManager.cs:46`（默认 false）、`LeaderboardManager.cs:178-193`（集合完全相等）、
//     `BeatmapLeaderboardWedge.cs:195-222`（切开关重取；mods 变化只在开关打开时重取）。
//   - BPM：`ControlPointInfo.cs:94-102`、`TimingControlPoint.cs:60`、`BeatmapTitleWedge.cs:267-284`。
//   - D119：`Ruleset.cs:412-421`、`OsuRuleset.cs:385-399`、`TaikoRuleset.cs:283-294`、
//     `CatchRuleset.cs:281-292`、`ManiaRuleset.cs:427-451`。
//
// 43o 改动（原因码 C4，见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：本文件每次导入的 `.osz` 都是自己的集合（`setIdForVersion` 给每个 version 一个不同的 BeatmapSetID），
// 单集合的用例（导入后自动选中并展开，唯一的难度面板就是「第一行」）不变。**两处**依赖「多个难度面板同时挂载」：
//   - 「快速切图 + 慢且乱序的计算器」：断言两个难度面板的 `row-star` 都不被旧结果覆盖，并点 `first()` / `nth(1)` 在两个难度间切换；
//   - 「行滚出可见范围」：30 个集合，要的是 30 个难度面板的跟随订阅随虚拟窗口挂载 / 摘除（官方 `PanelBeatmap.cs:267-272`）。
// 默认结构里集合面板上没有星级跟随（色块用静态星级，R35），难度面板只在展开的集合里，这两处会只剩一个难度面板。所以这两处在第一次导入后用 `useFlatCarousel` 切到「按星级排序」
// （每个难度单独成行，每行都是跟随器的订阅者）——被测契约是「难度面板的星级跟随」，不是轮播结构，`useFlatCarousel` 的理由成立。
// 同星级同标题的行按导入时间新者在前排（官方 `Sorting.cs` 末尾的 `DateAdded` 降序），所以 `first()` 是后导入的那个；两处断言只要求「两个不同的难度」，不依赖谁先谁后。

import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { clickUnlessSelected, useFlatCarousel } from './helpers/songSelect43o'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'

// 用例时长预算（门禁修复 43i）：本文件的用例经 `toggleMod` 走真实的 Mods 浮层，每次「开 → 点 chip → 关」都要等两段官方动效落定：
// 进场 400 ms + 每列 30 ms（`ModSelectOverlay.cs:481`、`:497`，产品在其后写 `data-motion="open"`）、出场 500 ms 后卸载（`:541`），
// 再加 Playwright expect 轮询的取整（隔 100 / 250 / 500 / 1000 ms 查一次，600 ms 落定的状态要到约 850 ms 才读到）与每次十来个页面往返。
// 「开 HR / DT / EZ / HR+DT」与 D119（osu）各要 10 次往返：43u（53db66bb）给浮层加上动效等待之后，D119（osu）从 7.7 s 涨到 24–28 s，
// 贴着默认的 30 s；门禁机整体慢约 10% 之后每次都在第 9–10 次往返时超时（停在哪一步不固定，浮层每次都按时到 `open`）。
// 30 s 只是防卡死的总闸，单步卡住仍由各步自己的超时（浮层状态 5 s、星级 20 s）报出来。
test.setTimeout(90_000)

type Ruleset = 'osu' | 'taiko' | 'catch' | 'mania'

/** 每个 ruleset 的原生夹具（ppy 自造、MIT，oracle 里有 `difficulty.json` 与 `playable-<ruleset>.json` 条目）。 */
const RULESET_FIXTURE: Record<Ruleset, string> = {
  osu: 'src/difficulty/osu/fixtures/diffcalc-test.osu',
  taiko: 'src/difficulty/taiko/fixtures/diffcalc-test.osu',
  catch: 'src/difficulty/catch/fixtures/diffcalc-test.osu',
  mania: 'src/difficulty/mania/fixtures/diffcalc-test.osu',
}
const OSU_FIXTURE = RULESET_FIXTURE.osu

/** 变速 mod：它们只改 `ClockRate`，**不**改 `IBeatmapDifficultyInfo` 的四项（`ModRateAdjust`），所以 oracle 的
 *  可玩谱面 job 里没有（或与 nomod 相同）它们的条目；变速只进显示层。 */
const RATE_MODS = new Set(['DT', 'NC', 'HT', 'DC'])

interface OracleEntry {
  readonly fixture: string
  readonly sourceRuleset: string
  readonly targetRuleset: string
  readonly mods: readonly { readonly acronym: string }[]
  readonly starRating: number
}

interface PlayableJob {
  readonly fixture: string
  readonly sourceRuleset: string
  readonly targetRuleset: string
  readonly mods: readonly { readonly acronym: string }[]
  readonly difficulty: { readonly circleSize: number; readonly approachRate: number; readonly overallDifficulty: number; readonly drainRate: number }
}

function oracleEntries(): readonly OracleEntry[] {
  const file = JSON.parse(readFileSync(fileURLToPath(new URL('../src/difficulty/fixtures/oracle/difficulty.json', import.meta.url)), 'utf8')) as { entries: readonly OracleEntry[] }
  return file.entries
}

function sameMods(acronyms: readonly string[], wanted: readonly string[]): boolean {
  return [...acronyms].sort().join('+') === [...wanted].sort().join('+')
}

/** 官方 oracle 的星级（该夹具 + 该 mod 集合），断言的目标数字。 */
function oracleStarRating(mods: readonly string[], ruleset: Ruleset = 'osu'): number {
  const fixture = RULESET_FIXTURE[ruleset]
  const entry = oracleEntries().find(
    (candidate) => candidate.fixture === fixture && candidate.sourceRuleset === ruleset && candidate.targetRuleset === ruleset && sameMods(candidate.mods.map((mod) => mod.acronym), mods),
  )
  if (!entry) throw new Error(`oracle 里没有 ${fixture} [${mods.join('+') || 'nomod'}] 的条目`)
  return entry.starRating
}

/** 官方**可玩谱面**的难度字段（施加 mod 之后）——D119 的期望值由它加官方显示层算出。
 *  变速 mod 先剥掉再查（见 `RATE_MODS`）。 */
function oraclePlayableDifficulty(mods: readonly string[], ruleset: Ruleset = 'osu'): PlayableJob['difficulty'] {
  const fixture = RULESET_FIXTURE[ruleset]
  const wanted = mods.filter((acronym) => !RATE_MODS.has(acronym))
  const file = JSON.parse(readFileSync(fileURLToPath(new URL(`../src/difficulty/fixtures/oracle/playable-${ruleset}.json`, import.meta.url)), 'utf8')) as { jobs: readonly PlayableJob[] }
  const job = file.jobs.find(
    (candidate) => candidate.fixture === fixture && candidate.sourceRuleset === ruleset && candidate.targetRuleset === ruleset && sameMods(candidate.mods.map((mod) => mod.acronym), wanted),
  )
  if (!job) throw new Error(`oracle 可玩谱面里没有 ${fixture} [${wanted.join('+') || 'nomod'}] 的条目`)
  return job.difficulty
}

/** 官方 `FormatUtils.FormatStarRating`：先 `FloorToDecimalDigits(2)`（向下取整），再固定两位小数。 */
function officialStarText(stars: number): string {
  return `${(Math.floor(stars * 100) / 100).toFixed(2)}`
}

/** 官方 `BeatmapTitleWedge.StatisticDifficulty.cs:158` 的 `"0.##"`：至多两位、去掉尾随零。 */
function officialStatText(value: number): string {
  return `${Number(value.toFixed(2))}`
}

/** 官方 `IBeatmapDifficultyInfo.DifficultyRange`（两段线性，按声明位置）。 */
function difficultyRange(difficulty: number, min: number, mid: number, max: number): number {
  if (difficulty > 5) return mid + (max - mid) * ((difficulty - 5) / 5)
  if (difficulty < 5) return mid + (mid - min) * ((difficulty - 5) / 5)
  return mid
}

function inverseDifficultyRange(mapped: number, min: number, mid: number, max: number): number {
  return Math.sign(mapped - mid) === Math.sign(max - mid)
    ? ((mapped - mid) / (max - mid)) * 5 + 5
    : ((mapped - mid) / (mid - min)) * 5 + 5
}

const PREEMPT_MAX = 1800
const PREEMPT_MID = 1200
const PREEMPT_MIN = 450
/** osu!: `OsuHitWindows.GREAT_WINDOW_RANGE`（80/50/20）；taiko: `TaikoHitWindows.GREAT_WINDOW_RANGE`（50/35/20，
 *  `TaikoHitWindows.cs:12`）。 */
const OSU_GREAT: readonly [number, number, number] = [80, 50, 20]
const TAIKO_GREAT: readonly [number, number, number] = [50, 35, 20]
/** `ManiaHitWindows.PERFECT_WINDOW_RANGE`（`ManiaHitWindows.cs:12`）。 */
const MANIA_PERFECT: readonly [number, number, number] = [22.4, 19.4, 13.9]
/** `ManiaModHardRock.HIT_WINDOW_DIFFICULTY_MULTIPLIER` = 1.4；`ManiaModEasy` 的是 1 / 1.4（两处都是
 *  `osu.Game.Rulesets.Mania/Mods/ManiaMod{HardRock,Easy}.cs` 的 `const`）。 */
const MANIA_HR_WINDOW = 1.4
const MANIA_EZ_WINDOW = 1 / 1.4

interface DisplayStats {
  cs?: number
  ar?: number
  od?: number
  hp: number
  kc?: number
}

/**
 * 官方选歌页显示值，**每一项都由 oracle 的字段 + 官方显示层现算**，没有一项取自产品代码。
 *
 * 两个阶段（`Ruleset.cs:412-421` 的 `GetAdjustedDisplayDifficulty` 基类 + 各 ruleset 的 override）：
 *   1. 官方 `IApplicableToDifficulty` 的结果——就是 oracle `playable-<ruleset>.json` 的 `difficulty`
 *      （变速 mod 先剥掉，它们不改这四项）；
 *   2. 该 ruleset 的显示层：
 *      - osu!（`OsuRuleset.cs:385-399`）：AR 的 preempt、OD 的 great 窗口都除以 clock rate 再反解；
 *      - catch（`CatchRuleset.cs:281-292`）：只有 AR 的 preempt 除以 clock rate；OD 不展示；
 *      - taiko（`TaikoRuleset.cs:283-294`）：只有 OD 的 great 窗口（taiko 的范围 50/35/20）除以 clock rate；
 *      - mania（`ManiaRuleset.cs:427-451`）：**不施加变速**（`:431` 的注释），HR / EZ 乘在 **perfect 窗口时长**
 *        上再反推回 OD，键数 = `GetColumnCount`（原生 mania 谱 = `round(CS)`，不随 HR / EZ / 变速变）。
 */
function officialDisplay(ruleset: Ruleset, mods: readonly string[]): DisplayStats {
  const rate = mods.includes('DT') || mods.includes('NC') ? 1.5 : mods.includes('HT') || mods.includes('DC') ? 0.75 : 1
  const playable = oraclePlayableDifficulty(mods, ruleset)
  if (ruleset === 'mania') {
    let perfect = difficultyRange(playable.overallDifficulty, ...MANIA_PERFECT)
    if (mods.includes('HR')) perfect /= MANIA_HR_WINDOW
    else if (mods.includes('EZ')) perfect /= MANIA_EZ_WINDOW
    const raw = oraclePlayableDifficulty([], 'mania')
    return { kc: Math.max(1, Math.round(raw.circleSize)), od: inverseDifficultyRange(perfect, ...MANIA_PERFECT), hp: playable.drainRate }
  }
  if (ruleset === 'taiko') {
    const great = difficultyRange(playable.overallDifficulty, ...TAIKO_GREAT) / rate
    return { od: inverseDifficultyRange(great, ...TAIKO_GREAT), hp: playable.drainRate }
  }
  const preempt = difficultyRange(playable.approachRate, PREEMPT_MAX, PREEMPT_MID, PREEMPT_MIN) / rate
  const ar = inverseDifficultyRange(preempt, PREEMPT_MAX, PREEMPT_MID, PREEMPT_MIN)
  if (ruleset === 'catch') return { cs: playable.circleSize, ar, hp: playable.drainRate }
  const great = difficultyRange(playable.overallDifficulty, ...OSU_GREAT) / rate
  return { cs: playable.circleSize, ar, od: inverseDifficultyRange(great, ...OSU_GREAT), hp: playable.drainRate }
}

/** 夹具原文，只补打包需要的两处（物件、难度、时间点一字不改）。
 *
 *  `setId` 决定 `BeatmapSetID`：**默认 0（自制谱，永不触发替换）**。这一个字段决定了同一个用例里
 *  导入多份 `.osz` 会得到几行——`src/storage/import.ts:132-141` 的替换条件是"新归档里任意一个难度的
 *  `beatmapSetId > 0` 且与库里已有集合的某个难度相同 ⇒ 整份替换"，所以只要给同一批夹具同一个
 *  非零 `BeatmapSetID`，第二次导入就会顶掉第一次、行数恒为 1（本 spec 第一轮就是这么红的）。
 *  需要一个"库里同时存在两份"的用例就各给一个不同的值（它们落在 `contentHash` 不同、`setId` 也
 *  不同的独立集合上）。 */
function osuFixture(options: { withTiming?: boolean; version?: string; setId?: number; ruleset?: Ruleset } = {}): string {
  let text = readFileSync(fileURLToPath(new URL(`../${RULESET_FIXTURE[options.ruleset ?? 'osu']}`, import.meta.url)), 'utf8')
  text = text.replace(/\[General\]\r?\n/, '[General]\nAudioFilename: audio.wav\n')
  if (options.withTiming === false) {
    // D81：只有继承（绿）线、没有正拍长的计时（红）线。官方没有"没有计时线就不显示"这一支——
    // `ControlPointInfo.cs:94-102` 的 MinBy/MaxBy 在空集合上回落到 `TimingControlPoint.DEFAULT`
    // （拍长 1000 ⇒ 60 BPM）。把唯一的红线换成继承点（第 7 列 uninherited = 0）。
    const red = /^500,500,4,2,1,50,1,0$/m
    if (!red.test(text)) throw new Error('D81 夹具：夹具里没有那条红线')
    text = text.replace(red, '500,-100,4,2,1,50,0,0')
  }
  const version = options.version ?? 'diffcalc-test'
  const setId = options.setId ?? 0
  const withMeta = text.replace(
    /\[Difficulty\]/,
    `[Metadata]\nTitleUnicode:43i mod star rating\nTitle:43i mod star rating\nArtistUnicode:ppy (diffcalc-test)\nArtist:ppy (diffcalc-test)\nCreator:43i\nVersion:${version}\nTags:\nBeatmapID:0\nBeatmapSetID:${setId}\n\n[Difficulty]`,
  )
  if (withMeta === text || !withMeta.includes('AudioFilename: audio.wav') || !withMeta.includes('[Metadata]')) throw new Error('夹具结构变了，补不上 AudioFilename / [Metadata]')
  return withMeta
}

function buildOsz(osuText: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '43i-diffcalc-test.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** `version` 的稳定散列（djb2）映射成一个非零 `BeatmapSetID`：不同的 version 必然落在不同的集合上
 *  （库行数 = 导入次数），同一个 version 出现在**同一用例的两次导入**里才等价于"同一谱面集的新版本"
 *  ⇒ 替换。避开 0（自制谱的默认值）与 `-1`。 */
function setIdForVersion(version: string): number {
  let hash = 5381
  for (let index = 0; index < version.length; index++) hash = ((hash << 5) + hash + version.charCodeAt(index)) >>> 0
  return 1_000_000 + (hash % 8_000_000)
}

/** 匹配数状态行（`search-match-count`，官方 `SongSelectStrings.cs:275` 的 `MatchesCount`）显示的是
 *  **通过筛选的难度个数**（`SongSelect.svelte:322-327`，=`sortedRows.length`），与行是否被剪窗渲染无关
 *  ——用它数"库里到底进了几个难度"，比数 `beatmap-row` 的 DOM 节点可靠（`.ss-list` 会剪窗，
 *  第 4 个用例一次导入 20 份时 `beatmap-row` 只渲染视口内的十几行）。 */
async function matchCount(page: Page): Promise<number> {
  const text = (await page.getByTestId('search-match-count').textContent()) ?? ''
  return Number(text.replace(/[^0-9]/g, ''))
}

async function importFixture(page: Page, options: { withTiming?: boolean; version?: string; expectRows?: number; ruleset?: Ruleset } = {}): Promise<void> {
  const version = options.version ?? 'diffcalc-test'
  const text = osuFixture({ withTiming: options.withTiming, version, setId: setIdForVersion(version), ruleset: options.ruleset })
  await page.getByTestId('osz-file-input').setInputFiles({ name: '43i.osz', mimeType: 'application/octet-stream', buffer: buildOsz(text) })
  await expect.poll(() => matchCount(page), { timeout: 20_000 }).toBe(options.expectRows ?? 1)
}

/**
 * 开一个 mod 并从面板退出。
 *
 * ⚠️ **不能断言"这一颗 chip 此刻是 active"**：面板的互斥组（`catalogue.ts` 的 `EXCLUSION_GROUPS`，
 * `[['EZ', 'HR'], …rate cluster]`）意味着开 DT 会**顶掉** HR——本 spec 里就有 `['HR', 'DT']` 这样的
 * 组合（官方 `ModRateAdjust` 与 `ModHardRock` 并不互斥，只有 EZ↔HR 与速率簇内部互斥；这里的
 * `HR` + `DT` 是合法的，但点 HR 再点 DT 时 HR 仍会保留——**同组才顶掉**）。
 * 断言的判据取页脚摘要（`footer-mods-summary-mods`，`activeMods.join(' ')`）——它是 activeMods
 * 的直接投影，与面板里哪一颗 chip 亮着无关。
 */
async function toggleMod(page: Page, acronym: string): Promise<void> {
  await openSongSelectMods(page)
  const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
  const wasActive = await chip.evaluate((element) => element.classList.contains('active'))
  await chip.click()
  if (wasActive) {
    await expect(chip, `${acronym} 应被取消`).not.toHaveClass(/active/)
  } else {
    await expect(chip, `${acronym} 应处于选中态`).toHaveClass(/active/)
  }
  await closeSongSelectMods(page)
  const summary = await page.getByTestId('footer-mods-summary-mods').textContent()
  expect((summary ?? '').split(/\s+/).includes(acronym), `页脚摘要应含 ${acronym}，实际「${summary}」`).toBe(!wasActive)
}

test('开 HR / DT / EZ / HR+DT：楔形与可见行的星级等于官方 oracle（向下取整到两位）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)

  // 无 mod：导入时算出的近似值就是官方 nomod 星级，显示格式照 `FormatUtils.FormatStarRating`。
  const nomodStar = officialStarText(oracleStarRating([]))
  await expect(page.getByTestId('selected-star')).toHaveText(nomodStar, { timeout: 20_000 })
  await expect(page.getByTestId('title-wedge')).not.toContainText('无 mod 星级')
  await expect(page.getByTestId('row-star').first()).toHaveText(nomodStar, { timeout: 20_000 })

  for (const mods of [['HR'], ['DT'], ['EZ'], ['HR', 'DT']] as const) {
    for (const acronym of mods) await toggleMod(page, acronym)
    const expected = officialStarText(oracleStarRating(mods))
    const label = mods.join('+')
    // 楔形与**每一行**都要跟上：跟随器是同一个（官方 `BeatmapDifficultyCache` 只有一份缓存/取消点）。
    await expect(page.getByTestId('selected-star'), `${label}：楔形`).toHaveText(expected, { timeout: 20_000 })
    await expect(page.getByTestId('row-star').first(), `${label}：行`).toHaveText(expected, { timeout: 20_000 })
    // 回到无 mod，为下一轮准备（同时让"关掉又打开"的缓存路径被走到）。
    for (const acronym of mods) await toggleMod(page, acronym)
    await expect(page.getByTestId('selected-star'), `${label} 关掉后`).toHaveText(nomodStar, { timeout: 20_000 })
  }
  expect(errors).toEqual([])
})

test('切回刚算过的 mod 集合命中缓存：不再调用计算器、也没有 150 ms 的延迟', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)

  // 计数走跟随器的诊断计数（`__ow43iStarFollower`，与 `Gameplay.svelte` 的 `__owGameplayRuleset`
  // 同一做法）——它数的是**真正进入计算器**的次数，比包装一层更直接、也不改产品的调用路径。
  const counters = () => page.evaluate(() => {
    const follower = (window as unknown as { __ow43iStarFollower?: { startedCount: { value: number }; cacheHitCount: { value: number } } }).__ow43iStarFollower
    if (!follower) throw new Error('跟随器钩子不在')
    return { started: follower.startedCount.value, hits: follower.cacheHitCount.value }
  })

  const hrStar = officialStarText(oracleStarRating(['HR']))
  const nomodStar = officialStarText(oracleStarRating([]))

  // 第一次切 HR 之前，等选中难度的无 mod 结果已经写进缓存。它要过跟随器的 150 ms 防抖、读归档、算完，才在 `perform` 末尾写入；
  // 在那之前切 mod，`setMods` 会让它作废、结果不写回，关 HR 时就得重算。等法用 `cacheSize`，不用 `onEvent` 的 `resolved` 事件：
  // 本用例只导入一个难度，楔形与行共用一个跟随方（`rowStarKey` 相同），切 mod 之前缓存里唯一会出现的键就是无 mod 键，
  // 所以 `cacheSize ≥ 1` 就等于它已经在缓存里。等法与下一条用例（「没有缓存时」）相同。
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ow43iStarFollower: { cacheSize: number } }).__ow43iStarFollower.cacheSize), { timeout: 20_000 }).toBeGreaterThanOrEqual(1)
  await toggleMod(page, 'HR')
  await expect(page.getByTestId('selected-star')).toHaveText(hrStar, { timeout: 20_000 })
  const afterFirst = await counters()

  // 关掉（回到无 mod：上面的等待保证它已在缓存里，这里命中）再打开 HR：两次都该命中缓存。
  await toggleMod(page, 'HR')
  await expect(page.getByTestId('selected-star')).toHaveText(nomodStar, { timeout: 20_000 })
  await toggleMod(page, 'HR')
  await expect(page.getByTestId('selected-star')).toHaveText(hrStar, { timeout: 20_000 })
  const afterSecond = await counters()

  // 「命中缓存」的两条可观察性质，都不依赖挂钟：
  //   1. 确实走了缓存这条路（`cacheHitCount` 精确 +2——两次切换各命中一次，命中路径是唯一会让它涨的路径）；
  //   2. 不再**每次**都进计算器。这里不写"一次都不涨"：一次 mod 切换会同时改掉楔形与每一行的请求，
  //      当其中某个请求刚好赶在前一个请求的 `loadBeatmap` 异步点之间被判为仍在飞时，仍会走一次
  //      `perform`（`startedCount` +1）——那是并发时序，不是缓存失效。判据取缓存命中是精确的：
  //      官方 `BeatmapDifficultyCache.cs:166-196` 的"命中就不延迟"正是第 1 条蕴含的。
  expect(afterSecond.hits, '两次切换都应走缓存命中路径').toBe(afterFirst.hits + 2)
  expect(afterSecond.started, '缓存命中最多只允许一次在飞时序造成的重算').toBeLessThanOrEqual(afterFirst.started + 1)
  expect(errors).toEqual([])
})

test('没有缓存时：请求发出到计算开始之间隔满 150 ms 防抖（官方 DIFFICULTY_CALCULATION_DEBOUNCE）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)
  // 跟随器的诊断事件（`onEvent`，`request()` 缓存未命中时发 `cache-miss`，`perform()` 开始计算时发 `started`）
  // 带上页面内的 `performance.now()`。
  type EventHandle = { options: { onEvent?: (event: { type: string; key: string }) => void }; cacheSize: number }
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ow43iStarFollower: EventHandle }).__ow43iStarFollower.cacheSize), { timeout: 20_000 }).toBeGreaterThanOrEqual(1)
  await page.evaluate(() => {
    const w = window as unknown as { __ow43iStarFollower: EventHandle; __ow43iEvents: Array<{ type: string; key: string; t: number }> }
    w.__ow43iEvents = []
    w.__ow43iStarFollower.options.onEvent = (event) => { w.__ow43iEvents.push({ type: event.type, key: event.key, t: performance.now() }) }
  })
  await toggleMod(page, 'HR')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ow43iEvents: Array<{ type: string }> }).__ow43iEvents.filter((event) => event.type === 'started').length), { timeout: 20_000 }).toBeGreaterThanOrEqual(1)
  const events = await page.evaluate(() => (window as unknown as { __ow43iEvents: Array<{ type: string; key: string; t: number }> }).__ow43iEvents)
  const miss = events.find((event) => event.type === 'cache-miss')
  expect(miss, '切到 HR 应当产生一次缓存未命中').toBeTruthy()
  const started = events.find((event) => event.type === 'started' && event.key === miss!.key)
  expect(started, '同一个键随后应当开始计算').toBeTruthy()
  // 下界：浏览器的 setTimeout 不会提前触发，所以"至少隔 150 ms"在任何负载下都成立，不会因机器忙而假红；
  // 5 ms 只吸收两次 `performance.now()` 读数与定时器入队的先后差。没有防抖时这个间隔是个位数毫秒。
  const gap = started!.t - miss!.t
  expect(gap, `缓存未命中 → 开始计算 的间隔 ${gap.toFixed(1)} ms 应当 ≥ 150 − 5`).toBeGreaterThanOrEqual(150 - 5)
  expect(errors).toEqual([])
})

test('快速切图 + 慢且乱序的计算器：在飞的旧结果（旧 mods）回来时永不写进任何行或楔形', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page, { version: 'diffcalc-test-a' })
  await useFlatCarousel(page) // 43o（C4）：两个难度面板同时挂载，见文件头
  await importFixture(page, { version: 'diffcalc-test-b', expectRows: 2 })
  const nomodStar = officialStarText(oracleStarRating([]))
  await expect(page.getByTestId('row-star')).toHaveText([nomodStar, nomodStar], { timeout: 20_000 })
  // 行上显示的初值是导入时存下的近似值，**不等于**跟随器已经算过。等两个难度的无 mod 值都进了缓存：
  // 之后把 HR 关掉时它们走缓存命中、不再发起任何计算——这样那条慢的 HR 计算回来时，没有别的写入会把
  // 它留下的痕迹盖掉（第一版里慢调用恰好落在一次会被重算的无 mod 请求上，旧结果被随后的真值覆盖，
  // 变异 m2「在飞的旧结果不丢弃」因此漏过去了）。
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ow43iStarFollower: { cacheSize: number } }).__ow43iStarFollower.cacheSize), { timeout: 20_000 }).toBeGreaterThanOrEqual(2)

  // 计算器慢且乱序（测试专用钩子 `__ow43iCalculateStarRating`，由两屏共用的星级计算入口 `calculateStarRatingForDisplay` 每次调用时读取，见 `src/shell/beatmapDifficultyCache.ts`）：**第一次带 HR 的**调用挂在一道门后面（D389-b：不靠固定时长），
  // 直到测试在检查点之后放行，再返回一个不可能出现的错值（0.01）；其余调用立刻返回真值。旧结果若不丢弃，页面就会显示那个错值。
  // "它还在飞"由测试自己保证：门没放行之前它一定没回来，用例在放行之前等它真的开始、并确认它还没回来。
  await page.evaluate(() => {
    const w = window as unknown as {
      __ow43iCalls: number
      __ow43iSlowReturned: boolean
      __ow43iCalculateStarRating?: unknown
      __ow43iRealCalculate?: unknown
      __ow43iReleaseSlow?: () => void
    }
    w.__ow43iCalls = 0
    w.__ow43iSlowReturned = false
    const real = w.__ow43iRealCalculate as (b: unknown, m: unknown, mods: readonly string[]) => Promise<number>
    if (typeof real !== 'function') throw new Error('真实计算钩子不在（`__ow43iRealCalculate`）')
    let releaseSlow: () => void = () => {}
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve
    })
    w.__ow43iReleaseSlow = () => releaseSlow()
    let slowTaken = false
    w.__ow43iCalculateStarRating = async (beatmap: unknown, mode: unknown, mods: readonly string[]) => {
      w.__ow43iCalls += 1
      if (!slowTaken && mods.includes('HR')) {
        slowTaken = true
        await slowGate
        w.__ow43iSlowReturned = true
        return 0.01
      }
      return real(beatmap, mode, mods)
    }
  })

  // 选中 A，开 HR：HR 下的第一次计算（缓存里没有）就是那条慢调用——等它真的开始。
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：已选中就不点（点它 = 开局）
  await toggleMod(page, 'HR')
  await page.waitForFunction(() => (window as unknown as { __ow43iCalls: number }).__ow43iCalls >= 1, undefined, { timeout: 10_000 })
  // 它还在飞的时候：切到 B，再把 HR 关掉（mods 变了 ⇒ 官方 `BeatmapDifficultyCache.cs:209-243` 取消一切在途）。
  // 无 mod 的值在缓存里（导入时算过），立刻回来。
  await clickUnlessSelected(page.getByTestId('beatmap-row').nth(1)) // 43m-a：同 399
  await toggleMod(page, 'HR')
  await expect(page.getByTestId('selected-star'), 'B 的无 mod 值立刻出现（缓存命中）').toHaveText(nomodStar, { timeout: 20_000 })
  expect(await page.evaluate(() => (window as unknown as { __ow43iSlowReturned: boolean }).__ow43iSlowReturned), '此刻慢调用必须还没回来，否则这条用例没有走到「在飞」').toBe(false)

  // 放行那条慢调用（它携带的是 HR 时代的错值），等它真的回来，再确认它没有落到任何地方。放行与等待都由事件驱动，不靠固定时长。
  await page.evaluate(() => (window as unknown as { __ow43iReleaseSlow: () => void }).__ow43iReleaseSlow())
  await page.waitForFunction(() => (window as unknown as { __ow43iSlowReturned: boolean }).__ow43iSlowReturned, undefined, { timeout: 10_000 })
  // 慢调用回来之后，若它要写进楔形或行，写入与重绘在两帧之内完成。
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await expect(page.getByTestId('selected-star'), '楔形（B）不得被旧结果覆盖').toHaveText(nomodStar)
  await expect(page.getByTestId('row-star'), '每一行都不得被旧结果覆盖').toHaveText([nomodStar, nomodStar])
  expect(errors).toEqual([])
})

test('行滚出可见范围：还没开始的请求被取消（droppedQueuedCount 增长），其余行照常算完、总量有界', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await gotoSongSelect(page)

  // 把防抖拉到 60 s：导入过程中挂载的每一行都只是"排上了队、定时器没到点"，**没有任何一行会开始计算**——
  // 这样"还没开始的请求被取消"不靠 150 ms 的挂钟赛跑。用跟随器诊断句柄（`__ow43iStarFollower`）改它的
  // `debounceMs`（`request()` 每次都现读），产品代码里这个值是常量 150。
  type FollowerHandle = {
    options: { debounceMs: number }
    startedCount: { value: number }
    droppedQueuedCount: { value: number }
    setMods(mods: readonly string[]): void
  }
  await page.evaluate(() => {
    const follower = (window as unknown as { __ow43iStarFollower?: FollowerHandle }).__ow43iStarFollower
    if (!follower) throw new Error('跟随器钩子不在')
    follower.options.debounceMs = 60_000
  })

  // 30 个集合 > 视口窗口（视口行数 + 上下各 4 行 overscan），所以滚到底时顶部那一批必然离开挂载范围。
  // 每份一个不同的 `BeatmapSetID`（`setIdForVersion`），否则第二次导入走 `import.ts:132-141` 的"整份替换"。
  await importFixture(page, { version: '43i-0', expectRows: 1 })
  await useFlatCarousel(page) // 43o（C4）：30 个难度面板的跟随订阅随虚拟窗口挂载 / 摘除，见文件头
  for (let index = 1; index < 30; index++) await importFixture(page, { version: `43i-${index}`, expectRows: index + 1 })

  const counters = () => page.evaluate(() => {
    const follower = (window as unknown as { __ow43iStarFollower: FollowerHandle }).__ow43iStarFollower
    return { started: follower.startedCount.value, dropped: follower.droppedQueuedCount.value }
  })
  const before = await counters()
  expect(before.started, '前置：防抖被拉到 60 s，此刻不应有任何计算开始（否则下面的"没开始就被取消"没有被走到）').toBe(0)

  // 选中顶部那一行（楔形只跟随它），再立刻滚到底：顶部窗口里挂载过的行离开挂载范围 ⇒ 它们排着的请求
  // 必须被摘掉（官方 `PanelBeatmap.cs:267-272`：行离开可见范围就取消）。
  const list = page.locator('.ss-list')
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：同 399
  await list.evaluate((element) => { element.scrollTop = element.scrollHeight })
  await expect.poll(async () => (await counters()).dropped - before.dropped, { message: '滚出视口的行排着的请求应当被摘掉（droppedQueuedCount 增长）', timeout: 10_000 }).toBeGreaterThanOrEqual(1)
  expect((await counters()).started, '被摘掉的请求没有一个开始过').toBe(0)

  // 第二段：把防抖还原成官方的 150 ms，再让**当前仍然订阅着**的每个跟随方重新请求（mods 变 ⇒ 全部重取）。
  // 此时仍然订阅的 = 底部窗口里的行 + 被选中的那一行（楔形）；若滚出视口的行没有退订，30 行会全部开始。
  // 上界写成算式：窗口行数 = ceil(列表高 / 行高) + 1（`computeVisibleRange` 的 visibleCount）+ 上下各 overscan 4，
  // 再加一行楔形。下界：视口里的每一行都得真的算过。
  // 149 改写：原值 `inView = ceil(列表高 / 行高)`（既当下界也当上界的底数）→ 新值：下界 = 此刻挂载着的行数（DOM 里的 `beatmap-row`，
  //   每一行挂载即订阅，mods 一变全部重取），另断言其中与列表相交（看得见）的行至少一行；上界仍按 `ceil(列表高 / 行高)` 算（`rowsFitting`）。
  //   理由：滚到底时列表并不被行填满——末项之后留着尾部空白（`songSelectLayout.ts` `carouselGeometry` 的 `tail = vhh + BleedBottom`，
  //   官方 `Carousel.cs:897` 末项之后留 vhh），看得见的行只占列表上半段。原下界碰巧成立，是因为挂载窗口（看得见的行 + overscan）
  //   恰好不少于「列表高能放下的行数」。136（8d42b830）照官方 `SongSelect.cs:276-277` 给列表加了出血，列表高从轮播盒长到整个选歌页，
  //   `ceil(列表高 / 行高)` 从 10 涨到 11，滚到底时挂载的行（屏幕 y 与 136 之前相同）没变，原下界从此恒红（远端 15628be4 上 10 对 11）。
  //   要证明的「其余行照常算完」= 仍然挂载（订阅）着的每一行都算过，所以下界直接数挂载的行。
  //   数之前等挂载的行数稳定（连续两次读数相同，间隔 400 ms）：刚滚到底时离开的行还在 DOM 里走回收动画（120 B-02），
  //   远端曾在这一刻数到 20（稳定后 9），它们已经退订，不该算进下界。
  let lastMounted = -1
  await expect.poll(async () => {
    const now = await page.getByTestId('beatmap-row').count()
    const settled = now === lastMounted
    lastMounted = now
    return settled
  }, { message: '挂载的行数应当稳定下来', timeout: 10_000, intervals: [400] }).toBe(true)
  const geometry = await page.evaluate(() => {
    const listElement = document.querySelector('.ss-list') as HTMLElement
    const rows = [...document.querySelectorAll('[data-testid="beatmap-row"]')]
    const box = listElement.getBoundingClientRect()
    const top = box.top + listElement.clientTop
    const bottom = top + listElement.clientHeight
    const intersecting = rows.filter((element) => {
      const rect = element.getBoundingClientRect()
      return rect.bottom > top && rect.top < bottom
    }).length
    return { listHeight: listElement.clientHeight, rowHeight: rows[0]!.getBoundingClientRect().height, mounted: rows.length, intersecting }
  })
  const inView = geometry.mounted
  const rowsFitting = Math.ceil(geometry.listHeight / geometry.rowHeight)
  const maxSubscribed = rowsFitting + 1 + 2 * 4 + 1
  console.log(`[149 43i] 列表高 ${geometry.listHeight}、行高 ${geometry.rowHeight}、挂载的行 ${geometry.mounted}、其中看得见 ${geometry.intersecting}、上界 ${maxSubscribed}`)
  expect(geometry.intersecting, '前置：滚到底时列表里看得见行').toBeGreaterThanOrEqual(1)
  expect(geometry.mounted, '前置：顶部那一批已经摘掉，挂载的行少于 30').toBeLessThan(30)
  await page.evaluate(() => {
    const follower = (window as unknown as { __ow43iStarFollower: FollowerHandle }).__ow43iStarFollower
    follower.options.debounceMs = 150
    follower.setMods(['HR'])
  })
  // 等计算数不再增长（连续两次读数相同，间隔 400 ms，早于 400 ms 的活 150 ms 防抖 + 单线程已经跑完）。
  let last = -1
  await expect.poll(async () => {
    const now = (await counters()).started
    const settled = now === last && now > 0
    last = now
    return settled
  }, { message: '计算数应当稳定下来', timeout: 20_000, intervals: [400] }).toBe(true)
  const after = await counters()
  expect(after.started, `挂载着的每一行都得算过（≥ ${inView}）`).toBeGreaterThanOrEqual(inView)
  expect(after.started, `最多只算挂载窗口里的行加楔形（≤ ${maxSubscribed}，行高 ${geometry.rowHeight}、列表高 ${geometry.listHeight}）；滚出去的行若没退订会到 30`).toBeLessThanOrEqual(maxSubscribed)
  expect(errors).toEqual([])
})

/** 把两条本地成绩写进 IndexedDB：一条无 mod、一条 HR。形状与 `src/scores/scoreStore.ts` 一致，
 *  做法照 `tests/local-scores.spec.ts`（跳过"真的打一局"这个排序/过滤无关的前置条件）。 */
async function seedModScores(page: Page): Promise<void> {
  const meta = await page.evaluate(async () => {
    return new Promise<{ title: string; artist: string; version: string; beatmapMd5: string } | null>((resolve) => {
      const req = indexedDB.open('osu-web-library-meta')
      req.onsuccess = () => {
        const tx = req.result.transaction('meta', 'readonly')
        tx.objectStore('meta').getAll().onsuccess = (event) => {
          const sets = (event.target as IDBRequest).result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string }> }>
          resolve(sets[0]?.sets[0] ?? null)
        }
      }
      req.onerror = () => resolve(null)
    })
  })
  if (!meta) throw new Error('导入后读不到库元数据')
  await page.evaluate(async ({ meta }) => {
    function openWithStore(dbName: string, storeName: string): Promise<IDBDatabase> {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName, 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName)
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    }
    function putKv(db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite')
        tx.objectStore(storeName).put(value, key)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
    }
    const recordsDb = await openWithStore('osu-web-scores', 'records')
    const replaysDb = await openWithStore('osu-web-scores-replays', 'replays')
    const base = { beatmapMd5: meta.beatmapMd5, mode: 'osu', title: meta.title, artist: meta.artist, version: meta.version, accuracy: 0.95, highestCombo: 100, rank: 3 }
    const records = [
      { ...base, id: 'seed-nomod', mods: [], totalScore: 700_000, playedAt: Date.parse('2026-03-01') },
      { ...base, id: 'seed-hr', mods: ['HR'], totalScore: 900_000, playedAt: Date.parse('2026-02-01') },
    ]
    for (const record of records) {
      await putKv(recordsDb, 'records', record.id, record)
      await putKv(replaysDb, 'replays', record.id, { formatVersion: 1, mode: 'osu', mods: record.mods, frames: [] })
    }
  }, { meta })
}

/** 直接读产品写下去的那份开关状态：设置键 `selectedModsFilter`（`SETTINGS_SCHEMA`，51 R2 起不再有独立库），`src/main.ts` 的 `bindPersistence()` 防抖写回 `settings` 库的 `kv` 仓库。
 *  用来把"DOM 已经翻过来了"与"落盘完成了"分开——刷新会把未提交的事务一起丢掉，只有库里有值才能证明持久化真的发生过。 */
async function readPersistedSelectedModsFilter(page: Page): Promise<boolean | undefined> {
  return page.evaluate(async (key) => {
    const request = indexedDB.open('settings')
    const db = await new Promise<IDBDatabase | null>((resolve) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
    })
    if (!db || !db.objectStoreNames.contains('kv')) {
      db?.close()
      return undefined
    }
    const value = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction('kv', 'readonly')
      const read = tx.objectStore('kv').get(key)
      read.onsuccess = () => resolve(read.result)
      read.onerror = () => reject(read.error)
    })
    db.close()
    return typeof value === 'boolean' ? value : undefined
  }, SETTINGS_SCHEMA.selectedModsFilter.key)
}

test('Selected Mods 过滤：关着显示两条；开着无 mod 只留无 mod；开着 HR 只留 HR；DT 一条不匹配', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)
  await seedModScores(page)
  await reloadToSongSelect(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：刷新后唯一的一行已被恢复为选中，再点它 = 开局
  await page.getByTestId('ranking-tab').click()

  // 关着（默认，`OsuConfigManager.cs:46`）：两条都显示。
  await expect(page.getByTestId('selected-mods-filter')).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByTestId('score-row')).toHaveCount(2, { timeout: 20_000 })

  // 开着、没有选任何 mod：只留无 mod 那条（`LeaderboardManager.cs:181-184`）。
  await page.getByTestId('selected-mods-filter').click()
  await expect(page.getByTestId('selected-mods-filter')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 8_000 })
  await expect(page.getByTestId('score-row').first()).toContainText('700,000')

  // 选 HR：只剩 HR 那条——过滤按**缩写集合完全相等**（`LeaderboardManager.cs:185-192`），不是"包含"。
  await toggleMod(page, 'HR')
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 8_000 })
  await expect(page.getByTestId('score-row').first()).toContainText('900,000')

  // 换成 DT（没有任何一条匹配）：一条都不显示——判别"集合相等"而不是"子集/超集"。
  await toggleMod(page, 'HR')
  await toggleMod(page, 'DT')
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(0, { timeout: 20_000 })

  // 关掉开关：两条都回来（开关真的在起作用，不是"筛掉就再也回不来"）。
  await page.getByTestId('selected-mods-filter').click()
  await expect(page.getByTestId('score-row')).toHaveCount(2, { timeout: 20_000 })
  expect(errors).toEqual([])
})

test('Selected Mods 开关跨刷新保持（持久化），默认关', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：导入后唯一的一行已被自动选中，再点它 = 开局
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('selected-mods-filter')).toHaveAttribute('aria-checked', 'false')

  await page.getByTestId('selected-mods-filter').click()
  await expect(page.getByTestId('selected-mods-filter')).toHaveAttribute('aria-checked', 'true')
  // 刷新前先确认**落盘已经完成**：`toggleSelectedModsFilter` 是 `selectedModsFilter = !…`（同步、立刻
  // 改 DOM）后 `setSetting(...)`（设置单例防抖 300 ms 才异步写 IndexedDB），`page.reload()` 会把整个文档
  // 连同未提交的事务一起丢掉，读 DOM 不足以证明写完了。直接读那份 IndexedDB 记录。
  await expect.poll(() => readPersistedSelectedModsFilter(page), { timeout: 5_000 }).toBe(true)

  await reloadToSongSelect(page)
  await expect(page.getByTestId('beatmap-row').first()).toBeVisible({ timeout: 20_000 })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：同 569
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('selected-mods-filter')).toHaveAttribute('aria-checked', 'true')
  // 反方向再来一次：不能只证明"关不掉"——落地成 false 也要能读回来（默认值与读回值都是 false，
  // 所以这一条必须**先开过再关**才有判别力，上面的 true 已经证明读到的是库里那份）。
  await page.getByTestId('selected-mods-filter').click()
  await expect.poll(() => readPersistedSelectedModsFilter(page), { timeout: 5_000 }).toBe(false)
  await reloadToSongSelect(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：同 569
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('selected-mods-filter')).toHaveAttribute('aria-checked', 'false')
  expect(errors).toEqual([])
})

test('D81：没有正拍长计时线的谱面显示 60 BPM（官方回落），不是「—」', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page, { withTiming: false })
  // 官方 `BeatmapTitleWedge.cs:267-284` + `ControlPointInfo.cs:94-102`：BPMMaximum/BPMMinimum 在
  // 没有正拍长计时线时回落到 `TimingControlPoint.DEFAULT`（拍长 1000 ⇒ 60）；
  // `GetMostCommonBeatLength()` 在"最常见拍长为 0"时同样回落到 DEFAULT_BEAT_LENGTH
  // （`Beatmap.cs:80-115`）。
  await expect(page.getByTestId('selected-bpm')).toHaveText('BPM 60', { timeout: 20_000 })
  expect(errors).toEqual([])
})

/** 每个 ruleset 楔形上展示的字段（官方 `GetBeatmapAttributesForDisplay`：osu! 四项；catch 无 OD；
 *  taiko 是 OD / HP / SS；mania 是 KC / OD / HP）。SS 是 taiko 的滑条速度换算，不在 D119 的 CS/AR/OD/HP 范围内。 */
const D119_CASES: ReadonlyArray<{ ruleset: Ruleset; stats: readonly ('CS' | 'AR' | 'OD' | 'HP' | 'KC')[]; mods: ReadonlyArray<readonly string[]> }> = [
  { ruleset: 'osu', stats: ['CS', 'AR', 'OD', 'HP'], mods: [[], ['HR'], ['EZ'], ['DT'], ['HR', 'DT']] },
  { ruleset: 'catch', stats: ['CS', 'AR', 'HP'], mods: [[], ['HR'], ['EZ'], ['DT']] },
  { ruleset: 'taiko', stats: ['OD', 'HP'], mods: [[], ['HR'], ['EZ'], ['DT']] },
  // mania 的 DT：显示层**不**施加变速（`ManiaRuleset.cs:431`），期望值与 nomod 相同——这条在产品里
  // 一旦把 22d 的"判定窗随速率补偿"误用到显示路径就会红。
  { ruleset: 'mania', stats: ['KC', 'OD', 'HP'], mods: [[], ['HR'], ['EZ'], ['DT']] },
]

for (const { ruleset, stats, mods: modSets } of D119_CASES) {
  test(`D119（${ruleset}）：楔形的 ${stats.join('/')} 等于官方显示值（oracle 可玩难度 + 官方显示层现算）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importFixture(page, { ruleset })

    const readStats = async (): Promise<Record<string, string>> => {
      const rows = await page.getByTestId('difficulty-stats').locator('.ss-stat').evaluateAll((elements) =>
        elements.map((element) => [element.getAttribute('data-stat') ?? '', element.querySelector('strong')?.textContent ?? ''] as const),
      )
      return Object.fromEntries(rows)
    }
    const pick = (all: Record<string, string>): Record<string, string> => Object.fromEntries(stats.map((name) => [name, all[name]]))

    // 期望值在测试里现算，且**只取官方 oracle 的字段**：oracle 的**可玩**难度（施加 mod 之后，
    // 即官方 `IApplicableToDifficulty` 的结果）+ 该 ruleset 官方显示层（`officialDisplay` 逐项写了出处）。
    // 产品走的是同一个官方顺序（`applyModsToDifficulty` + 同一层显示换算），但期望值的每一项都来自
    // 官方实跑的数值，不是产品算出来的。
    for (const mods of modSets) {
      for (const acronym of mods) await toggleMod(page, acronym)
      const label = `${ruleset} ${mods.join('+') || 'nomod'}`
      const expected = officialDisplay(ruleset, mods)
      const expectedText: Record<string, string> = {}
      if (expected.cs !== undefined) expectedText.CS = officialStatText(expected.cs)
      if (expected.ar !== undefined) expectedText.AR = officialStatText(expected.ar)
      if (expected.od !== undefined) expectedText.OD = officialStatText(expected.od)
      if (expected.kc !== undefined) expectedText.KC = String(expected.kc)
      expectedText.HP = officialStatText(expected.hp)
      await expect(page.getByTestId('selected-star'), `${label} 的星级`).toHaveText(officialStarText(oracleStarRating(mods, ruleset)), { timeout: 20_000 })
      expect(pick(await readStats()), `${label} 的显示值`).toEqual(expectedText)
      for (const acronym of mods) await toggleMod(page, acronym)
    }
    expect(errors).toEqual([])
  })
}
