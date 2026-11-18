// 224：暂停「退出」后，暂停菜单淡出期间的光栅。
// 票面：`.scratch/rebuild/issues/224-gameplay-menu-exit-relayout.md`；来历见 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ssraster.md`（219）与 `c-gmexit.md`。
//
// 现象：点「退出」回选歌页，游玩屏要等菜单淡出（200 ms）走完才卸载；这 200 ms 里工具栏正从收起滑入，屏幕舞台（`App.svelte` 的 `.screen-fit`，131）逐帧改缩放与排版盒宽，
// 菜单（`GameplayMenu.svelte` 的 `.game-menu`）铺满舞台：排版盒宽一变，整层重新排版、重新光栅；缩放一变，光栅比例变，整层又要重新光栅（标题、三角纹按钮、信息文字）。
// 修法是三样一起：淡出期间冻住根节点的排版盒（`freezeBox`），根节点 `will-change: transform` 钉住光栅比例，`contain: strict` 让层的范围就是盒子本身
// （只冻、只钉都没有用，见 `close-2026-11-14/c-gmexit.md` 的对照）。
//
// 读法：trace（`cc` 类别）里每个 `RasterTask` 带 `tileData.layerId`，窗口 = 退场开始（菜单根节点被设 `aria-hidden`）前一帧到 220 ms 之后。
// 认菜单层：LayerTree 里合成器并出来的层没有归属节点（选歌页的层、改后的菜单层都是），不能按节点认，改按层的范围认：
// 菜单层比舞台宽（改前 1356–1420 px，含阴影外溢；改后 1310 px，冻住的盒子加右边多留的遮罩），窗口里别的层都不超过 1280 px。
// 同一窗口里选歌页的层、游玩屏另一块整屏的层（1280×720，随舞台宽变）也在光栅，不是菜单，不在这里数，列在 `rows` 里。
// 起步后头 80 ms 不算：舞台在起步那一帧才第一次改排版盒与缩放，菜单层总要在新比例上光栅一次（改后约 9 ms）；
// 要证明的是之后的帧不再逐帧重新光栅。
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
/** 起步后多少 ms 之内的光栅不算（见文件头）。 */
const SETTLE_MS = 80
/** 起步 80 ms 之后菜单层的光栅毫秒上限。 */
const LATE_RASTER_MAX_MS = 4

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

interface Reading {
  readonly menuMs: number
  readonly allTasks: number
  readonly lateMs: number
  readonly lateTasks: number
  readonly lateFrames: number
  readonly perFrame: readonly number[]
  readonly rows: readonly string[]
  readonly boxes: readonly string[]
}

const ms = (xs: readonly TraceEvent[]): number => Math.round(xs.reduce((s, r) => s + (r.dur ?? 0), 0) / 100) / 10

async function pauseAndQuit(page: Page, browser: Browser, round: number): Promise<Reading> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(1500)
  const seen = new Map<string, LayerInfo>()
  const cdp = await page.context().newCDPSession(page)
  type L = { layerId: string; width: number; height: number }
  await cdp.send('DOM.getDocument', { depth: 0 })
  cdp.on('LayerTree.layerTreeDidChange', (e: { layers?: L[] }) => {
    for (const l of e.layers ?? []) {
      const cur: LayerInfo = seen.get(String(l.layerId)) ?? { sizes: [] }
      const sz = `${Math.round(l.width)}x${Math.round(l.height)}`
      if (cur.sizes[cur.sizes.length - 1] !== sz) cur.sizes.push(sz)
      seen.set(String(l.layerId), cur)
    }
  })
  await cdp.send('LayerTree.enable')
  // 退场开始 = 菜单根节点被设 `aria-hidden`（`menuExit`）：那一刻打 mark，之后每帧读根节点的排版盒（布局像素，只作读数），直到它被摘掉。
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
  await expect(page.getByTestId('pause-menu')).toHaveCount(0, { timeout: 10_000 })
  await page.waitForTimeout(900)
  const events = (JSON.parse((await browser.stopTracing()).toString('utf8')) as { traceEvents: TraceEvent[] }).traceEvents
  await cdp.send('LayerTree.disable').catch(() => {})
  await cdp.detach().catch(() => {})
  const key = events.find((e) => e.name === 'ow-exit')
  if (!key) throw new Error('trace 里没有 ow-exit（退场没有开始）')
  const t0 = key.ts
  const all = events.filter((e) => e.name === 'RasterTask' && e.ph === 'X' && e.pid === key.pid && e.ts >= t0 - 17_000 && e.ts <= t0 + 220_000)
  // 菜单层的认法：它的范围比舞台宽（改前 1356–1420 px，含阴影外溢；改后 1310 px，冻住的盒子加右边多留的遮罩），窗口里别的层都不超过 1280。
  const raster = all.filter((r) => (seen.get(String(r.args?.tileData?.layerId))?.sizes ?? []).some((s) => Number(s.split('x')[0]) >= 1300))
  const late = raster.filter((r) => r.ts >= t0 + SETTLE_MS * 1000)
  const byLayer = new Map<string, { n: number; ms: number }>()
  for (const r of all) {
    const id = String(r.args?.tileData?.layerId)
    const c = byLayer.get(id) ?? { n: 0, ms: 0 }
    c.n++
    c.ms += (r.dur ?? 0) / 1000
    byLayer.set(id, c)
  }
  const buckets = new Map<number, number>()
  for (const r of late) buckets.set(Math.floor((r.ts - t0) / 16_700), (buckets.get(Math.floor((r.ts - t0) / 16_700)) ?? 0) + 1)
  const out: Reading = {
    menuMs: ms(raster),
    allTasks: raster.length,
    lateMs: ms(late),
    lateTasks: late.length,
    lateFrames: buckets.size,
    perFrame: [...buckets].sort((a, b) => a[0] - b[0]).map(([, n]) => n),
    rows: [...byLayer]
      .sort((a, b) => b[1].ms - a[1].ms)
      .slice(0, 6)
      .map(([id, c]) => `${id} [${(seen.get(id)?.sizes ?? []).slice(0, 3).join(' ')}] n=${c.n} ${c.ms.toFixed(1)}ms`),
    boxes: await page.evaluate(() => (window as unknown as { __d224: { boxes: string[] } }).__d224.boxes),
  }
  test.info().annotations.push({ type: `224-round-${round}`, description: JSON.stringify(out) })
  console.log(`224-round-${round}`, JSON.stringify(out))
  if (process.env.OW_ARTIFACT_DIR) {
    fs.mkdirSync(process.env.OW_ARTIFACT_DIR, { recursive: true })
    fs.writeFileSync(path.join(process.env.OW_ARTIFACT_DIR, `224-round-${round}-${test.info().repeatEachIndex}.json`), JSON.stringify(out, null, 1))
  }
  return out
}

test('暂停「退出」：菜单淡出期间菜单层起步之后不再逐帧重新光栅', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await startPlay17c(page, mapOsz17c(5, 224001, '224'), 'c224')
  await page.waitForTimeout(2000)
  const reading = await pauseAndQuit(page, browser, 0)
  // 仪器自检：窗口里认得出菜单层、它起步那一次确实光栅过，否则「之后没有」可能是没认出层（比如盒子宽改了，不再超过 1300 px）。
  expect(reading.menuMs, `窗口里菜单层的光栅毫秒（起步那一次必有）。读数 ${JSON.stringify(reading)}`).toBeGreaterThan(0)
  // 起步 80 ms 之后：改前每帧都有（远端 ×5 见报告），改后只剩零星任务。
  expect(reading.lateMs, `起步 ${SETTLE_MS} ms 之后菜单层的光栅毫秒。读数 ${JSON.stringify(reading)}`).toBeLessThanOrEqual(LATE_RASTER_MAX_MS)
  expect(errors).toEqual([])
})
