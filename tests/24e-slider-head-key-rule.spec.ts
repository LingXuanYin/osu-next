// 24e 号票（`.scratch/rebuild/issues/24e-slider-head-key-rule.md`）验收条件 1：滑条头判定时
// 若另一个键已经按着，官方只认打头的那个键，直到另一个键从头判定那一刻起第一次变成未按住为止，
// 才接受任意键——`osu.Game.Rulesets.Osu/Objects/Drawables/SliderInputManager.cs:231-247`
// （`timeToAcceptAnyKeyAfter` 的赋值/清空）、`:276-290`（`getInitialHitAction`/
// `isValidTrackingAction`）。本仓修复前（合并 down/up 布尔模型，任意键按着就算）这里必红。
//
// 夹具与 `tests/24c-blocked-press-held-state.spec.ts` 完全一致（同一份逐字核算）：单滑条 80px
// （头 256,192 → 336,192），头 3000ms、唯一 tick 13000ms、尾 23000ms；光标全程停在头部坐标，
// 不跟随滑条球移动（滑条全程只有 80px，远小于 CS4 跟随圈半径 ≈87.6px）。本票场景不涉及任何
// mod（AL/SG 门与"打头键"规则相互独立，见 `OsuRuleset.ts` 与 `Gameplay.svelte` 里"与 24c 的关系"
// 一节的论证），纯默认键位 Z（primary/leftButton）/X（secondary/rightButton）。
//
// 24e 号票修复轮 2 订正（`.tmp/24e-verify-r1.md`）：round 1 版本的反例/正例把"另一个键"（X）的
// 早按直接放在头的坐标上——官方 `headHitAction` 的记录时机是"悬停在未判定的头上的任意合格按下"
// （`DrawableHitCircle.cs:268-299`，与判定结果无关），round 2 修好记录时机之后，X 那次悬停按下
// 本身就会被记成 headHitAction，与"Z 打头、X 全程只是背景按住"的场景前提互相矛盾。改法（核实方
// 建议）：X 的早按挪到头**外**的坐标——位置就不满足，规则的记录/消费两端都不会被这次按下触碰到，
// 不再依赖"这次按下的时刻要精确落在 miss 窗之外"这种时序精度（`seekToTrackTime()` 内部走的是
// `ruleset.seekTo()` 那条同步路径，但 seek 之后到真实 `page.keyboard.down()` 派发之间的这段真实
// 墙钟间隔仍然不可控——核实方在负载下实测过 X 的落点偏移过 ~123ms，贴着 400ms miss 窗边缘的设计
// 在负载下会自己把头判掉、翻转整条测试的前提）。
//
// changedExistingAssertions（本轮改动，供核实方核对）：
//   - 旧：X 在头坐标上、`HEAD_TIME_MS - 500` 按下（依赖偏移超出 400ms miss 窗这一时序判据）。
//     新：X 在头**外**（`away` 坐标）按下，位置判据取代时序判据，不再需要精确控制偏移量。
//   - 新增：两条用例都在头判定之后追加 `hitEvents[0]` 偏移落在命中窗内的断言（确认头确实是被 Z
//     命中判定的，不是被 X 误判或 note lock 吃掉）。
//   - 新增第 4 条用例（SG 反例）：heldOnly（被 SG 门拦下）的按下不应该记 headHitAction——
//     leader 修复轮 2 第 5 条点名要"heldOnly 也记录"这条变异端到端整份精确红，而前 3 条用例都不
//     涉及 AL/SG 门（advisor 复核指出的缺口），单靠单测覆盖不满足这条裁定的字面要求。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

function buildOsz(osuText: string, fileName: string, durationMs = 26000): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** 头 3000ms、唯一 tick 13000ms、尾 23000ms——与 `tests/24c-blocked-press-held-state.spec.ts`
 *  头注释同一份逐字核算（`SliderMultiplier=0.4`/`SliderTickRate=1`/`beatLength=10000`/长度 80px）。
 *  AR 不影响这三个时刻（只影响 preempt），下面的 E3 用例复用同一份几何、只换 AR。 */
const HEAD_TIME_MS = 3000
const TICK_TIME_MS = 13000
const AFTER_TICK_SEEK_MS = 14500 // 越过 tick，早于尾(23000)，留足余量
void TICK_TIME_MS // 保留常量供后续用例引用，当前三条用例都只需要 HEAD_TIME_MS/AFTER_TICK_SEEK_MS

/** 24e 修复轮 3：`extraGateCircleAtMs` 非空时，在滑条**之前**插入一个真实可命中的圆圈——固定在
 *  `away` 坐标（256,360，不在滑条路径/头附近,不会与头/尾产生堆叠或 note lock 交互）,只给 SG
 *  反例用例传,其余三条用例不传,夹具与之前完全一致（仍然"单滑条 80px"，与 24c 逐字一致）。
 *  这么做是因为 `buildNonGameplayPeriods`（`src/mods/inputBlockingGate.ts`）的非游玩时段边界
 *  取自**谱面里时间最早的物件**（`Gameplay.svelte:1004-1006`：`playedBeatmap.hitObjects.map(h=>
 *  h.time)` 再在 `buildNonGameplayPeriods` 里取 `[0]`；`src/beatmap/parser.ts:1014` 已经把
 *  `hitObjects` 按 `time` 升序排过,不依赖 `[HitObjects]` 小节里的书写顺序)——加一个比滑条头更早
 *  的物件会把这条边界往前推,具体算式见 SG 反例用例自己的头注释。 */
function buildOsu(label: string, setId: number, ar = 9, extraGateCircleAtMs?: number): string {
  const extraGateCircle = extraGateCircleAtMs !== undefined ? `256,360,${extraGateCircleAtMs},1,0,0:0:0:0:\n` : ''
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,10000,4,2,0,100,1,0

[Metadata]
Title:24e ${label}
TitleUnicode:24e ${label}
Artist:24e-agent
ArtistUnicode:24e-agent
Creator:24e-agent
Version:${label}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:${ar}
SliderMultiplier:0.4
SliderTickRate:1

[HitObjects]
${extraGateCircle}256,192,${HEAD_TIME_MS},2,0,L|336:192,1,80
`
}

async function stageOrigin(page: Page): Promise<{ left: number; top: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

function readCounts(page: Page): Promise<Record<number, number>> {
  return page.evaluate(() => {
    const r = (
      window as unknown as { __owGameplayRuleset?: () => { getScoreState: () => { scoreResultCounts: ReadonlyMap<number, number> } } | null }
    ).__owGameplayRuleset?.()
    const out: Record<number, number> = {}
    const c = r?.getScoreState().scoreResultCounts
    if (c) for (const [k, v] of c) out[k] = v
    return out
  })
}

/** 前提断言/poll 用——只读 `head.judged`（24e 之前就有的字段，修复前后都成立），不读新增的
 *  `headHitAction`（那是修复本体的一部分，纯 HEAD 上不存在，用它当 poll 目标会让测试在修复前
 *  永远卡在这一步、到不了真正要测的 tick 断言）。 */
function readHeadJudged(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const r = (window as unknown as { __owGameplayRuleset?: () => { sliderStates: Array<{ head: { judged: boolean } }> } | null }).__owGameplayRuleset?.()
    return r?.sliderStates[0]?.head.judged ?? false
  })
}

/** 24e 号票修复轮 2：一次性读（不用于 poll）——确认头确实是被真实输入命中判定的，不是被 note
 *  lock 吃掉、也不是被"另一个键"误判。
 *  24e 修复轮 3 订正（advisor 复核指出）：改成按 `hitObject.time === HEAD_TIME_MS` 找事件，不再
 *  假设"头是这局唯一会先产生判定的物件"——SG 反例用例现在多了一个故意更早被判定的圆圈（见
 *  `buildOsu` 的 `extraGateCircleAtMs`），这个假设对它不成立，原来的 `hitEvents[0]` 会读到那个
 *  圆圈自己的事件而不是头的。`hitObject` 字段类型上是不透明引用（`hitEvent.ts` 头注释），但运行时
 *  就是 `OsuCircleState`，`.time` 在页面上下文里可以直接读；不断言具体是哪个 `HitResult`，只用
 *  `time` 认哪个事件属于头。其余三条用例没有额外物件，这个过滤器退化成"数组里唯一的那条"，
 *  行为与修复轮 2 完全一致。 */
function readHeadHitEvent(page: Page): Promise<{ judged: boolean; firstEventOffsetMs: number | null }> {
  return page.evaluate((headTimeMs) => {
    const r = (
      window as unknown as {
        __owGameplayRuleset?: () => {
          sliderStates: Array<{ head: { judged: boolean } }>
          getScoreState: () => { hitEvents: ReadonlyArray<{ timeOffsetMs: number; hitObject: unknown }> }
        } | null
      }
    ).__owGameplayRuleset?.()
    const judged = r?.sliderStates[0]?.head.judged ?? false
    const events = r?.getScoreState().hitEvents ?? []
    const ev = events.find((e) => (e.hitObject as { time?: number } | null)?.time === headTimeMs)
    return { judged, firstEventOffsetMs: ev ? ev.timeOffsetMs : null }
  }, HEAD_TIME_MS)
}

async function startPlay(page: Page, label: string, setId: number, ar = 9): Promise<{ box: Awaited<ReturnType<typeof stageOrigin>>; transform: ReturnType<typeof createOsuPlayfieldTransform> }> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const osz = buildOsz(buildOsu(label, setId, ar), `24e-${label.toLowerCase()}.osu`)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `24e-${label.toLowerCase()}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  return { box, transform }
}

test('打头键规则（反例，修复前必红）：头判定时另一键已按着且从未松开，打头键松开后 tick 应 miss', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, transform } = await startPlay(page, 'NEG', 924601)
  const head = transform.toCanvas(256, 192)
  const away = transform.toCanvas(256, 360) // 头外的位置——X 的早按落在这里，不会被记成 headHitAction

  // X（secondary）从滑条开始前就按着——"held from before"，但坐标在头外：只测"这个键有没有被
  // 官方规则记成打头键"，不掺杂"这次按下本身悬停在头上"这另一个独立信号（round 2 订正）。
  await page.mouse.move(box.left + away.x, box.top + away.y)
  await seekToTrackTime(page, HEAD_TIME_MS - 500)
  await page.keyboard.down('x')

  // 光标移回头部——Z（primary）精确命中头，内部会记 headHitAction=primary
  // （`OsuRuleset.test.mts` 单测直接验证过这个值），这里额外确认头确实是被这次输入命中判定的。
  await page.mouse.move(box.left + head.x, box.top + head.y)
  await seekToTrackTime(page, HEAD_TIME_MS)
  await page.keyboard.down('z')
  await expect.poll(() => readHeadJudged(page), { timeout: 3000, message: '前提不成立：头没有被判定（Z 精确命中应该立即判定，不管结果是不是 primary）' }).toBe(true)
  const headHit = await readHeadHitEvent(page)
  expect(headHit.firstEventOffsetMs, `前提不成立：头判定应该来自这次真实命中，偏移应该落在命中窗内，实际=${JSON.stringify(headHit)}`).not.toBeNull()
  expect(Math.abs(headHit.firstEventOffsetMs ?? Infinity), `头判定偏移应该在命中窗内（miss 窗 400ms 内，不是 note lock 或误判），实际=${JSON.stringify(headHit)}`).toBeLessThan(400)

  // Z 单独松开——X 仍按着，不触发合并 up；这是"打头键规则"要处理的场景本身。
  await seekToTrackTime(page, HEAD_TIME_MS + 2000)
  await page.keyboard.up('z')

  // X 一路按住越过 tick——官方：X 从未在头判定后有过"未按住"的窗口，规则仍限定 Z；Z 已经松开，
  // 没有有效跟踪键 ⇒ miss。
  await seekToTrackTime(page, AFTER_TICK_SEEK_MS)
  const counts = await readCounts(page)
  expect(
    counts[HitResult.LargeTickMiss] ?? 0,
    `打头键规则应该判 tick miss（X 从未松开过、只放行打头键 Z，而 Z 已经松开），实际计数=${JSON.stringify(counts)}——若为 0，说明本仓仍然是"任意键按着就算"的合并判据，没有实现打头键限定`,
  ).toBe(1)
  expect(counts[HitResult.LargeTickHit] ?? 0, `不应该有 LargeTickHit，实际计数=${JSON.stringify(counts)}`).toBe(0)

  await page.keyboard.up('x')
  expect(errors, `打头键反例用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('打头键规则（正例）：另一键在头判定之后完整松开/重按过一次 ⇒ 解锁，任意键都算', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, transform } = await startPlay(page, 'POS', 924602)
  const head = transform.toCanvas(256, 192)
  const away = transform.toCanvas(256, 360)

  await page.mouse.move(box.left + away.x, box.top + away.y)
  await seekToTrackTime(page, HEAD_TIME_MS - 500)
  await page.keyboard.down('x')

  await page.mouse.move(box.left + head.x, box.top + head.y)
  await seekToTrackTime(page, HEAD_TIME_MS)
  await page.keyboard.down('z')
  await expect.poll(() => readHeadJudged(page), { timeout: 3000, message: '前提不成立：头没有被判定（Z 精确命中应该立即判定，不管结果是不是 primary）' }).toBe(true)
  const headHit = await readHeadHitEvent(page)
  expect(Math.abs(headHit.firstEventOffsetMs ?? Infinity), `头判定偏移应该在命中窗内（miss 窗 400ms 内），实际=${JSON.stringify(headHit)}`).toBeLessThan(400)

  await seekToTrackTime(page, HEAD_TIME_MS + 2000)
  await page.keyboard.up('z')

  // X 也完整松开、重新按下——制造"从头判定起，另一个键至少变成过一次未按住"的窗口，规则应该解锁。
  await seekToTrackTime(page, HEAD_TIME_MS + 4000)
  await page.keyboard.up('x')
  await seekToTrackTime(page, HEAD_TIME_MS + 4300)
  await page.keyboard.down('x')

  await seekToTrackTime(page, AFTER_TICK_SEEK_MS)
  const counts = await readCounts(page)
  expect(
    counts[HitResult.LargeTickHit] ?? 0,
    `X 曾经完整松开过一次 ⇒ 规则应该解锁为任意键，X 在 tick 时刻正按着 ⇒ 应该 hit，实际计数=${JSON.stringify(counts)}`,
  ).toBe(1)
  expect(counts[HitResult.LargeTickMiss] ?? 0, `不应该有 LargeTickMiss，实际计数=${JSON.stringify(counts)}`).toBe(0)

  await page.keyboard.up('x')
  expect(errors, `打头键正例用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 24e 号票修复轮 2 新增：E3 形态正向用例——核实方 opus `.tmp/v-24e-r1-specs/v24e-probe.spec.ts`
// 的 E3 场景端到端版（单测版见 `OsuRuleset.test.mts` 同名注释的测试，这里额外验证真实键盘事件
// 经 `InputCapture`/`recordingPatch` 整条接线也是同一个结果，不只是纯逻辑层）。
//
// 头存活期内先有一次悬停按下（None，超出 400ms miss 窗但仍在 preempt 内，不产生判定）——按官方
// `DrawableHitCircle.cs:268-299` 这次按下也要记 `headHitAction`；随后"另一个键"在头外按住、全程
// 未松开；最后头被真正命中（同一个键），tick 应该 HIT——因为记录时刻（悬停按下那一刻）早于"另一
// 个键"开始按住的时刻，按官方语义"另一个键在记录那一刻不在按下集合里 ⇒ 立即解锁"。
//
// 用 AR5（preempt=1200ms）而不是前两条用例的 AR9（preempt=600ms）：悬停按下要选在"超出 400ms
// miss 窗、但仍在 preempt 存活期内"这个区间——AR9 只有 200ms 宽（[400,600)），AR5 有 800ms 宽
// （[400,1200)），留给 `seekToTrackTime()` 之后真实按键派发的墙钟抖动（核实方核出过 ~123ms 量级）
// 足够的双向余量，不会重蹈两份旧 spec 贴着边缘的覆辙。
// ---------------------------------------------------------------------------------------------

test('打头键规则（E3 正例）：头存活期内超出 miss 窗的悬停按下也要记 headHitAction——与判定结果无关，另一键全程按住也应该 HIT', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, transform } = await startPlay(page, 'E3', 924603, 5) // AR5 ⇒ preempt=1200ms
  const head = transform.toCanvas(256, 192)
  const away = transform.toCanvas(256, 360)

  // 悬停按下：偏移 -900（超出 400ms miss 窗，仍在 1200ms 的 preempt 存活期内，双向各约 300~500ms
  // 余量），快速按下又松开——这次按下本身不应该产生判定，但应该记 headHitAction。
  await page.mouse.move(box.left + head.x, box.top + head.y)
  await seekToTrackTime(page, HEAD_TIME_MS - 900)
  await page.keyboard.down('z')
  await page.keyboard.up('z')
  await expect(readHeadJudged(page)).resolves.toBe(false)

  // "另一个键"（X）在这次悬停按下**之后**才开始按住,且落在头外——从记录那一刻（HEAD_TIME_MS-900）
  // 的视角看，X 当时根本没按下，按官方语义应该立即解锁。
  await page.mouse.move(box.left + away.x, box.top + away.y)
  await seekToTrackTime(page, HEAD_TIME_MS - 400)
  await page.keyboard.down('x')

  // 真正命中头——同一个键（Z），首次生效不覆盖，headHitTimeMs 应该仍然是 HEAD_TIME_MS-900
  // （由 `OsuRuleset.test.mts` 的单测直接验证；这里只看可观测的判定结果）。
  await page.mouse.move(box.left + head.x, box.top + head.y)
  await seekToTrackTime(page, HEAD_TIME_MS)
  await page.keyboard.down('z')
  await expect.poll(() => readHeadJudged(page), { timeout: 3000, message: '前提不成立：头没有被真正命中判定' }).toBe(true)
  const headHit = await readHeadHitEvent(page)
  expect(Math.abs(headHit.firstEventOffsetMs ?? Infinity), `头判定偏移应该在命中窗内（miss 窗 400ms 内），实际=${JSON.stringify(headHit)}`).toBeLessThan(400)

  await seekToTrackTime(page, HEAD_TIME_MS + 500)
  await page.keyboard.up('z') // Z 松开，X 从头到尾没有松开过

  await seekToTrackTime(page, AFTER_TICK_SEEK_MS)
  const counts = await readCounts(page)
  expect(
    counts[HitResult.LargeTickHit] ?? 0,
    `官方推导：记录时刻（悬停按下）早于 X 开始按住的时刻 ⇒ 立即解锁 ⇒ tick 时刻任意键都算，X 全程按着 ⇒ 应该 HIT，实际计数=${JSON.stringify(counts)}——` +
      '若为 0，说明记录时机仍然错记成"真正命中"那一刻（round 1 的缺陷）',
  ).toBe(1)
  expect(counts[HitResult.LargeTickMiss] ?? 0, `不应该有 LargeTickMiss，实际计数=${JSON.stringify(counts)}`).toBe(0)

  await page.keyboard.up('x')
  expect(errors, `打头键 E3 正例用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 24e 号票修复轮 2 新增：SG 反例——heldOnly（被门拦下）的按下不应该记 headHitAction。
//
// 前 3 条用例都不涉及 AL/SG 门（"另一个键"要么在头外按、要么根本没被拦下），测不出"heldOnly 也
// 记录"这个变异（advisor 复核 + leader 修复轮 2 第 5 条都点名了这个缺口）；`OsuRuleset.test.mts`
// 已经有等价单测精确覆盖同一段代码，但裁定原话是"整份精确红"，这里补一条端到端。
//
// 场景（照抄 `tests/24c-blocked-press-held-state.spec.ts` 的 SG 装配手法）：SG 只放行"跟上一次
// 接受的键相同"的按下。Z 先在头**外**点一下又松开（建立 lastAccepted=primary，不触碰头）→
// 光标移到头上，X（跟上一次接受的键不同）在头存活期内按下——SG 拦下，`heldOnly:true` 转发给
// ruleset，按官方 `KeyBindingContainer.PropagatePressed`/`InputInterceptor` 只挡"分发"不挡
// "计入按住"这条 24c 已经核过的行为，X 从此持续按住（不释放）→ Z（同一个键，SG 放行）真正打头 →
// Z 松开 → X 一路按住越过 tick。
// 官方推导：headHitAction 应该由 Z 的真正命中设定（primary），X 被拦下的那次按下不算
// （`InputInterceptor` 挡在 `OnPressed` 之前，24c 已核）——X 从头判定那一刻起从未松开过 ⇒ 规则
// 限定 primary（Z）；Z 已经松开 ⇒ 没有有效跟踪键 ⇒ tick 应该 MISS。
// 若"heldOnly 也记录"（本轮要防的变异）：X 那次被拦的按下会错误记成 headHitAction=secondary，
// 而 Z 从未在"X 被记下的那一刻"按住过（它更早已经松开），按官方语义立即解锁 ⇒ 任意键都算 ⇒
// X 全程按着 ⇒ 变成 HIT——两个结果互斥，精确区分。
//
// 24e 修复轮 3 订正——这条用例首次上云端跑就在自己的前提断言（`:357`，拦截前=0/拦截后=0）上红，
// 从未真正跑到过上面推导的那段（leader 首次云端跑的日志 `<leader-scratch>/24e-base-102259.log`）。
// 根因（官方出处 `pinned-b11b274d:osu.Game.Rulesets.Osu/Mods/InputBlockingMod.cs:50-58,76-100`，
// 与 `osu.Game.Rulesets.Osu/Scoring/OsuHitWindows.cs:14,39-44`）：
//   `nonGameplayPeriods` 只由**谱面里时间最早的物件**决定（官方 `:52` `getValidJudgementTime(
//   ruleset.Objects.First())`；本仓 `Gameplay.svelte:1004-1006` 同一算法），`:78-79`
//   `checkCorrectAction` 在这段时段内无条件放行**且不touch `LastAcceptedAction`**——本仓
//   `inputBlockingGate.ts` 的 `createGate.checkAction` 逐字对应。round 2 的夹具只有一个物件
//   （滑条头，3000ms），而 `buildOsu` 的 `OverallDifficulty` 写死是 `0`（不随 `ar` 参数变化）：
//     meh(OD=0) = floor(DifficultyRange(0,200,150,100)) - 0.5
//               = floor(150 + (150-200)*((0-5)/5)) - 0.5 = floor(150+50) - 0.5 = 199.5ms
//     （`OsuHitWindows.MEH_WINDOW_RANGE=(200,150,100)`，与本仓 `difficultyRanges.ts:99,116-121`
//     的 `MEH_WINDOW_RANGE`/`odToHitWindows` 逐字一致）
//     intro 边界 = HEAD_TIME_MS(3000) - meh(199.5) - 1 = 2799.5ms
//   round 2 设计里"建立 lastAccepted"的 Z（HEAD_TIME_MS-2000=1000ms）与"应被拦"的 X
//   （HEAD_TIME_MS-400=2600ms）两次按下都 `<= 2799.5`——两次都落在非游玩时段：Z 那次"免费放行"
//   但不设 `lastAcceptedAction`（仍是 `null`），X 那次同样"免费放行"（`checkValidNewAction(null,
//   secondary)` 本来就会放行，但走的是 `:78-79` 那条提前 return，门禁逻辑根本没被求值）——
//   `blockedCount` 因此 0→0，这正是前提断言失败的原因，不是生产缺陷。
//
// 修法（不改变场景意图：Z 建立占用、X 被拦、Z 真正打头、X 全程按住越过 tick 应 miss）：给
// `buildOsu` 多传 `extraGateCircleAtMs`，在滑条**之前**插入一个躺在 `away` 坐标（256,360，
// 不在头/路径附近）的真实圆圈，时间仍用原来的 `HEAD_TIME_MS-2000=1000ms`——`nonGameplayPeriods`
// 现在由这个新物件（谱面最早）决定：
//   新边界 = 1000 - 199.5 - 1 = 799.5ms
//   Z 建立占用的按下恰好在这个新物件自己的 StartTime（1000ms）——对任意物件，"在它自己的
//   StartTime 按下"永远满足 `StartTime > StartTime - meh - 1`（`meh+1>0` 恒成立），所以这次按下
//   必然落在由它自己定义的 intro 边界之后，margin=200.5ms。
//   X 被拦的按下仍在 2600ms——`2600 > 799.5`，margin=1800.5ms，远大于 r2 核实方量到的 ~123ms
//   真实墙钟抖动（`seekToTrackTime()` 之后到 `page.keyboard.down()` 实际派发之间），不会被同一类
//   漂移吃掉。
// 这个新圆圈会产生自己的 `hitEvents` 条目（比头先判定）——`readHeadHitEvent()` 已经改成按
// `hitObject.time===HEAD_TIME_MS` 找事件而不是取 `hitEvents[0]`，不受影响；不断言这个圆圈自己的
// 判定结果（它只是门禁状态的脚手架，迟到几十毫秒命中 Meh/Miss 都无所谓，不影响
// `LargeTickMiss`/`LargeTickHit` 这两个真正的断言目标）。note lock 不受影响：这个新物件是全局
// 最早的物件（它前面没有未判定的物件可以拦它），而且 Z 会在头被按下之前就把它判定掉（无论是否
// 精确命中，`judgeCircle` 都会把 `judged` 设为 `true`，见该方法顶部），因此头被按下时它已经不在
// note lock 的"未判定更早物件"集合里。
// ---------------------------------------------------------------------------------------------

function readGateBlockedCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owInputBlockingGateBlockedCount?: number }).__owInputBlockingGateBlockedCount ?? 0)
}

/** 24e 修复轮 3：见 `buildOsu` 的 `extraGateCircleAtMs` 与这条用例头注释的算式——这个新圆圈的
 *  StartTime 本身就是 `nonGameplayPeriods` 的新边界参照点，沿用 round 2 原来给"建立占用"那次按下
 *  选的时刻（`HEAD_TIME_MS - 2000`），不是巧合：margin 的推导（"在物件自己的 StartTime 按下恒
 *  在它自己定义的 intro 边界之后"）对这个时刻成立，不需要另选一个数。 */
const SG_EARLY_CIRCLE_TIME_MS = HEAD_TIME_MS - 2000 // = 1000ms

test('打头键规则（SG 反例）：被 SG 门拦下的按下不应该记 headHitAction，仍应按打头键限定判 miss', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const osz = buildOsz(buildOsu('SG', 924604, 9, SG_EARLY_CIRCLE_TIME_MS), '24e-sg.osu')
  await page.getByTestId('osz-file-input').setInputFiles({ name: '24e-sg.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const gateChip = page.getByTestId('mod-chip-sg')
  await gateChip.click()
  await expect(gateChip).toHaveClass(/active/)

  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)

  const box = await stageOrigin(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const head = transform.toCanvas(256, 192)
  const away = transform.toCanvas(256, 360)

  // 24e 修复轮 3：头外点一下 Z、立即松开——这次按下现在真的落在一个圆圈上（`SG_EARLY_CIRCLE_TIME_MS`
  // 处由 `extraGateCircleAtMs` 插入的那个），不再是"悬空点击"：它既让 SG 记下 lastAccepted=primary
  // （第一次按下 SG 无条件放行，`lastAcceptedAction` 初始为 null），也把 `nonGameplayPeriods` 的
  // 边界推到这次按下自己之前（见本用例头注释的算式）——round 2 版本这次点击没有对应任何物件，
  // 边界仍然钉在滑条头上，两次按下都落在边界之前的非游玩时段，前提断言因此恒为假。不触碰头
  // （`away` 坐标，不在头/路径附近），不影响"头应该被 Z 的真正命中判定"这条场景意图。
  await page.mouse.move(box.left + away.x, box.top + away.y)
  await seekToTrackTime(page, SG_EARLY_CIRCLE_TIME_MS)
  await page.keyboard.down('z')
  await page.keyboard.up('z')

  // 光标移到头上——X 在头存活期内按下（HEAD_TIME_MS - 400，preempt=600 ⇒ 存活期从 2400 起），
  // 跟上一次接受的键（Z/primary）不同，SG 应该拦下。
  await page.mouse.move(box.left + head.x, box.top + head.y)
  const blockedBefore = await readGateBlockedCount(page)
  await seekToTrackTime(page, HEAD_TIME_MS - 400)
  await page.keyboard.down('x')
  const blockedAfter = await readGateBlockedCount(page)
  expect(blockedAfter, `前提不成立：SG 门应该拦下这次按下（X，跟上一次接受的键不同），拦截前=${blockedBefore}，拦截后=${blockedAfter}`).toBe(blockedBefore + 1)
  await expect(readHeadJudged(page)).resolves.toBe(false)

  // Z（跟上一次接受的键相同，SG 放行）真正打头。
  await seekToTrackTime(page, HEAD_TIME_MS)
  await page.keyboard.down('z')
  await expect.poll(() => readHeadJudged(page), { timeout: 3000, message: '前提不成立：头没有被真正命中判定' }).toBe(true)
  const headHit = await readHeadHitEvent(page)
  expect(Math.abs(headHit.firstEventOffsetMs ?? Infinity), `头判定偏移应该在命中窗内（miss 窗 400ms 内），实际=${JSON.stringify(headHit)}`).toBeLessThan(400)

  await seekToTrackTime(page, HEAD_TIME_MS + 500)
  await page.keyboard.up('z') // Z 松开，X（被拦、从未真正按过手柄意义上的"松开"）从头到尾没有松开过

  await seekToTrackTime(page, AFTER_TICK_SEEK_MS)
  const counts = await readCounts(page)
  expect(
    counts[HitResult.LargeTickMiss] ?? 0,
    `被 SG 拦下的按下不应该记 headHitAction，headHitAction 应该来自 Z 的真正命中；X 从头判定起从未松开 ⇒ 规则限定 Z，Z 已松开 ⇒ 应该 MISS，实际计数=${JSON.stringify(counts)}——` +
      '若不是，说明 heldOnly 的按下被错误地记成了 headHitAction',
  ).toBe(1)
  expect(counts[HitResult.LargeTickHit] ?? 0, `不应该有 LargeTickHit，实际计数=${JSON.stringify(counts)}`).toBe(0)

  await page.keyboard.up('x')
  expect(errors, `打头键 SG 反例用例有页面错误:\n${errors.join('\n')}`).toEqual([])
})
