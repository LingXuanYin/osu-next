// 17d 号票（`.scratch/rebuild/issues/17d-osu-stacked-press-order.md`）端到端：osu 叠在一起的圆圈，
// 按下照官方先交给开始得早的那个（`OsuRuleset.applyInput()` 的目标选择，`HitObjectContainer.cs:184-186`、
// `DrawableHitCircle.cs:268-299`）。设计依据：第一阶段报告第 4 节
// （`.scratch/rebuild/lane-reports-2026-10-01/17d-evidence/seg1-report.md`）。
//
// 本轮（修复轮）只写、不跑：浏览器通道归别的实现方。跑它之前照 tools/local/README.md「本机 GPU 与帧率」的 e2e 流程走。
//
// 夹具（纯 ASCII，自造谱）：Mode 0，OD/AR/CS 5，StackLeniency 0.7；两个圆圈 A(1000)、B(1100) 同坐标，堆叠后错开几个像素，
// 仍然叠在一起（用例里先断言叠合中心同时落在 A 与 B 的圆内）。对照值由 `odToHitWindows(5)`（`src/difficulty/difficultyRanges.ts`）
// 与 `arToPreemptMs(5)` 算出：great 49.5、ok 99.5、meh 149.5、miss 400；preempt 1200 ms，即 A 的存活期从 −200 ms 起，两下按下都在其中。
//
// 操作（光标是真实鼠标，不走合成指针事件；Z 是页内到点派发的 keydown + keyup，`pressKeyInPageAt`，65 (c)）：
//   1. 1070 ms（派发允许超出 20 ms）：光标移到叠合中心，按 Z。此时 A 还没判，离 A 70 ms、离 B 30 ms。
//      官方（开始得早的先收输入）：A 先收到这一下，判 Ok（偏移约 +70，在 ok 窗内）；B 不被判。
//      旧逻辑（取时间上离这次按下最近的）：B 更近，判 Great，A 被强制 miss。分界点是 1050，这里离它 20 ms。
//   2. 1125 ms（派发允许超出 20 ms）：光标不动（叠合中心仍在 B 圆内），按 Z。A 已判，B 判 Great（偏移约 +25）。
//   派发超出阈值时 helper 倒回重试：每次都是一整下（keydown + keyup），第二下的倒回点取 1110（SECOND_SEEK_BACK_MS），
//   早于它的第一下保留；默认的 150 ms 倒回会把第一下撤掉。
//
// 两条独立读数：
//   (a) 游玩页钩子 `window.__owGameplayRuleset()`（`src/screens/Gameplay.svelte:1545`）的 `circleStates`：第一下之后，
//       A 已判且结果是 Ok，B 未判。
//   (b) 结算页的判定明细计数（`results-breakdown-count-*` 的 testid，写法同 `tests/results-screen.spec.ts:135,143,271`）：
//       miss 为 0，great 与 ok 各 1。旧逻辑下 miss 为 1，这一条会红。
//
// 端到端拔线（只在副本里改，工作树源码不动）：
//   node tools/local/mut-copy.mjs 17d-e1
//   在 .tmp/17d-e1-mut/src/modes/osu/OsuRuleset.ts 的 `applyInput()` 里，把目标选择改回「取时间上离这次按下最近的」
//   （光标下、未判、已进存活期的圆圈里，|c.time - timeMs| 最小的那个）。
//   node tools/local/e2e.mjs 17d-e1 <端口，42000-42999> --from .tmp/17d-e1-mut tests/17d-osu-stacked-press.spec.ts
//   期望：(a) 红。第一下改判 B（Great），A 被强制 miss，A.result 为 Miss。(a) 失败后测试停在那里，(b) 不会被读到；
//   要看 (b) 得另外把 (a) 改成软断言。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { pressKeyInPageAt } from './helpers/osu17b-fixtures'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

const A_TIME_MS = 1000
const B_TIME_MS = 1100
/** 第一下的目标派发时刻：离 A 70 ms（ok 窗 (49.5, 99.5] 内）、离 B 30 ms；「取最近」与「取最早」的分界 1050 在它之前 20 ms。 */
const FIRST_PRESS_MS = 1070
/** 第二下的目标派发时刻：离 B 25 ms（great 窗内）。 */
const SECOND_PRESS_MS = 1125
/** 派发允许超出目标的毫秒数。由判定窗推出，不由帧间隔推出：第一下落在 [1070, 1090]（仍在 ok 窗内），第二下落在 [1125, 1145]（仍在 great 窗 49.5 内）。 */
const MAX_OVERSHOOT_MS = 20
/** 第二下派发超阈值、倒回重试时的倒回量：倒回到 1110，早于它的第一下（最晚 1090）保留。默认 150 ms 会把第一下撤掉，第二下就落到 A 上。 */
const SECOND_SEEK_BACK_MS = 15

interface CircleSnapshot {
  x: number
  y: number
  radius: number
  time: number
  judged: boolean
  result: number | null
}

function buildOsu(setId: number): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,10000,4,2,0,100,1,0

[Metadata]
Title:17d STACK
TitleUnicode:17d STACK
Artist:17d-agent
ArtistUnicode:17d-agent
Creator:17d-agent
Version:STACK
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,${A_TIME_MS},1,0,0:0:0:0:
256,192,${B_TIME_MS},1,0,0:0:0:0:
`
}

function buildOsz(osuText: string, fileName: string): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 26000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

async function stageOrigin(page: Page): Promise<{ left: number; top: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

/** 只读快照：`circleStates` 按时间升序，即 [A, B]。不用于 poll 之外的修改。 */
function readCircles(page: Page): Promise<CircleSnapshot[]> {
  return page.evaluate(() => {
    const r = (
      window as unknown as {
        __owGameplayRuleset?: () => { circleStates: ReadonlyArray<CircleSnapshot> } | null
      }
    ).__owGameplayRuleset?.()
    return (r?.circleStates ?? []).map((c) => ({ x: c.x, y: c.y, radius: c.radius, time: c.time, judged: c.judged, result: c.result }))
  })
}

function within(c: CircleSnapshot, p: { x: number; y: number }): boolean {
  return (p.x - c.x) ** 2 + (p.y - c.y) ** 2 <= c.radius ** 2
}

async function startPlay(page: Page): Promise<{ box: Awaited<ReturnType<typeof stageOrigin>>; transform: ReturnType<typeof createOsuPlayfieldTransform> }> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const osz = buildOsz(buildOsu(917001), '17d-stack.osu')
  await page.getByTestId('osz-file-input').setInputFiles({ name: '17d-stack.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  const box = await stageOrigin(page)
  return { box, transform: createOsuPlayfieldTransform(box.width, box.height) }
}

test('叠圈：前一个没判时在叠合处按下，判定落在 A（开始得早的那个）；A 判完后再按 B，判 B；结算页计数与之相符', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, transform } = await startPlay(page)

  // 前置：两个圆都还没判；叠合中心同时落在 A 与 B 的圆内；第一下的派发余量仍在 A 的 ok 窗内。
  const [a0, b0] = await readCircles(page)
  expect(a0, '前提不成立：应当读到两个圆圈（A、B）').toBeDefined()
  expect(b0, '前提不成立：应当读到两个圆圈（A、B）').toBeDefined()
  const mid = { x: (a0!.x + b0!.x) / 2, y: (a0!.y + b0!.y) / 2 }
  expect(within(a0!, mid) && within(b0!, mid), '前提不成立：叠合中心应同时落在 A 与 B 的圆内').toBe(true)
  const windows = odToHitWindows(5)
  expect(FIRST_PRESS_MS + MAX_OVERSHOOT_MS - A_TIME_MS, '前提不成立：第一下（含派发余量）应落在 A 的 ok 窗内').toBeLessThanOrEqual(windows.ok)
  expect(SECOND_PRESS_MS + MAX_OVERSHOOT_MS - B_TIME_MS, '前提不成立：第二下（含派发余量）应落在 B 的 great 窗内').toBeLessThanOrEqual(windows.great)

  // 第一下：叠合中心，1070 ms 派发。光标留在这里，第二下不再移动（见下）。
  const midScreen = transform.toCanvas(mid.x, mid.y)
  await page.mouse.move(box.left + midScreen.x, box.top + midScreen.y)
  // 页内到点派发（`pressKeyInPageAt`，65 (c)）：页内 2 ms 计时器等到轨道时刻，在读到这一刻的同一个任务里派发 keydown + keyup，超出量就在这个任务里算。
  // 旧写法（Node 侧等时刻 → `keyboard.press` → 再读时刻）的超出量含两次协议往返和最多一个帧距，负载下大概率超过阈值 20。
  // 动作是一整下（down + up）：派发超阈值会倒回重试，只按下不松开的话重试时 Z 还按着，会被当成重复键忽略（`src/engine/InputCapture.ts:378`）。
  // `snapshotCircles`：在派发的同一个页内任务里读两个圆的判定状态。读数不能留到 Node 侧：往返里轨道时钟照常走（负载下几十到几百毫秒），
  // B 的 miss 窗在 1249.5 关，晚到的读数会读到「B 因超时判了 Miss」，把它当成「B 被第一下判了」（旧写法 16 个忙等进程下 10 次里 5 次红在这一句）。
  const first = await pressKeyInPageAt(page, test.info(), { key: 'z', code: 'KeyZ', targetMs: FIRST_PRESS_MS, maxOvershootMs: MAX_OVERSHOOT_MS, maxRetries: 8, snapshotCircles: true })

  // 读数 (a)：第一下之后，A 已判且结果是 Ok，B 未判（输入同步进 ruleset，同一个任务里读到的就是这一下的结果）。
  const afterFirst = first.circles
  expect(afterFirst, '前提不成立：派发的同一个任务里应当读到游玩页钩子的两个圆').not.toBeNull()
  expect(afterFirst![0]?.judged, '第一下按在叠合处，A 应当被判定（官方：A 开始得早，先收到输入）').toBe(true)
  expect(afterFirst![0]?.result, `A 应判 Ok（偏移约 ${FIRST_PRESS_MS - A_TIME_MS} ms 落在 ok 窗内），实际 result=${afterFirst![0]?.result}`).toBe(HitResult.Ok)
  expect(afterFirst![1]?.judged, 'B 不应被第一下判定：第一下只归 A，B 留给下一下按下').toBe(false)

  // 第二下：光标不动（叠合中心在 B 圆内，前置断言已核），1125 ms 派发。A 已判，目标只剩 B。
  // 同样在派发的同一个任务里读：B 判完之后 1 s 游玩屏就结算卸载（`RESULTS_DISPLAY_DELAY_MS`），Node 侧晚到的读数会读到钩子已不在（两个圆都读不到）。
  const second = await pressKeyInPageAt(page, test.info(), {
    key: 'z',
    code: 'KeyZ',
    targetMs: SECOND_PRESS_MS,
    maxOvershootMs: MAX_OVERSHOOT_MS,
    seekBackMs: SECOND_SEEK_BACK_MS,
    maxRetries: 8,
    snapshotCircles: true,
  })
  const afterSecond = second.circles
  expect(afterSecond, '前提不成立：派发的同一个任务里应当读到游玩页钩子的两个圆').not.toBeNull()
  expect(afterSecond![1]?.judged, 'A 判完之后的第二下应判 B').toBe(true)
  expect(afterSecond![1]?.result, `B 应判 Great（偏移约 ${SECOND_PRESS_MS - B_TIME_MS} ms），实际 result=${afterSecond![1]?.result}`).toBe(HitResult.Great)
  expect(afterSecond![0]?.result, 'A 的结果不应因为第二下而改变').toBe(HitResult.Ok)

  // 读数 (b)：结算页的判定明细计数。旧逻辑下 A 被强制 miss，miss 为 1，这里会红。
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('results-breakdown-count-miss')).toHaveAttribute('data-count', '0')
  await expect(page.getByTestId('results-breakdown-count-great')).toHaveText('1')
  await expect(page.getByTestId('results-breakdown-count-ok')).toHaveText('1')

  expect(errors, `叠圈用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
