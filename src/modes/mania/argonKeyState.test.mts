import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ArgonKeyState, newArgonKeyValues } from './argonKeyState.ts'

// 每一列键区与列背景的动画状态（墙钟毫秒）。期望值由官方公式手算，算式在注释里：
// OutQuint(0.5) = 1 − 1/32 = 0.96875，OutQuint(0.2) = 1 − 0.8^5 = 0.67232。
// 官方的 FadeTo / ScaleTo / FadeColour / TransformTo 都从当前值起算（框架 `TargetGroupingTransformTracker.cs:121-157`），
// 所以每次按下/松开先记下那一刻的当前值（`from`），再用曲线推进。

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: got ${actual}, want ${expected}`)
}

test('没按过：背景与列覆层 alpha 0、灰线与下图标没变白、上图标缩放 1、光晕半径与 alpha 都是 0、闪色 0', () => {
  const state = new ArgonKeyState()
  const v = state.valuesAt(5000, newArgonKeyValues())
  near(v.keyAlpha, 0, '键区背景 alpha')
  near(v.flashWeight, 0, '闪色权重')
  near(v.lineWhite, 0, '灰线变白的权重')
  near(v.topIconScale, 1, '上图标缩放')
  near(v.bottomWhite, 0, '下图标变白的权重')
  near(v.overlayAlpha, 0, '列覆层 alpha')
  near(v.lineGlowRadius, 0, '灰线光晕半径')
  near(v.lineGlowAlpha, 0, '灰线光晕 alpha')
  assert.equal(state.isPressed(), false)
})

test('按下：键区背景 70 ms 到 1、200 ms 起 500 ms 线性到 0.8；灰线 70 ms 变白；上图标缩到 0.9；闪色 200 ms 退完；列覆层 50 ms 到 1、300 ms 到 0.5', () => {
  const state = new ArgonKeyState()
  state.press(1000)
  const v = newArgonKeyValues()
  state.valuesAt(1035, v)
  near(v.keyAlpha, 0.96875, '+35 ms 背景：OutQuint(0.5)')
  near(v.lineWhite, 0.96875, '+35 ms 灰线：OutQuint(0.5)')
  near(v.bottomWhite, 0.96875, '+35 ms 下图标')
  state.valuesAt(1070, v)
  near(v.keyAlpha, 1, '+70 ms 背景')
  near(v.topIconScale, 0.9, '+70 ms 上图标缩放')
  near(v.lineGlowRadius, 20, '+70 ms 灰线光晕半径')
  near(v.lineGlowAlpha, 0.4, '+70 ms 灰线光晕 alpha')
  near(v.topGlowAlpha, 0.1, '+70 ms 上图标光晕 alpha')
  near(v.bottomGlowRadius, 60, '+70 ms 下图标光晕半径')
  near(v.bottomGlowAlpha, 0.2, '+70 ms 下图标光晕 alpha')
  state.valuesAt(1100, v)
  near(v.flashWeight, 0.03125, '+100 ms 闪色：1 − OutQuint(0.5)')
  state.valuesAt(1050, v)
  near(v.overlayAlpha, 1, '+50 ms 列覆层')
  state.valuesAt(1450, v)
  near(v.keyAlpha, 0.9, '+450 ms 背景：1 − 0.2 × (450 − 200)/500')
  near(v.overlayAlpha, 0.5, '+450 ms 列覆层：+300 ms 起保持 0.5')
  assert.equal(state.isPressed(), true)
})

test('松开：键区背景 50 ms 降到 0.3、再 800 ms 淡出；灰线与下图标 800 ms 回去；上图标 200 ms 回 1；列覆层 250 ms 淡出（从松开那一刻的值起）', () => {
  const state = new ArgonKeyState()
  state.press(1000)
  state.release(2000)
  const v = newArgonKeyValues()
  state.valuesAt(2050, v)
  near(v.keyAlpha, 0.3, '松开 +50 ms 背景（按住已稳定在 0.8，从 0.8 到 0.3）')
  state.valuesAt(2450, v)
  near(v.keyAlpha, 0.009375, '松开 +450 ms 背景：0.3 × (1 − OutQuint((450 − 50)/800 = 0.5)) = 0.3 × 0.03125')
  state.valuesAt(2200, v)
  near(v.topIconScale, 1, '松开 +200 ms 上图标')
  state.valuesAt(2800, v)
  near(v.lineWhite, 0, '松开 +800 ms 灰线')
  near(v.bottomWhite, 0, '松开 +800 ms 下图标')
  near(v.lineGlowAlpha, 0, '松开 +800 ms 光晕 alpha')
  near(v.lineGlowRadius, 25, '松开 +800 ms 灰线光晕半径')
  state.valuesAt(2125, v)
  near(v.overlayAlpha, 0.015625, '松开 +125 ms 列覆层：从 0.5：0.5 × (1 − OutQuint(0.5))')
  assert.equal(state.isPressed(), false)
})

test('中途松开：按下 35 ms 时松开，松开的曲线从 0.96875 起算；松开 10 ms 内再按下，按下的曲线从那一刻的值起算', () => {
  const state = new ArgonKeyState()
  state.press(0)
  state.release(35)
  const v = newArgonKeyValues()
  state.valuesAt(35, v)
  near(v.keyAlpha, 0.96875, '松开瞬间')
  // 松开 +10 ms：from = 0.96875，to = 0.3，OutQuint(10/50 = 0.2) = 0.67232 → 0.96875 + (0.3 − 0.96875) × 0.67232 = 0.51915…
  state.valuesAt(45, v)
  const mid = 0.96875 + (0.3 - 0.96875) * 0.67232
  near(v.keyAlpha, mid, '松开 +10 ms')
  state.press(45)
  state.valuesAt(45, v)
  near(v.keyAlpha, mid, '再按下的瞬间：从当前值起算')
  state.valuesAt(80, v)
  // 再按下 +35 ms：mid + (1 − mid) × OutQuint(0.5)
  near(v.keyAlpha, mid + (1 - mid) * 0.96875, '再按下 +35 ms')
})

test('闪色只由最近一次按下决定，松开不打断它（官方松开没有颜色变换，FlashColour 的 200 ms 照常退完）', () => {
  const state = new ArgonKeyState()
  state.press(0)
  state.release(50)
  const v = newArgonKeyValues()
  state.valuesAt(100, v)
  near(v.flashWeight, 0.03125, '+100 ms（松开后）闪色仍在退')
  state.valuesAt(200, v)
  near(v.flashWeight, 0, '+200 ms')
})

test('reset：丢掉按住状态（seek 回到按下之前），回到没按过的值', () => {
  const state = new ArgonKeyState()
  state.press(0)
  state.reset()
  const v = state.valuesAt(100, newArgonKeyValues())
  near(v.keyAlpha, 0, '背景')
  near(v.overlayAlpha, 0, '列覆层')
  assert.equal(state.isPressed(), false)
})
