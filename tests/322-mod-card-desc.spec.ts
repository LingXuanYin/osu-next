// 322：mod 卡的说明行（官方 `ModPanel.cs:33`、`ModSelectPanel.cs:137-143`）与互斥变灰（`IncompatibilityDisplayingModPanel.cs:50-56`）。
// 说明文字与悬停提示共用 `modDescriptionMessage`；卡高仍是 42 单位（加了一行字不撑高）；选了 HR 后 EZ 的卡变灰，取消后恢复。

import { test, expect } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { openSongSelectMods } from './helpers/songSelect43d'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

const OSU = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:322 card
TitleUnicode:322 card
Artist:t322
ArtistUnicode:t322
Creator:t322
Version:Normal
Tags:
BeatmapID:0
BeatmapSetID:824322

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
200,150,800,5,0,0:0:0:0:
`

test('mod 卡带说明行、卡高不变；选 HR 后 EZ 的卡变灰、取消后恢复', async ({ page }) => {
  await gotoSongSelect(page)
  const wav = synthSoundDataUri({ durationMs: 3000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const bytes = Uint8Array.from(Buffer.from(wav.slice('data:audio/wav;base64,'.length), 'base64'))
  const buffer = Buffer.from(zipSync({ 'a.osu': new TextEncoder().encode(OSU), 'audio.wav': bytes }))
  await page.getByTestId('osz-file-input').setInputFiles({ name: 't322.osz', mimeType: 'application/octet-stream', buffer })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await openSongSelectMods(page)

  const desc = page.getByTestId('mod-chip-desc-hr')
  await expect(desc).not.toHaveText('')
  const hr = page.getByTestId('mod-chip-hr')
  const ez = page.getByTestId('mod-chip-ez')
  const { height } = (await hr.boundingBox())!
  const unit = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.height = 'var(--ss-mod-card-h)'
    document.querySelector('[data-testid="mod-chip-hr"]')!.parentElement!.appendChild(probe)
    const h = probe.getBoundingClientRect().height
    probe.remove()
    return h
  })
  expect(Math.abs(height - unit)).toBeLessThan(0.5)

  await expect(ez).not.toHaveClass(/is-incompatible/)
  await hr.click()
  await expect(ez).toHaveClass(/is-incompatible/)
  await expect(hr).not.toHaveClass(/is-incompatible/)
  await expect(page.getByTestId('mod-chip-hd')).not.toHaveClass(/is-incompatible/)
  await hr.click()
  await expect(ez).not.toHaveClass(/is-incompatible/)
})
