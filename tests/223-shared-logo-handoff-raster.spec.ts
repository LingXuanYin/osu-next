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
//   频谱环与球面三角纹冻住（`freezeSelfAnimation`）：它们自己逐帧在动、逐帧重画，与交接无关，冻住后只剩几何带来的重画。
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

/**
 * 判据：交接窗口里允许的「写了布局量的帧」与「logo 子树有光栅的帧」。
 * 布局：改后至多两次换基准（变大时换到终点、停稳时换成静止值，见 `SharedLogo.svelte` 的 223 注释），留一帧余量。
 * 光栅：改后是按事件、不按帧（远端主菜单一条 85–96 帧里 4–6 帧，结算页一条 54–57 帧里 2–3 帧；本机 2–4 帧）：变换开始那一帧（按钮从无变换到有变换，换层叠上下文）、
 * 换基准那一帧、持有者交换那一帧（按钮的 disabled / tabindex 等属性变了），以及与几何无关的节拍效果（ripple 与冲击环的不透明度从 0 起跳时重画一次）。
 * 改前是交接期间每帧都有（远端结算页一条 54–55 帧里 42–46 帧；本机 28 帧里 28 帧、32 帧里 24 帧）。
 *
 * 275：光栅的上限不按帧数、按 100 ms 的时间格数（`RASTER_BUCKET_MS`）。同一批事件落在几个帧里取决于帧率：合成器的光栅任务是异步的，一次变换开始 / 换基准 / 节拍的重画
 * 常常拖到后面一两帧才在 trace 里露面，帧越密（60 fps）拆得越开。远端 117 次读数里，窗口 ≥ 130 帧（满 60 fps）的 14 次光栅帧数是 7 / 8 / 9 = 2 / 7 / 5 次，
 * 窗口 50–130 帧（冷启动后第一次，约 40 fps）的 90 次是 4–8、没有 9：「排在 05e、117、134 之后（浏览器已暖，帧率满）读到 9」就是这个分布，不是前序 spec 留下的状态，也不是交接多画了一帧
 * （同样的事件按时间格数是 5–6 格，与帧率无关）。全部 114 次正常读数最多 7 格，另加逐帧诊断的 3 次读到 7–8 格（光栅帧数 11 / 8 / 11）。改前逐帧光栅的读数（`c-logo-red3b`，窗口 2.5 s）是 17–18 格，限值取 12：高出读到的最大值（8 格）4 格，低于逐帧（17 格）5 格。
 * 结算页没有这个问题（70 次读数光栅帧数都是 2–4），并且窗口只有 1 s、逐帧光栅也只占约 10 格，格数分不出（人为改回逐帧写布局量的变异版读到 3 格、12 帧），仍按帧数，上限 8 不变。帧数照旧写进注解。三角形层（`MAX_SHAPE_RASTER_FRAMES`）是 234 的裁定，不在这里动。
 */
const MAX_LAYOUT_FRAMES = 3
const RASTER_BUCKET_MS = 100
const MAX_RASTER_BUCKETS: Record<string, number> = { 'menu-select': 12 }
const MAX_RASTER_FRAMES: Record<string, number> = { 'results-select': 8 }

/**
 * 三角纹的三角形层单列（234，leader 裁定 2026-11-18）：234 把每个三角形从「纯色块 + `clip-path` 蒙版」改成行内 SVG（去掉逐个蒙版的 render pass，
 * 露面后 5 帧 GPU 主线程忙时中位 114.7 → 81.0 ms，`close-2026-11-14/c-tri.md`）。SVG 是要光栅的内容，交接缩放时 24 个三角形各按新比例重光栅约 3 次；
 * 改前纯色层不光栅。这是按缩放事件、不是逐帧，所以和 `.plane.ramp` 一样不进上面的总帧数（总上限 8 不放宽），另设一个上限防止退化成逐帧。
 * 取值：裁定给的 主菜单 → 选歌页 8、结算页 → 选歌页 6。远端读数（c-tri 234，RTX 4090 D，各 ×10 左右）：主菜单 3–5 帧（窗口 86–146 帧），结算页 2–3 帧（窗口 56–59 帧）；
 * 「最大值 + 2」是 7 / 5，取裁定的 8 / 6 多留一帧，两者都远低于逐帧（窗口帧数）。
 */
const MAX_SHAPE_RASTER_FRAMES: Record<string, number> = { 'menu-select': 8, 'results-select': 6 }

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
  /** 有 logo 光栅（蒙版层与三角形层除外）的帧数（帧按渲染进程的 `FireAnimationFrame` 切）。 */
  rasterFrames: number
  /** 275：同上，按 `RASTER_BUCKET_MS` 的时间格数（判据用它，不用帧数：帧数跟帧率走，见 `MAX_RASTER_BUCKETS`）。 */
  rasterBuckets: number
  /** 三角纹的三角形层（234 时 `Triangles.svelte` 的 `svg.shape`）有光栅的帧数，单列（见 `MAX_SHAPE_RASTER_FRAMES`）。285 起三角纹是一个画布，没有三角形层，这一列恒为 0。 */
  shapeFrames: number
  /** 三角纹渐变蒙版层的光栅任务数（注解用，见 `isMaskLayer`）。 */
  maskTasks: number
  rasterTasks: number
  rasterMs: number
  /** 窗口里的帧数。 */
  frames: number
  /** 按层：标签 → 任务数（注解用）。 */
  byLayer: Record<string, number>
  /** logo 子树里的 `Paint`（注解用）。 */
  paints: number
  paintsByNode: Record<string, number>
  paintTimeline: string[]
  /** 有 logo 光栅的帧：序号、相对动作的毫秒数、层（注解用）。 */
  timeline: string[]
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
  // 三角纹上平面的渐变蒙版（`Triangles.svelte` 的 `.plane.ramp`，`mask-image`）是 cc 的蒙版层：蒙版层的光栅比例总是跟着理想比例走（不吃 `will-change` 的固定比例），
  // 缩放每变一次就按新比例重画一张渐变（每次 0.0x ms）。它单列在注解里，不进判据；判据管的是有内容的层（球、频谱环、冲击环、ripple）。
  const isMaskLayer = (id: string): boolean => /\.plane\.ramp$/.test(nodes.get(layerNode.get(id) ?? -1) ?? '')
  // 三角纹的三角形（234 起是行内 SVG，每个三角形带自己的 transform 动画、各自成层）：随缩放按事件重光栅，单列计数，见 `MAX_SHAPE_RASTER_FRAMES`。
  // 285 起三角纹是一个画布（画布层不走分块光栅），这里读不到三角形层；判据照留，换回逐个三角形成层的写法会重新读到。
  const isShapeLayer = (id: string): boolean => /^svg\.shape$/.test(nodes.get(layerNode.get(id) ?? -1) ?? '')
  const tasks = events.filter((e) => e.name === 'RasterTask' && e.pid === pid && e.ph === 'X' && e.ts >= lo && e.ts <= hi)
  const logoRaster = tasks.filter((r) => isLogoLayer(String((r.args as { tileData?: { layerId?: unknown } } | undefined)?.tileData?.layerId ?? '')))
  const byLayer: Record<string, number> = {}
  const frameOf = (ts: number): number => {
    let k = 0
    while (k + 1 < frames.length && frames[k + 1]! <= ts) k++
    return k
  }
  const timeline = new Map<number, Set<string>>()
  for (const r of logoRaster) {
    const id = String((r.args as { tileData?: { layerId?: unknown } }).tileData!.layerId)
    const label = `${id}:${nodes.get(layerNode.get(id)!) ?? '?'}`
    byLayer[label] = (byLayer[label] ?? 0) + 1
    const k = frameOf(r.ts)
    const scale = (r.args as { tileData?: { contentsScale?: number } }).tileData?.contentsScale
    timeline.set(k, (timeline.get(k) ?? new Set<string>()).add(`${label.replace(/^\d+:/, '')}${scale !== undefined ? `x${Number(scale).toFixed(3)}` : ''}`))
  }
  const hit = new Set<number>()
  const hitBuckets = new Set<number>()
  const shapeHit = new Set<number>()
  let maskTasks = 0
  for (const r of logoRaster) {
    const id = String((r.args as { tileData?: { layerId?: unknown } }).tileData!.layerId)
    if (isMaskLayer(id)) maskTasks += 1
    else if (isShapeLayer(id)) shapeHit.add(frameOf(r.ts))
    else {
      hit.add(frameOf(r.ts))
      hitBuckets.add(Math.floor((r.ts - lo) / 1000 / RASTER_BUCKET_MS))
    }
  }
  const nodeOf = (e: Ev): number => Number((e.args as { data?: { nodeId?: number } } | undefined)?.data?.nodeId ?? 0)
  const logoPaints = events.filter((e) => e.name === 'Paint' && e.pid === pid && e.ts >= lo && e.ts <= hi && nodes.has(nodeOf(e)))
  const paints = logoPaints.length
  const paintsByNode: Record<string, number> = {}
  const paintTimeline = new Map<number, Set<string>>()
  for (const e of logoPaints) {
    const label = nodes.get(nodeOf(e)) ?? '?'
    paintsByNode[label] = (paintsByNode[label] ?? 0) + 1
    const k = frameOf(e.ts)
    paintTimeline.set(k, (paintTimeline.get(k) ?? new Set<string>()).add(label))
  }
  const raster = {
    rasterFrames: hit.size,
    rasterBuckets: hitBuckets.size,
    shapeFrames: shapeHit.size,
    maskTasks,
    rasterTasks: logoRaster.length,
    rasterMs: Math.round((logoRaster.reduce((s, e) => s + (e.dur ?? 0), 0) / 1000) * 10) / 10,
    frames: frames.length,
    byLayer,
    paints,
    paintsByNode,
    paintTimeline: [...paintTimeline].sort((a, b) => a[0] - b[0]).map(([k, ls]) => `${k}@${Math.round((frames[k]! - lo) / 1000)}ms:${[...ls].join(',')}`),
    timeline: [...timeline].sort((a, b) => a[0] - b[0]).map(([k, ls]) => `${k}@${Math.round((frames[k]! - lo) / 1000)}ms:${[...ls].join(',')}`),
  }
  return { raster, value }
}

async function markAction(page: Page): Promise<void> {
  await page.evaluate(() => performance.mark('ow-223-action'))
}

/**
 * 冻住 logo 里自己逐帧在动、与交接无关的三样：频谱环（振幅逐帧变、逐帧重画，`__owVisualiserFreeze`）、球面三角纹（285 起是画布上的一条时钟动画，暂停即停画；此前是 24 条 CSS 动画，
 * 177 的范围外记录，`Triangles.svelte`）、节拍与振幅的缩放（`__owLogoMotionHold`，没有曲目时也按缺省 1000 ms 一拍跳）。冻住之后 logo 子树里剩下的重画、重光栅只来自交接的几何。
 */
async function freezeSelfAnimation(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __owVisualiserFreeze?: () => void }).__owVisualiserFreeze?.()
    ;(window as unknown as { __owLogoMotionHold?: (on: boolean) => void }).__owLogoMotionHold?.(true)
    const tri = document.querySelector('[data-testid="shared-logo"] .menu-logo-triangles')
    for (const a of tri?.getAnimations({ subtree: true }) ?? []) a.pause()
  })
}

/** 停稳之后布局基准已换成静止值：包裹层的布局尺寸就是这一帧的直径，球所在的按钮没有残留的变换（焦点环、版式读数都是原尺寸）。 */
async function expectRebasedAtRest(page: Page, label: string): Promise<void> {
  const f = await waitForLogoSettled(page)
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r())))))
  const dom = await page.evaluate(() => {
    const logo = document.querySelector<HTMLElement>('[data-testid="shared-logo"]')!
    const wrap = logo.querySelector<HTMLElement>('.menu-logo-wrap')!
    const button = logo.querySelector<HTMLElement>('[data-testid="menu-logo"]')!
    const r = wrap.getBoundingClientRect()
    return { width: r.width, cx: r.left + r.width / 2, cy: r.top + r.height / 2, transform: button.style.transform }
  })
  expect(Math.abs(dom.width - f.diameter), `${label}：停稳后包裹层宽 ${dom.width} = 直径 ${f.diameter}`).toBeLessThanOrEqual(0.5)
  expect(Math.hypot(dom.cx - f.cx, dom.cy - f.cy), `${label}：停稳后包裹层中心 = logo 圆心`).toBeLessThanOrEqual(0.5)
  expect(dom.transform, `${label}：停稳后按钮没有交接的变换`).toBe('')
}

function report(label: string, layout: LayoutProbe, raster: RasterReading): void {
  test.info().annotations.push({ type: `223-${label}`, description: JSON.stringify({ layout, raster }) })
  expect(layout.frames, `${label}：探针帧数太少，窗口没读到`).toBeGreaterThan(10)
  expect(raster.frames, `${label}：trace 里窗口的帧数太少`).toBeGreaterThan(10)
  expect(layout.styleFrames, `${label}：交接窗口里写了布局量（left / top / width / height）的帧至多 ${MAX_LAYOUT_FRAMES} 个：${JSON.stringify(layout)}`).toBeLessThanOrEqual(MAX_LAYOUT_FRAMES)
  expect(layout.ballResizes, `${label}：交接窗口里球的布局尺寸至多变 ${MAX_LAYOUT_FRAMES} 次：${JSON.stringify(layout)}`).toBeLessThanOrEqual(MAX_LAYOUT_FRAMES)
  const maxBuckets = MAX_RASTER_BUCKETS[label]
  const maxFrames = MAX_RASTER_FRAMES[label]
  expect(maxBuckets !== undefined || maxFrames !== undefined, `${label}：没有光栅上限`).toBe(true)
  if (maxBuckets !== undefined) expect(raster.rasterBuckets, `${label}：交接窗口里 logo 子树有光栅的 ${RASTER_BUCKET_MS} ms 时间格至多 ${maxBuckets} 个（按事件，不按帧；逐帧光栅会占满窗口里的大部分格）：${JSON.stringify(raster)}`).toBeLessThanOrEqual(maxBuckets)
  if (maxFrames !== undefined) expect(raster.rasterFrames, `${label}：交接窗口里 logo 子树有光栅的帧至多 ${maxFrames} 个：${JSON.stringify(raster)}`).toBeLessThanOrEqual(maxFrames)
  const maxShape = MAX_SHAPE_RASTER_FRAMES[label]!
  expect(maxShape, `${label}：没有三角形层的上限`).toBeDefined()
  expect(raster.shapeFrames, `${label}：交接窗口里三角纹三角形层有光栅的帧至多 ${maxShape} 个（按缩放事件，不逐帧）：${JSON.stringify(raster)}`).toBeLessThanOrEqual(maxShape)
}

const WINDOW_MS = 1000

/**
 * 主菜单 → 选歌页这一条把交接时钟放慢到 1/4（`__owHandoffClock`，产品的交接与主菜单退场都读它）：选歌页挂载那几帧很长（远端 1 s 里只有 10–14 帧），
 * 实时跑的话交接只占几帧，逐帧光栅与按事件光栅分不开（远端改前 7–8 帧、改后 4–5 帧）。放慢之后交接铺满约 1.6 s、几十帧，改前每帧都光栅，改后仍只有那几次事件。
 */
const MENU_SLOW = 0.25
const MENU_WINDOW_MS = 2500

async function installSlowHandoffClock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let anchorClock = performance.now()
    let anchorReal = performance.now()
    let rate = 1
    const w = window as unknown as { __owHandoffClock: { now(): number }; __p223Rate: (r: number) => void }
    w.__owHandoffClock = { now: () => anchorClock + (performance.now() - anchorReal) * rate }
    w.__p223Rate = (r: number) => {
      anchorClock = w.__owHandoffClock.now()
      anchorReal = performance.now()
      rate = r
    }
  })
}

async function setHandoffRate(page: Page, rate: number): Promise<void> {
  await page.evaluate((r) => (window as unknown as { __p223Rate: (r: number) => void }).__p223Rate(r), rate)
}

test('主菜单 → 选歌页：交接期间 logo 不逐帧写布局量、不逐帧重光栅（DPR 2，交接时钟 1/4）', async ({ page, browser }) => {
  const errors = collectPageErrors(page)
  await installSlowHandoffClock(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
  await page.mouse.move(5, 5)
  await expect.poll(async () => (await readLogoFrame(page)).alpha, { timeout: 5_000 }).toBeGreaterThan(0.999)
  await page.getByTestId('menu-logo').click()
  await expect.poll(async () => (await readLogoFrame(page)).scale, { timeout: 5_000 }).toBeCloseTo(0.5, 3)
  await page.mouse.move(5, 5)
  await waitForLogoSettled(page)
  await freezeSelfAnimation(page)
  // 点 logo 的闪光（1500 ms OutExpo，`OsuLogo.cs:400-404`）与 Impact 走完再量：闪光逐帧改不透明度，球那一层跟着重画，与交接无关。
  await page.waitForTimeout(1600)
  const { raster, value: layout } = await traceLogoRaster(page, browser, 'menu-select', MENU_WINDOW_MS, async () => {
    await setHandoffRate(page, MENU_SLOW)
    await armLayoutProbe(page, MENU_WINDOW_MS)
    await markAction(page)
    await page.getByTestId('menu-button-play').click()
    await expect(page.getByTestId('song-select')).toBeVisible()
    const probe = await readLayoutProbe(page)
    await page.waitForTimeout(200)
    return probe
  })
  await setHandoffRate(page, 1)
  expect((await readLogoFrame(page)).scale, '交接走完，logo 停在选歌页的缩放').toBeCloseTo(0.4, 3)
  report('menu-select', layout, raster)
  await expectRebasedAtRest(page, 'menu-select')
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
  await freezeSelfAnimation(page)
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
  await expectRebasedAtRest(page, 'results-select')
  expect(errors).toEqual([])
})
