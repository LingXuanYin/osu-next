// 19h-b：catch playfield 的垂直锚点与「Visible area」纵向遮罩——新 spec（钩子读数 + 像素）。
//
// 契约（官方 `CatchPlayfieldAdjustmentContainer.cs`，pinned-b11b274d）：
//   * :55 垂直锚点 `Y = base_game_height * ((1 - playfield_size_adjust) / 4 * 3)` = 768 · 0.15 = 115.2（游戏区单位，相对「Visible area」顶边）。
//     推导：Visible area 居中、高 968、下移 100 ⇒ 顶边 = 游戏区顶边；Playable area 贴它的顶边、下移 115.2；`ScalingContainer`（:87-103）锚在 Playable area 底边（729.6），
//     上移 (384 − 340)·1.6 = 70.4 到 659.2（osu y = 340，接盘线）⇒ osu y = 0 在 659.2 − 340·1.6 = 115.2。**本仓旧值 76.8 = (768 − 614.4) / 2（把 playfield 居中）**。
//   * :40-48 「Visible area」：横向铺满（`RelativeSizeAxes = Axes.X`），高 768 + 200，居中后下移 100（`Y = extra_bottom_space / 2`），`Masking = true`。
//     换算到画布：顶边 = gameOffsetY，底边 = gameOffsetY + 968·gameScale，横向不裁（官方注释：两侧的打击爆炸不能被切掉）。
//     4:3 及更宽的窗口顶边就是画布顶边、底边在画布外 ⇒ 不挂遮罩；比 4:3 更高的窗口顶边在画布内 ⇒ 挂遮罩，只裁纵向。
//
// 分解（19g 仪器不变式）：
//   * 预测由本文件自己的公式算（`predictedOriginY` / `predictedVisibleArea` / `predictedCatcherPage`，从官方常数手写；注释里带每种视口的手算值），**不 import `catchTransform.ts`**；
//   * 读的是钩子回报的真实 Pixi 状态：`__owCatchObjects().catcher.node`（接盘节点的真实 `position`）与 `__owCatchVisibleArea()`（Pixi 容器真实的 `mask`、遮罩图形的真实局部包围盒）；
//   * 像素：`shoot()` 截图 + 页内读回逐点对照（不一致重拍，最多 3 次）；背景帧 = 六层全隐，对照帧只留被测层（`__owCatchLayerVisible`）；
//   * 遮罩的「开 / 关 / 自动」三态由写入型钩子 `__owCatchVisibleAreaMode` 切换（只改渲染器里一个开关，不改游戏状态）：「关」给出同一时刻没有遮罩的对照帧——
//     这是仪器的判别力（顶边以上确有被裁掉的物件像素），也是 m9（去掉遮罩）要变红的那一条的运行时对应物。
//
// 每个视口一条锚点用例（16:9、更宽的 16:6、4:3、1:1、竖屏）：接盘节点的真实 y / x 对官方公式；由它反推的 playfield 原点对官方公式；接盘白条的像素质心对预测接盘线；遮罩挂不挂与矩形。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { ANCHOR19H, buildFixtureCatch19hAnchorOsz } from './helpers/catch19h-fixtures'
import { clipAround, getStageBox, importOszAndStart, pauseOnce, readObjects, saveJson, seekPaused, shoot, showOnlyLayers, type Image } from './helpers/catch19f-page'
import { hideHudForPixels } from './helpers/pauseMenu'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'

// 114：本文件逐像素比对「同一状态连截两次」「挂遮罩与不挂」的整幅画面，参照里没有背景视差。游玩里背景栈视差把背景缩放追随到 1.002、位置追随光标（`ParallaxContainer.cs:91-94`，
// 缩放的 OutQuint 时长 1000 ms，墙钟，`src/screens/background/parallax.ts`），暂停后还会再走十几帧到数秒，整幅背景的渐变等高线逐帧挪几个像素：
// 远端 :261 的对照项连截两次差 6760 像素、:180 的背景帧与背景复拍差 86 像素（探针取证：暂停后 seek，整帧校验和在 seek 之前的约 800 ms 内逐帧变，`__owBackdropState().parallax.scale` 1.00207 → 1.002）。
// 开机即关菜单视差：背景根节点的变换是单位阵（理由见 `parallaxOffAtBoot`），与 36c / 36b 同一做法（50h）。
test.use({ storageState: parallaxOffAtBoot })
test.use({ deviceScaleFactor: 1 })

interface VisibleAreaSnapshot {
  mounted: boolean
  mode: 'auto' | 'on' | 'off'
  canvasWidth: number
  canvasHeight: number
  mask: { x: number; y: number; width: number; height: number } | null
}

const readVisibleArea = (page: Page): Promise<VisibleAreaSnapshot | null> =>
  page.evaluate(() => (window as unknown as { __owCatchVisibleArea?: () => VisibleAreaSnapshot }).__owCatchVisibleArea?.() ?? null)
const setVisibleAreaMode = (page: Page, mode: 'auto' | 'on' | 'off'): Promise<void> =>
  page.evaluate((m) => (window as unknown as { __owCatchVisibleAreaMode?: (x: string) => void }).__owCatchVisibleAreaMode?.(m), mode)

/** 官方常数（`CatchPlayfieldAdjustmentContainer.cs`）：基准游戏区 1024×768、playfield 占 0.8、垂直锚点 768·((1−0.8)/4·3)、Visible area 高 768 + 200。 */
const BASE_W = 1024
const BASE_H = 768
const ADJUST = 0.8
const EXTRA_BOTTOM = 200

function gameOf(canvasWidth: number, canvasHeight: number): { gameScale: number; offX: number; offY: number } {
  const gameScale = Math.min(canvasWidth / BASE_W, canvasHeight / BASE_H)
  return { gameScale, offX: (canvasWidth - BASE_W * gameScale) / 2, offY: (canvasHeight - BASE_H * gameScale) / 2 }
}

/** 预测：playfield 原点（osu (0, 0)）的画布坐标。手算：1280×720 → (160 + 102.4·0.9375 = 256, 108)；1024×768 → (102.4, 115.2)；1000×1000 → (100, 125 + 112.5 = 237.5)；1600×600 → (480, 90)；600×1200 → (60, 375 + 67.5 = 442.5)。 */
function predictedOrigin(canvasWidth: number, canvasHeight: number): { x: number; y: number; scale: number } {
  const { gameScale, offX, offY } = gameOf(canvasWidth, canvasHeight)
  return {
    x: offX + ((BASE_W * (1 - ADJUST)) / 2) * gameScale,
    y: offY + BASE_H * (((1 - ADJUST) / 4) * 3) * gameScale,
    scale: ((BASE_W * ADJUST) / 512) * gameScale,
  }
}

/** 预测：「Visible area」的上下缘（画布 y）与「会不会裁到」。手算：1000×1000 → 顶 125 / 底 1070.3125；1280×720 → 顶 0 / 底 907.5（在画布外，不裁）。 */
function predictedVisibleArea(canvasWidth: number, canvasHeight: number): { top: number; bottom: number; clips: boolean } {
  const { gameScale, offY } = gameOf(canvasWidth, canvasHeight)
  return { top: offY, bottom: offY + (BASE_H + EXTRA_BOTTOM) * gameScale, clips: offY > 1e-3 }
}

/** 预测：接盘（静止在 x = 256）的画布坐标：x = 原点 x + 256·scale，y = 原点 y + 340·scale。手算：1280×720 → (640, 618)；1024×768 → (512, 659.2)；1000×1000 → (500, 768.75)。 */
function predictedCatcher(canvasWidth: number, canvasHeight: number): { x: number; y: number } {
  const o = predictedOrigin(canvasWidth, canvasHeight)
  return { x: o.x + 256 * o.scale, y: o.y + 340 * o.scale }
}

const TOL = 1e-6
/** 通知条（「导入完成」）是 DOM，截图里有、画布读回里没有，会盖住画布上的像素；只隐藏它（visibility，不改布局）。 */
const hideNotifications = (page: Page): Promise<unknown> => page.addStyleTag({ content: '[data-testid="notification-tray"] { visibility: hidden !important; }' })

const pixelOf = (img: Image, i: number, j: number): number[] => [0, 1, 2].map((c) => img.pixels[(j * img.width + i) * img.channels + c]!)

/** 一个视口里的画布尺寸 / 夹具启动。 */
async function openAnchor(page: Page, width: number, height: number, setId: number): Promise<Awaited<ReturnType<typeof getStageBox>>> {
  await page.setViewportSize({ width, height })
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19hAnchorOsz(setId), 'fixture-catch19h-anchor')
  await pauseOnce(page)
  await hideHudForPixels(page) // 截图里有、画布读回里没有的 DOM 层（底部居中的歌曲进度、两侧的误差条）会让两者对不上
  await hideNotifications(page)
  return getStageBox(page)
}

const VIEWPORTS = [
  { name: '16:9', width: 1280, height: 720 },
  { name: '16:6（比 4:3 更宽）', width: 1600, height: 600 },
  { name: '4:3', width: 1024, height: 768 },
  { name: '1:1（比 4:3 更高）', width: 1000, height: 1000 },
  { name: '竖屏（比 4:3 高得多）', width: 600, height: 1200 },
] as const

VIEWPORTS.forEach((vp, idx) => {
  test(`锚点 ${vp.name} ${vp.width}×${vp.height}：接盘与 playfield 原点对官方公式（钩子 + 像素）；遮罩挂不挂与矩形`, async ({ page }, testInfo) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    const stage = await openAnchor(page, vp.width, vp.height, -19830 - idx)
    expect(stage.width, '画布宽 = 视口宽').toBe(vp.width)
    expect(stage.height, '画布高 = 视口高').toBe(vp.height)
    await seekPaused(page, 1500) // 第一个物件 3000 之前：画面上只有接盘
    const snap = (await readObjects(page))!
    const area = await readVisibleArea(page)
    expect.soft(area, '钩子 __owCatchVisibleArea 应存在').not.toBeNull()

    // 1) 接盘节点的真实画布坐标（Pixi 容器 position）对官方公式；由它反推的 playfield 原点对官方公式。
    const want = predictedCatcher(vp.width, vp.height)
    const origin = predictedOrigin(vp.width, vp.height)
    const node = snap.catcher.node
    expect.soft(Math.abs(node.y - want.y), `接盘中心 y：钩子 ${node.y}，官方公式 ${want.y}`).toBeLessThan(TOL)
    expect.soft(Math.abs(node.x - want.x), `接盘中心 x：钩子 ${node.x}，官方公式 ${want.x}`).toBeLessThan(TOL)
    expect.soft(Math.abs(node.y - 340 * origin.scale - origin.y), `由接盘节点反推的 playfield 原点 y 应等于官方公式 ${origin.y}`).toBeLessThan(TOL)

    // 2) 像素：接盘白条（只留 catch-catcher 层 − 全隐背景）在接盘中心附近那一列窗口里的差分质心 y，对预测接盘线 ±1 px。
    const clip = clipAround(stage.left + want.x, stage.top + want.y, 60, 40, stage)
    const probes: [number, number][] = [[clip.x + 3, clip.y + 3]]
    expect(await showOnlyLayers(page, []), '钩子 __owCatchLayerVisible 应存在').toBe(true)
    await waitForNextRenderFrame(page)
    const bg = await shoot(page, testInfo, `anchor-bg-${vp.width}x${vp.height}`, clip, 1, probes)
    await showOnlyLayers(page, ['catch-catcher'])
    await waitForNextRenderFrame(page)
    const fg = await shoot(page, testInfo, `anchor-catcher-${vp.width}x${vp.height}`, clip, 1, probes)
    expect.soft(bg.record.consistent && fg.record.consistent, '截图应与页内读回一致').toBe(true)
    let sumW = 0
    let sumWY = 0
    const i0 = Math.max(0, Math.floor(stage.left + want.x - 20 - clip.x))
    const i1 = Math.min(fg.img.width - 1, Math.ceil(stage.left + want.x + 20 - clip.x))
    for (let j = 0; j < fg.img.height; j++) {
      for (let i = i0; i <= i1; i++) {
        const a = pixelOf(fg.img, i, j)
        const b = pixelOf(bg.img, i, j)
        const w = (Math.abs(a[0]! - b[0]!) + Math.abs(a[1]! - b[1]!) + Math.abs(a[2]! - b[2]!)) / 3
        sumW += w
        sumWY += w * (clip.y + j + 0.5)
      }
    }
    expect(sumW, '接盘白条在窗口里应有可见差分').toBeGreaterThan(1000)
    const centroidY = sumWY / sumW - stage.top
    expect.soft(Math.abs(centroidY - want.y), `接盘白条像素质心 y ${centroidY.toFixed(2)} 应在官方公式的接盘线 ${want.y.toFixed(2)} 的 ±1 px 内`).toBeLessThanOrEqual(1)
    await showOnlyLayers(page, ['catch-dropped', 'catch-plateStack', 'catch-objects', 'catch-catcher', 'catch-hitExplosion', 'catch-trails'])

    // 3) 遮罩：挂不挂、矩形（Pixi 图形真实的局部包围盒）。
    const pv = predictedVisibleArea(vp.width, vp.height)
    expect.soft(area?.mounted, `${vp.name} 的遮罩应${pv.clips ? '挂上' : '不挂'}`).toBe(pv.clips)
    expect.soft(area?.mode, '产品路径的模式恒为 auto').toBe('auto')
    if (pv.clips) {
      expect.soft(area?.mask ?? null, '挂上时应有遮罩矩形').not.toBeNull()
      if (area?.mask) {
        expect.soft(Math.abs(area.mask.y - pv.top), `遮罩顶边 ${area.mask.y} 应为 ${pv.top}`).toBeLessThan(TOL)
        expect.soft(Math.abs(area.mask.y + area.mask.height - pv.bottom), `遮罩底边 ${area.mask.y + area.mask.height} 应为 ${pv.bottom}`).toBeLessThan(TOL)
        expect.soft(Math.abs(area.mask.x), '遮罩左缘在画布 0').toBeLessThan(TOL)
        expect.soft(Math.abs(area.mask.width - vp.width), '遮罩横向铺满画布（官方：横向不裁，两侧爆炸不能被切掉）').toBeLessThan(TOL)
      }
    } else {
      expect.soft(area?.mask ?? null, '不挂时不应有遮罩矩形').toBeNull()
    }

    await saveJson(testInfo, `anchor-${vp.width}x${vp.height}.json`, { viewport: vp, stage, want, origin, area, node, centroidY, mass: sumW })
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})

/** 高视口里遮罩顶边以上没有物件像素：同一时刻（左 / 右 / 中三个果实各取一帧，果实中心在遮罩顶边之上约 12 px）取背景、强制不挂遮罩、产品路径（自动，挂上）三帧。 */
const TALL = { width: 1000, height: 1000 } as const
const TALL_FRAMES = [
  { name: '左（x = 0，画布上在 playfield 左缘之外伸出）', ...ANCHOR19H.left, side: 'left' as const },
  { name: '右（x = 512，在 playfield 右缘之外伸出）', ...ANCHOR19H.right, side: 'right' as const },
  { name: '中（x = 256）', ...ANCHOR19H.centre, side: 'centre' as const },
]

test('高视口 1000×1000：遮罩顶边以上没有物件像素（有「不挂遮罩」的对照）、顶边以下与不挂时逐像素相同、横向不被裁', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  const stage = await openAnchor(page, TALL.width, TALL.height, -19840)
  const pv = predictedVisibleArea(stage.width, stage.height)
  const o = predictedOrigin(stage.width, stage.height)
  const rows: Record<string, unknown>[] = []
  // 取帧：果实中心在 playfield y = −80 ⇒ 画布 y = 原点 + (−80)·scale = 237.5 − 125 = 112.5，在顶边 125 之上 12.5 px；它的 blob（半径约 55 px）跨过顶边。
  const tOf = (s: number): number => s - ((340 + 80) * 600) / 440 // AR 9：T = 600
  for (const f of TALL_FRAMES) {
    const t = tOf(f.ms)
    await seekPaused(page, t)
    const snap = (await readObjects(page))!
    expect(Math.abs(snap.trackTimeMs - t), `${f.name}：钩子 trackTimeMs ${snap.trackTimeMs} 应为 ${t}`).toBeLessThan(2)
    const fruit = snap.falling.find((e) => e.timeMs === f.ms && e.x === f.x)
    expect(fruit, `${f.name}：前提——果实应已进场`).toBeDefined()
    const wantY = o.y + (340 - (440 * (f.ms - snap.trackTimeMs)) / 600) * o.scale
    expect.soft(Math.abs(fruit!.canvasY - wantY), `${f.name}：果实中心 y 钩子 ${fruit!.canvasY}，独立公式 ${wantY}`).toBeLessThan(1e-3)
    expect.soft(fruit!.canvasY, `${f.name}：前提——果实中心应在遮罩顶边 ${pv.top} 之上`).toBeLessThan(pv.top)
    expect.soft(fruit!.canvasY, `${f.name}：前提——果实上缘应在画布内（否则「被裁」与「出画布」分不开）`).toBeGreaterThan(60)

    // 三帧：clip = 整幅画布宽 × 顶边附近 [20, 260]；探针选画布左上角的平坦背景。
    const clip = { x: stage.left, y: stage.top + 20, width: stage.width, height: 240 }
    const probes: [number, number][] = [[stage.left + 4, clip.y + 4]]
    await setVisibleAreaMode(page, 'off')
    await showOnlyLayers(page, [])
    await waitForNextRenderFrame(page)
    const bg = await shoot(page, testInfo, `tall-${f.side}-bg`, clip, 1, probes)
    await showOnlyLayers(page, ['catch-objects'])
    await waitForNextRenderFrame(page)
    const off = await shoot(page, testInfo, `tall-${f.side}-off`, clip, 1, probes)
    expect.soft((await readVisibleArea(page))?.mounted, '强制 off：遮罩应摘掉').toBe(false)
    await setVisibleAreaMode(page, 'auto')
    await waitForNextRenderFrame(page)
    const on = await shoot(page, testInfo, `tall-${f.side}-auto`, clip, 1, probes)
    const autoArea = await readVisibleArea(page)
    expect.soft(autoArea?.mounted, '产品路径（auto）在 1000×1000 上应挂遮罩').toBe(true)
    expect.soft(bg.record.consistent && off.record.consistent && on.record.consistent, '三帧截图都应与页内读回一致').toBe(true)

    const topRow = Math.ceil(pv.top - clip.y) // 第一个完全在顶边之下的像素行（clip 内行号）
    let aboveOn = 0 // 顶边以上：产品帧与背景帧不同的像素数（要 = 0）
    let aboveOff = 0 // 顶边以上：不挂遮罩帧与背景帧不同的像素数（判别力，要 > 200）
    let belowOnVsOff = 0 // 顶边以下：产品帧与不挂遮罩帧不同的像素数（要 = 0）
    let belowOnVsBg = 0 // 顶边以下：产品帧与背景帧不同的像素数（物件确实露出来，要 > 200）
    let belowOutsideOnVsBg = 0 // 顶边以下、playfield 横向范围之外（x < 原点 x − 2 或 x > 原点 x + 512·scale + 2）的物件像素（横向没被裁，左 / 右果实要 > 0）
    const xLeft = o.x - 2
    const xRight = o.x + 512 * o.scale + 2
    for (let j = 0; j < on.img.height; j++) {
      for (let i = 0; i < on.img.width; i++) {
        const a = pixelOf(on.img, i, j)
        const b = pixelOf(bg.img, i, j)
        const c = pixelOf(off.img, i, j)
        const onVsBg = a.some((v, k) => Math.abs(v - b[k]!) > 0)
        const offVsBg = c.some((v, k) => Math.abs(v - b[k]!) > 0)
        const onVsOff = a.some((v, k) => v !== c[k]!)
        if (j < topRow) {
          if (onVsBg) aboveOn++
          if (offVsBg) aboveOff++
        } else {
          if (onVsOff) belowOnVsOff++
          if (onVsBg) {
            belowOnVsBg++
            const xCss = stage.left + i + 0.5
            if (xCss < xLeft || xCss > xRight) belowOutsideOnVsBg++
          }
        }
      }
    }
    rows.push({ frame: f.name, t, topRow, aboveOn, aboveOff, belowOnVsOff, belowOnVsBg, belowOutsideOnVsBg })
    expect.soft(aboveOff, `${f.name}：前提——不挂遮罩时顶边以上确有物件像素（否则这条断言没有判别力）`).toBeGreaterThan(200)
    expect.soft(aboveOn, `${f.name}：挂遮罩后顶边以上不应有任何物件像素`).toBe(0)
    expect.soft(belowOnVsBg, `${f.name}：前提——顶边以下物件确实露出来（被裁的是上半，不是整个物件消失）`).toBeGreaterThan(200)
    expect.soft(belowOnVsOff, `${f.name}：顶边以下两帧应逐像素相同（遮罩只裁顶边以上）`).toBe(0)
    if (f.side !== 'centre') expect.soft(belowOutsideOnVsBg, `${f.name}：playfield 横向范围之外的物件像素没有被裁（遮罩只裁纵向）`).toBeGreaterThan(20)
  }
  await showOnlyLayers(page, ['catch-dropped', 'catch-plateStack', 'catch-objects', 'catch-catcher', 'catch-hitExplosion', 'catch-trails'])
  await saveJson(testInfo, 'tall-mask.json', { stage, pv, origin: o, rows })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

/** 16:9 下不挂遮罩：不挂时的画面与「强制挂一个覆盖整块画布的遮罩」逐像素相同；挂遮罩确有 draw call 代价，所以「不挂」是真的省。 */
test('16:9 1280×720：不挂遮罩（产品路径）与强制挂整块画布的遮罩逐像素相同；挂遮罩会多出 draw call，不挂则没有', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await page.addInitScript(() => {
    const w = window as unknown as { __owDrawCalls?: () => number; __owDrawCallsReset?: () => void }
    let count = 0
    const proto = (window as unknown as { WebGL2RenderingContext?: { prototype: object } }).WebGL2RenderingContext?.prototype
    if (proto) {
      for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
        const orig = (proto as Record<string, unknown>)[name]
        if (typeof orig !== 'function') continue
        ;(proto as Record<string, unknown>)[name] = function (...args: unknown[]) {
          count++
          return (orig as (...a: unknown[]) => unknown).apply(this, args)
        }
      }
    }
    w.__owDrawCalls = () => count
    w.__owDrawCallsReset = () => {
      count = 0
    }
  })
  const stage = await openAnchor(page, 1280, 720, -19841)
  expect(stage.width).toBe(1280)
  expect(stage.height).toBe(720)
  const natural = await readVisibleArea(page)
  expect.soft(natural?.mounted, '16:9 上产品路径不挂遮罩').toBe(false)

  // 取盘上堆叠 + 打击发光都在的时刻（中果实 S = 4200 被接住后 60 ms）。
  await seekPaused(page, ANCHOR19H.centre.ms + 60)
  await waitForNextRenderFrame(page)
  const clip = { x: stage.left, y: stage.top, width: stage.width, height: stage.height }
  const probes: [number, number][] = [[stage.left + 4, stage.top + 4]]
  const FRAMES = 12
  const perFrame = (): Promise<number> =>
    page.evaluate(
      (frames) =>
        new Promise<number>((resolve) => {
          const w = window as unknown as { __owDrawCalls?: () => number; __owDrawCallsReset?: () => void }
          if (!w.__owDrawCalls || !w.__owDrawCallsReset) return resolve(Number.NaN)
          const marks: number[] = []
          w.__owDrawCallsReset()
          let n = 0
          const tick = (): void => {
            marks.push(w.__owDrawCalls!())
            if (++n <= frames) requestAnimationFrame(tick)
            else {
              const per = marks
                .slice(1)
                .map((v, i) => v - marks[i]!)
                .sort((a, b) => a - b)
              resolve(per[Math.floor(per.length / 2)] ?? Number.NaN)
            }
          }
          requestAnimationFrame(tick)
        }),
      FRAMES,
    )

  const autoCalls = await perFrame()
  const auto = await shoot(page, testInfo, 'wide-auto', clip, 1, probes)
  const auto2 = await shoot(page, testInfo, 'wide-auto-again', clip, 1, probes) // 对照：同一状态连截两次应逐像素相同，否则下面的「逐像素相同」没有判别力
  // 强制挂上：16:9 的 Visible area 顶边 = 0、底边 907.5 > 720 ⇒ 遮罩矩形覆盖整块画布，画面应与不挂时逐像素相同。
  await setVisibleAreaMode(page, 'on')
  await waitForNextRenderFrame(page)
  const forcedArea = await readVisibleArea(page)
  expect.soft(forcedArea?.mounted, '强制 on 时应挂上').toBe(true)
  expect.soft(forcedArea?.mask ?? null, '强制 on 的矩形应覆盖整块画布（顶 0、底 907.5、宽 1280）').not.toBeNull()
  const forcedCalls = await perFrame()
  const forced = await shoot(page, testInfo, 'wide-forced', clip, 1, probes)
  await setVisibleAreaMode(page, 'auto')

  const countDiff = (a: Image, b: Image): number => {
    let d = 0
    for (let j = 0; j < a.height; j++) for (let i = 0; i < a.width; i++) if (pixelOf(a, i, j).some((v, k) => v !== pixelOf(b, i, j)[k]!)) d++
    return d
  }
  const controlDiff = countDiff(auto.img, auto2.img)
  const forcedDiff = countDiff(auto.img, forced.img)
  expect.soft(controlDiff, '对照：同一状态连截两次应逐像素相同').toBe(0)
  expect.soft(forcedDiff, '不挂遮罩与挂整块画布遮罩：截图应逐像素相同').toBe(0)
  expect.soft(Number.isFinite(autoCalls) && Number.isFinite(forcedCalls), 'draw call 计数应有效').toBe(true)
  expect.soft(forcedCalls, `挂遮罩应多出 draw call（stencil 通道）：不挂 ${autoCalls}，挂 ${forcedCalls}——若相等，则「4:3 及更宽不挂遮罩」没有省下任何东西`).toBeGreaterThan(autoCalls)
  await saveJson(testInfo, 'wide-perf.json', { autoCalls, forcedCalls, controlDiff, forcedDiff, natural, forcedArea })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
