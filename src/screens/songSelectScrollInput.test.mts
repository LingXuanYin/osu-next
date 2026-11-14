// 43m-b（第一段）：`songSelectScrollInput.ts` 的单测。期望值全部手算（算式写在用例里），不 import 被测的常数——
// 常数单独用「钉」用例对着官方源码里的字面值（`OsuScrollContainer.cs:74`、`BeatmapCarousel.cs:101`、`Carousel.ScrollContainer.cs:106,247` 等）核一遍。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ABSOLUTE_SCROLL_DECAY_PER_MS,
  JUMP_DECAY_PER_MS,
  SCROLLBAR_MIN_SIZE_UNITS,
  SCROLLBAR_PADDING_BOTTOM_UNITS,
  SCROLLBAR_PADDING_TOP_UNITS,
  WHEEL_LINE_PX,
  absoluteScrollTarget,
  approachTarget,
  canStartAbsoluteScroll,
  createAbsoluteScrollSession,
  gestureGateOpen,
  inLeftSideArea,
  routeWheel,
  wheelDeltaPx,
  type AbsoluteScrollStartInput,
  type GestureGate,
  type PointerRegion,
  type WheelInput,
} from './songSelectScrollInput.ts'

const OPEN: GestureGate = { defaultPrevented: false, overlayOpen: false, starting: false }

function approx(actual: number | null, expected: number, tolerance = 1e-9, what = ''): void {
  assert.notEqual(actual, null, `${what} 不该是 null`)
  assert.ok(Math.abs((actual as number) - expected) <= tolerance, `${what} 期望 ${expected}，得到 ${actual}`)
}

// ---- 常数钉 -----------------------------------------------------------------------------------------------

test('常数对官方字面值：居中跳转 0.01、绝对滚动 0.02、留白 5 与 70、滚动条最小高 30、一行 40 px', () => {
  assert.equal(JUMP_DECAY_PER_MS, 0.01) // 框架 ScrollContainer.cs:110
  assert.equal(ABSOLUTE_SCROLL_DECAY_PER_MS, 0.02) // OsuScrollContainer.cs:74
  assert.equal(SCROLLBAR_PADDING_TOP_UNITS, 5) // Carousel.ScrollContainer.cs:106
  assert.equal(SCROLLBAR_PADDING_BOTTOM_UNITS, 70) // BeatmapCarousel.cs:101
  assert.equal(SCROLLBAR_MIN_SIZE_UNITS, 30) // Carousel.ScrollContainer.cs:247：SCROLL_BAR_WIDTH(10) * 3
  assert.equal(WHEEL_LINE_PX, 40)
})

// ---- 总闸 -------------------------------------------------------------------------------------------------

test('总闸：三个条件任一成立就关', () => {
  assert.equal(gestureGateOpen(OPEN), true)
  assert.equal(gestureGateOpen({ ...OPEN, defaultPrevented: true }), false)
  assert.equal(gestureGateOpen({ ...OPEN, overlayOpen: true }), false)
  assert.equal(gestureGateOpen({ ...OPEN, starting: true }), false)
})

// ---- deltaMode --------------------------------------------------------------------------------------------

test('deltaMode：像素原样；行 × 40；页 × 视口高；未知模式按像素；负数保号', () => {
  assert.equal(wheelDeltaPx(120, 0, 450), 120)
  assert.equal(wheelDeltaPx(-100, 0, 450), -100)
  assert.equal(wheelDeltaPx(3, 1, 450), 120) // 3 行 × 40
  assert.equal(wheelDeltaPx(-2, 1, 450), -80)
  assert.equal(wheelDeltaPx(1, 2, 450), 450) // 1 页 = 视口高
  assert.equal(wheelDeltaPx(0.5, 2, 450), 225)
  assert.equal(wheelDeltaPx(7, 9, 450), 7) // 未知模式
})

// ---- 左列矩形 ---------------------------------------------------------------------------------------------

test('左列矩形：右缘严格小于、上沿含、下沿不含', () => {
  const area = { rightPx: 500, top: 100, bottom: 600 }
  assert.equal(inLeftSideArea(0, 100, area), true)
  assert.equal(inLeftSideArea(499.9, 599.9, area), true)
  assert.equal(inLeftSideArea(500, 300, area), false) // x == rightPx 在外
  assert.equal(inLeftSideArea(800, 300, area), false)
  assert.equal(inLeftSideArea(300, 99.9, area), false) // 上沿之外
  assert.equal(inLeftSideArea(300, 100, area), true) // 上沿含
  assert.equal(inLeftSideArea(300, 600, area), false) // 下沿不含
})

// ---- 滚轮路由 ---------------------------------------------------------------------------------------------

function wheel(overrides: Partial<WheelInput>): WheelInput {
  return {
    deltaY: 120,
    deltaMode: 0,
    altKey: false,
    ctrlKey: false,
    shiftKey: false,
    metaKey: false,
    region: 'open',
    hasScrollableAncestor: false,
    pageHeightPx: 450,
    gate: OPEN,
    ...overrides,
  }
}

const IGNORE = { kind: 'ignore' } as const
const SUPPRESS = { kind: 'suppress' } as const

test('滚轮：闸没开（defaultPrevented / 浮层 / starting）一律不处理，哪怕是 open 区的纯滚轮', () => {
  assert.deepEqual(routeWheel(wheel({ gate: { ...OPEN, defaultPrevented: true } })), IGNORE)
  assert.deepEqual(routeWheel(wheel({ gate: { ...OPEN, overlayOpen: true } })), IGNORE)
  assert.deepEqual(routeWheel(wheel({ gate: { ...OPEN, starting: true } })), IGNORE)
  // 闸没开时 Alt 也不拦。
  assert.deepEqual(routeWheel(wheel({ altKey: true, region: 'list', gate: { ...OPEN, overlayOpen: true } })), IGNORE)
})

test('滚轮：outside（页脚等）与 controls（筛选栏）不处理，纯滚轮与 Alt 都一样', () => {
  for (const region of ['outside', 'controls'] as const) {
    assert.deepEqual(routeWheel(wheel({ region })), IGNORE, `${region} 纯滚轮`)
    assert.deepEqual(routeWheel(wheel({ region, altKey: true })), IGNORE, `${region} Alt`)
  }
})

test('滚轮：没有纵向位移（0 / NaN）不处理，Alt 也不拦', () => {
  assert.deepEqual(routeWheel(wheel({ deltaY: 0 })), IGNORE)
  assert.deepEqual(routeWheel(wheel({ deltaY: 0, altKey: true, region: 'list' })), IGNORE)
  assert.deepEqual(routeWheel(wheel({ deltaY: Number.NaN })), IGNORE)
})

test('滚轮：Alt 在 list / left / open 三个区都是 suppress（官方 Alt 让给音量），加别的修饰键也一样', () => {
  for (const region of ['list', 'left', 'open'] as const) {
    assert.deepEqual(routeWheel(wheel({ region, altKey: true })), SUPPRESS, `${region} Alt`)
    assert.deepEqual(routeWheel(wheel({ region, altKey: true, ctrlKey: true })), SUPPRESS, `${region} Ctrl+Alt`)
    assert.deepEqual(routeWheel(wheel({ region, altKey: true, deltaY: -100 })), SUPPRESS, `${region} Alt 向上`)
  }
})

test('滚轮：Ctrl / Shift / Meta 在 list / left / open 都不处理（浏览器缩放、横向滚动；不转发）', () => {
  for (const region of ['list', 'left', 'open'] as const) {
    assert.deepEqual(routeWheel(wheel({ region, ctrlKey: true })), IGNORE, `${region} Ctrl`)
    assert.deepEqual(routeWheel(wheel({ region, shiftKey: true })), IGNORE, `${region} Shift`)
    assert.deepEqual(routeWheel(wheel({ region, metaKey: true })), IGNORE, `${region} Meta`)
  }
})

test('滚轮：纯滚轮在 list 内原生滚（不处理，免得转发再叠一次）；在 left 吞（不转发也不拦原生）', () => {
  assert.deepEqual(routeWheel(wheel({ region: 'list' })), IGNORE)
  assert.deepEqual(routeWheel(wheel({ region: 'left' })), IGNORE)
})

test('滚轮：open 区的纯滚轮：有自己能滚的祖先不转发；否则转发，位移按 deltaMode 换算', () => {
  assert.deepEqual(routeWheel(wheel({ hasScrollableAncestor: true })), IGNORE)
  assert.deepEqual(routeWheel(wheel({ deltaY: 120 })), { kind: 'forward', deltaPx: 120 })
  assert.deepEqual(routeWheel(wheel({ deltaY: -100 })), { kind: 'forward', deltaPx: -100 })
  assert.deepEqual(routeWheel(wheel({ deltaY: 3, deltaMode: 1 })), { kind: 'forward', deltaPx: 120 }) // 3 行
  assert.deepEqual(routeWheel(wheel({ deltaY: 1, deltaMode: 2, pageHeightPx: 450 })), { kind: 'forward', deltaPx: 450 }) // 1 页
})

// ---- 右键开始条件 -----------------------------------------------------------------------------------------

function start(overrides: Partial<AbsoluteScrollStartInput>): AbsoluteScrollStartInput {
  return { button: 2, region: 'open', onPanel: false, onInteractive: false, inContextMenuHost: false, gate: OPEN, ...overrides }
}

test('右键开始条件：空白处（open / list）右键开始', () => {
  assert.equal(canStartAbsoluteScroll(start({})), true)
  assert.equal(canStartAbsoluteScroll(start({ region: 'list' })), true)
})

test('右键开始条件：不是右键（0 / 1）不开始', () => {
  assert.equal(canStartAbsoluteScroll(start({ button: 0 })), false)
  assert.equal(canStartAbsoluteScroll(start({ button: 1 })), false)
})

test('右键开始条件：outside / controls / left 三个区不开始', () => {
  for (const region of ['outside', 'controls', 'left'] as PointerRegion[]) assert.equal(canStartAbsoluteScroll(start({ region })), false, region)
})

test('右键开始条件：面板上、可交互元素上、[data-has-context-menu] 内各自单独就不开始（官方 Panel 是 IHasContextMenu）', () => {
  assert.equal(canStartAbsoluteScroll(start({ onPanel: true })), false)
  assert.equal(canStartAbsoluteScroll(start({ onInteractive: true })), false)
  assert.equal(canStartAbsoluteScroll(start({ inContextMenuHost: true })), false)
})

test('右键开始条件：闸没开（defaultPrevented / 浮层 / starting）不开始', () => {
  assert.equal(canStartAbsoluteScroll(start({ gate: { ...OPEN, defaultPrevented: true } })), false)
  assert.equal(canStartAbsoluteScroll(start({ gate: { ...OPEN, overlayOpen: true } })), false)
  assert.equal(canStartAbsoluteScroll(start({ gate: { ...OPEN, starting: true } })), false)
})

// ---- 绝对滚动目标 -----------------------------------------------------------------------------------------
//
// 手算（u = 1）：视口 V = 600，内容 C = 3000。
//   E = 3000 − 600 = 2400；视口/内容 = 0.2，最小比例 min(30/600, 1) = 0.05 ⇒ 滚动条高 bar = 0.2 × 600 = 120；
//   M = 600 − 120 = 480；分母 M − (5 + 70) = 405。
//   F(p) = 2400 × (p − 5) / 405。localY = 305：F(305) = 2400 × 300 / 405 = 720000 / 405；F(120) = 2400 × 115 / 405 = 276000 / 405；
//   目标 = 720000/405 − 0.5 × 276000/405 = (720000 − 138000) / 405 = 582000 / 405 = 1437.037037…

test('绝对滚动目标：V=600 C=3000 localY=305 ⇒ 582000/405', () => {
  approx(absoluteScrollTarget({ viewportPx: 600, contentPx: 3000, unitPx: 1 }, 305), 582000 / 405, 1e-9, 'localY=305')
})

test('绝对滚动目标：不加滚动条半高会得到 720000/405 ≠ 582000/405（半高项是承重的）', () => {
  const got = absoluteScrollTarget({ viewportPx: 600, contentPx: 3000, unitPx: 1 }, 305) as number
  assert.ok(Math.abs(got - 720000 / 405) > 300, `半高项约 340.7，得到 ${got}`)
})

test('绝对滚动目标：夹取——指针在上留白之上夹到 0，在底部夹到 E = 2400', () => {
  const g = { viewportPx: 600, contentPx: 3000, unitPx: 1 }
  // localY = 0：F(0) = 2400 × (−5) / 405 = −29.63；减 340.74 ⇒ 负 ⇒ 0。
  assert.equal(absoluteScrollTarget(g, 0), 0)
  assert.equal(absoluteScrollTarget(g, -50), 0)
  // localY = 600：F(600) = 2400 × 595 / 405 = 3525.9；减 340.74 = 3185 > 2400 ⇒ 2400。
  assert.equal(absoluteScrollTarget(g, 600), 2400)
  assert.equal(absoluteScrollTarget(g, 900), 2400)
})

test('绝对滚动目标：留白是 5 与 70，不是 5 与 5——localY=305 时若分母用 M−10=470，结果会是 2400×300/470 − 0.5×2400×115/470 ≠ 582000/405', () => {
  const got = absoluteScrollTarget({ viewportPx: 600, contentPx: 3000, unitPx: 1 }, 305) as number
  const wrong = (2400 * 300) / 470 - 0.5 * ((2400 * 115) / 470)
  assert.ok(Math.abs(got - wrong) > 100, `5/5 的结果 ${wrong} 与正确值 ${got} 应当差得很远`)
})

// 手算（u = 1）：V = 600，C = 60000。视口/内容 = 0.01 < 最小比例 0.05 ⇒ bar = 0.05 × 600 = 30（下限生效）。
//   E = 59400；M = 570；分母 570 − 75 = 495。localY = 305：F(305) = 59400 × 300 / 495 = 36000；F(30) = 59400 × 25 / 495 = 3000；
//   目标 = 36000 − 1500 = 34500。
test('绝对滚动目标：滚动条高有下限 30（V=600 C=60000 localY=305 ⇒ 34500）；没有下限（bar=6）会得到别的数', () => {
  approx(absoluteScrollTarget({ viewportPx: 600, contentPx: 60000, unitPx: 1 }, 305), 34500, 1e-9, '下限 30')
})

// u = 2：所有长度按 2 倍（视口 1200、内容 6000、localY 610；留白 10 与 140，最小高 60），结果是 u = 1 的 2 倍。
//   E = 4800；bar = 0.2 × 1200 = 240；M = 960；分母 960 − 150 = 810；F(610) = 4800 × 600 / 810；F(240) = 4800 × 230 / 810；
//   目标 = (4800 × 600 − 0.5 × 4800 × 230) / 810 = (2880000 − 552000) / 810 = 2328000 / 810 = 2874.074…
test('绝对滚动目标：单位 u 缩放——u=2 时留白 10 / 140、最小高 60，所有长度同比放大，结果是 u=1 的 2 倍', () => {
  approx(absoluteScrollTarget({ viewportPx: 1200, contentPx: 6000, unitPx: 2 }, 610), 2328000 / 810, 1e-9, 'u=2')
})

// u = 2 且最小高下限生效：V = 600，C = 60000。视口/内容 = 0.01 < 最小比例 60/600 = 0.1 ⇒ bar = 60（最小高按 u 放大成 60 px；不放大会得到 30）。
//   E = 59400；M = 540；留白 10 / 140，分母 540 − 150 = 390。localY = 310：F(310) = 59400 × 300 / 390；F(60) = 59400 × 50 / 390；
//   目标 = 59400 × (300 − 25) / 390 = 16335000 / 390 = 41884.615…（最小高没按 u 放大时 bar = 30，得到 41014.29…）
test('绝对滚动目标：滚动条最小高按 u 放大（u=2 ⇒ 60 px）', () => {
  approx(absoluteScrollTarget({ viewportPx: 600, contentPx: 60000, unitPx: 2 }, 310), 16335000 / 390, 1e-9, 'u=2 下限 60')
})

test('绝对滚动目标：内容装得下（C ≤ V）⇒ 没有可滚范围，目标 0（滚动条占满视口、M≈0 时 F 返回 0）', () => {
  assert.equal(absoluteScrollTarget({ viewportPx: 600, contentPx: 500, unitPx: 1 }, 300), 0)
  assert.equal(absoluteScrollTarget({ viewportPx: 600, contentPx: 600, unitPx: 1 }, 300), 0)
})

// V = 300，C = 400：E = 100；视口/内容 = 0.75 ⇒ bar = 225；M = 75；分母 75 − 75 = 0 ⇒ F = ∞，∞ − 0.5∞ = NaN ⇒ null（官方 ScrollTo(NaN)）。
test('绝对滚动目标：分母恰为 0（M = 75u）⇒ null', () => {
  assert.equal(absoluteScrollTarget({ viewportPx: 300, contentPx: 400, unitPx: 1 }, 100), null)
})

// 视口比滚动条最小高还矮（V = 20 < 30）：最小比例 min(30/20, 1) = 1 ⇒ bar = V = 20，M = 0 ⇒ F 恒返回 0（`AlmostEquals(0, M)`）⇒ 目标 0，
// 哪怕内容很高（E = 2980）。没有这个守卫的话分母是 0 − 75，F(10) = 2980 × 5 / (−75) = −198.67、F(20) = 2980 × 15 / (−75) = −596，目标 = −198.67 + 298 = 99.33。
test('绝对滚动目标：移动范围为 0（视口比滚动条最小高还矮）⇒ F 恒 0 ⇒ 目标 0', () => {
  assert.equal(absoluteScrollTarget({ viewportPx: 20, contentPx: 3000, unitPx: 1 }, 10), 0)
})

// 分母为负（列表只比视口高一点）：官方映射反向，照公式。V = 300，C = 350：E = 50；bar = 300 × 300 / 350 = 257.142857…；M = 42.857142…；
//   分母 M − 75 = −32.142857…；F(100) = 50 × 95 / (−32.142857) = −147.7777…；F(bar) = 50 × 252.142857 / (−32.142857) = −392.2222…；
//   目标 = −147.7777… + 0.5 × 392.2222… = 48.3333… = 145/3。
test('绝对滚动目标：分母为负时照公式（V=300 C=350 localY=100 ⇒ 145/3）', () => {
  approx(absoluteScrollTarget({ viewportPx: 300, contentPx: 350, unitPx: 1 }, 100), 145 / 3, 1e-9, '负分母')
})

test('绝对滚动目标：输入不合法 ⇒ null（视口 ≤ 0、u ≤ 0、内容为负、localY 非有限）', () => {
  assert.equal(absoluteScrollTarget({ viewportPx: 0, contentPx: 3000, unitPx: 1 }, 100), null)
  assert.equal(absoluteScrollTarget({ viewportPx: 600, contentPx: 3000, unitPx: 0 }, 100), null)
  assert.equal(absoluteScrollTarget({ viewportPx: 600, contentPx: -1, unitPx: 1 }, 100), null)
  assert.equal(absoluteScrollTarget({ viewportPx: 600, contentPx: 3000, unitPx: 1 }, Number.NaN), null)
  assert.equal(absoluteScrollTarget({ viewportPx: 600, contentPx: 3000, unitPx: 1 }, Number.POSITIVE_INFINITY), null)
})

// ---- 指数逼近 ---------------------------------------------------------------------------------------------

test('指数逼近：衰减 0.02 / 50 ms ⇒ 剩余 e^-1 = 0.36787944…；衰减 0.01 / 50 ms ⇒ e^-0.5 = 0.60653066…；elapsed 0 不动；很久之后到位', () => {
  approx(approachTarget(100, 0, 0.02, 50), 36.787944117144233, 1e-9, '0.02')
  approx(approachTarget(100, 0, 0.01, 50), 60.653065971263342, 1e-9, '0.01')
  assert.equal(approachTarget(100, 0, 0.02, 0), 100)
  approx(approachTarget(100, 0, 0.02, 2000), 0, 1e-12, '2000 ms')
  // 目标不在 0：200 → 300，0.02 / 50 ms ⇒ 300 + (200 − 300) × e^-1 = 263.2120558…
  approx(approachTarget(200, 300, 0.02, 50), 300 - 100 * 0.36787944117144233, 1e-9, '向上逼近')
})

// ---- 会话 -------------------------------------------------------------------------------------------------

test('会话：begin 之后 active；end 返回结束之前是否在进行中', () => {
  const s = createAbsoluteScrollSession()
  assert.equal(s.active, false)
  assert.equal(s.end('blur'), false)
  s.begin()
  assert.equal(s.active, true)
  assert.equal(s.end('blur'), true)
  assert.equal(s.active, false)
})

test('会话：进行中的 contextmenu 吞（Linux 顺序），松开后不再欠一次（47p：原生 contextmenu 已在按下时来过）', () => {
  const s = createAbsoluteScrollSession()
  s.begin()
  assert.equal(s.contextMenu(), true)
  assert.equal(s.contextMenu(), true) // 进行中每次都吞
  assert.equal(s.end('right-release'), true)
  assert.equal(s.contextMenu(), false) // 本次手势里已吞过，松开不欠；之后的 contextmenu 放行
})

test('会话：上一次手势吞过 contextmenu 不影响下一次——下一次是 Windows 顺序，松开后照样欠一次（欠的标记按手势算）', () => {
  const s = createAbsoluteScrollSession()
  s.begin()
  assert.equal(s.contextMenu(), true) // 上一次手势：Linux 顺序
  assert.equal(s.end('right-release'), true)
  s.pointerDown()
  s.begin()
  assert.equal(s.end('right-release'), true) // 本次手势：Windows 顺序，松开时 contextmenu 还没来
  assert.equal(s.contextMenu(), true)
  assert.equal(s.contextMenu(), false)
})

test('会话：Windows 顺序——右键松开后欠一次 contextmenu，吞一次、恰好一次，之后放行', () => {
  const s = createAbsoluteScrollSession()
  s.pointerDown()
  s.begin()
  s.end('right-release')
  assert.equal(s.contextMenu(), true)
  assert.equal(s.contextMenu(), false)
  assert.equal(s.contextMenu(), false)
})

test('会话：没在进行中被右键松开不留「欠一次」（按在面板上、左列上的右键）', () => {
  const s = createAbsoluteScrollSession()
  assert.equal(s.end('right-release'), false)
  assert.equal(s.contextMenu(), false)
})

test('会话：只有 right-release 留「欠一次」——键松开、失焦、卸载都不留', () => {
  for (const cause of ['key-release', 'blur', 'teardown'] as const) {
    const s = createAbsoluteScrollSession()
    s.begin()
    s.end(cause)
    assert.equal(s.contextMenu(), false, cause)
  }
})

test('会话：下一次 pointerdown 清掉没等到配对 contextmenu 的标记（Linux 顺序下标记会悬着，不能误吞下一次）', () => {
  const s = createAbsoluteScrollSession()
  s.begin()
  assert.equal(s.contextMenu(), true) // Linux：contextmenu 先到
  s.end('right-release') // 之后才松开：标记设上，没有配对的 contextmenu 会来
  s.pointerDown() // 下一次手势
  assert.equal(s.contextMenu(), false)
})
