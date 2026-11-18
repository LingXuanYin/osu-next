// 224：暂停「退出」后，暂停菜单淡出期间的光栅，以及菜单内容在屏上的位置。
// 票面：`.scratch/rebuild/issues/224-gameplay-menu-exit-relayout.md`；来历见 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ssraster.md`（219）与 `c-gmexit.md`。
//
// 现象：点「退出」回选歌页，游玩屏要等菜单淡出（200 ms）走完才卸载；这 200 ms 里工具栏正从收起滑入，屏幕舞台（`App.svelte` 的 `.screen-fit`，131）逐帧改缩放与排版盒宽，
// 菜单（`GameplayMenu.svelte` 的 `.game-menu`）铺满舞台：排版盒宽一变，整层重新排版、重新光栅；缩放一变，光栅比例变，整层又要重新光栅（标题、三角纹按钮、信息文字）。
// 修法有两半（`freezeBox`）：淡出期间冻住排版盒、内容盒是独立的合成层（`will-change: transform`）、根节点 `contain: strict`，舞台再变内容也不重新排版、不重新光栅；
// 同时每帧只给内容盒写一个合成器变换，补偿舞台的变化，让内容在屏上的位置与改前逐帧一致（官方淡出只改透明度，菜单跟着所在屏走，不会相对屏幕移动，`GameplayMenuOverlay.cs:176-188`）。
// 只冻、只钉都没有用，见 `close-2026-11-14/c-gmexit.md` 的对照。
//
// 读法一（光栅）：trace（`cc` 类别）里每个 `RasterTask` 带 `tileData.layerId`，窗口 = 退场开始（菜单根节点被设 `aria-hidden`）前一帧到 220 ms 之后。
// 认菜单层：LayerTree 的 `layerTreeDidChange` 给每层的 `backendNodeId`，退场前用 `DOM.describeNode` 取根节点与 `.menu-box` 的 `backendNodeId`，两者所在的层就是菜单层。
// 改前菜单层每帧都在重新光栅（远端 ×10：4–10 个 16.7 ms 格里有光栅，19–28 个任务，12.8–28.8 ms）；改后只有起步那一次（舞台在起步那一帧才第一次改排版盒与缩放，
// 菜单层总要在新比例上光栅一次）。判据按任务数：起步那一次落在几个格里取决于那一帧多长，毫秒数受机器影响。
// 同一窗口里选歌页的层、游玩屏另一块整屏的层（1280×720，随舞台宽变）也在光栅，不是菜单，不在这里数，列在 `rows` 里。
//
// 读法二（位置）：舞台只会改 `width` / `height` / `translate` / `scale` 四个行内值（`applyToolbarOffset`），改前菜单铺满舞台、内容在舞台排版盒里居中，
// 所以屏上的位置是这四个值的确定函数：全宽元素（标题、按钮、信息行）左边 0、宽 = 舞台排版宽 × s，
// 顶 = translateY + s × (退场前的排版顶 + (舞台排版高 − 退场前的高) / 2)，高 = s × 退场前的高。每帧在 rAF 之后的任务里读一次行内值与这些元素的 `getBoundingClientRect`，
// 与这个函数比，误差 ≤ 2 px。（这个函数对改前代码的拟合残差 0.01 px，见报告。）第 0 帧是点击同一刻的读数，不比。
//
// 运行：node tools/local/e2e.mjs c-gmexit 42910 --gpu tests/224-gameplay-menu-exit-raster.spec.ts
import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page, type Browser } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installFocusStub } from './helpers/loader16b'
import { mapOsz17c, startPlay17c } from './helpers/osu17c-fixtures'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 })
test.setTimeout(180_000)

const CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'blink.user_timing', 'toplevel', 'cc', 'gpu', 'viz', 'blink']
/** 菜单层的光栅任务数上限（改前 19–28，改后 6–11）。 */
const MAX_TASKS = 14
/** 内容在屏上的位置与改前的最大差（屏上 px）。 */
const MAX_POSITION_ERROR = 2
/** 要读位置的元素：全宽的块（标题、三个按钮、三行信息）。 */
const CONTENT = {
  title: '[data-testid="pause-menu"] h2',
  resume: '[data-testid="pause-resume"]',
  restart: '[data-testid="pause-restart"]',
  quit: '[data-testid="pause-quit"]',
  info1: '[data-testid="pause-menu"] .info p:nth-child(1)',
  info2: '[data-testid="pause-menu"] .info p:nth-child(2)',
  info3: '[data-testid="pause-menu"] .info p:nth-child(3)',
}

interface TraceEvent {
  readonly name: string
  readonly ph: string
  readonly ts: number
  readonly dur?: number
  readonly pid: number
  readonly args?: { readonly tileData?: { readonly layerId?: number | string } }
}

interface LayerInfo {
  sizes: string[]
}

type Rect = [number, number, number, number]

interface Sample {
  stage: { width: string; height: string; translate: string; scale: string }
  rects: Record<string, Rect | null>
}

interface Reading {
  readonly menuMs: number
  readonly menuTasks: number
  readonly frames: number
  readonly perFrame: readonly number[]
  readonly rows: readonly string[]
  readonly samples: readonly Sample[]
  readonly pre: Record<string, Rect | null>
  readonly viewport: { w: number; h: number }
}

const ms = (xs: readonly TraceEvent[]): number => Math.round(xs.reduce((s, r) => s + (r.dur ?? 0), 0) / 100) / 10

/** 舞台此刻的行内值换成屏上的位置（见头注释读法二）。`pre` 是退场前（舞台恒等）的读数。 */
function expectedRect(sample: Sample, pre: Rect, viewport: { w: number; h: number }): Rect {
  const s = Number.parseFloat(sample.stage.scale) || 1
  const ty = Number.parseFloat(sample.stage.translate.split(' ')[1] ?? '') || 0
  const w = Number.parseFloat(sample.stage.width) || viewport.w
  const h = Number.parseFloat(sample.stage.height) || viewport.h
  return [0, ty + s * (pre[1] + (h - viewport.h) / 2), w * s, s * pre[3]]
}

async function pauseAndQuit(page: Page, browser: Browser, round: number): Promise<Reading> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(1500)
  const seen = new Map<string, LayerInfo>()
  const nodeOf = new Map<string, number>()
  const cdp = await page.context().newCDPSession(page)
  type L = { layerId: string; width: number; height: number; backendNodeId?: number }
  const doc = (await cdp.send('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } }
  // 菜单层 = 根节点与内容盒各自所在的层（backendNodeId 对得上的层）。
  const menuNodes = new Set<number>()
  for (const selector of ['[data-testid="pause-menu"]', '[data-testid="pause-menu"] .menu-box']) {
    const q = (await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector })) as { nodeId: number }
    if (!q.nodeId) continue // 改前的代码没有 .menu-box
    menuNodes.add(((await cdp.send('DOM.describeNode', { nodeId: q.nodeId })) as { node: { backendNodeId: number } }).node.backendNodeId)
  }
  cdp.on('LayerTree.layerTreeDidChange', (e: { layers?: L[] }) => {
    for (const l of e.layers ?? []) {
      const cur: LayerInfo = seen.get(String(l.layerId)) ?? { sizes: [] }
      const sz = `${Math.round(l.width)}x${Math.round(l.height)}`
      if (cur.sizes[cur.sizes.length - 1] !== sz) cur.sizes.push(sz)
      seen.set(String(l.layerId), cur)
      if (l.backendNodeId !== undefined) nodeOf.set(String(l.layerId), l.backendNodeId)
    }
  })
  await cdp.send('LayerTree.enable')
  // 退场开始 = 菜单根节点被设 `aria-hidden`（`menuExit`）：那一刻打 mark；之后每帧（rAF 排的消息任务里，在那一帧渲染之后）读舞台行内值与内容的矩形，直到菜单被摘掉。
  const pre = await page.evaluate((sels) => {
    const w = window as unknown as { __d224: { samples: unknown[] } }
    const d = (w.__d224 = { samples: [] as unknown[] })
    const root = document.querySelector('[data-testid="pause-menu"]') as HTMLElement
    const stage = root.closest('.screen-fit') as HTMLElement
    const read = (): void => {
      const rects: Record<string, number[] | null> = {}
      for (const [k, sel] of Object.entries(sels)) {
        const e = document.querySelector(sel)
        const r = e?.getBoundingClientRect()
        rects[k] = r ? [r.left, r.top, r.width, r.height] : null
      }
      d.samples.push({ stage: { width: stage.style.width, height: stage.style.height, translate: stage.style.translate, scale: stage.style.scale }, rects })
    }
    const preRects: Record<string, number[] | null> = {}
    for (const [k, sel] of Object.entries(sels)) {
      const r = document.querySelector(sel)?.getBoundingClientRect()
      preRects[k] = r ? [r.left, r.top, r.width, r.height] : null
    }
    const ch = new MessageChannel()
    ch.port1.onmessage = read
    const mo = new MutationObserver(() => {
      if (root.getAttribute('aria-hidden') !== 'true') return
      mo.disconnect()
      performance.mark('ow-exit')
      const tick = (): void => {
        if (!root.isConnected) return
        ch.port2.postMessage(0)
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    mo.observe(root, { attributes: true, attributeFilter: ['aria-hidden'] })
    return preRects
  }, CONTENT)
  await browser.startTracing(page, { categories: CATEGORIES })
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('pause-menu')).toHaveCount(0, { timeout: 10_000 })
  await page.waitForTimeout(900)
  const events = (JSON.parse((await browser.stopTracing()).toString('utf8')) as { traceEvents: TraceEvent[] }).traceEvents
  await cdp.send('LayerTree.disable').catch(() => {})
  await cdp.detach().catch(() => {})
  const key = events.find((e) => e.name === 'ow-exit')
  if (!key) throw new Error('trace 里没有 ow-exit（退场没有开始）')
  const t0 = key.ts
  const all = events.filter((e) => e.name === 'RasterTask' && e.ph === 'X' && e.pid === key.pid && e.ts >= t0 - 17_000 && e.ts <= t0 + 220_000)
  const menu = all.filter((r) => menuNodes.has(nodeOf.get(String(r.args?.tileData?.layerId)) ?? -1))
  const byLayer = new Map<string, { n: number; ms: number }>()
  for (const r of all) {
    const id = String(r.args?.tileData?.layerId)
    const c = byLayer.get(id) ?? { n: 0, ms: 0 }
    c.n++
    c.ms += (r.dur ?? 0) / 1000
    byLayer.set(id, c)
  }
  const buckets = new Map<number, number>()
  for (const r of menu) buckets.set(Math.floor((r.ts - t0) / 16_700), (buckets.get(Math.floor((r.ts - t0) / 16_700)) ?? 0) + 1)
  const out: Reading = {
    menuMs: ms(menu),
    menuTasks: menu.length,
    frames: buckets.size,
    perFrame: [...buckets].sort((a, b) => a[0] - b[0]).map(([, n]) => n),
    rows: [...byLayer]
      .sort((a, b) => b[1].ms - a[1].ms)
      .slice(0, 6)
      .map(([id, c]) => `${id}${menuNodes.has(nodeOf.get(id) ?? -1) ? '*' : ''} [${(seen.get(id)?.sizes ?? []).slice(0, 3).join(' ')}] n=${c.n} ${c.ms.toFixed(1)}ms`),
    samples: await page.evaluate(() => (window as unknown as { __d224: { samples: Sample[] } }).__d224.samples),
    pre: pre as Record<string, Rect | null>,
    viewport: { w: 1280, h: 720 },
  }
  test.info().annotations.push({ type: `224-round-${round}`, description: JSON.stringify({ ...out, samples: out.samples.length }) })
  console.log(`224-round-${round}`, JSON.stringify({ ...out, samples: out.samples.length }))
  if (process.env.OW_ARTIFACT_DIR) {
    fs.mkdirSync(process.env.OW_ARTIFACT_DIR, { recursive: true })
    fs.writeFileSync(path.join(process.env.OW_ARTIFACT_DIR, `224-round-${round}-${test.info().repeatEachIndex}.json`), JSON.stringify(out, null, 1))
  }
  return out
}

test('暂停「退出」：菜单淡出期间菜单层只在起步那一次光栅，内容在屏上的位置与改前一致', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await startPlay17c(page, mapOsz17c(5, 224001, '224'), 'c224')
  await page.waitForTimeout(2000)
  const reading = await pauseAndQuit(page, browser, 0)
  const brief = JSON.stringify({ menuMs: reading.menuMs, menuTasks: reading.menuTasks, frames: reading.frames, rows: reading.rows })
  // 仪器自检：窗口里认得出菜单层、它起步那一次确实光栅过，否则「之后没有」可能是没认出层。
  expect(reading.menuTasks, `窗口里菜单层的光栅任务（起步那一次必有）。读数 ${brief}`).toBeGreaterThan(0)
  expect(reading.menuTasks, `菜单层的光栅任务数。读数 ${brief}`).toBeLessThanOrEqual(MAX_TASKS)

  // 位置：每一帧、每个全宽元素。
  expect(reading.samples.length, '退场 200 ms 里至少读到 2 帧').toBeGreaterThanOrEqual(2)
  const worst: { name: string; frame: number; err: number; got: Rect; want: Rect }[] = []
  reading.samples.forEach((sample, frame) => {
    for (const name of Object.keys(CONTENT)) {
      const pre = reading.pre[name]
      const got = sample.rects[name]
      if (!pre || !got) continue
      const want = expectedRect(sample, pre, reading.viewport)
      worst.push({ name, frame, err: Math.max(...got.map((v, i) => Math.abs(v - want[i]!))), got, want })
    }
  })
  worst.sort((a, b) => b.err - a.err)
  test.info().annotations.push({ type: '224-position', description: JSON.stringify(worst.slice(0, 3)) })
  expect(worst.length, '读到了内容元素的矩形').toBeGreaterThan(0)
  expect(worst[0]!.err, `内容在屏上的位置与改前（排版盒里居中、跟着舞台变换）的最大差 ${JSON.stringify(worst[0])}`).toBeLessThanOrEqual(MAX_POSITION_ERROR)
  expect(errors).toEqual([])
})
