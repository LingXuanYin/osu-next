// 20f 修复轮（裁定 6）：长条 note lock 的端到端。从真实入口进：选歌页导入自造的 4K 谱（纯 ASCII），开局。
//
// 谱面：列 0 先放一个长条（头 HEAD_MS、尾 TAIL_MS），再放一个音符（NOTE_MS，在尾之后开始）；长条的头不按。
// 音符开始之后再按下。预期（官方 `OrderedHitPolicy.cs:34-38`：下一个物件已经开始，长条的头就不可击，按下落到音符；
// `:44-53` 的 `HandleHit`：音符命中之后，结束时刻更早、还没判的长条被强制判，`DrawableHoldNote.cs:296-302` 的顺序：
// 长条本身 IgnoreMiss → 头 Miss → 尾 Miss → 身体 ComboBreak）：
//   - 音符被这一下判中；
//   - 长条的头没有被这一下命中（头 Miss）；
//   - 长条本身 IgnoreMiss、尾 Miss、身体 ComboBreak，都是这一下判的，排在音符的命中之后；
//   - 判定落定之后结束按住（`DrawableHoldNote.cs:301`）。
//
// 读：`window.__owGameplayRuleset()`（`Gameplay.svelte` 游玩中的只读钩子）的 `getScoreState().hitEvents`（按判定顺序）与
// `columnObjects`（物件状态）。`__owLastHitEvents` 只在结算页写入，这里不用。
//
// 窗口取 OD 0（miss 188、meh 151，`src/modes/mania/hitWindows.ts`）：头的被动到期在 HEAD_MS + 151，所以按键在音符开始后
// 30 ms 发出（页内等到该谱面时刻再按；按键往返约 10~40 ms，只会让它更晚，仍在音符的窗口之内、头的到期之前）。
//
// 拔线：`node tools/local/mut-copy.mjs 20f-e1` 建副本，副本里 `ManiaRuleset.ts` 的 `handlePress` 改回只瞄准游标
// （旧行为：只看 `columnCursor` 处的物件，循环上界到游标 +1，并去掉可击检查）。`--from` 跑本 spec：按下先被长条的头吃掉，
// 音符没有被这一下判中（读数时已被动 Miss），「音符被这一下判中」断言红（第二阶段实测）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { HitResult, isHit } from '../src/scoring/hitResult.ts'

const HEAD_MS = 12000
const TAIL_MS = 12020
const NOTE_MS = 12030
/** 第二个音符：只为让谱面在按键之前不结束（谱面判完即离开游玩页）。落在列 1，不影响列 0。 */
const LATE_MS = 16000
/** 音符开始之后这么多毫秒再按下（页内等到谱面时刻后才发键）。 */
const PRESS_AFTER_NOTE_MS = 30
const AUDIO_MS = 16500

function buildOsz(osuText: string, name: string, durationMs: number): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [`${name}.osu`]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** 4K：x = 128·列 + 64（与 `tests/helpers/visibility22h4-fixtures.ts` 的 `tap` 同一写法）。 */
const columnX = (column: number): number => column * 128 + 64

/** 长条：`x,y,time,128,0,endTime:0:0:0:0:`；音符：`x,y,time,1,0,0:0:0:0:0:`。HP 0：漏接不会失败。OD 0：窗口最宽。 */
function mapText(): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3
StackLeniency: 0

[Metadata]
Title:20f note lock
TitleUnicode:20f note lock
Artist:20f
ArtistUnicode:20f
Creator:20f
Version:Note lock
Tags:
BeatmapID:0
BeatmapSetID:-20001

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${columnX(0)},192,${HEAD_MS},128,0,${TAIL_MS}:0:0:0:0:
${columnX(0)},192,${NOTE_MS},1,0,0:0:0:0:0:
${columnX(1)},192,${LATE_MS},1,0,0:0:0:0:0:
`
}

/** 页内等到指定谱面时刻（与 `tests/gameplay-real-input.spec.ts` 同一写法；`installTrackTimeCapture` 注入 `__owCurrentTrackTimeMs`）。 */
async function waitUntilTrackTime(page: Page, targetMs: number): Promise<void> {
  await page.evaluate(async (t) => {
    await new Promise<void>((resolve) => {
      function poll() {
        if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t) {
          resolve()
          return
        }
        requestAnimationFrame(poll)
      }
      poll()
    })
  }, targetMs)
}

interface Readback {
  /** 判定事件，按判定顺序（`ruleset.getScoreState().hitEvents`）。 */
  events: { result: number; hasHitWindows: boolean }[]
  /** 列 0 的音符（`columnObjects` 里的 tap）。 */
  note: { judged: boolean; result: number | null } | null
  /** 列 0 的长条（`columnObjects` 里的 hold）。 */
  hold: { headResult: number | null; tailResult: number | null; bodyJudged: boolean; isHolding: boolean } | null
}

async function readJudgements(page: Page): Promise<Readback> {
  return page.evaluate<Readback>(() => {
    type Obj = Record<string, unknown> & { kind: string; column: number }
    const ruleset = (
      window as unknown as {
        __owGameplayRuleset: () => {
          getScoreState: () => { hitEvents: readonly { result: number; hasHitWindows: boolean }[] }
          columnObjects: readonly Obj[]
        } | null
      }
    ).__owGameplayRuleset()
    if (!ruleset) return { events: [], note: null, hold: null }
    const column0 = ruleset.columnObjects.filter((o) => o.column === 0)
    const tap = column0.find((o) => o.kind === 'tap')
    const hold = column0.find((o) => o.kind === 'hold')
    return {
      events: ruleset.getScoreState().hitEvents.map((e) => ({ result: e.result, hasHitWindows: e.hasHitWindows })),
      note: tap ? { judged: tap.judged as boolean, result: tap.result as number | null } : null,
      hold: hold
        ? {
            headResult: hold.headResult as number | null,
            tailResult: hold.tailResult as number | null,
            bodyJudged: hold.bodyJudged as boolean,
            isHolding: hold.isHolding as boolean,
          }
        : null,
    }
  })
}

test('长条 note lock：列 0 长条的头不按，音符开始之后按下，按下落到音符，长条被强制 miss', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'note-lock-20f.osz',
    mimeType: 'application/octet-stream',
    buffer: buildOsz(mapText(), 'note-lock-20f', AUDIO_MS),
  })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  // `playfield-stage` 在装配（loadBeatmap、时钟起步）完成之前就已可见；不等 playState 变成 playing，读到的判定核心是空的。
  await waitForGameplayPlaying(page)

  // 前提：谱面解析成列 0 的一个长条（头 HEAD_MS）接一个音符（NOTE_MS）。时刻从判定核心读，不在测试里重推转换链。
  const layout = await page.evaluate(() => {
    const ruleset = (
      window as unknown as {
        __owGameplayRuleset: () => {
          columnObjects: readonly { kind: string; column: number; time?: number; headTime?: number }[]
        } | null
      }
    ).__owGameplayRuleset()
    return (ruleset?.columnObjects ?? [])
      .filter((o) => o.column === 0)
      .map((o) => ({ kind: o.kind, startMs: o.headTime ?? o.time ?? -1 }))
  })
  expect(layout.map((o) => o.kind), '前提不成立：列 0 应为 长条 后接 音符').toEqual(['hold', 'tap'])
  expect(layout[0]!.startMs, '前提不成立：长条的头时刻').toBe(HEAD_MS)
  expect(layout[1]!.startMs, '前提不成立：音符的时刻').toBe(NOTE_MS)

  // 长条的头不按。等音符开始之后再按下（页内等到谱面时刻后才发键，不提前）。
  await waitUntilTrackTime(page, NOTE_MS + PRESS_AFTER_NOTE_MS)
  await page.keyboard.press('d')
  await page.waitForTimeout(300)

  const after = await readJudgements(page)
  const results = after.events.map((e) => e.result)

  // 音符被这一下判中（可击检查：按下时音符已经开始，长条的头不可击，按下落到音符）。
  const noteResult = after.note?.result ?? null
  expect(after.note?.judged, '音符没有被判').toBe(true)
  expect(noteResult !== null && isHit(noteResult as HitResult), '音符没有被这一下判中').toBe(true)
  const noteAt = after.events.findIndex((e) => e.hasHitWindows && isHit(e.result as HitResult))
  expect(noteAt, '判定事件里没有音符的命中').toBeGreaterThanOrEqual(0)

  // 前提：按下之前没有任何判定（否则长条头可能已被被动到期判掉，强制路径的前提不成立）。
  expect(results.slice(0, noteAt), '前提不成立：按下之前已有判定（长条头可能已被被动到期）').toEqual([])

  // 长条被强制 miss：音符命中之后，依次为长条本身 IgnoreMiss、头 Miss、尾 Miss、身体 ComboBreak。
  expect(
    results.slice(noteAt + 1),
    '长条没有按官方顺序被强制判（长条本身 IgnoreMiss、头 Miss、尾 Miss、身体 ComboBreak）',
  ).toEqual([HitResult.IgnoreMiss, HitResult.Miss, HitResult.Miss, HitResult.ComboBreak])

  // 长条的头没有被这一下命中（旧行为：按下只瞄准游标，会先被头吃掉）。
  expect(after.hold?.headResult, '长条的头被这一下命中了').toBe(HitResult.Miss)
  expect(after.hold?.tailResult, '长条的尾没有被强制判 Miss').toBe(HitResult.Miss)
  expect(after.hold?.bodyJudged, '长条的身体没有被判').toBe(true)

  // 判定落定之后结束按住（裁定 4）。
  expect(after.hold?.isHolding, '判定落定之后长条仍是按住').toBe(false)

  expect(errors, `20f 长条 note lock 用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
