// 224：暂停「退出」后，暂停菜单淡出期间游玩屏的光栅。
// 票面：`.scratch/rebuild/issues/224-gameplay-menu-exit-relayout.md`；来历见 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ssraster.md`（219）与 `c-gmexit.md`。
//
// 现象：点「退出」回选歌页，游玩屏要等菜单淡出（200 ms）走完才卸载；这 200 ms 里工具栏正从收起滑入，屏幕舞台（`App.svelte` 的 `.screen-fit`，131）逐帧改缩放与排版盒宽，
// 菜单（`GameplayMenu.svelte` 的 `.game-menu`）铺满舞台：排版盒宽一变，整层重新排版、重新光栅；缩放一变，光栅比例变，整层又要重新光栅（标题、三角纹按钮、信息文字）。
// 修法是两样一起：淡出期间冻住根节点的排版盒（`freezeBox`），并给根节点 `will-change: transform` 钉住光栅比例（只冻或只钉都没有用，见 `close-2026-11-14/c-gmexit.md` 的对照）。
//
// 读法：trace（`cc` 类别）里每个 `RasterTask` 带 `tileData.layerId`；CDP `LayerTree` 事件给出 layerId → 后端节点，DOM 树给出节点是否在游玩屏子树里
// （`will-change` 让菜单的层换了归属节点，只认菜单根节点会漏掉它，所以按整个游玩屏子树认）。选歌页自己的层在同一窗口里也在重光栅，不在这里数。
// 窗口 = 退场开始（菜单根节点被设 `aria-hidden`）前一帧到 220 ms 之后。起步后头 80 ms 不算：舞台在起步那一帧才第一次改排版盒与缩放，
// 菜单层总要在新比例上光栅一次（约 9 ms，改前改后都有）；要证明的是之后的帧不再逐帧重新光栅。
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
/** 起步 80 ms 之后游玩屏各层的光栅毫秒上限。 */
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
  node?: number
  sizes: string[]
  label?: string
  parent?: string
}

/** 游玩屏子树里所有节点的 backendNodeId（含根；包住它的 `.play-screen-wrapper` 一并算）。 */
async function gameplayNodeIds(page: Page): Promise<Set<number>> {
  const cdp = await page.context().newCDPSession(page)
  type N = { backendNodeId: number; attributes?: string[]; children?: N[] }
  const { root } = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as { root: N }
  const ids = new Set<number>()
  const walk = (n: N, inside: boolean): void => {
    let here = inside
    for (let i = 0; i + 1 < (n.attributes?.length ?? 0); i += 2) {
      const [name, value] = [n.attributes![i], n.attributes![i + 1]]
      if ((name === 'data-testid' && value === 'gameplay') || (name === 'class' && /\bplay-screen-wrapper\b/.test(value ?? ''))) here = true
    }
    if (here) ids.add(n.backendNodeId)
    for (const c of n.children ?? []) walk(c, here)
  }
  walk(root, false)
  await cdp.detach().catch(() => {})
  return ids
}

interface Reading {
  readonly gameplayLayers: number
  readonly gpMs: number
  readonly gpTasks: number
  readonly gpLateMs: number
  readonly gpLateFrames: number
  readonly perFrame: readonly number[]
  readonly layerRows: readonly string[]
  readonly boxes: readonly string[]
  readonly unknownMs: number
  readonly otherMs: number
  readonly restRows: readonly string[]
}

const ms = (xs: readonly TraceEvent[]): number => Math.round(xs.reduce((s, r) => s + (r.dur ?? 0), 0) / 100) / 10

async function pauseAndQuit(page: Page, browser: Browser, round: number): Promise<Reading> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(1500)
  const gpIds = await gameplayNodeIds(page)
  const seen = new Map<string, LayerInfo>()
  const cdp = await page.context().newCDPSession(page)
  type L = { layerId: string; parentLayerId?: string; backendNodeId?: number; width: number; height: number }
  await cdp.send('DOM.getDocument', { depth: 0 })
  cdp.on('LayerTree.layerTreeDidChange', (e: { layers?: L[] }) => {
    for (const l of e.layers ?? []) {
      const isNew = !seen.has(String(l.layerId))
      const cur: LayerInfo = seen.get(String(l.layerId)) ?? { node: l.backendNodeId, sizes: [] }
      cur.parent = l.parentLayerId
      if (isNew && l.backendNodeId !== undefined) {
        // 层的归属节点的样子（只作读数：看清哪些层不在游玩屏子树里）。
        void cdp
          .send('DOM.describeNode', { backendNodeId: l.backendNodeId })
          .then((r) => {
            const n = (r as { node: { localName?: string; attributes?: string[] } }).node
            const a = n.attributes ?? []
            const pick = (k: string): string => (a.indexOf(k) >= 0 ? (a[a.indexOf(k) + 1] ?? '') : '')
            const cls = pick('class')
              .split(' ')
              .filter((c) => c && !c.startsWith('svelte-'))
              .slice(0, 2)
              .join('.')
            cur.label = `${n.localName ?? '?'}${pick('data-testid') ? `[${pick('data-testid')}]` : ''}${cls ? `.${cls}` : ''}`
          })
          .catch(() => {})
      }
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
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10_000 })
  await page.waitForTimeout(900)
  const events = (JSON.parse((await browser.stopTracing()).toString('utf8')) as { traceEvents: TraceEvent[] }).traceEvents
  await cdp.send('LayerTree.disable').catch(() => {})
  await cdp.detach().catch(() => {})
  const key = events.find((e) => e.name === 'ow-exit')
  if (!key) throw new Error('trace 里没有 ow-exit（退场没有开始）')
  const t0 = key.ts
  const raster = events.filter((e) => e.name === 'RasterTask' && e.ph === 'X' && e.pid === key.pid && e.ts >= t0 - 17_000 && e.ts <= t0 + 220_000)
  // 没有自己归属节点的层（合成器把一段绘制并成的层）顺着父层往上找，第一个有归属节点的层在游玩屏子树里就算。
  const layerInGameplay = (id: string | undefined): boolean => {
    for (let cur = id, hops = 0; cur !== undefined && hops < 40; hops++) {
      const info = seen.get(cur)
      if (!info) return false
      if (info.node !== undefined) return gpIds.has(info.node)
      cur = info.parent
    }
    return false
  }
  const inGameplay = (r: TraceEvent): boolean => layerInGameplay(String(r.args?.tileData?.layerId))
  const mine = raster.filter(inGameplay)
  const late = mine.filter((r) => r.ts >= t0 + SETTLE_MS * 1000)
  const rest = raster.filter((r) => !inGameplay(r))
  const byLayer = (xs: readonly TraceEvent[]): string[] => {
    const m = new Map<string, { n: number; ms: number }>()
    for (const r of xs) {
      const id = String(r.args?.tileData?.layerId)
      const c = m.get(id) ?? { n: 0, ms: 0 }
      c.n++
      c.ms += (r.dur ?? 0) / 1000
      m.set(id, c)
    }
    return [...m]
      .sort((a, b) => b[1].ms - a[1].ms)
      .slice(0, 8)
      .map(([id, c]) => `${id} [${(seen.get(id)?.sizes ?? []).slice(0, 3).join(' ')}] <${seen.get(id)?.label ?? '?'}> parent=${seen.get(id)?.parent ?? '-'} n=${c.n} ${c.ms.toFixed(1)}ms`)
  }
  const buckets = new Map<number, number>()
  for (const r of late) buckets.set(Math.floor((r.ts - t0) / 16_700), (buckets.get(Math.floor((r.ts - t0) / 16_700)) ?? 0) + 1)
  const boxes = await page.evaluate(() => (window as unknown as { __d224: { boxes: string[] } }).__d224.boxes)
  const out: Reading = {
    gameplayLayers: [...seen.values()].filter((l) => l.node !== undefined && gpIds.has(l.node)).length,
    gpMs: ms(mine),
    gpTasks: mine.length,
    gpLateMs: ms(late),
    gpLateFrames: buckets.size,
    perFrame: [...buckets].sort((a, b) => a[0] - b[0]).map(([, n]) => n),
    layerRows: byLayer(mine),
    boxes,
    unknownMs: ms(rest.filter((r) => !seen.has(String(r.args?.tileData?.layerId)))),
    otherMs: ms(rest),
    restRows: byLayer(rest),
  }
  test.info().annotations.push({ type: `224-round-${round}`, description: JSON.stringify(out) })
  console.log(`224-round-${round}`, JSON.stringify(out))
  if (process.env.OW_ARTIFACT_DIR) {
    fs.mkdirSync(process.env.OW_ARTIFACT_DIR, { recursive: true })
    fs.writeFileSync(path.join(process.env.OW_ARTIFACT_DIR, `224-round-${round}-${test.info().repeatEachIndex}.json`), JSON.stringify(out, null, 1))
  }
  return out
}

test('暂停「退出」：菜单淡出期间游玩屏的层起步之后不再逐帧重新光栅', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await startPlay17c(page, mapOsz17c(5, 224001, '224'), 'c224')
  await page.waitForTimeout(2000)
  const reading = await pauseAndQuit(page, browser, 0)
  // 仪器自检：LayerTree 事件里找得到游玩屏子树的层，窗口里这些层确实光栅过（起步那一次），否则「之后没有」可能是没认出层。
  expect(reading.gameplayLayers, `LayerTree 里属于游玩屏子树的层。读数 ${JSON.stringify(reading)}`).toBeGreaterThanOrEqual(1)
  expect(reading.gpMs, `窗口里游玩屏各层的光栅毫秒（起步那一次必有）。读数 ${JSON.stringify(reading)}`).toBeGreaterThan(0)
  // 起步 80 ms 之后游玩屏各层的光栅毫秒：改前每帧都有（远端 ×5 见报告），改后只剩零星任务。
  expect(reading.gpLateMs, `起步 ${SETTLE_MS} ms 之后游玩屏各层的光栅毫秒。读数 ${JSON.stringify(reading)}`).toBeLessThanOrEqual(LATE_RASTER_MAX_MS)
  expect(errors).toEqual([])
})
