// 25e：回放 / 自动游玩 / 真实输入的按键视觉与按键计数走同一个入口（ruleset 在 `applyInput` 之后发的输入通知）——端到端。
//
// 运行：node tools/local/e2e.mjs 25e 42120 --gpu --trace off tests/25e-playback-input-feedback.spec.ts
//
// 「自动游玩」的入口：产品里没有（D126 → 22g），所以注入的动作用播种进成绩库的回放给——回放与 autoplay 走同一条路
// （`ReplayPlayer` → `originalApplyInput` → ruleset 通知），autoplay 的帧只是生成器替你写好的回放帧（生成器由 `src/replay/autoplay/*.test.mts` 覆盖，
// osu 的按下帧带左右键动作也在那里证明）。每条用例读的是真实的页面状态：鼓面 / 旧版鼓面的 alpha、mania 键位区的按下态、catch 的残影条数、
// HUD 按键计数器的数字，全部逐 rAF 采样（`startTrace25e`），时间基是渲染器收到的谱面时刻。
//
// 预期值纪律：时刻与动作写在本文件的帧表里（手写），鼓面曲线取官方 `ArgonInputDrum.cs:195-218`（40 ms 升到 0.5，750 ms OutQuint 降）的几个可检的点：
// 峰值 ∈ [0.40, 0.50]（本机 `--gpu` 下 rAF 约 32 fps，升段 40 ms 可能落在两帧之间，峰值之后一帧 ≤ 31 ms ⇒ ≥ 0.5 × (1 − 31/750)⁵ ≈ 0.40）、
// 790 ms 之后回到 0。其余象限在这段时间里恒为 0。
//
// 拔线（先红后绿满足，单测层也各有一根）：
//   m1 `Gameplay.svelte` 不装 `ruleset.setInputListener`（或 `handleRulesetInput` 里不转 `renderer.onRulesetInput`）⇒ 回放里鼓面 / 键位区不动、计数为 0 ⇒ T1、T2、T5、T7、T8 红。
//   m2 `TaikoPlayfieldRenderer.attachInput` 的 SG 拦下分支不 `dispatch(..., blocked)` ⇒ 被拦下的按下不进 ruleset ⇒ T3 的计数与回放里的帧都少 ⇒ 红。
//   m3 `TaikoPlayfieldRenderer.onRulesetInput` 不看 `blocked` ⇒ T3 里被拦下的按下点亮鼓面 ⇒ 红。
//   m4 `handleRulesetInput` 里恢复 `isWatching` 门 ⇒ T1 / T5 / T7 / T8 计数为 0 ⇒ 红。
//   m5 渲染器的按键处理里恢复直接 `flashDrum`（与通知并存）⇒ 单测 25e 「只闪一次」红；T4 计数 / 升沿不变，所以浏览器里分不出，分辨靠单测。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { buildOsk, importSkin, solid } from './helpers/skin39j'
import {
  enableKeyCounter,
  importMap25e,
  mapOsz25e,
  readCounts25e,
  samplesBetween,
  seedReplay25e,
  startLive25e,
  startSeededReplay,
  startTrace25e,
  stopTrace25e,
  waitTrack25e,
  type ReplayFrame25e,
  type Sample25e,
} from './helpers/input25e'
import { reloadAndSelectFirst, startReplayFromRanking } from './helpers/loader16b'

const QUADRANTS = ['rimLeft', 'centreLeft', 'centreRight', 'rimRight'] as const
type Quadrant = (typeof QUADRANTS)[number]

const PEAK_MIN = 0.4
const PEAK_MAX = 0.5 + 1e-6

// ---------------------------------------------------------------------------------------------------------------------------------
// 帧表
// ---------------------------------------------------------------------------------------------------------------------------------

/** taiko 回放里的一次按下与松开。 */
function taikoPress(action: Quadrant, atMs: number, holdMs = 80): ReplayFrame25e[] {
  return [
    { timeMs: atMs, action: { type: 'press', action, timeMs: atMs } },
    { timeMs: atMs + holdMs, action: { type: 'release', action, timeMs: atMs + holdMs } },
  ]
}

/** 相隔 1000 ms 的按下：每次闪光（790 ms）互不重叠，「其余象限恒为 0」在每个按下附近都成立。 */
const TAIKO_EVENTS: readonly { t: number; a: Quadrant }[] = [
  { t: 2000, a: 'centreLeft' },
  { t: 3000, a: 'rimRight' },
  { t: 4000, a: 'centreRight' },
  { t: 5000, a: 'rimLeft' },
  { t: 6000, a: 'centreLeft' },
]
const TAIKO_FINAL_COUNTS = { centreLeft: 2, rimRight: 1, centreRight: 1, rimLeft: 1 }

/** 在 `atMs` 时刻、按 `events` 累计出的各动作按键数。 */
function cumulativeCounts(events: readonly { t: number; a: string }[], atMs: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const e of events) out[e.a] = (out[e.a] ?? 0) + (e.t <= atMs ? 1 : 0)
  return out
}

function peakOf(samples: readonly Sample25e[], pick: (s: Sample25e) => number): number {
  return samples.length === 0 ? Number.NaN : Math.max(...samples.map(pick))
}

/**
 * 游玩屏的打击音日志（`window.__owHitSoundLog`，挂载时置空、卸载时删除，所以实况与回放各自从 0 数）：每次 ruleset 发声事件在转给播放器之前记一条。
 * `press` 是 taiko / mania 的按键反馈音（鼓面、列），`total` 是全部种类（判定音、一次性效果音也在内）。
 */
async function readHitSoundLog(page: Page): Promise<{ press: number; total: number }> {
  return page.evaluate(() => {
    const log = (window as unknown as { __owHitSoundLog?: { kind: string }[] }).__owHitSoundLog ?? []
    return { press: log.filter((e) => e.kind === 'press').length, total: log.length }
  })
}

/** 鼓面某一象限在 `T + from … T + to` 里的峰值与其余象限的最大值（都读自逐帧采样）。 */
function expectOnlyThisQuadrantFlashes(samples: readonly Sample25e[], t: number, action: Quadrant, label: string): void {
  const window = samplesBetween(samples, t + 20, t + 200)
  expect(window.length, `${label}：按下后 20–200 ms 里应采到帧`).toBeGreaterThan(2)
  const peak = peakOf(window, (s) => s.drum![action])
  expect(peak, `${label}：${action} 按下后的峰值 ${peak}，应在 [${PEAK_MIN}, 0.5]`).toBeGreaterThanOrEqual(PEAK_MIN)
  expect(peak, `${label}：${action} 的峰值不应超过 0.5（单按一次 FadeTo(min(alpha + 0.5, 1))），实际 ${peak}`).toBeLessThanOrEqual(PEAK_MAX)
  for (const other of QUADRANTS) {
    if (other === action) continue
    const otherMax = peakOf(samplesBetween(samples, t - 30, t + 200), (s) => s.drum![other])
    expect(otherMax, `${label}：${other} 在 ${action} 按下前后应恒为 0，最大值 ${otherMax}`).toBe(0)
  }
  const tail = samplesBetween(samples, t + 850, t + 960)
  expect(tail.length, `${label}：按下后 850–960 ms 里应采到帧`).toBeGreaterThan(1)
  expect(peakOf(tail, (s) => s.drum![action]), `${label}：${action} 在 750 ms 降段之后应回到 0`).toBe(0)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// T1 taiko：回放里鼓面随注入的动作升降，计数按注入的动作，真实键盘静音
// ---------------------------------------------------------------------------------------------------------------------------------

test('T1 taiko 回放（同 autoplay 的路径）：鼓面被敲的象限随注入的动作升降，按键计数按注入的动作数，回放期间真实键盘静音', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  const osz = mapOsz25e({ mode: 1, setId: -25001, objects: ['256,192,8500,1,0,0:0:0:0:'], audioMs: 11_000 })
  await startSeededReplay(page, { osz, mode: 'taiko', frames: TAIKO_EVENTS.flatMap((e) => taikoPress(e.a, e.t)) })

  await startTrace25e(page)
  await waitTrack25e(page, 6_950)
  // 发声面：到这一刻为止，鼓面反馈音只来自回放帧——五下按下各发一次（手写：帧表里 5 条 press）。窗口 6950–7700 里没有回放帧、没有物件。
  const soundsBefore = await readHitSoundLog(page)
  expect(soundsBefore.press, '回放帧该有的次数：帧表里每下按下发一次鼓面反馈音').toBe(TAIKO_EVENTS.length)
  // 真实键盘（咚 F / J、咔 D / K）：回放期间 `attachPlaybackPatch` 把 `applyInput` 换成空函数，输入监听也被 `setInputEnabled(false)` 挡住——两层都在。
  for (const key of ['f', 'd', 'j', 'k']) {
    await page.keyboard.press(key)
    await page.waitForTimeout(100)
  }
  await waitTrack25e(page, 7_700)
  const soundsAfter = await readHitSoundLog(page)
  expect(soundsAfter.press, '真实键盘 f / d / j / k 贡献 0 次鼓面反馈音').toBe(soundsBefore.press)
  expect(soundsAfter.total, '这段窗口里不起任何打击音（真实键盘 0 次，回放帧与物件在窗口外）').toBe(soundsBefore.total)
  const samples = await stopTrace25e(page)
  expect(samples.length, '整段应采到足够的帧').toBeGreaterThan(100)

  for (const [i, e] of TAIKO_EVENTS.entries()) {
    expectOnlyThisQuadrantFlashes(samples, e.t, e.a, `事件 ${i}（${e.a}@${e.t}）`)
    // 计数：按下之后（给 Svelte 一帧）计数器等于「到这一刻为止注入的各动作次数」。
    const after = samplesBetween(samples, e.t + 150, e.t + 300)
    expect(after.length).toBeGreaterThan(1)
    for (const s of after) expect(s.counts, `事件 ${i} 之后（track ${s.track}）计数`).toMatchObject(cumulativeCounts(TAIKO_EVENTS, e.t))
  }
  const muted = samplesBetween(samples, 6_950, 7_700)
  expect(muted.length, '真实键盘窗口里应采到帧').toBeGreaterThan(10)
  for (const s of muted) {
    expect(s.drum, `真实键盘静音：track ${s.track} 的鼓面应一直是 0`).toEqual({ rimLeft: 0, centreLeft: 0, centreRight: 0, rimRight: 0 })
    expect(s.counts, `真实键盘静音：track ${s.track} 的计数应等于注入的总数`).toMatchObject(TAIKO_FINAL_COUNTS)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T2 taiko：导入皮肤 + 回放，旧版鼓面随注入的动作亮起（39j 留给本票的接线）
// ---------------------------------------------------------------------------------------------------------------------------------

test('T2 taiko 导入旧版皮肤 + 回放：旧版鼓面的按键随注入的动作亮起、只亮被敲的那一张，过了 230 ms 回到 0', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkin(page, buildOsk({ 'taiko-bar-left.png': solid(180, 200, [200, 100, 0]), 'taiko-drum-outer.png': solid(60, 50, [0, 255, 255]), 'taiko-drum-inner.png': solid(40, 30, [255, 0, 255]) }))
  await enableKeyCounter(page)
  await importMap25e(page, mapOsz25e({ mode: 1, setId: -25002, objects: ['256,192,6500,1,0,0:0:0:0:'], audioMs: 9_000 }))
  const events = [
    { t: 2000, a: 'centreLeft' as const },
    { t: 3000, a: 'rimRight' as const },
    { t: 4000, a: 'rimLeft' as const },
  ]
  await seedReplay25e(page, 'taiko', events.flatMap((e) => taikoPress(e.a, e.t)))
  await reloadAndSelectFirst(page)
  await startReplayFromRanking(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(300)

  await startTrace25e(page)
  await waitTrack25e(page, 4_600)
  const samples = await stopTrace25e(page)
  expect(samples.every((s) => s.legacy !== null), '旧版鼓面应在场（有 taiko-bar-left）').toBe(true)

  for (const e of events) {
    const window = samplesBetween(samples, e.t + 20, e.t + 240)
    expect(window.length).toBeGreaterThan(2)
    const peak = peakOf(window, (s) => s.legacy![e.a] ?? 0)
    expect(peak, `${e.a}@${e.t}：旧版鼓面按键透明度的峰值 ${peak}，应已升起（Out 淡入 80 ms，约 30–70 ms 后 > 0.3）`).toBeGreaterThan(0.3)
    for (const other of QUADRANTS) {
      if (other === e.a) continue
      const otherPeak = peakOf(samplesBetween(samples, e.t - 30, e.t + 240), (s) => s.legacy![other] ?? 0)
      expect(otherPeak, `${e.a}@${e.t}：没敲的 ${other} 不亮，最大值 ${otherPeak}`).toBe(0)
    }
    const tail = samplesBetween(samples, e.t + 450, e.t + 960)
    expect(tail.length).toBeGreaterThan(2)
    expect(peakOf(tail, (s) => s.legacy![e.a] ?? 0), `${e.a}@${e.t}：过了 450 ms 旧版按键应回到 0`).toBe(0)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T3 taiko：Single Tap 拦下的真实按下——只计数；进回放；重放时计数相等、鼓面仍不闪
// ---------------------------------------------------------------------------------------------------------------------------------

test('T3 taiko 开 Single Tap：被拦下的真实按键只让计数加一（鼓面不闪）；这一局的回放含这些按下，重放时计数相等、鼓面仍不闪', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  // 第一个物件在 300 ms：SG 的「非游玩时段」（首个物件之前，窗口之外）里按键一律放行，所以按键都落在 600 ms 之后。
  const osz = mapOsz25e({ mode: 1, setId: -25003, objects: ['256,192,300,1,0,0:0:0:0:', '256,192,3200,1,0,0:0:0:0:'], audioMs: 6_000 })
  // 打击音日志 `__owHitSoundLog`（游玩屏挂载时置空、卸载时删除，所以实况与回放各自从 0 数）：`press` 类是鼓面反馈音，被拦下的按下不该发。
  const pressSounds = async (): Promise<number> => (await readHitSoundLog(page)).press
  // NF：两个物件都漏接，没有 NF 会在中途失败而到不了结算。
  await startLive25e(page, { osz, mods: ['SG', 'NF'] })

  await startTrace25e(page)
  await waitTrack25e(page, 600)
  // F 被接受（锁定咚道的 centreLeft）、J 被拦（centreRight）；D 被接受（锁定咔道的 rimLeft）、K 被拦（rimRight）。
  for (const key of ['f', 'j', 'd', 'k']) {
    await page.keyboard.press(key)
    await page.waitForTimeout(150)
  }
  await waitTrack25e(page, 1_500)
  const live = await stopTrace25e(page)
  const liveCounts = await readCounts25e(page)
  expect(liveCounts, '实况：四个动作各计一次（含被拦下的 centreRight、rimRight）').toEqual({ centreLeft: 1, centreRight: 1, rimLeft: 1, rimRight: 1 })
  expect(await pressSounds(), '实况：只有被接受的 F、D 发了鼓面反馈音，被拦下的 J、K 不发').toBe(2)
  for (const blocked of ['centreRight', 'rimRight'] as const) {
    expect(peakOf(live, (s) => s.drum![blocked]), `实况：被 Single Tap 拦下的 ${blocked} 不应点亮鼓面`).toBe(0)
  }
  for (const accepted of ['centreLeft', 'rimLeft'] as const) {
    const peak = peakOf(live, (s) => s.drum![accepted])
    expect(peak, `实况：被接受的 ${accepted} 只闪一次，峰值 ${peak}`).toBeGreaterThanOrEqual(PEAK_MIN)
    expect(peak, `实况：${accepted} 峰值不超过 0.5`).toBeLessThanOrEqual(PEAK_MAX)
  }

  // 打完（物件都漏接，HP 0 不失败）→ 结算 → 「回放」。
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 60_000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('results-replay').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await startTrace25e(page)
  await waitTrack25e(page, 1_800)
  const replay = await stopTrace25e(page)
  const replayCounts = await readCounts25e(page)
  expect(replayCounts, '回放重放到 1.8 s：计数与实况相等（含被拦下的按下）').toEqual(liveCounts)
  expect(await pressSounds(), '回放：重放里同样只有被接受的 F、D 两下发鼓面反馈音（回放这一局的日志从 0 数）').toBe(2)
  for (const blocked of ['centreRight', 'rimRight'] as const) {
    expect(peakOf(replay, (s) => s.drum![blocked]), `回放：被拦下的 ${blocked} 重放时仍不点亮鼓面`).toBe(0)
  }
  for (const accepted of ['centreLeft', 'rimLeft'] as const) {
    const peak = peakOf(replay, (s) => s.drum![accepted])
    expect(peak, `回放：${accepted} 照样点亮，峰值 ${peak}`).toBeGreaterThanOrEqual(PEAK_MIN)
    expect(peak, `回放：${accepted} 峰值不超过 0.5`).toBeLessThanOrEqual(PEAK_MAX)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T4 taiko：真实键盘一下，计数加一、鼓面只闪一次
// ---------------------------------------------------------------------------------------------------------------------------------

test('T4 taiko 真实键盘：敲一下，对应动作的计数只加一，鼓面只闪一次（一个 0 → 正的升沿，峰值 0.5）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startLive25e(page, { osz: mapOsz25e({ mode: 1, setId: -25004, objects: ['256,192,8000,1,0,0:0:0:0:'], audioMs: 10_000 }) })

  await startTrace25e(page)
  await waitTrack25e(page, 600)
  await page.keyboard.press('f')
  await page.waitForTimeout(1_300)
  await page.keyboard.press('k')
  await page.waitForTimeout(1_300)
  const samples = await stopTrace25e(page)
  const counts = await readCounts25e(page)
  expect(counts, '各敲一下：centreLeft、rimRight 各 1，其余 0').toEqual({ centreLeft: 1, centreRight: 0, rimLeft: 0, rimRight: 1 })
  for (const action of ['centreLeft', 'rimRight'] as const) {
    let rises = 0
    let prev = 0
    for (const s of samples) {
      const a = s.drum![action]
      if (prev === 0 && a > 0) rises++
      prev = a
    }
    expect(rises, `${action}：鼓面只应闪一次（0 → 正 的升沿个数）`).toBe(1)
    const peak = peakOf(samples, (s) => s.drum![action])
    expect(peak, `${action} 峰值 ${peak}`).toBeGreaterThanOrEqual(PEAK_MIN)
    expect(peak).toBeLessThanOrEqual(PEAK_MAX)
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T4b taiko：暂停期间真实键盘不计数、鼓面不闪（闸门在 applyInput 之前，通知不发）
// ---------------------------------------------------------------------------------------------------------------------------------

test('T4b taiko 暂停期间：真实键盘按下不计数、鼓面不闪；暂停前的那一下照常计一次', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startLive25e(page, { osz: mapOsz25e({ mode: 1, setId: -25014, objects: ['256,192,8000,1,0,0:0:0:0:'], audioMs: 10_000 }) })

  await waitTrack25e(page, 600)
  await page.keyboard.press('f')
  await page.waitForTimeout(200)
  expect(await readCounts25e(page), '暂停前：centreLeft 一次').toEqual({ centreLeft: 1, centreRight: 0, rimLeft: 0, rimRight: 0 })

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await startTrace25e(page)
  for (const key of ['j', 'd', 'k', 'f']) {
    await page.keyboard.press(key)
    await page.waitForTimeout(120)
  }
  await page.waitForTimeout(300)
  const samples = await stopTrace25e(page)
  expect(await readCounts25e(page), '暂停期间按的四个键都不计数').toEqual({ centreLeft: 1, centreRight: 0, rimLeft: 0, rimRight: 0 })
  expect(samples.length, '暂停期间应采到帧').toBeGreaterThan(10)
  // 暂停冻结游玩时间，暂停前那一下的残光（centreLeft）停在一个定值上；暂停中按的 j、d、k 不该亮，再按的 f 不该把它顶高。
  for (const quadrant of ['centreRight', 'rimLeft', 'rimRight'] as const) expect(peakOf(samples, (s) => s.drum![quadrant]), `暂停期间 ${quadrant} 不闪`).toBe(0)
  const frozen = samples[0]!.drum!.centreLeft
  expect(peakOf(samples, (s) => s.drum!.centreLeft), '暂停期间再按 f 不会把 centreLeft 顶高').toBeLessThanOrEqual(frozen + 1e-9)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T5 mania：回放里键位区随注入的 press / release 进入与复原（含没有物件的空按与点中音符的按），计数按列
// ---------------------------------------------------------------------------------------------------------------------------------

const MANIA_EVENTS: readonly { col: number; press: number; release: number }[] = [
  { col: 0, press: 2000, release: 2300 }, // 空按：这一列没有任何物件
  { col: 3, press: 3000, release: 3600 }, // 空按，按得久一点
  { col: 1, press: 4000, release: 4150 }, // 点中 4000 的点按音符
]

test('T5 mania 回放：键位区按下态随注入的 press / release 进入与复原——空按、点中音符的按都亮，只亮被按的列；计数按列', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  // 4K：x = 128 × 列 + 64。4000 的点按在第 1 列；9000 的收尾在第 2 列，免得局在回放途中结束。
  const osz = mapOsz25e({ mode: 3, setId: -25005, objects: ['192,192,4000,1,0,0:0:0:0:', '320,192,9000,1,0,0:0:0:0:'], audioMs: 12_000 })
  const frames: ReplayFrame25e[] = MANIA_EVENTS.flatMap((e) => [
    { timeMs: e.press, action: { column: e.col, action: 'press', timeMs: e.press } },
    { timeMs: e.release, action: { column: e.col, action: 'release', timeMs: e.release } },
  ])
  await startSeededReplay(page, { osz, mode: 'mania', frames })

  await startTrace25e(page)
  await waitTrack25e(page, 4_700)
  const samples = await stopTrace25e(page)
  expect(samples.length).toBeGreaterThan(80)
  expect(samples.every((s) => s.pressed !== null && s.pressed.length === 4), '四列的读数应一直在').toBe(true)

  const MARGIN = 45 // 本机 rAF 约 32 fps：边沿前后一帧内的采样不下判断
  for (const s of samples) {
    for (let col = 0; col < 4; col++) {
      const mustBeDown = MANIA_EVENTS.some((e) => e.col === col && s.track >= e.press + MARGIN && s.track <= e.release - MARGIN)
      const mustBeUp = MANIA_EVENTS.every((e) => e.col !== col || s.track <= e.press - MARGIN || s.track >= e.release + MARGIN)
      if (mustBeDown) expect(s.pressed![col], `track ${s.track}：第 ${col} 列应在按下态`).toBe(true)
      if (mustBeUp) expect(s.pressed![col], `track ${s.track}：第 ${col} 列应在抬起态`).toBe(false)
    }
  }
  for (const e of MANIA_EVENTS) {
    const during = samplesBetween(samples, e.press + MARGIN, e.release - MARGIN)
    expect(during.length, `第 ${e.col} 列按住期间应采到帧（至少 2 帧才能证明「保持」）`).toBeGreaterThanOrEqual(2)
  }
  const last = samples[samples.length - 1]!
  expect(last.counts, '计数按列：第 0、1、3 列各 1，第 2 列 0').toEqual({ key0: 1, key1: 1, key2: 0, key3: 1 })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T6 mania：真实键盘——按下态跟着按键，计数各加一
// ---------------------------------------------------------------------------------------------------------------------------------

test('T6 mania 真实键盘：按住 D，第 0 列键位区进入按下态、松开复原；点按 F，第 1 列计数只加一', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startLive25e(page, { osz: mapOsz25e({ mode: 3, setId: -25006, objects: ['320,192,9000,1,0,0:0:0:0:'], audioMs: 12_000 }) })

  await startTrace25e(page)
  await waitTrack25e(page, 1_000)
  const trackNow = (): Promise<number> => page.evaluate(() => (window as unknown as { __owVisibility: () => { trackTimeMs: number } }).__owVisibility().trackTimeMs)
  await page.keyboard.down('d')
  const downAt = await trackNow()
  await page.waitForTimeout(400)
  await page.keyboard.up('d')
  const upAt = await trackNow()
  await page.waitForTimeout(300)
  // 按住 150 ms 再松：`press()` 的按下与松开相隔不到一帧（本机 rAF 约 32 fps），渲染读数里根本看不到那一帧的按下态。
  await page.keyboard.down('f')
  await page.waitForTimeout(150)
  await page.keyboard.up('f')
  await page.waitForTimeout(300)
  const samples = await stopTrace25e(page)
  const counts = await readCounts25e(page)

  const held = samplesBetween(samples, downAt + 80, upAt - 10)
  expect(held.length, '按住期间应采到帧').toBeGreaterThanOrEqual(3)
  for (const s of held) {
    expect(s.pressed![0], `track ${s.track}：D 按住，第 0 列应在按下态`).toBe(true)
    expect([1, 2, 3].every((c) => s.pressed![c] === false), `track ${s.track}：其余列不亮`).toBe(true)
  }
  const released = samplesBetween(samples, upAt + 80, upAt + 250)
  expect(released.length).toBeGreaterThanOrEqual(2)
  for (const s of released) expect(s.pressed![0], `track ${s.track}：D 松开，第 0 列应复原`).toBe(false)
  expect(samples.some((s) => s.pressed![1]), '按 F 时第 1 列也进入过按下态（没有物件可点的空按也亮）').toBe(true)
  expect(counts, 'D 一次、F 一次').toEqual({ key0: 1, key1: 1, key2: 0, key3: 0 })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T7 osu：回放里计数按注入的左右键；真实键盘静音；没有动作的按下（旧帧）不记
// ---------------------------------------------------------------------------------------------------------------------------------

test('T7 osu 回放：计数按注入的左右键（primary → 左、secondary → 右），回放期间真实键盘静音；没带动作的旧帧不记', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  const osz = mapOsz25e({ mode: 0, setId: -25007, objects: ['256,192,8000,1,0,0:0:0:0:'], audioMs: 11_000 })
  const down = (t: number, action?: 'primary' | 'secondary'): ReplayFrame25e => ({ timeMs: t, action: { kind: 'down', x: 100, y: 100, timeMs: t, ...(action ? { action } : {}) } })
  const up = (t: number): ReplayFrame25e => ({ timeMs: t, action: { kind: 'up', x: 100, y: 100, timeMs: t } })
  const frames = [down(2000, 'primary'), up(2050), down(3000, 'secondary'), up(3050), down(4000, 'primary'), up(4050), down(5000), up(5050)]
  await startSeededReplay(page, { osz, mode: 'osu', frames })

  await startTrace25e(page)
  await waitTrack25e(page, 5_500)
  for (const key of ['z', 'x', 'z']) {
    await page.keyboard.press(key)
    await page.waitForTimeout(100)
  }
  await waitTrack25e(page, 6_200)
  const samples = await stopTrace25e(page)
  const at = (ms: number): Sample25e => samplesBetween(samples, ms, ms + 300)[0]!
  expect(at(2150).counts, '2000 之后：左 1').toMatchObject({ leftButton: 1, rightButton: 0 })
  expect(at(3150).counts, '3000 之后：右 1').toMatchObject({ leftButton: 1, rightButton: 1 })
  expect(at(4150).counts, '4000 之后：左 2').toMatchObject({ leftButton: 2, rightButton: 1 })
  expect(at(5150).counts, '5000 的帧没有动作，计数器指不出是哪个键，不记').toMatchObject({ leftButton: 2, rightButton: 1 })
  const muted = samplesBetween(samples, 5_550, 6_200)
  expect(muted.length).toBeGreaterThan(10)
  for (const s of muted) expect(s.counts, `真实键盘静音：track ${s.track}`).toMatchObject({ leftButton: 2, rightButton: 1 })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T7b osu：Alternate 拦下的真实按键，计数器仍加一
// ---------------------------------------------------------------------------------------------------------------------------------

test('T7b osu 开 Alternate：连按两下同一个键，第二下被拦（门的拦截计数 +1），按键计数器仍数两下', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  // 第一个圆在 300 ms：AL 的「非游玩时段」在它之前，按键落在 700 ms 之后。
  const osz = mapOsz25e({ mode: 0, setId: -25009, objects: ['256,192,300,1,0,0:0:0:0:', '256,192,8000,1,0,0:0:0:0:'], audioMs: 11_000 })
  await startLive25e(page, { osz, mods: ['AL'] })

  await waitTrack25e(page, 700)
  for (const key of ['z', 'z', 'x']) {
    await page.keyboard.press(key)
    await page.waitForTimeout(150)
  }
  const counts = await readCounts25e(page)
  const blocked = await page.evaluate(() => (window as unknown as { __owInputBlockingGateBlockedCount?: number }).__owInputBlockingGateBlockedCount ?? 0)
  expect(blocked, '门拦下了第二个 Z').toBe(1)
  expect(counts, 'Z 两下（含被拦下的）、X 一下').toEqual({ leftButton: 2, rightButton: 1 })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T9 catch：真实键盘——左移、右移、冲刺各按一下，对应计数各加一
// ---------------------------------------------------------------------------------------------------------------------------------

test('T9 catch 真实键盘：按一下左移、右移、冲刺，对应计数各加一（不因旧的直接回调与通知并存而双计）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await startLive25e(page, { osz: mapOsz25e({ mode: 2, setId: -25010, objects: ['256,192,9000,5,0,0:0:0:0:'], audioMs: 12_000 }) })

  await waitTrack25e(page, 500)
  await page.keyboard.press('ArrowLeft')
  await page.waitForTimeout(150)
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(150)
  await page.keyboard.press('Shift')
  await page.waitForTimeout(150)
  const counts = await readCounts25e(page)
  expect(counts, '左移、右移、冲刺各一次').toEqual({ moveLeft: 1, moveRight: 1, dash: 1 })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// T8 catch：回放里冲刺拖尾出现；计数按注入的动作
// ---------------------------------------------------------------------------------------------------------------------------------

test('T8 catch 回放：注入冲刺 + 右移时冲刺拖尾出现、松开后淡出；计数按注入的 moveLeft / moveRight / dash', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  const osz = mapOsz25e({ mode: 2, setId: -25008, objects: ['256,192,9000,5,0,0:0:0:0:'], audioMs: 12_000 })
  const key = (action: string, pressed: boolean, t: number): ReplayFrame25e => ({ timeMs: t, action: { action, pressed, timeMs: t } })
  const frames = [key('dash', true, 1500), key('moveRight', true, 1500), key('dash', false, 2300), key('moveRight', false, 2300), key('moveLeft', true, 3500), key('moveLeft', false, 3700)]
  await startSeededReplay(page, { osz, mode: 'catch', frames })

  await startTrace25e(page)
  await waitTrack25e(page, 4_200)
  const samples = await stopTrace25e(page)
  expect(samples.every((s) => s.trails !== null), '残影钩子应在').toBe(true)

  expect(peakOf(samplesBetween(samples, 0, 1_450), (s) => s.trails!), '注入冲刺之前没有残影').toBe(0)
  const during = peakOf(samplesBetween(samples, 1_700, 2_300), (s) => s.trails!)
  expect(during, `回放里冲刺 + 右移期间应生成多条残影（本机一帧约 31 ms ⇒ 约 10–20 条），最多同时 ${during} 条`).toBeGreaterThan(5)
  // 松开冲刺之后：最后一条残影在 2300 附近生成，800 ms 淡出 ⇒ 3150 前后清空；3500–3700 只左移不冲刺，不生成新的。
  expect(peakOf(samplesBetween(samples, 3_300, 4_200), (s) => s.trails!), '松开冲刺 1 s 之后残影应淡出剪除，之后只走不冲刺也不生成').toBe(0)
  const last = samples[samples.length - 1]!
  expect(last.counts, '计数按注入的动作').toEqual({ moveLeft: 1, moveRight: 1, dash: 1 })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
