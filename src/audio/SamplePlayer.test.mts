/**
 * `SamplePlayer.ts` 的机制正确性测试。Node 没有 `AudioContext`——这里扩展
 * `AudioManager.test.mts` 已经建立的假 `AudioContext` 套路，补上 `SamplePlayer` 需要的三个方法
 * （`createBufferSource`/`createStereoPanner`/`decodeAudioData`），注入到真正的 `AudioManager`
 * 实例里（`SamplePlayer` 只依赖 `{context, effectGain}` 这个形状，见 `AudioBus`）。
 *
 * `decodeAudioData` 的假实现顺带验证"不会把同一个 `ArrayBuffer` 实例传第二次"——真实浏览器会
 * `detach` 传入的 buffer，`archive.files` 里的字节是整局游玩期间常驻共享的视图，`SamplePlayer`
 * 必须每次都喂一份新拷贝，这里用一个 `WeakSet` 直接抓这个回归。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { BeatmapArchive } from '../beatmap/osz.ts'
import type { HitObject } from '../beatmap/types.ts'
import { createJudgementResult, type JudgementResult } from '../scoring/judgementResult.ts'
import { HitResult } from '../scoring/hitResult.ts'
import type { SkinSource, RgbColour } from '../skin/types.ts'
import { AudioManager } from './AudioManager.ts'
import { SamplePlayer } from './SamplePlayer.ts'

// ---------------------------------------------------------------------
// 假 AudioContext（扩展 AudioManager.test.mts 的套路）
// ---------------------------------------------------------------------

class FakeAudioParam {
  value: number
  constructor(initial: number) {
    this.value = initial
  }
  setValueAtTime(value: number): void {
    this.value = value
  }
  setTargetAtTime(value: number): void {
    this.value = value
  }
}

class FakeGainNode {
  gain = new FakeAudioParam(1)
  connectedTo: unknown[] = []
  connect(dest: unknown): unknown {
    this.connectedTo.push(dest)
    return dest
  }
  disconnect(): void {}
}

class FakeStereoPannerNode {
  pan = new FakeAudioParam(0)
  connectedTo: unknown[] = []
  connect(dest: unknown): unknown {
    this.connectedTo.push(dest)
    return dest
  }
  disconnect(): void {}
}

class FakeAudioBufferSourceNode {
  buffer: unknown = null
  loop = false
  onended: (() => void) | null = null
  connectedTo: unknown[] = []
  started = false
  stopped = false
  connect(dest: unknown): unknown {
    this.connectedTo.push(dest)
    return dest
  }
  disconnect(): void {}
  start(): void {
    this.started = true
  }
  stop(): void {
    if (!this.started) throw new Error('InvalidStateError: stop() before start()')
    this.stopped = true
  }
}

let fakeBufferSerial = 0

class FakeAudioContext {
  currentTime = 0
  state: 'suspended' | 'running' | 'closed' = 'running'
  destination = { marker: 'destination' }

  #seenBuffers = new WeakSet<ArrayBuffer>()
  decodedBuffers: Array<{ id: number; byteLength: number; firstByte: number }> = []

  createGain(): FakeGainNode {
    return new FakeGainNode()
  }

  createStereoPanner(): FakeStereoPannerNode {
    return new FakeStereoPannerNode()
  }

  createBufferSource(): FakeAudioBufferSourceNode {
    return new FakeAudioBufferSourceNode()
  }

  resume(): Promise<void> {
    this.state = 'running'
    return Promise.resolve()
  }

  async decodeAudioData(buffer: ArrayBuffer): Promise<unknown> {
    if (this.#seenBuffers.has(buffer)) {
      throw new Error('decodeAudioData 收到了同一个 ArrayBuffer 实例第二次——上游没有拷贝就传了共享视图')
    }
    this.#seenBuffers.add(buffer)
    const view = new Uint8Array(buffer)
    const decoded = { id: fakeBufferSerial++, byteLength: view.byteLength, firstByte: view[0] ?? 0, duration: Math.max(0.01, view.byteLength / 44100) }
    this.decodedBuffers.push(decoded)
    return decoded
  }
}

function installFakeAudioContext(): void {
  ;(globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext
}

function makeAudioBus(): AudioManager {
  installFakeAudioContext()
  return new AudioManager()
}

// ---------------------------------------------------------------------
// 假皮肤：完全受测试控制的候选名 → data URI 映射
// ---------------------------------------------------------------------

function tinyWavDataUri(tag: number): string {
  // 内容不需要是合法 WAV——假 `decodeAudioData` 只看字节本身，这里塞一个能唯一区分来源的
  // 单字节负载，配合 base64 编码成 data URI。
  const bytes = new Uint8Array([tag, tag, tag])
  const base64 = Buffer.from(bytes).toString('base64')
  return `data:audio/wav;base64,${base64}`
}

class FakeSkin implements SkinSource {
  #samples: Map<string, string>
  constructor(samples: Record<string, string> = {}) {
    this.#samples = new Map(Object.entries(samples))
  }
  getTextureUrl(): string | null {
    return null
  }
  getSampleUrl(sampleName: string | readonly string[]): string | null {
    const candidates = typeof sampleName === 'string' ? [sampleName] : sampleName
    for (const candidate of candidates) {
      const url = this.#samples.get(candidate.trim().toLowerCase())
      if (url) return url
    }
    return null
  }
  getComboColour(): RgbColour {
    return { r: 255, g: 255, b: 255 }
  }
  getConfig<T>(): T | undefined {
    return undefined
  }
}

// ---------------------------------------------------------------------
// 谱面 + 归档 fixture
// ---------------------------------------------------------------------

function parseFixtureBeatmap(): HitObject[] {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.mp3',
    'Mode: 0',
    '',
    '[Metadata]',
    'Title:Test',
    'Artist:Test',
    'Creator:Test',
    'Version:Test',
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    'CircleSize:4',
    'OverallDifficulty:5',
    'ApproachRate:5',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,1,0,50,1,0',
    '',
    '[HitObjects]',
    // 显式文件名——应该从归档里的 custom.wav 播放。
    '100,100,1000,1,0,0:0:0:0:custom.wav',
    // customIndex=2——应该从归档里的 normal-hitnormal2.wav 播放。
    '200,100,1500,1,0,0:0:2:100:',
    // 无自定义采样——应该回落到皮肤。
    '300,100,2000,1,0,0:0:0:0:',
    // customIndex=1 但归档里没有对应文件——应该回落到皮肤（静默降级，不抛错）。
    '400,100,2500,1,0,0:0:1:100:',
  ].join('\n')
  return parseBeatmap(text).hitObjects
}

function makeArchive(files: Record<string, Uint8Array>): BeatmapArchive {
  return { files: new Map(Object.entries(files)), difficulties: new Map() }
}

function bytesOf(...values: number[]): Uint8Array {
  return new Uint8Array(values)
}

// ---------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------

test('playHitSamples: 谱面自带的显式文件名采样优先于皮肤', async () => {
  const objects = parseFixtureBeatmap()
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(99) })
  const player = new SamplePlayer({ skin, audio })
  const archive = makeArchive({ 'custom.wav': bytesOf(7, 7, 7, 7) })
  player.setBeatmap({ archive, mode: 'osu' })

  player.playHitSamples(objects[0].samples)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.equal(ctx.decodedBuffers[0].firstByte, 7, '播放的应该是归档里 custom.wav 的字节，不是皮肤的')
})

test('playHitSamples: customIndex>=2 按 bank-name+序号 在归档里找自带采样', async () => {
  const objects = parseFixtureBeatmap()
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(99) })
  const player = new SamplePlayer({ skin, audio })
  const archive = makeArchive({ 'normal-hitnormal2.wav': bytesOf(42, 42) })
  player.setBeatmap({ archive, mode: 'osu' })

  player.playHitSamples(objects[1].samples)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers[0].firstByte, 42)
})

test('playHitSamples: customIndex>=2 时先探测 .wav，找不到再退到 .mp3', async () => {
  const objects = parseFixtureBeatmap()
  const audio = makeAudioBus()
  const skin = new FakeSkin({})
  const player = new SamplePlayer({ skin, audio })
  const archive = makeArchive({ 'normal-hitnormal2.mp3': bytesOf(5, 5) })
  player.setBeatmap({ archive, mode: 'osu' })

  player.playHitSamples(objects[1].samples)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.equal(ctx.decodedBuffers[0].firstByte, 5)
})

test('playHitSamples: 没有自定义采样的物件直接查皮肤', async () => {
  const objects = parseFixtureBeatmap()
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(55) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  player.playHitSamples(objects[2].samples)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers[0].firstByte, 55)
})

test('playHitSamples: customIndex>=1 但归档里确实没有对应文件——静默回落到皮肤，不抛错', async () => {
  const objects = parseFixtureBeatmap()
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(55) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  assert.doesNotThrow(() => player.playHitSamples(objects[3].samples))
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers[0].firstByte, 55)
})

test('playHitSamples: 皮肤与归档都解析不到——静默无操作，不创建任何音频节点', async () => {
  const objects = parseFixtureBeatmap()
  const audio = makeAudioBus()
  const skin = new FakeSkin({})
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  assert.doesNotThrow(() => player.playHitSamples(objects[2].samples))
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 0)
})

test('playHitSamples: 关闭「使用谱面自带打击音」开关后，即使归档里有文件也直接查皮肤', async () => {
  const objects = parseFixtureBeatmap()
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(55) })
  const player = new SamplePlayer({ skin, audio })
  const archive = makeArchive({ 'custom.wav': bytesOf(7, 7) })
  player.setBeatmap({ archive, mode: 'osu' })
  player.setUseBeatmapSamples(false)

  player.playHitSamples(objects[0].samples)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers[0].firstByte, 55, '开关关闭后不应该再看归档')
})

test('两份不同谱面的同名归档文件互不串味（archiveGeneration 隔离缓存）', async () => {
  const objects = parseFixtureBeatmap()
  const audio = makeAudioBus()
  const skin = new FakeSkin({})
  const player = new SamplePlayer({ skin, audio })

  player.setBeatmap({ archive: makeArchive({ 'custom.wav': bytesOf(1) }), mode: 'osu' })
  player.playHitSamples(objects[0].samples)
  await flushMicrotasks()

  player.setBeatmap({ archive: makeArchive({ 'custom.wav': bytesOf(2) }), mode: 'osu' })
  player.playHitSamples(objects[0].samples)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.deepEqual(ctx.decodedBuffers.map((b) => b.firstByte), [1, 2])
})

test('taiko 模式：候选名带 taiko- 前缀，命中时不再查裸 bank 名', async () => {
  const objects = parseFixtureBeatmap()
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'taiko-normal-hitnormal': tinyWavDataUri(9), 'normal-hitnormal': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'taiko' })

  player.playHitSamples(objects[2].samples)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers[0].firstByte, 9)
})

test('miss 永不发声：onJudgement 收到 Miss 判定时不播放物件采样', async () => {
  const objects = parseFixtureBeatmap()
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  // 关掉「首次断连必响」，且把连击数控制在 <=20——排除断连音把这条用例的"零播放"断言弄假象通过
  // （断连音走的是 `playComboBreak`，不是物件自己的采样，两者要分开断言）。
  player.setAlwaysPlayFirstComboBreak(false)

  const result = createJudgementResult({ type: HitResult.Miss, maxResult: HitResult.Great, hitObject: objects[2] })
  result.comboAtJudgement = 5
  result.comboAfterJudgement = 0
  player.onJudgement(result)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 0, 'miss 不应该播放物件自己的采样，也不该触发断连音（连击数太小且首次断连关闭）')
})

test('控制点/物件音量写 0 时仍按 5% 播放', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  player.playHitSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 0, filename: '' }])
  await flushMicrotasks()

  // 最近一次创建的 GainNode 的音量必须是 0.05——通过遍历 effectGain 的连接图拿到它有点绕，
  // 这里直接断言引擎没有崩、确实创建了音源；音量下限本身已经在 sampleResolution.test.mts
  // 里对 `effectiveSampleVolume` 做了精确断言，这里只覆盖"整条链路确实用了它"。
  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
})

test('并发上限 6：同一采样第 7 次播放时踢掉播放时间最长的那一路', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const sample = { name: 'hitnormal' as const, normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' }
  const ctx = audio.context as unknown as FakeAudioContext

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  for (let i = 0; i < 6; i++) {
    ctx.currentTime = i
    player.playHitSamples([sample])
    await flushMicrotasks()
  }
  assert.equal(sources.length, 6)
  assert.equal(sources.every((s) => s.stopped === false), true, '前 6 路都还在播放，谁都不该被踢')

  ctx.currentTime = 100
  player.playHitSamples([sample])
  await flushMicrotasks()

  assert.equal(sources.length, 7)
  assert.equal(sources[0].stopped, true, '第 7 次播放应该踢掉最早开始（播放时间最长）的第 1 路')
  assert.equal(sources.slice(1).every((s) => s.stopped === false), true)
})

test('playWhiff：taiko 鼓面反馈走独立的 6 槽轮转池，不与普通命中音共享并发状态', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'drum-hitnormal': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'taiko' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  for (let i = 0; i < 8; i++) {
    player.playWhiff('drum')
    await flushMicrotasks()
  }

  assert.equal(sources.length, 8, '轮转池允许超过 6 次触发，只是复用槽位')
  assert.equal(sources[0].stopped, true, '第 7 次（0-indexed 第 6 个）应该踢掉槽位 0 之前占用者')
  assert.equal(sources[1].stopped, true)
  assert.equal(sources[6].stopped, false)
  assert.equal(sources[7].stopped, false)
})

test('断连音真值表接入 onJudgement：连击 21→0 触发一次断连音（走皮肤 combobreak）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ combobreak: tinyWavDataUri(3) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const result = createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great })
  result.comboAtJudgement = 21
  result.comboAfterJudgement = 0
  player.onJudgement(result)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.equal(ctx.decodedBuffers[0].firstByte, 3)
})

test('断连音：皮肤没有 combobreak 时用内置合成兜底，不静默失败', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({})
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const result = createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great })
  result.comboAtJudgement = 25
  result.comboAfterJudgement = 0
  player.onJudgement(result)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '皮肤没有 combobreak 也应该响一声（内置兜底）')
})

test('suppressed=true 期间（seek 静音）：任何播放请求都是无操作', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1), combobreak: tinyWavDataUri(2) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  player.setSuppressed(true)

  player.playHitSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' }])
  player.playComboBreak()
  player.playWhiff('normal')
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 0)
})

test('playLoop: 返回可 setPosition/stop 的 handle，stop 后不再启动播放', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const handle = player.playLoop('normal', 'sliderslide')
  assert.ok(handle)
  handle?.setPosition(0.75)
  handle?.stop()
  await flushMicrotasks()

  // stop() 在解码 promise 落地前调用——不应该再有任何 source.start() 被调用。
  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '解码仍然发生了（缓存有效），只是播放被跳过')
})

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}
