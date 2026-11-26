// 350：开局与结算挂载时，不该为了命中检测去读样式 / 布局的地方（红→绿）。票面：`.scratch/rebuild/issues/350-gameplay-start-results-forced-layout.md`。
//
// 1) 游玩中，整棵子树脱离文档流且不可点的层标 `data-hit-inert`（343 的标记）：失败层、休息段覆盖层（两个根）。挂上它们时 MutationObserver 回调不读样式。
// 2) 过渡屏放行后（`data-loader-phase="released"`，退场动画走 300 ms）：过渡屏根标 `data-hit-inert`，它的子树此刻都是 `pointer-events:none !important`。
// 3) 结算页挂载：准确率圈的画布不同步读 `clientWidth`（尺寸由 ResizeObserver 给），画布照常画出来。
//
// 读数是确定性的（计数），不比毫秒。帧时长的证据在 `tests/350-hitch-first-frame.spec.ts`。
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, useRealLoaderClock } from './helpers/navigation'
import { buildFountainOsz, startOszFromSongSelect } from './helpers/fountain05c'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, trace: 'off' })

/** 一张短的 osu! 图：一个音符放在 8 s（谱面 9 s），中途不判定、不掉血，结算在谱面结束时出现。 */
function shortOsuOsz(title: string, setId: number): Buffer {
  const osu = [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.wav',
    'Mode: 0',
    '',
    '[Metadata]',
    `Title:${title}`,
    `TitleUnicode:${title}`,
    'Artist:probe',
    'ArtistUnicode:probe',
    'Creator:probe',
    `Version:${title}`,
    'Tags:',
    'BeatmapID:0',
    `BeatmapSetID:${setId}`,
    '',
    '[Difficulty]',
    'HPDrainRate:0',
    'CircleSize:4',
    'OverallDifficulty:5',
    'ApproachRate:5',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[Events]',
    '',
    '[TimingPoints]',
    '0,500,4,1,1,100,1,0',
    '',
    '[HitObjects]',
    '256,192,8000,1,0,0:0:0:0:',
    '',
  ].join('\n')
  const uri = synthSoundDataUri({ durationMs: 9000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wav = Uint8Array.from(Buffer.from(uri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [`${title}.osu`]: new TextEncoder().encode(osu), 'audio.wav': wav }, { level: 0 }))
}

/** 在应用代码之前装上：数结算圈画布上的 `clientWidth` 读取。 */
async function installRingReadCounter(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __ow350: { ringClientWidthReads: number } }
    w.__ow350 = { ringClientWidthReads: 0 }
    const d = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')
    if (!d?.get) throw new Error('clientWidth 没有 getter')
    const get = d.get
    Object.defineProperty(Element.prototype, 'clientWidth', {
      configurable: true,
      get(this: Element) {
        if (this.getAttribute('data-testid') === 'results-accuracy-ring') w.__ow350.ringClientWidthReads++
        return get.call(this)
      },
    })
  })
}

test('350：过渡屏放行后的退场层标 data-hit-inert（子树此刻全部 pointer-events:none）；游玩中失败层与休息段覆盖层也标', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  useRealLoaderClock(page)
  await gotoSongSelect(page)
  const osz = buildFountainOsz({ title: '350-markers', circles: { x: 256, y: 192, times: [2000, 2600] } })
  await page.getByTestId('osz-file-input').setInputFiles({ name: '350-markers.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.getByTestId('start-difficulty').first().click()

  // 放行后的退场阶段：过渡屏根带 data-hit-inert，根自己脱离文档流、不可点；它的每个后代都 pointer-events:none。
  const handle = await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="player-loader"]')
      if (!(el instanceof HTMLElement) || el.getAttribute('data-loader-phase') !== 'released') return false
      const rs = getComputedStyle(el)
      const hittable = Array.from(el.querySelectorAll('*')).filter((d) => getComputedStyle(d).pointerEvents !== 'none').length
      return { marked: el.hasAttribute('data-hit-inert'), outOfFlow: rs.position === 'absolute' || rs.position === 'fixed', inert: rs.pointerEvents === 'none', hittable }
    },
    undefined,
    { timeout: 60000, polling: 'raf' },
  )
  const loader = (await handle.jsonValue()) as { marked: boolean; outOfFlow: boolean; inert: boolean; hittable: number }
  expect(loader.marked, '过渡屏放行后（released）根应标 data-hit-inert').toBe(true)
  expect(loader.outOfFlow && loader.inert, '标记的过渡屏根应脱离文档流、pointer-events:none').toBe(true)
  expect(loader.hittable, '标记的过渡屏根里不应有能被点到的后代').toBe(0)

  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 90000 })
  const layers = await page.evaluate(() =>
    ['hud-failing-layer', 'break-overlay', 'break-arrows-additive', 'hud-root'].map((id) => {
      const el = document.querySelector(`[data-testid="${id}"]`)
      return { id, present: el !== null, marked: el?.hasAttribute('data-hit-inert') ?? false }
    }),
  )
  for (const layer of layers) {
    expect(layer.present, `游玩中应有 ${layer.id}`).toBe(true)
    expect(layer.marked, `${layer.id} 应标 data-hit-inert（整棵子树脱离文档流且不可点）`).toBe(true)
  }
  expect(errors).toEqual([])
})

test('350：结算页准确率圈挂载时不同步读 clientWidth，画布照常画出来', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installRingReadCounter(page)
  await gotoSongSelect(page)
  await startOszFromSongSelect(page, shortOsuOsz('350-ring', 350901), '350-ring.osz')
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 120000 })
  await expect(page.getByTestId('results-accuracy-ring')).toBeVisible()
  await page.waitForFunction(
    () => {
      const c = document.querySelector('[data-testid="results-accuracy-ring"]')
      return c instanceof HTMLCanvasElement && c.width > 10 && c.height > 10
    },
    undefined,
    { timeout: 10000 },
  )
  const reads = await page.evaluate(() => (window as unknown as { __ow350: { ringClientWidthReads: number } }).__ow350.ringClientWidthReads)
  expect(reads, '结算圈画布上 clientWidth 的同步读取次数（挂载时应为 0）').toBe(0)
  expect(errors).toEqual([])
})
