// 255：游玩中切换按键计数器设置，计数器按官方 100 ms 淡入淡出（复查 D-N3）。
// 官方：`osu.Game/Screens/Play/HUD/KeyCounterDisplay.cs:41`（duration = 100）、`:70-80`（UpdateVisibility：`Content.FadeTo(visible ? 1 : 0, duration)`，
// 缺省缓动 `Easing.None`，即线性；`AlwaysPresent = visible`）。合同：`.scratch/rebuild/issues/255-key-counter-fade.md` 的 Agent Brief。
// 接缝：游玩中设置抽屉打不开（`App.svelte` 的 `inGameplay` 门），暂停态下 Ctrl+O 能开。用例在暂停态打开抽屉、切换「显示按键计数器」，
// 逐帧（`motion118` 的 afterFrame 读法：rAF 之后读）读 `data-testid="key-counter"` 在不在 DOM 上、不透明度多少。只看 DOM 上的结果。
//
// 运行：node tools/local/e2e.mjs c-keycnt 42640 --gpu tests/255-key-counter-fade.spec.ts

import { mkdirSync, writeFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { importMap25e, mapOsz25e } from './helpers/input25e'
import { hidePauseMenuForPixels } from './helpers/pauseMenu'
import { fitCurve, startSampler, stopSampler, values } from './helpers/motion118'

test.setTimeout(180_000)

const ART_DIR = process.env.OW_ARTIFACT_DIR ?? '.tmp/c-keycnt-art'
function artifact(name: string, data: unknown): void {
  mkdirSync(ART_DIR, { recursive: true })
  writeFileSync(`${ART_DIR}/${name}`, JSON.stringify(data, null, 1))
}

/** 官方 `KeyCounterDisplay.cs:41` 的 duration；缓动 `Easing.None`，即线性。 */
const FADE_MS = 100
const linear = (t: number): number => t
const COUNTER = '[data-testid="key-counter"]'
const TOGGLE = '[data-testid="settings-key-counter-toggle"]'
const DRAWER = '.settings-overlay'
const MAX_CURVE_ERROR = 0.12

const isMid = (p: { v: number }): boolean => p.v > 0.05 && p.v < 0.95

/** 开一局、暂停（Escape，藏暂停菜单遮罩），再用 Ctrl+O 打开设置抽屉。计数器默认关着。 */
async function pauseWithDrawerOpen(page: Page, setId: number): Promise<void> {
  await gotoSongSelect(page)
  await importMap25e(page, mapOsz25e({ mode: 0, setId, objects: [2000, 3000, 4000].map((t) => `256,192,${t},1,0,0:0:0:0:`), audioMs: 8000 }))
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)
  await page.keyboard.press('Control+o')
  await expect(page.locator(DRAWER)).toHaveAttribute('data-shown', 'true')
  await expect(page.locator(DRAWER)).toHaveCSS('transform', 'none')
  await expect(page.locator(TOGGLE)).toBeVisible()
  await expect(page.locator(COUNTER)).toHaveCount(0)
}

test('255：暂停中打开设置，开启再关闭「显示按键计数器」：开时 100 ms 线性淡入，关时线性淡出走完才移出 DOM（不瞬切）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await pauseWithDrawerOpen(page, 825501)
  await startSampler(page, { kc: COUNTER }, { afterFrame: true })
  await page.waitForTimeout(150)
  await page.locator(TOGGLE).check()
  await page.waitForTimeout(400)
  await page.locator(TOGGLE).uncheck()
  await page.waitForTimeout(400)
  const res = await stopSampler(page)
  const series = res.series.kc ?? []

  const downs = res.events.filter((e) => e.type === 'pointerdown').map((e) => e.t)
  expect(downs.length, `应记到两次点击（开、关）的 pointerdown：${JSON.stringify(res.events)}`).toBeGreaterThanOrEqual(2)
  const tOn = downs[0]!
  const tOff = downs[1]!

  // 开：点击之后计数器立刻在 DOM 里，不透明度从 0 线性升到 1。
  const onVals = values(
    series.filter((s) => s.t >= tOn && s.t < tOff),
    (s) => s.opacity,
  )
  expect(onVals.length, '开：点击之后计数器应在 DOM 里，淡入期间保持在').toBeGreaterThanOrEqual(3)
  expect(onVals[0]!.v, `开：第一帧不透明度应从 0 起（瞬切时是 1），实测 ${onVals[0]!.v}`).toBeLessThanOrEqual(0.5)
  expect(onVals.filter(isMid).length, `开：淡入应有中间值（瞬切时没有）：${JSON.stringify(onVals.slice(0, 8))}`).toBeGreaterThanOrEqual(2)
  const fitOn = fitCurve(onVals, { startAt: tOn, durationMs: FADE_MS, from: 0, to: 1, easing: linear })
  expect(fitOn.maxError, `开：对官方线性 100 ms 淡入的最大误差（占 1 的比例）：${JSON.stringify(fitOn)}`).toBeLessThanOrEqual(MAX_CURVE_ERROR)

  // 关：点击之后计数器还在 DOM 里，不透明度从 1 线性降到 0，走完才移出。
  const offSamples = series.filter((s) => s.t >= tOff)
  const offVals = values(offSamples, (s) => s.opacity)
  expect(offVals.length, '关：淡出期间计数器应仍在 DOM 里（瞬切时已经移出）').toBeGreaterThanOrEqual(3)
  expect(offVals[0]!.v, `关：第一帧仍接近 1（瞬切时是 0），实测 ${offVals[0]!.v}`).toBeGreaterThanOrEqual(0.5)
  expect(offVals.filter(isMid).length, `关：淡出应有中间值：${JSON.stringify(offVals.slice(0, 8))}`).toBeGreaterThanOrEqual(2)
  const fitOff = fitCurve(offVals, { startAt: tOff, durationMs: FADE_MS, from: 1, to: 0, easing: linear })
  expect(fitOff.maxError, `关：对官方线性 100 ms 淡出的最大误差（占 1 的比例）：${JSON.stringify(fitOff)}`).toBeLessThanOrEqual(MAX_CURVE_ERROR)
  const gone = offSamples.find((s) => !s.present)
  expect(gone, '关：淡出走完后计数器应移出 DOM').toBeDefined()
  const goneAt = gone!.t - tOff
  expect(goneAt, '关：移出 DOM 的时刻（相对点击），应在 100 ms 淡出走完前后').toBeGreaterThanOrEqual(80)
  expect(goneAt, '关：移出 DOM 的时刻（相对点击），应在 100 ms 淡出走完前后').toBeLessThanOrEqual(220)

  artifact('255-fade-in-out.json', { tOn, tOff, goneAt, fitOn, fitOff, on: onVals, off: offVals })
  expect(errors).toEqual([])
})

test('255：淡出还没走完就再开：从淡出到的那一刻的不透明度接着升，不从 0 重来，淡出期间不移出 DOM', async ({ page }) => {
  const errors = collectPageErrors(page)
  await pauseWithDrawerOpen(page, 825502)
  await page.locator(TOGGLE).check()
  await expect(page.locator(COUNTER)).toBeVisible()
  await page.waitForTimeout(400)

  await startSampler(page, { kc: COUNTER }, { afterFrame: true })
  await page.waitForTimeout(100)
  // 同一个任务里点关（淡出开始）；50 ms 后（淡出走到约一半）再点开。两个时刻在页面的时间轴上记下（与 rAF 时间戳同一条）。
  await page.evaluate(() => {
    const w = window as unknown as { __kc255?: { off: number; on: number } }
    const box = document.querySelector<HTMLInputElement>('[data-testid="settings-key-counter-toggle"]')!
    const off = performance.now()
    box.click()
    setTimeout(() => {
      const on = performance.now()
      box.click()
      w.__kc255 = { off, on }
    }, 50)
  })
  await page.waitForTimeout(500)
  const res = await stopSampler(page)
  const times = await page.evaluate(() => (window as unknown as { __kc255?: { off: number; on: number } }).__kc255 ?? null)
  expect(times, '页面内应记下两次点击的时刻').not.toBeNull()
  const { off, on } = times!
  const series = res.series.kc ?? []

  // 第二次点击时，线性淡出应到的值（off 到 on 之间走了 (on − off) / 100 的一段）。
  const v0 = 1 - (on - off) / FADE_MS
  expect(v0 > 0.3 && v0 < 0.7, `第二次点击应在淡出约一半的地方，算得 ${v0.toFixed(3)}`).toBe(true)

  const fading = values(
    series.filter((s) => s.t >= off && s.t < on),
    (s) => s.opacity,
  )
  expect(fading.length, '淡出期间（两次点击之间）计数器应仍在 DOM 里（瞬切时已经移出）').toBeGreaterThanOrEqual(1)

  // 再开：第一帧不低于 v0（从 0 重来会远低于它），也不是瞬间的 1；之后不降，走到 1。
  const back = values(
    series.filter((s) => s.t >= on),
    (s) => s.opacity,
  )
  expect(back.length, '再开之后计数器应在 DOM 里，淡入期间保持在').toBeGreaterThanOrEqual(3)
  expect(back[0]!.v, `再开的第一帧不应低于淡出到的那一刻（${v0.toFixed(3)}），实测 ${back[0]!.v}（从 0 重来时远低于它）`).toBeGreaterThanOrEqual(v0 - 0.03)
  expect(back[0]!.v, `再开的第一帧应仍在淡入中，实测 ${back[0]!.v}`).toBeLessThanOrEqual(0.95)
  const dips = back.filter((p, i) => i > 0 && p.v < back[i - 1]!.v - 0.01)
  expect(dips.length, `再开之后不透明度应不降：${JSON.stringify(back.slice(0, 10))}`).toBe(0)
  expect(back[back.length - 1]!.v, `再开之后应走到 1，实测 ${back[back.length - 1]!.v}`).toBeGreaterThanOrEqual(0.99)

  artifact('255-reverse-mid-fade.json', { off, on, v0, fading, back })
  expect(errors).toEqual([])
})
