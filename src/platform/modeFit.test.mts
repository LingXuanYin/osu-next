// #159 第 2 节：各模式适合的方向与输入（见 modeFit.ts）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MODE_FITS, adviceKey, modeAdvice, modeFitOf, preferredOrientation, type ModeFit } from './modeFit.ts'

const touchPortrait = { input: 'touch', orientation: 'portrait' } as const
const touchLandscape = { input: 'touch', orientation: 'landscape' } as const
const desktopPortrait = { input: 'desktop', orientation: 'portrait' } as const
const desktopLandscape = { input: 'desktop', orientation: 'landscape' } as const

test('四个模式的取值：osu! 横屏 + 触屏；taiko、mania 横竖都行 + 触屏；catch 横屏、不支持触屏', () => {
  assert.deepEqual(MODE_FITS.osu, { orientation: 'landscape', touch: true })
  assert.deepEqual(MODE_FITS.taiko, { orientation: 'any', touch: true })
  assert.deepEqual(MODE_FITS.mania, { orientation: 'any', touch: true })
  assert.deepEqual(MODE_FITS.catch, { orientation: 'landscape', touch: false })
})

test('表里没有的模式：横竖都行、支持触屏（不提示）；原型链上的名字不算登记', () => {
  assert.deepEqual(modeFitOf('arcade-future'), { orientation: 'any', touch: true })
  assert.deepEqual(modeFitOf('toString'), { orientation: 'any', touch: true })
  assert.deepEqual(modeAdvice(modeFitOf('arcade-future'), touchPortrait), [])
})

test('竖屏手机选 osu!：建议横屏；转到横屏后没有提示', () => {
  assert.deepEqual(modeAdvice(modeFitOf('osu'), touchPortrait), [{ kind: 'rotate', to: 'landscape', required: false }])
  assert.deepEqual(modeAdvice(modeFitOf('osu'), touchLandscape), [])
})

test('taiko、mania 在触屏横竖都不提示', () => {
  for (const mode of ['taiko', 'mania']) {
    assert.deepEqual(modeAdvice(modeFitOf(mode), touchPortrait), [], mode)
    assert.deepEqual(modeAdvice(modeFitOf(mode), touchLandscape), [], mode)
  }
})

test('catch 在触屏：横屏只提示需要键盘；竖屏先提示键盘、再提示横屏', () => {
  assert.deepEqual(modeAdvice(modeFitOf('catch'), touchLandscape), [{ kind: 'needs-keyboard' }])
  assert.deepEqual(modeAdvice(modeFitOf('catch'), touchPortrait), [{ kind: 'needs-keyboard' }, { kind: 'rotate', to: 'landscape', required: false }])
})

test('桌面恒不提示（任何模式、任何方向）', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania']) {
    assert.deepEqual(modeAdvice(modeFitOf(mode), desktopPortrait), [], mode)
    assert.deepEqual(modeAdvice(modeFitOf(mode), desktopLandscape), [], mode)
  }
})

test('可扩展：只能横屏 / 只能竖屏的新模式给出 required 的旋转提示；适合竖屏的模式在横屏时建议竖屏', () => {
  const landscapeOnly: ModeFit = { orientation: 'landscape-only', touch: true }
  const portraitOnly: ModeFit = { orientation: 'portrait-only', touch: true }
  const portrait: ModeFit = { orientation: 'portrait', touch: true }
  assert.deepEqual(modeAdvice(landscapeOnly, touchPortrait), [{ kind: 'rotate', to: 'landscape', required: true }])
  assert.deepEqual(modeAdvice(landscapeOnly, touchLandscape), [])
  assert.deepEqual(modeAdvice(portraitOnly, touchLandscape), [{ kind: 'rotate', to: 'portrait', required: true }])
  assert.deepEqual(modeAdvice(portrait, touchLandscape), [{ kind: 'rotate', to: 'portrait', required: false }])
  assert.equal(preferredOrientation(portraitOnly), 'portrait')
  assert.equal(preferredOrientation(landscapeOnly), 'landscape')
  assert.equal(preferredOrientation(modeFitOf('mania')), null)
})

test('adviceKey：同模式同提示相同，换模式或提示变了就不同', () => {
  const a = adviceKey('osu', modeAdvice(modeFitOf('osu'), touchPortrait))
  assert.equal(a, adviceKey('osu', modeAdvice(modeFitOf('osu'), touchPortrait)))
  assert.notEqual(a, adviceKey('catch', modeAdvice(modeFitOf('catch'), touchPortrait)))
  assert.notEqual(
    adviceKey('x', [{ kind: 'rotate', to: 'landscape', required: false }]),
    adviceKey('x', [{ kind: 'rotate', to: 'landscape', required: true }]),
  )
})

test('#160 八个模式 × {触屏竖、触屏横、桌面} 的提示表', () => {
  const rotate = (to: 'portrait' | 'landscape', required: boolean) => ({ kind: 'rotate', to, required }) as const
  const table: Record<string, readonly [readonly unknown[], readonly unknown[], readonly unknown[]]> = {
    osu: [[rotate('landscape', false)], [], []],
    taiko: [[], [], []],
    catch: [[{ kind: 'needs-keyboard' }, rotate('landscape', false)], [{ kind: 'needs-keyboard' }], []],
    mania: [[], [], []],
    trace: [[], [rotate('portrait', true)], [{ kind: 'desktop-framed', to: 'portrait', required: false }]],
    dash: [[], [], []],
    scanline: [[rotate('landscape', true)], [], []],
    bounce: [[], [rotate('portrait', false)], []],
  }
  for (const [mode, [portrait, landscape, desktop]] of Object.entries(table)) {
    const fit = modeFitOf(mode)
    assert.deepEqual(modeAdvice(fit, touchPortrait), portrait, `${mode} touch portrait`)
    assert.deepEqual(modeAdvice(fit, touchLandscape), landscape, `${mode} touch landscape`)
    assert.deepEqual(modeAdvice(fit, desktopPortrait), desktop, `${mode} desktop portrait`)
    assert.deepEqual(modeAdvice(fit, desktopLandscape), desktop, `${mode} desktop landscape`)
  }
})

test('#160 桌面竖框提示有自己的 adviceKey', () => {
  const advice = modeAdvice(modeFitOf('trace'), desktopLandscape)
  assert.equal(adviceKey('trace', advice), 'trace:desktop-framed-portrait')
})
