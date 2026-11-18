// 203：catch 的 Argon 图集烘焙不再每个页面会话都付一次——第一次烘完落进这台浏览器的 IndexedDB，之后的会话（新标签页、刷新）读盘。
//
// 判据：同一个浏览器上下文（IndexedDB 共享）里连开两个页面、各打一局 catch。
//  - 第一个页面：`__owCatchAtlas().cache === 'miss'`（现烘），mode = worker；
//  - 第二个页面：cache === 'hit'，不再创建烘焙之外的任何东西，`bakeMs`（读盘 + 展开）明显小于第一页的烘焙。
// 数据逐字节一致由单测钉（`argonAtlasCache.test.mts`：读回的 RGBA = 同步烘焙），这里读的是真实 IndexedDB 路径与 worker 的接线。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect, useRealLoaderClock } from './helpers/navigation'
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
Title:203 Catch Atlas Cache Fixture
TitleUnicode:203 Catch Atlas Cache Fixture
Artist:203
ArtistUnicode:203
Creator:203
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-203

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
  return Buffer.from(zipSync({ 'fixture-203.osu': new TextEncoder().encode(osuText), 'audio.wav': audio }))
}

interface AtlasStats {
  mode: string
  cache: string
  bakeMs: number
  width: number
  height: number
}

async function playOneCatchAndReadAtlas(page: Page): Promise<AtlasStats> {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-203.osz', mimeType: 'application/octet-stream', buffer: buildCatchOsz() })
  await page.getByTestId('start-difficulty').first().click()
  await waitForGameplayPlaying(page)
  const atlas = await page.evaluate(() => (window as unknown as { __owCatchAtlas?: () => AtlasStats }).__owCatchAtlas?.() ?? null)
  expect(atlas, '钩子 __owCatchAtlas 应存在').not.toBeNull()
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  return atlas as AtlasStats
}

test('catch 图集：第一个页面现烘并落盘，同一浏览器的下一个页面读盘', async ({ page, context }) => {
  test.setTimeout(120_000)
  const first = await playOneCatchAndReadAtlas(page)
  test.info().annotations.push({ type: 'first', description: JSON.stringify(first) })
  expect(first.cache, '空存储的第一个页面：现烘').toBe('miss')
  expect(first.mode).toBe('worker')
  await page.close()

  const second = await playOneCatchAndReadAtlas(await context.newPage())
  test.info().annotations.push({ type: 'second', description: JSON.stringify(second) })
  expect(second.cache, '第二个页面：IndexedDB 命中').toBe('hit')
  expect(second.mode).toBe('worker')
  expect([second.width, second.height]).toEqual([first.width, first.height])
  expect(second.bakeMs, `读盘 ${second.bakeMs} ms 应明显快于现烘 ${first.bakeMs} ms`).toBeLessThan(first.bakeMs / 2)
})

test('catch 图集烘焙在点「开始」时就发起，不等过渡屏进场与游玩屏挂载', async ({ page }) => {
  // 真实过渡屏时钟：缺省的快进时钟把进场压成一帧，看不出「点击 → 游玩屏挂载」之间那段（真实时钟下改前约 0.7–1.4 s）。
  useRealLoaderClock(page)
  const errors = collectPageErrors(page)
  // 两个时刻都在页面里取同一条 performance.now() 时钟：Playwright 的 `click()` 自己要做可点性检查与往返，从节点侧量会把几百毫秒算进「点击之后」。
  await page.addInitScript(() => {
    const marks: { click?: number; worker?: number } = {}
    ;(window as unknown as { __m203: typeof marks }).__m203 = marks
    const Orig = window.Worker
    class Spy extends Orig {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        if (/argonAtlas/i.test(String(url)) && marks.worker === undefined) marks.worker = performance.now()
      }
    }
    window.Worker = Spy as unknown as typeof Worker
    document.addEventListener(
      'click',
      (e) => {
        if ((e.target as Element | null)?.closest?.('[data-testid="start-difficulty"]') && marks.click === undefined) marks.click = performance.now()
      },
      true,
    )
  })
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-203.osz', mimeType: 'application/octet-stream', buffer: buildCatchOsz() })
  await page.getByTestId('start-difficulty').first().click()
  await waitForGameplayPlaying(page)
  const marks = await page.evaluate(() => (window as unknown as { __m203: { click?: number; worker?: number } }).__m203)
  expect(marks.worker, '创建了图集烘焙 worker').toBeDefined()
  expect(marks.click, '捕获到点「开始」').toBeDefined()
  const afterClick = (marks.worker as number) - (marks.click as number)
  test.info().annotations.push({ type: 'worker-created-after-click-ms', description: String(Math.round(afterClick)) })
  expect(afterClick, `worker 在点击后 ${Math.round(afterClick)} ms 才创建（改前游玩屏挂载在点击后约 0.7–1.4 s）`).toBeLessThan(400)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
