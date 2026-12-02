// 24c 号票收尾轮：核实方（v-24c-r1，opus 独立对抗核实）交接的回放保真端到端——原稿
// `.tmp/v-24c-r1-specs/v24c-replay.spec.ts` 的 R1 部分，本轮实现方整理进仓库（票面
// `.scratch/rebuild/issues/24c-blocked-press-still-held.md`，核实报告 `.tmp/24c-verify-r1.md`
// §2/§8(4)）。R2（跨构建：修复前录的既有回放在当前构建上重放）依赖一份修复前构建单独录制的
// IndexedDB 快照，是一次性证据，已在核实报告里记录结论，不适合作为常驻回归用例，不落进仓库。
//
// 被测的设计决定：`Gameplay.svelte` 门拦分支把"这次按下被拦"以 `heldOnly:true` 烘进正常的
// `ruleset.applyInput()` 调用（经过 `recordingPatch`），而不是绕开它——`src/replay/
// liveRecordPlaybackFidelity.test.mts`（单测层）与 `OsuRuleset.test.mts` 里"回放保真"那条已经
// 用手写帧脚本证过这一点；这里补的是**从真实入口**（导入谱面→开 mod→真实键盘/指针→打完一
// 局→存档→在结算页重看）产生的录制，逐档/结果序列/头偏移/总分与 IndexedDB 里实际存下的帧数
// 一起断言——单测层无法覆盖"真实录制通路（`attachRecordingPatch` 挂在哪个 ruleset 实例、
// IndexedDB 怎么存取）有没有正确接上"这一半。
//
// 断言分两类：
//   「语义证明」= 现场与回放两侧逐项相等——即使两侧都错也会相等，核实方记录纯 HEAD 上这部分也成立。
//   「修复检测器」= 末尾的绝对值断言（tick2 命中次数、`heldOnlyFrameCount`）——纯 HEAD 上会红
//     （tick2 在被拦键按住期间应该命中却判 miss）。
//
// 夹具：单滑条 120px（头 256,192→376,192），头 2000ms，两个 tick（4000/6000ms，用
// `buildSliderModel` 实跑核对过，不是手推），尾 8000ms。时间线：约 2000ms 按打头键、约 2300ms
// 松开并把光标挪到滑条路径中点（tick1 因为没人按住，必然 miss——用来跟 tick2 对照）；约 5000ms
// 按下一个会被门拦下的键并一直按住，覆盖 tick2 与尾；约 8150ms 松开。全程走真实经过的时间
// （不 seek）——录制/结算/重看这条链路依赖真实的 IndexedDB 写入时机，不能用确定性跳字表达。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { waitForResultsSettled } from './helpers/resultsSettled'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

function buildOsz(osuText: string, fileName: string, durationMs: number): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

function buildOsu(label: string, setId: number): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,2000,4,2,0,100,1,0

[Metadata]
Title:24c replay ${label}
TitleUnicode:24c replay ${label}
Artist:24c-agent
ArtistUnicode:24c-agent
Creator:24c-agent
Version:${label}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:0.4
SliderTickRate:1

[HitObjects]
256,192,2000,2,0,L|376:192,1,120
`
}

type State = { counts: Record<number, number>; events: Array<{ r: number; t: number }>; judged: number; total: number }

function readState(page: Page): Promise<State> {
  return page.evaluate(() => {
    const r = (
      window as unknown as {
        __owGameplayRuleset?: () => {
          getScoreState: () => {
            scoreResultCounts: ReadonlyMap<number, number>
            hitEvents: ReadonlyArray<{ result: number; timeOffsetMs: number }>
            judgedCount: number
            totalCount: number
          }
        } | null
      }
    ).__owGameplayRuleset?.()
    const s = r!.getScoreState()
    const counts: Record<number, number> = {}
    for (const [k, v] of s.scoreResultCounts) counts[k] = v
    return { counts, events: s.hitEvents.map((e) => ({ r: e.result, t: Math.round(e.timeOffsetMs * 1000) / 1000 })), judged: s.judgedCount, total: s.totalCount }
  })
}

const readGateBlockedCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { __owInputBlockingGateBlockedCount?: number }).__owInputBlockingGateBlockedCount ?? 0)

/** 直接读 IndexedDB 存下的回放记录——不经过任何 UI，绕开"结算页有没有正确写盘"这类间接推断。 */
async function dumpScoresDb(page: Page): Promise<{ records: Array<[string, unknown]>; replays: Array<[string, unknown]> }> {
  return page.evaluate(async () => {
    function readAll(dbName: string, storeName: string): Promise<Array<[string, unknown]>> {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName)
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          if (!db.objectStoreNames.contains(storeName)) return resolve([])
          const tx = db.transaction(storeName, 'readonly')
          const store = tx.objectStore(storeName)
          const keysReq = store.getAllKeys()
          const valsReq = store.getAll()
          tx.oncomplete = () => resolve((keysReq.result as string[]).map((k, i) => [String(k), valsReq.result[i]]))
          tx.onerror = () => reject(tx.error)
        }
      })
    }
    return { records: await readAll('osu-web-scores', 'records'), replays: await readAll('osu-web-scores-replays', 'replays') }
  })
}

async function selectFirstDifficulty(page: Page): Promise<void> {
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：导入后唯一的一行已被自动选中，再点它 = 开局
  await page.getByTestId('start-difficulty').first().waitFor({ state: 'visible' })
}

async function watchFirstScoreAndRead(page: Page): Promise<State> {
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1)
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('score-row').first().click()
  // 30 号票：点卡片先进成绩详情页，回放从详情页的「回放」进。
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  await waitUntilTrackTime(page, 8150)
  return readState(page)
}

/** 回放帧里恰好带 `heldOnly:true` 的个数——`action` 是不透明存取（见 `src/replay/recorder.ts`
 *  头注释），这里直接读它验证"门拦下的那次按下确实被记进了回放"，不是靠间接推断。 */
function heldOnlyFrameCount(replays: Array<[string, unknown]>): number {
  let n = 0
  for (const [, rep] of replays) {
    for (const f of (rep as { frames: Array<{ action: { heldOnly?: boolean } }> }).frames) if (f.action?.heldOnly === true) n++
  }
  return n
}

const SCENARIOS = [
  { acr: 'SG' as const, firstKey: 'z', blockedKey: 'x', setId: 924501 },
]

for (const sc of SCENARIOS) {
  test(`R1 ${sc.acr}：同一局现场与回放逐 tick 结果相同，且现场 tick2 在被拦键按住期间命中`, { tag: '@gpu' }, async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    const osz = buildOsz(buildOsu(sc.acr, sc.setId), `24c-replay-${sc.acr.toLowerCase()}.osu`, 12000)
    await page.getByTestId('osz-file-input').setInputFiles({ name: `24c-replay-${sc.acr.toLowerCase()}.osz`, mimeType: 'application/octet-stream', buffer: osz })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
    await openSongSelectMods(page)
    const chip = page.getByTestId(`mod-chip-${sc.acr.toLowerCase()}`)
    await chip.click()
    await expect(chip).toHaveClass(/active/)
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
    await waitForGameplayPlaying(page)

    const box = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const rect = el.getBoundingClientRect()
      return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
    })
    const transform = createOsuPlayfieldTransform(box.width, box.height)
    const head = transform.toCanvas(256, 192)
    const mid = transform.toCanvas(316, 192)
    await page.mouse.move(box.left + head.x, box.top + head.y)

    // 打头，随即松开——tick1（4000ms）没人按住，必然 miss，用来跟 tick2 做对照。
    await waitUntilTrackTime(page, 1985)
    await page.keyboard.down(sc.firstKey)
    await waitUntilTrackTime(page, 2300)
    await page.keyboard.up(sc.firstKey)
    await page.mouse.move(box.left + mid.x, box.top + mid.y)

    // 24c 修复本体：按下一个会被门拦下的键并一直按住，跨过 tick2（6000ms）与尾（8000ms）。
    await waitUntilTrackTime(page, 5000)
    const before = await readGateBlockedCount(page)
    await page.keyboard.down(sc.blockedKey)
    const after = await readGateBlockedCount(page)
    expect(after, `${sc.acr}：~5000ms 这一下应被门拦下`).toBe(before + 1)

    await waitUntilTrackTime(page, 8150)
    await page.keyboard.up(sc.blockedKey)
    const live = await readState(page)

    await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })
    // #17 PR-1：总分从 0 滚到终值，等滚完再读。
    await waitForResultsSettled(page)
    const liveScoreText = await page.getByTestId('results-score').textContent()
    const db = await dumpScoresDb(page)

    await page.getByTestId('results-back').click()
    await selectFirstDifficulty(page)
    const replayState = await watchFirstScoreAndRead(page)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 15000 })
    await waitForResultsSettled(page)
    const replayScoreText = await page.getByTestId('results-score').textContent()

    // 语义证明：现场与回放逐项相等（两边同错也会相等，真正的修复检测器是下面的绝对值断言）。
    expect(live.judged, '前提不成立：现场读数时应已全部判定').toBe(live.total)
    expect(replayState.counts, '回放 scoreResultCounts 应与现场逐档相等').toEqual(live.counts)
    // 头（按键判定）的偏移来自输入时间戳，必须逐位相等；tick/尾的偏移是"判定那一帧的谱面时间 -
    // 名义时刻"，随 rAF 落点变化（HEAD 与修复版两边都这样，不是本票引入的误差），只比结果序列。
    expect(replayState.events.map((e) => e.r), '回放 hitEvents 结果序列应与现场逐个相等').toEqual(live.events.map((e) => e.r))
    expect(replayState.events[0], '回放头判定（结果+输入偏移）应与现场逐位相等').toEqual(live.events[0])
    expect(replayScoreText, '回放结算总分应与现场相等').toBe(liveScoreText)

    // 修复检测器（绝对值）：tick1（未按住）miss、tick2（被拦键按住）hit；回放里恰好录下 1 帧
    // heldOnly。纯 HEAD 上 tick2 会判 miss、heldOnlyFrameCount 恒为 0（`heldOnly` 字段不存在）。
    expect(live.counts[HitResult.LargeTickHit] ?? 0, `现场 LargeTickHit 应为 1，counts=${JSON.stringify(live.counts)}`).toBe(1)
    expect(live.counts[HitResult.LargeTickMiss] ?? 0, `现场 LargeTickMiss 应为 1（tick1 没人按住），counts=${JSON.stringify(live.counts)}`).toBe(1)
    expect(heldOnlyFrameCount(db.replays), '存下的回放里应恰有 1 帧 heldOnly').toBe(1)
    expect(errors, `${sc.acr} 回放保真用例有页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
