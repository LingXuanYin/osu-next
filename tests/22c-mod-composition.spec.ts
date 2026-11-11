// 22c 号票验收（游玩端到端）：从真实入口进 taiko、开 HR，转谱读的是**原谱**——鼓卷时长、鼓卷 tick 数、swell 所需
// 击打数都等于 nomod，也就是官方 oracle 的值（`src/difficulty/fixtures/oracle/playable-taiko.json`，运行时读，不抄数）；
// 同时 HR 仍然按改后难度收紧判定窗、加快滚动（转谱之后的消费方读改后值）。
//
// 背景（DEBTS D111 / D113）：`Gameplay.svelte` 先烤 HR，taiko 再把烤过的谱面交给转谱，于是鼓卷时长读到了改过的
// SliderMultiplier、swell 读到了改过的 OD；官方先转谱、后施加 HR（`osu.Game/Beatmaps/WorkingBeatmap.cs:298,308-313`）。
// 另外 `VELOCITY_MULTIPLIER` 官方是 float `1.4f`，用 double 1.4 时每个鼓卷长 1 ms。
//
// 谱面：ppy 自造的 MIT 夹具 `src/difficulty/taiko/fixtures/diffcalc-test.osu`（taiko 原生谱），只补了打包需要的
// `AudioFilename` 与 `[Metadata]`，物件与难度一字不改。
//
// 读数走既有的只读钩子 `__owGameplayRuleset`（`src/screens/Gameplay.svelte`）。

import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { parseBeatmap } from '../src/beatmap/parser.ts'
import { applyModsToBeatmap } from '../src/mods/applyModsToBeatmap.ts'
import { convertTaikoBeatmap } from '../src/modes/taiko/convert.ts'
import { TaikoRuleset } from '../src/modes/taiko/TaikoRuleset.ts'
import { odToTaikoHitWindows, type TaikoHitWindowsMs } from '../src/modes/taiko/hitWindows.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

const FIXTURE = 'src/difficulty/taiko/fixtures/diffcalc-test.osu'

interface OracleTaikoObject {
  readonly type: 'Hit' | 'DrumRoll' | 'Swell'
  readonly startTime: number
  readonly endTime: number
  readonly ticks?: number
  readonly requiredHits?: number
}

interface OracleTaikoJob {
  readonly fixture: string
  readonly sourceRuleset: string
  readonly targetRuleset: string
  readonly mods: readonly { readonly acronym: string }[]
  readonly difficulty: { readonly overallDifficulty: number; readonly sliderMultiplier: number }
  readonly objects: readonly OracleTaikoObject[]
}

/** 鼓卷与 swell 的转谱结果——D111 / D113 改变的正是这几项。Hit 只比时间（它们不读难度）。 */
interface ConversionRow {
  readonly kind: 'hit' | 'drumroll' | 'swell'
  readonly time: number
  readonly endTime: number
  readonly ticks: number
  readonly requiredHits: number
}

interface InGameState {
  readonly rows: readonly ConversionRow[]
  readonly scroll: readonly number[]
  readonly windows: TaikoHitWindowsMs
}

function oracleJob(mods: string): OracleTaikoJob {
  const all = JSON.parse(readFileSync(fileURLToPath(new URL('../src/difficulty/fixtures/oracle/playable-taiko.json', import.meta.url)), 'utf8')) as { jobs: readonly OracleTaikoJob[] }
  const job = all.jobs.find((j) => j.fixture === FIXTURE && j.targetRuleset === 'taiko' && j.mods.map((m) => m.acronym).join('+') === mods)
  if (!job) throw new Error(`oracle 里没有 ${FIXTURE} [${mods || 'nomod'}] 的作业`)
  return job
}

function oracleRows(job: OracleTaikoJob): ConversionRow[] {
  const kind = { Hit: 'hit', DrumRoll: 'drumroll', Swell: 'swell' } as const
  return job.objects.map((o) => ({ kind: kind[o.type], time: o.startTime, endTime: o.endTime, ticks: o.ticks ?? 0, requiredHits: o.requiredHits ?? 0 }))
}

/** 夹具原文，只补打包需要的两处（物件、难度、时间点一字不改）。 */
function fixtureForImport(): string {
  const text = readFileSync(fileURLToPath(new URL(`../${FIXTURE}`, import.meta.url)), 'utf8')
  const withAudio = text.replace(/\[General\]\r?\n/, '[General]\nAudioFilename: audio.wav\n')
  const withMeta = withAudio.replace(
    /\[Difficulty\]/,
    '[Metadata]\nTitle:22c mod composition\nTitleUnicode:22c mod composition\nArtist:ppy (diffcalc-test)\nArtistUnicode:ppy (diffcalc-test)\nCreator:22c\nVersion:diffcalc-test\nTags:\nBeatmapID:0\nBeatmapSetID:-1\n\n[Difficulty]',
  )
  if (withMeta === text || !withMeta.includes('AudioFilename: audio.wav') || !withMeta.includes('[Metadata]')) throw new Error('夹具结构变了，补不上 AudioFilename / [Metadata]')
  return withMeta
}

function buildOsz(osuText: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '22c-taiko.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

const durations = (rows: readonly ConversionRow[]) => rows.filter((r) => r.kind === 'drumroll').map((r) => r.endTime - r.time)
const swellHits = (rows: readonly ConversionRow[]) => rows.filter((r) => r.kind === 'swell').map((r) => r.requiredHits)

test('taiko 开 HR：鼓卷时长、tick 数、swell 所需击打数等于 nomod（官方 oracle）；判定窗与滚动速度仍按 HR 改', async ({ page }) => {
  const osuText = fixtureForImport()
  const nomodJob = oracleJob('')
  const hrJob = oracleJob('HR')
  const expected = oracleRows(nomodJob)

  // ---- 前提自检（Node 侧）：这条用例能把「对」与两种已知的错分开。
  expect(oracleRows(hrJob), '前提：官方 HR 的转谱结果与 nomod 相同（D111）').toEqual(expected)
  expect(durations(expected).length, '前提：夹具里有鼓卷').toBeGreaterThan(0)
  expect(swellHits(expected).length, '前提：夹具里有 swell').toBeGreaterThan(0)
  const parsed = parseBeatmap(osuText, { onWarning: () => {} })
  const bakedRows: ConversionRow[] = convertTaikoBeatmap(applyModsToBeatmap(parsed, ['HR'])).objects.map((o) => ({
    kind: o.kind,
    time: o.time,
    endTime: o.kind === 'hit' ? o.time : o.endTime,
    ticks: o.kind === 'drumroll' ? o.ticks.length : 0,
    requiredHits: o.kind === 'swell' ? o.requiredHits : 0,
  }))
  expect(durations(bakedRows), '前提：把烤过 HR 的谱面拿去转谱，鼓卷时长与官方不同').not.toEqual(durations(expected))
  expect(swellHits(bakedRows), '前提：把烤过 HR 的谱面拿去转谱，swell 所需击打数与官方不同').not.toEqual(swellHits(expected))
  const hrWindows = odToTaikoHitWindows(Math.fround(hrJob.difficulty.overallDifficulty))
  expect(hrWindows, '前提：官方 HR 的改后 OD 给出不同的判定窗').not.toEqual(odToTaikoHitWindows(Math.fround(nomodJob.difficulty.overallDifficulty)))
  const nomodRuleset = new TaikoRuleset()
  nomodRuleset.loadBeatmap(parsed)
  const nomodScroll = nomodRuleset.objectStates.map((o) => o.scrollPxPerMs)
  const expectedScrollRatio = hrJob.difficulty.sliderMultiplier / nomodJob.difficulty.sliderMultiplier
  expect(expectedScrollRatio, '前提：官方 HR 改变 SliderMultiplier').not.toBe(1)

  // ---- 真实入口：导入 → 选歌页勾 HR → 开始。
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '22c-taiko.osz', mimeType: 'application/octet-stream', buffer: buildOsz(osuText) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const hrChip = page.getByTestId('mod-chip-hr')
  await hrChip.click()
  await expect(hrChip).toHaveClass(/active/)
  await closeSongSelectMods(page)

  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const readState = () =>
    page.evaluate((): InGameState | null => {
      type Obj =
        | { kind: 'hit'; time: number; scrollPxPerMs: number }
        | { kind: 'drumroll'; time: number; endTime: number; ticks: readonly unknown[]; scrollPxPerMs: number }
        | { kind: 'swell'; time: number; endTime: number; requiredHits: number; scrollPxPerMs: number }
      const hook = (window as unknown as { __owGameplayRuleset?: () => { objectStates?: readonly Obj[]; hitWindowsMs?: TaikoHitWindowsMs } | null }).__owGameplayRuleset
      const ruleset = hook?.()
      if (!ruleset?.objectStates || !ruleset.hitWindowsMs || ruleset.objectStates.length === 0) return null
      return {
        rows: ruleset.objectStates.map((o) => ({
          kind: o.kind,
          time: o.time,
          endTime: o.kind === 'hit' ? o.time : o.endTime,
          ticks: o.kind === 'drumroll' ? o.ticks.length : 0,
          requiredHits: o.kind === 'swell' ? o.requiredHits : 0,
        })),
        scroll: ruleset.objectStates.map((o) => o.scrollPxPerMs),
        windows: { ...ruleset.hitWindowsMs },
      }
    })
  await expect.poll(readState, { message: '游玩屏的 taiko ruleset 没有就绪' }).not.toBeNull()
  const inGame = (await readState())!

  // ---- 转谱读原谱：逐物件等于官方 nomod（= 官方 HR）。
  const ingameDurations = durations(inGame.rows)
  const diagnosis =
    JSON.stringify(ingameDurations) === JSON.stringify(durations(bakedRows))
      ? '鼓卷时长是「先烤 HR 再转谱」的结果（D111 回来了）'
      : ingameDurations.every((d, i) => d === durations(expected)[i]! + 1)
        ? '每个鼓卷都长 1 ms（VELOCITY_MULTIPLIER 用了 double 1.4，D113 回来了）'
        : '与已知的两种错都不符'
  expect(ingameDurations, `鼓卷时长不等于官方 nomod——${diagnosis}`).toEqual(durations(expected))
  expect(swellHits(inGame.rows), 'swell 所需击打数不等于官方 nomod（读了 HR 改过的 OD？）').toEqual(swellHits(expected))
  expect(inGame.rows, '逐物件的类型 / 时间 / tick 数 / 所需击打数').toEqual(expected)

  // ---- 转谱之后的消费方读改后难度：HR 仍然收紧判定窗、加快滚动。
  expect(inGame.windows, '判定窗应当来自官方 HR 的改后 OD').toEqual(hrWindows)
  expect(inGame.scroll.length).toBe(nomodScroll.length)
  inGame.scroll.forEach((s, i) => {
    const ratio = s / nomodScroll[i]!
    expect(Math.abs(ratio - expectedScrollRatio), `#${i} 滚动速度比 ${ratio}，官方 SliderMultiplier 之比 ${expectedScrollRatio}`).toBeLessThanOrEqual(1e-12 * expectedScrollRatio)
  })

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
