// 20c-2：mania 滑条行是长条（滑行音、屏上长条）的 spec 用夹具、补丁与读数。只写、只过类型检查；浏览器那一段由 20c-3 放行后跑。
//
// 夹具：`src/difficulty/mania/fixtures/mania-slider.osu`（ppy 的合成谱，逐字节照搬，CS 5）全文，只补两处：
//   - `[General]` 里加 `AudioFilename: audio.wav`（谱面没有音频就进不了游玩，`20f-mania-note-lock.spec.ts` 同此）；
//   - `[HitObjects]` 末尾追加一条类型 128 的长条：列 0，起 3000、止 3600，与滑条行错开。
// 滑条行 `256,352,500,2,0,L|256:208,3,140` 在列 2，起 500、止 2500（官方 `ConvertSlider.cs:41-46`，见 `columnObjects.test.mts`）。
//
// 按键：CS 5 的单舞台默认键位（`src/settings/keybinds.ts` 的 `generateVariantKeyBindings`：左半 d f，中间 Space，右半 j k），
// 列 0 = d，列 2 = Space；`Space` 经 `src/settings/inputEvents.ts:24` 归一成 `space`。

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { expect, type Page } from '@playwright/test'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import { gotoSongSelect } from './navigation'
import { waitForGameplayPlaying } from './gameplayReady'
import { parkPointerOffLoaderColumn } from './loaderPointer'

/** 滑条行所在列与按键、起止（官方 `ConvertSlider.cs:41-46`，与 `columnObjects.test.mts` 同一组数）。 */
export const SLIDER_COLUMN = 2
export const SLIDER_KEY = 'Space'
export const SLIDER_START_MS = 500
export const SLIDER_END_MS = 2500

/** 类型 128 长条：列 0，错开时间（3000 起，滑条已在 2500 结束）。 */
export const HOLD_COLUMN = 0
export const HOLD_KEY = 'd'
export const HOLD_START_MS = 3000
export const HOLD_END_MS = 3600

const AUDIO_MS = 6000
const FIXTURE = fileURLToPath(new URL('../../src/difficulty/mania/fixtures/mania-slider.osu', import.meta.url))
const CS11_FIXTURE = fileURLToPath(new URL('../../src/difficulty/mania/fixtures/mania-dual-stage-cs11.osu', import.meta.url))
const SLIDER_ROW = '256,352,500,2,0,L|256:208,3,140'

/** 谱面文本：夹具全文 + `AudioFilename` + 类型 128 长条（见文件头）。 */
export function buildManiaSlidingOsuText(): string {
  const fixture = readFileSync(FIXTURE, 'utf8').trimEnd()
  if (!fixture.includes(SLIDER_ROW)) throw new Error(`mania-slider.osu 里找不到滑条行 ${SLIDER_ROW}`)
  const general = '[General]\n'
  if (!fixture.includes(general)) throw new Error('mania-slider.osu 里找不到 [General]，无法补 AudioFilename')
  const withAudio = fixture.replace(general, `${general}AudioFilename: audio.wav\n`)
  const holdRow = `51,192,${HOLD_START_MS},128,0,${HOLD_END_MS}:0:0:0:0:`
  return `${withAudio}\n${holdRow}\n`
}

/** .osz（zip）：谱面 + 6 秒正弦的 `audio.wav`，用 fflate 的 `zipSync` 打包（照 `20f-mania-note-lock.spec.ts` 的 `buildOsz`）。 */
function packOsz(osuName: string, osuText: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: AUDIO_MS, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice(wavDataUri.indexOf(',') + 1), 'base64'))
  return Buffer.from(zipSync({ [osuName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

export function buildManiaSlidingOsz(): Buffer {
  return packOsz('fixture-20c-sliding.osu', buildManiaSlidingOsuText())
}

/** E4：CS 11 原生谱（`mania-dual-stage-cs11.osu`，20c 修复轮 2 手写的合成谱，双舞台）全文，补 `AudioFilename`（同上）。 */
export function buildCs11OsuText(): string {
  const fixture = readFileSync(CS11_FIXTURE, 'utf8').trimEnd()
  if (!/^CircleSize:11$/m.test(fixture)) throw new Error('mania-dual-stage-cs11.osu 的 CircleSize 不是 11')
  const general = '[General]\n'
  if (!fixture.includes(general)) throw new Error('mania-dual-stage-cs11.osu 里找不到 [General]，无法补 AudioFilename')
  return fixture.replace(general, `${general}AudioFilename: audio.wav\n`)
}

export function buildCs11Osz(): Buffer {
  return packOsz('fixture-20c-cs11.osu', buildCs11OsuText())
}

/** 从选歌页导入夹具、开始、等到游玩中。调用前要先装好 `installLoopSourceCapture` 与 `installTrackTimeCapture`。 */
export async function startManiaSlidingFixture(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'fixture-20c-sliding.osz',
    mimeType: 'application/octet-stream',
    buffer: buildManiaSlidingOsz(),
  })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  // `playfield-stage` 在装配完成之前就已可见（见 `20f-mania-note-lock.spec.ts`）；不等 playing，读到的判定核心是空的。
  await waitForGameplayPlaying(page)
}

/** E4 的入口：选歌页打开按键计数器（照 `22d-mania-rate-hit-windows.spec.ts` 的 `startManiaWith`：设置页勾上、关掉设置页）→ 导入 CS 11 → 开始 → 等到游玩中。 */
export async function startCs11WithKeyCounter(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-key-counter-toggle').check()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'fixture-20c-cs11.osz',
    mimeType: 'application/octet-stream',
    buffer: buildCs11Osz(),
  })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

/** 一次 `AudioBufferSourceNode.start()` 或 `.stop()`。 */
export interface LoopSourceEvent {
  readonly duration: number
  readonly loop: boolean
}

/** 照 `tests/gameplay-hitsound-loops.spec.ts:17-45` 的 `installAudioSourceCapture` 补丁（那份 spec 不改，补丁写在这里）：
 *  记录每次 `start()` 与 `stop()`，读数只取 `loop` 为真的。 */
export async function installLoopSourceCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type SourceEvent = { duration: number; loop: boolean }
    const starts: SourceEvent[] = []
    const stops: SourceEvent[] = []
    ;(window as unknown as { __owAudioSourceStarts: SourceEvent[] }).__owAudioSourceStarts = starts
    ;(window as unknown as { __owAudioSourceStops: SourceEvent[] }).__owAudioSourceStops = stops
    const proto = AudioBufferSourceNode.prototype
    const originalStart = proto.start
    const originalStop = proto.stop
    proto.start = function patchedStart(this: AudioBufferSourceNode, ...args: unknown[]) {
      starts.push({ duration: this.buffer?.duration ?? 0, loop: this.loop })
      if (starts.length > 2000) starts.splice(0, starts.length - 2000)
      return (originalStart as (...a: unknown[]) => void).apply(this, args)
    }
    proto.stop = function patchedStop(this: AudioBufferSourceNode, ...args: unknown[]) {
      stops.push({ duration: this.buffer?.duration ?? 0, loop: this.loop })
      if (stops.length > 2000) stops.splice(0, stops.length - 2000)
      return (originalStop as (...a: unknown[]) => void).apply(this, args)
    }
  })
}

export async function readLoopStarts(page: Page): Promise<LoopSourceEvent[]> {
  return page.evaluate(() =>
    ((window as unknown as { __owAudioSourceStarts?: { duration: number; loop: boolean }[] }).__owAudioSourceStarts ?? []).filter((s) => s.loop),
  )
}

export async function readLoopStops(page: Page): Promise<LoopSourceEvent[]> {
  return page.evaluate(() =>
    ((window as unknown as { __owAudioSourceStops?: { duration: number; loop: boolean }[] }).__owAudioSourceStops ?? []).filter((s) => s.loop),
  )
}

/** 判定核心的列物件（`window.__owGameplayRuleset().columnObjects`，`Gameplay.svelte` 的只读钩子；`20f-mania-note-lock.spec.ts` 同此读法）。 */
export interface ColumnObjectReading {
  readonly kind: string
  readonly column: number
  readonly time?: number
  readonly headTime?: number
  readonly tailTime?: number
  readonly playSlidingSamples?: boolean
}

export async function readColumnObjects(page: Page): Promise<ColumnObjectReading[]> {
  return page.evaluate(() => {
    const ruleset = (
      window as unknown as {
        __owGameplayRuleset?: () => { columnObjects: readonly { kind: string; column: number; time?: number; headTime?: number; tailTime?: number; playSlidingSamples?: boolean }[] } | null
      }
    ).__owGameplayRuleset?.()
    return (ruleset?.columnObjects ?? []).map((o) => ({
      kind: o.kind,
      column: o.column,
      time: o.time,
      headTime: o.headTime,
      tailTime: o.tailTime,
      playSlidingSamples: o.playSlidingSamples,
    }))
  })
}

/** 屏上的物件读数（`window.__owVisibility()`，22h-2 的渲染读数；mania 的长条 `kind` 为 `hold`，`visible` 是容器的真实可见性）。 */
export interface VisibleObjectReading {
  readonly kind: string
  readonly column?: number
  readonly visible: boolean
  readonly time: number
}

export async function readVisibleObjects(page: Page): Promise<VisibleObjectReading[] | null> {
  return page.evaluate(() => {
    const snap = (window as unknown as { __owVisibility?: () => { objects: readonly VisibleObjectReading[] } | null }).__owVisibility?.()
    return snap ? snap.objects.map((o) => ({ kind: o.kind, column: o.column, visible: o.visible, time: o.time })) : null
  })
}

/** E4 的读数：按键计数器的行（DOM，`KeyCounter.svelte` 的 `key-counter-row`，`data-action` 是 `key${列}`）、判定核心的有效列数（`ruleset.stageSplit`，与 22d 同一读法）、物件实际落在的列。 */
export interface Cs11Reading {
  readonly keyCounterActions: readonly string[]
  readonly stageColumns: number | null
  readonly usedColumns: readonly number[]
}

export async function readCs11Reading(page: Page): Promise<Cs11Reading> {
  return page.evaluate(() => {
    const keyCounterActions = Array.from(document.querySelectorAll('[data-testid="key-counter-row"]')).map((el) => el.getAttribute('data-action') ?? '')
    const ruleset = (
      window as unknown as {
        __owGameplayRuleset?: () => { stageSplit?: { effectiveTotalColumns: number }; columnObjects?: readonly { column: number }[] } | null
      }
    ).__owGameplayRuleset?.()
    const usedColumns = [...new Set((ruleset?.columnObjects ?? []).map((o) => o.column))].sort((a, b) => a - b)
    return { keyCounterActions, stageColumns: ruleset?.stageSplit?.effectiveTotalColumns ?? null, usedColumns }
  })
}
