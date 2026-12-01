// 322：mod 卡的说明行（官方 `ModPanel.cs:33`、`ModSelectPanel.cs:137-143`）与互斥变灰（`IncompatibilityDisplayingModPanel.cs:45-47`）。
// 说明文字与悬停提示共用 `modDescriptionMessage`；卡高仍是 42 单位（加了一行字不撑高）；选了 HR 后 EZ 的卡变灰，取消后恢复。

import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { openSongSelectMods } from './helpers/songSelect43d'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import zhModDescriptions from '../src/i18n/locales/zh/modDescriptions.ts'
import { modDescriptionMessage } from '../src/mods/modDescriptions.ts'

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

  // 说明行的文字就是 `modDescriptionMessage` 给 HR 的那一条（Playwright 的 locale 是 zh-CN，取它的 zh 译文）。
  const hrMessage = modDescriptionMessage('osu', 'HR')!
  const expectedDesc = (zhModDescriptions as Record<string, string>)[hrMessage.key]
  expect(expectedDesc).toBeTruthy()
  await expect(page.getByTestId('mod-chip-desc-hr')).toHaveText(expectedDesc!)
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

  // 读计算样式，不只看类名：变灰卡的形状层（`::before`）背景色必须与正常卡不同，且开关区亮度减半。
  const look = (id: string) =>
    page.evaluate((testid) => {
      const chip = document.querySelector(`[data-testid="${testid}"]`)!
      const sw = chip.querySelector('.ss-mod-chip-switch')!
      return { bg: getComputedStyle(chip, '::before').backgroundColor, filter: getComputedStyle(sw).filter }
    }, id)
  const settled = async (id: string, want: (l: { bg: string; filter: string }) => boolean) => {
    await expect.poll(async () => want(await look(id))).toBe(true)
    return look(id)
  }

  await expect(ez).not.toHaveClass(/is-incompatible/)
  const normal = await settled('mod-chip-ez', (l) => l.filter === 'none')
  await hr.click()
  await expect(ez).toHaveClass(/is-incompatible/)
  const dimmed = await settled('mod-chip-ez', (l) => l.filter === 'brightness(0.5)')
  expect(dimmed.bg).not.toBe(normal.bg)
  expect(dimmed.filter).toBe('brightness(0.5)')
  const hd = await settled('mod-chip-hd', (l) => l.filter === 'none')
  expect(hd.bg).not.toBe(dimmed.bg)
  await expect(hr).not.toHaveClass(/is-incompatible/)
  await expect(page.getByTestId('mod-chip-hd')).not.toHaveClass(/is-incompatible/)
  await hr.click()
  await expect(ez).not.toHaveClass(/is-incompatible/)
  const back = await settled('mod-chip-ez', (l) => l.filter === 'none')
  expect(back.bg).toBe(normal.bg)
})
