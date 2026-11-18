// 224：暂停「退出」后，暂停菜单淡出期间的光栅个数。
// 票面：`.scratch/rebuild/issues/224-gameplay-menu-exit-relayout.md`；来历见 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ssraster.md`（219）与 `c-gmexit.md`。
//
// 现象：点「退出」回选歌页，游玩屏要等菜单淡出（200 ms）走完才卸载；这 200 ms 里工具栏正从收起滑入，屏幕舞台（`App.svelte` 的 `.screen-fit`，131）逐帧改缩放（与排版盒宽），
// 菜单（`GameplayMenu.svelte` 的 `.game-menu`）铺满舞台，缩放一变光栅比例跟着变，菜单所在的层每帧重新光栅（标题、三角纹按钮、信息文字，改前 200 ms 里 12–31 个任务、约 10 ms）。
// 修法是给菜单根节点 `will-change: transform` 钉住光栅比例，不冻排版盒（冻了也没有变好，见 `close-2026-11-14/c-gmexit.md`）。
//
// 读法：trace（`cc` 类别）里每个 `RasterTask` 带 `tileData.layerId`；CDP `LayerTree` 事件给出 layerId → 后端节点，DOM 树给出节点是否在菜单子树里。
// 窗口 = 退场开始（菜单根节点被设 `aria-hidden`）前一帧到 220 ms 之后；退场淡出 200 ms，窗口里数「菜单子树里的层」的光栅任务与有任务的 16.7 ms 格数。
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

interface TraceEvent {
  readonly name: string
  readonly ph: string
  readonly ts: number
  readonly dur?: number
  readonly pid: number
  readonly args?: { readonly tileData?: { readonly layerId?: number | string } }
}

interface LayerInfo {
  node?: number
  sizes: string[]
}

/** 菜单子树里所有节点的 backendNodeId（含根）。 */
async function menuNodeIds(page: Page): Promise<Set<number>> {
  const cdp = await page.context().newCDPSession(page)
  type N = { backendNodeId: number; attributes?: string[]; children?: N[] }
  const { root } = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as { root: N }
  const ids = new Set<number>()
  const walk = (n: N, inside: boolean): void => {
    let here = inside
    for (let i = 0; i + 1 < (n.attributes?.length ?? 0); i += 2) if (n.attributes![i] === 'data-testid' && n.attributes![i + 1] === 'pause-menu') here = true
    if (here) ids.add(n.backendNodeId)
    for (const c of n.children ?? []) walk(c, here)
  }
  walk(root, false)
  await cdp.detach().catch(() => {})
  return ids
}

async function pauseAndQuit(page: Page, browser: Browser, round: number): Promise<{ framesWithRaster: number; rasterTasks: number; rasterMs: number; perFrame: number[]; layerRows: string[]; boxes: string[]; menuLayerSizes: string[] }> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(1500)
  const menuIds = await menuNodeIds(page)
  const seen = new Map<string, LayerInfo>()
  const cdp = await page.context().newCDPSession(page)
  type L = { layerId: string; backendNodeId?: number; width: number; height: number }
  await cdp.send('DOM.getDocument', { depth: 0 })
  cdp.on('LayerTree.layerTreeDidChange', (e: { layers?: L[] }) => {
    for (const l of e.layers ?? []) {
      const cur = seen.get(String(l.layerId)) ?? { node: l.backendNodeId, sizes: [] }
      const sz = `${Math.round(l.width)}x${Math.round(l.height)}`
      if (cur.sizes[cur.sizes.length - 1] !== sz) cur.sizes.push(sz)
      seen.set(String(l.layerId), cur)
    }
  })
  await cdp.send('LayerTree.enable')
  // 退场开始 = 菜单根节点被设 `aria-hidden`（`menuExit`）：那一刻打 mark，之后每帧读根节点的排版盒（布局像素），直到它被摘掉。
  await page.evaluate(() => {
    const w = window as unknown as { __d224: { boxes: string[] } }
    const d = (w.__d224 = { boxes: [] as string[] })
    const root = document.querySelector('[data-testid="pause-menu"]') as HTMLElement
    const mo = new MutationObserver(() => {
      if (root.getAttribute('aria-hidden') !== 'true') return
      mo.disconnect()
      performance.mark('ow-exit')
      const tick = (): void => {
        if (!root.isConnected) return
        d.boxes.push(`${root.offsetWidth}x${root.offsetHeight}`)
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    mo.observe(root, { attributes: true, attributeFilter: ['aria-hidden'] })
  })
  await browser.startTracing(page, { categories: CATEGORIES })
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
  await page.waitForTimeout(900)
  const events = (JSON.parse((await browser.stopTracing()).toString('utf8')) as { traceEvents: TraceEvent[] }).traceEvents
  await cdp.send('LayerTree.disable').catch(() => {})
  await cdp.detach().catch(() => {})
  const key = events.find((e) => e.name === 'ow-exit')
  if (!key) throw new Error('trace 里没有 ow-exit（退场没有开始）')
  const t0 = key.ts
  const raster = events.filter((e) => e.name === 'RasterTask' && e.ph === 'X' && e.pid === key.pid && e.ts >= t0 - 17_000 && e.ts <= t0 + 220_000)
  // 菜单子树的层：按层的后端节点认（选歌页自己的层在同一窗口里也在重光栅，不算在这里）。
  const inMenu = (r: TraceEvent): boolean => {
    const layer = seen.get(String(r.args?.tileData?.layerId))
    return layer?.node !== undefined && menuIds.has(layer.node)
  }
  const mine = raster.filter(inMenu)
  const rest = raster.filter((r) => !inMenu(r))
  const unknown = rest.filter((r) => !seen.has(String(r.args?.tileData?.layerId)))
  // 菜单之外的层按光栅毫秒排前 5（同一窗口里选歌页的层也在重光栅，给后续票指方向；不进判据）。
  const restBy = new Map<string, { n: number; ms: number }>()
  for (const r of rest) {
    const id = String(r.args?.tileData?.layerId)
    const c = restBy.get(id) ?? { n: 0, ms: 0 }
    c.n++
    c.ms += (r.dur ?? 0) / 1000
    restBy.set(id, c)
  }
  const restRows = [...restBy]
    .sort((a, b) => b[1].ms - a[1].ms)
    .slice(0, 5)
    .map(([id, c]) => `${id} [${(seen.get(id)?.sizes ?? []).slice(0, 3).join(' ')}] n=${c.n} ${c.ms.toFixed(1)}ms`)
  const buckets = new Map<number, number>()
  for (const r of mine) buckets.set(Math.floor((r.ts - t0) / 16_700), (buckets.get(Math.floor((r.ts - t0) / 16_700)) ?? 0) + 1)
  const perFrame = [...buckets].sort((a, b) => a[0] - b[0]).map(([, n]) => n)
  const byLayer = new Map<string, { n: number; ms: number }>()
  for (const r of mine) {
    const id = String(r.args?.tileData?.layerId)
    const c = byLayer.get(id) ?? { n: 0, ms: 0 }
    c.n++
    c.ms += (r.dur ?? 0) / 1000
    byLayer.set(id, c)
  }
  const layerRows = [...byLayer].map(([id, c]) => `${id} [${(seen.get(id)?.sizes ?? []).join(' ')}] n=${c.n} ${c.ms.toFixed(1)}ms`)
  const boxes = await page.evaluate(() => (window as unknown as { __d224: { boxes: string[] } }).__d224.boxes)
  const menuLayerSizes = [...seen.values()].filter((l) => l.node !== undefined && menuIds.has(l.node)).map((l) => l.sizes.join(">"))
  const out = { framesWithRaster: buckets.size, rasterTasks: mine.length, rasterMs: Math.round(mine.reduce((s, r) => s + (r.dur ?? 0), 0) / 100) / 10, perFrame, layerRows, boxes, menuLayerSizes, unknownTasks: unknown.length, unknownMs: Math.round(unknown.reduce((s, r) => s + (r.dur ?? 0), 0) / 100) / 10, otherTasks: rest.length, otherMs: Math.round(rest.reduce((s, r) => s + (r.dur ?? 0), 0) / 100) / 10, restRows }
  test.info().annotations.push({ type: `224-round-${round}`, description: JSON.stringify(out) })
  console.log(`224-round-${round}`, JSON.stringify(out))
  if (process.env.OW_ARTIFACT_DIR) {
    fs.mkdirSync(process.env.OW_ARTIFACT_DIR, { recursive: true })
    fs.writeFileSync(path.join(process.env.OW_ARTIFACT_DIR, `224-round-${round}-${test.info().repeatEachIndex}.json`), JSON.stringify(out, null, 1))
  }
  return out
}

test('暂停「退出」：菜单淡出期间菜单所在的层不逐帧重新光栅', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await startPlay17c(page, mapOsz17c(5, 224001, '224'), 'c224')
  await page.waitForTimeout(2000)
  const reading = await pauseAndQuit(page, browser, 0)
  // 仪器自检：LayerTree 事件里找得到菜单子树的层，否则「光栅毫秒很少」可能是没找到层。改前整屏大的那一层（1356–1419 × 720）带着标题与按钮每帧重光栅，在 \`layerRows\` 里看得到。
  expect(reading.menuLayerSizes.length, `LayerTree 里属于菜单子树的层。读数 ${JSON.stringify(reading)}`).toBeGreaterThanOrEqual(1)
  // 退场窗口（200 ms）里菜单子树各层的光栅毫秒：改前 3.2–13.8 ms（本机 `--gpu` ×5），改后光栅比例钉住，只剩几块不到 0.1 ms 的小任务。
  // 阈值按毫秒不按任务数：改后仍有 4–6 个小任务，按个数会误红。
  expect(reading.rasterMs, `菜单所在的层的光栅毫秒。读数 ${JSON.stringify(reading)}`).toBeLessThanOrEqual(1.5)
  expect(errors).toEqual([])
})
