// 255：按键计数器的显隐淡入淡出（复查 D-N3）。
// 官方：`osu.Game/Screens/Play/HUD/KeyCounterDisplay.cs:41`（duration = 100）、`:70-80`（UpdateVisibility：`Content.FadeTo(visible ? 1 : 0, duration)`，
// 缺省缓动 `Easing.None`，即线性；`AlwaysPresent = visible`）。`Content` 的初值是 `Alpha = 0`，`LoadComplete` 时 `UpdateVisibility()` 就 FadeTo(1, 100)：
// 开局挂上时就可见的计数器，从 0 线性淡入 100 ms。合同：`.scratch/rebuild/issues/255-key-counter-fade.md` 的 Agent Brief。
//
// 接缝（实测后定）：游玩中设置抽屉打不开。`App.svelte` 的 `inGameplay` 只看 `screen.phase`（`:689`），暂停时 phase 仍是 `playing`，
// 抽屉与 Ctrl+O 都被挡（`:405`、`:699`、`:723`）；远端 c-keycnt-red-1 的暂停路径就卡在这里。所以「游玩中切换设置」这条路在本仓走不通。
// 能走到的是开局：设置里开着计数器，开局时 HUD 挂上计数器，逐帧（`motion118` 的 afterFrame 读法：rAF 之后读）读 `data-testid="key-counter"`
// 的 DOM 与不透明度。淡出与淡出中途改向没有走得到的 UI 路径，由 `src/settings/keyCounterFade.test.mts` 直接测 action。
//
// 运行：node tools/local/e2e.mjs c-keycnt 42640 --gpu tests/255-key-counter-fade.spec.ts

import { mkdirSync, writeFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { importMap25e, mapOsz25e } from './helpers/input25e'
import { closeSettings, openSettings } from './helpers/skin39c-manage'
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
const MAX_CURVE_ERROR = 0.12

const isMid = (p: { v: number }): boolean => p.v > 0.05 && p.v < 0.95

test('255：设置里开着按键计数器，开局时计数器从 0 起 100 ms 线性淡入（不瞬时出现）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-key-counter-toggle').check()
  await closeSettings(page)
  await importMap25e(page, mapOsz25e({ mode: 0, setId: 825501, objects: [2000, 3000, 4000].map((t) => `256,192,${t},1,0,0:0:0:0:`), audioMs: 8000 }))

  // 采样从开局之前就开始：计数器是在 HUD 挂上的那一刻出现的，要看到它挂上之前的帧。
  await startSampler(page, { kc: COUNTER }, { afterFrame: true })
  await page.waitForTimeout(150)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(400)
  const res = await stopSampler(page)
  const series = res.series.kc ?? []

  const first = series.findIndex((s) => s.present)
  expect(first, '开局时计数器应挂上 DOM（设置里已开）').toBeGreaterThan(0)
  // 挂载发生在「挂上前最后一帧」与「第一帧挂上」之间，拟合的起点取前一帧。
  const startAt = series[first - 1]!.t
  const vals = values(series.slice(first), (s) => s.opacity)

  expect(vals.length, '淡入期间计数器应在 DOM 里').toBeGreaterThanOrEqual(3)
  expect(vals[0]!.v, `第一帧不透明度应从 0 起（瞬时出现时是 1），实测 ${vals[0]!.v}`).toBeLessThanOrEqual(0.5)
  expect(vals.filter(isMid).length, `淡入应有中间值（瞬时出现时没有）：${JSON.stringify(vals.slice(0, 8))}`).toBeGreaterThanOrEqual(2)
  const fit = fitCurve(vals, { startAt, durationMs: FADE_MS, from: 0, to: 1, easing: linear })
  expect(fit.maxError, `对官方线性 100 ms 淡入的最大误差（占 1 的比例）：${JSON.stringify(fit)}`).toBeLessThanOrEqual(MAX_CURVE_ERROR)
  expect(vals[vals.length - 1]!.v, `淡入走完应为 1，实测 ${vals[vals.length - 1]!.v}`).toBeGreaterThanOrEqual(0.99)

  artifact('255-mount-fade-in.json', { startAt, fit, on: vals })
  expect(errors).toEqual([])
})
