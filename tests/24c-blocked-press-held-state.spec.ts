// 24c 号票（`.scratch/rebuild/issues/24c-blocked-press-still-held.md`）验收条件 1：SG/AL 门拦下的
// 按下仍应计入"按住"状态。
//
// 场景（票面"偏离场景"一节逐字复现）：SG 或 AL 下，全部松开后，在滑条身体期间按下一个会被门拦下
// 的键——官方 `KeyBindingContainer.PropagatePressed` 在分发之前就把动作加入 `pressedActions`
// （`pinned-framework-2026.629.0:osu.Framework/Input/Bindings/KeyBindingContainer.cs:329`），
// `InputInterceptor`（`pinned-b11b274d:osu.Game.Rulesets.Osu/Mods/InputBlockingMod.cs:111-115`）
// 只挡"分发"这一步（进而挡住 `DrawableHitCircle` 的命中判定），不挡 `pressedActions` 本身；
// `SliderInputManager.updateTracking`（同仓 `Objects/Drawables/SliderInputManager.cs:255`）读的
// 正是 `PressedActions`，不经过被拦的那条传播链——因此滑条应该继续跟随、tick 应该继续命中。
// 修复前（`Gameplay.svelte` 门拦下时直接 `return`，从不记录按住状态）这里必红。
//
// 夹具：单个滑条，`SliderMultiplier=0.4`（官方 `[0.4,3.6]` 硬夹紧的下限——`src/beatmap/parser.ts:449`
// `d.sliderMultiplier = clamp(d.sliderMultiplier, 0.4, 3.6)`，首轮写了 0.2 被静默夹到 0.4，
// 白算了一版公式，这里记下来避免再栽一次）/`SliderTickRate=1`/`beatLength=10000`/长度 80px——按
// `src/modes/osu/sliderObjects.ts` 的 `buildSliderModel`/`generateSliderEvents` 逐字核算
// （用 `.tmp/24c-check-tick2.mjs` 直接跑过 `buildSliderModel` 拿到的真实输出核对，不是手推）：
//   velocity = 100*0.4 / precisionAdjustedBeatLength(1,10000) = 40/10000 = 0.004 px/ms
//   duration = pathDistance(80) / velocity(0.004) = 20000ms → 头 3000ms，尾 23000ms
//   tickDistance = velocity*beatLength/tickRate = 40/1 = 40px → 唯一一个 tick 在 d=40（
//     排除边界 `d>=length-velocity*10=79.96` 不命中，下一个候选 d=80 命中排除边界不生成）
//   tick.time = 3000 + (40/80)*20000 = 13000ms
// 滑条整条路径 80 osu!px 长（头 256,192 → 336,192），tick 落在路径中点（距头 40px），仍然小于
// CS4 的跟随圈半径（`csToRadius(4)≈36.5`，`*FOLLOW_AREA(2.4)≈87.6px`）——全程停在头部坐标点击
// 即可，不需要真的移动鼠标跟随滑条球。这不是走捷径，是刻意把"光标是否精确跟随滑条球"这个无关
// 变量排除在外，只留"按住状态有没有被正确记录"这一个被测变量。
//
// **为什么滑条要拉到 20 秒这么长（`beatLength` 只是缩放旋钮，不影响任何听感/断言；`SliderMultiplier`
// 已经被夹到官方允许的最小值，只能靠 `beatLength` 再放慢）**：首轮红检在服务器上实测撞见过——
// `seekToTrackTime()` 只同步搬 `trackTimeMs`，之后 `AudioClock` 仍在**真实时间**里继续播放；本票
// 要断言的"门拦下按下之后光标仍应按下"在修复前恒为 `false`，`expect.poll` 找不到 `true` 就会一直
// 重试到自己的超时（`playwright.config.ts` 默认 `expect.timeout=30000`），这 30 秒真实时间里游玩
// 没有暂停，会带着谱面时间一起跑——过短的滑条在这段重试期间就已经整局播完、`Gameplay.svelte`
// 卸载、钩子消失，红的表现变成一句无关的 `window.__owOsuCursorIsDownAt is not a function` 而不是
// 干净的"expected true received false"。下面关键的那次 `expect.poll` 额外给了远小于这条滑条总
// 时长的显式 `timeout`，让红以"读到 false"的干净形态出现，不依赖"游玩会不会在超时之前跑完"这个
// 本不该耦合进断言的前提。

import { test, expect } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

function buildOsz(osuText: string, fileName: string, durationMs = 7000): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

/** 头 3000ms、唯一 tick 13000ms、尾 23000ms——见文件头注释的逐字核算。 */
const HEAD_TIME_MS = 3000
const BLOCKED_PRESS_TIME_MS = 8000 // 头已全部松开之后（留足 5s 真实时间余量）、tick 之前，滑条身体期间
const AFTER_TICK_SEEK_MS = 14500 // 越过 tick(13000)，早于尾(23000)，留足 8.5s 余量

function buildOsu(label: string, setId: number): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,10000,4,2,0,100,1,0

[Metadata]
Title:24c ${label}
TitleUnicode:24c ${label}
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
256,192,${HEAD_TIME_MS},2,0,L|336:192,1,80
`
}

async function stageOrigin(page: import('@playwright/test').Page): Promise<{ left: number; top: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

function readGateBlockedCount(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owInputBlockingGateBlockedCount?: number }).__owInputBlockingGateBlockedCount ?? 0)
}

function readCursorDown(page: import('@playwright/test').Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { __owOsuCursorIsDownAt: () => boolean }).__owOsuCursorIsDownAt())
}

/** 51 R3（P1-43）：页内每 16 ms 记一次光标容器的着色（`__owOsuCursorLayer().cursor.flashTint`），整段闪红都落在记录里，不靠抢在 1 秒窗口内轮询。 */
function startCursorTintLog(page: import('@playwright/test').Page): Promise<void> {
  return page.evaluate(() => {
    const w = window as unknown as { __owOsuCursorLayer: () => { cursor: { flashTint: number } }; __owTintLog?: number[] }
    const log: number[] = []
    w.__owTintLog = log
    setInterval(() => log.push(w.__owOsuCursorLayer().cursor.flashTint), 16)
  })
}

function readCursorTintLog(page: import('@playwright/test').Page): Promise<number[]> {
  return page.evaluate(() => [...((window as unknown as { __owTintLog?: number[] }).__owTintLog ?? [])])
}

/** `scoreResultCounts` 是 `ReadonlyMap`——不直接跨 `page.evaluate` 边界返回 Map，在页内先转成
 *  普通对象（数字键），断言仍然在 Node 侧用 `HitResult.*` 常量比对（与 `HitResult` 是否跨边界
 *  序列化无关，这个常量对象整个只在 Node 侧使用）。 */
function readScoreResultCounts(page: import('@playwright/test').Page): Promise<Record<number, number>> {
  return page.evaluate(() => {
    const ruleset = (
      window as unknown as {
        __owGameplayRuleset?: () => { getScoreState: () => { scoreResultCounts: ReadonlyMap<number, number> } } | null
      }
    ).__owGameplayRuleset?.()
    const counts = ruleset?.getScoreState().scoreResultCounts
    const out: Record<number, number> = {}
    if (counts) for (const [k, v] of counts) out[k] = v
    return out
  })
}

for (const scenario of [
  {
    gateAcronym: 'SG',
    // SG（Single Tap）：`createSingleTapGate` 只放行"跟上一次接受的键相同"的按下——先用 Z
    // （leftButton/primary）打头，全部松开后按 X（rightButton/secondary）必被拦下。
    firstKey: 'z',
    blockedKey: 'x',
  },
  {
    gateAcronym: 'AL',
    // AL（Alternate）：`createAlternateGate` 只放行"跟上一次接受的键不同"的按下——先用 Z 打头，
    // 全部松开后再按一次 Z（同一个键）必被拦下。
    firstKey: 'z',
    blockedKey: 'z',
  },
] as const) {
  test(`osu! ${scenario.gateAcronym}: 门拦下的按下仍应计入按住状态——滑条身体期间被拦的按下之后，tick 仍应命中`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)

    const osz = buildOsz(buildOsu(scenario.gateAcronym, 824301 + (scenario.gateAcronym === 'AL' ? 1 : 0)), `24c-${scenario.gateAcronym.toLowerCase()}.osu`)
    await page.getByTestId('osz-file-input').setInputFiles({ name: `24c-${scenario.gateAcronym.toLowerCase()}.osz`, mimeType: 'application/octet-stream', buffer: osz })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

    await openSongSelectMods(page)
    const gateChip = page.getByTestId(`mod-chip-${scenario.gateAcronym.toLowerCase()}`)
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
    const headCanvas = transform.toCanvas(256, 192)
    // 整条滑条 80 osu!px 长（远小于跟随圈半径，见文件头注释），全程停在头部坐标——一次
    // `mouse.move` 之后不再需要跟随滑条球。
    await page.mouse.move(box.left + headCanvas.x, box.top + headCanvas.y)

    // 打头：第一次按键，AL/SG 都无条件放行（`lastAcceptedAction` 初始为 null）。这两条 poll 在
    // 修复前后都应该立刻为真——显式给短超时，不依赖"游玩会不会在超时之前跑完"（见文件头注释）。
    await startCursorTintLog(page)
    await seekToTrackTime(page, HEAD_TIME_MS)
    await page.keyboard.down(scenario.firstKey)
    await expect.poll(() => readCursorDown(page), { message: '打头按下之后光标应处于按下状态', timeout: 3000 }).toBe(true)
    await page.keyboard.up(scenario.firstKey)
    await expect.poll(() => readCursorDown(page), { message: '打头松开之后（全部松开）光标应回到未按下状态', timeout: 3000 }).toBe(false)

    // 滑条身体期间，按下一个会被门拦下的键——门必须真的拦下（前提断言），而不是"光标状态没变化"
    // 这种间接观察。
    const blockedBefore = await readGateBlockedCount(page)
    await seekToTrackTime(page, BLOCKED_PRESS_TIME_MS)
    // seek 是同步搬时间，光标层要到下一帧才看到这次跳变，并在那一帧清掉还没画出来的闪红（`osuCursorLayer.ts` 的 `resetAfterSeek`）。
    // 先等一帧再按，闪红才不会被这次 seek 吞掉；不等的话本机 32 Hz 帧下时常读不到闪红（c-osu1 段报告「范围外发现」第 2 条）。
    await waitForNextRenderFrame(page)
    const tintLogBeforeBlocked = (await readCursorTintLog(page)).length
    await page.keyboard.down(scenario.blockedKey)
    const blockedAfter = await readGateBlockedCount(page)
    expect(
      blockedAfter,
      `${scenario.gateAcronym} 门应该拦下这次按键（键=${scenario.blockedKey}），拦截计数应该 +1；拦截前=${blockedBefore}，拦截后=${blockedAfter}`,
    ).toBe(blockedBefore + 1)

    // 51 R3（P1-43，`InputBlockingMod.cs:25`、`:84`）：被拦下的按下让光标闪红，1000 ms OutQuint 回到白；放行的打头按下不闪。
    // 红的那一段（红通道 255、绿蓝 < 255）整段记在页内日志里；绿蓝只增不减（OutQuint 单调），最后回到 0xffffff。
    await expect
      .poll(async () => (await readCursorTintLog(page)).slice(tintLogBeforeBlocked).some((tint) => (tint >> 16) & 0xff && (tint & 0xff) < 0xff), {
        message: `${scenario.gateAcronym} 门拦下按下之后光标应闪红`,
        timeout: 3000,
      })
      .toBe(true)
    await expect
      .poll(async () => (await readCursorTintLog(page)).at(-1), { message: '闪红 1000 ms 后回到白（无着色）', timeout: 4000 })
      .toBe(0xffffff)
    const tintLog = await readCursorTintLog(page)
    expect(
      tintLog.slice(0, tintLogBeforeBlocked).every((tint) => tint === 0xffffff),
      `${scenario.gateAcronym}：被拦下的按下之前（含放行的打头按下）光标不应闪红`,
    ).toBe(true)
    const flashed = tintLog.slice(tintLogBeforeBlocked).filter((tint) => tint !== 0xffffff)
    expect(flashed.every((tint) => ((tint >> 16) & 0xff) === 0xff), '闪红期间红通道恒为 255').toBe(true)
    const greens = flashed.map((tint) => (tint >> 8) & 0xff)
    expect(greens, '绿通道 OutQuint 只增不减').toEqual([...greens].sort((a, b) => a - b))

    // 24c 号票要修的行为：门拦下的按下仍应计入按住状态——不是靠"applyInput 被调用过"这种间接
    // 观察，直接读光标按下状态（与 24bc「孤儿 up」用例同一个只读钩子）。这是修复前必红的那次
    // poll——显式给短超时（同上面两条，远小于滑条总时长），收尾轮订正：这里此前没有真的写
    // `timeout`，落到 Playwright 默认的 5000ms（不是本文件头注释曾经说的"给了显式 timeout"），
    // 数值上依然远小于滑条总时长、不影响红/绿结论，这里把代码和注释改一致。
    await expect
      .poll(() => readCursorDown(page), {
        message: `${scenario.gateAcronym} 门拦下按下之后，光标仍应处于按下状态（镜像官方 pressedActions 先入栈再分发）——若这里读到 false，说明按住状态没有被正确记录`,
        timeout: 3000,
      })
      .toBe(true)

    // 被测断言（绝对值）：不释放这个被拦下的键，越过 tick 的名义时刻（13000ms）——若按住状态
    // 正确开启，`isTrackingAt` 应该在 tick 到期时读到 true，产出恰好 1 次 LargeTickHit、
    // 0 次 LargeTickMiss。
    await seekToTrackTime(page, AFTER_TICK_SEEK_MS)
    const counts = await readScoreResultCounts(page)
    expect(
      counts[HitResult.LargeTickHit] ?? 0,
      `${scenario.gateAcronym} 门拦下的按下期间滑条 tick 应该命中一次（LargeTickHit），实际计数=${JSON.stringify(counts)}——` +
        '若为 0，说明被拦下的按下没有正确计入按住状态，滑条在这段时间被判定为"没有按住"',
    ).toBe(1)
    expect(counts[HitResult.LargeTickMiss] ?? 0, `不应该有 LargeTickMiss，实际计数=${JSON.stringify(counts)}`).toBe(0)

    await page.keyboard.up(scenario.blockedKey)

    expect(errors, `${scenario.gateAcronym} 门拦下按下仍计入按住状态用例有页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
