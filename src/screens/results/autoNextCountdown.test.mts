// #87 D4 / Q10 / Q12：结算页自动下一张的倒数（`autoNextCountdown.ts`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AUTO_NEXT_COUNTDOWN_MS, autoNextKeyEffect, cancelAutoNext, startAutoNext, stepAutoNext } from './autoNextCountdown.ts'

test('倒数：不合格的局不走；合格的局第一帧起算，2.5 s 走完开一次', () => {
  assert.deepEqual(startAutoNext(false), { phase: 'off' })
  let s = startAutoNext(true)
  let step = stepAutoNext(s, 10_000, false)
  assert.deepEqual([step.progress, step.fire], [0, false])
  s = step.state
  step = stepAutoNext(s, 10_000 + AUTO_NEXT_COUNTDOWN_MS / 2, false)
  assert.deepEqual([step.progress, step.fire], [0.5, false])
  s = step.state
  step = stepAutoNext(s, 10_000 + AUTO_NEXT_COUNTDOWN_MS, false)
  assert.equal(step.fire, true)
  s = step.state
  assert.equal(stepAutoNext(s, 20_000, false).fire, false, '只开一次')
})

test('倒数：标签页隐藏时停在 0、不开；回到前台从头走', () => {
  let s = stepAutoNext(startAutoNext(true), 0, false).state
  s = stepAutoNext(s, 2000, false).state
  const hidden = stepAutoNext(s, 60_000, true)
  assert.deepEqual([hidden.progress, hidden.fire], [0, false])
  const back = stepAutoNext(hidden.state, 61_000, false)
  assert.deepEqual([back.progress, back.fire], [0, false])
  assert.equal(stepAutoNext(back.state, 61_000 + AUTO_NEXT_COUNTDOWN_MS - 1, false).fire, false)
  assert.equal(stepAutoNext(back.state, 61_000 + AUTO_NEXT_COUNTDOWN_MS, false).fire, true)
})

test('倒数：指针按下取消（留在结算页，不再走）；按键：任意键开、已有含义的键取消、重复与修饰键不理', () => {
  const running = stepAutoNext(startAutoNext(true), 0, false).state
  const cancelled = cancelAutoNext(running)
  assert.equal(cancelled.phase, 'cancelled')
  assert.equal(stepAutoNext(cancelled, 99_999, false).fire, false)
  assert.equal(autoNextKeyEffect(running, { code: 'KeyA', repeat: false, bound: false }), 'advance')
  assert.equal(autoNextKeyEffect(running, { code: 'Space', repeat: false, bound: false }), 'advance')
  assert.equal(autoNextKeyEffect(running, { code: 'Escape', repeat: false, bound: true }), 'cancel')
  assert.equal(autoNextKeyEffect(running, { code: 'KeyA', repeat: true, bound: false }), 'ignore')
  assert.equal(autoNextKeyEffect(running, { code: 'ShiftLeft', repeat: false, bound: false }), 'ignore')
  assert.equal(autoNextKeyEffect(cancelled, { code: 'KeyA', repeat: false, bound: false }), 'ignore')
})

test('倒数：组合键、Tab、功能键、媒体键不开下一张，停掉倒数、照原来的意思走', () => {
  const running = stepAutoNext(startAutoNext(true), 0, false).state
  const eff = (code: string, chord = false) => autoNextKeyEffect(running, { code, repeat: false, bound: false, chord })
  assert.equal(eff('KeyR', true), 'cancel', 'Ctrl+R 是浏览器的刷新')
  assert.equal(eff('KeyT', true), 'cancel')
  assert.equal(eff('Tab'), 'cancel')
  assert.equal(eff('F11'), 'cancel')
  assert.equal(eff('F12'), 'cancel')
  assert.equal(eff('MediaPlayPause'), 'cancel')
  assert.equal(eff('AudioVolumeUp'), 'cancel')
  assert.equal(eff('BrowserBack'), 'cancel')
  assert.equal(eff('Enter'), 'advance')
  assert.equal(eff('KeyZ'), 'advance')
  assert.equal(eff('Digit1'), 'advance')
})

test('Q10：真人打完的一局（handEnded）：游玩键不开也不停；只有 Enter / 小键盘 Enter / Space 开；有含义的键照旧停；其余普通键不理', () => {
  const running = stepAutoNext(startAutoNext(true), 0, false).state
  const eff = (code: string, extra: { gameplay?: boolean; bound?: boolean; chord?: boolean } = {}) =>
    autoNextKeyEffect(running, { code, repeat: false, bound: extra.bound ?? false, chord: extra.chord ?? false, handEnded: true, gameplay: extra.gameplay ?? false })
  assert.equal(eff('KeyZ', { gameplay: true }), 'ignore', 'osu! 的 Z 还在连打')
  assert.equal(eff('KeyD', { gameplay: true }), 'ignore')
  assert.equal(eff('Space', { gameplay: true }), 'ignore', 'mania 奇数键位的中间列')
  assert.equal(eff('Enter'), 'advance')
  assert.equal(eff('NumpadEnter'), 'advance')
  assert.equal(eff('Space'), 'advance')
  assert.equal(eff('KeyQ'), 'ignore', '别的普通键不开')
  assert.equal(eff('Escape', { bound: true }), 'cancel')
  assert.equal(eff('KeyO', { chord: true }), 'cancel')
  assert.equal(eff('F5'), 'cancel')
  // 指针按下照旧取消。
  assert.equal(cancelAutoNext(running).phase, 'cancelled')
  // 电台自动在手时结束的一局（handEnded 为假）照旧：普通键（哪怕是游玩键）开。
  assert.equal(autoNextKeyEffect(running, { code: 'KeyZ', repeat: false, bound: false, handEnded: false, gameplay: true }), 'advance')
})
