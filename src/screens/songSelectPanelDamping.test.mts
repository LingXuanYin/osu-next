import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PanelDamping, PANEL_DAMP_HALF_TIME_MS, type PanelWindow } from './songSelectPanelDamping.ts'

// 43n：面板位置阻尼与滚动平移（官方 `Carousel.cs:996-997` DampContinuously(…, 50, Time.Elapsed)、`:899-902` OffsetScrollPosition、`:1126-1146` 新面板从上一块面板的当前位置长出来；
// framework `Interpolation.DampContinuously`）。期望值是手算的字面值（半衰期 50 ms ⇒ 每 50 ms 剩余距离减半），不 import 产品里的 `dampContinuously` 当 oracle。

const layoutA = {}
const layoutB = {}

function win(over: Partial<PanelWindow> & Pick<PanelWindow, 'keys' | 'tops'>): PanelWindow {
  return {
    heights: over.tops.map(() => 50),
    viewTop: 0,
    viewBottom: 1000,
    focus: null,
    layout: layoutA,
    scale: 1,
    ...over,
  }
}

test('43n 阻尼：半衰期是 50 ms（Carousel.cs:997）', () => {
  assert.equal(PANEL_DAMP_HALF_TIME_MS, 50)
})

test('43n 阻尼：布局变了，绘制位置留在原处，剩余距离 = 旧绘制位置 − 新目标；每 50 ms 减半', () => {
  const d = new PanelDamping()
  d.update(win({ keys: ['a', 'b'], tops: [0, 100] }))
  d.update(win({ keys: ['a', 'b'], tops: [0, 160], layout: layoutB }))
  assert.equal(d.residual('a'), 0)
  assert.equal(d.residual('b'), -60) // 画在 100，目标 160
  assert.equal(d.step(50), true)
  assert.ok(Math.abs(d.residual('b') - -30) < 1e-9, `50 ms 后剩一半：${d.residual('b')}`)
  d.step(50)
  assert.ok(Math.abs(d.residual('b') - -15) < 1e-9, `再 50 ms：${d.residual('b')}`)
})

test('43n 阻尼：两个 25 ms 的步等于一个 50 ms 的步（与帧率无关）', () => {
  const a = new PanelDamping()
  const b = new PanelDamping()
  for (const d of [a, b]) {
    d.update(win({ keys: ['x'], tops: [0] }))
    d.update(win({ keys: ['x'], tops: [200], layout: layoutB }))
  }
  a.step(50)
  b.step(25)
  b.step(25)
  assert.ok(Math.abs(a.residual('x') - b.residual('x')) < 1e-9, `${a.residual('x')} vs ${b.residual('x')}`)
  assert.ok(Math.abs(a.residual('x') - -100) < 1e-9)
})

test('43n 阻尼：到位后 step 返回 false，目标不变时不再有任何变化（不再需要逐帧写入）', () => {
  const d = new PanelDamping()
  d.update(win({ keys: ['x'], tops: [0] }))
  d.update(win({ keys: ['x'], tops: [40], layout: layoutB }))
  let guard = 0
  while (d.step(16.7) && guard++ < 1000);
  assert.ok(guard < 1000)
  assert.equal(d.residual('x'), 0)
  assert.equal(d.step(16.7), false)
  assert.equal(d.residual('x'), 0)
  // 布局没变、窗口没变：update 不制造新的剩余距离
  d.update(win({ keys: ['x'], tops: [40], layout: layoutB }))
  assert.equal(d.step(16.7), false)
})

test('43n 阻尼：第一次 update（面板首次出现）直接画在目标上，不过渡', () => {
  const d = new PanelDamping()
  d.update(win({ keys: ['a', 'b', 'c'], tops: [0, 50, 100] }))
  for (const k of ['a', 'b', 'c']) assert.equal(d.residual(k), 0)
  assert.equal(d.step(16.7), false)
})

test('43n 阻尼：布局变了之后新出现、落在视口里（且不是视口里的第一块和最后一块）的面板，从上一块面板此刻的绘制位置长出来', () => {
  const d = new PanelDamping()
  d.update(win({ keys: ['set', 'next'], tops: [0, 72], heights: [72, 72], viewBottom: 400 }))
  d.update(win({ keys: ['set', 'd1', 'd2', 'next'], tops: [0, 72, 117, 162], heights: [72, 45, 45, 72], viewBottom: 400, layout: layoutB }))
  // set 画在 0；d1、d2 都是新面板，依次取前一块的绘制位置：d1 ← set(0)，d2 ← d1(0)
  assert.equal(d.residual('d1'), 0 - 72)
  assert.equal(d.residual('d2'), 0 - 117)
  // next 是旧面板：画在 72，目标 162
  assert.equal(d.residual('next'), 72 - 162)
})

test('43n 阻尼：视口里的第一块与最后一块新面板不套用「从上一块长出来」（官方 i > 0 && i < count − 1）', () => {
  const d = new PanelDamping()
  d.update(win({ keys: ['a'], tops: [0], heights: [50], viewBottom: 120 }))
  // 新面板 n1 在视口里排第一？不：a 在它前面。n2 是视口里的最后一块（顶 100 < 120，底 150 > 120，相交），不套用
  d.update(win({ keys: ['a', 'n1', 'n2'], tops: [0, 50, 100], heights: [50, 50, 50], viewBottom: 120, layout: layoutB }))
  assert.equal(d.residual('n1'), 0 - 50) // 中间一块：从上一块（a，画在 0）长出来
  assert.equal(d.residual('n2'), 0) // 最后一块：直接在目标上
})

test('43n 阻尼：只是挂载窗口移动（布局没变）时，新挂载的面板直接画在目标上', () => {
  const d = new PanelDamping()
  d.update(win({ keys: ['a', 'b'], tops: [0, 50] }))
  d.update(win({ keys: ['a', 'b', 'c', 'd'], tops: [0, 50, 100, 150] }))
  for (const k of ['c', 'd']) assert.equal(d.residual(k), 0, k)
})

test('43n 阻尼：不在视口里的新面板直接画在目标上', () => {
  const d = new PanelDamping()
  d.update(win({ keys: ['a'], tops: [0], viewBottom: 60 }))
  d.update(win({ keys: ['a', 'far1', 'far2', 'far3'], tops: [0, 500, 550, 600], viewBottom: 60, layout: layoutB }))
  for (const k of ['far1', 'far2']) assert.equal(d.residual(k), 0, k)
})

test('43n 滚动平移：键盘选中项（同一个键）的中心 Y 变了 Δ ⇒ 返回 Δ，所有绘制位置同步 + Δ（Carousel.cs:899-902、Carousel.ScrollContainer.cs:69）', () => {
  const d = new PanelDamping()
  d.update(win({ keys: ['a', 'sel', 'c'], tops: [0, 100, 150], focus: { key: 'sel', centre: 125 } }))
  // 上面某个集合展开：sel 与 c 的目标都下移 90
  const offset = d.update(win({ keys: ['a', 'sel', 'c'], tops: [0, 190, 240], focus: { key: 'sel', centre: 215 }, layout: layoutB }))
  assert.equal(offset, 90)
  assert.equal(d.residual('sel'), 0, '选中项的绘制位置同步下移 90 = 新目标：屏幕位置在滚动平移之后不变')
  assert.equal(d.residual('c'), 0, '同样下移 90 的面板也到位')
  assert.equal(d.residual('a'), 90, 'a 的目标没动，画在 0 + 90，要衰减回 0')
})

test('43n 滚动平移：键盘选中项换成另一项（官方 setKeyboardSelection 把 YPosition 清成 null）、光标不在列表里、上一次没有光标，都不平移', () => {
  const d = new PanelDamping()
  d.update(win({ keys: ['a', 'b'], tops: [0, 100], focus: { key: 'a', centre: 25 } }))
  assert.equal(d.update(win({ keys: ['a', 'b'], tops: [0, 130], focus: { key: 'b', centre: 155 }, layout: layoutB })), 0, '换了一项')
  assert.equal(d.update(win({ keys: ['a', 'b'], tops: [0, 130], focus: null, layout: {} })), 0, '光标不在列表里')
  assert.equal(d.update(win({ keys: ['a', 'b'], tops: [0, 150], focus: { key: 'b', centre: 175 }, layout: {} })), 0, '上一次没有光标')
  assert.equal(d.update(win({ keys: ['a', 'b'], tops: [0, 150], focus: { key: 'b', centre: 175 }, layout: {} })), 0, '没变不平移')
})

test('43n 阻尼：窗口里没有了的面板被忘掉；再出现时直接画在目标上', () => {
  const d = new PanelDamping()
  d.update(win({ keys: ['a', 'b'], tops: [0, 100] }))
  d.update(win({ keys: ['a'], tops: [0], layout: layoutB }))
  assert.equal(d.has('b'), false)
  d.update(win({ keys: ['a', 'b'], tops: [0, 300], layout: {} }))
  assert.equal(d.residual('b'), 0)
})

test('43n 阻尼：尺度（px / 单位）变了，已有的绘制位置按比例换算，不会因为窗口缩放而滑动', () => {
  const d = new PanelDamping()
  d.update(win({ keys: ['a', 'b'], tops: [0, 100], scale: 1, focus: { key: 'b', centre: 125 } }))
  d.update(win({ keys: ['a', 'b'], tops: [0, 100], layout: layoutB, focus: { key: 'b', centre: 125 } }))
  d.update(win({ keys: ['a', 'b'], tops: [0, 150], layout: layoutB, scale: 1.5, focus: { key: 'b', centre: 187.5 } }))
  assert.equal(d.residual('b'), 0)
})
