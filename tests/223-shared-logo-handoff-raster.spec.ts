// 223：共享 logo 交接期间不逐帧写布局量、不逐帧重光栅。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：logo 是同一个 `OsuLogo`，交接只是它身上的变换——
//   `SongSelect.cs:768-793` `LogoArriving`：`logo.ScaleTo(logo_scale, 240, OutQuint)`，位置由页脚的 `LogoTrackingContainer` 400 ms OutQuint 跟踪；
//   `MainMenu.cs:278-297` 同理。变换不重建纹理，交接期间没有任何重排、重画。
//
// 本仓改前（219 的诊断，`close-2026-11-14/c-ssraster.md` §4）：`SharedLogo.svelte` 每帧把圆心、直径写成 `left / top / width / height`，
// 球、频谱环、冲击环、三角纹等十几个子层每帧按新尺寸重排、重画、重光栅（结算页回选歌页露面后 50–133 ms 长帧的来源）。
//
// 读法（DPR 2、1280×720）：从交接动作那一刻起 1 s（交接 240–400 ms 加余量），
//   - 布局：`.shared-logo` 与 `.menu-logo-wrap` 的内联样式（`left / top / width / height`）在多少帧里变了；球的布局尺寸变了多少次（`ResizeObserver`）；
//   - 光栅：trace 的 `RasterTask` 按 cc 层归到共享 logo 子树（层的 `backendNodeId` 在窗口前后经 `LayerTree` 域取得），数有光栅的帧（按 `FireAnimationFrame` 分帧）。
//   频谱环冻住（`__owVisualiserFreeze`）：它的振幅本来就逐帧变、逐帧重画（官方也每帧画），与交接无关，冻住后只剩几何带来的重画。
//   次数与机器快慢无关；帧间隔只记注解。改前每帧都写、都光栅（约 20 帧）；改后只在动画起止各一次（把布局基准换到静止值）。
import { test, expect, type Page, type Browser, type CDPSession } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { unzipSync, zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz, playSliderRound, TITLE, VERSION } from './helpers/results46'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { buildPng } from './helpers/pngTools'
import { readLogoFrame, waitForLogoSettled } from './helpers/sharedLogo05e'

test.setTimeout(240_000)
test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 })

/** 判据：交接窗口里允许的「写了布局量的帧」与「logo 子树有光栅的帧」。改后是起止两次换基准（见 `SharedLogo.svelte` 的 223 注释），留一帧余量。 */
const MAX_LAYOUT_FRAMES = 3
const MAX_RASTER_FRAMES = 4

const TRACE_CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink.user_timing']

type Ev = { name: string; ph: string; ts: number; dur?: number; cat?: string; pid: number; tid: number; args?: Record<string, unknown> }

/** 共享 logo 子树里所有节点的 backend node id（含 `.shared-logo` 自己）与简短标签。 */
async function logoNodes(cdp: CDPSession): Promise<Map<number, string>> {
  type N = { backendNodeId: number; nodeName: string; localName?: string; attributes?: string[]; children?: N[] }
  const { root } = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as { root: N }
  const out = new Map<number, string>()
  const walk = (n: N, inside: boolean): void => {
    const attrs = new Map<string, string>()
    for (let i = 0; i + 1 < (n.attributes?.length ?? 0); i += 2) attrs.set(n.attributes![i]!, n.attributes![i + 1]!)
    const here = inside || attrs.get('data-testid') === 'shared-logo'
    if (here) {
      const cls = (attrs.get('class') ?? '').split(/\s+/).filter((c) => c && !c.startsWith('svelte-')).slice(0, 2).join('.')
      out.set(n.backendNodeId, `${n.localName || n.nodeName}${cls ? `.${cls}` : ''}`)
    }
    for (const c of n.children ?? []) walk(c, here)
  }
  walk(root, false)
  return out
}

interface LayoutProbe {
  /** 内联样式变了的帧数（`.shared-logo`、`.menu-logo-wrap` 任一）。 */
  styleFrames: number
  /** 球的布局尺寸变了的次数（`ResizeObserver` 回调里尺寸与上次不同）。 */
  ballResizes: number
  frames: number
}

/** 页内探针：每个 rAF 读两处内联样式（只读属性字符串，不强制排版），`ResizeObserver` 看球的布局尺寸。 */
async function armLayoutProbe(page: Page, durationMs: number): Promise<void> {
  await page.evaluate((ms) => {
    const logo = document.querySelector<HTMLElement>('[data-testid="shared-logo"]')!
    const wrap = logo.querySelector<HTMLElement>('.menu-logo-wrap')!
    const ball = logo.querySelector<HTMLElement>('[data-testid="menu-logo-ball"]')!
    const d = { styleFrames: 0, ballResizes: 0, frames: 0, done: false }
    ;(window as unknown as { __p223: typeof d }).__p223 = d
    let last = `${logo.getAttribute('style')}|${wrap.getAttribute('style')}`
    let size = ''
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const s = `${e.contentRect.width.toFixed(2)}x${e.contentRect.height.toFixed(2)}`
        if (size !== '' && s !== size) d.ballResizes += 1
        size = s
      }
    })
    ro.observe(ball)
    const t0 = performance.now()
    const tick = (): void => {
      const now = `${logo.getAttribute('style')}|${wrap.getAttribute('style')}`
      if (now !== last) d.styleFrames += 1
      last = now
      d.frames += 1
      if (performance.now() - t0 < ms) requestAnimationFrame(tick)
      else {
        ro.disconnect()
        d.done = true
      }
    }
    requestAnimationFrame(tick)
  }, durationMs)
}

async function readLayoutProbe(page: Page): Promise<LayoutProbe> {
  await expect.poll(() => page.evaluate(() => (window as unknown as { __p223: { done: boolean } }).__p223.done), { timeout: 10_000 }).toBe(true)
  return page.evaluate(() => {
    const d = (window as unknown as { __p223: LayoutProbe }).__p223
    return { styleFrames: d.styleFrames, ballResizes: d.ballResizes, frames: d.frames }
  })
}

interface RasterReading {
  /** 有 logo 光栅的帧数（帧按渲染进程的 `FireAnimationFrame` 切）。 */
  rasterFrames: number
  rasterTasks: number
  rasterMs: number
  /** 窗口里的帧数。 */
  frames: number
  /** 按层：标签 → 任务数（注解用）。 */
  byLayer: Record<string, number>
  /** logo 子树里的 `Paint`（注解用）。 */
  paints: number
}

/** 录 trace 跑 `body`，从 `mark` 起 `windowMs` 内归因 logo 子树的光栅。 */
async function traceLogoRaster<T>(page: Page, browser: Browser, name: string, windowMs: number, body: () => Promise<T>): Promise<{ raster: RasterReading; value: T }> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  const nodes = await logoNodes(cdp)
  const layerNode = new Map<string, number>()
  cdp.on('LayerTree.layerTreeDidChange', (e: { layers?: Array<{ layerId: string; backendNodeId?: number }> }) => {
    for (const l of e.layers ?? []) if (l.backendNodeId) layerNode.set(String(l.layerId), l.backendNodeId)
  })
  // 层与节点的对应只在窗口前后各取一次：`LayerTree` 开着时每次提交都把整棵层树发给客户端，帧率掉到 10 fps 上下（远端实测），窗口里的读数就不是常态了。
  // cc 层的 id 跟着元素走，交接前后是同一批层。
  const snapshotLayers = async (): Promise<void> => {
    await cdp.send('LayerTree.enable')
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
    await cdp.send('LayerTree.disable').catch(() => {})
  }
  await snapshotLayers()
  const dir = test.info().outputPath('trace')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${name}.json`)
  await browser.startTracing(page, { path: file, categories: TRACE_CATEGORIES })
  const value = await body()
  await browser.stopTracing()
  await snapshotLayers()
  // 交接途中新建的节点（不该有，防万一）也算进来。
  for (const [k, v] of await logoNodes(cdp)) nodes.set(k, v)
  await cdp.detach().catch(() => {})
  const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { traceEvents?: Ev[] } | Ev[]
  fs.rmSync(file, { force: true })
  const events = Array.isArray(j) ? j : (j.traceEvents ?? [])
  const mark = events.find((e) => e.name === 'ow-223-action' && (e.cat ?? '').includes('blink.user_timing'))
  if (!mark) throw new Error('trace 里没有 ow-223-action 标记')
  const lo = mark.ts
  const hi = mark.ts + windowMs * 1000
  const pid = mark.pid
  const fa = events.filter((e) => e.name === 'FireAnimationFrame' && e.pid === pid && e.ph === 'X' && e.ts >= lo - 20_000 && e.ts <= hi).map((e) => e.ts).sort((a, b) => a - b)
  const frames: number[] = []
  for (const x of fa) if (!frames.length || x - frames[frames.length - 1]! > 6000) frames.push(x)
  const isLogoLayer = (id: string): boolean => {
    const n = layerNode.get(id)
    return n !== undefined && nodes.has(n)
  }
  const tasks = events.filter((e) => e.name === 'RasterTask' && e.pid === pid && e.ph === 'X' && e.ts >= lo && e.ts <= hi)
  const logoRaster = tasks.filter((r) => isLogoLayer(String((r.args as { tileData?: { layerId?: unknown } } | undefined)?.tileData?.layerId ?? '')))
  const byLayer: Record<string, number> = {}
  const hit = new Set<number>()
  for (const r of logoRaster) {
    const id = String((r.args as { tileData?: { layerId?: unknown } }).tileData!.layerId)
    const label = `${id}:${nodes.get(layerNode.get(id)!) ?? '?'}`
    byLayer[label] = (byLayer[label] ?? 0) + 1
    let k = 0
    while (k + 1 < frames.length && frames[k + 1]! <= r.ts) k++
    hit.add(k)
  }
  const nodeOf = (e: Ev): number => Number((e.args as { data?: { nodeId?: number } } | undefined)?.data?.nodeId ?? 0)
  const paints = events.filter((e) => e.name === 'Paint' && e.pid === pid && e.ts >= lo && e.ts <= hi && nodes.has(nodeOf(e))).length
  const raster = {
    rasterFrames: hit.size,
    rasterTasks: logoRaster.length,
    rasterMs: Math.round((logoRaster.reduce((s, e) => s + (e.dur ?? 0), 0) / 1000) * 10) / 10,
    frames: frames.length,
    byLayer,
    paints,
  }
  return { raster, value }
}

async function markAction(page: Page): Promise<void> {
  await page.evaluate(() => performance.mark('ow-223-action'))
}

async function freezeVisualiser(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owVisualiserFreeze?: () => void }).__owVisualiserFreeze?.())
}

function report(label: string, layout: LayoutProbe, raster: RasterReading): void {
  test.info().annotations.push({ type: `223-${label}`, description: JSON.stringify({ layout, raster }) })
  expect(layout.frames, `${label}：探针帧数太少，窗口没读到`).toBeGreaterThan(10)
  expect(raster.frames, `${label}：trace 里窗口的帧数太少`).toBeGreaterThan(10)
  expect(layout.styleFrames, `${label}：交接窗口里写了布局量（left / top / width / height）的帧至多 ${MAX_LAYOUT_FRAMES} 个：${JSON.stringify(layout)}`).toBeLessThanOrEqual(MAX_LAYOUT_FRAMES)
  expect(layout.ballResizes, `${label}：交接窗口里球的布局尺寸至多变 ${MAX_LAYOUT_FRAMES} 次：${JSON.stringify(layout)}`).toBeLessThanOrEqual(MAX_LAYOUT_FRAMES)
  expect(raster.rasterFrames, `${label}：交接窗口里 logo 子树有光栅的帧至多 ${MAX_RASTER_FRAMES} 个：${JSON.stringify(raster)}`).toBeLessThanOrEqual(MAX_RASTER_FRAMES)
}

const WINDOW_MS = 1000

test('主菜单 → 选歌页：交接期间 logo 不逐帧写布局量、不逐帧重光栅（DPR 2）', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
  await page.mouse.move(5, 5)
  await expect.poll(async () => (await readLogoFrame(page)).alpha, { timeout: 5_000 }).toBeGreaterThan(0.999)
  await page.getByTestId('menu-logo').click()
  await expect.poll(async () => (await readLogoFrame(page)).scale, { timeout: 5_000 }).toBeCloseTo(0.5, 3)
  await page.mouse.move(5, 5)
  await waitForLogoSettled(page)
  await freezeVisualiser(page)
  await page.waitForTimeout(500)
  const { raster, value: layout } = await traceLogoRaster(page, browser, 'menu-select', WINDOW_MS, async () => {
    await armLayoutProbe(page, WINDOW_MS)
    await markAction(page)
    await page.getByTestId('menu-button-play').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    const probe = await readLayoutProbe(page)
    await page.waitForTimeout(200)
    return probe
  })
  expect((await readLogoFrame(page)).scale, '交接走完，logo 停在选歌页的缩放').toBeCloseTo(0.4, 3)
  report('menu-select', layout, raster)
  expect(errors).toEqual([])
})

/** 带一张 1366×768 背景图的结算页谱面（同 204）。 */
function resultsOszWithBackground(setId: number): Buffer {
  let s = 204
  const bg = buildPng(1366, 768, (x, y) => {
    s = (s * 1664525 + 1013904223) >>> 0
    const n = (s / 4294967296) * 60
    return [Math.min(255, (x / 1366) * 180 + n) | 0, Math.min(255, (y / 768) * 160 + n) | 0, Math.min(255, 90 + n) | 0, 255]
  })
  const files = unzipSync(new Uint8Array(buildOsz(setId)))
  const name = Object.keys(files).find((n) => n.endsWith('.osu'))!
  files[name] = new TextEncoder().encode(new TextDecoder().decode(files[name]).replace('[TimingPoints]', '[Events]\n0,0,"bg.png",0,0\n\n[TimingPoints]'))
  files['bg.png'] = new Uint8Array(bg)
  return Buffer.from(zipSync(files))
}

async function toResults(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await difficultyRow(page, VERSION).getByTestId('start-difficulty').click()
  await parkPointerOffLoaderColumn(page)
  await playSliderRound(page, 'tickMiss')
  await expect(page.getByTestId('results')).toBeVisible()
  await page.mouse.move(4, 4)
  await page.waitForTimeout(2500)
}

test('结算页 → 选歌页：交接期间 logo 不逐帧写布局量、不逐帧重光栅（DPR 2，暖档）', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([{ name: '223-main.osz', mimeType: 'application/octet-stream', buffer: resultsOszWithBackground(922399) }])
  await expect(page.getByTestId('search-input')).toBeEnabled({ timeout: 20_000 })
  await selectDifficulty(page, { set: TITLE, version: VERSION })
  await expect(difficultyRow(page, VERSION).getByTestId('start-difficulty')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  // 冷档先走一遍（首次着色器编译，142），量第二遍。
  await toResults(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).not.toHaveClass(/is-exiting/, { timeout: 10_000 })
  await waitForLogoSettled(page)
  await page.waitForTimeout(600)
  await toResults(page)
  await freezeVisualiser(page)
  const { raster, value: layout } = await traceLogoRaster(page, browser, 'results-select', WINDOW_MS, async () => {
    await armLayoutProbe(page, WINDOW_MS)
    await markAction(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('song-select')).not.toHaveClass(/is-exiting/, { timeout: 10_000 })
    const probe = await readLayoutProbe(page)
    await page.waitForTimeout(200)
    return probe
  })
  expect((await readLogoFrame(page)).scale, '交接走完，logo 停在选歌页的缩放').toBeCloseTo(0.4, 3)
  report('results-select', layout, raster)
  expect(errors).toEqual([])
})
