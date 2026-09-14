// 21c 号票核实修复：refuted「resultsPending 期间失焦/隐藏没有官方对应路径」——`Player.cs:567-579`
// `updatePauseOnFocusLostState()` 自己的 `:569` `if (!pausingSupportedByCurrentState) return;`，
// `resultsPending` 期间 `ValidForResume===false` ⇒ 直接吃掉，`RESULTS_DISPLAY_DELAY_MS` 照常走完；
// 只有 Esc（`PerformExitWithConfirmation`→`PerformExit` 的 `:684-686`）才强制立即结算。本仓
// blur/visibilitychange 之前与 Esc 共用同一个 `requestPause` 事件，在 `resultsPending` 下三者一律
// 立即结算——`Gameplay.svelte`/`gameplayPlayState.ts` 加 `source: 'key' | 'focus'` 拆开之后，这份
// spec 验证真实入口（真的 dispatch `blur`）确实不再跳过延迟。
//
// 新建独立 spec 文件（CLAUDE.md「既有 spec 文件不许改」不适用——本文件是本轮新建）。谱面沿用
// `results-screen.spec.ts`/`gameplay-osu-tracer.spec.ts` 同款合成谱面手法，只留一个物件：点中它
// 之后立刻 `isComplete()===true`，最快进入 `resultsPending`，给"resultsPending 出现的瞬间 dispatch
// blur"这条时序留最大的操作窗口。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { installTrackTimeCapture } from './helpers/trackTime'

const CIRCLE = { x: 250, y: 192, timeMs: 300 }

function buildSingleCircleOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:21c Results Delay Focus Fixture
TitleUnicode:21c Results Delay Focus Fixture
Artist:21c
ArtistUnicode:21c
Creator:21c
Version:Fixture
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
${CIRCLE.x},${CIRCLE.y},${CIRCLE.timeMs},5,0,0:0:0:0:
`
  const wavDataUri = synthSoundDataUri({ durationMs: 3000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'fixture.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

test('通关后失焦（window blur）不跳过 1000ms 结算延迟——只有 Esc 才立即结算', async ({ page }) => {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'fixture-single-circle.osz',
    mimeType: 'application/octet-stream',
    buffer: buildSingleCircleOsz(),
  })

  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()

  const stage = page.getByTestId('playfield-stage')
  await expect(stage).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const canvas = transform.toCanvas(CIRCLE.x, CIRCLE.y)
  const clientX = stageBox.left + canvas.x
  const clientY = stageBox.top + canvas.y

  await page.evaluate(
    async ({ clientX, clientY, targetMs }) => {
      await new Promise<void>((resolve) => {
        function poll() {
          if ((window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= targetMs) {
            resolve()
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      })
      const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
      const eventInit = { clientX, clientY, button: 0, bubbles: true, cancelable: true }
      el.dispatchEvent(new PointerEvent('pointerdown', eventInit))
      el.dispatchEvent(new PointerEvent('pointerup', eventInit))
    },
    { clientX, clientY, targetMs: CIRCLE.timeMs },
  )

  // 命中唯一物件之后本帧 `isComplete()` 翻真 ⇒ playing → resultsPending，`scheduleResults` 排队
  // 1000ms（`RESULTS_DISPLAY_DELAY_MS`）真实时间定时器。这里等它出现，然后**在同一时序窗口内**
  // 立刻 dispatch blur——这正是 refuted 那条要覆盖的时刻。
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'resultsPending', { timeout: 5000 })
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))

  // 官方行为：失焦在 resultsPending 期间是 NO_OP，延迟继续——这一刻（远早于 1000ms）应该仍在
  // resultsPending，结算页还不该出现。修复前的 bug：blur 与 Esc 共用同一条分支，会立即
  // `cancelScheduledResults`+`finishRun`，`resultsPending` 消失、`results` 提前出现——这一段会红。
  await page.waitForTimeout(200)
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'resultsPending')
  await expect(page.getByTestId('results')).toHaveCount(0)

  // 延迟到点之后应该正常进结算——证明这不是"blur 把定时器也弄丢了"这种另一种坏法。
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 3000 })
})
