// 13hm：右下「按住以暂停」按钮（官方 `HoldForMenuButton`）的纯逻辑。公式在测试里独立写（不调被测模块的缓动），断言的是形状本身。
// 出处（`pinned-b11b274d`）：HoldForMenuButton.cs 的行号随各条断言写在名字里。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  HOLD_FOR_MENU_CONFIRM_ANIMATION_MS,
  confirmAnimationAt,
  createHoldForMenu,
  holdForMenuLabel,
  holdForMenuPressAction,
  bottomRightLiftUnits,
  nextHoldForMenuAlpha,
  proximityTarget,
  type AlphaInput,
} from './holdForMenuModel.ts'

function close(actual: number, expected: number, what: string, eps = 1e-9): void {
  assert.ok(Math.abs(actual - expected) < eps, `${what}：实际 ${actual}，期望 ${expected}`)
}

test('文字：按住激活时长 > 0 为「hold for menu」，为 0 为「press for menu」（HoldForMenuButton.cs:94-99）', () => {
  assert.equal(holdForMenuLabel(200), 'hold')
  assert.equal(holdForMenuLabel(50), 'hold')
  assert.equal(holdForMenuLabel(0), 'press')
})

test('按键：「必须按住」开着时 Back / PauseGameplay 开始按住，关着时立即触发（HoldForMenuButton.cs:309-316、:324-331）', () => {
  assert.equal(holdForMenuPressAction(true), 'begin')
  assert.equal(holdForMenuPressAction(false), 'confirm')
})

test('靠近淡入的目标：1 − 距离 / 100 个官方单位，夹在 0..1（HoldForMenuButton.cs:123、:142-144）', () => {
  close(proximityTarget(0), 1, '正中')
  close(proximityTarget(25), 0.75, '25 单位')
  close(proximityTarget(100), 0, '100 单位')
  close(proximityTarget(400), 0, '很远不低于 0')
})

const BASE: AlphaInput = { textAlpha: 0, progress: 0, hovered: false, touchActive: false, alwaysShow: false, alpha: 0.3, elapsedMs: 16, distanceUnits: 0 }

test('透明度：悬停、按住进度 > 0、文字还没淡完，任一成立恒为 1（HoldForMenuButton.cs:132-133）', () => {
  assert.equal(nextHoldForMenuAlpha({ ...BASE, hovered: true }), 1)
  assert.equal(nextHoldForMenuAlpha({ ...BASE, progress: 0.01 }), 1)
  assert.equal(nextHoldForMenuAlpha({ ...BASE, textAlpha: 0.2 }), 1)
})

test('透明度：不常显、没触屏、没按住时恒为 0，鼠标离得再近也一样（HoldForMenuButton.cs:146-147）', () => {
  assert.equal(nextHoldForMenuAlpha({ ...BASE, alpha: 1, alwaysShow: false, distanceUnits: 0 }), 0)
})

test('透明度：触屏时恒为 0.5（HoldForMenuButton.cs:135-136），先于常显分支', () => {
  assert.equal(nextHoldForMenuAlpha({ ...BASE, touchActive: true, alwaysShow: true, distanceUnits: 500 }), 0.5)
})

test('透明度：常显时每帧朝目标走一段 OutQuint（Interpolation.ValueAt(clamp(帧时间, 0, 200), 当前, 目标, 0, 200, OutQuint)，HoldForMenuButton.cs:138-144）', () => {
  // 帧时间 16 ms：t = 0.08，OutQuint = 1 − (1 − t)^5
  const step = 1 - (1 - 0.08) ** 5
  close(nextHoldForMenuAlpha({ ...BASE, alwaysShow: true, alpha: 0, distanceUnits: 0 }), step, '靠近，从 0 起')
  close(nextHoldForMenuAlpha({ ...BASE, alwaysShow: true, alpha: 1, distanceUnits: 100 }), 1 - step, '远离，从 1 起')
  // 帧时间超过 200 ms 按 200 夹住：一步到位。
  close(nextHoldForMenuAlpha({ ...BASE, alwaysShow: true, alpha: 0, elapsedMs: 900, distanceUnits: 0 }), 1, '卡帧一步到位')
  // 帧时间为负 / 0 夹到 0：不动。
  close(nextHoldForMenuAlpha({ ...BASE, alwaysShow: true, alpha: 0.4, elapsedMs: -5, distanceUnits: 0 }), 0.4, '帧时间 ≤ 0 不动')
})

test('确认动画（HoldForMenuButton.cs:275-287）：圆盖 100 ms 缩到 0，然后瞬间复位并在 500 ms 内淡入；600 ms 时图标 100 ms 回 1，进度环 100 ms 淡出；700 ms 结束', () => {
  assert.equal(HOLD_FOR_MENU_CONFIRM_ANIMATION_MS, 700)
  const at = (ms: number) => confirmAnimationAt(ms, 1.2)
  assert.deepEqual(at(0), { overlayScale: 1, overlayAlpha: 1, iconScale: 1.2, ringAlpha: 1, pending: true })
  close(at(50).overlayScale, 0.5, '缩到一半')
  assert.equal(at(50).overlayAlpha, 1)
  // 100 ms：复位，alpha 从 0 起。
  assert.equal(at(100).overlayScale, 1)
  assert.equal(at(100).overlayAlpha, 0)
  close(at(350).overlayAlpha, 0.5, '淡入一半')
  close(at(600).overlayAlpha, 1, '淡入走完')
  assert.equal(at(599).iconScale, 1.2)
  close(at(650).iconScale, 1.1, '图标回 1 的一半')
  close(at(650).ringAlpha, 0.5, '环淡出一半')
  assert.equal(at(650).pending, true)
  assert.equal(at(700).pending, false)
  assert.equal(at(700).ringAlpha, 1, '结束时环恢复（FadeIn() 零时长）')
  assert.equal(at(700).iconScale, 1)
})

test('右下元素组的抬高：按键计数器显示时被它的上沿（−66 − 45）抬 111，隐藏时它自动尺寸为 0，只抬 66（ArgonSkin.cs:239-241、ArgonKeyCounter.cs:88-89、KeyCounterDisplay.cs:32-36、:70-80）', () => {
  assert.equal(bottomRightLiftUnits({ family: 'builtin', visible: true, placement: null, shown: true }), 111)
  assert.equal(bottomRightLiftUnits({ family: 'builtin', visible: true, placement: null, shown: false }), 66, '实况默认：计数器隐藏')
})

test('右下元素组的抬高：旧版布局、不在场的计数器不抬；皮肤 JSON 摆的位置与缩放也算；不在右下的件不参与', () => {
  assert.equal(bottomRightLiftUnits({ family: 'legacy', visible: true, placement: null, shown: true }), 0)
  assert.equal(bottomRightLiftUnits({ family: 'builtin', visible: false, placement: null, shown: true }), 0)
  const custom = { anchor: { x: 1 as const, y: 1 as const }, origin: { x: 1 as const, y: 1 as const }, position: { x: -10, y: -20 }, scale: { x: 1, y: 2 } }
  assert.equal(bottomRightLiftUnits({ family: 'builtin', visible: true, placement: custom, shown: true }), 20 + 90)
  const topLeft = { ...custom, anchor: { x: 0 as const, y: 0 as const } }
  assert.equal(bottomRightLiftUnits({ family: 'builtin', visible: true, placement: topLeft, shown: true }), 0)
})

test('右下元素组的抬高：默认位置上换成 Flow 按键计数器（#158，设置「按键计数器样式」）时按它的高 200 抬（FlowKeyCounterDisplay.cs:32-47）', () => {
  assert.equal(bottomRightLiftUnits({ family: 'builtin', visible: true, placement: null, shown: true, height: 200 }), 66 + 200)
  assert.equal(bottomRightLiftUnits({ family: 'builtin', visible: true, placement: null, shown: false, height: 200 }), 66)
})

// ---- 控制器 ----

interface Rig {
  fired: number[]
  hold: ReturnType<typeof createHoldForMenu>
  settings: { requireHold: boolean; delay: number }
}

function rig(): Rig {
  const fired: number[] = []
  const settings = { requireHold: false, delay: 200 }
  let now = 0
  const hold = createHoldForMenu({
    activationDelayMs: () => settings.delay,
    alwaysRequireHold: () => settings.requireHold,
    onConfirm: () => fired.push(now),
  })
  // 触发时刻记当前被驱动的时刻：包一层，让每个入口先把 `now` 同步进来。
  const sync = <A extends unknown[], R>(f: (...args: A) => R, timeIndex: number) => (...args: A): R => {
    now = args[timeIndex] as number
    return f(...args)
  }
  return {
    fired,
    settings,
    hold: {
      ...hold,
      keyDown: sync(hold.keyDown, 1),
      keyUp: sync(hold.keyUp, 1),
      pointerDown: sync(hold.pointerDown, 1),
      pointerUp: sync(hold.pointerUp, 1),
      releaseAll: sync(hold.releaseAll, 0),
      tick: sync(hold.tick, 0),
    },
  }
}

test('控制器：不要求按住时，按键立即触发，进度不动（Confirm 里 confirming 为假，AbortConfirm 直接返回，HoldToConfirmContainer.cs:105）', () => {
  const r = rig()
  assert.equal(r.hold.keyDown('escape', 1000), true)
  assert.deepEqual(r.fired, [1000])
  assert.equal(r.hold.view(1000).progress, 0)
  assert.equal(r.hold.view(1000).pending, true)
})

test('控制器：要求按住时，按键按到激活时长才触发；中途松开不触发；进度先到 > 0（按钮因此显形）', () => {
  const r = rig()
  r.settings.requireHold = true
  r.hold.keyDown('escape', 0)
  assert.ok(r.hold.view(50).progress > 0)
  r.hold.tick(150)
  assert.deepEqual(r.fired, [])
  r.hold.tick(200)
  assert.deepEqual(r.fired, [200])

  const r2 = rig()
  r2.settings.requireHold = true
  r2.hold.keyDown('escape', 0)
  r2.hold.keyUp('escape', 120)
  r2.hold.tick(10_000)
  assert.deepEqual(r2.fired, [], '短按不触发')
})

test('控制器：激活时长取每次按下时的设置值（BeginConfirm 读 HoldActivationDelay，HoldToConfirmContainer.cs:97）', () => {
  const r = rig()
  r.settings.requireHold = true
  r.settings.delay = 500
  r.hold.keyDown('escape', 0)
  r.hold.tick(499)
  assert.deepEqual(r.fired, [])
  r.hold.tick(500)
  assert.equal(r.fired.length, 1)
})

test('控制器：触发之后 700 ms 内按键与鼠标都被吞（pendingAnimation，HoldForMenuButton.cs:167、:310、:324、:355），之后恢复', () => {
  const r = rig()
  r.hold.keyDown('escape', 0)
  r.hold.keyUp('escape', 30)
  r.hold.keyDown('escape', 300)
  r.hold.pointerDown(1, 300)
  assert.equal(r.fired.length, 1, '700 ms 内第二次按下被吞')
  r.hold.keyDown('escape', 700)
  assert.equal(r.fired.length, 2)
})

test('控制器：鼠标按下只在恰好一个按键按着时开始按住（Buttons.Count() == 1，:355）；全部松开才中止（:361-365）', () => {
  const r = rig()
  r.hold.pointerDown(2, 0)
  r.hold.tick(10_000)
  assert.deepEqual(r.fired, [], '两键同按不开始')

  const r2 = rig()
  r2.hold.pointerDown(1, 0)
  r2.hold.pointerUp(true, 100) // 还有别的键按着：不中止
  r2.hold.tick(200)
  assert.deepEqual(r2.fired, [200])

  const r3 = rig()
  r3.hold.pointerDown(1, 0)
  r3.hold.pointerUp(false, 100)
  r3.hold.tick(10_000)
  assert.deepEqual(r3.fired, [], '松手中止')
})

test('控制器：鼠标按住不看「必须按住」设置：关着也要按满时长（OnMouseDown 无条件 BeginConfirm，:354-358）', () => {
  const r = rig()
  r.settings.requireHold = false
  r.hold.pointerDown(1, 0)
  r.hold.tick(100)
  assert.deepEqual(r.fired, [])
  r.hold.tick(200)
  assert.equal(r.fired.length, 1)
})

test('控制器：激活时长 0（「press for menu」）鼠标按下即触发', () => {
  const r = rig()
  r.settings.delay = 0
  r.hold.pointerDown(1, 0)
  r.hold.tick(0)
  assert.equal(r.fired.length, 1)
})

test('控制器：releaseAll（失焦）中止按着的键', () => {
  const r = rig()
  r.settings.requireHold = true
  r.hold.keyDown('escape', 0)
  r.hold.releaseAll(100)
  r.hold.tick(10_000)
  assert.deepEqual(r.fired, [])
})

test('控制器：触发之后进度走「停 200 ms 再回落」，busy 到动画走完才为假', () => {
  const r = rig()
  r.settings.requireHold = true
  r.hold.keyDown('escape', 0)
  r.hold.tick(200)
  assert.equal(r.hold.view(300).progress, 1)
  assert.equal(r.hold.busy(300), true)
  assert.equal(r.hold.view(1000).progress, 0)
  assert.equal(r.hold.busy(1000), false)
})

test('控制器：keyUp 只在松开的是按下过的键时返回 true（调用方据此决定要不要叫醒帧循环）', () => {
  const r = rig()
  r.settings.requireHold = true
  r.hold.keyDown('escape', 0)
  assert.equal(r.hold.keyUp('keyz', 10), false, '别的键的松开不相干')
  assert.equal(r.hold.keyUp('escape', 20), true)
  assert.equal(r.hold.keyUp('escape', 30), false, '同一个键第二次松开不再匹配')
})

// 官方 OnReleased（HoldForMenuButton.cs:338-351）：Back 或 PauseGameplay 松开都 AbortConfirm，不看是谁开的头。
for (const [first, second, released] of [
  ['escape', 'mouseMiddle', 'escape'],
  ['escape', 'mouseMiddle', 'mouseMiddle'],
  ['mouseMiddle', 'escape', 'escape'],
  ['mouseMiddle', 'escape', 'mouseMiddle'],
] as const) {
  test(`控制器：${first} 与 ${second} 同时按着，松开 ${released} 就中止按住（OnReleased，HoldForMenuButton.cs:338-351）`, () => {
    const r = rig()
    r.settings.requireHold = true
    r.hold.keyDown(first, 0)
    r.hold.keyDown(second, 50)
    assert.equal(r.hold.keyUp(released, 100), true)
    r.hold.tick(10_000)
    assert.deepEqual(r.fired, [], '中止后不再触发')
    const other = released === first ? second : first
    assert.equal(r.hold.keyUp(other, 120), true, '另一个键之后松开也是按下过的键，但此时没有在按住，什么也不改')
    assert.equal(r.hold.view(10_000).progress, 0)
    assert.deepEqual(r.fired, [])
  })
}

test('控制器：键松开会中止鼠标开的按住（官方 OnReleased 不看按住是谁开的）', () => {
  const r = rig()
  r.settings.requireHold = true
  r.hold.pointerDown(1, 0)
  r.hold.keyDown('escape', 10) // 已经在按住：BeginConfirm 不起作用
  r.hold.keyUp('escape', 20)
  r.hold.tick(10_000)
  assert.deepEqual(r.fired, [], '松开 Esc 之后鼠标的按住不会再走满')
})
