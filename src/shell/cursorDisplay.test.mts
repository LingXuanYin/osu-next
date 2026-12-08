// 17e 段 A：全局光标层（cursorDisplay.ts）的单测：提供者切换（官方 `GlobalCursorDisplay.Update`）、菜单光标的显隐判据
// （官方 `MenuCursorContainer.getCursorVisibility`）、空闲判定（官方 `GameIdleTracker(6000)`）、按下松开的接线。
//
// 驱动方式：直接调用公开的输入方法与 `frame(now)`，读 `frame` 返回的姿态；DOM 以假的节点树代替（只需要 `parentElement`）。
// 官方出处（`pinned-b11b274d`）：`GlobalCursorDisplay.cs:53-92`、`MenuCursorContainer.cs:94-128`、`MouseInputDetector`（:263-285）、
// `IdleTracker.cs:29-100`、`GameIdleTracker.cs:25`、`OsuGame.cs:1088`（6000 ms）、`StartupScreen.cs:17`（启动屏不显示光标）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CursorDisplay, type CursorDisplayHost, type HoverNode } from './cursorDisplay.ts'

interface FakeNode extends HoverNode {
  readonly name: string
  readonly parentElement: FakeNode | null
}

function node(name: string, parent: FakeNode | null = null): FakeNode {
  return { name, parentElement: parent }
}

/** 假宿主：`under` 是此刻指针下的节点，`inputFocused` 是文本框是否占着焦点。 */
function fakeHost(): CursorDisplayHost & { under: FakeNode | null; inputFocusedNow: boolean } {
  const host = {
    under: null as FakeNode | null,
    inputFocusedNow: false,
    elementFromPoint: (): HoverNode | null => host.under,
    inputFocused: (): boolean => host.inputFocusedNow,
  }
  return host
}

/** 让光标走完 PopIn / PopOut（再往后走一帧够用）。 */
const SETTLE_MS = 1000

/** 把指针放到 (x, y)，并走一帧。 */
function moveTo(d: CursorDisplay, x: number, y: number, now: number): void {
  d.pointerMove(x, y, 0, now)
  d.frame(now)
}

test('还没有任何鼠标输入：菜单光标不显示（GlobalCursorDisplay.cs:63-69，lastMouseSource 为空时全部收起）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  const f = d.frame(100)
  assert.equal(f.hasPointer, false)
  assert.equal(d.frame(5000).pose.alpha, 0)
})

test('第一次鼠标移动后菜单光标淡入到 1，并跟着指针（MenuCursorContainer.PopIn）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  d.frame(0)
  moveTo(d, 300, 200, 100)
  const early = d.frame(100 + 125)
  assert.equal(early.hasPointer, true)
  assert.ok(early.pose.alpha > 0 && early.pose.alpha < 1, `淡入中间态 alpha=${early.pose.alpha}`)
  const settled = d.frame(100 + SETTLE_MS)
  assert.equal(settled.pose.alpha, 1)
  assert.equal(settled.x, 300)
  assert.equal(settled.y, 200)
})

test('悬停在「提供光标」的元素上：该元素是提供者，菜单光标收起；不提供时（回放）菜单光标显示（GlobalCursorDisplay.cs:76-91）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  const stage = node('stage')
  let providing = true
  d.registerProvider(stage, { providing: () => providing })
  host.under = stage
  d.frame(0)
  moveTo(d, 10, 10, 10)
  assert.equal(d.isProviderHovered(stage), true, '悬停在提供者上')
  assert.equal(d.frame(10 + SETTLE_MS).pose.alpha, 0, '提供者在时菜单光标收起')

  providing = false // 回放：DrawableRuleset.ProvidingUserCursor 为假
  d.frame(2000)
  assert.equal(d.isProviderHovered(stage), false, '不提供时不是提供者')
  assert.equal(d.frame(2000 + SETTLE_MS).pose.alpha, 1, '提供者不提供时菜单光标显示')
})

test('提供者的子节点也算悬停在提供者上；叠层（兄弟节点）盖住它时不算', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  const screen = node('screen')
  const stage = node('stage', screen)
  const canvas = node('canvas', stage)
  const overlay = node('pause-menu', screen)
  d.registerProvider(stage, { providing: () => true })
  d.frame(0)
  host.under = canvas
  moveTo(d, 10, 10, 10)
  assert.equal(d.isProviderHovered(stage), true, '指针下是舞台里的画布')
  host.under = overlay // 暂停菜单盖住了舞台（宿主发现布局变了，通知一声：274）
  d.invalidateHover()
  d.frame(20)
  assert.equal(d.isProviderHovered(stage), false, '指针下是叠层，舞台不是提供者')
  assert.equal(d.frame(20 + SETTLE_MS).pose.alpha, 1, '叠层盖住时菜单光标显示')
})

test('pointerPosition：没有任何鼠标输入时为空，收到过之后是最近一次的位置（146：恢复门要问光标中心在不在游玩区内）', () => {
  const d = new CursorDisplay(fakeHost())
  assert.equal(d.pointerPosition(), null, '从未有鼠标来源')
  d.pointerMove(30, 40, 0, 0)
  assert.deepEqual(d.pointerPosition(), { x: 30, y: 40 })
  d.pointerDown(50, 60, 5, false)
  assert.deepEqual(d.pointerPosition(), { x: 50, y: 60 }, '按下也更新位置')
})

test('提供者可以限定悬停区（contains）：区外不算悬停（官方 ReceivePositionalInputAt）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  const stage = node('stage')
  d.registerProvider(stage, { providing: () => true, contains: (x) => x >= 100 && x <= 200 })
  host.under = stage
  d.frame(0)
  moveTo(d, 150, 10, 10)
  assert.equal(d.isProviderHovered(stage), true, '区内')
  moveTo(d, 50, 10, 20)
  assert.equal(d.isProviderHovered(stage), false, '区外')
  assert.equal(d.frame(20 + SETTLE_MS).pose.alpha, 1, '区外显示菜单光标')
})

test('注销之后元素不再是提供者', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  const stage = node('stage')
  const unregister = d.registerProvider(stage, { providing: () => true })
  host.under = stage
  d.frame(0)
  moveTo(d, 10, 10, 10)
  assert.equal(d.isProviderHovered(stage), true)
  unregister()
  d.frame(20)
  assert.equal(d.isProviderHovered(stage), false)
})

test('屏幕不显示光标（启动屏，OsuGame.cs:1065、StartupScreen.cs:17）：菜单光标与提供者都收起；恢复后再显示', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  const stage = node('stage')
  d.registerProvider(stage, { providing: () => true })
  d.frame(0)
  d.setShowCursor(false)
  host.under = stage
  moveTo(d, 10, 10, 10)
  assert.equal(d.isProviderHovered(stage), false, '关着时没有提供者')
  host.under = null
  d.frame(100)
  assert.equal(d.frame(100 + SETTLE_MS).pose.alpha, 0, '关着时菜单光标不显示')
  d.setShowCursor(true)
  d.frame(2000)
  assert.equal(d.frame(2000 + SETTLE_MS).pose.alpha, 1, '开着时显示')
})

test('空闲：窗口聚焦、超过 6000 ms 没有输入，菜单光标淡出；再有鼠标移动时淡入（IdleTracker.cs:50-53，OsuGame.cs:1088）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  d.frame(0)
  moveTo(d, 10, 10, 100) // 最近一次输入在 100 ms
  assert.equal(d.frame(100 + SETTLE_MS).pose.alpha, 1)
  // 恰好 6000 ms 不算（`TimeSpentIdle > timeToIdle`，严格大于）。
  assert.equal(d.frame(100 + 6000).pose.alpha, 1, '6000 ms 整还没空闲')
  d.frame(100 + 6001)
  assert.equal(d.frame(100 + 6001 + SETTLE_MS).pose.alpha, 0, '超过 6000 ms 后淡出')
  moveTo(d, 20, 20, 9000)
  assert.equal(d.frame(9000 + SETTLE_MS).pose.alpha, 1, '鼠标一动再出现')
})

test('有文本框占着输入焦点时不进入空闲（GameIdleTracker.AllowIdle = FocusedDrawable == null）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  d.frame(0)
  moveTo(d, 10, 10, 100)
  host.inputFocusedNow = true
  d.frame(100 + 7000)
  assert.equal(d.frame(100 + 7000 + SETTLE_MS).pose.alpha, 1, '文本框占着焦点：不空闲')
  host.inputFocusedNow = false
  d.frame(100 + 8000 + SETTLE_MS)
  assert.equal(d.frame(100 + 8000 + 2 * SETTLE_MS).pose.alpha, 0, '焦点放开之后立刻算空闲（距上次输入已超过 6000 ms）')
})

test('窗口失焦时恒显示：空闲与「最近一次输入不是鼠标」都不隐藏（MenuCursorContainer.cs:117-127）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  d.setHideOnNonMouseInput(true)
  d.frame(0)
  moveTo(d, 10, 10, 100)
  d.windowActive(false, 200)
  d.keyDown(false, 300) // 最近一次输入是键盘
  d.frame(300)
  assert.equal(d.frame(300 + 20000 + SETTLE_MS).pose.alpha, 1, '失焦：即使空闲了很久、最近输入是键盘，也显示')
})

test('窗口失焦期间的鼠标移动不刷新空闲计时（IdleTracker.cs:73-77）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  d.frame(0)
  moveTo(d, 10, 10, 100)
  d.windowActive(false, 200)
  d.pointerMove(30, 30, 0, 7000) // 失焦：不刷新
  d.windowActive(true, 8000)
  d.frame(8000)
  assert.equal(d.frame(8000 + SETTLE_MS).pose.alpha, 0, '距上次计入的输入（100 ms）已超过 6000 ms，聚焦后立刻空闲')
})

test('游玩屏幕（HideCursorOnNonMouseInput）：键盘输入后菜单光标隐藏，鼠标一动再出现；重复的按键不算（MouseInputDetector :263-285）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  d.setHideOnNonMouseInput(true)
  d.frame(0)
  moveTo(d, 10, 10, 100)
  assert.equal(d.frame(100 + SETTLE_MS).pose.alpha, 1, '鼠标输入后显示')
  d.keyDown(false, 2000)
  d.frame(2000)
  assert.equal(d.frame(2000 + SETTLE_MS).pose.alpha, 0, '键盘输入后隐藏')
  moveTo(d, 11, 11, 4000)
  assert.equal(d.frame(4000 + SETTLE_MS).pose.alpha, 1, '鼠标移动后再出现')
  d.keyDown(true, 5000) // 重复键：`KeyDownEvent keyDown when !keyDown.Repeat`，不算
  d.frame(5000)
  assert.equal(d.frame(5000 + SETTLE_MS).pose.alpha, 1, '重复的按键不隐藏')
})

test('非游玩屏幕：键盘输入不隐藏菜单光标（HideCursorOnNonMouseInput 默认假，OsuScreen.cs:48）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  d.frame(0)
  moveTo(d, 10, 10, 100)
  d.keyDown(false, 200)
  d.frame(200)
  assert.equal(d.frame(200 + SETTLE_MS).pose.alpha, 1)
})

test('按下与松开驱动叠层与缩放；开旋转时拖动超过 80 转向（按下、旋转的数值见 menuCursorMotion.test.mts）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  d.frame(0)
  moveTo(d, 100, 100, 100)
  d.frame(100 + SETTLE_MS)
  d.pointerDown(100, 100, 2000, true)
  const held = d.frame(2000 + 800)
  assert.equal(held.pose.scale, 0.9, '按住：缩放 0.90')
  assert.equal(held.pose.additiveAlpha, 1, '按住：叠层 1')
  d.pointerMove(200, 100, 1, 3000) // 拖动 100 > 80：进入旋转
  const rotating = d.frame(3000 + 120)
  assert.ok(Math.abs(rotating.pose.rotation - (-90 + 24.3)) < 1e-9, `旋转到 −65.7°，实际 ${rotating.pose.rotation}`)
  d.pointerUp(200, 100, 0, 4000)
  assert.equal(d.frame(4000 + 600).pose.additiveAlpha, 0, '松开后叠层淡出')
  assert.equal(d.frame(4000 + 600).pose.scale, 1, '松开后缩放回到 1')
  assert.equal(d.frame(4000 + 600).pose.rotation, 0, '松开后旋转回到 0')
})

test('开旋转为假时按下不旋转', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  d.frame(0)
  moveTo(d, 100, 100, 100)
  d.frame(100 + SETTLE_MS)
  d.pointerDown(100, 100, 2000, false)
  d.pointerMove(400, 300, 1, 3000)
  assert.equal(d.frame(3000 + 500).pose.rotation, 0)
})

test('提供者在悬停时，按下不触发菜单光标的动画（MenuCursorContainer.cs:177，只在菜单光标当前显示时）', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  const stage = node('stage')
  d.registerProvider(stage, { providing: () => true })
  host.under = stage
  d.frame(0)
  moveTo(d, 10, 10, 10)
  d.frame(10 + SETTLE_MS)
  d.pointerDown(10, 10, 2000, true)
  assert.equal(d.frame(2000 + 800).pose.additiveAlpha, 0, '叠层不动')
  assert.equal(d.frame(2000 + 800).pose.scale, 0.6, '收起状态的缩放不动')
})

test('按住期间指针移动事件显示已经没有按键（窗口外松开等）：当作松开', () => {
  const host = fakeHost()
  const d = new CursorDisplay(host)
  d.frame(0)
  moveTo(d, 100, 100, 100)
  d.frame(100 + SETTLE_MS)
  d.pointerDown(100, 100, 2000, false)
  d.frame(2000 + 800)
  d.pointerMove(110, 110, 0, 3000) // buttons === 0：松开事件丢了
  assert.equal(d.frame(3000 + 600).pose.scale, 1, '已回弹到 1')
  assert.equal(d.frame(3000 + 600).pose.additiveAlpha, 0, '叠层已淡出')
})

// ---- 44 段 A：E12 菜单光标点击音（官方 `MenuCursorContainer.OnMouseDown` / `OnMouseUp` / `playTapSample`，`MenuCursorContainer.cs:175-216`、`:237-248`） ----

interface TapRecord {
  readonly pitch: number
  readonly volume: number
  readonly pan: number
}

/** 菜单光标已显示在 (x, 100) 的 CursorDisplay，点击音记进 `taps`；随机源与视口宽度可钉死。 */
function tapRig(options?: { random?: () => number; x?: number }) {
  const host = fakeHost()
  const taps: TapRecord[] = []
  const d = new CursorDisplay(host, { playTap: (t) => taps.push(t), random: options?.random ?? (() => 0.5), viewportWidth: () => 1000 })
  d.frame(0)
  moveTo(d, options?.x ?? 500, 100, 100)
  d.frame(100 + SETTLE_MS)
  return { host, d, taps }
}

test('E12 按下：菜单光标是当前光标时播一声，音量 1、音高落在 [0.99, 1.01)', () => {
  const lo = tapRig({ random: () => 0 })
  lo.d.buttonDown()
  assert.equal(lo.taps.length, 1)
  assert.equal(lo.taps[0]!.volume, 1)
  assert.ok(Math.abs(lo.taps[0]!.pitch - 0.99) < 1e-12)
  const hi = tapRig({ random: () => 0.999999 })
  hi.d.buttonDown()
  assert.ok(hi.taps[0]!.pitch < 1.01 && hi.taps[0]!.pitch > 1.0099)
})

test('E12 松开：所有键都松开才播，音量 0.8、音高落在 [0.79, 0.81)；仍有别的键按着时不播', () => {
  const { d, taps } = tapRig({ random: () => 0 })
  d.buttonDown()
  d.buttonDown()
  taps.length = 0
  d.buttonUp(1) // 还有一个键按着（位掩码非 0）
  assert.equal(taps.length, 0)
  d.buttonUp(0)
  assert.equal(taps.length, 1)
  assert.equal(taps[0]!.volume, 0.8)
  assert.ok(Math.abs(taps[0]!.pitch - 0.79) < 1e-12)
})

test('E12 声像在 ±0.6 之间随光标横向位置线性变化（OsuGameBase.SFX_STEREO_STRENGTH = 0.6）', () => {
  const left = tapRig({ x: 0 })
  left.d.buttonDown()
  assert.equal(left.taps[0]!.pan, -0.6)
  const mid = tapRig({ x: 500 })
  mid.d.buttonDown()
  assert.equal(mid.taps[0]!.pan, 0)
  const right = tapRig({ x: 1000 })
  right.d.buttonDown()
  assert.equal(right.taps[0]!.pan, 0.6)
  const quarter = tapRig({ x: 250 })
  quarter.d.buttonDown()
  assert.ok(Math.abs(quarter.taps[0]!.pan - -0.3) < 1e-12)
})

test('E12 不节流：20 ms 内的第二次按下照样触发（这里官方没有时间戳）', () => {
  const { d, taps } = tapRig()
  d.buttonDown()
  d.buttonDown()
  assert.equal(taps.length, 2)
})

test('E12 被游玩光标等提供者顶替时（菜单光标不是当前光标）：按下与松开都不触发', () => {
  const host = fakeHost()
  const taps: TapRecord[] = []
  const d = new CursorDisplay(host, { playTap: (t) => taps.push(t), viewportWidth: () => 1000 })
  const stage = node('stage')
  d.registerProvider(stage, { providing: () => true })
  host.under = stage
  d.frame(0)
  moveTo(d, 10, 10, 10)
  d.frame(10 + SETTLE_MS)
  d.buttonDown()
  d.buttonUp(0)
  assert.equal(taps.length, 0)
})

test('E12 屏幕不要光标（启动屏）时不触发；空闲把光标淡出时照样触发（官方 State 仍是 Visible，只是 PopOut）', () => {
  const hidden = tapRig()
  hidden.d.setShowCursor(false)
  hidden.d.frame(5000)
  hidden.d.buttonDown()
  assert.equal(hidden.taps.length, 0)
  const idle = tapRig()
  idle.d.frame(100 + SETTLE_MS + 7000) // 超过 6000 ms 没有输入：淡出
  assert.equal(idle.d.frame(100 + SETTLE_MS + 7100).pose.alpha < 1, true)
  idle.d.buttonDown()
  assert.equal(idle.taps.length, 1)
})

// 46b：命中检测是浏览器里的同步布局读取（`document.elementFromPoint`，在 rAF 里会逼浏览器先把样式与布局算完）。
// 只有游玩屏登记提供者；其余各屏（主菜单、设置、结算）一个提供者都没有，判出的提供者恒为空，不必每帧去问指针下是谁。
test('46b：没有任何提供者时每帧不做命中检测，菜单光标照常显示；登记后恢复每帧检测，注销后又不做', () => {
  const host = fakeHost()
  let hitTests = 0
  const counting: CursorDisplayHost = { ...host, elementFromPoint: (x, y) => (hitTests++, host.elementFromPoint(x, y)) }
  const d = new CursorDisplay(counting)
  d.frame(0)
  moveTo(d, 300, 200, 10)
  for (let t = 20; t <= 20 + SETTLE_MS; t += 20) d.frame(t)
  assert.equal(hitTests, 0, '没有提供者：一次命中检测都不该做')
  assert.equal(d.frame(30 + SETTLE_MS).pose.alpha, 1, '菜单光标照常淡入')

  const stage = node('stage')
  host.under = stage
  const unregister = d.registerProvider(stage, { providing: () => true })
  d.frame(2000)
  d.frame(2020)
  assert.equal(hitTests, 1, '有提供者：登记之后的第一帧做一次，指针没动、布局没变时第二帧复用（274）')
  assert.equal(d.isProviderHovered(stage), true)

  unregister()
  d.frame(2040)
  d.frame(2060)
  assert.equal(hitTests, 1, '注销之后又不做')
  assert.equal(d.isProviderHovered(stage), false)
})

// ---- 274：命中检测只在指针移动、提供者登记变化、布局变化时重算（官方每帧看悬停，浏览器里那是一次同步布局读取） ----

function countingHost(): CursorDisplayHost & { under: FakeNode | null; hitTests: number } {
  const host = {
    under: null as FakeNode | null,
    hitTests: 0,
    elementFromPoint: (): HoverNode | null => (host.hitTests++, host.under),
    inputFocused: (): boolean => false,
  }
  return host
}

test('274：指针静止、布局没变：多帧只做一次命中检测，悬停结果每帧照常给出', () => {
  const host = countingHost()
  const d = new CursorDisplay(host)
  const stage = node('stage')
  d.registerProvider(stage, { providing: () => true })
  host.under = stage
  d.frame(0)
  moveTo(d, 10, 10, 10)
  const before = host.hitTests
  for (let t = 20; t < 20 + 100 * 16; t += 16) {
    d.frame(t)
    assert.equal(d.isProviderHovered(stage), true)
  }
  assert.equal(host.hitTests, before, '静止的 100 帧里没有新的命中检测')
})

test('274：指针移动一次，就重算一次（移到别的元素上时提供者随之变）', () => {
  const host = countingHost()
  const d = new CursorDisplay(host)
  const screen = node('screen')
  const stage = node('stage', screen)
  const toolbar = node('toolbar', screen)
  d.registerProvider(stage, { providing: () => true })
  host.under = stage
  d.frame(0)
  moveTo(d, 10, 10, 10)
  assert.equal(d.isProviderHovered(stage), true)
  const n = host.hitTests
  host.under = toolbar
  moveTo(d, 900, 10, 20)
  assert.equal(host.hitTests, n + 1, '一次移动一次命中检测')
  assert.equal(d.isProviderHovered(stage), false, '移到工具栏上，舞台不再是提供者')
  d.pointerMove(900, 10, 0, 30) // 位置没变的移动事件（同点重复）不触发
  d.frame(30)
  assert.equal(host.hitTests, n + 1)
})

test('274：元素移到静止的指针下面 / 从指针下移开（宿主通知布局变化）：提供者照样切换，菜单光标随之收起与回来', () => {
  const host = countingHost()
  const d = new CursorDisplay(host)
  const screen = node('screen')
  const stage = node('stage', screen)
  const overlay = node('overlay', screen)
  d.registerProvider(stage, { providing: () => true })
  host.under = overlay
  d.frame(0)
  moveTo(d, 50, 50, 10)
  assert.equal(d.isProviderHovered(stage), false, '指针下是叠层')
  assert.equal(d.frame(10 + SETTLE_MS).pose.alpha, 1, '菜单光标显示')

  host.under = stage // 叠层移开，舞台出现在静止的指针下
  d.invalidateHover()
  d.frame(2000)
  assert.equal(d.isProviderHovered(stage), true, '舞台到了指针下')
  assert.equal(d.frame(2000 + SETTLE_MS).pose.alpha, 0, '菜单光标收起')

  host.under = overlay // 叠层又盖回来
  d.invalidateHover()
  d.frame(4000)
  assert.equal(d.isProviderHovered(stage), false)
  assert.equal(d.frame(4000 + SETTLE_MS).pose.alpha, 1, '菜单光标回来')
})

test('274：提供者登记 / 注销、providing() 翻转（不需要宿主通知）都立即生效', () => {
  const host = countingHost()
  const d = new CursorDisplay(host)
  const stage = node('stage')
  host.under = stage
  d.frame(0)
  moveTo(d, 10, 10, 10)
  assert.equal(d.isProviderHovered(stage), false, '还没登记')

  let providing = true
  const unregister = d.registerProvider(stage, { providing: () => providing })
  d.frame(20)
  assert.equal(d.isProviderHovered(stage), true, '登记之后下一帧就是提供者')
  providing = false
  d.frame(30)
  assert.equal(d.isProviderHovered(stage), false, 'providing 翻为假（回放）：下一帧就不是')
  providing = true
  d.frame(40)
  assert.equal(d.isProviderHovered(stage), true)
  const n = host.hitTests
  d.frame(50)
  d.frame(60)
  assert.equal(host.hitTests, n, 'providing 翻转不引起命中检测')
  unregister()
  d.frame(70)
  assert.equal(d.isProviderHovered(stage), false, '注销之后下一帧就不是')
})

test('274：提供者「有 / 没有」在 0 与非 0 之间切换时通知宿主（宿主据此只在需要命中检测的屏幕上盯布局）', () => {
  const d = new CursorDisplay(fakeHost())
  const seen: boolean[] = []
  const stop = d.onProvidersPresence((has) => seen.push(has))
  const a = node('a')
  const b = node('b')
  const offA = d.registerProvider(a, { providing: () => true })
  const offB = d.registerProvider(b, { providing: () => true })
  assert.deepEqual(seen, [true], '第一个登记才通知；第二个不通知')
  assert.equal(d.hasProviders(), true)
  offA()
  assert.deepEqual(seen, [true], '还剩一个：不通知')
  offB()
  assert.deepEqual(seen, [true, false], '最后一个注销：通知')
  assert.equal(d.hasProviders(), false)
  offB() // 重复注销无副作用
  assert.deepEqual(seen, [true, false])
  stop()
  d.registerProvider(a, { providing: () => true })
  assert.deepEqual(seen, [true, false], '取消监听之后不再通知')
})

test('274：contains（悬停区）也只在重算时问一次；providing 为假的外层提供者让位给更外层的提供者', () => {
  const host = countingHost()
  const d = new CursorDisplay(host)
  const root = node('root')
  const stage = node('stage', root)
  let containsCalls = 0
  let innerProviding = true
  d.registerProvider(stage, { providing: () => innerProviding, contains: () => (containsCalls++, true) })
  let outerProviding = true
  d.registerProvider(root, { providing: () => outerProviding })
  host.under = stage
  d.frame(0)
  moveTo(d, 10, 10, 10)
  assert.equal(d.isProviderHovered(stage), true, '最内层的提供者优先')
  for (let t = 20; t < 200; t += 16) d.frame(t)
  assert.equal(containsCalls, 1, '静止时 contains 不重复问')
  innerProviding = false
  d.frame(300)
  assert.equal(d.isProviderHovered(stage), false, '内层不提供了')
  assert.equal(d.isProviderHovered(root), true, '让位给外层')
  outerProviding = false
  d.frame(310)
  assert.equal(d.isProviderHovered(root), false)
  assert.equal(containsCalls, 1, 'providing 翻转全程 contains 没有重问')
})

test('E12 还没有任何鼠标输入：不触发', () => {
  const taps: TapRecord[] = []
  const d = new CursorDisplay(fakeHost(), { playTap: (t) => taps.push(t), viewportWidth: () => 1000 })
  d.frame(0)
  d.buttonDown()
  assert.equal(taps.length, 0)
})

// ---- #159：触屏来源（`GlobalCursorDisplay.cs:63-69`：`lastMouseSource is ISourcedFromTouch` 且 `GameplayCursorDuringTouch` 关着时全部收起） ----

test('#159 触屏来源：手指按下、拖动时菜单光标不显示；设置「触屏时显示光标」开着时照常显示', () => {
  let showDuringTouch = false
  const d = new CursorDisplay(fakeHost(), { showDuringTouch: () => showDuringTouch })
  d.frame(0)
  d.pointerSource('touch')
  d.pointerDown(200, 300, 100, true)
  d.pointerSource('touch')
  d.pointerMove(260, 320, 1, 150)
  assert.equal(d.frame(150 + SETTLE_MS).pose.alpha, 0)

  showDuringTouch = true
  d.frame(2000)
  assert.equal(d.frame(2000 + SETTLE_MS).pose.alpha, 1)
})

test('#159 按每次输入的来源判：触屏之后换回鼠标（带触屏的笔记本），菜单光标回来；笔不算触屏', () => {
  const d = new CursorDisplay(fakeHost())
  d.frame(0)
  d.pointerSource('touch')
  moveTo(d, 100, 100, 100)
  assert.equal(d.frame(100 + SETTLE_MS).pose.alpha, 0)
  d.pointerSource('mouse')
  moveTo(d, 120, 100, 2000)
  assert.equal(d.frame(2000 + SETTLE_MS).pose.alpha, 1)
  d.pointerSource('pen')
  moveTo(d, 140, 100, 4000)
  assert.equal(d.frame(4000 + SETTLE_MS).pose.alpha, 1)
})

test('#159 触屏来源时手指点按不出菜单光标的点击音（官方菜单光标已 Hide，State 不是 Visible）', () => {
  const { d, taps } = tapRig()
  d.pointerSource('touch')
  d.pointerDown(500, 100, 3000, true)
  // 浏览器给触屏补发的兼容 mousedown / mouseup 在同一个任务里、下一帧之前就到。
  d.buttonDown()
  d.buttonUp(0)
  assert.equal(taps.length, 0)
})
