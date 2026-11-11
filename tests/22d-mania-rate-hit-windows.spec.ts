// 22d 号票验收（游玩端到端）：从真实入口（导入 → 选歌页勾 mod → 开始）进 mania，读**游玩中**的判定窗。
//
// 背景（DEBTS D115）：官方 `ManiaModDoubleTime` / `Nightcore` / `HalfTime` / `Daycore` 实现 `IManiaRateAdjustmentMod`，
// 把 Note 与 HoldNote 头、尾的 `ManiaHitWindows.SpeedMultiplier` 设成各自的 `SpeedChange`
// （`IManiaRateAdjustmentMod.cs:18-33`），判定窗乘 `speedMultiplier / difficultyMultiplier`（`ManiaHitWindows.cs:58,154-159`），
// 让真实时间里的判定窗不随速率变。本仓此前 `speedMultiplier` 恒为 1，开 DT 时真实窗只有官方的 2/3。
// 背景（DEBTS D118）：官方 `ModEasy` 把四个 ruleset 的 CS、AR 都减半；mania 的列数却取自转谱时的**原谱** CS
// （`ManiaBeatmapConverter.cs:77-80`），所以开 EZ 时 HUD 的按键计数器仍要显示原谱的键数。
//
// 期望值：判定窗由官方公式在本文件里现算（`src/modes/mania/officialHitWindows.testkit.ts`，逐行转写官方；官方仓库没有带
// SpeedMultiplier 的 mania 判定窗测试向量）；OD 与 EZ 的 CS / AR 取自官方实跑 oracle（`playable-mania.json`，运行时读，不抄数）。
//
// 谱面：ppy 自造的 MIT 夹具 `src/difficulty/mania/fixtures/diffcalc-test.osu`（4K，OD 7，含长条），只补了打包需要的
// `AudioFilename` 与 `[Metadata]`，物件与难度一字不改。
//
// 读数走既有的只读钩子 `__owGameplayRuleset`（`src/screens/Gameplay.svelte`）；`hitWindowsMs` / `holdTailHitWindowsMs` 是
// `ManiaRuleset` 为本票新增的只读出口（同 22c 为 taiko 加的 `hitWindowsMs`）。

import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { parseBeatmap } from '../src/beatmap/parser.ts'
import { totalColumnsFromCircleSize } from '../src/modes/mania/columns.ts'
import { LEVELS, officialMultipliers, officialWindows } from '../src/modes/mania/officialHitWindows.testkit.ts'
import type { ManiaHitWindowsMs } from '../src/modes/mania/hitWindows.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

const FIXTURE = 'src/difficulty/mania/fixtures/diffcalc-test.osu'

interface OracleManiaJob {
  readonly fixture: string
  readonly sourceRuleset: string
  readonly targetRuleset: string
  readonly mods: readonly { readonly acronym: string }[]
  readonly difficulty: { readonly circleSize: number; readonly approachRate: number; readonly overallDifficulty: number }
  readonly columns: number
}

function oracleJob(mods: string): OracleManiaJob {
  const all = JSON.parse(readFileSync(fileURLToPath(new URL('../src/difficulty/fixtures/oracle/playable-mania.json', import.meta.url)), 'utf8')) as { jobs: readonly OracleManiaJob[] }
  const job = all.jobs.find((j) => j.fixture === FIXTURE && j.sourceRuleset === 'mania' && j.targetRuleset === 'mania' && j.mods.map((m) => m.acronym).join('+') === mods)
  if (!job) throw new Error(`oracle 里没有 ${FIXTURE} [${mods || 'nomod'}] 的作业`)
  return job
}

/** 夹具原文，只补打包需要的两处（物件、难度、时间点一字不改）。 */
function fixtureForImport(): string {
  const text = readFileSync(fileURLToPath(new URL(`../${FIXTURE}`, import.meta.url)), 'utf8')
  const withAudio = text.replace(/\[General\]\r?\n/, '[General]\nAudioFilename: audio.wav\n')
  const withMeta = withAudio.replace(
    /\[Difficulty\]/,
    '[Metadata]\nTitle:22d mania rate hit windows\nTitleUnicode:22d mania rate hit windows\nArtist:ppy (diffcalc-test)\nArtistUnicode:ppy (diffcalc-test)\nCreator:22d\nVersion:diffcalc-test\nTags:\nBeatmapID:0\nBeatmapSetID:-1\n\n[Difficulty]',
  )
  if (withMeta === text || !withMeta.includes('AudioFilename: audio.wav') || !withMeta.includes('[Metadata]')) throw new Error('夹具结构变了，补不上 AudioFilename / [Metadata]')
  return withMeta
}

function buildOsz(osuText: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 12000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '22d-mania.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

interface InGameState {
  readonly windows: ManiaHitWindowsMs
  readonly tailWindows: ManiaHitWindowsMs
  readonly columns: number
  readonly bakedCircleSize: number
  readonly bakedApproachRate: number
  readonly gameplayRate: number
  readonly keyCounterActions: readonly string[]
}

/** 真实入口：开按键计数器 → 导入 → 选歌页勾 mods → 开始 → 等时钟真的在走。 */
async function startManiaWith(page: Page, mods: readonly string[]): Promise<void> {
  await gotoSongSelect(page)

  // 按键计数器默认关闭；开着才能读到它画出来的键数（HUD 的 DOM，不是 ruleset 的内部量）。
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-key-counter-toggle').check()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()

  await page.getByTestId('osz-file-input').setInputFiles({ name: '22d-mania.osz', mimeType: 'application/octet-stream', buffer: buildOsz(fixtureForImport()) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  if (mods.length > 0) {
    await openSongSelectMods(page)
    for (const acronym of mods) {
      const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
      await chip.click()
      await expect(chip, `${acronym} 应处于选中态`).toHaveClass(/active/)
    }
    await closeSongSelectMods(page)
  }

  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
}

const readState = (page: Page) =>
  page.evaluate((): InGameState | null => {
    interface ManiaHook {
      hitWindowsMs?: ManiaHitWindowsMs
      holdTailHitWindowsMs?: ManiaHitWindowsMs
      stageSplit?: { effectiveTotalColumns: number }
      beatmap?: { difficulty: { circleSize: number; approachRate: number } } | null
      getGameplayRate?: () => number
    }
    const hook = (window as unknown as { __owGameplayRuleset?: () => ManiaHook | null }).__owGameplayRuleset
    const ruleset = hook?.()
    if (!ruleset?.hitWindowsMs || !ruleset.holdTailHitWindowsMs || !ruleset.stageSplit || !ruleset.beatmap || !ruleset.getGameplayRate) return null
    return {
      windows: { ...ruleset.hitWindowsMs },
      tailWindows: { ...ruleset.holdTailHitWindowsMs },
      columns: ruleset.stageSplit.effectiveTotalColumns,
      bakedCircleSize: ruleset.beatmap.difficulty.circleSize,
      bakedApproachRate: ruleset.beatmap.difficulty.approachRate,
      gameplayRate: ruleset.getGameplayRate(),
      keyCounterActions: Array.from(document.querySelectorAll('[data-testid="key-counter-row"]')).map((el) => el.getAttribute('data-action') ?? ''),
    }
  })

/** 每个场景：选中的 mods，与官方 oracle 作业（EZ 时 CS / AR 减半）。 */
const SCENARIOS: readonly { readonly mods: readonly string[]; readonly note: string }[] = [
  { mods: [], note: '对照：nomod，窗口就是官方 OD 7 的窗口（speedMultiplier = 1）' },
  { mods: ['DT'], note: 'DT：窗口 × 1.5（含 floor）' },
  { mods: ['NC'], note: 'NC：窗口 × 1.5' },
  { mods: ['HT'], note: 'HT：窗口 × 0.75' },
  { mods: ['DC'], note: 'DC：窗口 × 0.75' },
  { mods: ['DT', 'HR'], note: 'DT + HR：窗口 × 1.5 / 1.4，一次 floor' },
  { mods: ['DT', 'EZ'], note: 'DT + EZ：窗口 × 1.5 × 1.4，一次除法（OD 7 的 meh 档在「先求倒数再乘」的写法下会差 1 ms）' },
  { mods: ['EZ'], note: 'EZ：窗口 × 1.4；烤谱 CS / AR 减半，按键计数器仍是原谱的键数' },
]

for (const { mods, note } of SCENARIOS) {
  const label = mods.length === 0 ? 'nomod' : mods.join('+')
  test(`mania 开 ${label}：${note}`, async ({ page }) => {
    const raw = parseBeatmap(fixtureForImport(), { onWarning: () => {} }).difficulty
    const oracleDifficulty = oracleJob(mods.includes('EZ') ? 'EZ' : '').difficulty
    const od = Math.fround(oracleDifficulty.overallDifficulty)
    const { speed, difficulty } = officialMultipliers(mods)
    const expected = officialWindows(od, speed, difficulty)
    const nomod = officialWindows(od, 1, 1)

    // ---- 前提自检（Node 侧）：这条用例能把「对」与「speedMultiplier 恒 1」分开。
    if (speed !== 1) {
      const wrong = officialWindows(od, 1, difficulty) // 旧行为：只乘 difficultyMultiplier
      expect(expected, '前提：速率 mod 让官方窗口与旧行为不同').not.toEqual(wrong)
      for (const level of LEVELS) {
        // 语义契约：真实时间窗 = 窗口 ÷ 速率，与未变速时只差一个 floor 量化。
        const base = officialWindows(od, 1, difficulty)[level]
        expect(Math.abs(expected[level] / speed - base), `${level}：官方窗口 ÷ 速率 应与同 HR/EZ 下的未变速窗口相差 < 1 ms`).toBeLessThan(1)
      }
    }
    expect(totalColumnsFromCircleSize(raw.circleSize), '前提：夹具是 4K').toBe(4)
    if (mods.includes('EZ')) {
      expect(totalColumnsFromCircleSize(oracleDifficulty.circleSize), '前提：官方 EZ 把 CS 减半，换算出的键数与原谱不同（读烤后 CS 推键数会得到另一个数）').not.toBe(4)
    }

    const errors = collectPageErrors(page)
    await startManiaWith(page, mods)
    await expect.poll(() => readState(page), { message: '游玩屏的 mania ruleset 没有就绪' }).not.toBeNull()
    await expect.poll(async () => (await readState(page))?.gameplayRate, { message: '时钟速率没有按所选 mod 接上（DT/NC 1.5，HT/DC 0.75）' }).toBe(speed)
    const state = (await readState(page))!

    // ---- 判定窗：tap / 长条头，以及长条尾，都等于官方公式（含 floor、含与 HR / EZ 的叠加）。
    const diagnosis = (actual: ManiaHitWindowsMs): string =>
      speed === 1
        ? ''
        : JSON.stringify(actual) === JSON.stringify(officialWindows(od, 1, difficulty))
          ? '——窗口没有随速率缩放（speedMultiplier 恒 1，D115 回来了）'
          : ''
    expect(state.windows, `tap / 头的判定窗应等于官方 ${label} 的窗口${diagnosis(state.windows)}`).toEqual(expected)
    expect(state.tailWindows, `长条尾的判定窗应等于官方 ${label} 的窗口${diagnosis(state.tailWindows)}`).toEqual(expected)
    if (speed !== 1) expect(state.windows, '变速时窗口不能与 nomod 相同').not.toEqual(nomod)

    // ---- 列数与按键计数器：读原谱 CS，不读烤后的 CS。
    expect(state.columns, 'ruleset 的列数').toBe(4)
    expect(state.keyCounterActions, `按键计数器画出的键数应是原谱的 4 键（读了烤后 CS = ${state.bakedCircleSize} 会得到 ${totalColumnsFromCircleSize(state.bakedCircleSize)} 键）`).toEqual(['key0', 'key1', 'key2', 'key3'])

    // ---- 烤谱的 CS / AR：EZ 时等于官方实跑 oracle（D118），其余等于原谱。
    expect(state.bakedCircleSize, '游玩用的烤谱 CS').toBe(Math.fround(oracleDifficulty.circleSize))
    expect(state.bakedApproachRate, '游玩用的烤谱 AR').toBe(Math.fround(oracleDifficulty.approachRate))
    if (mods.includes('EZ')) expect(state.bakedCircleSize, 'EZ 的 CS 是原谱的一半').toBe(Math.fround(raw.circleSize * 0.5))

    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
