// 343 kiai 验收：游玩内 kiai 星幕喷泉的发射音，合成与解码只在全应用做一次，并在加载页预热。
// 票面：`.scratch/rebuild/issues/343-hit-frame-forced-style-reads.md`（Agent Brief 第 3 条）。
//
// 改前：每局的喷泉各建一个输出端，两段音源（发射音 0.7 s、循环音 1.2 s）在第一次要用时才在主线程逐样本合成、解码，
// 所以每局第一次进 kiai 的那一帧多出一截主线程时间（远端读数 40–73 ms）。改后：全应用只合成、解码一次，加载页预热。
//
// 读法（同一页面连开两局：第二局经暂停菜单的「重开」进入）：
//   - 进 kiai 的时刻：每一帧记下 rAF 时间戳与游玩时钟（`__owCurrentTrackTimeMs`），第一次看到时钟到 KIAI_AT_MS 的那一帧就是进 kiai 那一帧。
//   - 合成与解码（主断言，计数）：页面里 `AudioContext.decodeAudioData` 的调用，按喷泉两段音源的字节数认出来（发射音 61784 B，循环音 105884 B）。
//     合成只在解码之前发生、而且与解码同一步（`decodedSound` 里 `pcmToWavBytes(synthSoundSamples(...))` 直接交给解码），所以解码次数就是合成次数。
//     第一局：本局开始（游玩已在走之后）之前两段都已合成解码（加载页预热，计数为 2）；本局开始之后（含进 kiai 那一帧）为 0。第二局：本局开始之后为 0，整页共 2 次。
//     边界用本局开始的时刻，不用进 kiai 那一帧：发射的解码调用早于它的起播，而起播可能早于那一帧。
//   - 帧间隔（辅助）：第一次发射（一次性、时长 0.7 s 的 `AudioBufferSourceNode.start`）前后的最长一帧间隔，第一局上限 3 个 60 Hz 周期（50 ms）。
//     改前的合成卡顿是 40–73 ms，这个上限用来挡它复发；单掉一帧是 33.4 ms，过得了。
//   - 发射音照常响：两局的第一次发射都起了一个 0.7 s 的一次性音源。
// 不开 tracing（`trace: 'off'`）：量帧时间的 spec 关 tracing（`tools/local/README.md`）。本机不跑浏览器，只在远端 GPU 机上跑。
//

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { KIAI_AT_MS, buildFountainOsz, startOszFromSongSelect, waitTrackAtLeast } from './helpers/fountain05c'
import { waitForGameplayPlaying } from './helpers/gameplayReady'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, trace: 'off' })
test.setTimeout(240_000)

/** 喷泉两段音源的 WAV 字节数：`starFountainSoundOutput.ts` 的 `shootSoundSpec()`（0.7 s）与 `loopSoundSpec()`（1.2 s），16-bit 单声道 44.1 kHz，44 字节头。 */
const SHOOT_BYTES = 44 + 2 * Math.round(0.7 * 44100)
const LOOP_BYTES = 44 + 2 * Math.round(1.2 * 44100)
/** 60 Hz 的三个周期（毫秒）：第一局第一次进 kiai 的那一帧前后，最长一帧间隔的辅助上限（改前的合成卡顿是 40–73 ms）。 */
const THREE_PERIODS_60HZ_MS = (3 * 1000) / 60
/** 第一次发射前后各取多宽的窗口看最长的一帧间隔（毫秒）。 */
const WINDOW_BEFORE_MS = 150
const WINDOW_AFTER_MS = 300

interface Recording343 {
  frames: number[]
  /** 每一帧的 [rAF 时间戳, 游玩时钟（毫秒，取不到时为 NaN）]：用来找进 kiai 的那一帧。 */
  track: Array<[number, number]>
  decodes: Array<{ bytes: number; at: number }>
  shootStarts: number[]
}

/** 在 `goto` 之前调用：记录 rAF 时间戳与游玩时钟、每次 `decodeAudioData` 的字节数、每次一次性 0.7 s 音源的起播时刻。 */
async function installRecorder343(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const rec: Recording343 = { frames: [], track: [], decodes: [], shootStarts: [] }
    ;(window as unknown as { __ow343: Recording343 }).__ow343 = rec
    const tick = (t: number): void => {
      rec.frames.push(t)
      const clock = (window as unknown as { __owCurrentTrackTimeMs?: () => number }).__owCurrentTrackTimeMs
      rec.track.push([t, clock ? clock() : Number.NaN])
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    const proto = AudioContext.prototype as unknown as { decodeAudioData: (data: ArrayBuffer, ...rest: unknown[]) => Promise<AudioBuffer> }
    const decode = proto.decodeAudioData
    proto.decodeAudioData = function patchedDecode(this: AudioContext, data: ArrayBuffer, ...rest: unknown[]) {
      rec.decodes.push({ bytes: data.byteLength, at: performance.now() })
      return decode.call(this, data, ...rest)
    }
    const src = AudioBufferSourceNode.prototype as unknown as { start: (...a: unknown[]) => void }
    const start = src.start
    src.start = function patchedStart(this: AudioBufferSourceNode, ...args: unknown[]) {
      if (!this.loop && this.buffer && Math.abs(this.buffer.duration - 0.7) < 0.01) rec.shootStarts.push(performance.now())
      return start.apply(this, args)
    }
  })
}

async function readRecording343(page: Page): Promise<Recording343> {
  return page.evaluate(() => {
    const r = (window as unknown as { __ow343: Recording343 }).__ow343
    return { frames: r.frames.slice(), track: r.track.slice(), decodes: r.decodes.slice(), shootStarts: r.shootStarts.slice() }
  })
}

/** 喷泉两段音源的解码（按字节数认出来）。 */
function isFountainDecode(d: { bytes: number }): boolean {
  return d.bytes === SHOOT_BYTES || d.bytes === LOOP_BYTES
}

/** 时刻 `t` 及之后喷泉两段音源的解码次数（合成与解码同一步，见文件头）。 */
function fountainDecodesFrom(r: Recording343, t: number): number {
  return r.decodes.filter((d) => d.at >= t && isFountainDecode(d)).length
}

/** 时刻 `t` 之前喷泉两段音源的解码次数。 */
function fountainDecodesBefore(r: Recording343, t: number): number {
  return r.decodes.filter((d) => d.at < t && isFountainDecode(d)).length
}

/** 时刻 `t` 之前最后一次喷泉两段音源解码的时刻（毫秒）；没有则为 null。 */
function lastFountainDecodeBefore(r: Recording343, t: number): number | null {
  const before = r.decodes.filter((d) => d.at < t && isFountainDecode(d)).map((d) => d.at)
  return before.length === 0 ? null : Math.max(...before)
}

/** `mark` 之后第一次游玩时钟到 KIAI_AT_MS 的那一帧的 rAF 时间戳（进 kiai 那一帧）；没到就是 null。 */
function kiaiMoment(r: Recording343, mark: number): number | null {
  const hit = r.track.find(([t, clock]) => t >= mark && clock >= KIAI_AT_MS)
  return hit === undefined ? null : hit[0]
}

/** `mark` 之后的第一次发射，以及它前后窗口里最长的一帧间隔（毫秒）。没有发射时为 null。 */
function firstShootFrame(r: Recording343, mark: number): { shootAt: number; maxGapMs: number } | null {
  const shootAt = r.shootStarts.find((t) => t >= mark)
  if (shootAt === undefined) return null
  let maxGapMs = 0
  for (let i = 1; i < r.frames.length; i++) {
    const a = r.frames[i - 1]!
    const b = r.frames[i]!
    if (b < shootAt - WINDOW_BEFORE_MS || a > shootAt + WINDOW_AFTER_MS) continue
    maxGapMs = Math.max(maxGapMs, b - a)
  }
  return { shootAt, maxGapMs }
}

test('343：喷泉音源在加载页预热：第一局开始之前已合成解码；第一局开始之后（含进 kiai 那一帧）与第二局开始之后都是 0 次；两局都有发射音；第一局第一次发射前后的帧间隔（辅助）低于 3 个 60 Hz 周期', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installRecorder343(page)
  await gotoSongSelect(page)
  await startOszFromSongSelect(page, buildFountainOsz({ title: '343-kiai-a' }), '343-kiai-a.osz')

  // 第一局：到 kiai 之后、足够看到几次发射。
  const mark1 = await page.evaluate(() => performance.now())
  await waitTrackAtLeast(page, KIAI_AT_MS + 1200)
  const rec1 = await readRecording343(page)
  const kiai1 = kiaiMoment(rec1, mark1)
  // 发射只在 kiai 里出现：从本局开头找第一次。不从「进 kiai 那一帧」开始找：发射与游玩时钟的采样差几十毫秒，可能落在那一帧之前。
  const first1 = firstShootFrame(rec1, mark1)

  // 第二局：暂停菜单的「重开」，每局新建一个游玩屏（与第一局同一页面）。等新一局的时钟从头走起，再等它过 kiai。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-restart').click()
  await expect(page.getByTestId('pause-menu')).toHaveCount(0)
  await waitForGameplayPlaying(page)
  await page.waitForFunction(() => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() < 1000)
  const mark2 = await page.evaluate(() => performance.now())
  await waitTrackAtLeast(page, KIAI_AT_MS + 1200)
  const rec2 = await readRecording343(page)
  const kiai2 = kiaiMoment(rec2, mark2)
  const first2 = firstShootFrame(rec2, mark2)

  // rec2 是同一个页面从头录到第二局读完的记录（rec1 是第一局读完时的快照）。
  // 边界是本局开始的时刻（mark）：`startOszFromSongSelect` 在游玩已在走、再过 1.2 s 之后才返回，加载页的预热解码都在 mark1 之前。
  // 不用进 kiai 那一帧作边界，理由见文件头。
  const lastPre1 = lastFountainDecodeBefore(rec1, mark1)
  const reading = {
    decodesBeforeLegStartLeg1: fountainDecodesBefore(rec1, mark1),
    decodesFromLegStartLeg1: fountainDecodesFrom(rec1, mark1),
    decodesFromKiaiLeg1: kiai1 === null ? null : fountainDecodesFrom(rec1, kiai1),
    decodesFromLegStartLeg2: fountainDecodesFrom(rec2, mark2),
    decodesTotal: fountainDecodesFrom(rec2, 0),
    lastPreheatDecodeMs: {
      beforeLegStartLeg1: lastPre1 === null ? null : Math.round(mark1 - lastPre1),
      beforeKiaiLeg1: lastPre1 === null || kiai1 === null ? null : Math.round(kiai1 - lastPre1),
    },
    shootMinusKiaiMs: [
      first1 !== null && kiai1 !== null ? Math.round(first1.shootAt - kiai1) : null,
      first2 !== null && kiai2 !== null ? Math.round(first2.shootAt - kiai2) : null,
    ],
    firstShootMaxGapMs: [first1?.maxGapMs ?? null, first2?.maxGapMs ?? null],
    threePeriods60HzMs: THREE_PERIODS_60HZ_MS,
  }
  test.info().annotations.push({ type: '343-kiai-first-shoot', description: JSON.stringify(reading) })
  console.log('[343] kiai 读数', JSON.stringify(reading))
  const artifactDir = process.env.OW_ARTIFACT_DIR
  if (artifactDir) {
    mkdirSync(artifactDir, { recursive: true })
    writeFileSync(join(artifactDir, '343-kiai-first-shoot.json'), JSON.stringify({ ...reading, leg1: first1, leg2: first2 }, null, 2))
  }

  // 发射音照常响：两局的第一次发射都起了一个 0.7 s 的一次性音源。
  expect(kiai1, '第一局游玩时钟到了 KIAI_AT_MS').not.toBeNull()
  expect(kiai2, '第二局游玩时钟到了 KIAI_AT_MS').not.toBeNull()
  expect(first1, '第一局 kiai 起点有一次发射').not.toBeNull()
  expect(first2, '第二局 kiai 起点有一次发射').not.toBeNull()
  // 主断言（计数）：两段音源在第一局开始之前已合成、解码完成（加载页预热，早于进 kiai）；第一局开始之后（含进 kiai 那一帧及之后）合成与解码都是 0；第二局开始之后也是 0。
  expect(reading.decodesBeforeLegStartLeg1, '第一局开始之前，喷泉两段音源已合成解码（加载页预热）').toBe(2)
  expect(reading.decodesFromLegStartLeg1, '第一局开始之后（含进 kiai 那一帧及之后），合成与解码的次数').toBe(0)
  expect(reading.decodesFromLegStartLeg2, '第二局开始之后，合成与解码的次数').toBe(0)
  expect(reading.decodesTotal, '整页的喷泉音源解码次数（两局共用预热的结果）').toBe(2)
  // 第一次发射确实是进 kiai 时的那一次（前后 500 ms 之内）：读数里的 `shootMinusKiaiMs`。
  expect(Math.abs(first1!.shootAt - kiai1!), '第一局的第一次发射在进 kiai 那一帧前后 500 ms 之内').toBeLessThan(500)
  // 辅助：第一局第一次进 kiai 前后的最长一帧间隔，上限 3 个 60 Hz 周期（50 ms）。第二局的这一帧只记录（见 `firstShootMaxGapMs`）。
  expect(first1!.maxGapMs, '辅助：第一局第一次进 kiai 前后的最长一帧间隔（ms）').toBeLessThan(THREE_PERIODS_60HZ_MS)
  expect(errors).toEqual([])
})
