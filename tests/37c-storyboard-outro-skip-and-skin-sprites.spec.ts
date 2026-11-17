// 37c 号票：故事板余项——尾声跳过按钮、UseSkinSprites、故事板采样的加载期解码（D177）。
// 合同：`.scratch/rebuild/issues/37c-storyboard-outro-skip-and-skin-sprites.md`；官方规则表在
// `src/screens/skipOverlay/skipOutro.ts`（尾声）与 `src/storyboard/spriteFrames.ts`（UseSkinSprites）的文件头。
//
// 夹具全是脚本生成的（谱面文本、纯色 PNG、静音 / 合成 WAV、`.osk`），不含任何第三方素材，可提交。
//   - 尾声：一个 300 ms 的圆圈不点（OD0，到 ≈700 ms 判 miss，计分完成）；故事板最晚事件 7000 ms，所以「物件判完、故事板还在放」有 6 秒多的窗口。
//   - UseSkinSprites：`.osu [General] UseSkinSprites: 1`；故事板里两个精灵——`sb-both.png`（谱面文件夹里有一张绿的，皮肤里有一张红的）
//     与 `sb-skinonly.png`（只有皮肤里有，蓝的）。读 `__owStoryboardState` 的精灵路径（`skin:` 前缀 = 走了皮肤）与 `page.screenshot()` 的真实像素。
//   - D177：谱面 200 ms 处有一个故事板采样；`decodeAudioData` 与主音轨 `start()` 都在页面里打点，断言采样的解码在主音轨起播之前完成。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { collectPageErrors } from './helpers/pageErrors'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { buildSolidColorPng } from './helpers/pngTools'
import { probeRgb, sbToPage, stageBox, storyboardState } from './helpers/framebuffer36c'
import { importSkinFileInSettings } from './helpers/skinImport'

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

test('尾声 1：物件判完、故事板还在放时出现跳过按钮；点它立即进结算页，不经过 1000 ms 延迟', async ({ page }) => {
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

test('尾声 2：键盘（Space）与点击走同一条路径，立即进结算页', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startOsz(page, outroOsz('37c Outro Key'), 'fixture-37c-outro-key.osz')
  await logPlayStates(page)
  await waitOutroButtonReady(page)

  await page.keyboard.press('Space')
  await expect.poll(async () => (await readOutro(page))?.skipCount ?? 1, { timeout: 3000, message: 'Space 应让尾声按钮的跳过计数变 1' }).toBe(1)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 3000 })
  const states = await readStates(page)
  expect(states.map((s) => s.state)).not.toContain('resultsPending')
  expect(states[states.length - 1]!.t).toBeLessThan(OUTRO_LATEST_MS - 500)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('尾声 3：不点则等故事板放完才进结算页（先 resultsPending，再 1000 ms 后结算），按钮在这段时间里一直挂着', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startOsz(page, outroOsz('37c Outro Wait'), 'fixture-37c-outro-wait.osz')
  await logPlayStates(page)
  await waitOutroButtonReady(page)

  // 故事板结束点之前仍是 playing。
  await page.waitForFunction((t) => (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs() >= t, OUTRO_LATEST_MS - 300, { timeout: 12000 })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')
  await expect(page.getByTestId('skip-overlay')).toHaveCount(1)

  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'resultsPending', { timeout: 2500 })
  const pendingAt = Date.now()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 3000 })
  const delayMs = Date.now() - pendingAt
  expect(delayMs, `resultsPending → results 应约等于官方 RESULTS_DISPLAY_DELAY 1000 ms，实测 ${delayMs}`).toBeGreaterThan(600)
  expect(delayMs).toBeLessThan(1700)

  const pending = (await readStates(page)).find((s) => s.state === 'resultsPending')
  expect(pending, '应记到 resultsPending').toBeDefined()
  expect(pending!.t, `resultsPending 出现的谱面时间应不早于故事板结束点，实测 ${pending!.t}`).toBeGreaterThanOrEqual(OUTRO_LATEST_MS - 100)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------
// UseSkinSprites
// ---------------------------------------------------------------------------------------------------------------------

const BOTH = { sbX: 70, sbY: 240, path: 'sb-both.png' }
const SKIN_ONLY = { sbX: 570, sbY: 240, path: 'sb-skinonly.png' }

function skinSpriteOsz(title: string, useSkinSprites: boolean): Buffer {
  const sprite = (path: string, x: number, y: number): string => `Sprite,Foreground,Centre,"${path}",${x},${y}\n F,0,0,${OUTRO_LATEST_MS},1,1\n S,0,0,${OUTRO_LATEST_MS},12`
  return buildOsz({
    title,
    useSkinSprites,
    // 显式的灰色背景：没有背景事件时解析器会拿第一个 Sprite 当背景，那会让绿图铺满全屏、读数分不出来。
    events: ['0,0,"bg.png",0,0', sprite(BOTH.path, BOTH.sbX, BOTH.sbY), sprite(SKIN_ONLY.path, SKIN_ONLY.sbX, SKIN_ONLY.sbY)].join('\n'),
    // 谱面文件夹里只有 `sb-both.png`（绿）。`sb-skinonly.png` 只在皮肤里。
    files: { [BOTH.path]: buildSolidColorPng(4, 4, [0, 255, 0, 255]), 'bg.png': buildSolidColorPng(8, 8, [128, 128, 128, 255]) },
  })
}

/** 玩家皮肤：`sb-both.png` 红、`sb-skinonly.png` 蓝。 */
function skinOsk(): Buffer {
  return Buffer.from(
    zipSync({
      'skin.ini': new TextEncoder().encode('[General]\nName: 37c Fixture Skin\nAuthor: 37c\n'),
      [BOTH.path]: buildSolidColorPng(4, 4, [255, 0, 0, 255]),
      [SKIN_ONLY.path]: buildSolidColorPng(4, 4, [0, 0, 255, 255]),
    }),
  )
}

async function importSkin(page: Page, osk: Buffer, options: { beatmapSkins: boolean }): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await importSkinFileInSettings(page, osk, 'fixture-37c.osk')
  const toggle = page.getByTestId('settings-beatmap-skins-toggle')
  if ((await toggle.isChecked()) !== options.beatmapSkins) await toggle.click()
  await expect(toggle).toBeChecked({ checked: options.beatmapSkins })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).toBeVisible()
}

async function startWithSkin(page: Page, osz: Buffer, options: { beatmapSkins: boolean }): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importSkin(page, skinOsk(), options)
  await importOszAndStart(page, osz, 'fixture-37c-skin.osz')
}

type Rgb = [number, number, number]

/** 三个通道里压倒性最大的那个（压暗 / 加法之后读数会变，主色相不变）。 */
function dominant([r, g, b]: Rgb): 'r' | 'g' | 'b' | 'none' {
  const max = Math.max(r, g, b)
  if (max < 40) return 'none'
  const others = [r, g, b].filter((v) => v !== max)
  if (others.some((v) => v > max * 0.4)) return 'none'
  return r === max ? 'r' : g === max ? 'g' : 'b'
}

async function sampledPaths(page: Page): Promise<string[]> {
  const s = await storyboardState(page)
  return (s?.underlay?.sprites ?? []).map((sp) => sp.path)
}

/** 读不到预期精灵时随断言信息一起带出的现场：谱面时间、play state、纹理计数、各层在场数。 */
async function diagnose(page: Page): Promise<string> {
  const s = await storyboardState(page)
  const t = await page.evaluate(() => (window as unknown as { __owCurrentTrackTimeMs?: () => number }).__owCurrentTrackTimeMs?.() ?? null)
  const playState = await page.getByTestId('gameplay').getAttribute('data-play-state').catch(() => null)
  return JSON.stringify({ trackTimeMs: t, playState, texture: s?.underlay?.texture, shown: s?.underlay?.shown, layers: s?.underlay?.layers.map((l) => [l.name, l.visible, l.entryCount, l.aliveCount]) })
}

/** 两个精灵都在场，路径带 `skin:` 前缀（走了皮肤）；等不到时把现场一起报出来。 */
async function expectSkinSprites(page: Page): Promise<void> {
  try {
    // 皮肤里的素材名不带扩展名（官方 `GetTexture(去掉扩展名的路径)`），所以缓存键是 `skin:sb-both` 而不是 `skin:sb-both.png`。
    const skinKey = (path: string): string => `skin:${path.replace(/\.[^./]+$/, '')}`
    await expect.poll(() => sampledPaths(page), { timeout: 10000 }).toEqual(expect.arrayContaining([skinKey(BOTH.path), skinKey(SKIN_ONLY.path)]))
  } catch (err) {
    throw new Error(`两个精灵都应在场且路径带 skin: 前缀。现场 ${await diagnose(page)}\n${(err as Error).message}`)
  }
}

async function pixelAt(page: Page, sbX: number, sbY: number): Promise<Rgb> {
  const stage = await stageBox(page)
  const at = sbToPage(stage, sbX, sbY)
  return probeRgb(page, at.x, at.y, 8)
}

test('UseSkinSprites 1：声明了且「谱面皮肤」关着时，故事板精灵取皮肤那份（谱面文件夹里同名的绿图被皮肤的红图盖过；文件夹里没有的图也从皮肤取）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithSkin(page, skinSpriteOsz('37c Skin Sprites On', true), { beatmapSkins: false })

  await expectSkinSprites(page)
  expect(await sampledPaths(page)).not.toContain(BOTH.path)
  expect(dominant(await pixelAt(page, BOTH.sbX, BOTH.sbY)), '皮肤的红图').toBe('r')
  expect(dominant(await pixelAt(page, SKIN_ONLY.sbX, SKIN_ONLY.sbY)), '只在皮肤里的蓝图').toBe('b')
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('UseSkinSprites 0（没声明）：同样的皮肤与谱面，精灵只取谱面文件夹里的文件；文件夹里没有的图不画', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithSkin(page, skinSpriteOsz('37c Skin Sprites Off', false), { beatmapSkins: false })

  await expect.poll(() => sampledPaths(page), { timeout: 10000, message: '文件夹里有的精灵应在场，路径不带 skin:' }).toContain(BOTH.path)
  expect(dominant(await pixelAt(page, BOTH.sbX, BOTH.sbY)), '谱面文件夹里的绿图').toBe('g')
  await expect.poll(async () => (await storyboardState(page))?.underlay?.texture.missing ?? 0, { timeout: 10000, message: '皮肤里的蓝图在文件夹里不存在，记为缺失' }).toBeGreaterThanOrEqual(1)
  const paths = await sampledPaths(page)
  expect(paths.some((p) => p.includes(SKIN_ONLY.path)), '文件夹里没有的图不画').toBe(false)
  expect(dominant(await pixelAt(page, SKIN_ONLY.sbX, SKIN_ONLY.sbY)), '该位置是背景，不是蓝图').not.toBe('b')
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('UseSkinSprites 1 且「谱面皮肤」开着（默认）：皮肤链先问谱面自带那一层，同名的取谱面文件夹里的绿图；只在玩家皮肤里的蓝图仍从玩家皮肤取', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithSkin(page, skinSpriteOsz('37c Skin Sprites Beatmap Layer', true), { beatmapSkins: true })

  await expectSkinSprites(page)
  expect(dominant(await pixelAt(page, BOTH.sbX, BOTH.sbY)), '谱面自带层在玩家皮肤之前：绿').toBe('g')
  expect(dominant(await pixelAt(page, SKIN_ONLY.sbX, SKIN_ONLY.sbY)), '谱面层没有，落到玩家皮肤：蓝').toBe('b')
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------
// D177：故事板采样在加载期解码
// ---------------------------------------------------------------------------------------------------------------------

const SAMPLE_MS = 1234
const SAMPLE_RATE = 8000

/** 单声道 16 位、8 kHz 的静音 WAV，字节数唯一（44 + 采样数 × 2），页面里据此认出这一次 `decodeAudioData`。 */
function silentWav(durationMs: number): Uint8Array {
  const dataBytes = Math.round((SAMPLE_RATE * durationMs) / 1000) * 2
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, dataBytes, true)
  return bytes
}

interface DecodeRecord {
  bytes: number
  startedAt: number
  doneAt: number | null
  failed: boolean
}
interface StartRecord {
  duration: number
  at: number
}

test('D177：开局 200 ms 处的故事板采样，其 decodeAudioData 在主音轨起播之前完成；之后触发时不再解码，并真的接上效果总线', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.addInitScript(() => {
    const w = window as unknown as { __37cDecodes: DecodeRecord[]; __37cStarts: StartRecord[] }
    w.__37cDecodes = []
    w.__37cStarts = []
    const proto = BaseAudioContext.prototype as unknown as { decodeAudioData: (this: BaseAudioContext, data: ArrayBuffer, ...rest: unknown[]) => Promise<AudioBuffer> }
    const originalDecode = proto.decodeAudioData
    proto.decodeAudioData = function patchedDecode(this: BaseAudioContext, data: ArrayBuffer, ...rest: unknown[]): Promise<AudioBuffer> {
      const record: DecodeRecord = { bytes: data.byteLength, startedAt: performance.now(), doneAt: null, failed: false }
      w.__37cDecodes.push(record)
      const promise = originalDecode.call(this, data, ...rest)
      promise.then(
        () => {
          record.doneAt = performance.now()
        },
        () => {
          record.failed = true
          record.doneAt = performance.now()
        },
      )
      return promise
    }
    const startProto = AudioBufferSourceNode.prototype as unknown as { start: (this: AudioBufferSourceNode, ...args: unknown[]) => void }
    const originalStart = startProto.start
    startProto.start = function patchedStart(this: AudioBufferSourceNode, ...args: unknown[]): void {
      w.__37cStarts.push({ duration: this.buffer?.duration ?? 0, at: performance.now() })
      return originalStart.apply(this, args)
    }
  })
  const sampleBytes = silentWav(SAMPLE_MS)
  await startOsz(
    page,
    buildOsz({
      title: '37c Sample Warm',
      events: '',
      osbEvents: 'Sample,200,Foreground,"sb-early.wav",80',
      files: { 'sb-early.wav': sampleBytes },
    }),
    'fixture-37c-sample.osz',
  )

  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __owStoryboardSampleConnectCount: () => number }).__owStoryboardSampleConnectCount()), {
      timeout: 10000,
      message: '采样触发后应接上效果总线（说明它真的响了，不只是预解码）',
    })
    .toBeGreaterThanOrEqual(1)

  const { decodes, starts } = await page.evaluate(() => {
    const w = window as unknown as { __37cDecodes: DecodeRecord[]; __37cStarts: StartRecord[] }
    return { decodes: w.__37cDecodes, starts: w.__37cStarts }
  })
  const sampleDecodes = decodes.filter((d) => d.bytes === sampleBytes.byteLength)
  expect(sampleDecodes.length, '同一个采样文件只解码一次（预解码进缓存，触发时命中缓存）').toBe(1)
  expect(sampleDecodes[0]!.failed).toBe(false)
  expect(sampleDecodes[0]!.doneAt, '采样的解码应已完成').not.toBeNull()
  // 主音轨是 12 秒的那一条；第一次起播就是 `clock.play()`。
  const mainStart = starts.find((s) => s.duration > 5)
  expect(mainStart, '应记到主音轨的 start()').toBeDefined()
  expect(
    sampleDecodes[0]!.doneAt!,
    `采样解码完成（${sampleDecodes[0]!.doneAt}）应早于主音轨起播（${mainStart!.at}）；懒解码时它要等到 200 ms 的触发之后`,
  ).toBeLessThanOrEqual(mainStart!.at)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------
// 108：精灵名撞上内置素材名
// ---------------------------------------------------------------------------------------------------------------------

// 内置默认皮肤的纹理是 SVG data URI（`src/skin/svg/primitives.ts`）。精灵名 `hitcircle` 谱面文件夹里没有，皮肤链链尾（内置层）答应提供 → 走 `skin:hitcircle`。
// 先红：纹理缓存按缓存键 `skin:hitcircle`（没有扩展名）猜 MIME，猜成 image/png，SVG 字节解码失败，精灵被记为缺失（`missing ≥ 1`）、该位置只有灰背景。
test('108 UseSkinSprites 1 + 内置皮肤：精灵名 hitcircle（内置层的 SVG）要画出来，不被当成缺失', async ({ page }) => {
  const errors = collectPageErrors(page)
  const at = { sbX: 320, sbY: 240 }
  const osz = buildOsz({
    title: '37c Skin Sprite Builtin Svg',
    useSkinSprites: true,
    events: ['0,0,"bg.png",0,0', `Sprite,Foreground,Centre,"hitcircle.png",${at.sbX},${at.sbY}\n F,0,0,${OUTRO_LATEST_MS},1,1\n S,0,0,${OUTRO_LATEST_MS},2`].join('\n'),
    files: { 'bg.png': buildSolidColorPng(8, 8, [128, 128, 128, 255]) },
  })
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, osz, 'fixture-37c-builtin-svg.osz')

  await expect.poll(() => sampledPaths(page), { timeout: 10000, message: '精灵在场，路径带 skin: 前缀（走了皮肤链）' }).toContain('skin:hitcircle')
  await expect
    .poll(async () => (await storyboardState(page))?.underlay?.texture.missing ?? -1, { timeout: 10000, message: 'hitcircle 的 SVG 要解码成功（missing = 0）' })
    .toBe(0)
  const texture = (await storyboardState(page))?.underlay?.texture
  expect(texture?.ready, `纹理就绪。现场 ${await diagnose(page)}`).toBeGreaterThanOrEqual(1)

  // 页面上有对应像素：精灵中心附近一排采样点里，至少有一处与远处的背景明显不同（内置 hitcircle 是偏暗的无彩色圈，画在被压暗的背景上，读数 9–19，背景 48；缺失时整排都等于背景，所以比相对差、不比绝对亮度）。
  const stage = await stageBox(page)
  const lum = async (dx: number): Promise<number> => {
    const p = sbToPage(stage, at.sbX + dx, at.sbY)
    const [r, g, b] = await probeRgb(page, p.x, p.y, 4)
    return (r + g + b) / 3
  }
  const readings: number[] = []
  for (const dx of [-60, -40, -20, 0, 20, 40, 60]) readings.push(await lum(dx))
  const background = await lum(-250)
  expect(Math.max(...readings.map((v) => Math.abs(v - background))), `精灵位置的亮度读数 ${readings.map((v) => v.toFixed(0)).join(',')}，远处背景 ${background.toFixed(0)}：精灵处应与背景明显不同`).toBeGreaterThan(10)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
