import { test, expect, type CDPSession } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { expectGameplayCanvasDetached, gameplayCanvas, rememberGameplayCanvas } from './helpers/gameplayCanvas'

// 17 号票验收条件："连续游玩多局后无 GPU 资源泄漏（有回归测试覆盖滑条销毁路径）"——
// `tests/gameplay-osu-pooling.spec.ts`（16 号票）只覆盖命中圈，这里补滑条/转盘的池化/销毁路径。
// 沿用同一套方法论（CDP 堆用量做辅证、canvas 数量做结构性主证据，见该文件头注释）。
//
// **本用例不点击、不按住**（不产生任何 'move'/'down' 之外的跟踪输入）——全部物件走自动 miss/
// IgnoreMiss 路径，这是刻意的：本用例只关心"滑条/转盘的可视对象在整局生命周期内是否正确入池/
// 出池/销毁"，不关心判定是否命中。这也意味着它**不需要**`InputCapture` 尚未产出的 'move'/'up'
// 事件（见本票最终报告"接口扩展"一节）——头会在命中窗口内被跳过、tick/tail 因为从未跟踪而
// miss，但滑条本体/tick 标记/球体/跟随圈这些可视对象仍然会在整个 [startTime-preempt,
// endTime+FADE_OUT_MS] 窗口内正常经历 acquire → 展示 → release 的完整生命周期。
//
// ⚠️ 本文件按 17 号票正文硬约束**没有跑过**（"不要跑 npx playwright test/npm run preview"，
// 4 个 agent 并发会抢 4173 端口）——leader 统一跑 e2e 时请把这条也纳入。

const SLIDER_COUNT = 4
const SPINNER_COUNT = 2
const OBJECT_SPACING_MS = 1400

// 21b-1 b1 段：`HPDrainRate` 由 5 改为 0。本用例全部物件自动 miss、不点击，HP 5 时会在整局结束前判失败、进失败层，
// 而本用例要等的是结算页（`results`）；HP 0 让 miss 的扣血与被动掉血都最轻（`healthProcessor.ts` 的 `difficultyRange`）。
function buildSliderSpinnerPoolingOsu(): string {
  const lines: string[] = []
  let t = 500
  for (let i = 0; i < SLIDER_COUNT; i++) {
    const x = 80 + (i % 2) * 300
    const y = 80 + Math.floor(i / 2) * 200
    // 折返滑条（slides=2），确保折返/尾的池化路径也被覆盖到（reverse arrow 可视对象）。
    lines.push(`${x},${y},${t},2,0,L|${x + 200}:${y},2,150`)
    t += OBJECT_SPACING_MS
  }
  for (let i = 0; i < SPINNER_COUNT; i++) {
    const duration = 1000
    lines.push(`256,192,${t},12,0,${t + duration},0:0:0:0:`)
    t += duration + 400
  }
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Slider Spinner Pooling Fixture
TitleUnicode:Slider Spinner Pooling Fixture
Artist:17
ArtistUnicode:17
Creator:17
Version:Pooling
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`
}

function buildSliderSpinnerPoolingOsz(): Buffer {
  const osuText = buildSliderSpinnerPoolingOsu()
  const wavDataUri = synthSoundDataUri({ durationMs: 12000, layers: [{ waveform: 'sine', freqHz: 330, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const zipped = zipSync({ 'slider-spinner-pooling.osu': new TextEncoder().encode(osuText), 'audio.wav': wavBytes })
  return Buffer.from(zipped)
}

async function forceGcAndReadHeapUsedBytes(client: CDPSession): Promise<number> {
  await client.send('HeapProfiler.collectGarbage')
  const usage = await client.send('Runtime.getHeapUsage')
  return usage.usedSize
}

test('滑条/转盘多轮游玩不泄漏：canvas 数量恒有界、跨轮堆用量不单调增长（留足余量）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const client = await page.context().newCDPSession(page)
  await client.send('HeapProfiler.enable')

  await gotoSongSelect(page)

  const oszBuffer = buildSliderSpinnerPoolingOsz()
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'slider-spinner-pooling.osz',
    mimeType: 'application/octet-stream',
    buffer: oszBuffer,
  })
  await expect(page.getByTestId('start-difficulty')).toBeVisible()

  // 本用例要完整打三局（每局都等到结算页自然出现），30 秒的默认预算不够——
  // 结算页现在会渲染真实的时间分布直方图与 33×33 命中热力图（1089 个格子），
  // 在本机的 SwiftShader 软件光栅化下每局的收尾都更慢了。这不是被测代码变慢的证据
  // （CLAUDE.md：本机的帧率/耗时绝对值不可信），只是这条多局用例本来就该给足预算。
  test.setTimeout(180_000)

  const ROUNDS = 3
  const heapSamplesBytes: number[] = []

  for (let round = 0; round < ROUNDS; round++) {
    await page.getByTestId('start-difficulty').click()
    await parkPointerOffLoaderColumn(page)

    const stage = page.getByTestId('playfield-stage')
    await expect(stage).toBeVisible()
    await expect(page.getByTestId('hud-health')).toBeVisible()
    await expect(gameplayCanvas(page)).toHaveCount(1)
    await rememberGameplayCanvas(page)

    // 不点击、全部走自动 miss/IgnoreMiss——本用例只关心滑条/转盘可视对象的池化/销毁生命周期
    // （见文件头注释），静候整局自然结束。
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
    await expectGameplayCanvasDetached(page)

    heapSamplesBytes.push(await forceGcAndReadHeapUsedBytes(client))

    await page.getByTestId('results-back').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
  }

  console.log('slider/spinner pooling heap samples across rounds (bytes):', heapSamplesBytes)

  const growthBytes = heapSamplesBytes[heapSamplesBytes.length - 1]! - heapSamplesBytes[0]!
  const GROWTH_BUDGET_BYTES = 8 * 1024 * 1024
  expect(growthBytes, `跨 ${ROUNDS} 轮堆增长 ${growthBytes} 字节，超出留出的余量`).toBeLessThan(GROWTH_BUDGET_BYTES)

  expect(errors, 'nothing may be silently ignored').toEqual([])
})
