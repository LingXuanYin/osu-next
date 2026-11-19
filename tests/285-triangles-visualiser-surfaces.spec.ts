// 285：三角纹与 logo 频谱环各是一个绘制面（官方 `TrianglesV2` / `Triangles` 的 `TrianglesDrawNode` 一个 drawable 批量画完全部三角形，
// `osu.Game/Graphics/Backgrounds/TrianglesV2.cs`、`OsuLogo.cs:193-202`；`LogoVisualisation.cs` 一个 drawable，每帧只更新顶点）。
//
// 来历：263（`close-2026-11-14/c-perf2.md`）在 DPR 1.5 的选歌页读到难度面板三角纹逐个三角形一个合成层（37–128 个），藏掉后每帧 render pass 37 → 23、
// 远端合成线程忙时约降四成；277（`c-perfdiag.md`）读到 logo 三角纹 24 条 CSS 动画每帧在主线程记样式失效；频谱环的 SVG 每帧重画，2 s 里占主线程 100–145 ms。
//
// 两条判据（读数与取值依据见 `close-2026-11-14/c-tri.md` 的 285 一节）：
//   A. 选歌页静置（合成重库，DPR 1.5）：落在三角纹层（`[data-triangles]` 及其子树）上的合成层数不超过三角纹层的个数，即每个三角纹实例至多一个绘制面。
//      层树用 CDP `LayerTree`（与 263 诊断同一读法），层按 `backendNodeId` 归到元素，再看元素在不在某个三角纹层里。
//   B. 主菜单（宽带噪声曲目在播，频谱环在动）：环每帧更新数据时不碰 DOM。主判据是结构性的计数：环在动的 2 s 里，trace 的失效追踪
//      （`disabled-by-default-devtools.timeline.invalidationTracking`）落在频谱环子树（`.logo-visualiser` 及其后代）上的样式 / 布局失效记录数，
//      记录按 `nodeId`（backend node id）经 CDP 归到元素（177 / 284 同一读法）。不算根元素上原因为「Inline CSS style declaration was mutated」的那一类：
//      那是 `MenuLogo` 逐帧写的 transform / 不透明度（节拍缩放、kiai 脉冲），改前改后都有，冻住环时照样有（本机改前改后各 63–65 / 2 s）。
//      改前（每帧重建 5 条 `path` 的 `d`）每帧 5 条 `Attribute` 样式失效 + 5 条 `SVG resource invalidated` 布局失效（本机 650 / 2 s），改后为 0。
//      毫秒数留作宽上限：同一段 trace 里先量 3 个 2 s 窗口（环在动），再冻住环（`__owVisualiserFreeze`）量 3 个；渲染主线程顶层任务忙时的中位数之差
//      是环的份额（两组中位数相减本身抖约 ±50 ms，所以只兜底）。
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
 * B 主判据：环在动的 2 s 里，频谱环子树上的样式 / 布局失效记录数上限（不含根元素上 `MenuLogo` 写行内样式的那一类，见文件头）。
 * 改前本机 650（5 条路径 × 2 类 × 每帧），改后 0；留 10 给偶发的尺寸变化（画布换 backing store 时写 `width` / `height` 属性）。
 */
const MAX_VISUALISER_INVALIDATIONS_PER_2S = 10
/**
 * B 宽上限：频谱环在主线程上的份额（ms / 2 s，含冻住时一并停掉的分析器读数与振幅处理），只兜底。读数与本 spec 同一套 trace 分类（含失效追踪）：
 * 改前（每帧重建 SVG）远端 ×3 读 440 / 406 / 352，改后（画布描中线）远端读 25–184（两组中位数相减，抖得大）；取改前最小读数的七成（352 × 0.7 ≈ 240）。
 */
const MAX_VISUALISER_MAIN_MS_PER_2S = 240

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
  args?: { data?: { nodeId?: number; reason?: string } }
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

test('B：主菜单频谱环在动的 2 s 里，环的子树上没有逐帧的样式 / 布局失效；主线程份额有宽上限（LogoVisualisation.cs 一个 drawable，每帧只更新顶点）', async ({ page, browser }) => {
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

  const { windows, invalidations } = await traceWindows(browser, page)
  const live = windows.filter((w) => w.kind === 'live').map((w) => w.busy)
  const frozen = windows.filter((w) => w.kind === 'frozen').map((w) => w.busy)
  const share = median(live) - median(frozen)
  test.info().annotations.push({ type: '285:visualiser', description: JSON.stringify({ invalidations, live, frozen, share: +share.toFixed(1) }) })
  expect(live.length, '量到 3 个「环在动」窗口').toBe(3)
  expect(invalidations.rootInlineStyle, '读数自检：根元素上 MenuLogo 的行内样式写入读得到（失效追踪与节点归因在工作）').toBeGreaterThan(0)
  expect(invalidations.counted, `环在动的 2 s 里频谱环子树上的样式 / 布局失效 ${invalidations.counted} 条（${invalidations.nodes} 个元素；${JSON.stringify(invalidations.groups)}）`).toBeLessThanOrEqual(MAX_VISUALISER_INVALIDATIONS_PER_2S)
  expect(share, `频谱环占主线程 ${share.toFixed(1)} ms / 2 s（在动 ${live.map((x) => x.toFixed(0)).join('/')}，冻住 ${frozen.map((x) => x.toFixed(0)).join('/')}）`).toBeLessThanOrEqual(MAX_VISUALISER_MAIN_MS_PER_2S)
  expect(errors).toEqual([])
})

const INVALIDATION_EVENTS = new Set(['StyleRecalcInvalidationTracking', 'StyleInvalidatorInvalidationTracking', 'LayoutInvalidationTracking'])
const INLINE_STYLE_REASON = 'Inline CSS style declaration was mutated'

interface VisualiserInvalidations {
  /** 计入判据的记录数。 */
  counted: number
  /** 计入判据的记录落在几个元素上。 */
  nodes: number
  /** 根元素上的行内样式写入（`MenuLogo`，不计入）。 */
  rootInlineStyle: number
  /** 计入的记录按「事件 | 元素 | 原因」分组。 */
  groups: Record<string, number>
}

/** 第一个「环在动」窗口里落在频谱环子树上的失效记录（读法见文件头 B）。 */
async function visualiserInvalidations(page: Page, events: readonly TraceEvent[], from: number, to: number): Promise<VisualiserInvalidations> {
  const inv = events.filter((e) => INVALIDATION_EVENTS.has(e.name) && e.ts >= from && e.ts < to && (e.args?.data?.nodeId ?? 0) > 0)
  const where = new Map<number, string>()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.getDocument', { depth: 0 })
  for (const id of new Set(inv.map((e) => e.args!.data!.nodeId!))) {
    try {
      const { object } = (await cdp.send('DOM.resolveNode', { backendNodeId: id })) as { object: { objectId?: string } }
      if (!object.objectId) continue
      const r = (await cdp.send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        returnByValue: true,
        functionDeclaration: `function () {
          const el = this.nodeType === 1 ? this : this.parentElement
          const root = el && el.closest('.logo-visualiser')
          if (!root) return null
          return (root === el ? 'root ' : '') + el.localName + '.' + (el.getAttribute('class') || '').split(/\\s+/)[0]
        }`,
      })) as { result: { value: string | null } }
      if (r.result.value) where.set(id, r.result.value)
    } catch {
      // 节点已经不在（被替换掉的旧节点）：不在环的子树里
    }
  }
  await cdp.detach()
  const out: VisualiserInvalidations = { counted: 0, nodes: 0, rootInlineStyle: 0, groups: {} }
  const nodes = new Set<number>()
  for (const e of inv) {
    const id = e.args!.data!.nodeId!
    const w = where.get(id)
    if (!w) continue
    const reason = e.args?.data?.reason ?? '?'
    if (w.startsWith('root ') && reason === INLINE_STYLE_REASON) {
      out.rootInlineStyle++
      continue
    }
    out.counted++
    nodes.add(id)
    const k = `${e.name} | ${w} | ${reason}`
    out.groups[k] = (out.groups[k] ?? 0) + 1
  }
  out.nodes = nodes.size
  return out
}

async function traceWindows(browser: Browser, page: Page): Promise<{ windows: Array<{ kind: 'live' | 'frozen'; busy: number }>; invalidations: VisualiserInvalidations }> {
  await browser.startTracing(page, { categories: ['toplevel', 'devtools.timeline', 'blink.user_timing', 'disabled-by-default-devtools.timeline.invalidationTracking'] })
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
  const windows = plan.map(({ kind, name }) => {
    const a = marks.get(`${name}-a`)
    const b = marks.get(`${name}-b`)
    if (!a || !b) throw new Error(`trace 里没有标记 ${name}`)
    return { kind, busy: busyMs(events, a.pid, a.tid, a.ts, b.ts) }
  })
  const first = { a: marks.get('ow285-live-0-a')!, b: marks.get('ow285-live-0-b')! }
  return { windows, invalidations: await visualiserInvalidations(page, events, first.a.ts, first.b.ts) }
}
