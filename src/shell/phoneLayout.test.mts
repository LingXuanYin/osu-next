// #159：手机版式的判据（`phoneLayout.ts`）。视口是手写的字面量。
import test from 'node:test'
import assert from 'node:assert/strict'
import { phoneLayoutOf } from './phoneLayout.ts'

const p = (w: number, h: number) => phoneLayoutOf({ viewportWidth: w, viewportHeight: h, orientation: h > w ? 'portrait' : 'landscape' })

test('手机竖屏 390×844、412×915 是 portrait；横屏 844×390 是 landscape', () => {
  assert.equal(p(390, 844), 'portrait')
  assert.equal(p(412, 915), 'portrait')
  assert.equal(p(844, 390), 'landscape')
  assert.equal(p(915, 412), 'landscape')
})

test('桌面与平板视口不是手机版式', () => {
  for (const [w, h] of [[1280, 720], [1920, 1080], [1024, 768], [768, 1024], [1366, 500]] as const) assert.equal(p(w, h), null, `${w}×${h}`)
})

test('#159 触屏点按目标：只有 input 为 touch 时打开（与视口无关），桌面为 false', async () => {
  const { touchTargetsOf } = await import('./phoneLayout.ts')
  assert.equal(touchTargetsOf({ input: 'touch' }), true)
  assert.equal(touchTargetsOf({ input: 'desktop' }), false)
})
