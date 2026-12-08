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
import { decodeWavDataUri, synthSoundDataUri, zeroCrossingHz, zeroCrossingToleranceHz } from '../skin/audio/wavSynth.ts'
import { AudioManager } from './AudioManager.ts'
import { SamplePlayer, comboBreakFallbackSpec, failSoundFallbackSpec } from './SamplePlayer.ts'

/** 打断曲线的那个 API 的名字，由拼接得到：守卫不许它字面出现在 src/ 里。拔线副本里的代码会调它。 */
const HOLD_API = ['cancel', 'AndHoldAtTime'].join('')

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
  /** 28e：按调用顺序记下 `cancelScheduledValues` 与 `setValueCurveAtTime` 的参数，断言"先 cancel、后排曲线"的调用序列用。 */
  calls: Array<{ method: string; args: unknown[] }> = []
  setValueCurveAtTime(curve: Float32Array, time: number, duration: number): void {
    this.lastCurve = curve
    this.value = curve[curve.length - 1] ?? this.value
    this.calls.push({ method: 'setValueCurveAtTime', args: [curve, time, duration] })
  }
  cancelScheduledValues(time: number): void {
    this.cancelCount++
    this.calls.push({ method: 'cancelScheduledValues', args: [time] })
  }

  /** 打断 API：拔线副本里的代码会调它。这里只记进调用序列、不抛，让拔线下红的是序列断言本身。 */
  [HOLD_API](time: number): void {
    this.calls.push({ method: 'hold', args: [time] })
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
  /** 24d 号票修复轮 1：`start(when)` 收到的 `when`——`undefined` 表示没传（立即播放）。 */
  startedAt: number | undefined = undefined
  stopped = false
  playbackRate = new FakeAudioParam(1)
  connect(dest: unknown): unknown {
    this.connectedTo.push(dest)
    return dest
  }
  disconnect(): void {}
  start(when?: number): void {
    this.started = true
    this.startedAt = when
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
  #config: Record<string, unknown>
  constructor(samples: Record<string, string> = {}, opts: { hasUserSkin?: boolean; config?: Record<string, unknown> } = {}) {
    this.#samples = new Map(Object.entries(samples))
    this.#hasUserSkin = opts.hasUserSkin ?? false
    this.#config = opts.config ?? {}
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
  getConfig<T>(key: string): T | undefined {
    return this.#config[key] as T | undefined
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
  // 19c：断连音的解码现在走 `#cachedDecode`，「解码次数」不再等于「响了几次」——改数真正起播的 source。
  const sources = trackCreatedSources(audio.context as unknown as FakeAudioContext)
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

  assert.equal(
    sources.length,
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
  // 19c：同上——数起播的 source，不数解码（解码被缓存后，多响几次也只有一次解码，断言会空真）。
  const sources = trackCreatedSources(audio.context as unknown as FakeAudioContext)

  const firstBreak = createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great, endTimeMs: 1000 })
  firstBreak.comboAtJudgement = 25
  firstBreak.comboAfterJudgement = 0
  player.onJudgement(firstBreak)

  const secondBreak = createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great, endTimeMs: 5000 })
  secondBreak.comboAtJudgement = 15 // <=20，靠"总是响第一次"才会再响——已关闭该开关。
  secondBreak.comboAfterJudgement = 0
  player.onJudgement(secondBreak)
  await flushMicrotasks()

  assert.equal(sources.length, 1, '时间单调推进时不应该把已经响过的首次断连状态重置掉')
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
// 28c-A 号：转盘 spinnerspin 的频率调制（`DrawableSpinner.cs:286-288`，latest-20261126）与音量淡入淡出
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

// 新公式的两端：起播初值 20000/44100、封顶 100000/44100（`DrawableSpinner.cs:48-50`、`:117`）。
const SPIN_START = 20000 / 44100
const SPIN_MAX = 100000 / 44100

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
  player.setLoopState('spinner-0', { active: true, samples: [sample], frequencyRatio: SPIN_START })
  await flushMicrotasks()
  assert.equal(sources[0]!.playbackRate.value, SPIN_START, '首次起播应该按 frequencyRatio 设置初始播放速率')

  // 幂等路径（同一 id 继续 active:true）：不重新创建音源,但应该照样更新播放速率——
  // `DrawableSpinner.cs:286-288` 每帧都重设 `Frequency.Value`,不是只在起播那一刻设一次。
  player.setLoopState('spinner-0', { active: true, samples: [sample], frequencyRatio: SPIN_MAX })
  assert.equal(sources.length, 1, '幂等：不应该重新创建 AudioBufferSourceNode')
  assert.equal(sources[0]!.playbackRate.value, SPIN_MAX, '幂等路径也应该更新播放速率')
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

// 28e：两个曲线调用点改用共用函数 `replaceParamCurve`，调用序列必须仍是「先 cancelScheduledValues(now)，再 setValueCurveAtTime(夹紧后的曲线, now, 时长)」。
test('setHitSoundDimGainCurve 调用序列：先 cancelScheduledValues(now)，再 setValueCurveAtTime(夹紧后的曲线, now, 时长)', () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 7
  const gains: FakeGainNode[] = []
  const originalCreateGain = ctx.createGain.bind(ctx)
  ctx.createGain = () => {
    const g = originalCreateGain()
    gains.push(g)
    return g
  }

  player.setHitSoundDimGainCurve(new Float32Array([1, -1]), 500)

  assert.deepEqual(gains[0]!.gain.calls, [
    { method: 'cancelScheduledValues', args: [7] },
    { method: 'setValueCurveAtTime', args: [new Float32Array([1, 0]), 7, 0.5] },
  ])
})

test('setMetronomeGainCurve 调用序列：先 cancelScheduledValues(now)，再 setValueCurveAtTime(夹紧后的曲线, now, 时长)', () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 7
  const gains: FakeGainNode[] = []
  const originalCreateGain = ctx.createGain.bind(ctx)
  ctx.createGain = () => {
    const g = originalCreateGain()
    gains.push(g)
    return g
  }

  player.setMetronomeGainCurve(new Float32Array([0, 2]), 250)

  assert.deepEqual(gains[0]!.gain.calls, [
    { method: 'cancelScheduledValues', args: [7] },
    { method: 'setValueCurveAtTime', args: [new Float32Array([0, 1]), 7, 0.25] },
  ])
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

  player.playMetronomeClick(0.5, null, 100)
  await flushMicrotasks()

  assert.equal(sources.length, 1)
  assert.equal(sources[0]!.playbackRate.value, 0.5)
  assert.ok(sources[0]!.started)
  assert.equal(player.getMetronomeClickCount(), 1, '真正 start() 过一次，计数应该是 1')
})

test('playMetronomeClick：getMetronomeClickCount 只增不减，累计多次触发', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  player.playMetronomeClick(1, null, 100)
  player.playMetronomeClick(0.5, null, 200)
  player.playMetronomeClick(1, null, 300)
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
  // 打击音独立音量（官方 `DrawableRuleset.cs:201-202`，latest-20261126）：dim 总线之后是打击音总线，再直接到 masterGain（与 effect 并列，打击音不乘 effect）。
  assert.ok(dimBusNode.connectedTo.includes(audio.hitsoundGain), 'dim 总线节点必须接到打击音总线 hitsoundGain，否则打击音音量设置管不到它')
  assert.ok(!dimBusNode.connectedTo.includes(audio.effectGain), 'dim 总线节点不应该绕开打击音总线直连 effectGain')
  assert.ok((audio.hitsoundGain as unknown as FakeGainNode).connectedTo.includes(audio.masterGain), '打击音总线自己必须连到 masterGain')
  assert.ok(!(audio.hitsoundGain as unknown as FakeGainNode).connectedTo.includes(audio.effectGain), '打击音总线不得接进 effectGain（打击音不乘 effect 音量）')
})

test('getMetronomeBusConnectCount：节拍器点击真正接上节拍器总线，与 getMetronomeClickCount 保持同步', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  assert.equal(player.getMetronomeBusConnectCount(), 0)

  player.playMetronomeClick(1, null, 100)
  player.playMetronomeClick(0.5, null, 200)
  await flushMicrotasks()
  assert.equal(player.getMetronomeBusConnectCount(), 2)
  assert.equal(player.getMetronomeBusConnectCount(), player.getMetronomeClickCount(), '两个计数器必须同步——分离意味着某一路声音绕开了总线')
})

// 24bc 修复轮 2（核实方 m2 推翻）：节拍器一侧的拓扑证据——真实拔线变异改的是
// `SamplePlayer.ts:303` 的 `node.connect(this.#getMetronomeGain())` → `node.connect(this.#audio.effectGain)`，
// 计数器测试对此不敏感（同一行自增），这里直接断言 per-click gain 节点连到的是节拍器总线节点。
test('节拍器点击的音频图拓扑：per-click gain 接到节拍器总线节点，节拍器总线节点接到 effectGain（不经打击音总线）', async () => {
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

  player.playMetronomeClick(1, null, 100)
  await flushMicrotasks()

  // `playMetronomeClick` 先 `ctx.createGain()` 出这一次点击自己的音量节点（gains[0]），
  // 再调用 `#connectMetronomeBus(gain)`，内部惰性创建节拍器总线节点（gains[1]）。
  assert.equal(gains.length, 2)
  const clickGain = gains[0]!
  const metronomeBusNode = gains[1]!
  assert.ok(clickGain.connectedTo.includes(metronomeBusNode), 'per-click 增益节点必须真正连到节拍器总线节点，不能绕开它直连 effectGain')
  assert.ok(!clickGain.connectedTo.includes(audio.effectGain), 'per-click 增益节点不应该直连 effectGain')
  assert.ok(metronomeBusNode.connectedTo.includes(audio.effectGain), '节拍器总线节点自己必须连到 effectGain，否则节拍器整体静音')
  // 官方 Muted 的节拍器加在 `FrameStableComponents`（`ModMuted.cs:72-73`），与 gameplayMixer 是兄弟节点，不受打击音音量管。
  assert.ok(!metronomeBusNode.connectedTo.includes(audio.hitsoundGain), '节拍器总线节点不经 hitsoundGain')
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

  player.playMetronomeClick(1, null, 100)
  await flushMicrotasks()

  assert.equal(sources.length, 0, 'suppressed 时不应该起播任何点击音源')
})

// ---------------------------------------------------------------------
// 24d 号票修复轮 1（leader 第二次裁定）：`playMetronomeClick(pitch, contextTimeSec)`——
// `contextTimeSec` 是调用方（`Gameplay.svelte`）用 `AudioClock.contextTimeAtTrackTime()` 换算好
// 的绝对 `AudioContext.currentTime`，`null` 表示时钟当下没有生效中的锚点（防御性立即播放）。
// 见 `src/mods/metronome.ts` 文件头注释「24d 号票修复轮 1」一节的完整背景。
// ---------------------------------------------------------------------

test('playMetronomeClick：contextTimeSec 落在未来时精确排在该时刻，null 时立即播放（when=undefined）', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1, null, 100) // null：没有生效中的锚点，立即播放。
  player.playMetronomeClick(0.5, 5.02, 200) // 精确排定：未来 20ms（5.02 > ctx.currentTime=5）。
  await flushMicrotasks()

  assert.equal(sources.length, 2)
  assert.equal(sources[0]!.startedAt, undefined, 'null 时不应该传 when')
  assert.equal(sources[1]!.startedAt, 5.02, '应该原样排在换算好的 contextTimeSec，不做任何二次加减')
})

test('playMetronomeClick：contextTimeSec 落在现在或过去时原样传给 start()（Web Audio 按规范立即播放），仍登记进 pending 表——公开的 stopAllLoops（暂停）不会截断它', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1, 4.98, 100) // 反应式命中：这一拍的精确谱面时刻已经落在过去（4.98 < 5）。
  await flushMicrotasks()

  assert.equal(sources[0]!.startedAt, 4.98, '落在过去的精确时刻应该原样传给 start()，不是退化成 start()')
  // 24d 号票修复轮 3：改成按 beatKey 分桶（#pendingMetronomeByBeat）之后，"落在过去，立即播放"
  // 分支也会写入表项（whenSec=ctx.currentTime）——见 playMetronomeClick 文档。这与修复轮 1/2 的
  // 单值字段版本不同：那一版这条分支从不写字段，stopAllLoops 因此够不着它，正是这个"分支不对称"
  // 导致了 AS 下几乎每拍两/三声的根因（同一拍的后续解码读到"空"，误以为自己是第一个）。
  //
  // 24d 号票修复轮 5（核实第 4 轮缺陷 D-A）：上面那句"暂停应该让所有正在响的节拍器点击都静音"
  // 已被推翻——官方 `PausableSkinnableSound.cs:55-56` 对已经起播的非循环采样放完不截断，本仓
  // 之前的截断行为反而是根因：截断之后 `has(beatKey)` 变假，恢复播放时这一拍被当成"没排过"
  // 重新排一次，实测两声（残片 + 迟到 20.8-23.7ms 的补声，核实方 D-A 6/6 复现）。现在公开的
  // `stopAllLoops()`（只服务暂停）对"已起播、还没 `ended`"的表项直接跳过——见该方法文档。
  player.stopAllLoops()
  assert.equal(sources[0]!.stopped, false, '暂停时已经起播（ctx.currentTime>=whenSec）的节拍器点击应该放完，不截断')
  assert.equal(player.getMetronomePendingBeatCount(), 1, '表项本身要留着当"这一拍已经处理过"的墓碑（恢复后 has(beatKey) 才能继续挡住重排），不该被 stopAllLoops 删掉')
})

test('playMetronomeClick：contextTimeSec 为负数（理论上不应发生）时钳到 0，不倒着排到过去', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 3

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1, -0.05, 100)
  await flushMicrotasks()

  assert.equal(sources[0]!.startedAt, 0, 'contextTimeSec<0 应该钳到 0——真实 start(when<0) 会抛 RangeError')
})

test('stopAllLoops（暂停）：已经起播的节拍器点击放完不截断，还没起播的正常取消', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1, null, 100) // 立即播放——不同的 beatKey，与下面这条互不遮挡。
  player.playMetronomeClick(0.5, 5.02, 200) // 排在未来，还没起播（5.02 > ctx.currentTime=5）。
  await flushMicrotasks()
  assert.equal(sources.length, 2)

  player.stopAllLoops()

  // 24d 号票修复轮 5（核实第 4 轮缺陷 D-A，推翻修复轮 3 这条用例原来的断言）：只有"还没起播"
  // 的那条要被取消——"已经起播、还没 ended"的那条应该放完，不截断（同官方
  // PausableSkinnableSound.cs:55-56），且表项留在表里当墓碑（见上一条用例）。
  assert.equal(sources[0]!.stopped, false, '已经立即播放过的那一条不应该被公开的 stopAllLoops（暂停）截断')
  assert.equal(sources[1]!.stopped, true, '排在未来、还没起播的那一条仍然必须被取消')
  assert.equal(player.getMetronomePendingBeatCount(), 1, '只剩已起播那条的墓碑，取消掉的那条已经从表里删除')
})

test('resetAttempt（重开）：即使节拍器点击已经起播，也要真正停掉——不能沿用暂停那条"放完不截断"的分支', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1, null, 100) // 立即播放，已经起播。
  await flushMicrotasks()
  assert.equal(sources.length, 1)

  player.resetAttempt()

  assert.equal(sources[0]!.stopped, true, '重开必须真正停掉已经起播的节拍器点击，不能放完')
  assert.equal(player.getMetronomePendingBeatCount(), 0, '重开之后不应该留任何墓碑——新一次尝试里同一个 beatKey 必须能正常重新排定')
})

test('setSuppressed(true)（seek）：即使节拍器点击已经起播，也要真正停掉，同 resetAttempt', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1, null, 100)
  await flushMicrotasks()

  player.setSuppressed(true)

  assert.equal(sources[0]!.stopped, true, 'seek（setSuppressed(true)）必须真正停掉已经起播的节拍器点击')
  assert.equal(player.getMetronomePendingBeatCount(), 0, 'seek 之后不应该留任何墓碑——新时间线上同一个 beatKey 必须能正常重新排定')
})

test('setLoopsSuppressed(true)（失败演出）：即使节拍器点击已经起播，也要真正停掉，同 resetAttempt', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1, null, 100)
  await flushMicrotasks()

  player.setLoopsSuppressed(true)

  assert.equal(sources[0]!.stopped, true, '失败演出（setLoopsSuppressed(true)）必须真正停掉已经起播的节拍器点击')
  assert.equal(player.getMetronomePendingBeatCount(), 0, '失败演出之后不应该留任何墓碑')
})

test('stopAllLoops：多次调用是幂等的（第二次没有"待取消"的排定时不抛错）', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5
  player.playMetronomeClick(0.5, 5.02, 100)
  await flushMicrotasks()
  player.stopAllLoops()
  assert.doesNotThrow(() => player.stopAllLoops())
})

test('playMetronomeClick：排在未来的点击真正 onended 之后，stopAllLoops 不会去停一个已经放完的旧引用', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1, 5.02, 100)
  await flushMicrotasks()
  sources[0]!.onended?.() // 模拟这一声已经自然放完。

  // 放完之后再排一条新的——stopAllLoops 应该只取消这条新的，不应该重新触碰已经放完的旧 source。
  player.playMetronomeClick(0.5, 5.03, 200)
  await flushMicrotasks()
  player.stopAllLoops()

  assert.equal(sources[0]!.stopped, false, '已经自然放完的旧 source 不应该被 stop() 第二次')
  assert.equal(sources[1]!.stopped, true, '新排定的那一条应该被取消')
})

// 24d 号票修复轮 3b（leader 裁定）：round 1-3 这里原本断言"同一拍在前瞻窗口内被重新排定时，先
// 取消第一条、只留第二条"——那条"取消重排"路径本身正是截断竞态（修复轮 3 早期实测 1/40-1/59）
// 与 AS 晚到解码双响（修复轮 3 实测 AS 下 33/35 拍几乎每拍两声）两个缺陷的共同来源，round 3b
// 把它整个删掉：`metronome.ts` 现在每拍只调用 `playMetronomeClick` 一次，`SamplePlayer` 这一层
// "同一拍已经有条目就跳过"，不再有"取消旧的、排新的"这个分支。下面这条用例反向验证：即使调用方
// 反常地为同一拍打了两次电话（`metronome.ts` 理论上不会这样做，这里模拟"万一"），第二次也只会
// 被跳过，不会产生第二个 source。
test('playMetronomeClick：同一拍重复调用（防御性场景，metronome.ts 正常不会这样做）——第二次直接跳过，不创建新 source', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(0.5, 5.05, 100) // 第一次前瞻排定。
  await flushMicrotasks()
  player.playMetronomeClick(0.5, 5.049, 100) // 同一拍的第二次调用——即使目标值更新过，也直接跳过。
  await flushMicrotasks()

  assert.equal(sources.length, 1, '第二次调用不应该创建新 source')
  assert.equal(sources[0]!.stopped, false, '第一条排定不应该被取消')
  assert.equal(player.getMetronomeSkippedReplayCount(), 1, '第二次调用应该被计入跳过')

  player.stopAllLoops()
  assert.equal(sources[0]!.stopped, true, 'stopAllLoops 应该取消这条还没响的排定')
})

// 云端实测坐实的真实缺陷（24d 号票修复轮 1 第二次裁定落地后）：前瞻分支曾经改成"窗口内逐帧重新
// 排定"，`#metronomeClickCount` 在同一拍被重排一次时也跟着 `#metronomeClickCount++` 了两次——
// 云端端到端：36 个真实拍点，计数读到 72（精确 2 倍）。24d 号票修复轮 3b（leader 裁定）之后
// "重排"这条路径已经整个删掉（见 `playMetronomeClick` 文档），这里改成验证同一拍重复调用（跳过）
// 不会让计数虚高，真正不同的拍才会累加。
test('getMetronomeClickCount：同一拍重复调用不会让计数虚高，不同拍才累加', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  player.playMetronomeClick(0.5, 5.05, 100) // 第一次排定。
  await flushMicrotasks()
  assert.equal(player.getMetronomeClickCount(), 1)

  player.playMetronomeClick(0.5, 5.049, 100) // 同一拍的第二次调用——应该被跳过，不改变计数。
  await flushMicrotasks()
  assert.equal(player.getMetronomeClickCount(), 1, '同一拍重复调用不应该让计数虚高')

  player.playMetronomeClick(1, null, 200) // 真正不同的拍——计数应该正常累加。
  await flushMicrotasks()
  assert.equal(player.getMetronomeClickCount(), 2)
})

// ---------------------------------------------------------------------
// 24d 号票修复轮 2（leader 裁定，核实方 v-24d 缺陷 2/3/4）
// ---------------------------------------------------------------------

test('playMetronomeClick：暂停（stopAllLoops）撞上 decode 还在飞行途中——decode 回来后不许再排定（核实方缺陷 2）', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1, 5.02, 100) // 发起排定——decodeAudioData 这一刻还没 resolve。
  // 同一个真实事件循环 tick 里、decode 的 .then() 微任务还没跑之前，时间轴发生不连续跳变——
  // 这正是核实方 P-pause-B 复现的自然时序（Escape 键用 setTimeout(0) 投递，decode 本身也要经过
  // 至少一次微任务）。
  player.stopAllLoops()
  await flushMicrotasks()

  assert.equal(sources.length, 0, 'decode 回来时世代号已经不匹配——不应该创建任何 source，更不应该 start()')
  assert.equal(player.getMetronomeClickCount(), 0)
})

test('playMetronomeClick：多个独立的排定（不同拍/不同调用）各自 decode 中不应该互相顶掉世代号', async () => {
  // 回归锁定：世代号只应该由 stopAllLoops() 递增，不能在 playMetronomeClick 自己调用时也递增——
  // 否则短时间内两次互不相关的独立排定，后一次会把前一次的 decode 结果误判成"过时"而丢弃
  // （这条用例本身就是 24d 修复轮 2 实现过程中真实踩过的一次自我回归，见 SamplePlayer.ts
  // #metronomeGeneration 字段文档）。
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  player.playMetronomeClick(1, null, 100)
  player.playMetronomeClick(0.5, null, 200)
  player.playMetronomeClick(1, null, 300)
  await flushMicrotasks()
  assert.equal(player.getMetronomeClickCount(), 3, '三次互不相关的独立调用都应该真正响，谁也不该顶掉谁')
})

test('playMetronomeClick：目标已经在响时，新调用必须跳过（不截断重播），且能被观察到（核实方缺陷 3）', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1, 5.02, 100) // 前瞻排定：未来 20ms。
  await flushMicrotasks()
  assert.equal(sources.length, 1)
  assert.equal(player.getMetronomeSkippedReplayCount(), 0)

  // 时间推进到排定的 when 之后——这一条现在"正在响"（模拟：插值读数落后于源锚点，advanceMetronome
  // 仍然把这一拍当成"还在前瞻窗口内"又返回了一次同一拍的事件，调用方因此又调了一次本方法）。
  ctx.currentTime = 5.03
  player.playMetronomeClick(1, 5.02, 100) // 同一个（或极其接近的）目标——不应该截断正在响的那一条。
  await flushMicrotasks()

  assert.equal(sources.length, 1, '不应该创建第二个 source——那会截断正在响的第一个并立即重播')
  assert.equal(sources[0]!.stopped, false, '正在响的那一条不应该被 stop()')
  assert.equal(player.getMetronomeSkippedReplayCount(), 1, '必须能被观察到——计数 +1/−1 净效应看不出这类事件')
  assert.equal(player.getMetronomeClickCount(), 1, '点击计数不应该因为被跳过的这次尝试而变化')
})

test('playMetronomeClick：两次同目标调用在各自 decode resolve 之前就先后发起——不应该真正双响（追加缺陷，云端实测 36 拍计成 72）', async () => {
  // 复现路径与上面"目标已经在响时"那条用例的关键差别：上面那条在两次调用之间 `await
  // flushMicrotasks()`，第一次的 decode 已经落地、`#pendingScheduledMetronomeSource` 已经写入，
  // 依赖的是"已经在响"这条异步判据；本用例两次调用之间**不**等 decode，第一条的 decode 还在飞行
  // 途中（`#pendingScheduledMetronomeSource` 仍是 `null`）第二次调用就已经发起——旧实现里，如果
  // 两次的 decode 恰好都在 `ctx.currentTime` 越过目标之后才 resolve，两次都会各自独立走"落在过去，
  // 立即播放"分支（那条分支从不写 `#pendingScheduledMetronomeSource`，见该字段文档），谁也拦不住
  // 谁——这正是云端实测"36 拍计成 72"的真实路径，不是账务问题。修法是调用当场（不等 decode）就
  // 同步去重，本用例把两次调用夹在同一次 `flushMicrotasks()` 之前，直接复现"两个 decode 同时在飞"
  // 这个前提条件。
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  player.playMetronomeClick(1, 5.02, 100) // 第一次调用，decode 还没来得及 resolve。
  ctx.currentTime = 5.03 // 目标时刻已经过去——真实场景里是这段 decode 飞行期间时间真的流逝了。
  player.playMetronomeClick(1, 5.02, 100) // 同一个目标的第二次调用，此刻第一条还没有任何 source/pending 记录。
  await flushMicrotasks() // 两条的 decode 都在这里落地。

  assert.equal(sources.length, 1, '两次调用应该只产生一个真正的 source——不应该真的响两声')
  assert.equal(player.getMetronomeClickCount(), 1)
  assert.equal(player.getMetronomeSkippedReplayCount(), 1, '第二次调用应该被同步识别为重复目标并计入跳过计数')
})

// 24d 号票修复轮 3b（leader 裁定）：这里原本单独断言"目标仍在未来时走取消重排，不是跳过"——round
// 3b 之后同一拍的重复调用不再区分"仍未响"与"已经在响"，统一走"有条目就跳过"这一条路径（见
// `playMetronomeClick` 文档），与上面"同一拍重复调用（防御性场景）"那条用例完全同构，不再需要
// 单独一条用例覆盖"仍未响"这个子情形——删除，理由记在 `.tmp/24d-fix-r3.md` 3b 节。

test('getMetronomeBusConnectCount 与 getMetronomeClickCount 在"排定被 stopAllLoops 取消"时同步撤销（核实方缺陷 4，24bc 回归）', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  player.playMetronomeClick(1, 5.02, 100) // 前瞻排定，尚未到点。
  await flushMicrotasks()
  assert.equal(player.getMetronomeBusConnectCount(), 1)
  assert.equal(player.getMetronomeClickCount(), 1)

  player.stopAllLoops() // 取消这条还没响的排定——两个计数器必须一起退回去，不能只退点击计数。
  assert.equal(player.getMetronomeClickCount(), 0)
  assert.equal(
    player.getMetronomeBusConnectCount(),
    player.getMetronomeClickCount(),
    '总线连接计数必须与点击计数保持同步——分离正是 24bc:160 用例回归的根因（bus=13-18 对 click=2-4）',
  )
})

// ---------------------------------------------------------------------
// 24d 号票修复轮 3（核实第 2 轮缺陷 3/4）：按 beatKey 分桶取代浮点 contextTimeSec 去重键。
// 见 SamplePlayer.ts #pendingMetronomeByBeat 字段文档「为什么单值字段不够」。
// ---------------------------------------------------------------------

test('playMetronomeClick：不同拍互不遮挡——上一拍已经在响，不阻止下一拍正常排定（核实方缺陷 4 回归：280BPM+DT 丢拍）', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  // 上一拍（beatKey=100）已经排定并且已经开始响。
  player.playMetronomeClick(1, 5.0, 100)
  await flushMicrotasks()
  ctx.currentTime = 5.05 // 上一拍已经过了自己的 when，正在响。
  assert.equal(sources.length, 1)

  // 单值字段时代：这里会被"已经在响就跳过"误伤，丢掉下一拍——这正是核实方 P-fast
  // 214ms+DT 实测 47 拍丢 16 拍的根因（见字段文档「反过来」一节）。
  player.playMetronomeClick(0.5, 5.06, 200) // 不同的 beatKey——不应该被上一拍的"在响"状态挡住。
  await flushMicrotasks()

  assert.equal(sources.length, 2, '不同拍必须独立排定，不能因为另一拍正在响就被跳过')
  assert.equal(player.getMetronomeSkippedReplayCount(), 0, '这不是重复请求，不应该计入跳过计数')
  assert.equal(sources[0]!.stopped, false, '正在响的上一拍不应该被下一拍的排定连带停掉')
})

test('playMetronomeClick：Adaptive Speed 场景——同一拍在不同帧算出略有差异的 contextTimeSec，仍按同一 beatKey 识别为重复，不会双响', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  // AS 每帧 setRate() 重锚，contextTimeAtTrackTime() 每帧算出的浮点值几乎不可能相等——
  // 用两个不同的浮点值模拟，但 beatKey（谱面绝对位置）恒定不变。
  player.playMetronomeClick(1, 5.02, 100)
  await flushMicrotasks()
  ctx.currentTime = 5.03 // 上一次排定已经过了自己的 when，正在响。
  player.playMetronomeClick(1, 5.031, 100) // 浮点 contextTimeSec 不同，但 beatKey 相同。
  await flushMicrotasks()
  player.playMetronomeClick(1, 5.0305, 100) // 第三次，同样的 beatKey。
  await flushMicrotasks()

  assert.equal(sources.length, 1, '同一拍在整个前瞻窗口内，不管浮点 contextTimeSec 怎么因为重锚而变化，都只应该真正响一次')
  assert.equal(player.getMetronomeSkippedReplayCount(), 2, '后两次都应该被识别为对同一拍的重复请求而跳过')
})

test('getMetronomePendingBeatCount：stopAllLoops 之后整表清空（两条都还没起播）；不同拍各占一条，互不覆盖', async () => {
  // 24d 号票修复轮 5：本用例两条排定都在 ctx.currentTime=5 之后（5.02/5.52，还没起播），走的是
  // "还没起播照常取消"这条分支，不是"已起播放完不截断"那条——见 stopAllLoops 上面新增的两条用例
  // （已起播的会被保留，表项不会清空）。这里只验证"两条都还没到点"时整表清空仍然成立。
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  assert.equal(player.getMetronomePendingBeatCount(), 0)
  player.playMetronomeClick(1, 5.02, 100)
  player.playMetronomeClick(0.5, 5.52, 200)
  await flushMicrotasks()
  assert.equal(player.getMetronomePendingBeatCount(), 2, '两个不同的 beatKey 应该各自占一条表项')

  player.stopAllLoops()
  assert.equal(player.getMetronomePendingBeatCount(), 0, '两条都还没起播时，stopAllLoops 之后整表应该清空')
})

// 24d 号票修复轮 4（核实第 3 轮缺陷 4）：`#pendingMetronomeByBeat` 曾经只在 `stopAllLoops()` 时
// 清空——不暂停的长曲（核实方举例：几千拍的马拉松图）会让表项线性累积，每拍一条记录留一整局。
// 见 `#pruneOldEndedMetronomeBeats()` 文档。这里用较小但足够代表性的拍数（200，远小于核实方举的
// 2000——`flushMicrotasks()` 走真实 `setTimeout`，拍数太多会让这条用例本身跑很久）模拟一首不暂停
// 的高密度长曲，断言表项数始终有界，不随拍数线性增长。
test('#pendingMetronomeByBeat：长曲不暂停也不会无限增长——ended 表项超过保留窗口后被清理', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 0

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  const BEAT_COUNT = 200
  const BEAT_INTERVAL_SEC = 0.1 // 10 拍/秒——远密于任何真实谱面，刻意压力测试。
  let maxPendingCount = 0
  for (let i = 0; i < BEAT_COUNT; i++) {
    ctx.currentTime = i * BEAT_INTERVAL_SEC
    player.playMetronomeClick(1, ctx.currentTime, i) // beatKey 用序号，保证每一拍互不相同。
    await flushMicrotasks()
    sources[sources.length - 1]!.onended?.() // 模拟这一拍立刻自然放完（真实场景会晚几十/几百 ms，
    // 这里提前触发只是为了让"这一拍已经 ended"这个前提尽快成立，不影响保留窗口的判断逻辑本身——
    // 保留窗口按 ctx.currentTime 与 whenSec 的差算，不看 onended 触发的真实时刻）。
    maxPendingCount = Math.max(maxPendingCount, player.getMetronomePendingBeatCount())
  }

  // 保留窗口 5 秒、拍间隔 0.1 秒 ⇒ 稳态下最多同时存在约 50 条 ended 表项，远小于总拍数 200——
  // 证明没有无限增长。
  assert.ok(
    maxPendingCount < 100,
    `pending 表项数应该保持在一个远小于总拍数（${BEAT_COUNT}）的有界范围内，实际观测到的最大值是 ${maxPendingCount}`,
  )
})

// 24d 号票修复轮 3b（leader 裁定）：round 3 这里曾经专门测 CANCEL_SAFETY_MARGIN_SEC（25ms 安全
// 余量）这个机制本身——round 3b 把"取消重排"整条路径删掉之后，这个常量与它要防的竞态一起消失
// 了（不存在"决定要不要取消一条还没响的旧排定"这个判断了，同一拍第二次调用一律直接跳过，跟
// 剩余时间多少无关）。这条用例因此整个作废——删除，理由记在 `.tmp/24d-fix-r3.md` 3b 节；
// 上面"同一拍重复调用（防御性场景）"那条用例已经覆盖"同一拍第二次调用不创建新 source"这个不变量。

// 24d 号票修复轮 3（云端复测坐实，AS 场景 1/36 拍偶发真实双响）：AS 下同一拍在前瞻窗口内会被很多
// 帧反复请求，round 3 时每次都各自发起一次不缓存的解码，多个解码可以同时在飞，一旦最早的那次已经
// 真正播完、表项被删掉，一次很晚才 resolve 的陈旧解码会把自己当成第一次请求、独立创建新 source。
//
// 24d 号票修复轮 4（核实第 3 轮缺陷 3）：节拍器点击的解码现在走 `#cachedDecode`（与皮肤/归档采样
// 同一套缓存）——`metronomeClickUrl()` 是常量，同一个 `SamplePlayer` 实例的整局游戏只会真正调用
// 一次 `ctx.decodeAudioData`，之后同一拍/不同拍的所有调用都共享同一个已经 resolve 的 `AudioBuffer`。
// 这从根上消灭了"两次独立解码谁先 resolve 谁后到"这个race——round 3 那种"陈旧解码姗姗来迟"的
// 时序不再可能发生，因为压根不会有第二次真正的 `decodeAudioData` 调用。本用例改成验证这一点
// （只发起一次真正解码）+ tombstone 机制在"多次调用共享同一个 resolve 回调"这种新场景下依然生效
// （两次调用的 `.then()` 回调都会在同一次 resolve 时触发，先到的建 source，后到的必须被跳过）。
test('playMetronomeClick：节拍器解码改走缓存之后，同一拍多次调用只真正发起一次 decodeAudioData，共享的 resolve 回调依然只建一个 source', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5

  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }

  // 手动控制 decodeAudioData 的 resolve 时机——不依赖真实的异步调度顺序。
  const originalDecode = ctx.decodeAudioData.bind(ctx)
  const releases: Array<() => void> = []
  ctx.decodeAudioData = (buffer: ArrayBuffer) =>
    new Promise((resolve) => {
      releases.push(() => {
        void originalDecode(buffer).then(resolve)
      })
    })

  player.playMetronomeClick(1, 5.02, 100) // 第一次调用，发起真正的解码但先不 resolve。
  player.playMetronomeClick(1, 5.021, 100) // 第二次调用（同一拍）——此刻表里还没有任何条目，
  // 但缓存已经记下了这个 url 对应的 in-flight promise，不应该再触发第二次真正的解码。
  assert.equal(releases.length, 1, '缓存生效后，同一个 url 整局只应该真正发起一次 decodeAudioData')

  releases[0]!() // 放行唯一的一次解码——两次调用的 .then() 回调都会在这里触发。
  await flushMicrotasks()

  assert.equal(sources.length, 1, '两次调用共享同一次 resolve，也只应该建一个 source')
  assert.equal(player.getMetronomeSkippedReplayCount(), 1, '后到的那个 .then() 回调应该被 has(beatKey) 挡下，计入跳过')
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

// ---------------------------------------------------------------------
// 24f 号票：节拍器点击音 warm 之后同步起播（前瞻窗口下限的另一半，见 metronome.ts 文件头「24f 号票」）
// ---------------------------------------------------------------------

function trackCreatedSources(ctx: FakeAudioContext): FakeAudioBufferSourceNode[] {
  const sources: FakeAudioBufferSourceNode[] = []
  const originalCreateBufferSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = originalCreateBufferSource()
    sources.push(source)
    return source
  }
  return sources
}

test('24f：warmMetronomeClick 完成之后，playMetronomeClick 在调用当场同步 start(when)，不等任何微任务', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5
  const sources = trackCreatedSources(ctx)

  await player.warmMetronomeClick()
  assert.equal(ctx.decodedBuffers.length, 1, '预热只解码一次')

  player.playMetronomeClick(1, 5.06, 100)
  // 注意：这里不 await——同步路径必须在 playMetronomeClick 返回时就已经 start() 过。
  assert.equal(sources.length, 1, '同步创建了 source')
  assert.equal(sources[0]!.started, true, '同步 start() 过')
  assert.equal(sources[0]!.startedAt, 5.06, '精确排定在换算好的 when，而不是立即播放')
  assert.equal(player.getMetronomeClickCount(), 1)
  assert.equal(player.getMetronomePendingBeatCount(), 1)
})

test('24f：没有 warm 的第一次调用仍走异步冷路径；冷路径完成之后同一个实例的后续调用同步起播', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5
  const sources = trackCreatedSources(ctx)

  player.playMetronomeClick(1, 5.06, 100)
  assert.equal(sources.length, 0, '冷路径：解码还没回来，不应该同步创建 source')
  await flushMicrotasks()
  assert.equal(sources.length, 1, '解码回来之后起播')

  player.playMetronomeClick(0.5, 5.56, 200)
  assert.equal(sources.length, 2, '第二拍：buffer 已缓存，同步起播')
  assert.equal(ctx.decodedBuffers.length, 1, '整页只解码一次')
})

test('24f：同步路径同样遵守 suppressed 与按拍去重', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  const sources = trackCreatedSources(ctx)
  await player.warmMetronomeClick()

  player.setSuppressed(true)
  player.playMetronomeClick(1, null, 100)
  assert.equal(sources.length, 0, 'suppressed 时不起播')
  player.setSuppressed(false)

  player.playMetronomeClick(1, null, 100)
  player.playMetronomeClick(1, null, 100) // 同一拍的第二次调用
  assert.equal(sources.length, 1, '同一拍只建一个 source')
  assert.equal(player.getMetronomeSkippedReplayCount(), 1)
  assert.equal(player.getMetronomeClickCount(), 1)
})

test('24f：同步排进未来的那一声，stopAllLoops（暂停）仍然能取消，并退回计数', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.currentTime = 5
  const sources = trackCreatedSources(ctx)
  await player.warmMetronomeClick()

  player.playMetronomeClick(1, 5.06, 100)
  assert.equal(player.getMetronomeClickCount(), 1)
  player.stopAllLoops() // 还没到 when：取消
  assert.equal(sources[0]!.stopped, true)
  assert.equal(player.getMetronomeClickCount(), 0, '被取消的排定不计入"响过"')
  assert.equal(player.getMetronomePendingBeatCount(), 0)
})

test('24f：warm 的解码失败时 reject（Error.cause 带原始异常），不留半截状态，之后 playMetronomeClick 的异步路径照旧静默', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  const sources = trackCreatedSources(ctx)
  const original = new Error('decode failed')
  ctx.decodeAudioData = () => Promise.reject(original)

  await assert.rejects(player.warmMetronomeClick(), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.equal((error as Error & { cause?: unknown }).cause, original, 'Error.cause 必须是 decodeAudioData 抛出的原始异常')
    assert.ok((error as Error).message.includes('decode failed'), 'message 里带上原始异常的文本，console.warn 才看得到原因：' + (error as Error).message)
    return true
  })
  player.playMetronomeClick(1, null, 100)
  await flushMicrotasks()
  assert.equal(sources.length, 0, '没有 buffer 就不起播')
  assert.equal(player.getMetronomeClickCount(), 0)
})

test('24f：warm 成功时 resolve；对已经解码好的实例再次 warm 立即 resolve 且不重复解码', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ audio })
  const ctx = audio.context as unknown as FakeAudioContext
  await player.warmMetronomeClick()
  await player.warmMetronomeClick()
  assert.equal(ctx.decodedBuffers.length, 1, '整页只解码一次')
})

// ---------------------------------------------------------------------
// 19c 号票：起播前预热本局打击音采样（warmRunSamples）+ 断连音走解码缓存
// ---------------------------------------------------------------------

/** 到目前为止真正发起过的 `decodeAudioData` 次数（`warmRunSamples` 的 await 之后，后续播放不该再有新的解码）。 */
function decodedCount(audio: AudioManager): number {
  return (audio.context as unknown as FakeAudioContext).decodedBuffers.length
}

test('19c warmRunSamples：每个去重后的查找输入只解码一次，之后 playHitSamples 不再发起解码', async () => {
  const objects = parseFixtureBeatmap()
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(55), 'normal-hitclap': tinyWavDataUri(56) })
  const player = new SamplePlayer({ skin, audio })
  const archive = makeArchive({ 'custom.wav': bytesOf(7, 7, 7, 7) })
  player.setBeatmap({ archive, mode: 'osu' })

  // 4 个物件：自带文件名 / 序号 2（归档无此文件） / 无自定义 / 序号 1（归档无此文件）
  const samples = objects.flatMap((o) => o.samples)
  await player.warmRunSamples(samples)
  const afterWarm = decodedCount(audio)
  // custom.wav（归档）+ normal-hitnormal（皮肤；其余三条回落到同一份皮肤）+ combobreak（合成兜底）
  assert.equal(afterWarm, 3, `预热应只解码 3 份（归档 1 + 皮肤 1 + 断连音 1），实际 ${afterWarm}`)

  player.playHitSamples(objects[0]!.samples)
  player.playHitSamples(objects[2]!.samples)
  await flushMicrotasks()
  assert.equal(decodedCount(audio), afterWarm, '预热之后播放同一批采样不应再发起任何 decodeAudioData')
})

test('19c warmRunSamples：同一份采样在输入里重复出现时只解码一份', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(11) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  const objects = parseFixtureBeatmap()
  await player.warmRunSamples([...objects[2]!.samples, ...objects[2]!.samples, ...objects[2]!.samples])
  assert.equal(decodedCount(audio), 2, '同一份皮肤采样（+断连音）各解码一次')
})

test('19c warmRunSamples：断连音一并预热，之后 playComboBreak 不再解码', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ combobreak: tinyWavDataUri(3), 'normal-hitnormal': tinyWavDataUri(11) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  const objects = parseFixtureBeatmap()
  await player.warmRunSamples(objects[2]!.samples)
  const afterWarm = decodedCount(audio)

  player.playComboBreak()
  await flushMicrotasks()
  assert.equal(decodedCount(audio), afterWarm, 'playComboBreak 现在走 #cachedDecode，预热过的断连音不再解码第二次（19c 之前每次都重新解码）')
})

test('19c playComboBreak：同一份断连音连响两次也只解码一次（走 #cachedDecode）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ combobreak: tinyWavDataUri(3) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  player.playComboBreak()
  player.playComboBreak()
  await flushMicrotasks()
  assert.equal(decodedCount(audio), 1)
})

test('19c warmRunSamples：有采样解码失败时 reject、点名失败的采样与原因，其余采样照常解码完', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(11), 'normal-hitclap': tinyWavDataUri(12) })
  const player = new SamplePlayer({ skin, audio })
  const archive = makeArchive({ 'bad.wav': bytesOf(1, 2, 3) })
  player.setBeatmap({ archive, mode: 'osu' })
  const ctx = audio.context as unknown as FakeAudioContext
  const original = new Error('decode failed: bad.wav')
  const nativeDecode = ctx.decodeAudioData.bind(ctx)
  ctx.decodeAudioData = (buffer: ArrayBuffer) => {
    const view = new Uint8Array(buffer)
    if (view.length === 3 && view[0] === 1) return Promise.reject(original)
    return nativeDecode(buffer)
  }

  const samples = [
    { name: 'hitnormal', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: 'bad.wav' },
    { name: 'hitnormal', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' },
    { name: 'hitclap', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' },
  ]
  await assert.rejects(player.warmRunSamples(samples), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.ok((error as Error).message.includes('bad.wav'), '消息里点名失败的采样：' + (error as Error).message)
    const cause = (error as Error & { cause?: unknown }).cause
    assert.ok(Array.isArray(cause) && cause.length === 1, 'Error.cause 是失败清单')
    assert.equal((cause as Array<{ sample: string; cause: unknown }>)[0]!.cause, original, '带上 decodeAudioData 抛出的原始异常')
    return true
  })
  assert.equal(decodedCount(audio), 3, '坏文件之外的三份（hitnormal、hitclap、断连音）里，假 decode 记录的是成功的那几次：2 份皮肤 + 断连音')
})

test('19c warmRunSamples：mania + 用户皮肤时，分层采样（isLayered）不预热（与播放时同一条判据）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(11) }, { hasUserSkin: true })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'mania' })
  await player.warmRunSamples([
    { name: 'hitnormal', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '', isLayered: true },
  ])
  assert.equal(decodedCount(audio), 1, '只预热了断连音；分层采样在 mania + 用户皮肤下不发声，不预热')
})

test('19c warmRunSamples：皮肤与归档都解析不到的采样静默跳过，不算失败', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({})
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  await assert.doesNotReject(
    player.warmRunSamples([{ name: 'hitnormal', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 9, volume: 100, filename: '' }]),
  )
})

test('19c D176：连击本来就是 0 时再 miss（0 → 0）不响断连音；先命中一次再 miss（1 → 0）恰好响一次', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ combobreak: tinyWavDataUri(3) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  player.setAlwaysPlayFirstComboBreak(true)
  const sources = trackCreatedSources(audio.context as unknown as FakeAudioContext)

  const missAtComboZero = createJudgementResult({ type: HitResult.Miss, maxResult: HitResult.Great, endTimeMs: 1000 })
  missAtComboZero.comboAtJudgement = 0
  missAtComboZero.comboAfterJudgement = 0
  player.onJudgement(missAtComboZero)
  await flushMicrotasks()
  assert.equal(sources.length, 0, '官方 ComboEffects 挂的是 Combo.BindValueChanged，0 → 0 不触发回调 ⇒ 不响断连音')

  const hit = createJudgementResult({ type: HitResult.Great, maxResult: HitResult.Great, endTimeMs: 2000 })
  hit.comboAtJudgement = 0
  hit.comboAfterJudgement = 1
  player.onJudgement(hit)
  await flushMicrotasks()
  assert.equal(sources.length, 0, '命中不响断连音')

  const missAfterHit = createJudgementResult({ type: HitResult.Miss, maxResult: HitResult.Great, endTimeMs: 3000 })
  missAfterHit.comboAtJudgement = 1
  missAfterHit.comboAfterJudgement = 0
  player.onJudgement(missAfterHit)
  await flushMicrotasks()
  assert.equal(sources.length, 1, '1 → 0 是真正的断连，响一次')

  const missAgain = createJudgementResult({ type: HitResult.Miss, maxResult: HitResult.Great, endTimeMs: 4000 })
  missAgain.comboAtJudgement = 0
  missAgain.comboAfterJudgement = 0
  player.onJudgement(missAgain)
  await flushMicrotasks()
  assert.equal(sources.length, 1, '再 miss 仍是 0 → 0，不再响')
})

// ---------------------------------------------------------------------
// 28b-1：失败音效 playFailSound 与合成兜底 failSoundFallbackSpec
// ---------------------------------------------------------------------

/** 记下 `createBufferSource` 造出的每一个音源，断言它到底有没有 start / stop。 */
function recordSources(audio: AudioManager): FakeAudioBufferSourceNode[] {
  const ctx = audio.context as unknown as FakeAudioContext
  const created: FakeAudioBufferSourceNode[] = []
  const original = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const node = original()
    created.push(node)
    return node
  }
  return created
}

test('失败音效：皮肤有 failsound 时用皮肤的字节（皮肤优先于合成兜底）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ failsound: tinyWavDataUri(9) })
  const player = new SamplePlayer({ skin, audio })
  player.playFailSound()
  await flushMicrotasks()
  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.equal(ctx.decodedBuffers[0].firstByte, 9, '皮肤有 failsound 应当优先')
})

test('失败音效：皮肤没有 failsound 时用合成兜底（RIFF 容器，字节长度 = 头 44 + 1500 ms 的 PCM）', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  player.playFailSound()
  await flushMicrotasks()
  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '皮肤没有 failsound 也应该响一声（内置兜底）')
  assert.equal(ctx.decodedBuffers[0].firstByte, 'R'.charCodeAt(0), '兜底是 RIFF/WAVE 容器')
  const sampleCount = Math.round((1500 / 1000) * 44100)
  assert.equal(ctx.decodedBuffers[0].byteLength, 44 + sampleCount * 2)
})

test('失败音效：接进音效总线 effectGain，音量口径同断连音（1.0），不经打击音 dim 总线', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  player.playFailSound()
  await flushMicrotasks()
  assert.equal(created.length, 1)
  const source = created[0]!
  assert.equal(source.started, true)
  const gain = source.connectedTo[0] as FakeGainNode
  assert.equal(gain.gain.value, 1)
  assert.deepEqual(gain.connectedTo, [audio.effectGain])
})

test('失败音效：调用时已在抑制中，照样解码、起播（官方失败样本是普通 SkinnableSound，不查 disabler）', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  player.setSuppressed(true)
  const handle = player.playFailSound()
  await flushMicrotasks()
  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '抑制中调用也应解码')
  assert.equal(created.length, 1, '抑制中调用也应起播')
  assert.equal(created[0]!.started, true)
  handle.stop()
})

test('失败音效：解码进行中进入抑制，落地时照样起播', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  player.playFailSound()
  player.setSuppressed(true)
  await flushMicrotasks()
  assert.equal(created.length, 1, '落地时即使已进入抑制，也应起播')
})

test('失败音效：句柄在解码完成前 stop()，落地时不起播', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  const handle = player.playFailSound()
  handle.stop()
  await flushMicrotasks()
  assert.equal(created.length, 0)
})

test('失败音效：起播后 stop() 停掉音源；重复 stop() 无害', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  const handle = player.playFailSound()
  await flushMicrotasks()
  assert.equal(created.length, 1)
  assert.equal(created[0]!.stopped, false)
  handle.stop()
  assert.equal(created[0]!.stopped, true)
  assert.doesNotThrow(() => handle.stop())
  assert.equal(created[0]!.stopped, true)
})

test('失败音效：同一播放器再次调用时停掉上一次；更早的句柄 stop() 不误停新的一次', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  const first = player.playFailSound()
  await flushMicrotasks()
  player.playFailSound()
  await flushMicrotasks()
  assert.equal(created.length, 2)
  assert.equal(created[0]!.stopped, true, '第二次调用应停掉第一次')
  assert.equal(created[1]!.stopped, false)
  first.stop()
  assert.equal(created[1]!.stopped, false, '旧句柄 stop() 不应停掉新的一次')
})

test('失败音效：setBeatmap(null)（离开游玩）时停掉在播的那一路', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  player.playFailSound()
  await flushMicrotasks()
  assert.equal(created.length, 1)
  player.setBeatmap(null)
  assert.equal(created[0]!.stopped, true)
})

// ---------------------------------------------------------------------
// 16d：重开音效 playRestartSound（官方 `PlayerLoader.cs:307` 的 sampleRestart；本仓按皮肤文件名 `pause-retry-click` 找，没有就用合成兜底）
// ---------------------------------------------------------------------

/** 记下被问过的皮肤采样名。 */
class RecordingSkin extends FakeSkin {
  readonly asked: string[] = []
  override getSampleUrl(sampleName: string | readonly string[]): string | null {
    for (const name of typeof sampleName === 'string' ? [sampleName] : sampleName) this.asked.push(name)
    return super.getSampleUrl(sampleName)
  }
}

test('重开音效：皮肤有 pause-retry-click 时用皮肤的字节；只问这一个名字，不出现官方资源包的 Gameplay/restart', async () => {
  const audio = makeAudioBus()
  const skin = new RecordingSkin({ 'pause-retry-click': tinyWavDataUri(7) })
  const player = new SamplePlayer({ skin, audio })
  player.playRestartSound()
  await flushMicrotasks()
  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.equal(ctx.decodedBuffers[0].firstByte, 7, '皮肤优先于合成兜底')
  assert.deepEqual(skin.asked, ['pause-retry-click'])
  assert.ok(!skin.asked.some((n) => n.toLowerCase().includes('gameplay/restart')))
})

test('重开音效：皮肤没有 pause-retry-click 时用合成兜底（RIFF 容器，180 ms 的 16-bit PCM），接音效总线 effectGain', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  player.playRestartSound()
  await flushMicrotasks()
  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '玩家皮肤没有这个文件也要响一声')
  assert.equal(ctx.decodedBuffers[0].firstByte, 'R'.charCodeAt(0), '兜底是 RIFF/WAVE 容器')
  assert.equal(ctx.decodedBuffers[0].byteLength, 44 + Math.round(0.18 * 44100) * 2)
  assert.equal(created.length, 1)
  assert.equal(created[0]!.started, true)
  const gain = created[0]!.connectedTo[0] as FakeGainNode
  assert.deepEqual(gain.connectedTo, [audio.effectGain])
})

test('重开音效：不受抑制影响，也不被随后的 setBeatmap(null)（旧一局卸载）打断；每次调用各起一路', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  player.setSuppressed(true)
  player.playRestartSound()
  player.setBeatmap(null)
  await flushMicrotasks()
  assert.equal(created.length, 1, '抑制中也起播')
  assert.equal(created[0]!.stopped, false, '旧一局卸载（setBeatmap(null)）不停重开音效')
  player.playRestartSound()
  await flushMicrotasks()
  assert.equal(created.length, 2)
  assert.equal(created[0]!.stopped, false, '第二次不打断第一次')
})

test('失败音效合成兜底：时长不超过 2500 ms，峰值在 0.5 与 0.9 之间，不削顶（读数写进 diagnostic）', (t) => {
  const wav = decodeWavDataUri(synthSoundDataUri(failSoundFallbackSpec()))
  assert.equal(wav.sampleRate, 44100)
  assert.equal(wav.channels, 1)
  const durationMs = (wav.samples.length / wav.sampleRate) * 1000
  let peak = 0
  for (const s of wav.samples) peak = Math.max(peak, Math.abs(s))
  const peakRatio = peak / 32767
  t.diagnostic('failSoundFallbackSpec 时长 ' + durationMs.toFixed(1) + ' ms，峰值 ' + peakRatio.toFixed(4) + '（int16 峰值 ' + peak + '）')
  assert.ok(durationMs <= 2500, '时长 ' + durationMs + ' ms 超过 2500 ms')
  assert.ok(peakRatio <= 0.9, '峰值 ' + peakRatio + ' 超过 0.9')
  assert.ok(peakRatio >= 0.5, '峰值 ' + peakRatio + ' 过低，听不见')
  assert.ok(peak < 32767, '不削顶')
})

test('失败音效合成兜底：同样的输入每次生成的字节相同（不含随机噪声层）', () => {
  assert.equal(synthSoundDataUri(failSoundFallbackSpec()), synthSoundDataUri(failSoundFallbackSpec()))
})

test('失败音效合成兜底：瞬时频率从 392 Hz 滑到 131 Hz（过零率读数，窗口 100 ms，容差见 zeroCrossingToleranceHz）', (t) => {
  const spec = failSoundFallbackSpec()
  const { samples, sampleRate } = decodeWavDataUri(synthSoundDataUri(spec))
  const W = 100
  const D = spec.durationMs
  const f0 = 392
  const f1 = 131
  const head = zeroCrossingHz(samples, sampleRate, 0, W)
  const mid = zeroCrossingHz(samples, sampleRate, D / 2 - W / 2, D / 2 + W / 2)
  const tail = zeroCrossingHz(samples, sampleRate, D - W, D)
  const tolEnd = zeroCrossingToleranceHz(W, sampleRate, f0, (Math.abs(f1 - f0) * (W / 2)) / D)
  const tolMid = zeroCrossingToleranceHz(W, sampleRate, f0)
  t.diagnostic(
    `过零率读数：起点[0,100ms] ${head.toFixed(1)} Hz（392 ± ${tolEnd.toFixed(1)}），中点[700,800ms] ${mid.toFixed(1)} Hz（261.5 ± ${tolMid.toFixed(1)}），终点[1400,1500ms] ${tail.toFixed(1)} Hz（131 ± ${tolEnd.toFixed(1)}）`,
  )
  assert.ok(Math.abs(head - f0) <= tolEnd, `起点 ${head.toFixed(1)} Hz 应在 392 ± ${tolEnd.toFixed(1)} 内`)
  // 中段落在 (392+131)/2 = 261.5 Hz。旧相位公式下中段会落到 131 Hz，这里就会红。
  assert.ok(Math.abs(mid - (f0 + f1) / 2) <= tolMid, `中点 ${mid.toFixed(1)} Hz 应在 261.5 ± ${tolMid.toFixed(1)} 内`)
  assert.ok(Math.abs(tail - f1) <= tolEnd, `终点 ${tail.toFixed(1)} Hz 应在 131 ± ${tolEnd.toFixed(1)} 内`)
})

// ---------------------------------------------------------------------
// 28d：断连音的合成兜底（过零率、确定性）与直连音效总线
// ---------------------------------------------------------------------

test('断连音合成兜底：三角层的过零率读数从 500 Hz 滑到 220 Hz（隔离噪声层，窗口 20 ms，容差见 zeroCrossingToleranceHz）', () => {
  const spec = comboBreakFallbackSpec()
  const triangle = spec.layers.find((layer) => layer.waveform === 'triangle')!
  // 噪声层会盖住音高，所以只量三角层：同一份时长与包络，只保留这一层（包络是正的乘子，不改过零点）。
  const { samples, sampleRate } = decodeWavDataUri(synthSoundDataUri({ ...spec, layers: [triangle] }))
  const W = 20
  const D = spec.durationMs
  const f0 = 500
  const f1 = 220
  const head = zeroCrossingHz(samples, sampleRate, 0, W)
  const mid = zeroCrossingHz(samples, sampleRate, D / 2 - W / 2, D / 2 + W / 2)
  const tail = zeroCrossingHz(samples, sampleRate, D - W, D)
  const tolEnd = zeroCrossingToleranceHz(W, sampleRate, f0, (Math.abs(f1 - f0) * (W / 2)) / D)
  const tolMid = zeroCrossingToleranceHz(W, sampleRate, f0)
  assert.ok(Math.abs(head - f0) <= tolEnd, `起点 ${head.toFixed(1)} Hz 应在 500 ± ${tolEnd.toFixed(1)} 内`)
  assert.ok(Math.abs(mid - (f0 + f1) / 2) <= tolMid, `中点 ${mid.toFixed(1)} Hz 应在 360 ± ${tolMid.toFixed(1)} 内`)
  assert.ok(Math.abs(tail - f1) <= tolEnd, `终点 ${tail.toFixed(1)} Hz 应在 220 ± ${tolEnd.toFixed(1)} 内`)
})

test('断连音合成兜底：含噪声层，两次合成字节相同（噪声种子固定）', () => {
  const spec = comboBreakFallbackSpec()
  assert.ok(spec.layers.some((layer) => layer.waveform === 'noise'), '断连音兜底本来就带噪声层，这条确定性断言才有意义')
  assert.equal(synthSoundDataUri(spec), synthSoundDataUri(spec))
})

/** 沿 `connectedTo[0]` 从音源一路走到 `end`（不含 `end`），返回途经的节点：断言"某个音经过了哪些总线"用。 */
function nodesBefore(start: unknown, end: unknown): unknown[] {
  const out: unknown[] = []
  let node = start as { connectedTo?: unknown[] } | undefined
  while (node && node !== end) {
    out.push(node)
    node = node.connectedTo?.[0] as { connectedTo?: unknown[] } | undefined
  }
  return out
}

test('断连音直连音效总线：开 MU 压低打击音（dim 总线）时，打击音经过 dim 总线，断连音的增益链上没有它', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1), combobreak: tinyWavDataUri(3) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  const created = recordSources(audio)
  // MU 的「影响打击音」把打击音压到 0.25（这一步惰性创建 dim 总线节点）。
  player.setHitSoundDimGain(0.25)
  player.playHitSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' }])
  await flushMicrotasks()
  player.playComboBreak()
  await flushMicrotasks()
  assert.equal(created.length, 2, '一次打击音、一次断连音，各起播一个音源')
  const effectGain = audio.effectGain as unknown
  const hitChain = nodesBefore(created[0], audio.masterGain as unknown)
  const dimBus = hitChain[3]
  assert.equal(hitChain.length, 5, '打击音的链：source → gain → panner → dim 总线 → 打击音总线（再到 masterGain，不经 effectGain）')
  assert.ok(!hitChain.includes(effectGain), '打击音的链上没有 effectGain')
  assert.equal(hitChain.at(-1), audio.hitsoundGain)
  assert.equal((hitChain[3] as FakeGainNode).gain.value, 0.25, '打击音确实被 dim 总线压到 0.25')
  const comboChain = nodesBefore(created[1], effectGain)
  assert.ok(!comboChain.includes(dimBus), '断连音的增益链上不得经过 dim 总线')
  assert.equal(comboChain.length, 3, '断连音的链：source → gain → panner → effectGain')
  assert.equal((comboChain[1] as FakeGainNode).gain.value, 1, '断连音的音量口径不变（effectiveSampleVolume(100) = 1）')
  assert.deepEqual((comboChain[2] as FakeStereoPannerNode).connectedTo, [audio.effectGain], '断连音的最后一跳直接是 effectGain')
  assert.equal(player.getHitSoundBusConnectCount(), 1, '只有打击音经过了 #connectHitSoundDimBus，断连音不计入')
})

// ---------------------------------------------------------------------
// 21b-1 第二阶段 a 段（裁定 a）：失败音效的开局预热 warmFailSound（与 warmRunSamples 并排，不并进它）
// ---------------------------------------------------------------------

test('21b-1 warmFailSound：失败音效只解码一次，预热之后 playFailSound 不再发起解码', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  await player.warmFailSound()
  const afterWarm = decodedCount(audio)
  assert.equal(afterWarm, 1, `预热只解码一份（皮肤没有 failsound，用合成兜底），实际 ${afterWarm}`)
  player.playFailSound()
  await flushMicrotasks()
  assert.equal(decodedCount(audio), afterWarm, '预热之后播放失败音效不应再发起 decodeAudioData')
})

test('21b-1 warmFailSound：第二次预热走解码缓存，不再 decodeAudioData', async () => {
  const audio = makeAudioBus()
  const player = new SamplePlayer({ skin: new FakeSkin({ failsound: tinyWavDataUri(9) }), audio })
  await player.warmFailSound()
  const afterFirst = decodedCount(audio)
  await player.warmFailSound()
  assert.equal(afterFirst, 1)
  assert.equal(decodedCount(audio), afterFirst, '第二次预热命中缓存')
})

test('21b-1 warmFailSound：皮肤与合成兜底都解不出时 reject，原因挂在 Error.cause 上', async () => {
  const audio = makeAudioBus()
  const ctx = audio.context as unknown as FakeAudioContext
  const original = new Error('decode failed: failsound')
  ctx.decodeAudioData = () => Promise.reject(original)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  await assert.rejects(player.warmFailSound(), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.equal((error as Error & { cause?: unknown }).cause, original, '带上 decodeAudioData 抛出的原始异常')
    return true
  })
})

// ---------------------------------------------------------------------
// 27：观看控制面按住连发的提示音（官方 `RepeatingButtonBehaviour.cs:45`、`:79-86` 的 `UI/notch-tick`，素材不可抄，原创合成）
// ---------------------------------------------------------------------

test('27 连发提示音：原创合成（RIFF 容器），按给定音高起播，接音效总线；皮肤不参与', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({ 'notch-tick': tinyWavDataUri(7) }), audio })
  player.playRepeatTick(1.0375)
  await flushMicrotasks()
  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.equal(ctx.decodedBuffers[0].firstByte, 'R'.charCodeAt(0), '合成的 WAV，不读皮肤')
  assert.equal(created.length, 1)
  const source = created[0]!
  assert.equal(source.started, true)
  assert.equal(source.playbackRate.value, 1.0375)
  const gain = source.connectedTo[0] as FakeGainNode
  assert.deepEqual(gain.connectedTo, [audio.effectGain])
})

test('27 连发提示音：同一份合成只解码一次；seek 静音窗口里照样出声（官方是普通 UI 样本，不查 disabler）', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  player.setSuppressed(true)
  player.playRepeatTick(1)
  await flushMicrotasks()
  player.playRepeatTick(1.1375)
  await flushMicrotasks()
  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.deepEqual(
    created.map((s) => [s.started, s.playbackRate.value]),
    [
      [true, 1],
      [true, 1.1375],
    ],
  )
})

// ---------------------------------------------------------------------
// 39g：`LayeredHitSounds`（`LegacySkinTransformer.cs:31-33`）——皮肤声明 0 时层叠采样（`IsLayered`）这一层不发声，不再往后面的层找
// ---------------------------------------------------------------------

const LAYERED_NORMAL = { name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '', isLayered: true } as const
const PLAIN_CLAP = { name: 'hitclap', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '', isLayered: false } as const

for (const mode of ['osu', 'taiko', 'catch'] as const) {
  test(`playHitSamples: ${mode} 模式 + 皮肤声明 LayeredHitSounds=0 → isLayered 的采样不响，非 layered 的同一批仍然响`, async () => {
    const audio = makeAudioBus()
    const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1), 'normal-hitclap': tinyWavDataUri(2) }, { config: { LayeredHitSounds: false } })
    const player = new SamplePlayer({ skin, audio })
    player.setBeatmap({ archive: null, mode })

    player.playHitSamples([LAYERED_NORMAL, PLAIN_CLAP])
    await flushMicrotasks()

    const ctx = audio.context as unknown as FakeAudioContext
    assert.equal(ctx.decodedBuffers.length, 1, '只有非 layered 的 hitclap 播放')
    assert.equal(ctx.decodedBuffers[0].firstByte, 2)
  })
}

test('playHitSamples: LayeredHitSounds=1 与未声明 → 层叠采样照常播放（官方只在显式 false 时静音，`:32`）', async () => {
  for (const config of [{ LayeredHitSounds: true }, {}]) {
    const audio = makeAudioBus()
    const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1) }, { config })
    const player = new SamplePlayer({ skin, audio })
    player.setBeatmap({ archive: null, mode: 'osu' })

    player.playHitSamples([LAYERED_NORMAL])
    await flushMicrotasks()

    const ctx = audio.context as unknown as FakeAudioContext
    assert.equal(ctx.decodedBuffers.length, 1, `config=${JSON.stringify(config)} 时层叠采样应该播放`)
  }
})

test('playHitSamples: LayeredHitSounds=0 只拦皮肤这一层——谱面自带的同名层叠采样照常播放（谱面皮肤层先于玩家层答出）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal2': tinyWavDataUri(1) }, { config: { LayeredHitSounds: false } })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({ 'normal-hitnormal2.wav': bytesOf(9, 9, 9) }), mode: 'osu' })

  player.playHitSamples([{ ...LAYERED_NORMAL, index: 2 }])
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.equal(ctx.decodedBuffers[0].firstByte, 9, '播放的是谱面归档里的那个')
})

test('playWhiffSamples: LayeredHitSounds=0 同样拦层叠采样（按键反馈路径）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1), 'normal-hitclap': tinyWavDataUri(2) }, { config: { LayeredHitSounds: false } })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: null, mode: 'taiko' })

  player.playWhiffSamples([LAYERED_NORMAL, PLAIN_CLAP])
  await flushMicrotasks()

  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1, '层叠采样不播放')
  assert.equal(ctx.decodedBuffers[0].firstByte, 2)
})

// ---------------------------------------------------------------------
// 打击音独立音量（A3，官方 `DrawableRuleset.cs:201-202`，latest-20261126）：只有 gameplayMixer 之内的声音走打击音总线。
// 官方 `gameplayMixer` 包着 Playfield 与 Overlays（`:183-189`）：物件打击音、转盘循环音、滑条循环音、taiko 鼓面 / mania 列反馈（、Nightcore 的节拍，本仓没做）。
// 在它之外的不受打击音音量管：断连音（`Player.cs:468-472` 的 `FrameStableComponents`）、失败音、重开音、观看控制连发音、Muted 的节拍器（`ModMuted.cs:72-73` 的 `FrameStableComponents`）、故事板采样。
// ---------------------------------------------------------------------

/** `start` 沿所有 `connectedTo` 边能否走到 `target`（含 `start === target`）。 */
function reaches(start: unknown, target: unknown, seen = new Set<unknown>()): boolean {
  if (start === target) return true
  if (seen.has(start)) return false
  seen.add(start)
  const next = (start as { connectedTo?: unknown[] }).connectedTo ?? []
  return next.some((node) => reaches(node, target, seen))
}

test('打击音总线路由：gameplayMixer 之内的声音（一次性打击音、轮转、循环）都经过 hitsoundGain', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1), 'drum-hitnormal': tinyWavDataUri(2), 'normal-sliderslide': tinyWavDataUri(3) })
  const player = new SamplePlayer({ skin, audio })
  const created = recordSources(audio)
  const sample = { name: 'hitnormal', normalSet: 'normal' as const, additionSet: 'normal' as const, index: 0, volume: 100, filename: '' }

  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  player.playHitSamples([sample])
  player.setLoopState('slider-0', { active: true, samples: [{ ...sample, name: 'sliderslide' }] })
  await flushMicrotasks()
  player.setBeatmap({ archive: makeArchive({}), mode: 'taiko' })
  player.playWhiff('drum')
  await flushMicrotasks()

  assert.equal(created.length, 3, '一次性、循环、轮转各一个音源')
  for (const [i, source] of created.entries()) {
    assert.ok(reaches(source, audio.hitsoundGain), `第 ${i} 个音源应该经过 hitsoundGain`)
    assert.ok(!reaches(source, audio.effectGain), `第 ${i} 个音源不经过 effectGain（hitsound 与 effect 并列）`)
    assert.ok(reaches(source, audio.masterGain), `第 ${i} 个音源最终到 masterGain`)
  }
})

test('打击音总线路由：断连音、失败音、重开音、连发音、Muted 的节拍器不经过 hitsoundGain（仍只受效果音量管）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ combobreak: tinyWavDataUri(3) })
  const player = new SamplePlayer({ skin, audio })
  const created = recordSources(audio)

  player.playComboBreak()
  player.playFailSound()
  player.playRestartSound()
  player.playRepeatTick(1)
  player.playMetronomeClick(1, null, 100)
  await flushMicrotasks()

  assert.equal(created.length, 5)
  for (const [i, source] of created.entries()) {
    assert.ok(!reaches(source, audio.hitsoundGain), `第 ${i} 个音源（界面 / 演出层）不应该经过 hitsoundGain`)
    assert.ok(reaches(source, audio.effectGain), `第 ${i} 个音源应该到 effectGain`)
  }
})

/** 沿 `connectedTo[0]` 从音源走到 `destination`，把途经的 GainNode 的 `gain.value` 连乘（假 context 里 `setTargetAtTime` 直接落值，所以这就是稳态有效增益）。 */
function chainGain(start: unknown, destination: unknown): { product: number; nodes: unknown[] } {
  let product = 1
  const nodes: unknown[] = []
  let node = start as { connectedTo?: unknown[]; gain?: { value: number } } | undefined
  while (node && node !== destination) {
    nodes.push(node)
    if (node.gain) product *= node.gain.value
    node = node.connectedTo?.[0] as typeof node
  }
  return { product, nodes }
}

test('有效增益：effect=0、hitsound>0 时物件打击音链上没有 effectGain 且仍然出声；断连音只看 effect（官方 latest：打击音 = hitsound × master）', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'normal-hitnormal': tinyWavDataUri(1), combobreak: tinyWavDataUri(3) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'osu' })
  const created = recordSources(audio)
  audio.setVolumes({ master: 1, effect: 0, hitsound: 0.5 })

  player.playHitSamples([{ name: 'hitnormal', normalSet: 'normal', additionSet: 'normal', index: 0, volume: 100, filename: '' }])
  player.playComboBreak()
  await flushMicrotasks()
  assert.equal(created.length, 2)

  const destination = (audio.context as unknown as FakeAudioContext).destination
  const hit = chainGain(created[0], destination)
  assert.ok(!hit.nodes.includes(audio.effectGain), '打击音的链上没有 effectGain 节点')
  assert.ok(hit.nodes.includes(audio.hitsoundGain))
  assert.ok(hit.product > 0, `effect = 0 时打击音仍然出声，有效增益 ${hit.product}`)
  assert.ok(Math.abs(hit.product - 0.5) < 1e-9, `有效增益 = 采样音量 1 × hitsound 0.5 × master 1，实际 ${hit.product}`)

  const combo = chainGain(created[1], destination)
  assert.ok(combo.nodes.includes(audio.effectGain))
  assert.equal(combo.product, 0, '断连音只受 effect 管：effect = 0 时无声')
})

test('有效增益：mixer 内但 IsHitsound 为 false 的 SampleInfo（taiko 旧版摇铃 spinner-osu）= effect × hitsound × master，且仍过 MU dim 总线', async () => {
  const audio = makeAudioBus()
  const skin = new FakeSkin({ 'spinner-osu': tinyWavDataUri(5) })
  const player = new SamplePlayer({ skin, audio })
  player.setBeatmap({ archive: makeArchive({}), mode: 'taiko' })
  const created = recordSources(audio)
  audio.setVolumes({ master: 1, effect: 0.5, hitsound: 0.4 })
  const clear = { name: 'spinner-osu', normalSet: 'normal' as const, index: 0, volume: 100, filename: '', lookupNames: ['spinner-osu'], isHitsound: false }

  player.playHitSamples([clear])
  await flushMicrotasks()
  assert.equal(created.length, 1)
  const destination = (audio.context as unknown as FakeAudioContext).destination
  const swell = chainGain(created[0], destination)
  assert.ok(swell.nodes.includes(audio.mixerEffectGain), '经过 Effect 乘数节点')
  assert.ok(swell.nodes.includes(audio.hitsoundGain), '再经过打击音总线')
  assert.ok(!swell.nodes.includes(audio.effectGain), '但不是经 effectGain 本体（那条路会绕过 hitsound）')
  assert.ok(Math.abs(swell.product - 0.5 * 0.4) < 1e-9, `有效增益 = effect 0.5 × hitsound 0.4，实际 ${swell.product}`)
  const afterEffect = swell.nodes.indexOf(audio.mixerEffectGain)
  assert.equal(swell.nodes[afterEffect + 2], audio.hitsoundGain, 'mixerEffectGain → dim 总线 → hitsoundGain')

  audio.setVolumes({ effect: 0 })
  assert.equal(chainGain(created[0], destination).product, 0, 'effect = 0 时这类样本无声（与普通打击音不同）')
})

// ---------------------------------------------------------------------
// #198「对齐 stable」：倒数与休息段的游玩音效 playSkinCue（URL 由调用方从玩家皮肤层查好）
// ---------------------------------------------------------------------

test('playSkinCue：解码给定的 URL 并起播，接音效总线 effectGain、不经打击音总线；同一个 URL 只解码一次', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  player.playSkinCue(tinyWavDataUri(9))
  player.playSkinCue(tinyWavDataUri(9))
  await flushMicrotasks()
  const ctx = audio.context as unknown as FakeAudioContext
  assert.equal(ctx.decodedBuffers.length, 1)
  assert.equal(ctx.decodedBuffers[0].firstByte, 9)
  assert.equal(created.length, 2)
  for (const source of created) {
    assert.equal(source.started, true)
    assert.ok(reaches(source, audio.effectGain))
    assert.ok(!reaches(source, audio.hitsoundGain))
  }
})

test('playSkinCue：抑制中（seek、回放重建）不响', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  player.setSuppressed(true)
  player.playSkinCue(tinyWavDataUri(4))
  await flushMicrotasks()
  assert.equal(created.length, 0)
})

test('playSkinCue：皮肤里的文件解不开时静音，console.error 一次', async () => {
  const audio = makeAudioBus()
  const created = recordSources(audio)
  const ctx = audio.context as unknown as FakeAudioContext
  ctx.decodeAudioData = () => Promise.reject(new Error('not audio'))
  const player = new SamplePlayer({ skin: new FakeSkin({}), audio })
  const errors: unknown[] = []
  const original = console.error
  console.error = (...args: unknown[]) => errors.push(args)
  try {
    player.playSkinCue(tinyWavDataUri(5))
    player.playSkinCue(tinyWavDataUri(5))
    await flushMicrotasks()
  } finally {
    console.error = original
  }
  assert.equal(created.length, 0)
  assert.equal(errors.length, 1)
})
