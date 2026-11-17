// 100 号票：休息段覆盖层（官方 `BreakOverlay`，`pinned-b11b274d:osu.Game/Screens/Play/BreakOverlay.cs`）。
// 数值与曲线在 `src/screens/breakOverlay/breakOverlayModel.test.mts` 里穷举；这里只证明端到端接了线：
//   · 休息段中点：覆盖层的各部件存在、准确率文本与计分一致、箭头到了终点（0.22 / 0.38）、倒计时是休息段剩余秒数（向上取整）；
//   · 暂停时覆盖层的动画一起停（官方 `Clock = FrameStableClock`，`Player.cs:502-507`）：暂停后隔一段真实时间再读，读数不变；
//   · 休息段之外（开场之前、物件段、<650 ms 的短休息段）覆盖层不显示。
//
// 夹具：osu! 谱面，AR9。三个圆 3000 / 3500 / 4000，休息段 [6000, 12000]（时长 6000 ≥ 650，有效）：收窄后 Start 6000、End 11675、Duration 5675；
// 一个 600 ms 的短休息段 [13000, 13600]（<650，无效）；末尾一个圆 14000。音频 18 s。
// 休息段内取 8800：距 Start 2800 ms，倒计时剩 (5675 + 325) − 2800 = 3200 ms → 显示 4。
//
// 拔线：`Gameplay.svelte` 里去掉 `<BreakOverlay …>` ⇒ 所有 `break-*` 元素都不存在，下面每条都红。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { formatAccuracy } from '../src/scoring/formatUtils.ts'

function buildOsz(): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 18000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const objects = [3000, 3500, 4000, 14000].map((t, i) => `${100 + i * 60},150,${t},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:100 break overlay
TitleUnicode:100 break overlay
Artist:100-agent
ArtistUnicode:100-agent
Creator:100-agent
Version:break
Tags:
BeatmapID:0
BeatmapSetID:810001

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
2,6000,12000
2,13000,13600

[HitObjects]
${objects}
`
  return Buffer.from(zipSync({ 'break.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }))
}

async function startGameplay(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'break.osz', mimeType: 'application/octet-stream', buffer: buildOsz() })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

async function liveAccuracy(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owGameplayRuleset: () => { getScoreState: () => { accuracy: number } } }).__owGameplayRuleset().getScoreState().accuracy)
}

test('100 休息段中点：覆盖层各部件在，准确率与计分一致，箭头到终点，倒计时是剩余秒数', async ({ page }) => {
  await installTrackTimeCapture(page)
  await startGameplay(page)

  // 开场之前：没有覆盖层。
  await expect(page.getByTestId('break-overlay')).toHaveAttribute('data-visible', 'false')

  // 物件都没打，seek 到休息段中间（物件被判 miss，准确率不是 100%，才能证明显示的是实时值而不是初值）。
  await seekToTrackTime(page, 8800)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-playing-state', 'break')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused')
  await waitForNextRenderFrame(page)

  const overlay = page.getByTestId('break-overlay')
  await expect(overlay).toHaveAttribute('data-visible', 'true')
  await expect(page.getByTestId('break-glow')).toHaveCount(1)
  await expect(page.getByTestId('break-remaining')).toHaveCount(1)
  await expect(page.getByTestId('break-counter')).toHaveCount(1)
  await expect(page.getByTestId('break-info')).toHaveCount(1)
  const arrows = page.getByTestId('break-arrows')
  await expect(arrows).toHaveCount(1)

  // 中点：已滑入完毕（Start + 325 之后）。
  await expect(arrows).toHaveAttribute('data-glow-offset', '0.2200')
  await expect(arrows).toHaveAttribute('data-blurred-offset', '0.3800')
  await expect(page.getByTestId('break-remaining')).toHaveAttribute('data-bar-adjust-width', '0.3000')
  await expect(overlay).toHaveAttribute('data-fade-alpha', '1.0000')

  // 倒计时：暂停时读到的谱面时间可能比 8800 多走了几十毫秒，剩余 3200 − 几十 ms，向上取整仍是 4（3200 → 3.2 → 4；到 3000 以下才会变 3，需要多走 200 ms）。
  const trackMs = await page.evaluate(() => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs())
  expect(trackMs).toBeGreaterThanOrEqual(8800)
  const expectedCounter = Math.ceil((5675 + 325 - (trackMs - 6000)) / 1000)
  await expect(page.getByTestId('break-counter')).toHaveText(String(expectedCounter))

  // 准确率与评级和计分一致（官方绑 `ScoreProcessor.Accuracy` / `Rank`）。
  const accuracy = await liveAccuracy(page)
  expect(accuracy).toBeLessThan(1)
  await expect(page.getByTestId('break-accuracy')).toHaveText(formatAccuracy(accuracy))
  await expect(page.getByTestId('break-grade')).not.toHaveText('')
  await expect(page.getByTestId('break-info')).toContainText('CURRENT PROGRESS'.toLowerCase(), { ignoreCase: true })

  // 标题大写由样式给（官方 `.ToUpper()`）：渲染后的文本是大写。
  const titleTransform = await page.getByTestId('break-info').locator('.info-title').evaluate((el) => getComputedStyle(el).textTransform)
  expect(titleTransform).toBe('uppercase')
})

test('100 暂停时覆盖层的动画一起停；恢复之前读数不变', async ({ page }) => {
  await installTrackTimeCapture(page)
  await startGameplay(page)

  await seekToTrackTime(page, 8800)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused')
  await waitForNextRenderFrame(page)

  const read = (): Promise<string> =>
    page.evaluate(() => {
      const o = document.querySelector('[data-testid="break-overlay"]') as HTMLElement
      const bar = document.querySelector('[data-testid="break-remaining"] .bar') as HTMLElement
      const a = document.querySelector('[data-testid="break-arrows"]') as HTMLElement
      return [o.dataset.fadeAlpha, o.dataset.counter, a.dataset.glowOffset, a.dataset.blurredOffset, bar.style.getPropertyValue('--break-fraction')].join('|')
    })
  const first = await read()
  await page.waitForTimeout(700)
  await waitForNextRenderFrame(page)
  expect(await read(), '暂停：谱面时间不动，倒计时、淡入量、箭头、剩余时间条都不动').toBe(first)
})

test('100 休息段刚开始：覆盖层在淡入、箭头在滑入；休息段结束后淡出', async ({ page }) => {
  await installTrackTimeCapture(page)
  await startGameplay(page)

  // 在 Start 之后 100 ms 暂停：淡入 100/325，箭头还在屏外与终点之间。
  await seekToTrackTime(page, 6100)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused')
  await waitForNextRenderFrame(page)
  const alpha = Number(await page.getByTestId('break-overlay').getAttribute('data-fade-alpha'))
  expect(alpha).toBeGreaterThan(0)
  expect(alpha).toBeLessThan(1)
  const glow = Number(await page.getByTestId('break-arrows').getAttribute('data-glow-offset'))
  expect(glow).toBeLessThan(0.6)
  expect(glow).toBeGreaterThan(0.22)
})

test('100 休息段之外与 <650 ms 的短休息段：覆盖层不显示', async ({ page }) => {
  await installTrackTimeCapture(page)
  await startGameplay(page)
  const overlay = page.getByTestId('break-overlay')

  // 物件段（3500）：不显示。
  await seekToTrackTime(page, 3500)
  await waitForNextRenderFrame(page)
  await expect(overlay).toHaveAttribute('data-visible', 'false')

  // 休息段结束之后（淡出走完）：不显示。
  await seekToTrackTime(page, 12500)
  await waitForNextRenderFrame(page)
  await expect(overlay).toHaveAttribute('data-visible', 'false')

  // 短休息段 [13000, 13600]（600 ms < 650，无效）：不显示。
  await seekToTrackTime(page, 13300)
  await waitForNextRenderFrame(page)
  await expect(overlay).toHaveAttribute('data-visible', 'false')
})
