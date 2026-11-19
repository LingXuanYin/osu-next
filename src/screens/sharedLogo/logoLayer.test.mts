// 共享 logo 层的单测（seam：`createLogoLayer` 的 claim / frame / release / clickTarget）。
//
// 层把占位登记（logoSlot）、交接计划（logoHandoff）、时钟拼在一起：新持有者认领时按「上一个持有者最后一帧」取计划，
// 之后每帧 `frame(now)` 给出 logo 的圆心、直径、scale、alpha。这里验的是拼装：认领顺序、释放语义、点击门、状态补间、淡出。
// 期望值是官方曲线的闭式（InSine = 1-cos(pπ/2)，OutQuint = 1-(1-p)^5，In = p²），不调用被测模块。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLogoLayer } from './logoLayer.ts'
import type { LogoGeometry, LogoOwner } from './logoHandoff.ts'
import type { LogoSlot } from './logoSlot.ts'

const inSine = (p: number) => 1 - Math.cos((p * Math.PI) / 2)
const outQuint = (p: number) => 1 - (1 - p) ** 5
const lerp = (a: number, b: number, k: number) => a + (b - a) * k

const CENTRE = { cx: 640, cy: 360 }
/** 每单位 scale 的直径（主菜单口径）。 */
const BASE = 200

interface FakeSlot extends LogoSlot {
  geo: LogoGeometry | null
  key: string
  dim: boolean
  activated: number
}

function slot(owner: LogoOwner, geo: LogoGeometry, extra: Partial<LogoSlot> = {}): FakeSlot {
  const s: FakeSlot = {
    owner,
    geo,
    key: 'rest',
    dim: false,
    activated: 0,
    input: 'click',
    disabled: false,
    geometry: () => s.geo,
    stateKey: () => s.key,
    dimmed: () => s.dim,
    onActivate: () => {
      s.activated++
    },
    ...extra,
  }
  return s
}

function geo(cx: number, cy: number, restScale: number, perScale = BASE): LogoGeometry {
  return { cx, cy, visualDiameterAtRest: perScale * restScale, restScale }
}

function near(actual: number, want: number, label: string): void {
  assert.ok(Math.abs(actual - want) < 1e-6, `${label}：应为 ${want}，实际 ${actual}`)
}

function setup() {
  const clock = { t: 1000 }
  const layer = createLogoLayer({ now: () => clock.t })
  return { clock, layer }
}

test('第一次认领：没有上一个持有者，logo 立刻停在静止几何，alpha 1，不需要先过一帧', () => {
  const { layer } = setup()
  const intro = slot('intro', geo(CENTRE.cx, CENTRE.cy, 1))
  layer.claim(intro)
  const f = layer.frame(1000, CENTRE)
  assert.ok(f)
  near(f.cx, 640, 'cx')
  near(f.scale, 1, 'scale')
  near(f.alpha, 1, 'alpha')
  near(f.diameter, 200, 'diameter')
})

test('片头 → 主菜单（intro 报告的最后一帧是屏心、scale 1、alpha 1）：主菜单到达后 logo 不动不闪，alpha 保持 1', () => {
  const { layer, clock } = setup()
  layer.claim(slot('intro', geo(CENTRE.cx, CENTRE.cy, 1)))
  layer.frame(1000, CENTRE)
  clock.t = 1010
  layer.claim(slot('menu', geo(CENTRE.cx, CENTRE.cy, 1)))
  for (const t of [1010, 1050, 1200]) {
    const f = layer.frame(t, CENTRE)!
    near(f.alpha, 1, `alpha t=${t}`)
    near(f.scale, 1, `scale t=${t}`)
    near(f.cx, 640, `cx t=${t}`)
  }
})

test('主菜单 → 选歌页（H1）：认领那一刻起算；0-300 跟随主菜单几何淡出缩小，300 起在页脚淡入放大，540 到位', () => {
  const { layer, clock } = setup()
  const menu = slot('menu', geo(500, 360, 0.5))
  layer.claim(menu)
  layer.frame(1000, CENTRE)
  clock.t = 2000
  const select = slot('select', geo(1100, 600, 0.4, 432))
  layer.claim(select)

  const f0 = layer.frame(2000, CENTRE)!
  near(f0.cx, 500, 'H1 t=0 cx')
  near(f0.alpha, 1, 'H1 t=0 alpha')

  const f240 = layer.frame(2240, CENTRE)!
  near(f240.alpha, 1 - inSine(0.8), 'H1 t=240 alpha')
  near(f240.scale, 0.5 - 0.3 * inSine(0.8), 'H1 t=240 scale')
  near(f240.cx, 500, 'H1 t=240 cx（仍跟随主菜单）')

  // 主菜单还在退场、它的几何在动（按钮行左移）：logo 跟着走。
  menu.geo = geo(300, 360, 0.5)
  near(layer.frame(2250, CENTRE)!.cx, 300, 'H1 t=250 cx 跟随移动的主菜单')

  const f300 = layer.frame(2300, CENTRE)!
  near(f300.cx, 1100, 'H1 t=300 cx 贴住页脚')
  near(f300.alpha, 0, 'H1 t=300 alpha')
  near(f300.scale, 0.2, 'H1 t=300 scale')

  const f420 = layer.frame(2420, CENTRE)!
  near(f420.alpha, outQuint(0.5), 'H1 t=420 alpha')
  near(f420.scale, 0.2 + 0.2 * outQuint(0.5), 'H1 t=420 scale')
  // 直径的每单位基准跟着 scale 的进度从主菜单的 200 走到选歌页的 432（两屏的像素基准不同，不能在可见的那一帧突变）。
  near(f420.diameter, (200 + (432 - 200) * outQuint(0.5)) * (0.2 + 0.2 * outQuint(0.5)), 'H1 t=420 diameter 基准按 scale 进度换')

  const f540 = layer.frame(2540, CENTRE)!
  near(f540.alpha, 1, 'H1 t=540 alpha')
  near(f540.scale, 0.4, 'H1 t=540 scale')
  near(f540.diameter, 432 * 0.4, 'H1 t=540 diameter')
})

test('占位被移动：选歌页就位之后页脚占位换了位置（视口变化、页脚隐藏），下一帧 logo 就在新位置', () => {
  const { layer, clock } = setup()
  layer.claim(slot('menu', geo(500, 360, 0.5)))
  layer.frame(1000, CENTRE)
  clock.t = 2000
  const select = slot('select', geo(1100, 600, 0.4, 432))
  layer.claim(select)
  layer.frame(2600, CENTRE)
  select.geo = geo(900, 700, 0.4, 400)
  const f = layer.frame(2616, CENTRE)!
  near(f.cx, 900, 'cx')
  near(f.cy, 700, 'cy')
  near(f.diameter, 160, 'diameter')
})

test('认领与释放的先后无关：新持有者先认领、旧持有者后释放，当前持有者仍是新的', () => {
  const { layer, clock } = setup()
  const menu = slot('menu', geo(500, 360, 0.5))
  const menuClaim = layer.claim(menu)
  layer.frame(1000, CENTRE)
  clock.t = 2000
  const select = slot('select', geo(1100, 600, 0.4, 432))
  layer.claim(select)
  menuClaim.release()
  assert.equal(layer.current()?.owner, 'select')
  near(layer.frame(2540, CENTRE)!.alpha, 1, 'alpha 终点')
})

test('过渡屏放行没有后继（进游玩）：150 ms OutQuint 淡出，scale ×0.8 用 600 ms；位置冻结在释放时的占位', () => {
  const { layer, clock } = setup()
  layer.claim(slot('select', geo(1100, 600, 0.4, 432)))
  layer.frame(1000, CENTRE)
  clock.t = 2000
  const loader = slot('loader', geo(640, 200, 0.15, 432), { input: 'hover' })
  const claim = layer.claim(loader)
  layer.frame(2000, CENTRE)
  layer.frame(3000, CENTRE) // 过渡屏稳定在标题上方
  clock.t = 4000
  claim.release()
  loader.geo = null // 过渡屏已卸载，占位没了
  const f75 = layer.frame(4075, CENTRE)!
  near(f75.alpha, 1 - outQuint(0.5), 'release t=75 alpha')
  near(f75.cx, 640, 'release t=75 cx 冻结')
  near(f75.cy, 200, 'release t=75 cy 冻结')
  const f150 = layer.frame(4150, CENTRE)!
  near(f150.alpha, 0, 'release t=150 alpha')
  const f600 = layer.frame(4600, CENTRE)!
  near(f600.scale, 0.15 * 0.8, 'release t=600 scale')
  assert.equal(layer.current(), null)
})

test('游玩、结算之后回到选歌页（resume）：上一个持有者是已经淡到 0 的过渡屏，alpha 不过 0.8 的门：瞬时贴住页脚，240 ms 淡入放大', () => {
  const { layer, clock } = setup()
  layer.claim(slot('select', geo(1100, 600, 0.4, 432)))
  layer.frame(1000, CENTRE)
  clock.t = 2000
  const loader = slot('loader', geo(640, 200, 0.15, 432), { input: 'hover' })
  const claim = layer.claim(loader)
  layer.frame(2000, CENTRE)
  layer.frame(3000, CENTRE)
  clock.t = 4000
  claim.release()
  loader.geo = null
  layer.frame(4700, CENTRE)
  clock.t = 9000
  layer.claim(slot('select', geo(1100, 600, 0.4, 432), { arrival: 'resume' }))
  const f0 = layer.frame(9000, CENTRE)!
  near(f0.cx, 1100, 'resume t=0 cx 瞬时贴住')
  near(f0.alpha, 0, 'resume t=0 alpha')
  near(f0.scale, 0.2, 'resume t=0 scale')
  const f120 = layer.frame(9120, CENTRE)!
  near(f120.alpha, outQuint(0.5), 'resume t=120 alpha')
  near(layer.frame(9240, CENTRE)!.scale, 0.4, 'resume t=240 scale')
})

test('选歌页没有声明到达方式、上一个持有者是过渡屏：层按「从子屏回来」处理（resume），与显式 resume 的帧逐帧相同；上一个持有者是主菜单时仍是 enter', () => {
  function afterLoader(selectExtra: Partial<LogoSlot>) {
    const { layer, clock } = setup()
    layer.claim(slot('select', geo(1100, 600, 0.4, 432)))
    layer.frame(1000, CENTRE)
    clock.t = 2000
    const loader = slot('loader', geo(640, 200, 0.15, 432), { input: 'hover' })
    const claim = layer.claim(loader)
    layer.frame(2000, CENTRE)
    layer.frame(3000, CENTRE)
    clock.t = 4000
    claim.release()
    loader.geo = null
    layer.frame(4700, CENTRE)
    clock.t = 9000
    layer.claim(slot('select', geo(1100, 600, 0.4, 432), selectExtra))
    return layer
  }
  const inferred = afterLoader({})
  const explicit = afterLoader({ arrival: 'resume' })
  for (const dt of [0, 60, 120, 240]) {
    const a = inferred.frame(9000 + dt, CENTRE)!
    const b = explicit.frame(9000 + dt, CENTRE)!
    near(a.cx, b.cx, `resume 推断 t=${dt} cx`)
    near(a.alpha, b.alpha, `resume 推断 t=${dt} alpha`)
    near(a.scale, b.scale, `resume 推断 t=${dt} scale`)
  }
  // 从主菜单来仍是 enter：认领后 0-300 ms 由主菜单持有（H1），alpha 此刻不是 resume 的 0 → outgoing 的淡出值
  const { layer, clock } = setup()
  layer.claim(slot('menu', geo(500, 360, 0.5)))
  layer.frame(1000, CENTRE)
  clock.t = 1100
  layer.claim(slot('select', geo(1100, 600, 0.4, 432)))
  const f = layer.frame(1100, CENTRE)!
  near(f.cx, 500, 'enter：t=0 仍在主菜单几何')
})

test('快速重开：前一个持有者（过渡屏）最后一帧 alpha 为 0，新过渡屏的 alpha 从 0 起，500 ms 之后才开始升（取上一帧，不是 1）', () => {
  const { layer, clock } = setup()
  layer.claim(slot('select', geo(1100, 600, 0.4, 432)))
  layer.frame(1000, CENTRE)
  clock.t = 2000
  const loader = slot('loader', geo(640, 200, 0.15, 432), { input: 'hover' })
  const claim = layer.claim(loader)
  layer.frame(2000, CENTRE)
  layer.frame(3000, CENTRE)
  clock.t = 4000
  claim.release()
  loader.geo = null
  layer.frame(4700, CENTRE) // 淡出走完，alpha 0
  clock.t = 6000
  layer.claim(slot('loader', geo(640, 200, 0.15, 432), { input: 'hover', arrival: 'quickRestart' }))
  near(layer.frame(6000, CENTRE)!.alpha, 0, 'quick t=0')
  near(layer.frame(6400, CENTRE)!.alpha, 0, 'quick t=400')
  near(layer.frame(6675, CENTRE)!.alpha, 0.5, 'quick t=675')
  near(layer.frame(6850, CENTRE)!.alpha, 1, 'quick t=850')
})

test('点击门：交接里主菜单仍持有的 0-300 ms 不接收点击；之后 alpha 大于 0.2 才接收；hover 型占位永远不算点击', () => {
  const { layer, clock } = setup()
  layer.claim(slot('menu', geo(500, 360, 0.5)))
  layer.frame(1000, CENTRE)
  clock.t = 2000
  const select = slot('select', geo(1100, 600, 0.4, 432))
  layer.claim(select)
  layer.frame(2100, CENTRE)
  assert.equal(layer.clickTarget(2100), null, '持有期内不接收')
  layer.frame(2300, CENTRE) // alpha 0
  assert.equal(layer.clickTarget(2300), null, 'alpha 0 不接收')
  layer.frame(2400, CENTRE) // alpha = OutQuint(100/240) ≈ 0.94? 先确认越过 0.2
  assert.equal(layer.clickTarget(2400), select, 'alpha > 0.2 接收，目标是选歌页')
  ;(select as { disabled: boolean }).disabled = true
  assert.equal(layer.clickTarget(2400), null, 'disabled 不接收')

  // hover 型
  const { layer: l2, clock: c2 } = setup()
  l2.claim(slot('select', geo(1100, 600, 0.4, 432)))
  l2.frame(1000, CENTRE)
  c2.t = 2000
  l2.claim(slot('loader', geo(640, 200, 0.15, 432), { input: 'hover' }))
  l2.frame(3000, CENTRE)
  assert.equal(l2.clickTarget(3000), null, 'hover 型不算点击')
})

test('主菜单状态补间：Initial → TopLevel 时位置与 scale 按 200 ms In（t²）走到 TopLevel 几何，目标每帧重读', () => {
  const { layer, clock } = setup()
  const menu = slot('menu', geo(640, 360, 1), { stateTween: { ms: 200, easing: 2 } })
  menu.key = 'Initial'
  layer.claim(menu)
  layer.frame(1000, CENTRE)
  clock.t = 2000
  menu.geo = geo(480, 360, 0.5)
  menu.key = 'TopLevel'
  near(layer.frame(2000, CENTRE)!.scale, 1, 't=0 scale 还在起点')
  const f100 = layer.frame(2100, CENTRE)!
  near(f100.scale, lerp(1, 0.5, 0.25), 't=100 scale（In(0.5) = 0.25）')
  near(f100.cx, lerp(640, 480, 0.25), 't=100 cx')
  menu.geo = geo(440, 360, 0.5) // 目标在动：终点跟着变
  const f200 = layer.frame(2200, CENTRE)!
  near(f200.scale, 0.5, 't=200 scale')
  near(f200.cx, 440, 't=200 cx 到达最新的目标')
  near(f200.diameter, 100, 't=200 diameter')
})

// 117（A-16）：官方 `ButtonSystem.cs:462-475` 回 Initial 时 `Scheduler.AddDelayed(…, buttonArea.Alpha * 150)`，TopLevel 时 buttonArea.Alpha 恒为 1 ⇒
// 先停 150 ms（logo 留在原处），再 MoveTo / ScaleTo 800 ms OutExpo。OutExpo = 1 − 2^(−10p) + 2^(−10)·p（framework DefaultEasingFunction.cs:104-105）。
test('主菜单状态补间带延迟：TopLevel → Initial 先原地停 150 ms，再 800 ms OutExpo 回屏心、scale 1；延迟里再展开就从原处起', () => {
  const outExpo = (p: number): number => 1 - 2 ** (-10 * p) + 2 ** -10 * p
  const { layer, clock } = setup()
  const menu = slot('menu', geo(480, 360, 0.5))
  // 与主菜单的占位同一写法：状态键变的那一刻读到的是「刚进入的那个状态」的补间（`MainMenu.svelte` 的 `stateTween` getter）。
  Object.defineProperty(menu, 'stateTween', {
    get: () => (menu.key === 'Initial' ? { ms: 800, easing: 19, delayMs: 150 } : { ms: 200, easing: 2 }),
  })
  menu.key = 'TopLevel'
  layer.claim(menu)
  layer.frame(1000, CENTRE)
  clock.t = 2000
  menu.geo = geo(640, 360, 1)
  menu.key = 'Initial'
  near(layer.frame(2000, CENTRE)!.cx, 480, 't=0 原处')
  const f149 = layer.frame(2149, CENTRE)!
  near(f149.cx, 480, 't=149 仍在原处')
  near(f149.scale, 0.5, 't=149 scale 未变')
  const f550 = layer.frame(2550, CENTRE)!
  near(f550.scale, lerp(0.5, 1, outExpo(400 / 800)), 't=550 scale（延迟后 400 ms）')
  near(f550.cx, lerp(480, 640, outExpo(400 / 800)), 't=550 cx')
  near(layer.frame(2950, CENTRE)!.scale, 1, 't=950 到位')
  // 第二段：收起后 100 ms（还在延迟里）又展开——新补间从原处（480、0.5）起。
  menu.geo = geo(480, 360, 0.5)
  menu.key = 'TopLevel'
  layer.frame(3000, CENTRE)
  near(layer.frame(3300, CENTRE)!.cx, 480, '再次展开到位')
  menu.geo = geo(640, 360, 1)
  menu.key = 'Initial'
  layer.frame(4000, CENTRE)
  near(layer.frame(4100, CENTRE)!.cx, 480, '收起后 100 ms 仍在原处')
  menu.geo = geo(480, 360, 0.5)
  menu.key = 'TopLevel'
  near(layer.frame(4100, CENTRE)!.cx, 480, '延迟里展开：起点仍是原处')
  near(layer.frame(4300, CENTRE)!.cx, 480, '展开到位，没有被收起那一段带走')
})

test('Impact：Initial → TopLevel 且切换时 logo 缩放大于 0.6，200 ms 后触发；缩放不大于 0.6 不触发', () => {
  const { layer, clock } = setup()
  const menu = slot('menu', geo(640, 360, 1), { stateTween: { ms: 200, easing: 2 } })
  menu.key = 'Initial'
  layer.claim(menu)
  layer.frame(1000, CENTRE)
  assert.equal(layer.impactStartMs(), null)
  clock.t = 2000
  menu.key = 'TopLevel'
  menu.geo = geo(480, 360, 0.5)
  layer.frame(2000, CENTRE)
  assert.equal(layer.impactStartMs(), 2200, '缩放 1 > 0.6：切换后 200 ms')

  // 收起再展开（官方没有「首次」条件）：缩回 1 之后再次展开照样触发。
  clock.t = 3000
  menu.key = 'Initial'
  menu.geo = geo(640, 360, 1)
  layer.frame(3000, CENTRE)
  layer.frame(3300, CENTRE)
  clock.t = 4000
  menu.key = 'TopLevel'
  menu.geo = geo(480, 360, 0.5)
  layer.frame(4000, CENTRE)
  assert.equal(layer.impactStartMs(), 4200, '再次展开也触发')

  // 展开中途（缩放已经 ≤ 0.6）又收起再展开：不触发。
  const { layer: l2, clock: c2 } = setup()
  const m2 = slot('menu', geo(640, 360, 1), { stateTween: { ms: 200, easing: 2 } })
  m2.key = 'Initial'
  l2.claim(m2)
  l2.frame(1000, CENTRE)
  c2.t = 2000
  m2.key = 'TopLevel'
  m2.geo = geo(480, 360, 0.5)
  l2.frame(2000, CENTRE)
  l2.frame(2200, CENTRE) // 缩放 0.5
  c2.t = 2300
  m2.key = 'Initial'
  m2.geo = geo(640, 360, 1)
  l2.frame(2300, CENTRE) // 收起开始，缩放 0.5
  c2.t = 2310
  m2.key = 'TopLevel'
  m2.geo = geo(480, 360, 0.5)
  l2.frame(2310, CENTRE)
  assert.equal(l2.impactStartMs(), 2200, '缩放 0.5 ≤ 0.6：这次不触发，仍是上一次的 2200')
})

test('Mods 浮层：dimmed 为真时 alpha 200 ms OutQuint 淡到 0，取消后淡回 1', () => {
  const { layer, clock } = setup()
  const select = slot('select', geo(1100, 600, 0.4, 432))
  layer.claim(select)
  layer.frame(1000, CENTRE)
  clock.t = 2000
  select.dim = true
  near(layer.frame(2000, CENTRE)!.alpha, 1, 'dim t=0')
  near(layer.frame(2100, CENTRE)!.alpha, 1 - outQuint(0.5), 'dim t=100')
  near(layer.frame(2200, CENTRE)!.alpha, 0, 'dim t=200')
  clock.t = 3000
  select.dim = false
  layer.frame(3000, CENTRE)
  near(layer.frame(3100, CENTRE)!.alpha, outQuint(0.5), 'undim t=100')
  near(layer.frame(3200, CENTRE)!.alpha, 1, 'undim t=200')
})

test('官方没有列出的组合（过渡屏 → 主菜单）不抛错：就地贴住，alpha 与 scale 走到静止值', () => {
  const { layer, clock } = setup()
  layer.claim(slot('select', geo(1100, 600, 0.4, 432)))
  layer.frame(1000, CENTRE)
  clock.t = 2000
  const loader = slot('loader', geo(640, 200, 0.15, 432), { input: 'hover' })
  layer.claim(loader)
  layer.frame(3000, CENTRE)
  clock.t = 4000
  layer.claim(slot('menu', geo(640, 360, 1)))
  const f = layer.frame(4300, CENTRE)!
  near(f.cx, 640, 'cx')
  near(f.scale, 1, 'scale')
  near(f.alpha, 1, 'alpha')
})

test('主菜单回到 Initial（scale 1）时 select → menu 的 scale 终点是 1', () => {
  const { layer, clock } = setup()
  layer.claim(slot('select', geo(1100, 600, 0.4, 432)))
  layer.frame(1000, CENTRE)
  clock.t = 2000
  layer.claim(slot('menu', geo(640, 360, 1)))
  const f = layer.frame(2000 + 120 + 200, CENTRE)!
  near(f.scale, 1, 'scale')
  near(f.alpha, 1, 'alpha')
  near(f.diameter, 200, 'diameter')
})

test('最近一帧的值就是下一个持有者的起点：frame() 每次都登记', () => {
  const { layer, clock } = setup()
  layer.claim(slot('select', geo(1100, 600, 0.4, 432)))
  layer.frame(1000, CENTRE)
  clock.t = 2000
  const loader = slot('loader', geo(640, 200, 0.15, 432), { input: 'hover' })
  layer.claim(loader)
  const mid = layer.frame(2150, CENTRE)!
  assert.ok(mid.cy > 200 && mid.cy < 600, '交接中途的位置在两个占位之间')
})

/** 包一层 `geometry()`，数它被调了几次。 */
function countReads(s: FakeSlot): { n: number } {
  const counter = { n: 0 }
  const inner = s.geometry
  s.geometry = () => {
    counter.n++
    return inner()
  }
  return counter
}

test('268：认领不读占位几何（屏幕挂载时不强制同步布局），几何留到下一帧读；交接从认领那一刻起算，与当场读的帧逐帧相同', () => {
  const run = (frameAtClaim: boolean) => {
    const { layer, clock } = setup()
    layer.claim(slot('select', geo(1100, 600, 0.4, 432)))
    layer.frame(1000, CENTRE)
    clock.t = 2000
    const loader = slot('loader', geo(640, 200, 0.15, 432), { input: 'hover' })
    const counter = countReads(loader)
    layer.claim(loader)
    const readsAtClaim = counter.n
    if (frameAtClaim) layer.frame(2000, CENTRE)
    // 下一帧在 16 ms 之后（认领发生在挂载的任务里，下一次 rAF 才读）。
    const frames = [2016, 2150, 2400, 3000].map((t) => layer.frame(t, CENTRE)!)
    return { readsAtClaim, frames }
  }
  const lazy = run(false)
  assert.equal(lazy.readsAtClaim, 0, '认领时不调 geometry()')
  assert.deepEqual(lazy.frames, run(true).frames)
})

test('268：第一次认领（没有上一个持有者）当场定：片头认领后同一个任务里主菜单就认领，中间没有帧，主菜单照样拿到片头的静止帧作起点', () => {
  const { layer } = setup()
  layer.claim(slot('intro', geo(CENTRE.cx, CENTRE.cy, 1)))
  const menu = layer.claim(slot('menu', geo(CENTRE.cx, CENTRE.cy, 1)))
  assert.ok(menu.handoffFrom)
  assert.equal(menu.handoffFrom.owner, 'intro')
  near(menu.handoffFrom.last.cx, 640, 'cx')
  near(menu.handoffFrom.last.alpha, 1, 'alpha')
})
