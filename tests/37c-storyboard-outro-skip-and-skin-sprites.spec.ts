// 37c 号票：故事板余项——尾声跳过按钮。
// 合同：`.scratch/rebuild/issues/37c-storyboard-outro-skip-and-skin-sprites.md`；官方规则表在
// `src/screens/skipOverlay/skipOutro.ts`（尾声）与 `src/storyboard/spriteFrames.ts`（UseSkinSprites）的文件头。
//
// 夹具全是脚本生成的（谱面文本、纯色 PNG、静音 / 合成 WAV、`.osk`），不含任何第三方素材，可提交。
//   - 尾声：一个 300 ms 的圆圈不点（OD0，到 ≈700 ms 判 miss，计分完成）；故事板最晚事件 7000 ms，所以「物件判完、故事板还在放」有 6 秒多的窗口。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { collectPageErrors } from './helpers/pageErrors'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { buildSolidColorPng } from './helpers/pngTools'

// ---------------------------------------------------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------------------------------------------------

interface FixtureSpec {
  title: string
  /** `.osu [General]` 里的 `UseSkinSprites: 1`。 */
  useSkinSprites?: boolean
  /** `[Events]` 正文（`Sprite,…` 与缩进的命令行）。 */
  events: string
  /** `.osb` 的 `[Events]` 正文；缺省不带 `.osb`。 */
  osbEvents?: string
  /** 其余素材。 */
  files?: Record<string, Uint8Array>
  /** 音轨时长；尾声用例要比故事板最晚事件长。 */
  audioMs?: number
}

function dataUriBytes(uri: string): Uint8Array {
  return Uint8Array.from(Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64'))
}

function buildOsz(spec: FixtureSpec): Buffer {
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7
${spec.useSkinSprites ? 'UseSkinSprites: 1\n' : ''}
[Metadata]
Title:${spec.title}
TitleUnicode:${spec.title}
Artist:37c
ArtistUnicode:37c
Creator:37c
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]
${spec.events}

[HitObjects]
256,192,300,5,0,0:0:0:0:
`
  const audio = dataUriBytes(synthSoundDataUri({ durationMs: spec.audioMs ?? 12000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }))
  const archive: Record<string, Uint8Array> = { 'fixture.osu': new TextEncoder().encode(osuText), 'audio.wav': audio, ...(spec.files ?? {}) }
  // 48t：官方只读文件名等于「艺术家 - 标题 (谱师).osb」的独立故事板（`WorkingBeatmapCache.cs:306-312`、`:354-361`），文件名照上面 [Metadata] 手写。
  if (spec.osbEvents) archive[`37c - ${spec.title} (37c).osb`] = new TextEncoder().encode(`osu file format v14\n\n[Events]\n${spec.osbEvents}\n`)
  return Buffer.from(zipSync(archive))
}

async function startOsz(page: Page, osz: Buffer, name: string): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, osz, name)
}

async function importOszAndStart(page: Page, osz: Buffer, name: string): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await expect(startButton).toBeVisible({ timeout: 20000 })
  await startButton.click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  await waitForGameplayPlaying(page)
}

// ---------------------------------------------------------------------------------------------------------------------
// 尾声跳过按钮
// ---------------------------------------------------------------------------------------------------------------------

/** 故事板最晚事件。按钮的可用期到 `最晚事件 − 1000`（`SkipOverlay.cs:121`）。 */
const OUTRO_LATEST_MS = 7000

function outroOsz(title: string): Buffer {
  return buildOsz({
    title,
    events: `Sprite,Foreground,Centre,"sb-fg.png",320,240\n F,0,0,${OUTRO_LATEST_MS},1,1`,
    files: { 'sb-fg.png': buildSolidColorPng(4, 4, [255, 0, 0, 255]) },
  })
}

interface OutroReading {
  kind: string
  startTimeMs: number
  inSkipPeriod: boolean
  buttonState: string
  buttonAlpha: number
  skipCount: number
  playState: string
}

async function readOutro(page: Page): Promise<OutroReading | null> {
  return page.evaluate(() => (window as unknown as { __owSkipOutroOverlay?: () => OutroReading | null }).__owSkipOutroOverlay?.() ?? null)
}

/** 按钮挂出、淡入走完（之后点击才会被模型接受，同 16c 的 `waitButtonReady`）。 */
async function waitOutroButtonReady(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const r = await readOutro(page)
        return r !== null && r.buttonState === 'visible' && r.buttonAlpha >= 0.99
      },
      { timeout: 10000, message: '物件判完、故事板还在放时，尾声跳过按钮应挂出并淡入完成' },
    )
    .toBe(true)
}

interface StateLogEntry {
  state: string
  t: number
}

/** 记下 `data-play-state` 每一次变化与那一刻的谱面时间；游玩屏卸载后日志仍在 `window` 上。 */
async function logPlayStates(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __owCurrentTrackTimeMs: () => number; __37cStates?: StateLogEntry[] }
    const log: StateLogEntry[] = []
    w.__37cStates = log
    const el = document.querySelector('[data-testid="gameplay"]')
    if (!el) return
    const push = (): void => {
      log.push({ state: el.getAttribute('data-play-state') ?? '', t: w.__owCurrentTrackTimeMs() })
    }
    push()
    new MutationObserver(push).observe(el, { attributes: true, attributeFilter: ['data-play-state'] })
  })
}

async function readStates(page: Page): Promise<StateLogEntry[]> {
  return page.evaluate(() => (window as unknown as { __37cStates?: StateLogEntry[] }).__37cStates ?? [])
}

async function clickOutroButton(page: Page): Promise<void> {
  const box = await page.getByTestId('skip-band').boundingBox()
  expect(box, '带子（skip-band）应该在 DOM 里且有尺寸').not.toBeNull()
  const x = box!.x + box!.width / 2
  const y = box!.y + box!.height / 2
  await page.mouse.move(x - 40, y)
  await page.mouse.move(x, y)
  await page.mouse.click(x, y)
}

test('尾声 1：物件判完、故事板还在放时出现跳过按钮；点它立即进结算页，不经过 1000 ms 延迟', { tag: '@gpu' }, async ({ page }) => {
  const errors = collectPageErrors(page)
  await startOsz(page, outroOsz('37c Outro Click'), 'fixture-37c-outro-click.osz')
  await logPlayStates(page)

  // 判完之前没有按钮（前奏按钮在这张谱面上不出现：首物件前的提前量太短）。
  await expect(page.getByTestId('skip-overlay')).toHaveCount(0)
  await waitOutroButtonReady(page)
  await expect(page.getByTestId('skip-overlay')).toHaveAttribute('data-kind', 'outro')
  const shown = (await readOutro(page))!
  expect(shown.startTimeMs, '构造参数 startTime = 故事板最晚事件（Player.cs:514）').toBe(OUTRO_LATEST_MS)
  expect(shown.inSkipPeriod, '可用期 < 最晚事件 − 1000').toBe(true)
  expect(shown.playState, '计分完成但故事板没放完：不进结算，停在 playing').toBe('playing')

  await clickOutroButton(page)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 3000 })

  const states = await readStates(page)
  expect(
    states.map((s) => s.state),
    '点跳过走 progressToResults(false)：不经 resultsPending（那一段才是 1000 ms 延迟）',
  ).not.toContain('resultsPending')
  const last = states[states.length - 1]!
  expect(last.t, `进结算页时谱面时间应远早于故事板结束点 ${OUTRO_LATEST_MS}，实测 ${last.t}`).toBeLessThan(OUTRO_LATEST_MS - 500)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
