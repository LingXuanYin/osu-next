// 23b 号票：局内速率贯通——验收条件 1/2/4/5 的端到端。验收条件 3（Adaptive Speed 方向/夹取）
// 已经在 `src/modes/gameplayRateWiring.test.mts` 里用真实 `ModeRuleset`（不经过 UI）覆盖过，
// 这里不重复，专注"这些效果真的能从选歌页的 mod 面板一路打到结算页"。
//
// ⚠️ 本文件按 23b 号票正文硬约束**没有跑过**（"不要跑 npx playwright test/npm run preview"）——
// leader 统一跑 e2e 时请把这批也纳入，并把结果如实写回票面。
//
// **前置缺口已补（2026-09-13，leader）**：`App.svelte` 原先没把选歌页载荷里的 `mods` 转给
// `Gameplay`，选中的任何 mod 都到不了游玩屏。接线时一并去掉了选歌页自己烤 HR/EZ 的那一遍——
// 否则 HR 会被烤两遍（`applyModsToBeatmap` 不幂等），见 `tests/mods-bake-once.spec.ts`。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { computeUnstableRate } from '../src/scoring/unstableRate.ts'

/** `page.evaluate` 的返回值只取用得到的原始字段——`HitEvent.hitObject`/`lastHitObject` 是
 *  ruleset 内部状态对象的不透明引用（osu! 滑条头/滑条之间还互相循环引用），不必要地把它们带出
 *  浏览器上下文既没有意义也徒增序列化风险，这里只在页内 `map` 成纯数据。 */
interface SerializableHitEvent {
  readonly timeOffsetMs: number
  readonly gameplayRate: number
  readonly hasHitWindows: boolean
  readonly result: number
}

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

/** OD=0（最宽 Great 半窗 79.5ms）：留出足够容差去主动打偏几毫秒而不掉出 Great 档，
 *  这是本文件"逐事件 gameplayRate 不同"用例需要的（偏差为 0 时 UR 恒为 0，测不出速率换算）。 */
function buildRateFixtureOsu(circles: readonly CircleFixture[]): string {
  const objects = circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Rate Wiring Fixture
TitleUnicode:Rate Wiring Fixture
Artist:23b 号票
ArtistUnicode:23b 号票
Creator:23b 号票
Version:RateWiring
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
}

function buildRateFixtureOsz(circles: readonly CircleFixture[], name: string): Buffer {
  const osuText = buildRateFixtureOsu(circles)
  const wavDataUri = synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const zipped = zipSync({ [`${name}.osu`]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes })
  return Buffer.from(zipped)
}

async function importAndOpenSongSelect(page: import('@playwright/test').Page, oszBuffer: Buffer, name: string): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: oszBuffer })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

async function clickCircles(
  page: import('@playwright/test').Page,
  circles: readonly (CircleFixture & { offsetMs?: number })[],
): Promise<void> {
  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const targets = circles.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs + (c.offsetMs ?? 0) }
  })

  await page.evaluate(async (scheduledTargets) => {
    function waitUntilTrackTime(target: number): Promise<void> {
      return new Promise((resolve) => {
        function poll() {
          if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= target) {
            resolve()
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      })
    }
    const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    for (const t of scheduledTargets) {
      await waitUntilTrackTime(t.timeMs)
      const eventInit = { clientX: t.clientX, clientY: t.clientY, button: 0, bubbles: true, cancelable: true }
      stageEl.dispatchEvent(new PointerEvent('pointerdown', eventInit))
      stageEl.dispatchEvent(new PointerEvent('pointerup', eventInit))
    }
  }, targets)
}

// ---------------------------------------------------------------------------------------------
// 验收条件 4：三簇速率 mod 在面板上互斥——纯 SongSelect 层面，不需要真的开始游玩。
// ---------------------------------------------------------------------------------------------

test('mod 面板：选了 DT 再点 WU，DT 自动取消（23b 号票扩容后的整簇互斥）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const oszBuffer = buildRateFixtureOsz([{ x: 100, y: 100, timeMs: 1000 }], 'exclusion')
  await importAndOpenSongSelect(page, oszBuffer, 'exclusion')

  await openSongSelectMods(page)
  const dtChip = page.getByTestId('mod-chip-dt')
  await openSongSelectMods(page)
  const wuChip = page.getByTestId('mod-chip-wu')
  await expect(dtChip).toBeVisible()
  await expect(wuChip).toBeVisible()

  await dtChip.click()
  await expect(dtChip).toHaveClass(/active/)

  await wuChip.click()
  await expect(wuChip).toHaveClass(/active/)
  await expect(dtChip).not.toHaveClass(/active/)

  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 验收条件 1：DT 打一局，hitEvents 里每条的 gameplayRate 是 1.5 而不是 1；结算页 UR 与
// "按 1.0 算的结果"不同（真的断言数值差异，不是断言"存在"）。
// ---------------------------------------------------------------------------------------------

test('DT：hitEvents 逐条记录 1.5，结算页 UR 与按 1.0 算的结果不同', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)

  // 已知非零偏移（毫秒）——OD=0 的 Great 半窗 79.5ms，远够容纳这几个偏移还不掉出 Great。
  const circles: (CircleFixture & { offsetMs?: number })[] = [
    { x: 100, y: 100, timeMs: 1000, offsetMs: 10 },
    { x: 400, y: 100, timeMs: 1600, offsetMs: -8 },
    { x: 100, y: 300, timeMs: 2200, offsetMs: 6 },
    { x: 400, y: 300, timeMs: 2800, offsetMs: -4 },
  ]
  const oszBuffer = buildRateFixtureOsz(circles, 'dt-rate')
  await importAndOpenSongSelect(page, oszBuffer, 'dt-rate')

  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-dt').click()
  await expect(page.getByTestId('mod-chip-dt')).toHaveClass(/active/)

  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  await clickCircles(page, circles)

  const results = page.getByTestId('results')
  await expect(results).toBeVisible({ timeout: 10_000 })

  // `__owLastHitEvents`：23b 号票在 `Gameplay.svelte` 的 `finishRun` 分支新增的测试专用只读钩子
  // （见该文件同名注释）——`ModeRulesetScoreState.hitEvents` 本来会随 `ruleset` 一起在卸载时丢弃，
  // `Results.svelte` 不重新暴露它，这个钩子专门为了让端到端能验证"结算页 UR 确实来自逐事件
  // gameplayRate 换算"而留一份快照。
  const hitEvents = await page.evaluate(() => (window as unknown as { __owLastHitEvents?: readonly SerializableHitEvent[] }).__owLastHitEvents ?? null)
  expect(hitEvents).not.toBeNull()
  const events = hitEvents ?? []
  expect(events.length).toBeGreaterThanOrEqual(4)
  for (const e of events) expect(e.gameplayRate).toBe(1.5)

  // `computeUnstableRate` 的入参类型是完整 `HitEvent`（含 `hitObject`/`lastHitObject`/`position`），
  // 但它内部只读 `hasHitWindows`/`result`/`timeOffsetMs`/`gameplayRate` 四个字段（见
  // `src/scoring/unstableRate.ts`）——这里的断言转换是安全的，不影响计算结果。
  type HitEventForCalc = Parameters<typeof computeUnstableRate>[0][number]
  const urAt1_5 = computeUnstableRate(events as unknown as HitEventForCalc[])!
  const urAt1 = computeUnstableRate(events.map((e) => ({ ...e, gameplayRate: 1 })) as unknown as HitEventForCalc[])!
  expect(urAt1_5).not.toBe(urAt1)

  // 只断言结算页显示的数字前缀与按 1.5 算出来的一致（`toFixed(2)`），不断言完整文本格式
  // （`<small>UR</small>` 的空白折叠方式不是本用例要验证的东西）。
  await expect(page.getByTestId('results-unstable-rate')).toContainText(urAt1_5.toFixed(2))

  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 验收条件 2：Wind Up 打一局，局内时钟速率随时间单调上升，同一局里前后两次判定记录到的
// gameplayRate 不同。
// ---------------------------------------------------------------------------------------------

test('Wind Up：同一局里前后两次判定记录到的 gameplayRate 不同，且随时间单调不降', async ({ page }) => {
  // 预算（DEBTS D47，2026-10-04 05b 关票修复轮 item 5）：按**实测**定，导航不改。本用例 1 次导航
  // （`importAndOpenSongSelect` 里的 `gotoSongSelect`，全量回归实测 4983 ms，`.tmp/05b-full/batch3-steps.jsonl`），
  // 其余主要是真实时长的游玩：末物件在谱面 21000 ms（Wind Up 加速，墙钟略短）+ 等结算页。
  // 实测用时：全量回归 23.8 s（远端 load 11–27）；槽位 `05b-close` 连跑 3 次 23.8 / 24.0 / 24.0 s（load 9–14）
  // ⇒ 最大 24.0 s，离默认 30 s 6.0 s。
  // 预算 = 最大实测 × 1.35（云端负载余量，与 `05b-menu-kiai-visualiser.spec.ts:101` 同一口径）= 32.4 s ⇒ 33 s。
  test.setTimeout(33_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)

  // 拉长谱面时长，让 FINAL_RATE_PROGRESS=0.75 处与首末物件之间有明显的时间跨度，
  // 前几个物件与后几个物件记录到的速率才有区分度。
  const circles: CircleFixture[] = Array.from({ length: 6 }, (_, i) => ({
    x: 100 + (i % 2) * 300,
    y: 100 + Math.floor(i / 2) * 100,
    timeMs: 1000 + i * 4000,
  }))
  const oszBuffer = buildRateFixtureOsz(circles, 'wu-rate')
  await importAndOpenSongSelect(page, oszBuffer, 'wu-rate')

  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-wu').click()
  await expect(page.getByTestId('mod-chip-wu')).toHaveClass(/active/)

  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  await clickCircles(page, circles)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })

  const rates = await page.evaluate(() => {
    const w = window as unknown as { __owLastHitEvents?: readonly { gameplayRate: number }[] }
    return (w.__owLastHitEvents ?? []).map((e) => e.gameplayRate)
  })
  expect(rates.length).toBeGreaterThanOrEqual(6)
  for (let i = 1; i < rates.length; i++) expect(rates[i]).toBeGreaterThanOrEqual(rates[i - 1]! - 1e-9)
  expect(rates[0]).not.toBe(rates[rates.length - 1])
  // 手算校验验收条件 2 的原话（"在 FINAL_RATE_PROGRESS=0.75 处到达终值"），不是"大概接近终值"：
  // firstObjectStart=1000、lastObjectEnd=21000（circle，无滑条，endTime===time）——
  // finalRateTimeMs = 1000 + 0.75*(21000-1000) = 16000。物件 5/6（timeMs=17000/21000）都晚于
  // 16000，`applyTimeRampRate` 的 `amount` 在这两点都被钳到 1，ramp 恰好等于 FinalRate=1.5，
  // 不是渐近值——断言绝对值而不是宽松的下界。
  expect(rates[4]).toBeCloseTo(1.5, 9)
  expect(rates[5]).toBeCloseTo(1.5, 9)
  // 物件 4（timeMs=13000）晚于 beginRampTimeMs=1000 早于 finalRateTimeMs=16000，amount 未钳位：
  // amount=(13000-1000)/15000=0.8，ramp=1+0.5*0.8=1.4——同样断言绝对值，确认斜坡本身在算，
  // 不是只在终值处凑巧对上。
  expect(rates[3]).toBeCloseTo(1.4, 9)

  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 验收条件 5：AC 的最低准确率跌破阈值会真的判失败，进 2.5 秒失败演出。
// ---------------------------------------------------------------------------------------------

test('Accuracy Challenge：连续不点（全部自动 miss）触发失败演出，最终落在结算页', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)

  // 官方默认 minimumAccuracy=0.9、mode=MaximumAchievable——第一个物件自动 miss 之后
  // "即使后面全中"能拿到的最高 accuracy 就已经低于 0.9（circleSize 无关，几个物件足够）。
  const circles: CircleFixture[] = Array.from({ length: 5 }, (_, i) => ({ x: 100, y: 100, timeMs: 1000 + i * 600 }))
  const oszBuffer = buildRateFixtureOsz(circles, 'ac-fail')
  await importAndOpenSongSelect(page, oszBuffer, 'ac-fail')

  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-ac').click()
  await expect(page.getByTestId('mod-chip-ac')).toHaveClass(/active/)

  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })

  // 不点任何圆圈——全部自动 miss。
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'failing', { timeout: 15_000 })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 10_000 })

  expect(errors).toEqual([])
})
