// 46e / 46g 共用的结算页端到端夹具与游玩脚本（46g 修复轮 B 从 `tests/46e-results-structure.spec.ts` 原样挪出，只加了 export）。
//
// 夹具全部是 ppy 自造的合成谱面：纯 ASCII，不用真实社区谱面（素材边界，见 CLAUDE.md）。
// `TITLE` / `VERSION` 也是 46e 的断言要读的值，所以导出；46e 与 46g 的期望值都从这里 import，不各抄一份。
// `playSliderRound` 的时间线、按键与三种脚本的含义写在它上面的注释里（函数体没有改动）。
import { expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { waitForGameplayPlaying, waitUntilTrackTime } from './gameplayReady'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../../src/engine/PlayfieldTransform.ts'

export const TITLE = '46e results structure'
export const VERSION = '46e slider'
export const HEAD_TIME_MS = 2000
export const FINAL_READ_MS = 6300

export function buildOsu(setId: number): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,2000,4,2,0,100,1,0

[Metadata]
Title:${TITLE}
TitleUnicode:${TITLE}
Artist:46e-artist
ArtistUnicode:46e-artist
Creator:46e-mapper
Version:${VERSION}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:0.4
SliderTickRate:1

[HitObjects]
256,192,${HEAD_TIME_MS},2,0,L|336:192,1,80
`
}

export function buildOsz(setId: number): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 10000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '46e.osu': new TextEncoder().encode(buildOsu(setId)), 'audio.wav': wavBytes }))
}

/**
 * 打一局滑条。三种打法（都是真实按键，不 seek）：
 *   · `hold`：Z 在头前 60ms 按下打头，一路按住越过 tick（4000ms）与尾（6000ms），6300ms 松开。头键不松开，tick 与尾判命中。
 *   · `tickMiss`：24e 的时间线。X 在头外早按（1500ms），Z 在头前 60ms 打头，Z 在 2800ms 单独松开、X 一路按住到 6300ms。
 *     实测（2026-10-27 第一次实跑）：tick 与尾都判 miss（24e 的 tick miss 时间线，尾同样没中），头判 Great，所以这是一局通过。
 *   · `none`：什么都不按，三个判定全部 miss。第二局故意打得不一样，让「回放的分数 = 本局分数」能分辨出「回放进了别的回放」。
 */
export type SliderScript = 'hold' | 'tickMiss' | 'none'

export async function playSliderRound(page: Page, script: SliderScript): Promise<void> {
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)

  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  const head = transform.toCanvas(256, 192)

  if (script === 'tickMiss') {
    const away = transform.toCanvas(256, 360) // 头外：X 的早按落在这里，不会被记成 headHitAction（24e 同一理由）
    await page.mouse.move(box.left + away.x, box.top + away.y)
    await waitUntilTrackTime(page, HEAD_TIME_MS - 500)
    await page.keyboard.down('x')
  }

  await page.mouse.move(box.left + head.x, box.top + head.y)
  await waitUntilTrackTime(page, HEAD_TIME_MS - 60)
  if (script !== 'none') await page.keyboard.down('z')

  if (script === 'tickMiss') {
    await waitUntilTrackTime(page, HEAD_TIME_MS + 800)
    await page.keyboard.up('z')
    await waitUntilTrackTime(page, FINAL_READ_MS)
    await page.keyboard.up('x')
  } else {
    await waitUntilTrackTime(page, FINAL_READ_MS)
    if (script === 'hold') await page.keyboard.up('z')
  }

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
}

// 视觉取证用的失败谱面：HP 10，每个 Miss 扣血，不按键就约 5 个圆之后失败，结算页显示 F（与 46a 的 failerOsz 同一原理）。
export function buildFailOsz(setId: number): Buffer {
  const circles: string[] = []
  for (let i = 0; i < 12; i++) circles.push(`${100 + (i % 4) * 100},${150 + (i % 3) * 100},${1000 + i * 500},1,0,0:0:0:0:`)
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,2000,4,2,0,100,1,0

[Metadata]
Title:46e fail
TitleUnicode:46e fail
Artist:46e-artist
ArtistUnicode:46e-artist
Creator:46e-mapper
Version:46e fail
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:10
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${circles.join('\n')}
`
  const wavDataUri = synthSoundDataUri({ durationMs: 10000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '46e-fail.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }))
}
