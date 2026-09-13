import { test, expect, type CDPSession } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

// 16 号票验收条件："稳态每帧零新分配（有一条性能测试断言内存不随轮次单调增长，留足余量）"与
// "释放后池中闲置对象一并销毁，皮肤纹理未被销毁"。
//
// 用 CDP（`Runtime.getHeapUsage`）而不是 `performance.memory`——后者在没有专门 flag 时是量化桶值，
// 分辨率太粗，测不出真实趋势（advisor 复核意见）。软件渲染环境下堆噪声本来就大，这里的断言只做
// "留足余量"的粗粒度趋势检查，不追求精确数值；结构性信号（<canvas> 元素数量始终有界）作为主证据，
// 堆用量作为辅证。

const CIRCLE_COUNT = 6
const CIRCLE_SPACING_MS = 220

function buildPoolingTestOsu(): string {
  const objects = Array.from({ length: CIRCLE_COUNT }, (_, i) => {
    const x = 80 + (i % 3) * 180
    const y = 80 + Math.floor(i / 3) * 180
    const time = 400 + i * CIRCLE_SPACING_MS
    const type = i === 0 ? 5 : 1
    return `${x},${y},${time},${type},0,0:0:0:0:`
  }).join('\n')

  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Pooling Fixture
TitleUnicode:Pooling Fixture
Artist:16
ArtistUnicode:16
Creator:16
Version:Pooling
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:0
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
}

function buildPoolingTestOsz(): Buffer {
  const osuText = buildPoolingTestOsu()
  const wavDataUri = synthSoundDataUri({ durationMs: 3000, layers: [{ waveform: 'sine', freqHz: 330, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const zipped = zipSync({ 'pooling.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes })
  return Buffer.from(zipped)
}

async function forceGcAndReadHeapUsedBytes(client: CDPSession): Promise<number> {
  await client.send('HeapProfiler.collectGarbage')
  const usage = await client.send('Runtime.getHeapUsage')
  return usage.usedSize
}

test('多轮游玩不泄漏：canvas 数量恒有界、跨轮堆用量不单调增长（留足余量）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const client = await page.context().newCDPSession(page)
  await client.send('HeapProfiler.enable')

  await gotoSongSelect(page)

  const oszBuffer = buildPoolingTestOsz()
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'pooling.osz',
    mimeType: 'application/octet-stream',
    buffer: oszBuffer,
  })
  await expect(page.getByTestId('start-difficulty')).toBeVisible()

  const ROUNDS = 3
  const heapSamplesBytes: number[] = []
  const withinRoundSamplesBytes: number[] = []

  for (let round = 0; round < ROUNDS; round++) {
    await page.getByTestId('start-difficulty').click()

    const stage = page.getByTestId('playfield-stage')
    await expect(stage).toBeVisible()
    await expect(page.getByTestId('hud-health')).toBeVisible()

    // 游玩期间：canvas 元素本身恒为 1 个（PixiApp 只挂一次，没有每轮重复挂载残留旧 canvas）。
    await expect(page.locator('canvas')).toHaveCount(1)

    // 轮内多点取样（只在第 2 轮做，跳过第 1 轮的一次性初始化分配对趋势的干扰）——
    // 稳态每帧零新分配的粗粒度代理：轮内几个取样点之间堆用量不应表现出持续上升的趋势。
    if (round === 1) {
      for (let i = 0; i < 3; i++) {
        await page.waitForTimeout(400)
        withinRoundSamplesBytes.push(await forceGcAndReadHeapUsedBytes(client))
      }
    }

    // 谱面很短（6 个圆圈，末个约 400+5*220+preempt/meh/淡出量级），静候整局自然结束——
    // 本测试只关心资源生命周期，不关心判定是否命中，因此不点击、全部走自动 miss。
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })

    // 结算页出现后，游玩屏应该已经完全卸载——canvas 归零，PixiApp/渲染器的 dispose() 已执行。
    await expect(page.locator('canvas')).toHaveCount(0)

    heapSamplesBytes.push(await forceGcAndReadHeapUsedBytes(client))

    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
  }

  console.log('heap samples across rounds (bytes):', heapSamplesBytes)
  console.log('within-round samples (bytes):', withinRoundSamplesBytes)

  // 跨轮堆用量：允许一定余量（首轮常有一次性初始化分配，如皮肤纹理解码缓存——这些缓存本身是
  // "共享只读缓存项"，只应该分配一次，后续轮次不应该再叠加同等量级），但不能表现出持续、大幅的
  // 单调增长。用"最后一轮 - 第一轮"而不是逐轮严格递增检查，避免被单次 GC 时序噪声打假。
  const growthBytes = heapSamplesBytes[heapSamplesBytes.length - 1]! - heapSamplesBytes[0]!
  const GROWTH_BUDGET_BYTES = 8 * 1024 * 1024 // 8MB 余量：软件渲染 + Pixi/WebGL 底层缓存的粗粒度容差
  expect(growthBytes, `跨 ${ROUNDS} 轮堆增长 ${growthBytes} 字节，超出留出的余量`).toBeLessThan(GROWTH_BUDGET_BYTES)

  // 轮内取样：同样只做粗粒度检查——最后一次取样不应该比第一次取样高出一个明显的量级。
  if (withinRoundSamplesBytes.length >= 2) {
    const withinGrowth = withinRoundSamplesBytes[withinRoundSamplesBytes.length - 1]! - withinRoundSamplesBytes[0]!
    const WITHIN_ROUND_BUDGET_BYTES = 4 * 1024 * 1024
    expect(withinGrowth, `单轮内堆增长 ${withinGrowth} 字节，超出留出的余量`).toBeLessThan(WITHIN_ROUND_BUDGET_BYTES)
  }

  expect(errors, 'nothing may be silently ignored').toEqual([])
})
