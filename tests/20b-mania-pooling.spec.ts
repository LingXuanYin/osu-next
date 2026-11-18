// 20b（D220）：mania 的池化端到端，写法照 `tests/gameplay-osu-pooling.spec.ts`。
//
// 小节线的视觉按（行下标 × 舞台）稳定分配、离屏才归还（`renderBarLines`，21e 1b-B2 已去掉每帧新数组与 includes），
// 稳态每帧不新建 Pixi 对象。结构性证据：游玩期间 `<canvas>` 恒为 1 个、结算后归零；同屏的小节线数有界；
// 辅证：跨轮、轮内的堆用量不单调增长（CDP `Runtime.getHeapUsage`，留足余量，软件渲染下堆噪声大，只做粗粒度趋势检查）。
// 「稳态舞台子节点数不变」在单测层（`ManiaPlayfieldRenderer.scroll.test.mts` 的 D220 用例）直接数 Pixi 舞台的子节点。

import { test, expect, type CDPSession } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { readScroll } from './helpers/maniaScroll20b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { expectGameplayCanvasDetached, gameplayCanvas, rememberGameplayCanvas } from './helpers/gameplayCanvas'

test.setTimeout(120_000)

/** 240 BPM（250 ms 一拍）→ 每 1000 ms 一条小节线；6 秒里 7 条。 */
const NOTE_COUNT = 20
const NOTE_SPACING_MS = 300

function buildOsu(): string {
  const objects = Array.from({ length: NOTE_COUNT }, (_, i) => {
    const column = i % 4
    return `${Math.round(64 + column * 128)},192,${500 + i * NOTE_SPACING_MS},1,0,0:0:0:0:`
  }).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:20b Pooling Fixture
TitleUnicode:20b Pooling Fixture
Artist:20b
ArtistUnicode:20b
Creator:20b
Version:Pooling
Tags:
BeatmapID:0
BeatmapSetID:-20202

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,250,4,1,0,100,1,0

[HitObjects]
${objects}
`
}

function buildOsz(): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 8000, layers: [{ waveform: 'sine', freqHz: 330, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'pooling.osu': new TextEncoder().encode(buildOsu()), 'audio.wav': wavBytes }))
}

async function forceGcAndReadHeapUsedBytes(client: CDPSession): Promise<number> {
  await client.send('HeapProfiler.collectGarbage')
  const usage = await client.send('Runtime.getHeapUsage')
  return usage.usedSize
}

test('mania 多轮游玩不泄漏：canvas 数量恒有界、同屏小节线数有界、跨轮堆用量不单调增长（留足余量）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const client = await page.context().newCDPSession(page)
  await client.send('HeapProfiler.enable')

  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'pooling.osz', mimeType: 'application/octet-stream', buffer: buildOsz() })
  await expect(page.getByTestId('start-difficulty')).toBeVisible()

  const ROUNDS = 3
  const heapSamplesBytes: number[] = []
  const withinRoundSamplesBytes: number[] = []
  let maxBarLines = 0

  for (let round = 0; round < ROUNDS; round++) {
    await page.getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    await expect(page.getByTestId('hud-health')).toBeVisible()
    await expect(gameplayCanvas(page)).toHaveCount(1)
    await rememberGameplayCanvas(page)

    // 轮内多点取样（第 2 轮）：稳态每帧零新分配的粗粒度代理；同时在整轮里持续读同屏小节线数。
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(400)
      const reading = await readScroll(page).catch(() => null)
      if (reading) maxBarLines = Math.max(maxBarLines, reading.barLines.length)
      if (round === 1 && i >= 3) withinRoundSamplesBytes.push(await forceGcAndReadHeapUsedBytes(client))
    }

    // 谱面很短，静候整局自然结束（不点击，全部走被动 Miss）。
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
    await expectGameplayCanvasDetached(page)
    heapSamplesBytes.push(await forceGcAndReadHeapUsedBytes(client))

    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
  }

  console.log('heap samples across rounds (bytes):', heapSamplesBytes)
  console.log('within-round samples (bytes):', withinRoundSamplesBytes)
  console.log('max bar lines on screen:', maxBarLines)

  // 同屏小节线：时间跨度 1379 ms、每 1000 ms 一条 → 同屏至多 2 条，再留 1 条边缘（相对位置 −0.15 才剔除）。
  expect(maxBarLines, `同屏小节线数 ${maxBarLines} 应当有界（≤ 3）`).toBeLessThanOrEqual(3)
  expect(maxBarLines, '整轮里应当读到过小节线（读数钩子在、小节线在画）').toBeGreaterThan(0)

  const growthBytes = heapSamplesBytes[heapSamplesBytes.length - 1]! - heapSamplesBytes[0]!
  const GROWTH_BUDGET_BYTES = 8 * 1024 * 1024
  expect(growthBytes, `跨 ${ROUNDS} 轮堆增长 ${growthBytes} 字节，超出留出的余量`).toBeLessThan(GROWTH_BUDGET_BYTES)
  if (withinRoundSamplesBytes.length >= 2) {
    const withinGrowth = withinRoundSamplesBytes[withinRoundSamplesBytes.length - 1]! - withinRoundSamplesBytes[0]!
    expect(withinGrowth, `单轮内堆增长 ${withinGrowth} 字节，超出留出的余量`).toBeLessThan(4 * 1024 * 1024)
  }
  expect(errors, 'nothing may be silently ignored').toEqual([])
})
