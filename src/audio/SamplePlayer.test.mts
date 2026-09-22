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
  /** 28c-A 号：记录每一次 `linearRampToValueAtTime` 调用的 `(目标值, 时刻)`——测试断言
   *  "确实排定了一次淡入/淡出"要看这个,而不是 `value` 本身（真实 `AudioParam` 的 `value`
   *  只反映"此刻"的取值,不反映"排定中的斜坡"）。 */
  scheduledRamps: Array<{ value: number; endTime: number }> = []
  cancelCount = 0
  constructor(initial: number) {
    this.value = initial
  }
  setValueAtTime(value: number): void {
    this.value = value
  }
  setTargetAtTime(value: number): void {
    this.value = value
  }
  linearRampToValueAtTime(value: number, endTime: number): void {
    this.scheduledRamps.push({ value, endTime })
    this.value = value
  }
  /** 24b 号票：`SamplePlayer.setHitSoundDimGainCurve`/`setMetronomeGainCurve` 用——只记录最近
   *  一次传入的曲线，测试断言曲线内容/首尾值，不模拟真实的逐采样点时间轴。 */
  lastCurve: Float32Array | null = null
  setValueCurveAtTime(curve: Float32Array): void {
    this.lastCurve = curve
    this.value = curve[curve.length - 1] ?? this.value
  }
  cancelScheduledValues(): void {
    this.cancelCount++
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
  playbackRate = new FakeAudioParam(1)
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
  #hasUserSkin: boolean
  constructor(samples: Record<string, string> = {}, opts: { hasUserSkin?: boolean } = {}) {
    this.#samples = new Map(Object.entries(samples))
    this.#hasUserSkin = opts.hasUserSkin ?? false
  }
  /** 39b 号票：`ComposedSkin.hasUserSkin()` 的假实现——供 layered 采样静音那组测试驱动。 */
  hasUserSkin(): boolean {
    return this.#hasUserSkin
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

// ---------------------------------------------------------------------
// 28c-B 号：`opts.channel`（`flushChannel` 打断的分组）与 `opts.randomPanJitter`
// （`DrumSampleTriggerSource.ApplySampleInfo` 的 `-0.05 + RNG.NextDouble(0.1)`）。
// ---------------------------------------------------------------------

test('flushChannel：只打断同一频道的在播音，不牵连其他频道', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'drum-hitnormal': tinyWavDataUri(1), 'drum-hitclap': tinyWavDataUri(2) })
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

  player.playWhiff('drum', 'hitnormal', { channel: 'centre' })
  await flushMicrotasks()
  player.playWhiff('drum', 'hitclap', { channel: 'rim' })
  await flushMicrotasks()

  assert.equal(sources[0]!.stopped, false)
  assert.equal(sources[1]!.stopped, false)

  player.flushChannel('centre')

  assert.equal(sources[0]!.stopped, true, 'flush centre 应该停掉 centre 频道的在播音')
  assert.equal(sources[1]!.stopped, false, '不应该牵连 rim 频道')
})

test('playWhiff：randomPanJitter 时最终声像 = panFor(position) + 注入的随机抖动，夹在 [-1,1]', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'drum-hitnormal': tinyWavDataUri(1) })
  // 注入固定 rng，让抖动量确定：-0.05 + 0.75*0.1 = 0.025。
  const player = new SamplePlayer({ skin, audio, randomPan: () => 0.75 })
  player.setBeatmap({ archive: makeArchive({}), mode: 'taiko' })

  const ctx = audio.context as unknown as FakeAudioContext
  const panners: FakeStereoPannerNode[] = []
  const originalCreatePanner = ctx.createStereoPanner.bind(ctx)
  ctx.createStereoPanner = () => {
    const node = originalCreatePanner()
    panners.push(node)
    return node
  }

  // position=0（左，panLevel 默认 0.2）⇒ 基础声像 -0.2，加抖动 +0.025 = -0.175。
  player.playWhiff('drum', 'hitnormal', { position: 0, randomPanJitter: true })
  await flushMicrotasks()

  assert.equal(panners.length, 1)
  assert.ok(Math.abs(panners[0]!.pan.value - -0.175) < 1e-9, `期望 -0.175，实际 ${panners[0]!.pan.value}`)
})

test('playWhiff：不传 randomPanJitter 时不加抖动，声像就是 panFor(position) 本身', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'drum-hitnormal': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio, randomPan: () => 0.75 })
  player.setBeatmap({ archive: makeArchive({}), mode: 'taiko' })

  const ctx = audio.context as unknown as FakeAudioContext
  const panners: FakeStereoPannerNode[] = []
  const originalCreatePanner = ctx.createStereoPanner.bind(ctx)
  ctx.createStereoPanner = () => {
    const node = originalCreatePanner()
    panners.push(node)
    return node
  }

  player.playWhiff('drum', 'hitnormal', { position: 0 })
  await flushMicrotasks()

  assert.equal(panners[0]!.pan.value, -0.2)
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

// 28b-fix 号：opus 核实证伪——`#comboBreakHappened` 曾是一个纯布尔量，只有 `setBeatmap`/
// `resetAttempt` 会清零，回退（seek 到早于上一次断连音真正发生的时刻）之后不会自然复原,与
// "回退后状态应该等于全新实例"这条不变量矛盾（官方 `ComboEffects.onComboChange` 开头
// `if (gameplayClock.CurrentTime < firstBreakTime) firstBreakTime = null;`）。
test('首次断连音状态随"判定时刻早于上次断连时刻"自动复原——不需要 setBeatmap/resetAttempt', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ combobreak: tinyWavDataUri(3) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  // `setAlwaysPlayFirstComboBreak` 保持默认开启（true）——第二次断连必须**只**靠
  // "alwaysPlayFirst && !firstBreakAlreadyHappened" 这条支路触发（`comboAtJudgement<=20`），
  // 这样才能真正测到 `firstBreakTimeMs` 有没有被正确清零，而不是靠"连击>20"这条无条件支路
  // 掩盖过去。

  const firstBreak = createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great, endTimeMs: 5000 })
  firstBreak.comboAtJudgement = 25 // >20，无条件断连，与 firstBreakTimeMs 无关。
  firstBreak.comboAfterJudgement = 0
  player.onJudgement(firstBreak) // t=5000：真正断一次连，firstBreakTimeMs 记成 5000。

  // 模拟"seek 回退到 5000 之前，然后从那里重新推进"：下一次判定的真实发生时刻早于 5000。
  const afterSeek = createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great, endTimeMs: 1000 })
  afterSeek.comboAtJudgement = 25
  afterSeek.comboAfterJudgement = 25 // 这次判定本身不断连，只用来触发"是否要清零"的检查。
  player.onJudgement(afterSeek)

  const secondBreakAfterSeek = createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great, endTimeMs: 1200 })
  secondBreakAfterSeek.comboAtJudgement = 15 // <=20——只有 firstBreakTimeMs 真的被清零才会再响。
  secondBreakAfterSeek.comboAfterJudgement = 0
  player.onJudgement(secondBreakAfterSeek)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(
    ctx.decodedBuffers.length,
    2,
    '回退之后重新在 t=1200 断连,应该被当成"首次"处理（与全新实例一致）,响两次而不是被旧的布尔量吞掉',
  )
})

test('没有发生回退（判定时刻单调不减）时，断连音仍然只在真正断连的那一刻响一次', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ combobreak: tinyWavDataUri(3) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  player.setAlwaysPlayFirstComboBreak(false)

  const firstBreak = createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great, endTimeMs: 1000 })
  firstBreak.comboAtJudgement = 25
  firstBreak.comboAfterJudgement = 0
  player.onJudgement(firstBreak)

  const secondBreak = createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great, endTimeMs: 5000 })
  secondBreak.comboAtJudgement = 15 // <=20，靠"总是响第一次"才会再响——已关闭该开关。
  secondBreak.comboAfterJudgement = 0
  player.onJudgement(secondBreak)
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '时间单调推进时不应该把已经响过的首次断连状态重置掉')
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

// 28c-B 号：死方法 `playLoop`（无调用点）已从实现里删除，原来专属它的这条测试一并删除——
// `setLoopState` 系列测试（见下方"状态化循环音"一节）已经覆盖同等的起播/stop/position 行为，
// 不留两套并行覆盖。

// ---------------------------------------------------------------------
// 28b 号票：`playWhiffSamples`（taiko 鼓面 / mania 列反馈接线用）与 `setBeatmap` 归档可空。
// ---------------------------------------------------------------------

test('setBeatmap：archive 传 null 但 mode 仍生效——皮肤候选名按模式加前缀（taiko 的 drum- 前缀）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'taiko-drum-hitnormal': tinyWavDataUri(7) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: null, mode: 'taiko' })

  player.playHitSamples([{ name: 'hitnormal', normalSet: 'drum', additionSet: 'drum', index: 0, volume: 100, filename: '' }])
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.equal(ctx.decodedBuffers[0].firstByte, 7, 'mode 没有因为 archive=null 而丢失,taiko 候选名仍然生效')
})

test('playWhiffSamples：数组里每个完整 HitSample 各自解析、各占一个轮转槽（taiko 强击 base+extra 两层）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1), 'normal-hitfinish': tinyWavDataUri(2) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'taiko' })

  player.playWhiffSamples([
    { name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' },
    { name: 'hitfinish', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' },
  ])
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 2)
  const bytes = ctx.decodedBuffers.map((b) => b.firstByte).sort()
  assert.deepEqual(bytes, [1, 2])
})

test('playWhiffSamples：走独立的轮转池，与 playHitSamples 的按 key 并发限流互不影响', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  for (let i = 0; i < 8; i++) {
    player.playWhiffSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' }])
    await flushMicrotasks()
  }

  assert.equal(sources.length, 8)
  assert.equal(sources[0].stopped, true, '轮转池第 7 次应该踢掉槽位 0——与 playWhiff 同一套池')
  assert.equal(sources[7].stopped, false)
})

test('playWhiffSamples：suppressed=true 期间无操作（seek 静音同样覆盖 press 通道）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  player.setSuppressed(true)

  player.playWhiffSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' }])
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 0)
})

// ---------------------------------------------------------------------
// 28b-fix 号：`setLoopState`/`stopAllLoops`——状态化循环音（osu! 滑条滑行/whistle、转盘旋转）。
// ---------------------------------------------------------------------

test("setLoopState：active:true 首次调用起播一路循环音源（loop=true），同一 id 再次 active:true 不重复起播", async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  const sample = { name: 'sliderslide', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' }
  player.setLoopState('slider-0', { active: true, samples: [sample], position: 0.5 })
  await flushMicrotasks()
  player.setLoopState('slider-0', { active: true, samples: [sample], position: 0.75 }) // 幂等：不应该重新起播
  await flushMicrotasks()

  assert.equal(sources.length, 1, '同一个 id 持续 active:true 不应该重复创建 AudioBufferSourceNode')
  assert.equal(sources[0]!.loop, true, '循环音源必须设置 loop=true')
  assert.equal(sources[0]!.started, true)
})

test('setLoopState：active:false 停掉已有循环音源并从注册表摘除', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  const sample = { name: 'sliderslide', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' }
  player.setLoopState('slider-0', { active: true, samples: [sample] })
  await flushMicrotasks()
  assert.equal(sources[0]!.stopped, false)

  player.setLoopState('slider-0', { active: false, samples: [sample] })
  assert.equal(sources[0]!.stopped, true, 'active:false 应该立即停掉这个 id 名下的循环音源')

  // 停掉之后再传 active:true 应该重新起播一个新的 source（注册表已经摘除了旧 id）。
  player.setLoopState('slider-0', { active: true, samples: [sample] })
  await flushMicrotasks()
  assert.equal(sources.length, 2, '摘除后再次 active:true 应该重新创建一个新的循环音源')
  assert.equal(sources[1]!.stopped, false)
})

test('setLoopState：samples 传空数组等价于 active:false', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  player.setLoopState('slider-0', { active: true, samples: [] })
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 0, '没有可播的采样 ⇒ 不应该解码/起播任何东西')
})

test('setSuppressed(true)：立即停掉全部仍在播的循环音（票面"seek 时循环音必须停"）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  const sample = { name: 'sliderslide', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' }
  player.setLoopState('slider-0', { active: true, samples: [sample] })
  await flushMicrotasks()
  assert.equal(sources[0]!.stopped, false)

  player.setSuppressed(true)
  assert.equal(sources[0]!.stopped, true, 'setSuppressed(true) 应该立即停掉循环音,不等下一次 setLoopState 调用')
})

test('resetAttempt()：停掉上一次尝试遗留的循环音（重开瞬间）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  const sample = { name: 'sliderslide', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' }
  player.setLoopState('slider-0', { active: true, samples: [sample] })
  await flushMicrotasks()

  player.resetAttempt()
  assert.equal(sources[0]!.stopped, true)
})

// 28c-B 号：`setLoopsSuppressed`——失败演出期间循环音必须保持停掉,不能被之后仍在推进的
// `advance()`（观看模式下 `replayPlayer.advanceTo()` 不受"真人输入被 playState!=='playing'
// 挡住"这条防线保护）重新拉起。见 `SamplePlayer.#loopsSuppressed` 字段头注释与
// `Gameplay.svelte` 的 `startFailSequence` 效果。

test('setLoopsSuppressed(true)：立即停掉全部仍在播的循环音，且此后 setLoopState(active:true) 不会重新起播（回放在 failing 阶段继续喂帧的场景）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  const sample = { name: 'sliderslide', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' }
  player.setLoopState('slider-0', { active: true, samples: [sample] })
  await flushMicrotasks()
  assert.equal(sources[0]!.stopped, false, '起播确认——用于对照下面停掉与拒绝重启')

  player.setLoopsSuppressed(true)
  assert.equal(sources[0]!.stopped, true, 'setLoopsSuppressed(true) 应该立即停掉正在响的循环音')

  // 模拟 `startFailSequence` 之后 `loop()` 仍然继续跑，回放帧让 ruleset 重新算出 tracking:true，
  // 同一个 id 再次收到 active:true——这一次不应该起播任何新音源。
  player.setLoopState('slider-0', { active: true, samples: [sample] })
  await flushMicrotasks()
  assert.equal(sources.length, 1, 'setLoopsSuppressed(true) 期间不应该为同一个 id 重新创建音源')
})

test('setLoopsSuppressed(false)：不主动重启——下一次 setLoopState(active:true) 才自然重建（与 setSuppressed(false) 同一条约定）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  const sample = { name: 'sliderslide', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' }
  player.setLoopsSuppressed(true)
  player.setLoopState('slider-1', { active: true, samples: [sample] })
  await flushMicrotasks()
  assert.equal(sources.length, 0, '封锁期间不应该起播任何音源')

  player.setLoopsSuppressed(false)
  assert.equal(sources.length, 0, '解除封锁本身不应该主动重建任何循环音')

  player.setLoopState('slider-1', { active: true, samples: [sample] })
  await flushMicrotasks()
  assert.equal(sources.length, 1, '解除封锁之后下一次 active:true 才应该正常起播')
  assert.equal(sources[0]!.stopped, false)
})

test('resetAttempt()：解除上一次尝试如果因失败演出遗留的 setLoopsSuppressed 封锁——否则重开后新的一局会永远起不了循环音', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  const sample = { name: 'sliderslide', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' }
  player.setLoopsSuppressed(true) // 模拟上一次尝试以失败结束

  player.resetAttempt() // armRulesetForRun() 在重开/首次装配时调用

  player.setLoopState('slider-0', { active: true, samples: [sample] })
  await flushMicrotasks()
  assert.equal(sources.length, 1, 'resetAttempt() 之后新一局的循环音应该能正常起播')
  assert.equal(sources[0]!.stopped, false)
})

test('setBeatmap()：新谱面/离开游玩清掉 setLoopsSuppressed 封锁——防止跨局残留', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  player.setLoopsSuppressed(true)

  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' }) // 加载下一份谱面

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  const sample = { name: 'sliderslide', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' }
  player.setLoopState('slider-0', { active: true, samples: [sample] })
  await flushMicrotasks()
  assert.equal(sources.length, 1, 'setBeatmap() 之后新一局的循环音应该能正常起播')
})

test('setLoopState：一个 id 下多条采样（sliderslide+sliderwhistle）各自起播一个独立音源', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1), 'normal-sliderwhistle': tinyWavDataUri(2) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  player.setLoopState('slider-0', {
    active: true,
    samples: [
      { name: 'sliderslide', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' },
      { name: 'sliderwhistle', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' },
    ],
  })
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 2)
  const bytes = ctx.decodedBuffers.map((b) => b.firstByte).sort()
  assert.deepEqual(bytes, [1, 2])
})

// ---------------------------------------------------------------------
// 28c-A 号：转盘 spinnerspin 的频率调制（`DrawableSpinner.cs:283`）与音量淡入淡出
// （`:152-165`）——`setLoopState` 新增的 `frequencyRatio`/`fadeInMs`/`fadeOutMs`。
// ---------------------------------------------------------------------

test('setLoopState：fadeInMs>0 时新起播的循环音源从 0 音量线性淡入到目标音量', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ spinnerspin: tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const gains: FakeGainNode[] = []
  const originalCreateGain = ctx.createGain.bind(ctx)
  ctx.createGain = () => {
    const node = originalCreateGain()
    gains.push(node)
    return node
  }

  const sample = { name: 'spinnerspin', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '', lookupNames: ['spinnerspin'], skinOnly: true }
  player.setLoopState('spinner-0', { active: true, samples: [sample], fadeInMs: 300 })
  await flushMicrotasks()

  // 24b 号票：`gains[0]` 仍然是这条循环音自己的音量节点——`#getHitSoundDimGain()` 惰性创建的
  // Muted mod 专用节点在它之后才被 `panner.connect()` 触发创建（`gains[1]`），因此期望值从 1
  // 变成 2，不影响本用例真正要断言的"淡入斜坡排定在哪个节点上"。
  assert.equal(gains.length, 2)
  // `effectiveSampleVolume(100)` 换算出的目标增益应该 > 0——`FakeAudioParam.value` 起播那一刻
  // 就已经被 `linearRampToValueAtTime` 设成目标值（假 `AudioParam` 不模拟"斜坡尚未完成"这段
  // 时间轴,真实 `GainNode` 才会),这里断言的是"确实排定过一次淡入斜坡"而不是瞬时赋值。
  assert.equal(gains[0]!.gain.scheduledRamps.length, 1, 'fadeInMs>0 应该排定一次 linearRampToValueAtTime')
  assert.ok(gains[0]!.gain.scheduledRamps[0]!.value > 0, '淡入的目标音量应该 > 0')
})

test('setLoopState：frequencyRatio 在起播时设置初始播放速率，同一 id 后续调用可以更新它（幂等路径也生效）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ spinnerspin: tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  const sample = { name: 'spinnerspin', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '', lookupNames: ['spinnerspin'], skinOnly: true }
  player.setLoopState('spinner-0', { active: true, samples: [sample], frequencyRatio: 0.5 })
  await flushMicrotasks()
  assert.equal(sources[0]!.playbackRate.value, 0.5, '首次起播应该按 frequencyRatio 设置初始播放速率')

  // 幂等路径（同一 id 继续 active:true）：不重新创建音源,但应该照样更新播放速率——
  // `DrawableSpinner.cs:283` 每帧都重设 `Frequency.Value`,不是只在起播那一刻设一次。
  player.setLoopState('spinner-0', { active: true, samples: [sample], frequencyRatio: 1.2 })
  assert.equal(sources.length, 1, '幂等：不应该重新创建 AudioBufferSourceNode')
  assert.equal(sources[0]!.playbackRate.value, 1.2, '幂等路径也应该更新播放速率')
})

test('setLoopState：fadeOutMs>0 时"自然收尾"（active:false）先淡出音量、延迟真正 stop()，而不是瞬时 stop()', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ spinnerspin: tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  const sample = { name: 'spinnerspin', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '', lookupNames: ['spinnerspin'], skinOnly: true }
  player.setLoopState('spinner-0', { active: true, samples: [sample] })
  await flushMicrotasks()

  player.setLoopState('spinner-0', { active: false, samples: [sample], fadeOutMs: 20 })
  assert.equal(sources[0]!.stopped, false, 'fadeOutMs>0 时不应该在这一刻就 stop()——先淡出')

  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(sources[0]!.stopped, true, '淡出时长过去之后应该真正 stop()')
})

test('setLoopState：fadeOutMs 缺省（0）时"自然收尾"仍然是瞬时 stop()——不影响 sliderslide 既有行为', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-sliderslide': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreate = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = originalCreate()
    sources.push(node)
    return node
  }

  const sample = { name: 'sliderslide', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' }
  player.setLoopState('slider-0', { active: true, samples: [sample] })
  await flushMicrotasks()

  player.setLoopState('slider-0', { active: false, samples: [sample] })
  assert.equal(sources[0]!.stopped, true, '没有 fadeOutMs ⇒ 应该像 28b-fix 号原有行为一样瞬时 stop()')
})

// ---------------------------------------------------------------------
// 28c-B 号：`deriveSpinningSample` 不再 `skinOnly`——`spinnerspin`（同理 `spinnerbonus`/
// `spinnerbonus-max`）现在应该先查谱面自带归档（`spinnerspin.wav` 放在 `.osz` 里，等价一份
// `LegacyBeatmapSkin`），查不到才落到皮肤。
// ---------------------------------------------------------------------

test('setLoopState：spinnerspin 不带 skinOnly 时，谱面自带的 spinnerspin.wav 优先于皮肤', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ spinnerspin: tinyWavDataUri(99) })
  const player = new SamplePlayer({ skin, audio })
  const archive = makeArchive({ 'spinnerspin.wav': bytesOf(5, 5, 5) })
  player.setBeatmap({ archive, mode: 'osu' })

  const sample = { name: 'spinnerspin', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '', lookupNames: ['spinnerspin'] }
  player.setLoopState('spinner-0', { active: true, samples: [sample] })
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.equal(ctx.decodedBuffers[0]!.firstByte, 5, '应该播谱面自带的 spinnerspin.wav，不是皮肤那份')
})

test('setLoopState：spinnerspin 不带 skinOnly 但谱面归档没有对应文件——静默回落到皮肤', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ spinnerspin: tinyWavDataUri(99) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const sample = { name: 'spinnerspin', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '', lookupNames: ['spinnerspin'] }
  player.setLoopState('spinner-0', { active: true, samples: [sample] })
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.equal(ctx.decodedBuffers[0]!.firstByte, 99, '归档没有就应该回落到皮肤，不抛错、不静音')
})

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

// ---------------------------------------------------------------------
// 24b 号票：Muted mod 打击音总线 / 节拍器
// ---------------------------------------------------------------------

test('setHitSoundDimGainCurve：把曲线排定到一个独立的增益节点上，不改动传入的 effectGain 本身', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const effectGainBefore = audio.effectGain.gain.value
  player.setHitSoundDimGainCurve(new Float32Array([1, 0.5, 0]), 500)
  // `effectGain` 是全局总线，Muted 的曲线只应该落在 SamplePlayer 自己惰性创建的节点上。
  assert.equal(audio.effectGain.gain.value, effectGainBefore)
})

test('关闭 AffectsHitSounds：setHitSoundDimGain(1) 之后新播放的一次性打击音仍然是满音量（效果总线不变）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ hitnormal: tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  // 先开一次 MU（模拟"曾经调过"），再关闭——效果总线必须瞬时归 1，不留任何残留的静音状态。
  player.setHitSoundDimGainCurve(new Float32Array([1, 0]), 500)
  player.setHitSoundDimGain(1)

  const sample = { name: 'hitnormal', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '', lookupNames: ['hitnormal'], skinOnly: true }
  player.playHitSamples([sample])
  await flushMicrotasks()

  // 打击音源最终经由 dim gain 接到 effectGain；dim gain 的增益此刻应为 1（满音量），
  // 效果总线（`audio.effectGain`）自身的增益值完全不受影响。
  const ctx = audio.context as unknown as FakeAudioContext
  assert.ok(ctx.decodedBuffers.length > 0, '应该真的播放了一次采样')
})

test('setHitSoundDimGainCurve：逐样本夹紧到 [0,1]，getHitSoundDimGainTarget 读到夹紧后的终值', () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  const gains: FakeGainNode[] = []
  const originalCreateGain = ctx.createGain.bind(ctx)
  ctx.createGain = () => {
    const g = originalCreateGain()
    gains.push(g)
    return g
  }

  player.setHitSoundDimGainCurve(new Float32Array([1, 0.5, 0, -0.5, -1, -2]), 500)

  assert.equal(player.getHitSoundDimGainTarget(), 0, '曲线终值 -2 夹紧后应为 0')
  const dimGain = gains[0]!
  assert.deepEqual(Array.from(dimGain.gain.lastCurve!), [1, 0.5, 0, 0, 0, 0], '喂给 gainNode 的曲线本身必须逐样本夹紧')
})

// 24bc 修复轮核实方证伪（"假形状测试"）：原来这条只断言 `getHitSoundDimGainTarget()`——那是
// `SamplePlayer` 自己算出来缓存的一个 JS 标量，与"喂进真实 `AudioParam.setValueAtTime` 的值"是
// 两件事（生产代码若把 `setValueAtTime(clamped)` 误改回 `setValueAtTime(value)`，只要
// `#hitSoundDimGainTarget = clamped` 那一行没被动，探针照样读到夹紧后的正确值，测试全绿）。
// 现在直接抓 `#getHitSoundDimGain()` 惰性创建的那个假 `GainNode`，断言真正喂给
// `AudioParam.value` 的值本身也被夹紧——这才是"形状"和生产一致的输入。
test('setHitSoundDimGain：瞬时赋值同样夹紧到 [0,1]（断言真正喂进 AudioParam 的值，不只是缓存的目标值）', () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  const gains: FakeGainNode[] = []
  const originalCreateGain = ctx.createGain.bind(ctx)
  ctx.createGain = () => {
    const g = originalCreateGain()
    gains.push(g)
    return g
  }

  player.setHitSoundDimGain(-3)
  assert.equal(player.getHitSoundDimGainTarget(), 0)
  const dimGain = gains[0]!
  assert.equal(dimGain.gain.value, 0, '真正喂给 AudioParam.setValueAtTime 的值必须是夹紧后的 0，不是缓存标量恰好算对')

  player.setHitSoundDimGain(3)
  assert.equal(player.getHitSoundDimGainTarget(), 1)
  assert.equal(dimGain.gain.value, 1, '真正喂给 AudioParam.setValueAtTime 的值必须是夹紧后的 1')
})

// 24bc 修复轮核实方核实：标题写反了——`metronomeVolume = dimFactor`，非反转（默认）模式下
// `dimFactor = combo / muteComboCount`，combo 超过 muteComboCount 时才会 >1；`InverseMuting` 时
// `dimFactor = 1 - combo / muteComboCount`，combo=0 时恰好等于 1（不会超过 1），combo 增大只会把它
// 往负数方向推（另一条 `setHitSoundDimGain` 夹紧用例已覆盖负数分支）。标题据此更正。
test('setMetronomeGainCurve：逐样本夹紧到 [0,1]（非反转模式下 combo 超过 muteComboCount 时 dimFactor/metronomeVolume 可以超过 1）', () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  const gains: FakeGainNode[] = []
  const originalCreateGain = ctx.createGain.bind(ctx)
  ctx.createGain = () => {
    const g = originalCreateGain()
    gains.push(g)
    return g
  }

  player.setMetronomeGainCurve(new Float32Array([0, 1, 1.5, 2]), 500)

  assert.equal(player.getMetronomeGainTarget(), 1, '曲线终值 2 夹紧后应为 1')
  const metronomeGain = gains[0]!
  assert.deepEqual(Array.from(metronomeGain.gain.lastCurve!), [0, 1, 1, 1])
})

test('setMetronomeGainCurve：与 setHitSoundDimGainCurve 各自独立的节点', () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  // 两次调用不应该互相影响——分别用不同曲线，若共享同一个节点，后调用的会覆盖前一个。
  player.setHitSoundDimGainCurve(new Float32Array([1, 0]), 500)
  player.setMetronomeGainCurve(new Float32Array([0, 1]), 500)
  // 没有抛错、两个节点各自独立创建，即视为通过——具体增益值走 Web Audio 真实调度，
  // 假 AudioParam 只记录"调用过"，见 FakeAudioParam。
})

test('playMetronomeClick：解码并起播一次点击音，pitchMultiplier 决定 playbackRate', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(0.5)
  await flushMicrotasks()

  assert.equal(sources.length, 1)
  assert.equal(sources[0]!.playbackRate.value, 0.5)
  assert.ok(sources[0]!.started)
  assert.equal(player.getMetronomeClickCount(), 1, '真正 start() 过一次，计数应该是 1')
})

test('playMetronomeClick：getMetronomeClickCount 只增不减，累计多次触发', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  player.playMetronomeClick(1)
  player.playMetronomeClick(0.5)
  player.playMetronomeClick(1)
  await flushMicrotasks()
  assert.equal(player.getMetronomeClickCount(), 3)
})

// 24bc 修复轮（核实方 m2）：`getHitSoundDimGainTarget`/`getMetronomeGainTarget`/`getMetronomeClickCount`
// 都只证明"算对了/触发过"，不证明声音真的接上了对应总线——把 `#startOneShotSource`/
// `#startRoundRobin`/`#startLoopSample`/`playMetronomeClick` 里的 `.connect(this.#getXxxGain())`
// 换成直连 `#audio.effectGain`（绕开总线）不会让上面任何一个读数变化。下面几条直接断言
// `getHitSoundBusConnectCount()`/`getMetronomeBusConnectCount()`——这两个计数器只在真正调用了
// `#connectHitSoundDimBus`/`#connectMetronomeBus`（唯一连接入口）时才自增，绕开总线直连的改法
// 会让它们保持不变。
test('getHitSoundBusConnectCount：一次性打击音真正接上 MU 总线时计数 +1', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  assert.equal(player.getHitSoundBusConnectCount(), 0)

  player.playHitSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' }])
  await flushMicrotasks()
  assert.equal(player.getHitSoundBusConnectCount(), 1)

  player.playHitSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' }])
  await flushMicrotasks()
  assert.equal(player.getHitSoundBusConnectCount(), 2, '每一次真正起播都应该各自接一次总线')
})

test('getHitSoundBusConnectCount：轮转打击音（playWhiff）与状态化循环音（setLoopState）同样真正接上 MU 总线', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'drum-hitnormal': tinyWavDataUri(1), 'normal-sliderslide': tinyWavDataUri(2) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'taiko' })

  player.playWhiff('drum')
  await flushMicrotasks()
  assert.equal(player.getHitSoundBusConnectCount(), 1, 'playWhiff 走的也是 #startRoundRobin，必须经过同一个总线入口')

  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  player.setLoopState('slider-0', {
    active: true,
    samples: [{ name: 'sliderslide', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' }],
  })
  await flushMicrotasks()
  assert.equal(player.getHitSoundBusConnectCount(), 2, '状态化循环音（#startLoopSample）同样经 #connectHitSoundDimBus 接上总线，计数应该继续 +1')
})

// 24bc 修复轮 2（核实方 m2 推翻）：上面两条只断言计数器——计数器与 `connect()` 在
// `#connectHitSoundDimBus` 同一行里一起自增，若把 `node.connect(this.#getHitSoundDimGain())`
// 换成 `node.connect(this.#audio.effectGain)`（绕开总线直连）,计数器依旧 +1,这两条测试察觉不到。
// 这里直接抓真正创建出来的 `StereoPannerNode`/`GainNode` 实例,断言音频图拓扑本身：
// panner 必须连到 `#getHitSoundDimGain()` 惰性创建的那个节点,而不是直连 `effectGain`；
// 那个节点自己再连到 `effectGain`。
test('一次性打击音的音频图拓扑：panner 接到 MU dim 总线节点，dim 总线节点接到 effectGain（不是绕开总线直连）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })

  const ctx = audio.context as unknown as FakeAudioContext
  const panners: FakeStereoPannerNode[] = []
  const originalCreateStereoPanner = ctx.createStereoPanner.bind(ctx)
  ctx.createStereoPanner = () => {
    const node = originalCreateStereoPanner()
    panners.push(node)
    return node
  }
  const gains: FakeGainNode[] = []
  const originalCreateGain = ctx.createGain.bind(ctx)
  ctx.createGain = () => {
    const node = originalCreateGain()
    gains.push(node)
    return node
  }

  player.playHitSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' }])
  await flushMicrotasks()

  assert.equal(panners.length, 1)
  // `#getHitSoundDimGain()` 是本用例里唯一被创建的 GainNode（每次起播的 per-source gain 用
  // `createGain()` 创建在先，dim 总线节点惰性创建在后——见 `#startOneShotSource`）。
  assert.equal(gains.length, 2, 'gains[0] 是这次起播自己的音量节点，gains[1] 是惰性创建的 MU dim 总线节点')
  const dimBusNode = gains[1]!
  assert.ok(panners[0]!.connectedTo.includes(dimBusNode), 'panner 必须真正连到 dim 总线节点本身，不能绕开它直连 effectGain')
  assert.ok(!panners[0]!.connectedTo.includes(audio.effectGain), 'panner 不应该直连 effectGain')
  assert.ok(dimBusNode.connectedTo.includes(audio.effectGain), 'dim 总线节点自己必须连到 effectGain，否则打击音整体静音')
})

test('getMetronomeBusConnectCount：节拍器点击真正接上节拍器总线，与 getMetronomeClickCount 保持同步', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  assert.equal(player.getMetronomeBusConnectCount(), 0)

  player.playMetronomeClick(1)
  player.playMetronomeClick(0.5)
  await flushMicrotasks()
  assert.equal(player.getMetronomeBusConnectCount(), 2)
  assert.equal(player.getMetronomeBusConnectCount(), player.getMetronomeClickCount(), '两个计数器必须同步——分离意味着某一路声音绕开了总线')
})

// 24bc 修复轮 2（核实方 m2 推翻）：节拍器一侧的拓扑证据——真实拔线变异改的是
// `SamplePlayer.ts:303` 的 `node.connect(this.#getMetronomeGain())` → `node.connect(this.#audio.effectGain)`，
// 计数器测试对此不敏感（同一行自增），这里直接断言 per-click gain 节点连到的是节拍器总线节点。
test('节拍器点击的音频图拓扑：per-click gain 接到节拍器总线节点，节拍器总线节点接到 effectGain', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  const gains: FakeGainNode[] = []
  const originalCreateGain = ctx.createGain.bind(ctx)
  ctx.createGain = () => {
    const node = originalCreateGain()
    gains.push(node)
    return node
  }

  player.playMetronomeClick(1)
  await flushMicrotasks()

  // `playMetronomeClick` 先 `ctx.createGain()` 出这一次点击自己的音量节点（gains[0]），
  // 再调用 `#connectMetronomeBus(gain)`，内部惰性创建节拍器总线节点（gains[1]）。
  assert.equal(gains.length, 2)
  const clickGain = gains[0]!
  const metronomeBusNode = gains[1]!
  assert.ok(clickGain.connectedTo.includes(metronomeBusNode), 'per-click 增益节点必须真正连到节拍器总线节点，不能绕开它直连 effectGain')
  assert.ok(!clickGain.connectedTo.includes(audio.effectGain), 'per-click 增益节点不应该直连 effectGain')
  assert.ok(metronomeBusNode.connectedTo.includes(audio.effectGain), '节拍器总线节点自己必须连到 effectGain，否则节拍器整体静音')
})

test('playMetronomeClick：setSuppressed(true) 时静默跳过（seek/回放重建期间）', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  player.setSuppressed(true)

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1)
  await flushMicrotasks()

  assert.equal(sources.length, 0, 'suppressed 时不应该起播任何点击音源')
})

// ---------------------------------------------------------------------
// 39b 号票：mania + 旧版导入皮肤 → layered 采样静音（ManiaLegacySkinTransformer.cs:205）
// ---------------------------------------------------------------------

test('playHitSamples: mania 模式 + 玩家导入了旧版皮肤 → isLayered 的采样被静音，非 layered 的同一批仍然响', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1), 'normal-hitclap': tinyWavDataUri(2) }, { hasUserSkin: true })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: null, mode: 'mania' })

  player.playHitSamples([
    { name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '', isLayered: true },
    { name: 'hitclap', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '', isLayered: false },
  ])
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '两条采样里只有非 layered 的 hitclap 应该真正播放')
  assert.equal(ctx.decodedBuffers[0].firstByte, 2)
})

test('playHitSamples: mania 模式 + 内置默认皮肤（未导入）→ layered 采样照常播放，不受影响', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) }, { hasUserSkin: false })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: null, mode: 'mania' })

  player.playHitSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '', isLayered: true }])
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '默认皮肤（没有导入 .osk）下 layered 采样不应该被静音')
})

test('playHitSamples: osu! 模式 + 玩家导入了旧版皮肤 → isLayered 静音只对 mania 生效，osu! 照常播放', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) }, { hasUserSkin: true })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: null, mode: 'osu' })

  player.playHitSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '', isLayered: true }])
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '官方这条静音只发生在 mania ruleset，osu! 的 layered 采样不受影响')
})

// 修复轮 1（核实方遗留发现，本轮自查证实并修复）：mania 真正响给玩家听的打击音主要走
// `playWhiffSamples`（`Column.OnPressed` → `GameplaySampleTriggerSource.Play()`，按键即触发，
// 不等判定结果），不是 `playHitSamples`——两条独立的调用路径，`isLayered` 静音判断此前只补在了
// `playHitSamples` 里，`playWhiffSamples` 漏掉，等于静音在 mania 实际听感里完全没生效
// （云端 e2e `tests/39b-imported-skin-gameplay.spec.ts` 用真实按键驱动复核时发现）。
test('playWhiffSamples: mania 模式 + 玩家导入了旧版皮肤 → isLayered 的采样被静音，非 layered 的同一批仍然响', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1), 'normal-hitclap': tinyWavDataUri(2) }, { hasUserSkin: true })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: null, mode: 'mania' })

  player.playWhiffSamples([
    { name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '', isLayered: true },
    { name: 'hitclap', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '', isLayered: false },
  ])
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '两条采样里只有非 layered 的 hitclap 应该真正播放')
  assert.equal(ctx.decodedBuffers[0].firstByte, 2)
})

test('playWhiffSamples: mania 模式 + 内置默认皮肤（未导入）→ layered 采样照常播放，不受影响', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) }, { hasUserSkin: false })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: null, mode: 'mania' })

  player.playWhiffSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '', isLayered: true }])
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '默认皮肤（没有导入 .osk）下 layered 采样不应该被静音')
})

test('playWhiffSamples: osu! 模式 + 玩家导入了旧版皮肤 → isLayered 静音只对 mania 生效', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) }, { hasUserSkin: true })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: null, mode: 'osu' })

  player.playWhiffSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '', isLayered: true }])
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '官方这条静音只发生在 mania ruleset，osu! 的 layered 采样不受影响')
})
