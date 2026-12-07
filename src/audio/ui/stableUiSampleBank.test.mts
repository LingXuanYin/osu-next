// #198「对齐 stable」：界面音效换成皮肤里的文件。接缝：`StableUiSampleBank`（注入当前层与解码函数）。
// 规则（工单 + leader 裁定）：皮肤里没有这个文件时播原生；有文件就听皮肤的——解码成功且有内容播皮肤的，
// 解码失败（console.error）或解码出来短于 10 ms 都按静音（stable 皮肤放空文件就是要关掉这个音），每个音效名只 console.warn 一次；
// 切回 lazer（当前层为 null）恢复原生。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { StableUiSampleBank, type StableSampleLayer, type StableUiSampleBankDeps } from './stableUiSampleBank.ts'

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

/** 假解码出的「时长」：URL 里带 empty 的算 5 ms（近乎无内容），其余 200 ms。 */
const fakeDurationMs = (buffer: string): number => (buffer.includes('empty') ? 5 : 200)

function deps(
  activeLayer: () => StableSampleLayer | null,
  decode: (url: string) => Promise<string>,
  log: { errors?: [string, unknown][]; silenced?: [string, string, string][] } = {},
): StableUiSampleBankDeps<string> {
  return {
    activeLayer,
    decode,
    durationMs: fakeDurationMs,
    reportError: (name, err) => (log.errors ? log.errors.push([name, err]) : assert.fail(`不该报错：${name}`)),
    reportSilenced: (name, url, reason) => (log.silenced ? log.silenced.push([name, url, reason]) : assert.fail(`不该静音：${name}`)),
  }
}

test('没有生效的 stable 皮肤：一律返回 null（播原生），不解码', async () => {
  const dec = manualDecoder()
  const bank = new StableUiSampleBank(deps(() => null, dec.decode))
  bank.sync()
  assert.equal(bank.lookup('hover:default', ''), null)
  await bank.settled()
  assert.deepEqual(dec.calls, [])
})

test('皮肤有的文件预解码好之后用皮肤的；没有的、没映射的返回 null', async () => {
  const dec = manualDecoder()
  const layer = layerWith({ 'click-short': 'u:click-short', 'check-on': 'u:check-on' })
  const bank = new StableUiSampleBank(deps(() => layer, dec.decode))
  bank.sync()
  assert.deepEqual([...dec.calls].sort(), ['u:check-on', 'u:click-short'], '只解码皮肤里真有的文件，各一次')
  assert.equal(bank.lookup('hover:default', ''), null, '解码完之前播原生')
  dec.resolveAll()
  await bank.settled()
  assert.deepEqual(bank.lookup('hover:tab', 'x'), { kind: 'skin', buffer: 'buf(u:click-short)', name: 'click-short', url: 'u:click-short' })
  const on = bank.lookup('checkOn', '')
  assert.equal(on?.kind === 'skin' ? on.buffer : null, 'buf(u:check-on)')
  assert.equal(bank.lookup('checkOff', ''), null, '皮肤里没有 check-off 这个文件：播原生')
  assert.equal(bank.lookup('overlayPopIn', ''), null, '没映射：原生')
  bank.sync()
  assert.equal(dec.calls.length, 2, '同一层再 sync 不重复解码')
})

test('解码失败：console.error（经 reportError）一次 + 静音提示一次，之后按静音播，不回退原生、不重试', async () => {
  const dec = manualDecoder()
  const errors: [string, unknown][] = []
  const silenced: [string, string, string][] = []
  const layer = layerWith({ 'click-short': 'u:bad', 'check-on': 'u:ok' })
  const bank = new StableUiSampleBank(deps(() => layer, dec.decode, { errors, silenced }))
  bank.sync()
  const boom = new Error('EncodingError')
  dec.fail('u:bad', boom)
  dec.resolveAll()
  await bank.settled()
  assert.deepEqual(errors, [['click-short', boom]])
  assert.deepEqual(silenced, [['click-short', 'u:bad', 'decode-failed']])
  assert.deepEqual(bank.lookup('hover:default', ''), { kind: 'silent', name: 'click-short', url: 'u:bad', reason: 'decode-failed' })
  assert.equal(bank.lookup('checkOn', '')?.kind, 'skin')
  bank.sync()
  await bank.settled()
  assert.equal(dec.calls.length, 2, '失败的不重试')
  assert.equal(silenced.length, 1, '查多少次都只提示一次')
})

test('解码成功但短于 10 ms（空文件关音效）：静音，console.warn 一次；10 ms 以上照常播皮肤的', async () => {
  const dec = manualDecoder()
  const silenced: [string, string, string][] = []
  const layer = layerWith({ 'click-short': 'u:empty', 'check-on': 'u:ok' })
  const bank = new StableUiSampleBank(deps(() => layer, dec.decode, { silenced }))
  bank.sync()
  dec.resolveAll()
  await bank.settled()
  assert.deepEqual(silenced, [['click-short', 'u:empty', 'empty']])
  assert.deepEqual(bank.lookup('hover:default', ''), { kind: 'silent', name: 'click-short', url: 'u:empty', reason: 'empty' })
  assert.equal(bank.lookup('checkOn', '')?.kind, 'skin')
  assert.equal(bank.lookup('checkOff', ''), null, '没有这个文件的仍播原生')
})

test('同一份皮肤切 lazer 再切回 stable：重新解码，但同一个音效名不再重复提示', async () => {
  const dec = manualDecoder()
  const errors: [string, unknown][] = []
  const silenced: [string, string, string][] = []
  const layer = layerWith({ 'click-short': 'u:empty', 'check-on': 'u:bad' })
  let current: StableSampleLayer | null = layer
  const bank = new StableUiSampleBank(deps(() => current, dec.decode, { errors, silenced }))
  for (let round = 0; round < 2; round++) {
    current = layer
    bank.sync()
    dec.fail('u:bad', new Error('EncodingError'))
    dec.resolveAll()
    await bank.settled()
    assert.equal(bank.lookup('checkOn', '')?.kind, 'silent')
    current = null
    bank.sync()
  }
  assert.equal(errors.length, 1)
  assert.deepEqual(silenced.map(([name]) => name).sort(), ['check-on', 'click-short'])
})

test('切到 lazer（当前层变 null）立即回原生；切回来重新解码新层；旧层迟到的解码结果不混进来', async () => {
  const dec = manualDecoder()
  let current: StableSampleLayer | null = layerWith({ 'click-short': 'u:a' })
  const bank = new StableUiSampleBank(deps(() => current, dec.decode))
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
  const bank = new StableUiSampleBank(deps(() => layer, dec.decode))
  assert.equal(bank.lookup('hover:default', ''), null)
  assert.deepEqual(dec.calls, ['u:x'])
  dec.resolveAll()
  await bank.settled()
  assert.equal(bank.lookup('hover:default', '')?.name, 'click-short')
})
