// 05c：星幕喷泉发射音的输出端（原创合成的音源 + 接进应用的音效总线）。Node 没有 `AudioContext`：用一个最小的假上下文（只实现输出端用到的那几个方法），
// 注入真正的 `AudioManager`——这样「接音效总线」断言的是真实的 `effectGain` 节点，而它的增益由现有的音效音量设置驱动（`AudioManager.setVolumes`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioManager } from './AudioManager.ts'
import { createStarFountainSoundOutput, loopSoundSpec, prewarmStarFountainSounds, shootSoundSpec } from './starFountainSoundOutput.ts'
import { synthSoundDataUri, decodeWavDataUri } from '../skin/audio/wavSynth.ts'

class FakeParam {
  value: number
  constructor(initial: number) {
    this.value = initial
  }
  setValueAtTime(v: number): void {
    this.value = v
  }
  setTargetAtTime(v: number): void {
    this.value = v
  }
}
class FakeNode {
  connectedTo: unknown[] = []
  connect(dest: unknown): unknown {
    this.connectedTo.push(dest)
    return dest
  }
  disconnect(): void {
    this.connectedTo = []
  }
}
class FakeGain extends FakeNode {
  gain = new FakeParam(1)
}
class FakeSource extends FakeNode {
  buffer: { id: number } | null = null
  loop = false
  started = false
  stopped = false
  start(): void {
    this.started = true
  }
  stop(): void {
    this.stopped = true
  }
}
class FakeContext {
  currentTime = 0
  state = 'running'
  destination = new FakeNode()
  decodes: number[] = []
  gains: FakeGain[] = []
  sources: FakeSource[] = []
  createGain(): FakeGain {
    const g = new FakeGain()
    this.gains.push(g)
    return g
  }
  createBufferSource(): FakeSource {
    const s = new FakeSource()
    this.sources.push(s)
    return s
  }
  resume(): Promise<void> {
    return Promise.resolve()
  }
  async decodeAudioData(buffer: ArrayBuffer): Promise<{ id: number }> {
    this.decodes.push(buffer.byteLength)
    return { id: this.decodes.length }
  }
}

function setup() {
  ;(globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeContext
  const manager = new AudioManager()
  const ctx = manager.context as unknown as FakeContext
  // 管理器建总线时已经创建了若干增益节点：记下基线，之后只看输出端新建的。
  const baseGains = ctx.gains.length
  const output = createStarFountainSoundOutput(manager)
  return { manager, ctx, output, outputGains: () => ctx.gains.slice(baseGains) }
}
/** 让解码的 Promise 链走完。 */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

test('音源是原创合成：两个 SoundSpec 都能合成出合法的 16-bit PCM WAV；循环音包络平（不衰减）、发射音是衰减的；都不含二进制资源', () => {
  const shoot = decodeWavDataUri(synthSoundDataUri(shootSoundSpec()))
  const loop = decodeWavDataUri(synthSoundDataUri(loopSoundSpec()))
  for (const w of [shoot, loop]) {
    assert.equal(w.bitsPerSample, 16)
    assert.equal(w.channels, 1)
    assert.ok(w.samples.length > 1000)
  }
  const rms = (s: Int16Array, from: number, to: number): number => {
    let sum = 0
    for (let i = from; i < to; i++) sum += s[i]! * s[i]!
    return Math.sqrt(sum / (to - from))
  }
  const seg = (s: Int16Array) => Math.floor(s.length / 4)
  // 发射音：后四分之一比前四分之一轻得多（衰减）。
  assert.ok(rms(shoot.samples, shoot.samples.length - seg(shoot.samples), shoot.samples.length) < rms(shoot.samples, 0, seg(shoot.samples)) * 0.5)
  // 循环音：首尾四分之一的响度相当（能首尾相接地循环，不会每一圈都有一次「渐弱」）。
  const first = rms(loop.samples, 0, seg(loop.samples))
  const last = rms(loop.samples, loop.samples.length - seg(loop.samples), loop.samples.length)
  assert.ok(last > first * 0.8 && last < first * 1.25, `首 ${first} 尾 ${last}`)
})

test('发射音：一次性音源 → 增益 → 音效总线（effectGain）；每次发射一路新的，互不打断', async () => {
  const { manager, ctx, output } = setup()
  output.playShoot()
  output.playShoot()
  await settle()
  const shots = ctx.sources.filter((s) => s.started)
  assert.equal(shots.length, 2)
  for (const s of shots) {
    assert.equal(s.loop, false)
    assert.equal(s.stopped, false)
    const gain = s.connectedTo[0] as FakeGain
    assert.ok(gain instanceof FakeGain)
    assert.deepEqual(gain.connectedTo, [manager.effectGain], '接音效总线')
  }
})

test('接的是真实的音效总线：现有的音效音量设置改变总线增益，发射音与循环音都经过它（音量随应用的音效音量变化）', async () => {
  const { manager, ctx, output } = setup()
  output.startLoop()
  await settle()
  const loop = ctx.sources.find((s) => s.loop)!
  assert.ok(loop.started)
  assert.deepEqual((loop.connectedTo[0] as FakeGain).connectedTo, [manager.effectGain])
  manager.setVolumes({ effect: 0.25 })
  assert.equal((manager.effectGain as unknown as FakeGain).gain.value, 0.25)
  manager.setVolumes({ effect: 0 })
  assert.equal((manager.effectGain as unknown as FakeGain).gain.value, 0)
})

test('循环音：loop = true；startLoop 已在播不重启；setLoopVolume 写进它自己的增益；stopLoop 停掉；停掉之后再起是新的一路', async () => {
  const { ctx, output, outputGains } = setup()
  output.startLoop()
  output.startLoop()
  await settle()
  const loops = ctx.sources.filter((s) => s.loop)
  assert.equal(loops.length, 1, '已在播不重启')
  assert.equal(loops[0]!.started, true)
  output.setLoopVolume(0.4)
  const loopGain = loops[0]!.connectedTo[0] as FakeGain
  assert.equal(loopGain.gain.value, 0.4)
  assert.ok(outputGains().includes(loopGain))
  output.stopLoop()
  assert.equal(loops[0]!.stopped, true)
  output.startLoop()
  await settle()
  assert.equal(ctx.sources.filter((s) => s.loop).length, 2)
  // 新的一路带着当前音量（官方起播前先把音量设好）。
  const again = ctx.sources.filter((s) => s.loop)[1]!
  assert.equal((again.connectedTo[0] as FakeGain).gain.value, 0.4)
})

test('循环音暂停：暂停时停掉音源、继续时重新起（合成的平稳循环，接不接位置听不出）；暂停中 startLoop 不出声，继续后才出声', async () => {
  const { ctx, output } = setup()
  output.startLoop()
  await settle()
  const first = ctx.sources.find((s) => s.loop)!
  output.setLoopPaused(true)
  assert.equal(first.stopped, true)
  output.setLoopPaused(false)
  await settle()
  assert.equal(ctx.sources.filter((s) => s.loop).length, 2, '继续后重新起了一路')

  // 暂停状态下起循环音：不出声。
  output.stopLoop()
  output.setLoopPaused(true)
  const before = ctx.sources.filter((s) => s.loop).length
  output.startLoop()
  await settle()
  assert.equal(ctx.sources.filter((s) => s.loop).length, before, '暂停中不起')
  output.setLoopPaused(false)
  await settle()
  assert.equal(ctx.sources.filter((s) => s.loop).length, before + 1)
})

test('解码完成前就停了：不会在解码落地后凭空响起来', async () => {
  const { ctx, output } = setup()
  output.startLoop()
  output.stopLoop() // 同步停在解码之前
  await settle()
  assert.equal(ctx.sources.filter((s) => s.loop && s.started).length, 0)
})

/** 49v：让两段音源的解码停在半路，由测试决定何时完成（首次异步解码慢的情形）。 */
function holdDecoding(ctx: FakeContext): { finish(): void } {
  const waiting: Array<() => void> = []
  ctx.decodeAudioData = (buffer: ArrayBuffer): Promise<{ id: number }> =>
    new Promise((resolve) => {
      ctx.decodes.push(buffer.byteLength)
      waiting.push(() => resolve({ id: ctx.decodes.length }))
    })
  return {
    finish: () => {
      for (const resolve of waiting.splice(0)) resolve()
    },
  }
}

test('49v 释放：解码还没完成就 dispose，解码落地后不创建也不起任何发射音（不在离开主菜单之后才响一声）', async () => {
  const { ctx, output, outputGains } = setup()
  const decoding = holdDecoding(ctx)
  output.playShoot()
  output.playShoot()
  output.dispose()
  decoding.finish()
  await settle()
  assert.equal(ctx.sources.length, 0, '没有创建音源')
  assert.equal(outputGains().length, 0, '也没有创建增益节点')
})

test('49v 释放：不 dispose 时，同样挂起的解码完成后照常起一次（对照）', async () => {
  const { ctx, output } = setup()
  const decoding = holdDecoding(ctx)
  output.playShoot()
  decoding.finish()
  await settle()
  assert.equal(ctx.sources.filter((s) => s.started).length, 1)
})

test('49v 释放：dispose 之前已经起的发射音照常播完（不被停）；dispose 之后的 playShoot / startLoop 都不出声', async () => {
  const { ctx, output } = setup()
  output.playShoot()
  await settle()
  const before = ctx.sources.filter((s) => s.started)
  assert.equal(before.length, 1)
  output.dispose()
  assert.equal(before[0]!.stopped, false, '已经起的发射音不被停')
  output.playShoot()
  output.startLoop()
  await settle()
  assert.equal(ctx.sources.length, 1, 'dispose 之后没有新的音源')
})

test('49v 释放：循环音解码挂起时 dispose，落地后也不起；已经在播的循环音随 dispose 停掉', async () => {
  const { ctx, output } = setup()
  const decoding = holdDecoding(ctx)
  output.startLoop()
  output.dispose()
  decoding.finish()
  await settle()
  assert.equal(ctx.sources.filter((s) => s.started).length, 0)

  const second = setup()
  second.output.startLoop()
  await settle()
  const loop = second.ctx.sources.find((s) => s.loop)!
  assert.equal(loop.started, true)
  second.output.dispose()
  assert.equal(loop.stopped, true, '在播的循环音停掉')
})

test('两段音源各只解码一次（缓存）', async () => {
  const { ctx, output } = setup()
  output.playShoot()
  output.playShoot()
  output.startLoop()
  output.stopLoop()
  output.startLoop()
  await settle()
  assert.equal(ctx.decodes.length, 2)
})

test('343：同一个 AudioContext 上，第二局（每局新建的输出端）不再解码：两段音源全应用只解码一次，两局都照常起音', async () => {
  const { manager, ctx, output } = setup()
  output.playShoot()
  output.startLoop()
  await settle()
  const second = createStarFountainSoundOutput(manager)
  second.playShoot()
  second.startLoop()
  await settle()
  assert.equal(ctx.decodes.length, 2, '第二局不再合成、不再解码')
  assert.equal(ctx.sources.filter((s) => s.started).length, 4, '两局的发射音与循环音都照常起')
})

test('343：加载页预热（prewarmStarFountainSounds）：之后第一次发射与第一次循环都不再解码', async () => {
  const { manager, ctx, output } = setup()
  prewarmStarFountainSounds(manager)
  await settle()
  assert.equal(ctx.decodes.length, 2, '预热解码两段')
  output.playShoot()
  output.startLoop()
  await settle()
  assert.equal(ctx.decodes.length, 2, '之后的首次发射与首次循环不再解码')
  assert.equal(ctx.sources.filter((s) => s.started).length, 2, '照常起音')
})

test('343：解码失败不留在缓存里：下一次要用时重新解码（否则一次失败就整个会话没有发射音）', async () => {
  const { ctx, output } = setup()
  const real = ctx.decodeAudioData.bind(ctx)
  let fail = true
  ctx.decodeAudioData = (buffer: ArrayBuffer) => (fail ? Promise.reject(new Error('decode failed')) : real(buffer))
  output.playShoot()
  await settle()
  assert.equal(ctx.sources.filter((s) => s.started).length, 0, '第一次解码失败：不起音，也不抛未处理的拒绝')
  fail = false
  output.playShoot()
  await settle()
  assert.equal(ctx.sources.filter((s) => s.started).length, 1, '失败的条目没有被缓存：第二次重新解码并起音')
})
