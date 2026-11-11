// 20i：mania 转盘行转成长条或单点的 spec 用夹具、打包与读数。只写、只过类型检查；浏览器那一段由 20i 第二阶段放行后跑。
//
// 夹具：`src/modes/mania/fixtures/mania-specific-spinner.osu`（ppy 的合成谱，逐字节照搬，除第 2 行的出处注释）：
//   四个转盘（类型 12，列 0 / 0 / 1 / 3 按官方 `ManiaBeatmapConversionTest` 的期望 JSON），时长 3333、1190、1190、1429 ms，全部是长条。
// 期望列与起止：`src/modes/mania/fixtures/mania-specific-spinner-expected-conversion.json`（官方逐字节照搬）。
// .osu 没有 `AudioFilename`，游玩进不去（同 `maniaSliding20c.ts`），这里补上；音频 20 s，盖住第一个转盘（11783 ms）的进场。
// 后面三个转盘（91 s 起）的列与起止从 `columnObjects` 读，不需要音频跑到那里。
//
// 读数函数（`readColumnObjects`、`readVisibleObjects`）与选歌页→游玩的通用步骤照 `maniaSliding20c.ts` 直接 import，不复制。

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { expect, type Page } from '@playwright/test'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import { gotoSongSelect } from './navigation'
import { waitForGameplayPlaying } from './gameplayReady'
import { parkPointerOffLoaderColumn } from './loaderPointer'

export { readColumnObjects, readVisibleObjects, type ColumnObjectReading, type VisibleObjectReading } from './maniaSliding20c'

const AUDIO_MS = 20000
const FIXTURE_OSU = fileURLToPath(new URL('../../src/modes/mania/fixtures/mania-specific-spinner.osu', import.meta.url))
const FIXTURE_EXPECTED = fileURLToPath(new URL('../../src/modes/mania/fixtures/mania-specific-spinner-expected-conversion.json', import.meta.url))

/** 官方期望的一个转盘（`ManiaBeatmapConversionTest` 的映射，只取本 spec 用到的字段）。 */
export interface ExpectedSpinner {
  readonly column: number
  readonly startMs: number
  readonly endMs: number
}

/** 读期望 JSON：四个转盘的列与起止（起止允许 2 ms，官方 `conversion_lenience`）。 */
export function loadExpectedSpinners(): ExpectedSpinner[] {
  const json = JSON.parse(readFileSync(FIXTURE_EXPECTED, 'utf8')) as {
    Mappings: Array<{ Objects: Array<{ StartTime: number; EndTime: number; Column: number }> }>
  }
  return json.Mappings.map((m) => {
    const o = m.Objects[0]!
    return { column: o.Column, startMs: o.StartTime, endMs: o.EndTime }
  })
}

/** 谱面文本：夹具全文，[General] 下补 `AudioFilename: audio.wav`。 */
export function buildSpinnerLinesOsuText(): string {
  const fixture = readFileSync(FIXTURE_OSU, 'utf8').trimEnd()
  const general = '[General]\n'
  if (!fixture.includes(general)) throw new Error('mania-specific-spinner.osu 里找不到 [General]，无法补 AudioFilename')
  return `${fixture.replace(general, `${general}AudioFilename: audio.wav\n`)}\n`
}

/** .osz（zip）：谱面 + 20 s 正弦的 `audio.wav`，打包方式同 `maniaSliding20c.ts`。 */
export function buildSpinnerLinesOsz(): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: AUDIO_MS, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice(wavDataUri.indexOf(',') + 1), 'base64'))
  return Buffer.from(zipSync({ 'fixture-20i-spinner.osu': new TextEncoder().encode(buildSpinnerLinesOsuText()), 'audio.wav': wavBytes }))
}

/** 从选歌页导入夹具、开始、等到游玩中（步骤同 `startManiaSlidingFixture`，只换夹具）。 */
export async function startSpinnerLinesFixture(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'fixture-20i-spinner.osz',
    mimeType: 'application/octet-stream',
    buffer: buildSpinnerLinesOsz(),
  })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}
