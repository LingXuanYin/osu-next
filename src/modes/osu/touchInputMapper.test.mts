// #159：osu! 触点映射（touchInputMapper.ts，移植官方 `OsuTouchInputMapper`）。期望值按官方规则手推，行号见被测文件头注释。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OsuTouchInputMapper } from './touchInputMapper.ts'

const mapper = () => new OsuTouchInputMapper(() => 100)

test('单指点按：先挪光标到触点、再按左键；抬起松开左键', () => {
  const m = mapper()
  assert.deepEqual(m.down(1, 30, 40, false), [
    { kind: 'cursor', x: 30, y: 40 },
    { kind: 'press', action: 'leftButton' },
  ])
  assert.deepEqual(m.up(1), [{ kind: 'release', action: 'leftButton' }])
  assert.equal(m.activeTouchCount, 0)
})

test('单指拖动（滑条、转盘）：按住期间每次移动都挪光标，键一直按着', () => {
  const m = mapper()
  m.down(1, 0, 0, true)
  assert.deepEqual(m.move(1, 10, 0), [{ kind: 'cursor', x: 10, y: 0 }])
  assert.deepEqual(m.move(1, 10, 20), [{ kind: 'cursor', x: 10, y: 20 }])
  assert.deepEqual(m.up(1), [{ kind: 'release', action: 'leftButton' }])
})

test('第二指：第一指按着左键时按右键；没走远的非直接触点被新触点接管光标', () => {
  const m = mapper()
  m.down(1, 0, 0, false)
  assert.deepEqual(m.down(2, 200, 0, false), [
    { kind: 'cursor', x: 200, y: 0 },
    { kind: 'press', action: 'rightButton' },
  ])
  // 第一指再动，不再挪光标。
  assert.deepEqual(m.move(1, 5, 0), [])
  assert.deepEqual(m.move(2, 210, 0), [{ kind: 'cursor', x: 210, y: 0 }])
})

test('直接触点总是接管光标：第一指是直接触点、第二指也落在圆圈上，第二指接管', () => {
  const m = mapper()
  m.down(1, 0, 0, true)
  assert.deepEqual(m.down(2, 300, 300, true), [
    { kind: 'cursor', x: 300, y: 300 },
    { kind: 'press', action: 'rightButton' },
  ])
})

test('第一指是直接触点时，落在空处的第二指不接管光标，第一指的左键松开、第二指按右键（官方 :115-122）', () => {
  const m = mapper()
  m.down(1, 0, 0, true)
  assert.deepEqual(m.down(2, 300, 300, false), [
    { kind: 'release', action: 'leftButton' },
    { kind: 'press', action: 'rightButton' },
  ])
  assert.deepEqual(m.move(1, 5, 5), [{ kind: 'cursor', x: 5, y: 5 }], '第一指仍带光标')
  assert.deepEqual(m.move(2, 305, 305), [])
  assert.deepEqual(m.up(1), [], '第一指已不算按键')
})

test('第一指已拖过 100 单位（锁定带光标）：第二指不接管光标，且第一指的左键被松开、改由后来的手指左右交替', () => {
  const m = mapper()
  m.down(1, 0, 0, false)
  m.move(1, 60, 0)
  m.move(1, 120, 0) // 累计 120 ≥ 100
  assert.deepEqual(m.down(2, 400, 0, false), [
    { kind: 'release', action: 'leftButton' },
    { kind: 'press', action: 'rightButton' },
  ])
  // 第一指已不算按键：第三指按左键（没有触点按着左键了）。
  assert.deepEqual(m.down(3, 500, 0, false), [{ kind: 'press', action: 'leftButton' }])
  // 第一指抬起时没有键可松。
  assert.deepEqual(m.up(1), [])
})

test('累计不到 100 单位时第二指接管光标，第一指的左键保留', () => {
  const m = mapper()
  m.down(1, 0, 0, false)
  m.move(1, 99, 0)
  assert.deepEqual(m.down(2, 400, 0, false), [
    { kind: 'cursor', x: 400, y: 0 },
    { kind: 'press', action: 'rightButton' },
  ])
})

test('锁定距离每次现取（横竖屏切换后单位变了）', () => {
  let lock = 100
  const m = new OsuTouchInputMapper(() => lock)
  m.down(1, 0, 0, false)
  m.move(1, 50, 0)
  lock = 40
  assert.deepEqual(m.down(2, 400, 0, false), [
    { kind: 'release', action: 'leftButton' },
    { kind: 'press', action: 'rightButton' },
  ])
})

test('要按的键已被别的触点按着时，新触点不按键，但仍被跟踪', () => {
  const m = mapper()
  m.down(1, 0, 0, false) // 左键，带光标
  m.down(2, 10, 0, true) // 直接触点：右键，接管光标，1 的左键保留
  assert.equal(m.activeTouchCount, 2)
  // 3：有人按着左键 → 要按右键；右键已被 2 按着 → 不按。2 是带光标的直接触点 → 3 不接管，2 的右键松开。
  assert.deepEqual(m.down(3, 20, 0, false), [{ kind: 'release', action: 'rightButton' }])
  assert.equal(m.activeTouchCount, 3)
  assert.deepEqual(m.up(3), [], '3 没按过键')
  assert.deepEqual(m.up(2), [], '2 的键已经松开过')
  assert.deepEqual(m.up(1), [{ kind: 'release', action: 'leftButton' }])
})

test('带光标的触点抬起后，下一根手指接管光标', () => {
  const m = mapper()
  m.down(1, 0, 0, true)
  m.move(1, 300, 0)
  m.up(1)
  assert.deepEqual(m.down(2, 50, 60, false), [
    { kind: 'cursor', x: 50, y: 60 },
    { kind: 'press', action: 'leftButton' },
  ])
})

test('releaseAll：每个还按着的键松开一次，之后不再跟踪任何触点', () => {
  const m = mapper()
  m.down(1, 0, 0, false)
  m.down(2, 0, 0, false)
  assert.deepEqual(m.releaseAll(), [
    { kind: 'release', action: 'leftButton' },
    { kind: 'release', action: 'rightButton' },
  ])
  assert.equal(m.activeTouchCount, 0)
  assert.deepEqual(m.up(1), [])
})

test('未跟踪的触点移动、抬起什么也不吐', () => {
  const m = mapper()
  assert.deepEqual(m.move(9, 1, 1), [])
  assert.deepEqual(m.up(9), [])
})
