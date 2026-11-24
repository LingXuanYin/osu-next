// 343 第 3 处：游玩内 kiai 星幕喷泉的发射音，合成与解码只在全应用做一次，并在加载页预热。
// 票面：`.scratch/rebuild/issues/343-hit-frame-forced-style-reads.md`（Agent Brief 第 3 条）。
//
// 改前：每局的喷泉各建一个输出端，两段音源（发射音 0.7 s、循环音 1.2 s）在第一次要用时才在主线程逐样本合成、解码，
// 所以每局第一次进 kiai 的那一帧多出一截主线程时间（远端读数 40–73 ms）。改后：全应用只合成、解码一次，加载页预热。
//
// 读法（同一页面连开两局：第二局经暂停菜单的「重开」进入）：
//   - 计数：页面里 `AudioContext.decodeAudioData` 的调用，按喷泉两段音源的字节数认出来（发射音 61784 B，循环音 105884 B）。
//     每局进 kiai 之后的解码次数应为 0（两段音源已由加载页预热）；改前每局第一次进 kiai 都要解码一次。
//   - 帧：rAF 时间戳。第一次发射（一次性、时长 0.7 s 的 `AudioBufferSourceNode.start`）前后的最长一帧间隔，须低于 60 Hz 的两个周期（33.3 ms）。
//   - 发射音照常响：两局的第一次发射都起了一个 0.7 s 的一次性音源。
// 不开 tracing（`trace: 'off'`）：量帧时间的 spec 关 tracing（`tools/local/README.md`）。本机不跑浏览器，只在远端 GPU 机上跑。
//
// 运行（远端）：清单里写 `tests/343-kiai-first-shoot.spec.ts`，用 `<remote-runner> <提交> <清单> c-style343-kiai-<序号>`。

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
/** 60 Hz 的两个周期（毫秒）。 */
const TWO_PERIODS_60HZ_MS = (2 * 1000) / 60
/** 第一次发射前后各取多宽的窗口看最长的一帧间隔（毫秒）。 */
const WINDOW_BEFORE_MS = 150
const WINDOW_AFTER_MS = 300

interface Recording343 {
  frames: number[]
  decodes: Array<{ bytes: number; at: number }>
  shootStarts: number[]
}

/** 在 `goto` 之前调用：记录 rAF 时间戳、每次 `decodeAudioData` 的字节数、每次一次性 0.7 s 音源的起播时刻。 */
async function installRecorder343(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const rec: Recording343 = { frames: [], decodes: [], shootStarts: [] }
    ;(window as unknown as { __ow343: Recording343 }).__ow343 = rec
    const tick = (t: number): void => {
      rec.frames.push(t)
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
    return { frames: r.frames.slice(), decodes: r.decodes.slice(), shootStarts: r.shootStarts.slice() }
  })
}

/** `mark` 之后喷泉两段音源的解码次数（按字节数认出来）。加载页预热发生在 `mark` 之前，不计入。 */
function fountainDecodesSince(r: Recording343, mark: number): number {
  return r.decodes.filter((d) => d.at >= mark && (d.bytes === SHOOT_BYTES || d.bytes === LOOP_BYTES)).length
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

test('343：同一页面连开两局，喷泉两段音源全应用只合成、解码一次（加载页预热）；每局第一次进 kiai 的那一帧低于 60 Hz 两个周期；两局都有发射音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await installRecorder343(page)
  await gotoSongSelect(page)
  await startOszFromSongSelect(page, buildFountainOsz({ title: '343-kiai-a' }), '343-kiai-a.osz')

  // 第一局：到 kiai 之后、足够看到几次发射。
  const mark1 = await page.evaluate(() => performance.now())
  await waitTrackAtLeast(page, KIAI_AT_MS + 1200)
  const rec1 = await readRecording343(page)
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
  const first2 = firstShootFrame(rec2, mark2)

  const reading = {
    decodesSinceKiaiLeg1: fountainDecodesSince(rec1, mark1),
    decodesSinceKiaiLeg2: fountainDecodesSince(rec2, mark2),
    decodesTotal: fountainDecodesSince(rec2, 0),
    firstShootMaxGapMs: [first1?.maxGapMs ?? null, first2?.maxGapMs ?? null],
    twoPeriods60HzMs: TWO_PERIODS_60HZ_MS,
  }
  test.info().annotations.push({ type: '343-kiai-first-shoot', description: JSON.stringify(reading) })
  console.log('[343] kiai 读数', JSON.stringify(reading))
  const artifactDir = process.env.OW_ARTIFACT_DIR
  if (artifactDir) {
    mkdirSync(artifactDir, { recursive: true })
    writeFileSync(join(artifactDir, '343-kiai-first-shoot.json'), JSON.stringify({ ...reading, leg1: first1, leg2: first2 }, null, 2))
  }

  // 发射音照常响：两局的第一次发射都起了一个 0.7 s 的一次性音源。
  expect(first1, '第一局 kiai 起点有一次发射').not.toBeNull()
  expect(first2, '第二局 kiai 起点有一次发射').not.toBeNull()
  // 第一局第一次进 kiai 的那一帧：不再因为合成而卡（两个 60 Hz 周期之内）。
  expect(first1!.maxGapMs, '第一局第一次进 kiai 前后的最长一帧间隔（ms）').toBeLessThan(TWO_PERIODS_60HZ_MS)
  expect(first2!.maxGapMs, '第二局第一次进 kiai 前后的最长一帧间隔（ms）').toBeLessThan(TWO_PERIODS_60HZ_MS)
  // 进了 kiai 之后不再合成、不再解码：两段音源已由加载页预热（同一页面的第二局也一样）。
  expect(fountainDecodesSince(rec1, mark1), '第一局进 kiai 之后解码喷泉音源的次数').toBe(0)
  expect(fountainDecodesSince(rec2, mark2), '第二局进 kiai 之后解码喷泉音源的次数').toBe(0)
  expect(errors).toEqual([])
})
