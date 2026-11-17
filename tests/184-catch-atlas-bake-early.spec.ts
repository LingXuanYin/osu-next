// 184：catch 的 Argon 图集烘焙在装配**一开始**发起（`Gameplay.svelte` 调 `warmModeRenderer`），不是等到装配链最后一段 `createModeRenderer`。
//
// 判据（只看顺序，不量时长）：烘焙 worker 被创建的那一刻，游玩屏的 `ruleset` 还没建出来（`window.__owGameplayRuleset()` 为 null）。
// 老接线下 worker 在 `createModeRenderer` 里才起，那时 `ruleset` 早已装好（谱面转换在它之前）；新接线下 worker 在 Pixi 创建之前就起，
// 两者之间隔着 Pixi 创建 + 场景 + 音轨解码，量级 0.5 s 以上，`page.evaluate` 的往返在毫秒级，读不会错位。
// 必须是这个页面会话里的**第一局** catch：烘焙每个会话只做一次，之后的局不再创建 worker。

import { test, expect, type Worker } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { dataUriToBytes } from './helpers/skin39c-catch'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

function buildCatchOsz(): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 2

[Metadata]
Title:184 Catch Warm Fixture
TitleUnicode:184 Catch Warm Fixture
Artist:184
ArtistUnicode:184
Creator:184
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-184

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,8000,5,0,0:0:0:0:
`
  const audio = dataUriToBytes(synthSoundDataUri({ durationMs: 9000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  return Buffer.from(zipSync({ 'fixture-184.osu': new TextEncoder().encode(osuText), 'audio.wav': audio }))
}

test('catch 第一局：图集烘焙 worker 在 ruleset 建出来之前就已发起', async ({ page }) => {
  const errors = collectPageErrors(page)
  const atWorkerCreated: Array<Promise<{ url: string; rulesetBuilt: boolean | 'no-hook' }>> = []
  page.on('worker', (worker: Worker) => {
    if (!/argonAtlas/i.test(worker.url())) return
    atWorkerCreated.push(
      page.evaluate(() => {
        const hook = (window as unknown as { __owGameplayRuleset?: () => unknown }).__owGameplayRuleset
        return typeof hook === 'function' ? hook() != null : ('no-hook' as const)
      }).then((rulesetBuilt) => ({ url: worker.url(), rulesetBuilt })),
    )
  })

  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-184.osz', mimeType: 'application/octet-stream', buffer: buildCatchOsz() })
  await page.getByTestId('start-difficulty').first().click()
  await waitForGameplayPlaying(page)

  expect(atWorkerCreated, '第一局 catch 创建了图集烘焙 worker（没创建 = 烘焙走了分帧，或这个会话里已经烘过）').toHaveLength(1)
  const seen = await atWorkerCreated[0]
  test.info().annotations.push({ type: 'worker-created-when', description: JSON.stringify(seen) })
  expect(seen.rulesetBuilt, 'worker 创建时游玩屏的 ruleset 还没建出来（烘焙在装配一开始发起）').toBe(false)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
