// 24e 号票验收条件 2：滑条头"打头键"规则——现场与回放逐 tick 相同。手法照抄
// `tests/24c-replay-fidelity.spec.ts`（同一套"真实入口→打完→存档→在结算页重看"闭环，`dumpScoresDb`/
// `selectFirstDifficulty`/`watchFirstScoreAndRead` 三个帮手直接复用同一实现）。
//
// 被测的设计决定：`OsuInputEvent` 新增的 `action`（'down' 帧）与新的 `'actionUp'`（单个动作单独
// 松开）都经过 `applyInput()`/`recordingPatch`，因此会被录进回放——`OsuRuleset.test.mts` 的单测已经
// 用手写帧脚本证过这一点；这里补"从真实入口产生的录制"这一半，`src/replay/recorder.ts` 把
// `action` 当不透明对象存取，这里直接读 IndexedDB 里存下的帧确认 `action`/`actionUp` 字段真的被
// 写进去了，不是靠间接推断。
//
// 断言分两类：
//   「语义证明」= 现场与回放两侧逐项相等——即使两侧都错也会相等。
//   「修复检测器」= 末尾的绝对值断言（tick 命中次数）——纯 HEAD 上会红（tick 在"打头键已经松开、
//     另一个键从未松开过"的场景下应该判 miss，纯 HEAD 上会错判成 hit，同
//     `tests/24e-slider-head-key-rule.spec.ts` 的反例）。
//
// 夹具：单滑条 80px（头 256,192→336,192），头 2000ms，唯一 tick 4000ms（用 `buildSliderModel`
// 实跑核对过，`.tmp/24e-check-replay-tick.mjs`，不是手推），尾 6000ms。时间线（全程真实经过的
// 时间，不 seek——录制/结算/重看这条链路依赖真实的 IndexedDB 写入时机）：
//   ~1500ms 按住 X（secondary，"从滑条开始前就按着"，坐标在头**外**）→ ~2000ms 按 Z（primary）
//   精确命中头 → ~2800ms 单独松开 Z（X 仍按着）→ X 一路按住越过 tick（4000ms）与尾（6000ms），
//   ~6300ms 松开。
//
// 24e 号票修复轮 2 订正（`.tmp/24e-verify-r1.md`）：round 1 版本把 X 的早按放在头的坐标上——
// `headHitAction` 的记录时机对齐官方之后（悬停在未判定的头上的任意合格按下都记，与判定结果无关），
// X 这次悬停按下本身会被记成 headHitAction，与"Z 打头、X 只是背景按住"的场景前提矛盾。改成 X 在
// 头外按下（坐标判据取代"偏移必须超出 400ms miss 窗"这种时序判据）：这条 spec 全程用真实等待
// （`waitUntilTrackTime`，不能用 `seekToTrackTime`，见上面"不 seek"的理由），X 原先贴着
// miss 窗边缘（偏移仅 -500，只比 400ms 边界多 100ms）在真实墙钟调度下并不稳（核实方在负载下实测
// 落点偏移达 -377，反而先把头判掉了）——挪到头外之后这条时序精度要求本身就不存在了，不需要再靠
// 时序余量兜底。
//
// changedExistingAssertions：新增头判定偏移落在命中窗内的断言（`live.events[0]`，确认头确实是被
// Z 命中判定的，不是被 X 误判）。



import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { waitForResultsSettled } from './helpers/resultsSettled'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { collectPageErrors } from './helpers/pageErrors'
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

const HEAD_TIME_MS = 2000
const TICK_TIME_MS = 4000
const TAIL_TIME_MS = 6000
const FINAL_READ_MS = 6300

function buildOsu(setId: number): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,2000,4,2,0,100,1,0

[Metadata]
Title:24e replay
TitleUnicode:24e replay
Artist:24e-agent
ArtistUnicode:24e-agent
Creator:24e-agent
Version:replay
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
256,192,${HEAD_TIME_MS},2,0,L|336:192,1,80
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
  await waitUntilTrackTime(page, FINAL_READ_MS)
  return readState(page)
}

/** 回放帧里 `action`/`'actionUp'` 出现的次数——`action` 是不透明存取（`src/replay/recorder.ts`
 *  头注释），直接读它验证"打头键规则需要的信息真的被录进了回放"，不是靠间接推断。 */
function actionFrameCounts(replays: Array<[string, unknown]>): { downWithAction: number; actionUp: number } {
  let downWithAction = 0
  let actionUp = 0
  for (const [, rep] of replays) {
    for (const f of (rep as { frames: Array<{ action: { kind?: string; action?: string } }> }).frames) {
      if ((f.action?.kind ?? 'down') === 'down' && f.action?.action) downWithAction++
      if (f.action?.kind === 'actionUp') actionUp++
    }
  }
  return { downWithAction, actionUp }
}

test('打头键规则：同一局现场与回放逐 tick 结果相同，且现场 tick 在打头键松开、另一键从未松开过时判 miss', { tag: '@gpu' }, async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const osz = buildOsz(buildOsu(924701), '24e-replay.osu', 10000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '24e-replay.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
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
  const away = transform.toCanvas(256, 360) // 头外——X 的早按落在这里，不会被记成 headHitAction
  await page.mouse.move(box.left + away.x, box.top + away.y)

  // X（secondary）从滑条开始前就按着——坐标在头外（round 2 订正，见文件头注释）。
  await waitUntilTrackTime(page, HEAD_TIME_MS - 500)
  await page.keyboard.down('x')

  // 光标移回头部——Z（primary）命中头，提前 60ms 按下（`gameplay-real-input.spec.ts` 的
  // `PRESS_LEAD_MS` 同一惯例）：`waitUntilTrackTime` 只保证"resolve 时track time>=目标"，随后
  // `page.keyboard.down` 自身的 CDP 往返还会再晚到几十毫秒，不提前量的话落点可能滑出命中窗口
  // （本条 OD0 命中窗口宽，但真实测过整点等待会偶发落到自动 miss 那一侧，见工作文件）。
  await page.mouse.move(box.left + head.x, box.top + head.y)
  await waitUntilTrackTime(page, HEAD_TIME_MS - 60)
  await page.keyboard.down('z')

  // Z 单独松开——X 仍按着，不触发合并 up。
  await waitUntilTrackTime(page, HEAD_TIME_MS + 800)
  await page.keyboard.up('z')

  // X 一路按住越过 tick 与尾。
  await waitUntilTrackTime(page, FINAL_READ_MS)
  await page.keyboard.up('x')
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
  expect(replayState.events.map((e) => e.r), '回放 hitEvents 结果序列应与现场逐个相等').toEqual(live.events.map((e) => e.r))
  expect(replayState.events[0], '回放头判定（结果+输入偏移）应与现场逐位相等').toEqual(live.events[0])
  expect(replayScoreText, '回放结算总分应与现场相等').toBe(liveScoreText)

  // 24e 号票修复轮 2 新增：头判定确实来自这次真实命中（不是 note lock 或被 X 误判）——偏移应该
  // 落在命中窗内。
  expect(Math.abs(live.events[0]?.t ?? Infinity), `头判定偏移应该在命中窗内，实际=${JSON.stringify(live.events[0])}`).toBeLessThan(200)

  // 修复检测器（绝对值）：Z 已经松开、X 从未松开过 ⇒ 规则仍限定 Z ⇒ 没有有效跟踪键 ⇒ tick 应 miss。
  // 纯 HEAD 上会错判成 hit（任意键都算）。
  expect(live.counts[HitResult.LargeTickMiss] ?? 0, `现场 LargeTickMiss 应为 1，counts=${JSON.stringify(live.counts)}`).toBe(1)
  expect(live.counts[HitResult.LargeTickHit] ?? 0, `现场不应该有 LargeTickHit，counts=${JSON.stringify(live.counts)}`).toBe(0)

  // 存下的回放里应该看得到 24e 新增的字段确实被录了下来：至少 2 次带 action 的 down（Z 与 X 各一次）、
  // 至少 1 次 'actionUp'（Z 单独松开那一次）。
  const frameCounts = actionFrameCounts(db.replays)
  expect(frameCounts.downWithAction, `回放里带 action 字段的 down 帧数应该 >= 2，实际=${frameCounts.downWithAction}`).toBeGreaterThanOrEqual(2)
  expect(frameCounts.actionUp, `回放里应该恰有 1 帧 'actionUp'（Z 单独松开那一次），实际=${frameCounts.actionUp}`).toBe(1)

  expect(errors, `打头键回放保真用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
