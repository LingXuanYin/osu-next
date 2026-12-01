import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHoldToConfirm, DANGEROUS_HOLD_ACTIVATION_DELAY, HOLD_FADEOUT_DELAY, HOLD_OVERLAY_FINAL_FILL_ALPHA, HOLD_RELEASE_PAUSE_MS, holdOverlayAlpha, holdVolumeMultiplier, UI_HOLD_ACTIVATION_DELAY_DEFAULT } from './holdToConfirm.ts'

// 补间是浮点运算，逐位相等没有意义；公式在测试里用独立写法（不调 applyEasing），断言的是曲线形状本身。
function assertClose(actual: number, expected: number, what: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${what}：实际 ${actual}，期望 ${expected}`)
}

test('常量照官方：按住激活 500 ms（HoldToConfirmContainer.cs:27），松开回退 200 ms（:29），松开先停 200 ms（:112）', () => {
  assert.equal(DANGEROUS_HOLD_ACTIVATION_DELAY, 500)
  assert.equal(HOLD_FADEOUT_DELAY, 200)
  assert.equal(HOLD_RELEASE_PAUSE_MS, 200)
})

test('非危险按住的激活缺省 200 ms（OsuConfigManager.cs:191）；覆盖层 finalFillAlpha 缺省 1（HoldToConfirmOverlay.cs:31，两个 Hotkey 覆盖层都不传参）', () => {
  assert.equal(UI_HOLD_ACTIVATION_DELAY_DEFAULT, 200)
  assert.equal(HOLD_OVERLAY_FINAL_FILL_ALPHA, 1)
})

test('按住 499 ms 不触发，500 ms 触发', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  assert.equal(hold.takeFire(499), false)
  assert.equal(hold.takeFire(500), true)
})

test('按下的进度是 Easing.Out：t 时刻为 1 - (1 - t)²，起点 0，终点正好 1', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  assertClose(hold.progressAt(0), 0, '起点')
  assertClose(hold.progressAt(100), 1 - (1 - 0.2) ** 2, '20%')
  assertClose(hold.progressAt(250), 1 - (1 - 0.5) ** 2, '50%（线性会是 0.5）')
  assert.equal(hold.progressAt(500), 1)
})

test('中途松开：先停住 200 ms 不动（HoldToConfirmContainer.cs:112 的 Delay(200)），再按 Easing.InSine 在 200 ms 内回到 0（即 p0 × cos(πt/2)）', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  const p0 = hold.progressAt(250)
  hold.abort(250)
  assertClose(hold.progressAt(250), p0, '松开的那一刻不跳变')
  assertClose(hold.progressAt(449), p0, '停住的 200 ms 内不动')
  assertClose(hold.progressAt(550), p0 * Math.cos(Math.PI / 4), '停住之后 100 ms（t = 0.5，线性会是 p0 / 2）')
  assert.equal(hold.progressAt(650), 0)
  assert.equal(hold.takeFire(5000), false)
})

test('按住 499 ms 松开：不触发，之后也不触发', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  hold.abort(499)
  assert.equal(hold.takeFire(499), false)
  assert.equal(hold.takeFire(10_000), false)
})

test('松开 100 ms 后再按下：从当时的进度继续，时长按 500 × (1 − 进度) 算', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  hold.abort(250)
  const p1 = hold.progressAt(350)
  hold.begin(350)
  assertClose(hold.progressAt(350), p1, '按下的那一刻从 p1 接着走，不从 0 重来')
  const fireAt = 350 + DANGEROUS_HOLD_ACTIVATION_DELAY * (1 - p1)
  assert.equal(hold.takeFire(fireAt - 1), false)
  assert.equal(hold.takeFire(fireAt + 1), true)
})

test('已经朝 1 走着时再按下：不改节奏', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  hold.begin(100)
  assert.equal(hold.takeFire(499), false)
  assert.equal(hold.takeFire(500), true)
})

test('触发之后不再触发（AllowMultipleFires => false），重新按下也一样', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  assert.equal(hold.takeFire(500), true)
  hold.abort(600)
  hold.begin(700)
  assert.equal(hold.takeFire(1200), false)
  assert.equal(hold.progressAt(1200), 1)
})

test('进度已经到 1、还没被取走就松开：仍然触发一次，且进度不回落（官方 Confirm 在补间完成时已执行，之后的 AbortConfirm 无效）', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  hold.abort(600)
  assert.equal(hold.takeFire(600), true)
  assert.equal(hold.takeFire(601), false)
  assert.equal(hold.progressAt(900), 1)
})

test('从进度 0.5 起按：时长是 500 × 0.5 = 250 ms', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  const t0 = DANGEROUS_HOLD_ACTIVATION_DELAY * (1 - Math.SQRT1_2) // Easing.Out 下进度正好到 0.5 的时刻
  hold.abort(t0)
  assertClose(hold.progressAt(t0), 0.5, '松开时在 0.5')
  hold.begin(t0)
  assert.equal(hold.takeFire(t0 + 249), false)
  assert.equal(hold.takeFire(t0 + 251), true)
})

test('空闲时不触发、进度为 0；reset 之后可以重新按住', () => {
  const hold = createHoldToConfirm()
  assert.equal(hold.takeFire(1000), false)
  assert.equal(hold.progressAt(1000), 0)
  hold.begin(0)
  assert.equal(hold.takeFire(500), true)
  hold.reset()
  assert.equal(hold.progressAt(1000), 0)
  hold.begin(1000)
  assert.equal(hold.takeFire(1499), false)
  assert.equal(hold.takeFire(1500), true)
})

test('pending：按着还没触发、或补间在走（含松开后停住的 200 ms）时为真；触发后、或空闲时为假', () => {
  const hold = createHoldToConfirm()
  assert.equal(hold.pending(0), false)
  hold.begin(0)
  assert.equal(hold.pending(10), true)
  assert.equal(hold.takeFire(500), true)
  assert.equal(hold.pending(600), false)

  // 没触发就松开：100 起停住到 300，再回落到 500。
  const released = createHoldToConfirm()
  released.begin(0)
  released.abort(100)
  assert.equal(released.pending(150), true)
  assert.equal(released.pending(299), true)
  assert.equal(released.pending(499), true)
  assert.equal(released.pending(500), false)
})

test('激活时长作参数：传 200 时 200 ms 触发、中途进度按 Easing.Out（官方 OsuConfigManager.cs:191 的非危险缺省）', () => {
  const hold = createHoldToConfirm({ activationDelayMs: 200 })
  hold.begin(0)
  assertClose(hold.progressAt(100), 1 - (1 - 0.5) ** 2, '200 ms 的 50% 处是 Easing.Out 的 0.75')
  assert.equal(hold.takeFire(199), false)
  assert.equal(hold.takeFire(200), true)
})

test('激活时长可以是函数：每次按下（begin）时取一次当前值（官方 HoldActivationDelay 是绑定值，BeginConfirm 按下时读，HoldToConfirmContainer.cs:91-97）；按着期间改设置不影响这一次', () => {
  let delay = 200
  const hold = createHoldToConfirm({ activationDelayMs: () => delay })
  hold.begin(0)
  delay = 500 // 按着期间设置被改：这一次仍按 200
  assert.equal(hold.takeFire(199), false)
  assert.equal(hold.takeFire(200), true)
  hold.reset()
  hold.begin(1000) // 下一次按下取到新值 500
  assert.equal(hold.takeFire(1499), false)
  assert.equal(hold.takeFire(1500), true)
})

test('激活时长为 0（设置里拉到最左）：按下的那一刻就触发', () => {
  const hold = createHoldToConfirm({ activationDelayMs: () => 0 })
  hold.begin(10)
  assert.equal(hold.takeFire(10), true)
})

test('松开停住期间再按下：从停住的进度接着走（官方新补间替换未完成的停住与回落），时长 500 × (1 − 进度)', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  hold.abort(100)
  const p0 = 1 - (1 - 0.2) ** 2
  assertClose(hold.progressAt(150), p0, '停住中')
  hold.begin(150)
  assertClose(hold.progressAt(150), p0, '按下的那一刻仍是 p0，不跟着回落')
  const fireAt = 150 + DANGEROUS_HOLD_ACTIVATION_DELAY * (1 - p0)
  assert.equal(hold.takeFire(fireAt - 1), false)
  assert.equal(hold.takeFire(fireAt + 1), true)
})

test('已经触发之后松开：进度停在 1，不回落（官方 AbortConfirm 在 Fired 时直接返回，HoldToConfirmContainer.cs:105）', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  assert.equal(hold.takeFire(500), true)
  hold.abort(600)
  assert.equal(hold.progressAt(600), 1)
  assert.equal(hold.progressAt(800), 1)
  assert.equal(hold.progressAt(1000), 1)
  assert.equal(hold.pending(1000), false)
})

test('覆盖层不透明度与音量压低都是 progress × finalFillAlpha（HoldToConfirmOverlay.cs:54-56），音量是 1 − 它', () => {
  // 两个 Hotkey 覆盖层的 finalFillAlpha 都是 1：此时覆盖层 = 进度，音量 = 1 − 进度。
  assert.equal(holdOverlayAlpha(0.5), 0.5)
  assert.equal(holdVolumeMultiplier(0.5), 0.5)
  assert.equal(holdOverlayAlpha(0), 0)
  assert.equal(holdVolumeMultiplier(0), 1)
  assert.equal(holdOverlayAlpha(1), 1)
  assert.equal(holdVolumeMultiplier(1), 0)
  // 非 1 的 finalFillAlpha：覆盖层与压低都乘它。
  assert.equal(holdOverlayAlpha(0.5, 0.5), 0.25)
  assert.equal(holdVolumeMultiplier(0.5, 0.5), 0.75)
  assert.equal(holdOverlayAlpha(1, 0.5), 0.5)
  assert.equal(holdVolumeMultiplier(1, 0.5), 0.5)
})

test('覆盖层跟着按住的进度走：按住 250 ms（Easing.Out 下 0.75）时覆盖层 0.75、音量 0.25（激活 500 ms）', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  const p = hold.progressAt(250)
  assertClose(p, 0.75, '进度')
  assertClose(holdOverlayAlpha(p), 0.75, '覆盖层不透明度')
  assertClose(holdVolumeMultiplier(p), 0.25, '音量乘数')
})

// 13hm：右下「按住以暂停」按钮的 `HoldButton`（`HoldForMenuButton.cs:160`）`AllowMultipleFires => true`，且 `Confirm` 里立刻 `AbortConfirm()`（`:273`）。
test('allowMultipleFires：进度到 1 触发一次，随即按松开处理（停 200 ms 再 InSine 回 0），不停在 1，能再按再触发（HoldToConfirmContainer.cs:93、:105）', () => {
  const hold = createHoldToConfirm({ activationDelayMs: 200, allowMultipleFires: true })
  hold.begin(0)
  assert.equal(hold.takeFire(199), false)
  assert.equal(hold.takeFire(260), true, '轮询晚了 60 ms 也只触发一次')
  assert.equal(hold.takeFire(261), false)
  // 回落从补间走满的那一刻（200 ms，不是轮询的 260 ms）起算：停住 200 ms，再 InSine 200 ms。
  assertClose(hold.progressAt(399), 1, '停住期内保持 1')
  assertClose(hold.progressAt(500), Math.cos(Math.PI / 4), '停住之后 100 ms（t = 0.5）')
  assert.equal(hold.progressAt(600), 0)
  hold.begin(1000)
  assert.equal(hold.takeFire(1200), true, '第二次按住再触发')
})

test('allowMultipleFires：没触发就松开的路径与默认相同；松开后不再触发', () => {
  const hold = createHoldToConfirm({ activationDelayMs: 200, allowMultipleFires: true })
  hold.begin(0)
  hold.abort(100)
  assert.equal(hold.takeFire(5000), false)
})
