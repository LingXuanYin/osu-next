// #198「对齐 stable」：界面音效换成皮肤里的文件。接缝：`StableUiSampleBank`（注入当前层与解码函数）。
// 规则（工单）：皮肤有这个文件时用皮肤的，没有时用原生的；解码失败时 console.error，然后回退原生，不能静音；切回 lazer（当前层为 null）恢复原生。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { StableUiSampleBank, type StableSampleLayer } from './stableUiSampleBank.ts'

/** 假的皮肤层：文件名 → URL。 */
function layerWith(files: Record<string, string>): StableSampleLayer {
  return { getSampleUrl: (name: string) => (Object.hasOwn(files, name) ? files[name]! : null) }
}

/** 手动放行的解码：`decode(url)` 返回挂起的 Promise，`resolveAll` / `fail` 决定结果。 */
function manualDecoder() {
  const pending = new Map<string, { resolve: (b: string) => void; reject: (e: unknown) => void }>()
  const calls: string[] = []
  return {
    calls,
    decode(url: string): Promise<string> {
      calls.push(url)
      return new Promise<string>((resolve, reject) => pending.set(url, { resolve, reject }))
    },
    resolveAll() {
      for (const [url, p] of pending) p.resolve(`buf(${url})`)
      pending.clear()
    },
    fail(url: string, err: unknown) {
      pending.get(url)!.reject(err)
      pending.delete(url)
    },
  }
}

test('没有生效的 stable 皮肤：一律返回 null（播原生），不解码', async () => {
  const dec = manualDecoder()
  const bank = new StableUiSampleBank({ activeLayer: () => null, decode: dec.decode, reportError: () => assert.fail('不该报错') })
  bank.sync()
  assert.equal(bank.lookup('hover:default', ''), null)
  await bank.settled()
  assert.deepEqual(dec.calls, [])
})

test('皮肤有的文件预解码好之后用皮肤的；没有的、没映射的返回 null', async () => {
  const dec = manualDecoder()
  const layer = layerWith({ 'click-short': 'u:click-short', 'check-on': 'u:check-on' })
  const bank = new StableUiSampleBank({ activeLayer: () => layer, decode: dec.decode, reportError: () => assert.fail('不该报错') })
  bank.sync()
  assert.deepEqual([...dec.calls].sort(), ['u:check-on', 'u:click-short'], '只解码皮肤里真有的文件，各一次')
  assert.equal(bank.lookup('hover:default', ''), null, '解码完之前播原生')
  dec.resolveAll()
  await bank.settled()
  assert.deepEqual(bank.lookup('hover:tab', 'x'), { buffer: 'buf(u:click-short)', name: 'click-short', url: 'u:click-short' })
  assert.equal(bank.lookup('checkOn', '')?.buffer, 'buf(u:check-on)')
  assert.equal(bank.lookup('checkOff', ''), null, '皮肤没有 check-off：原生')
  assert.equal(bank.lookup('overlayPopIn', ''), null, '没映射：原生')
  bank.sync()
  assert.equal(dec.calls.length, 2, '同一层再 sync 不重复解码')
})

test('解码失败：console.error（经 reportError）一次，之后回退原生，不重试', async () => {
  const dec = manualDecoder()
  const errors: [string, unknown][] = []
  const layer = layerWith({ 'click-short': 'u:bad', 'check-on': 'u:ok' })
  const bank = new StableUiSampleBank({ activeLayer: () => layer, decode: dec.decode, reportError: (name, err) => errors.push([name, err]) })
  bank.sync()
  const boom = new Error('EncodingError')
  dec.fail('u:bad', boom)
  dec.resolveAll()
  await bank.settled()
  assert.deepEqual(errors, [['click-short', boom]])
  assert.equal(bank.lookup('hover:default', ''), null)
  assert.equal(bank.lookup('checkOn', '')?.name, 'check-on')
  bank.sync()
  await bank.settled()
  assert.equal(dec.calls.length, 2, '失败的不重试')
})

test('切到 lazer（当前层变 null）立即回原生；切回来重新解码新层；旧层迟到的解码结果不混进来', async () => {
  const dec = manualDecoder()
  let current: StableSampleLayer | null = layerWith({ 'click-short': 'u:a' })
  const bank = new StableUiSampleBank({ activeLayer: () => current, decode: dec.decode, reportError: () => {} })
  bank.sync()
  dec.resolveAll()
  await bank.settled()
  assert.equal(bank.lookup('hover:default', '')?.url, 'u:a')

  current = null
  assert.equal(bank.lookup('hover:default', ''), null, 'lookup 自己看当前层，不必等通知')

  const second = layerWith({ 'click-short': 'u:b' })
  current = second
  bank.sync()
  assert.equal(bank.lookup('hover:default', ''), null, '新层还没解码完：原生')
  // 再换一层，前一层的解码这时才回来：不能写进新层的表。
  current = layerWith({ 'click-short': 'u:c' })
  bank.sync()
  dec.resolveAll()
  await bank.settled()
  assert.equal(bank.lookup('hover:default', '')?.url, 'u:c')
})

test('lookup 遇到没 sync 过的新层会自己开始解码（这一次仍播原生）', async () => {
  const dec = manualDecoder()
  const layer = layerWith({ 'click-short': 'u:x' })
  const bank = new StableUiSampleBank({ activeLayer: () => layer, decode: dec.decode, reportError: () => {} })
  assert.equal(bank.lookup('hover:default', ''), null)
  assert.deepEqual(dec.calls, ['u:x'])
  dec.resolveAll()
  await bank.settled()
  assert.equal(bank.lookup('hover:default', '')?.name, 'click-short')
})
