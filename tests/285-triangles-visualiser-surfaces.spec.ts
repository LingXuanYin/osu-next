// 285：三角纹与 logo 频谱环各是一个绘制面（官方 `TrianglesV2` / `Triangles` 的 `TrianglesDrawNode` 一个 drawable 批量画完全部三角形，
// `osu.Game/Graphics/Backgrounds/TrianglesV2.cs`、`OsuLogo.cs:193-202`；`LogoVisualisation.cs` 一个 drawable，每帧只更新顶点）。
//
// 来历：263（`close-2026-11-14/c-perf2.md`）在 DPR 1.5 的选歌页读到难度面板三角纹逐个三角形一个合成层（37–128 个），藏掉后每帧 render pass 37 → 23、
// 远端合成线程忙时约降四成；277（`c-perfdiag.md`）读到 logo 三角纹 24 条 CSS 动画每帧在主线程记样式失效；频谱环的 SVG 每帧重画，2 s 里占主线程 100–145 ms。
//
// 两条判据（读数与取值依据见 `close-2026-11-14/c-tri.md` 的 285 一节）：
//   A. 选歌页静置（合成重库，DPR 1.5）：落在三角纹层（`[data-triangles]` 及其子树）上的合成层数不超过三角纹层的个数，即每个三角纹实例至多一个绘制面。
//      层树用 CDP `LayerTree`（与 263 诊断同一读法），层按 `backendNodeId` 归到元素，再看元素在不在某个三角纹层里。
//   B. 主菜单（宽带噪声曲目在播，频谱环在动）：频谱环在主线程上的耗时。同一页面、同一段 trace 里先量 3 个 2 s 窗口（环在动），再冻住环（`__owVisualiserFreeze`）
//      量 3 个 2 s 窗口；渲染主线程顶层任务忙时的中位数之差就是环的份额（只比同一负载下的两组，环以外的工作两组相同）。
// Playwright 的 trace 关掉（量的是主线程忙时）。
import { test, expect, type Browser, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { SETS, heavyLibrary } from './helpers/heavyLibrary263'
import { buildMenuTestOsu, buildMenuTestOsz, broadbandNoiseWav } from './helpers/menu05b'
import { clickUnlessSelected } from './helpers/songSelect43o'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, trace: 'off' })

/** A：每个三角纹实例至多一个合成层（改前每个三角形一个变换动画层，见文件头）。 */
const MAX_LAYERS_PER_TRIANGLES = 1
/**
 * B：频谱环在主线程上的份额上限（ms / 2 s，含冻住时一并停掉的分析器读数与振幅处理）。取值见 `c-tri.md` 285 一节：
 * 改前（每帧重建 SVG）远端 ×3 读 337 / 307 / 301；改后（画布描中线）远端 ×3 读 47 / 49 / 28，冻住组自身的中位数在 ±50 上下抖。
 * 上限取改前最小读数的四成（301 × 0.4 ≈ 120）：离改后最大读数还有 70 的余量（大于抖动），换回每帧重建 SVG 或逐帧填充四边形（中间版本远端 149–190）都会红。
 */
const MAX_VISUALISER_MAIN_MS_PER_2S = 120

interface CdpLayer {
  layerId: string
  backendNodeId?: number
  width: number
  height: number
  drawsContent: boolean
  paintCount: number
}

test('A：选歌页静置时，三角纹的合成层数不超过三角纹实例数（每个实例一个绘制面，TrianglesV2.cs / OsuLogo.cs:193-202）', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(heavyLibrary())
  await expect(page.getByTestId('beatmap-set').first()).toBeVisible({ timeout: 120_000 })
  await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 60_000 }).toBe(SETS.length)
  await expect.poll(async () => page.locator('[data-testid="beatmap-row"] [data-triangles]').count(), { timeout: 30_000 }).toBeGreaterThan(0)
  await page.waitForTimeout(5_000)
  await page.mouse.move(5, 5)
  await page.waitForTimeout(800)

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  await cdp.send('DOM.getDocument', { depth: -1 })
  let layers: CdpLayer[] = []
  cdp.on('LayerTree.layerTreeDidChange', (e: { layers?: CdpLayer[] }) => {
    if (e.layers) layers = e.layers
  })
  await cdp.send('LayerTree.enable')
  await page.waitForTimeout(800)
  await cdp.send('LayerTree.disable')

  const instances = await page.locator('[data-triangles]').count()
  let triLayers = 0
  const triNodes = new Map<string, number>()
  for (const l of layers) {
    if (!l.backendNodeId) continue
    let owner: string | null = null
    try {
      const { object } = (await cdp.send('DOM.resolveNode', { backendNodeId: l.backendNodeId })) as { object: { objectId?: string } }
      if (!object.objectId) continue
      const r = (await cdp.send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        returnByValue: true,
        functionDeclaration: `function () {
          const el = this.nodeType === 1 ? this : this.parentElement
          if (!el || !el.closest('[data-triangles]')) return null
          return el.localName + (typeof el.className === 'string' && el.className ? '.' + el.className.split(/\\s+/)[0] : (el.className && el.className.baseVal ? '.' + el.className.baseVal.split(/\\s+/)[0] : ''))
        }`,
      })) as { result: { value: string | null } }
      owner = r.result.value
    } catch {
      // 层对应的节点已经不在
    }
    if (owner === null) continue
    triLayers++
    triNodes.set(owner, (triNodes.get(owner) ?? 0) + 1)
  }
  await cdp.detach()
  test.info().annotations.push({
    type: '285:layers',
    description: JSON.stringify({ total: layers.length, drawing: layers.filter((l) => l.drawsContent).length, instances, triLayers, triNodes: Object.fromEntries(triNodes) }),
  })
  expect(instances, '页面上有三角纹层（难度面板与 logo）').toBeGreaterThan(1)
  expect(triLayers, `三角纹的合成层 ${triLayers} 个（${JSON.stringify(Object.fromEntries(triNodes))}），实例 ${instances} 个`).toBeLessThanOrEqual(instances * MAX_LAYERS_PER_TRIANGLES)
  expect(errors).toEqual([])
})

interface TraceEvent {
  name: string
  cat: string
  ph: string
  ts: number
  dur?: number
  pid: number
  tid: number
}

/** 渲染主线程顶层任务在 [from, to)（µs）里的忙时（ms）：`ThreadControllerImpl::RunTask` 剪到窗口内求和。 */
function busyMs(events: readonly TraceEvent[], pid: number, tid: number, from: number, to: number): number {
  let sum = 0
  for (const e of events) {
    if (e.pid !== pid || e.tid !== tid || e.ph !== 'X' || e.name !== 'ThreadControllerImpl::RunTask' || e.dur === undefined) continue
    const a = Math.max(from, e.ts)
    const b = Math.min(to, e.ts + e.dur)
    if (b > a) sum += b - a
  }
  return sum / 1000
}

async function mark(page: Page, name: string): Promise<void> {
  await page.evaluate((n) => performance.mark(n), name)
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]!
}

test('B：主菜单 2 s 内频谱环占主线程的时间有上限（LogoVisualisation.cs 一个 drawable，每帧只更新顶点）', async ({ page, browser }) => {
  test.setTimeout(150_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const osz = buildMenuTestOsz({ 'fixture.osu': buildMenuTestOsu({ setId: 2850001, version: 'Noise', previewTimeMs: 500, lastObjectTimeMs: 40_000 }) }, broadbandNoiseWav(45))
  await page.getByTestId('osz-file-input').setInputFiles({ name: '285-noise.osz', mimeType: 'application/octet-stream', buffer: osz })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  // 主菜单出现后 2–5 s 是抽屉预编副本（`c-perfdiag.md` 277 节），避开。
  await page.waitForTimeout(7_000)
  await page.mouse.move(5, 5)
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __owVisualiserFreeze?: unknown }).__owVisualiserFreeze), { timeout: 5_000 }).toBe('function')

  const windows = await traceWindows(browser, page)
  const live = windows.filter((w) => w.kind === 'live').map((w) => w.busy)
  const frozen = windows.filter((w) => w.kind === 'frozen').map((w) => w.busy)
  const share = median(live) - median(frozen)
  test.info().annotations.push({ type: '285:visualiser', description: JSON.stringify({ live, frozen, share: +share.toFixed(1) }) })
  expect(live.length, '量到 3 个「环在动」窗口').toBe(3)
  expect(share, `频谱环占主线程 ${share.toFixed(1)} ms / 2 s（在动 ${live.map((x) => x.toFixed(0)).join('/')}，冻住 ${frozen.map((x) => x.toFixed(0)).join('/')}）`).toBeLessThanOrEqual(MAX_VISUALISER_MAIN_MS_PER_2S)
  expect(errors).toEqual([])
})

async function traceWindows(browser: Browser, page: Page): Promise<Array<{ kind: 'live' | 'frozen'; busy: number }>> {
  await browser.startTracing(page, { categories: ['toplevel', 'devtools.timeline', 'blink.user_timing'] })
  const plan: Array<{ kind: 'live' | 'frozen'; name: string }> = []
  for (let k = 0; k < 3; k++) {
    const name = `ow285-live-${k}`
    await mark(page, `${name}-a`)
    await page.waitForTimeout(2_000)
    await mark(page, `${name}-b`)
    plan.push({ kind: 'live', name })
  }
  await page.evaluate(() => (window as unknown as { __owVisualiserFreeze: () => void }).__owVisualiserFreeze())
  await page.waitForTimeout(300)
  for (let k = 0; k < 3; k++) {
    const name = `ow285-frozen-${k}`
    await mark(page, `${name}-a`)
    await page.waitForTimeout(2_000)
    await mark(page, `${name}-b`)
    plan.push({ kind: 'frozen', name })
  }
  const buf = await browser.stopTracing()
  const raw = JSON.parse(buf.toString('utf8')) as { traceEvents?: TraceEvent[] } | TraceEvent[]
  const events = Array.isArray(raw) ? raw : (raw.traceEvents ?? [])
  const marks = new Map<string, TraceEvent>()
  for (const e of events) if (e.cat.includes('blink.user_timing') && e.name.startsWith('ow285-')) marks.set(e.name, e)
  return plan.map(({ kind, name }) => {
    const a = marks.get(`${name}-a`)
    const b = marks.get(`${name}-b`)
    if (!a || !b) throw new Error(`trace 里没有标记 ${name}`)
    return { kind, busy: busyMs(events, a.pid, a.tid, a.ts, b.ts) }
  })
}
