// jukebox.ts：洗牌/换曲纯函数的详尽测试 + `JukeboxPlayer` 状态机的机制正确性测试（注入假
// `JukeboxAudioHost`，不碰真实 Web Audio；`audioManager` 单例访问到的 `AudioContext` 用与
// `src/audio/AudioManager.test.mts` 同款的假实现打底，避免 node 环境没有真实 `AudioContext` 报错）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildShuffleOrder, sequentialOrder, stepOrderPosition, JukeboxPlayer, CARRIED_TRACK_CROSSFADE_MS, type JukeboxTrack, type JukeboxLoadedTrack, type JukeboxAudioHost } from './jukebox.ts'
import { TIMING_DEFAULT, type ControlPointInfo } from '../beatmap/controlPoints.ts'
import { previewStartMs } from '../screens/songSelectPreview.ts'
import { jukeboxLibraryQueue } from '../screens/songSelectCarousel.ts'
import type { SongSelectRow } from '../screens/songSelectFilter.ts'
import { audioManager } from '../audio/AudioManager.ts'
import { ResultsTrack, type ResultsTrackClock } from '../screens/results/resultsTrack.ts'
import { wireResultsTrack } from '../screens/results/resultsTrackWiring.ts'

// 假 `ControlPointInfo`——测试只关心 `JukeboxTrack.controlPoints` 这个字段存在且能原样传递给
// `beatSyncSource()`，不关心真实的计时点查找逻辑（那是 `beatSync.test.mts` 的职责）。
const fakeControlPoints = { timingPointAt: () => TIMING_DEFAULT, effectPointAt: () => ({ kind: 'effect', time: 0, kiaiMode: false, scrollSpeed: 1 }) } as unknown as ControlPointInfo

// --- 假 AudioContext（与 AudioManager.test.mts 同款，供 audioManager 单例的懒 #ensure() 使用）---
class FakeAudioParam {
  value = 1
  /** 28b-2：duck 的曲线（`setValueCurveAtTime`）记下来。 */
  curve: Float32Array | null = null
  curveDuration: number | null = null
  setValueAtTime(v: number): void {
    this.value = v
  }
  setTargetAtTime(v: number): void {
    this.value = v
  }
  setValueCurveAtTime(curve: Float32Array, _start: number, duration: number): void {
    this.curve = curve
    this.curveDuration = duration
    this.value = curve[curve.length - 1]!
  }
  cancelScheduledValues(): void {}
}
class FakeGainNode {
  gain = new FakeAudioParam()
  connect(): void {}
  disconnect(): void {}
}
/** 28b-2：duck 的低通（`createBiquadFilter`）。 */
class FakeBiquadNode {
  type = ''
  frequency = new FakeAudioParam()
  Q = new FakeAudioParam()
  connect(): void {}
  disconnect(): void {}
}
// 05b 号票：`jukebox.getAnalyser()` 用的假 `AnalyserNode`——本文件不测真实频谱数据（那是
// `logoVisualiser.test.mts` 的职责，纯函数、不碰 Web Audio），这里只验证"惰性创建、跨调用复用
// 同一个实例"这条契约本身。
class FakeAnalyserNode {
  fftSize = 2048 // 真实 AnalyserNode 的默认值——用来验证 jukebox.ts 是否显式改写过它。
  connect(): void {}
  disconnect(): void {}
  getByteFrequencyData(): void {}
  getFloatTimeDomainData(): void {}
}
// 侧翼闪光：`jukebox.getLeftAnalyser()/getRightAnalyser()` 用的假 `ChannelSplitterNode`——这里只
// 验证"左右两条支线各自惰性创建、跨调用复用、且不是同一个分析器"这条契约本身，真实频谱数据不在
// 本文件测。
class FakeChannelSplitterNode {
  connect(): void {}
  disconnect(): void {}
}
class FakeAudioContext {
  state: 'suspended' | 'running' = 'running'
  currentTime = 0
  destination = {}
  createGain(): FakeGainNode {
    return new FakeGainNode()
  }
  createBiquadFilter(): FakeBiquadNode {
    return new FakeBiquadNode()
  }
  createAnalyser(): FakeAnalyserNode {
    return new FakeAnalyserNode()
  }
  createChannelSplitter(_count: number): FakeChannelSplitterNode {
    return new FakeChannelSplitterNode()
  }
  resume(): Promise<void> {
    this.state = 'running'
    return Promise.resolve()
  }
}
;(globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext

// --- 假播放元素/host ---
class FakeElement {
  loop = false
  currentTime = 0
  /** 49e：`HTMLMediaElement.playbackRate` / `preservesPitch` 的缺省（1 倍、变速不变调）。 */
  playbackRate = 1
  preservesPitch = true
  /** 132：`HTMLMediaElement.duration`（秒），元数据未到时是 NaN。 */
  duration = Number.NaN
  playCalls = 0
  pauseCalls = 0
  /** #73：最近一次 `play()` / `pause()` 之后的状态（`HTMLMediaElement.paused`）。 */
  paused = true
  /** 38c：元素当前的 `src`——`createElement(url)` 时设为 url，`removeAttribute('src')` 清空。撤销 URL 的
   *  那一刻读它，判断「撤销时还有没有元素仍持有这个 URL」。 */
  src: string | null
  removeSrcCalls = 0
  loadCalls = 0
  /** 38c：与假宿主共用的调用日志（按发生顺序），用来断言「撤销 URL 排在释放两步之后」。 */
  readonly #log: string[]
  constructor(src: string, log: string[]) {
    this.src = src
    this.#log = log
  }
  /** 修复轮 5 item 3（核实第 4 轮二·3）测试专用：下一次 `play()` 调用要不要用给定错误 reject，
   *  而不是照常 resolve——单次生效，用完自动清空，不影响后续调用。 */
  nextPlayError: Error | null = null
  /** 38e 测试专用：下一次 `play()` 要等这个 promise 兑现才返回——模拟「play() 已发出、还没兑现」的挂起期。单次生效。 */
  playGate: Promise<void> | null = null
  #endedListeners: Array<() => void> = []
  async play(): Promise<void> {
    this.playCalls++
    this.paused = false
    if (this.playGate) {
      const gate = this.playGate
      this.playGate = null
      await gate
    }
    if (this.nextPlayError) {
      const err = this.nextPlayError
      this.nextPlayError = null
      throw err
    }
  }
  pause(): void {
    this.pauseCalls++
    this.paused = true
    this.#log.push('pause')
  }
  /** 38c：释放步骤的第二步——摘掉 `src`。 */
  removeAttribute(name: 'src'): void {
    this.src = null
    this.removeSrcCalls++
    this.#log.push(`removeAttribute:${name}`)
  }
  /** 38c：释放步骤的第三步——`load()` 中止仍在进行的取流、把元素复位。 */
  load(): void {
    this.loadCalls++
    this.#log.push('load')
  }
  addEventListener(type: 'ended', listener: () => void): void {
    if (type === 'ended') this.#endedListeners.push(listener)
  }
  /** 测试专用：模拟原生 `ended` 事件触发——`JukeboxAudioHost` 接口本身没有这个方法。 */
  fireEnded(): void {
    for (const listener of this.#endedListeners) listener()
  }
}

function makeFakeHost(): JukeboxAudioHost & {
  elements: FakeElement[]
  revoked: string[]
  /** 38c：按发生顺序记录 pause / removeAttribute:src / load / create / revoke。 */
  log: string[]
  /** 38c：每次撤销 URL 那一刻，仍把它当 src 持有的元素个数（释放正确时恒为 0）。 */
  srcHoldersAtRevoke: number[]
} {
  const elements: FakeElement[] = []
  const revoked: string[] = []
  const log: string[] = []
  const srcHoldersAtRevoke: number[] = []
  let urlSeq = 0
  return {
    elements,
    revoked,
    log,
    srcHoldersAtRevoke,
    createElement: (url: string) => {
      const el = new FakeElement(url, log)
      elements.push(el)
      log.push('create')
      return el
    },
    createObjectUrl: (bytes: Uint8Array) => `blob:fake/${bytes.length}-${urlSeq++}`,
    revokeObjectUrl: (url: string) => {
      srcHoldersAtRevoke.push(elements.filter((e) => e.src === url).length)
      revoked.push(url)
      log.push(`revoke:${url}`)
    },
  }
}

function track(id: string, previewTime = 0, lengthMs = 10000): JukeboxTrack {
  return {
    id,
    title: `曲目 ${id}`,
    load: () => Promise.resolve({ audioBytes: new Uint8Array([1, 2, 3]), controlPoints: fakeControlPoints }),
    previewTime,
    lengthMs,
  }
}

async function flush(): Promise<void> {
  // 让 play() 内部的微任务链（resume().then/play()）跑完。
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

// -------------------------------------------------------------------------------------------
// 纯函数
// -------------------------------------------------------------------------------------------

test('buildShuffleOrder：产出的是 [0,length) 的一个排列（每个下标恰好一次）', () => {
  const order = buildShuffleOrder(20, Math.random)
  assert.equal(order.length, 20)
  assert.deepEqual([...order].sort((a, b) => a - b), sequentialOrder(20))
})

test('buildShuffleOrder：注入固定 rng 时结果确定可复现', () => {
  const seq = [0.9, 0.1, 0.5, 0.0]
  let i = 0
  const rng = () => seq[i++ % seq.length]!
  const a = buildShuffleOrder(5, rng)
  i = 0
  const b = buildShuffleOrder(5, rng)
  assert.deepEqual(a, b)
})

test('sequentialOrder：恒等排列', () => {
  assert.deepEqual(sequentialOrder(4), [0, 1, 2, 3])
})

test('stepOrderPosition：空队列返回 -1', () => {
  assert.equal(stepOrderPosition(0, -1, 1), -1)
})

test('stepOrderPosition：无当前曲目时前进/后退都落到位置 0', () => {
  assert.equal(stepOrderPosition(3, -1, 1), 0)
  assert.equal(stepOrderPosition(3, -1, -1), 0)
})

test('stepOrderPosition：前进到末尾后回绕到 0', () => {
  assert.equal(stepOrderPosition(3, 2, 1), 0)
  assert.equal(stepOrderPosition(3, 0, 1), 1)
})

test('stepOrderPosition：从 0 后退回绕到末尾', () => {
  assert.equal(stepOrderPosition(3, 0, -1), 2)
  assert.equal(stepOrderPosition(3, 2, -1), 1)
})

test('stepOrderPosition：从任意起点连续走满 length 步，恰好覆盖每个位置一次（排列本身的性质，' +
  '不需要与数组下标 0 对齐——这是修掉"按数组边界洗牌"那个 bug 的核心断言）', () => {
  const length = 8
  for (let start = 0; start < length; start++) {
    const visited = new Set<number>()
    let pos = start
    visited.add(pos)
    for (let i = 0; i < length - 1; i++) {
      pos = stepOrderPosition(length, pos, 1)
      visited.add(pos)
    }
    assert.equal(visited.size, length, `从起点 ${start} 走满 length 步应覆盖全部 ${length} 个位置`)
  }
})

// -------------------------------------------------------------------------------------------
// JukeboxPlayer 状态机
// -------------------------------------------------------------------------------------------

test('setQueue + play：currentIndex 与 playing 正确反映播放中的曲目', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.play('b')
  await flush()

  const snapshot = jb.getSnapshot()
  assert.equal(snapshot.currentIndex, 1)
  assert.equal(snapshot.playing, true)
  assert.equal(jb.currentTrack?.id, 'b')
  assert.equal(host.elements.at(-1)?.playCalls, 1)
})

test('ensurePlaying(id)：选歌页轮播选行初始定位到 previewStartMs 换算出的预览起点，不是曲目开头 0', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setSongSelectActive(true) // #91：预览起点 / 回预览循环只属于选歌页
  jb.setQueue([{ ...track('a'), previewTime: 40000, lengthMs: 120000 }])
  jb.ensurePlaying('a')
  await flush()

  const expectedSeconds = previewStartMs(40000, 120000) / 1000
  assert.equal(host.elements.at(-1)?.currentTime, expectedSeconds)
})

test('play：播放到末尾（ended）时循环回预览起点重新播放，不是原生 loop 那样跳回 0——' +
  '对应官方 PrepareTrackForPreview 的 Track.RestartPoint 语义', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setSongSelectActive(true) // #91：预览起点 / 回预览循环只属于选歌页
  jb.setQueue([{ ...track('a'), previewTime: 40000, lengthMs: 120000 }])
  jb.play('a')
  await flush()

  const element = host.elements.at(-1)!
  const expectedSeconds = previewStartMs(40000, 120000) / 1000
  element.currentTime = 119.9 // 模拟播到接近末尾
  assert.equal(element.playCalls, 1)

  element.fireEnded()
  await flush()

  assert.equal(element.currentTime, expectedSeconds, '循环回的是预览起点，不是 0')
  assert.equal(element.playCalls, 2, '循环时重新调用了 play()')
})

// 修复轮 5 item 3（核实第 4 轮二·3，既有缺陷）：并发/高负载下 pause() 可能恰好在 ended 重播的
// play() 还没完成时被调用，浏览器按 HTMLMediaElement 规范用 AbortError 拒绝——这是循环重播与
// 外部暂停两条路径正常交叉时会发生的中途取消，不是真播放失败，不该产生未处理 rejection 或被
// 当成错误暴露。见 #startTrack() 里 ended 监听器头注释。
test('play：ended 后重播的 play() 被 AbortError 中断（pause()/新一轮切歌导致的正常打断）——静默吞掉，不调用 console.error', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setSongSelectActive(true) // #91：ended 重播（回预览起点）只属于选歌页
  jb.setQueue([{ ...track('a'), previewTime: 40000, lengthMs: 120000 }])
  jb.play('a')
  await flush()

  const element = host.elements.at(-1)!
  const originalConsoleError = console.error
  const consoleErrorCalls: unknown[][] = []
  console.error = (...args: unknown[]) => {
    consoleErrorCalls.push(args)
  }
  try {
    element.nextPlayError = new DOMException('The play() request was interrupted by a call to pause()', 'AbortError')
    element.fireEnded()
    await flush()
  } finally {
    console.error = originalConsoleError
  }

  assert.equal(consoleErrorCalls.length, 0, 'AbortError 是预期内的中途取消，不该被当成错误暴露')
})

test('play：ended 后重播的 play() 因非 AbortError 原因失败——必须暴露成 console.error，不能被悄悄吞掉', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setSongSelectActive(true) // #91：预览起点 / 回预览循环只属于选歌页
  jb.setQueue([{ ...track('a'), previewTime: 40000, lengthMs: 120000 }])
  jb.play('a')
  await flush()

  const element = host.elements.at(-1)!
  const originalConsoleError = console.error
  const consoleErrorCalls: unknown[][] = []
  console.error = (...args: unknown[]) => {
    consoleErrorCalls.push(args)
  }
  try {
    element.nextPlayError = new Error('decode failed')
    element.fireEnded()
    await flush()
  } finally {
    console.error = originalConsoleError
  }

  assert.equal(consoleErrorCalls.length, 1, '非 AbortError 的失败必须暴露，不许被 catch 悄悄吃掉')
  assert.equal((consoleErrorCalls[0]?.[1] as Error | undefined)?.message, 'decode failed')
})

test('play：播放不存在的 id 是空操作', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('does-not-exist')
  await flush()
  assert.equal(jb.getSnapshot().currentIndex, -1)
  assert.equal(host.elements.length, 0)
})

test('next()/prev()：顺序模式下按队列顺序前进/后退并回绕', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.toggleShuffle() // 默认已经是洗牌模式（官方 Shuffle=true），这条用例要测的是顺序模式，显式关掉。
  jb.play('a')
  await flush()

  jb.next()
  await flush()
  assert.equal(jb.currentTrack?.id, 'b')

  jb.next()
  await flush()
  assert.equal(jb.currentTrack?.id, 'c')

  jb.next() // 回绕
  await flush()
  assert.equal(jb.currentTrack?.id, 'a')

  jb.prev() // 回绕的反方向
  await flush()
  assert.equal(jb.currentTrack?.id, 'c')
})

test('默认就是洗牌模式（官方 MusicController.Shuffle 默认 true）：next() 走到的是 order 里的下一个，覆盖整个队列不重复', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const tracks = Array.from({ length: 8 }, (_, i) => track(String(i)))
  jb.setQueue(tracks)
  assert.equal(jb.getSnapshot().shuffled, true, '构造出的实例应当默认已经是洗牌模式')
  // 故意不从 tracks[0] 开始——`play()` 定位到的 order 内位置几乎总不是 0，这正是曾经的
  // "按数组下标边界洗牌" bug 只有从非零起点开始才会暴露出来的那个场景。
  jb.play(tracks[3]!.id)
  await flush()

  const seen = new Set<string>()
  seen.add(jb.currentTrack!.id)
  for (let i = 0; i < tracks.length - 1; i++) {
    jb.next()
    await flush()
    seen.add(jb.currentTrack!.id)
  }
  assert.equal(seen.size, tracks.length, '一轮内应当覆盖所有曲目且不重复')
})

test('核实方证伪 #6：洗牌模式下连续跨越多轮 next()（不重新调用 play()），任意相邻两次播放的曲目' +
  '都不相同——旧实现会在轮次边界重洗时，小概率把刚播完的那首排到新一轮的开头，造成"紧接着重播' +
  '同一首"。这里故意持续调 next() 而不是每轮重新 play()，因为重新 play() 会人为清零 #roundSteps，' +
  '把 reshuffle 分支绕开、永远撞不见这个 bug（上一轮的测试正是这样"绕开"过去的）。', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const tracks = Array.from({ length: 3 }, (_, i) => track(String(i)))
  jb.setQueue(tracks)
  jb.play(tracks[0]!.id)

  let previousId = jb.currentTrack!.id
  // 3 首曲目、300 次 next() 意味着跨越约 150 次轮次边界重洗——足够在旧实现下大概率至少撞见一次
  // 相邻重复（核实方原始报告：300 次里出现过 40 次）。修复后这必须是**数学上**恒真，不是概率性
  // 侥幸通过，所以不需要固定 rng 种子，用真实 `Math.random`（构造函数默认）反复验证同一个不变量。
  for (let i = 0; i < 300; i++) {
    jb.next()
    const currentId = jb.currentTrack!.id
    assert.notEqual(currentId, previousId, `第 ${i} 次 next() 后不应该紧接着重播上一首（${previousId}）`)
    previousId = currentId
  }
})


test('pause()/resume()：暂停后 playing=false 且保留 currentTrack，resume 恢复 playing=true', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await flush()

  jb.pause()
  assert.equal(jb.getSnapshot().playing, false)
  assert.equal(jb.currentTrack?.id, 'a', 'pause 不清空 currentTrack')
  assert.equal(host.elements.at(-1)?.pauseCalls, 1)

  jb.resume()
  await flush()
  assert.equal(jb.getSnapshot().playing, true)
})

test('stop()：清空 currentTrack 与 playing（对应"进入实况游玩时点唱机让位"）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await flush()

  jb.stop()
  assert.equal(jb.getSnapshot().playing, false)
  assert.equal(jb.getSnapshot().currentIndex, -1)
  assert.equal(jb.currentTrack, null)
})

test('subscribe：每次状态变更都收到通知；取消订阅后不再收到', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])

  const events: boolean[] = []
  const unsub = jb.subscribe((s) => events.push(s.playing))

  jb.play('a')
  await flush()
  assert.ok(events.length >= 1)

  unsub()
  const countBefore = events.length
  jb.pause()
  assert.equal(events.length, countBefore, '取消订阅后不应该再收到通知')
})

test('setQueue 替换队列后，已在播放的曲目若仍在新队列里，currentIndex 跟着重新定位', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.play('b')
  await flush()

  jb.setQueue([track('x'), track('a'), track('b')])
  assert.equal(jb.getSnapshot().currentIndex, 2, 'b 现在排在新队列的第 2 位')
  assert.equal(jb.currentTrack?.id, 'b')
})

test('beatSyncSource：没有当前曲目时为 null（退回静息心跳）；有曲目时带上 controlPoints 与 currentTimeMs', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  assert.equal(jb.beatSyncSource(), null, '还没 play() 过时没有当前曲目')

  jb.setQueue([track('a')])
  jb.play('a')
  await flush()

  host.elements.at(-1)!.currentTime = 1.5 // 秒
  const source = jb.beatSyncSource()
  assert.notEqual(source, null)
  assert.equal(source!.controlPoints, fakeControlPoints)
  assert.equal(source!.trackTimeMs, 1500, 'currentTimeMs() 把 HTMLAudioElement.currentTime 的秒换算成毫秒')

  jb.stop()
  assert.equal(jb.beatSyncSource(), null, 'stop() 之后重新退回 null')
})

test('核实方证伪 #4：pause() 之后 beatSyncSource() 必须变回 null（官方 BeatSyncedContainer.cs:95 ' +
  '`IsBeatSyncedWithTrack = BeatSyncSource.Clock.IsRunning`——时钟不走时退回静息心跳，不是' +
  '"只要还有 currentTrack 就继续当作在播"）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await flush()
  assert.notEqual(jb.beatSyncSource(), null, '播放中应该有节拍源')

  jb.pause()
  assert.equal(jb.currentTrack?.id, 'a', 'pause() 不清空 currentTrack——这正是旧 bug 的诱因')
  assert.equal(jb.beatSyncSource(), null, 'pause() 之后必须退回静息心跳，不能因为 currentTrack 还在就继续当作活跃')

  jb.resume()
  await flush()
  assert.notEqual(jb.beatSyncSource(), null, 'resume() 之后重新恢复节拍源')
})

test('load() 失败时静默降级（不抛、不产生播放元素），与本文件"预览失败不是用户可见错误"的一贯降级一致', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const failing: JukeboxTrack = {
    id: 'bad',
    title: '坏曲目',
    load: () => Promise.reject(new Error('归档已被逐出内存')),
    previewTime: 0,
    lengthMs: 1000,
  }
  jb.setQueue([failing])
  jb.play('bad')
  await flush()

  assert.equal(host.elements.length, 0, '加载失败不应该创建播放元素')
  assert.equal(jb.getSnapshot().playing, false)
  assert.equal(jb.beatSyncSource(), null, '加载失败不应该产生一个"看起来在播"的节拍源')
})

test('核实方证伪 #6：prev() 在播放超过 restart_cutoff_point（5000ms）后重播当前曲目，而不是跳到上一首' +
  '（官方 MusicController.cs 的 restart_cutoff_point = 5000）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.play('a')
  await flush()
  jb.next() // 当前曲目变成某个非 a 的曲目（洗牌默认开启，具体是谁不重要）
  await flush()
  const midTrackId = jb.currentTrack!.id

  const el = host.elements.at(-1)!
  // previewTime=0/lengthMs=10000 → previewStartMs = max(0, 0.4*10000-30)/1000 ≈ 3.97s；
  // 直接把 currentTime（曲目自身时间轴上的绝对位置）推到起点 + 6 秒 ≈ 9.97s。
  el.currentTime = el.currentTime + 6
  jb.prev()
  assert.equal(jb.currentTrack!.id, midTrackId, '播放超过 5 秒后 prev() 应该重播当前曲目，不是切歌')
  // 官方 `SeekTo(0)` 是字面 0，不是预览起点——核实方证伪第二轮 #9。
  assert.equal(el.currentTime, 0, '重播应该 seek 回曲目字面 0 秒，不是预览起点')
})

test('prev() 的 5 秒阈值（有意偏离官方（产品裁定））：比的是本次起播后已播的时长，不是曲目上的绝对位置。' +
  '官方 `CurrentTrack.CurrentTime` 是绝对位置（`MusicController.cs:242-252`），选歌页从预览点（previewTime 很大）起播时刚起播就 ≥ 5 s，' +
  '上一首永远只是重播当前；这里刚起播（已播 0 秒）就应该真的切到上一首。（原第二轮 #9 的断言方向相反，由本条取代；基准为 0 的屏幕与官方逐值相同，见下一条与文件末尾的用例。）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setSongSelectActive(true) // #91：预览起点 / 回预览循环只属于选歌页
  // previewTime=60000/lengthMs=120000 → previewStartMs ≈ 59.97s，绝对位置一开始就远超 5000ms。
  jb.setQueue([track('a', 60000, 120000), track('b', 60000, 120000), track('c', 60000, 120000)])
  jb.ensurePlaying('a')
  await flush()
  const startedTrackId = jb.currentTrack!.id
  assert.ok(host.elements.at(-1)!.currentTime > 5, '前提：绝对位置已经 > 5 s')

  jb.prev()
  await flush()
  assert.notEqual(jb.currentTrack!.id, startedTrackId, '本次起播不到 5 秒：prev() 真的切到上一首')
})

test('prev() 在播放未超过 restart_cutoff_point 时正常跳到上一首', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.play('a')
  await flush()
  jb.next()
  await flush()
  const midTrackId = jb.currentTrack!.id
  // 不推进 currentTime——保持在刚开始播放的位置（< 5 秒）。

  jb.prev()
  await flush()
  assert.notEqual(jb.currentTrack!.id, midTrackId, '未超过 5 秒时 prev() 应该真的换到上一首')
})

test('setQueue 替换队列后，若播放中的曲目不在新队列里，currentIndex 变为 -1 但仍继续播放（不打断）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await flush()

  jb.setQueue([track('x'), track('y')])
  assert.equal(jb.getSnapshot().currentIndex, -1)
  assert.equal(jb.getSnapshot().playing, true, '仍然继续播放，只是失去队列位置')
})

// -----------------------------------------------------------------------------------------------
// 核实方证伪第二轮 #1/#3：`ensurePlaying()`——官方 `ensurePlayingSelected()` 的移植。
// -----------------------------------------------------------------------------------------------

test('ensurePlaying(id)：同一首已经在播时是空操作，不重新加载/不从预览起点重播（对应官方 ' +
  '"!track.IsRunning" 这个前置门槛）——修的是"同一集合内换难度会从预览起点重播"这条证伪', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  const elementCountAfterPlay = host.elements.length
  const el = host.elements.at(-1)!
  el.currentTime = 7 // 模拟已经播放了一段，若被误重播，起点会被 seek 回预览起点，currentTime 会变

  jb.ensurePlaying('a')
  await flush()

  assert.equal(host.elements.length, elementCountAfterPlay, '不应该创建新的播放元素（没有重新 #startTrack）')
  assert.equal(el.currentTime, 7, '不应该被 seek 回预览起点——同一首已经在播就是纯粹的空操作')
})

test('ensurePlaying(id)：用户手动暂停过、且还是同一首时，保持暂停——不会被"选中同一集合内的另一' +
  '难度"强制拉回播放（对应官方 UserPauseRequested 门槛）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  jb.togglePlayPause() // 用户显式暂停——requestedByUser: true
  assert.equal(jb.getSnapshot().playing, false)

  jb.ensurePlaying('a') // 同一首，用户暂停过——应该保持暂停
  await flush()
  assert.equal(jb.getSnapshot().playing, false, '用户暂停过、且不是新曲目——不应该被拉回播放')
})

test('ensurePlaying(id)：不是用户手动暂停（例如退出游玩让位）、且还是同一首时，自动续播', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  jb.pause() // 系统让位——不是 requestedByUser
  assert.equal(jb.getSnapshot().playing, false)

  jb.ensurePlaying('a')
  await flush()
  assert.equal(jb.getSnapshot().playing, true, '非用户暂停时，ensurePlaying() 同一首应该自动续播')
})

test('ensurePlaying(id)：即使用户之前手动暂停过，切到一首不同的曲目仍然会播放（官方 "|| isNewTrack"）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  jb.togglePlayPause() // 用户暂停 a
  assert.equal(jb.getSnapshot().playing, false)

  jb.ensurePlaying('b') // 不同的曲目——即使用户暂停过 a，也应该播放 b
  await flush()
  assert.equal(jb.getSnapshot().playing, true)
  assert.equal(jb.currentTrack?.id, 'b')
})

test('ensurePlaying()（无参）：退出游玩让位（pause()，非用户暂停）后回到壳层，自动从暂停处续播，' +
  '不从预览起点重新开始——对应官方注释"exiting gameplay 时音轨不会被重新拉回预览点"', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await flush()
  const el = host.elements.at(-1)!
  el.currentTime = 12.3 // 模拟已经播放到某个位置
  jb.pause() // App.svelte 的 handleStart/handleWatch：进入游玩让位
  assert.equal(jb.getSnapshot().playing, false)

  jb.ensurePlaying() // App.svelte 回到选歌页时调用
  await flush()

  assert.equal(jb.getSnapshot().playing, true)
  assert.equal(el.currentTime, 12.3, '恢复播放不应该把 currentTime 拉回预览起点')
})

test('ensurePlaying()（无参）：用户在进入游玩前手动暂停过点唱机时，回到壳层应该保持暂停', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await flush()
  jb.togglePlayPause() // 用户手动暂停
  jb.pause() // 之后又进入游玩让位（默认参数，不覆盖已经置真的 userPauseRequested）
  assert.equal(jb.getSnapshot().playing, false)

  jb.ensurePlaying()
  await flush()
  assert.equal(jb.getSnapshot().playing, false, '用户暂停过，回到壳层不应该被自动拉回播放')
})

test('replaceQueueEntry：原地替换队列里同一个 id 的元数据，不影响队列位置/顺序', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  const beforeSnapshot = jb.getSnapshot()

  const replacement = track('a', 99999, 200000)
  jb.replaceQueueEntry(replacement)

  const afterSnapshot = jb.getSnapshot()
  assert.equal(afterSnapshot.currentIndex, beforeSnapshot.currentIndex, '不应该改变队列位置')
  assert.equal(afterSnapshot.queue.length, beforeSnapshot.queue.length)
  assert.equal(jb.currentTrack?.previewTime, 99999, '当前曲目的元数据应该已经换成替换后的那份')
})

test('replaceQueueEntry：不在队列里的 id 是空操作', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  assert.doesNotThrow(() => jb.replaceQueueEntry(track('nonexistent')))
})

// ---- 库已变：队列跟着库走（设置页删谱面时选歌页没挂载，点唱机的队列不能还是旧的）----

test('retainPresent：队列里不在库里的集合拿掉；顺序、当前曲目与播放状态不动', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c'), track('d')])
  jb.toggleShuffle() // 顺序模式，便于断言顺序
  jb.play('c')
  await flush()

  jb.retainPresent(new Set(['a', 'c']))

  assert.deepEqual(jb.getSnapshot().queue.map((t) => t.id), ['a', 'c'])
  assert.equal(jb.currentTrack?.id, 'c')
  assert.equal(jb.getSnapshot().playing, true)
})

test('retainPresent：正在播的那首即使已不在库里也留着、照常播；它离开当前位置之后才被拿掉，下一首落在库里还有的那首上', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.toggleShuffle()
  jb.play('b')
  await flush()

  jb.retainPresent(new Set(['a', 'c']))
  assert.deepEqual(jb.getSnapshot().queue.map((t) => t.id), ['a', 'b', 'c'], '播着的那首先留着')
  assert.equal(jb.currentTrack?.id, 'b')
  assert.equal(jb.getSnapshot().playing, true)

  jb.next()
  await flush()
  assert.equal(jb.currentTrack?.id, 'c')
  assert.deepEqual(jb.getSnapshot().queue.map((t) => t.id), ['a', 'c'], '离开的那首被拿掉')
})

test('retainPresent：库里一个都没有了、只剩正在播的那首：下一首不去放已经没有的谱面（不建播放元素，不换曲）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.toggleShuffle()
  jb.play('a')
  await flush()
  const elementsBefore = host.elements.length

  jb.retainPresent(new Set())
  jb.next()
  await flush()

  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(host.elements.length, elementsBefore, '没有为任何已删的曲目建播放元素')
  assert.deepEqual(jb.getSnapshot().queue.map((t) => t.id), ['a'])
})

test('retainPresent：正在播的那首已删时，play() 它的 id 是空操作（不重新加载一首已经没有的谱面）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.toggleShuffle()
  jb.play('a')
  await flush()
  jb.retainPresent(new Set(['b']))
  const elementsBefore = host.elements.length

  jb.play('a')
  await flush()

  assert.equal(host.elements.length, elementsBefore)
  assert.equal(jb.currentTrack?.id, 'a')
})

test('setQueue（选歌页按库里现在的列表重设）：正在播的那首已删时仍留在队列末尾，它照常是当前曲目', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.toggleShuffle()
  jb.play('b')
  await flush()
  jb.retainPresent(new Set(['a']))

  jb.setQueue([track('a')])

  assert.equal(jb.currentTrack?.id, 'b')
  assert.equal(jb.getSnapshot().playing, true)
})

// 05b 号票：logo 频谱环的数据源。
test('getAnalyser()：惰性创建，且跨调用返回同一个实例（不因为反复读取而重新建图）', () => {
  const jb = new JukeboxPlayer(makeFakeHost())
  const first = jb.getAnalyser()
  const second = jb.getAnalyser()
  assert.equal(first, second, '应该是同一个 AnalyserNode 实例，不是每次调用都新建')
})

// 修复轮 3（leader 裁定 2026-09-23 item 6）：对齐官方 `BassAmplitudeProcessor.cs:47` 的
// `DataFlags.FFT512`——`AnalyserNode` 默认 `fftSize=2048` 会让 `LogoVisualiser.svelte` 取的前
// 200 个 bin 只覆盖约 0–4.7kHz，改成 512 后覆盖约 0–17kHz，与官方实际频段对齐。
test('getAnalyser()：fftSize 显式设成 512（对齐官方 BASS FFT512），不是默认的 2048', () => {
  const jb = new JukeboxPlayer(makeFakeHost())
  const analyser = jb.getAnalyser() as unknown as FakeAnalyserNode
  assert.equal(analyser.fftSize, 512)
})

test('getAnalyser()：即使从未播放过任何曲目也能拿到一个可用的分析器（不要求先有 currentTrack）', () => {
  const jb = new JukeboxPlayer(makeFakeHost())
  assert.doesNotThrow(() => jb.getAnalyser())
  assert.equal(jb.currentTrack, null, '本用例的重点是"没有曲目时也不抛错"，顺带确认前提确实是没有曲目')
})

// 侧翼闪光：`MenuSideFlashes` 要的左右声道各自振幅。
test('getLeftAnalyser()/getRightAnalyser()：惰性创建，且跨调用返回同一个实例', () => {
  const jb = new JukeboxPlayer(makeFakeHost())
  const leftFirst = jb.getLeftAnalyser()
  const leftSecond = jb.getLeftAnalyser()
  assert.strictEqual(leftFirst, leftSecond, '左声道应该是同一个 AnalyserNode 实例，不是每次调用都新建')

  const rightFirst = jb.getRightAnalyser()
  const rightSecond = jb.getRightAnalyser()
  assert.strictEqual(rightFirst, rightSecond, '右声道应该是同一个 AnalyserNode 实例，不是每次调用都新建')
})

test('getLeftAnalyser() 与 getRightAnalyser() 返回两个不同的分析器实例', () => {
  const jb = new JukeboxPlayer(makeFakeHost())
  assert.notStrictEqual(jb.getLeftAnalyser(), jb.getRightAnalyser(), '左右声道必须是两条独立的分析支线，不能共用同一个 AnalyserNode')
})

// -------------------------------------------------------------------------------------------
// 38c（DEBTS D88）：换首时元素的释放顺序。`#teardownElement()` 必须先 pause() → removeAttribute('src')
// → load()，再撤销它引用的 blob URL；撤销那一刻不能还有元素把这个 URL 当 src 持有。
// -------------------------------------------------------------------------------------------

test('38c：换首时先释放旧元素（pause → removeAttribute(src) → load），再撤销它的 blob URL；' +
  '撤销那一刻没有任何元素仍持有这个 URL', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  const first = host.elements.at(-1)!
  const firstUrl = first.src
  assert.ok(firstUrl, '播放 a 时元素应当持有它的 blob URL')
  host.log.length = 0
  host.srcHoldersAtRevoke.length = 0

  jb.next() // → #startTrack(b) → #teardownElement()：释放 a，然后撤销 a 的 URL
  assert.deepEqual(
    host.log.slice(0, 4),
    ['pause', 'removeAttribute:src', 'load', `revoke:${firstUrl}`],
    '释放三步必须排在撤销 URL 之前，且顺序固定（pause → removeAttribute(src) → load → revoke）',
  )
  assert.equal(first.src, null, '释放之后旧元素不再持有 src')
  assert.equal(first.loadCalls, 1, '释放时 load() 必须被调用一次，中止仍在进行的取流')
  assert.equal(first.removeSrcCalls, 1, '释放时 removeAttribute(src) 必须被调用一次')
  assert.deepEqual(host.srcHoldersAtRevoke, [0], '撤销 URL 那一刻，仍把它当 src 持有的元素必须是 0 个（拔掉释放两步后这里是 1）')
})

test('38c：stop() 同样先释放元素，再撤销 blob URL', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await flush()
  const url = host.elements.at(-1)!.src
  host.log.length = 0
  host.srcHoldersAtRevoke.length = 0

  jb.stop()
  assert.deepEqual(host.log, ['pause', 'removeAttribute:src', 'load', `revoke:${url}`])
  assert.deepEqual(host.srcHoldersAtRevoke, [0])
})

test('38c：加载期间被更晚的一次调用取代的那首，既不建 blob URL 也不建元素，因此没有东西需要释放或撤销', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  let finishSlow!: () => void
  const slow: JukeboxTrack = {
    ...track('slow'),
    load: () =>
      new Promise<JukeboxLoadedTrack>((resolve) => {
        finishSlow = () => resolve({ audioBytes: new Uint8Array([9]), controlPoints: fakeControlPoints })
      }),
  }
  jb.setQueue([slow, track('fast')])
  jb.play('slow') // 加载中：此时还没有元素、也没有 URL
  jb.play('fast') // 取代它：teardown 时没有元素可释放
  await flush()
  finishSlow() // 迟到的 slow 加载完成，代号已经过期，必须整段丢弃
  await flush()
  assert.equal(host.elements.length, 1, '只能有 fast 的元素，被取代的 slow 不能再建元素')
  assert.deepEqual(
    host.log.filter((e) => e === 'pause' || e === 'load' || e.startsWith('removeAttribute')),
    [],
    '没有元素时不做任何释放步骤',
  )
  assert.deepEqual(host.revoked, [], '被取代的 slow 从未创建 URL，因此没有 URL 需要撤销')
  assert.equal(jb.currentTrack?.id, 'fast')
})

// -------------------------------------------------------------------------------------------
// 38e（DEBTS D100）：换首的加载窗口里，浮层不能误报在播，用户/系统按的暂停要保留。
//
// 官方出处（`git -C ../ppy-osu-ref/osu show pinned-b11b274d:osu.Game/Overlays/MusicController.cs`）：
//   - `:120` `IsPlaying => CurrentTrack.IsRunning`——「在不在播」问的是音轨是否真在走，不是记账旗标；
//     新音轨在 `RestartAsync()` 生效之前 `IsRunning` 为假。`:212-223` `TogglePause()` 同样按它分流。
//   - `:515-533` `changeTrack()`：新音轨无论是否在播都会被建好（`:528` `CurrentTrack = queuedTrack`）。
//   - `:198-206` `Stop()` 只停音轨、让它停在原位，音轨对象仍在；`:174-187` `Play()` 对已建好但没在走的音轨
//     调 `StartAsync()`。「建好但不播」就是官方的暂停态，这里的「保留暂停」落成同样的形状。
//   - 官方自己的换轨窗口只有一帧（`:448-453` `restartTrack()` 的 `Schedule`），那一帧里的暂停并不保留；
//     「窗口里的暂停必须保留」是 38e 票面对我们这个 150 ms–3 s 的异步窗口提出的要求，不是官方行为的移植。
// -------------------------------------------------------------------------------------------

/** 一首 `load()` 由测试手动放行的曲目；`loadCalls` 记录 `load()` 被调用了几次。 */
function slowTrack(
  id: string,
  overrides: Partial<JukeboxTrack> = {},
): { track: JukeboxTrack; finish: () => void; fail: (err: Error) => void; readonly loadCalls: number } {
  let resolveLoad!: (v: JukeboxLoadedTrack) => void
  let rejectLoad!: (err: Error) => void
  let loadCalls = 0
  const t: JukeboxTrack = {
    ...track(id),
    ...overrides,
    load: () => {
      loadCalls++
      return new Promise<JukeboxLoadedTrack>((resolve, reject) => {
        resolveLoad = resolve
        rejectLoad = reject
      })
    },
  }
  return {
    track: t,
    finish: () => resolveLoad({ audioBytes: new Uint8Array([7]), controlPoints: fakeControlPoints }),
    fail: (err) => rejectLoad(err),
    get loadCalls() {
      return loadCalls
    },
  }
}

test('38e：加载窗口里 pause(true)——加载完成后元素建好但不 play()，playing 保持为假', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const slow = slowTrack('slow')
  jb.setQueue([track('a'), slow.track])
  jb.play('a')
  await flush()
  assert.equal(jb.getSnapshot().playing, true, '前置：a 正在播')

  jb.play('slow') // 换首：a 被释放，slow 的 load() 还没完成
  jb.pause(true) // 用户在加载窗口里按暂停
  slow.finish()
  await flush()

  const slowEl = host.elements.at(-1)!
  assert.equal(host.elements.length, 2, '加载完成后 slow 的元素要建好（官方 changeTrack 无论播不播都建音轨）')
  assert.equal(slowEl.playCalls, 0, '用户在加载窗口里按了暂停——加载完成后不许 play()（此前被覆盖）')
  assert.equal(jb.getSnapshot().playing, false, '没有元素在播，playing 必须为假')
  assert.equal(jb.beatSyncSource(), null, '没在播就没有节拍源')
})

test('38e：加载窗口里的暂停保留之后，resume() 就从预览起点播这个已建好的元素，不再加载第二次', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setSongSelectActive(true) // #91：预览起点 / 回预览循环只属于选歌页
  const slow = slowTrack('slow', { previewTime: 40000, lengthMs: 120000 })
  jb.setQueue([slow.track])
  jb.ensurePlaying('slow') // 选歌页轮播选行才从预览点起；`play(id)` 现在一律从 0 起（见文件末尾「主动操作从 0:00 起播」）
  jb.pause(true)
  slow.finish()
  await flush()
  const el = host.elements.at(-1)!
  assert.equal(el.playCalls, 0)
  assert.equal(el.currentTime, previewStartMs(40000, 120000) / 1000, '元素停在预览起点')

  jb.resume(true)
  await flush()
  assert.equal(el.playCalls, 1, 'resume() 播的是同一个已建好的元素')
  assert.equal(host.elements.length, 1, '没有为 resume() 再建第二个元素')
  assert.equal(slow.loadCalls, 1, '没有为 resume() 再次 load()')
  assert.equal(jb.getSnapshot().playing, true)
})

test('38e：加载窗口里的系统让位（pause() 默认参数，App.svelte 进入游玩）同样保留，且不置 userPauseRequested——' +
  '回到壳层 ensurePlaying() 能续播；用户暂停（pause(true)）则保持暂停', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const yielded = slowTrack('y')
  jb.setQueue([yielded.track])
  jb.play('y')
  jb.pause() // 系统让位
  yielded.finish()
  await flush()
  const yEl = host.elements.at(-1)!
  assert.equal(yEl.playCalls, 0, '让位发生在加载窗口里：加载完成后不许在游玩画面底下响起来')
  assert.equal(jb.getSnapshot().playing, false)

  jb.ensurePlaying() // 退出游玩回到壳层：不是用户暂停，续播
  await flush()
  assert.equal(yEl.playCalls, 1)
  assert.equal(jb.getSnapshot().playing, true)

  // 用户暂停的对照：同样在加载窗口里，但 requestedByUser=true。
  const user = slowTrack('u')
  jb.setQueue([user.track])
  jb.play('u')
  jb.pause(true)
  user.finish()
  await flush()
  const uEl = host.elements.at(-1)!
  assert.equal(uEl.playCalls, 0)
  jb.ensurePlaying()
  await flush()
  assert.equal(uEl.playCalls, 0, '用户暂停过——ensurePlaying() 无参保持暂停（官方 UserPauseRequested）')
  assert.equal(jb.getSnapshot().playing, false)
})

test('38e：浮层状态——换首的加载窗口里 snapshot.playing 为假（官方 IsPlaying => CurrentTrack.IsRunning），' +
  '且订阅者在窗口开始那一刻就收到这个值；加载完成并真的 play() 之后才变回真', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const slow = slowTrack('slow')
  jb.setQueue([track('a'), slow.track])
  jb.play('a')
  await flush()
  assert.equal(jb.getSnapshot().playing, true, '前置：a 正在播')
  const seen: boolean[] = []
  jb.subscribe((s) => seen.push(s.playing))

  jb.play('slow') // 窗口开始
  assert.equal(jb.getSnapshot().playing, false, '窗口里没有元素在播——不许报在播（此前仍是 true）')
  assert.equal(seen.at(-1), false, '浮层靠订阅刷新：窗口开始时发出的快照就必须是 playing=false')
  await flush()
  assert.equal(jb.getSnapshot().playing, false, '加载还没完成，仍然不是在播')

  slow.finish()
  await flush()
  assert.equal(jb.getSnapshot().playing, true, '加载完成、play() 成功之后才报在播')
  assert.equal(seen.at(-1), true)
})

test('38e：next() 换首同样——加载窗口里 playing 为假，next() 之后的窗口里按暂停也保留', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const slow = slowTrack('slow')
  jb.toggleShuffle() // 关洗牌，顺序确定：a → slow
  jb.setQueue([track('a'), slow.track])
  jb.play('a')
  await flush()
  assert.equal(jb.getSnapshot().playing, true)

  jb.next()
  assert.equal(jb.currentTrack?.id, 'slow')
  assert.equal(jb.getSnapshot().playing, false, 'next() 的加载窗口里不报在播')
  jb.pause(true)
  slow.finish()
  await flush()
  assert.equal(host.elements.at(-1)!.playCalls, 0)
  assert.equal(jb.getSnapshot().playing, false)
})

test('38e：加载窗口里 pause 之后又 resume（或点了显示为「播放」的按钮）——只加载一次，加载完成后照常播放', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const slow = slowTrack('slow')
  jb.setQueue([slow.track])
  jb.play('slow')
  jb.pause(true)
  jb.togglePlayPause() // 窗口里 playing 为假，按钮显示「播放」→ resume(true)
  jb.ensurePlaying('slow') // 同一首、非用户暂停（已被 resume(true) 清掉）→ resume()：同样不许重启加载
  slow.finish()
  await flush()
  assert.equal(slow.loadCalls, 1, '加载窗口里的 pause/resume 只翻转意图，不重新加载')
  assert.equal(host.elements.length, 1)
  assert.equal(host.elements.at(-1)!.playCalls, 1)
  assert.equal(jb.getSnapshot().playing, true)
})

test('38e：加载窗口里 ensurePlaying(同一首)/ensurePlaying() 不重启加载（playing 在窗口里改为假之后，' +
  '这两条路径不能因此退化成重新 #startTrack）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const slow = slowTrack('slow')
  jb.setQueue([track('a'), slow.track])
  jb.play('a')
  await flush()
  jb.play('slow') // a 在播 → 换首，窗口开始
  jb.ensurePlaying('slow')
  jb.ensurePlaying()
  slow.finish()
  await flush()
  assert.equal(slow.loadCalls, 1, '窗口里的 ensurePlaying 不许把正在进行的加载作废重来')
  assert.equal(host.elements.length, 2, 'a 的元素 + slow 的元素，没有第三个')
  assert.equal(host.elements.at(-1)!.playCalls, 1)
  assert.equal(jb.getSnapshot().playing, true)
})

test('38e：加载窗口里 pause(true) 之后又显式点选另一首——新的一首照常播放，被取代那首迟到的加载被丢弃', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const first = slowTrack('first')
  jb.setQueue([first.track, track('second')])
  jb.play('first')
  jb.pause(true)
  jb.play('second') // 用户显式点选：官方 Play(requestedByUser: true)，清掉 userPauseRequested，并播放
  await flush()
  first.finish() // 迟到的 first 加载完成：代号已过期，整段丢弃
  await flush()
  assert.equal(host.elements.length, 1, '只有 second 的元素')
  assert.equal(host.elements.at(-1)!.playCalls, 1)
  assert.equal(jb.getSnapshot().playing, true)
  assert.equal(jb.currentTrack?.id, 'second')
})

test('38e：load() 失败后窗口关闭——resume() 会重新加载，而不是被一个悬空的「正在加载」状态吞掉', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const flaky = slowTrack('flaky')
  jb.setQueue([flaky.track])
  jb.play('flaky')
  flaky.fail(new Error('归档已被逐出内存'))
  await flush()
  assert.equal(host.elements.length, 0)
  assert.equal(jb.getSnapshot().playing, false)

  jb.resume(true)
  assert.equal(flaky.loadCalls, 2, '失败之后 resume() 要重新走 #startTrack → load()')
  flaky.finish()
  await flush()
  assert.equal(host.elements.at(-1)!.playCalls, 1)
  assert.equal(jb.getSnapshot().playing, true)
})

test('38e：加载窗口里 stop()——迟到的加载被丢弃，不建元素、不播放', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const slow = slowTrack('slow')
  jb.setQueue([slow.track])
  jb.play('slow')
  jb.stop()
  slow.finish()
  await flush()
  assert.equal(host.elements.length, 0)
  assert.equal(jb.getSnapshot().playing, false)
  jb.resume() // stop() 清掉了当前曲目：没有东西可恢复，也不许被残留的加载意图拉起来
  await flush()
  assert.equal(host.elements.length, 0)
})

// -------------------------------------------------------------------------------------------
// 38e 第二批（leader 裁定 2026-10-14）：
//   ② `resume()` 在已有元素时的那条缝——`audioManager.resume()` 兑现之前落进来的 `pause()` 不许被随后的
//     `play()` 覆盖（同一份「按下的暂停要保留」契约，不过窗口不是 `track.load()` 而是 `audioManager.resume()`）。
//   ③ 快照字段 `startPending`：「即将开播」——点唱机的消费方（选歌页的预览音轨让位）要的是
//     「在播或即将开播」，只有 `playing` 看不到加载窗口与 `play()` 挂起期。
// -------------------------------------------------------------------------------------------

/** 宏任务级冲刷：把所有挂起的微任务链（包括 `AudioManager.resume()` 里的 await）跑完。 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * 让 `audioManager.resume()` 挂起：把假 `AudioContext` 置为 suspended，`resume()` 返回一个由测试放行的 promise。
 * 只在测试侧动单例的假 context，用完 `restore()`（务必放进 `finally`），不影响同一进程里的其它用例。
 */
function holdAudioContextResume(): { readonly pendingCount: number; release: () => void; restore: () => void } {
  const ctx = audioManager.context as unknown as FakeAudioContext
  const originalResume = ctx.resume
  const pending: Array<() => void> = []
  ctx.state = 'suspended'
  ctx.resume = () =>
    new Promise<void>((resolve) => {
      pending.push(() => {
        ctx.state = 'running'
        resolve()
      })
    })
  return {
    get pendingCount() {
      return pending.length
    },
    release: () => {
      for (const r of pending.splice(0)) r()
    },
    restore: () => {
      ctx.resume = originalResume
      ctx.state = 'running'
    },
  }
}

/** 给假宿主之后创建的每个元素挂一个 `play()` 闸门（单次生效），返回各元素闸门的放行/拒绝函数。 */
function gateEveryPlay(host: ReturnType<typeof makeFakeHost>): Array<{ resolve: () => void; reject: (err: Error) => void }> {
  const gates: Array<{ resolve: () => void; reject: (err: Error) => void }> = []
  const baseCreate = host.createElement.bind(host)
  host.createElement = (url: string) => {
    const el = baseCreate(url) as unknown as FakeElement
    el.playGate = new Promise<void>((resolve, reject) => gates.push({ resolve, reject }))
    return el as unknown as ReturnType<JukeboxAudioHost['createElement']>
  }
  return gates
}

test('38e②：resume() 在 audioManager.resume() 兑现之前落进来的 pause()（用户暂停与系统让位都算）不许被随后的 play() 覆盖', async () => {
  for (const byUser of [true, false]) {
    const host = makeFakeHost()
    const jb = new JukeboxPlayer(host)
    jb.setQueue([track('a')])
    jb.play('a')
    await settle()
    const el = host.elements.at(-1)!
    assert.equal(jb.getSnapshot().playing, true, '前置：a 在播')
    jb.pause()
    assert.equal(el.playCalls, 1, '前置：到目前为止只调过一次 play()')

    const held = holdAudioContextResume()
    try {
      jb.resume() // 元素已在，走 audioManager.resume() → element.play() 两段异步；第一段被卡住
      await settle()
      assert.equal(held.pendingCount, 1, '前置：resume() 确实卡在 audioManager.resume() 上')
      jb.pause(byUser) // 这个窗口里按暂停
      held.release()
      await settle()
      assert.equal(el.playCalls, 1, `pause(${byUser}) 之后 audioManager.resume() 才兑现——不许再调 play()（此前被覆盖）`)
      assert.equal(jb.getSnapshot().playing, false)
      assert.equal(jb.getSnapshot().startPending, false)
    } finally {
      held.restore()
    }
  }
})

test('38e②：resume() 挂起期间 pause() 又被 resume(true) 推翻——最后一次意图是播放，照常播（不能矫枉过正地吞掉）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await settle()
  const el = host.elements.at(-1)!
  jb.pause()
  const held = holdAudioContextResume()
  try {
    jb.resume()
    jb.pause(true)
    jb.resume(true)
    await settle()
    held.release()
    await settle()
    assert.equal(jb.getSnapshot().playing, true, '最后一次意图是播放')
    assert.ok(el.playCalls >= 2, '之后确实又调了 play()')
  } finally {
    held.restore()
  }
})

test('38e③：startPending——换首的加载窗口里为真，加载完成并真的播起来之后为假（与 playing 互斥）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const slow = slowTrack('slow')
  jb.setQueue([track('a'), slow.track])
  assert.equal(jb.getSnapshot().startPending, false, '初始没有任何播放请求')

  jb.play('a')
  assert.equal(jb.getSnapshot().startPending, true, 'play() 之后、a 的 load() 兑现之前：即将开播')
  assert.equal(jb.getSnapshot().playing, false)
  await settle()
  assert.equal(jb.getSnapshot().startPending, false)
  assert.equal(jb.getSnapshot().playing, true)

  jb.play('slow') // 换首：窗口开始
  assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [false, true])
  await settle()
  assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [false, true], '加载还没完成')
  slow.finish()
  await settle()
  assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [true, false], '播起来之后互斥')
})

test('38e③：startPending 在元素已建好、play() 已发出但还没兑现的挂起期里同样为真（面板在这一段读到假也会叠音）', async () => {
  const host = makeFakeHost()
  const gates = gateEveryPlay(host)
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await settle() // 加载完成、元素已建好、play() 已调用但被闸门挡住
  assert.equal(host.elements.at(-1)!.playCalls, 1)
  assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [false, true], 'play() 挂起期：还没响，但即将响')

  gates[0]!.resolve()
  await settle()
  assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [true, false])
})

test('38e③：startPending 随 pause()/resume() 翻转——加载窗口里 pause 立刻变假、加载完成后保持假；resume 再变真', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const slow = slowTrack('slow')
  jb.setQueue([slow.track])
  const seen: boolean[] = []
  jb.subscribe((s) => seen.push(s.startPending))

  jb.play('slow')
  assert.equal(jb.getSnapshot().startPending, true)
  jb.pause()
  assert.equal(jb.getSnapshot().startPending, false, 'pause() 把「加载完成后要播」改成不播：立刻变假')
  assert.equal(seen.at(-1), false, '订阅者当场收到')
  slow.finish()
  await settle()
  assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [false, false], 'hold：元素建好了，既没在播也不会播')

  jb.resume(true) // 元素已在：走 audioManager.resume() → play()
  assert.equal(jb.getSnapshot().startPending, true, 'resume() 之后、play() 兑现之前：即将开播')
  assert.equal(seen.at(-1), true, '订阅者当场收到')
  await settle()
  assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [true, false])
})

test('38e③：startPending 在加载窗口里被 pause 之后又 resume 回真；窗口里 resume 不重启加载', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const slow = slowTrack('slow')
  jb.setQueue([slow.track])
  jb.play('slow')
  jb.pause()
  assert.equal(jb.getSnapshot().startPending, false)
  jb.resume()
  assert.equal(jb.getSnapshot().startPending, true, '窗口里 resume()：意图翻回播放，加载完成后会播')
  slow.finish()
  await settle()
  assert.equal(slow.loadCalls, 1)
  assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [true, false])
})

test('38e③：play() 挂起期间落进来的 pause()——startPending 立刻变假，即使挂起的 play() 之后兑现也不置 playing', async () => {
  const host = makeFakeHost()
  const gates = gateEveryPlay(host)
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await settle()
  assert.equal(jb.getSnapshot().startPending, true)
  jb.pause(true)
  assert.equal(jb.getSnapshot().startPending, false)
  gates[0]!.resolve() // 真实浏览器里这里会是 AbortError；兑现的情形同样不许把 playing 置真
  await settle()
  assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [false, false])
})

test('38e③：startPending 在 stop()、被取代的加载、load() 失败、自动播放被拒这几条出口都复位为假', async () => {
  // stop() 打断加载窗口
  {
    const jb = new JukeboxPlayer(makeFakeHost())
    const slow = slowTrack('slow')
    jb.setQueue([slow.track])
    jb.play('slow')
    assert.equal(jb.getSnapshot().startPending, true)
    jb.stop()
    assert.equal(jb.getSnapshot().startPending, false, 'stop()：teardown 作废加载，意图一并清掉')
    slow.finish()
    await settle()
    assert.equal(jb.getSnapshot().startPending, false)
  }
  // 被更晚的 play() 取代：窗口归新的那首，旧的迟到完成不改变它
  {
    const host = makeFakeHost()
    const jb = new JukeboxPlayer(host)
    const first = slowTrack('first')
    const second = slowTrack('second')
    jb.setQueue([first.track, second.track])
    jb.play('first')
    jb.play('second')
    assert.equal(jb.getSnapshot().startPending, true)
    first.finish()
    await settle()
    assert.equal(jb.getSnapshot().startPending, true, '旧加载迟到完成：不能把新那首的「即将开播」清掉')
    assert.equal(host.elements.length, 0)
    second.finish()
    await settle()
    assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [true, false])
  }
  // load() 失败：窗口关闭，且订阅者收到
  {
    const jb = new JukeboxPlayer(makeFakeHost())
    const flaky = slowTrack('flaky')
    jb.setQueue([flaky.track])
    const seen: boolean[] = []
    jb.subscribe((s) => seen.push(s.startPending))
    jb.play('flaky')
    flaky.fail(new Error('归档已被逐出内存'))
    await settle()
    assert.equal(jb.getSnapshot().startPending, false)
    assert.equal(seen.at(-1), false, '失败那一刻订阅者就要看到「不再即将开播」')
  }
  // 自动播放被拒：#startTrack 路径与 resume() 路径
  {
    const host = makeFakeHost()
    const baseCreate = host.createElement.bind(host)
    host.createElement = (url: string) => {
      const el = baseCreate(url) as unknown as FakeElement
      el.nextPlayError = new Error('NotAllowedError')
      return el as unknown as ReturnType<JukeboxAudioHost['createElement']>
    }
    const jb = new JukeboxPlayer(host)
    jb.setQueue([track('a')])
    jb.play('a')
    await settle()
    assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [false, false], '#startTrack 路径：播放被拒')
    host.elements.at(-1)!.nextPlayError = new Error('NotAllowedError')
    jb.resume()
    assert.equal(jb.getSnapshot().startPending, true)
    await settle()
    assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [false, false], 'resume() 路径：播放被拒')
  }
})

test('38e③：audioManager.resume() 挂起期间 startPending 为真，兑现并播起来之后为假', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await settle()
  jb.pause()
  const held = holdAudioContextResume()
  try {
    jb.resume()
    await settle()
    assert.equal(held.pendingCount, 1)
    assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [false, true])
    held.release()
    await settle()
    assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [true, false])
  } finally {
    held.restore()
  }
})

test('38e③：旧的 play() 请求迟到的拒绝（pause() 触发的 AbortError）不能清掉之后 resume() 发起的新请求', async () => {
  const host = makeFakeHost()
  const gates = gateEveryPlay(host)
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await settle() // 第一次 play() 挂在闸门 0 上
  const el = host.elements.at(-1)!
  jb.pause(true)
  el.playGate = new Promise<void>((resolve, reject) => gates.push({ resolve, reject })) // 第二次 play() 的闸门（gates[1]）
  jb.resume(true)
  await settle() // 第二次 play() 已发出、挂在闸门 1 上
  assert.equal(el.playCalls, 2)
  assert.equal(jb.getSnapshot().startPending, true)

  gates[0]!.reject(new Error('AbortError')) // 旧请求被 pause() 中止的拒绝，此刻才到
  await settle()
  assert.equal(jb.getSnapshot().startPending, true, '新请求还在挂起——旧请求的拒绝不许把它清掉')
  gates[1]!.resolve()
  await settle()
  assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [true, false], '新请求兑现，照常播')
})

test('38e③：play() 挂起期间 stop()/换首——startPending 随 teardown 复位（stop 为假；换首的新窗口为真，旧请求迟到兑现不改它）', async () => {
  // stop() 打断 play() 挂起期
  {
    const host = makeFakeHost()
    const gates = gateEveryPlay(host)
    const jb = new JukeboxPlayer(host)
    jb.setQueue([track('a')])
    jb.play('a')
    await settle()
    assert.equal(jb.getSnapshot().startPending, true)
    jb.stop()
    assert.equal(jb.getSnapshot().startPending, false, 'stop()：teardown 复位 play() 请求的意图')
    gates[0]!.resolve()
    await settle()
    assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [false, false], '旧请求迟到兑现，不许把已 stop 的点唱机置成在播')
  }
  // 换首打断 play() 挂起期：窗口归新的那首
  {
    const host = makeFakeHost()
    const gates = gateEveryPlay(host)
    const jb = new JukeboxPlayer(host)
    const slow = slowTrack('slow')
    jb.setQueue([track('a'), slow.track])
    jb.play('a')
    await settle() // a 的 play() 挂在闸门 0 上
    jb.play('slow')
    assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [false, true], '新的加载窗口')
    gates[0]!.resolve() // a 的旧请求迟到兑现
    await settle()
    assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [false, true], '旧请求不许把 playing 置真、也不许清掉新窗口的意图')
  }
})

// -------------------------------------------------------------------------------------------
// 38e 第三批（leader 复核 1b，2026-10-14）：旧 `play()` 请求的迟到拒绝 vs `resume()` 等 `audioManager.resume()` 的期间。
// 「最新性」要按请求发出的那一刻算（`pause()` / `resume()` 调用时），不能等到 `#playElement` 真的调 `play()` 才算——
// context 是 suspended 时 `AudioManager.resume()` 要真的等一圈渲染线程，旧请求的拒绝正好落进这段等待里。
// -------------------------------------------------------------------------------------------

test('38e②：旧 play() 请求被 pause() 中止的 AbortError 落在 resume() 等 audioManager.resume() 的期间（context 为 suspended）——' +
  '不能清掉 resume() 的意图，等待兑现后照常再 play()，playing 最终为真', async () => {
  const host = makeFakeHost()
  const gates = gateEveryPlay(host)
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await settle() // 第一次 play() 挂在闸门 0 上
  const el = host.elements.at(-1)!
  assert.equal(el.playCalls, 1)
  jb.pause(true) // ① 请求 1 挂起时 pause()

  const held = holdAudioContextResume()
  try {
    jb.resume(true) // ② context 是 suspended：AudioManager.resume() 真的在等
    await settle()
    assert.equal(held.pendingCount, 1, '前置：resume() 卡在 audioManager.resume() 上')
    assert.equal(jb.getSnapshot().startPending, true, '前置：resume() 的意图已记下（即将开播）')

    gates[0]!.reject(new Error('AbortError')) // ③ 请求 1 迟到的 AbortError，落进这段等待
    await settle()
    assert.equal(jb.getSnapshot().startPending, true, '旧请求的拒绝不能清掉 resume() 的意图（此前被清掉）')
    assert.equal(el.playCalls, 1, '前置：audioManager.resume() 还没兑现，不会有第二次 play()')

    held.release() // ④ audioManager.resume() 兑现
    await settle()
    assert.equal(el.playCalls, 2, '用户的 resume 没有丢：兑现之后发出了第二次 play()')
    assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [true, false])
  } finally {
    held.restore()
  }
})

test('38e②：resume() 在旧 play() 请求挂起时发起（中间没有 pause），旧请求随后被拒（自动播放被拒）——不能吞掉这次 resume()', async () => {
  const host = makeFakeHost()
  const gates = gateEveryPlay(host)
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await settle() // 请求 1 挂在闸门 0 上
  const el = host.elements.at(-1)!

  const held = holdAudioContextResume()
  try {
    jb.resume(true) // 请求 2 发起，等 audioManager.resume()
    await settle()
    assert.equal(held.pendingCount, 1)
    gates[0]!.reject(new Error('NotAllowedError')) // 请求 1 被浏览器拒绝（旧的，请求 2 发起之前的）
    await settle()
    assert.equal(jb.getSnapshot().startPending, true, '请求 2 还在等——旧请求的拒绝不属于它')
    held.release()
    await settle()
    assert.equal(el.playCalls, 2)
    assert.deepEqual([jb.getSnapshot().playing, jb.getSnapshot().startPending], [true, false], '请求 2 照常兑现')
  } finally {
    held.restore()
  }
})

// -----------------------------------------------------------------------------------------------
// 38g（DEBTS D169、D178）：游玩与结算期间的两把锁——官方全局选中租约（`beatmap.Disabled`）与
// `MusicController.AllowTrackControl`。两把锁都只由壳层（`App.svelte`）置值，点唱机自己不判断屏幕。
// -----------------------------------------------------------------------------------------------

/** 顺序模式（默认洗牌，这里显式关掉）+ 三首的队列，给定曲目已经在播。 */
async function sequentialPlaying(id = 'a'): Promise<{ host: ReturnType<typeof makeFakeHost>; jb: JukeboxPlayer }> {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.toggleShuffle()
  jb.play(id)
  await flush()
  return { host, jb }
}

test('38g(D169)：选中被锁时 next() 不换曲——洗牌与顺序两种模式都不动（官方 MusicController.cs:348）', async () => {
  for (const shuffled of [false, true]) {
    const host = makeFakeHost()
    const jb = new JukeboxPlayer(host)
    jb.setQueue([track('a'), track('b'), track('c')])
    if (!shuffled) jb.toggleShuffle()
    jb.play('a')
    await flush()
    const elementsBefore = host.elements.length

    jb.setSelectionLocked(true)
    jb.next()
    jb.next()
    await flush()

    assert.equal(jb.currentTrack?.id, 'a', `shuffled=${shuffled}：锁住时 next() 不该换曲`)
    assert.equal(host.elements.length, elementsBefore, `shuffled=${shuffled}：不该建新元素`)
    assert.equal(jb.getSnapshot().selectionLocked, true)
  }
})

test('38g(D169)：选中被锁时 prev() 不切歌（官方 MusicController.cs:244）', async () => {
  const { host, jb } = await sequentialPlaying('b')
  const elementsBefore = host.elements.length

  jb.setSelectionLocked(true)
  jb.prev()
  await flush()

  assert.equal(jb.currentTrack?.id, 'b')
  assert.equal(host.elements.length, elementsBefore)
})

test('38g(D169)：选中被锁时 prev() 的「播过 5 秒就重播当前」也不做——官方在 :244 就返回，早于 :249-253 的 seek', async () => {
  const { host, jb } = await sequentialPlaying('b')
  const el = host.elements.at(-1)!
  el.currentTime = el.currentTime + 6 // 越过 restart_cutoff_point，正常会 seek 回字面 0
  assert.ok(el.currentTime >= 5)

  jb.setSelectionLocked(true)
  jb.prev()
  await flush()

  assert.notEqual(el.currentTime, 0, '锁住时连重播 seek 都不做')
  assert.equal(jb.currentTrack?.id, 'b')
})

test('38g(D169)：选中被锁时 play(id) 静默忽略，且不清掉用户暂停（被忽略的点选不是一次生效的「用户要播」）', async () => {
  const { host, jb } = await sequentialPlaying('a')
  jb.togglePlayPause() // 用户显式暂停 a → userPauseRequested
  assert.equal(jb.getSnapshot().playing, false)
  const elementsBefore = host.elements.length

  jb.setSelectionLocked(true)
  jb.play('b')
  await flush()

  assert.equal(jb.currentTrack?.id, 'a', '锁住时 play(id) 不该换曲')
  assert.equal(host.elements.length, elementsBefore)

  jb.setSelectionLocked(false)
  jb.ensurePlaying() // 无参：只有在「不是用户自己暂停的」前提下才续播
  await flush()
  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(jb.getSnapshot().playing, false, '用户暂停还在——说明被忽略的 play() 没有清掉它')
})

test('38g(D169)：选中被锁时 ensurePlaying(新 id) 不换曲；同一首的续播不受影响', async () => {
  const { host, jb } = await sequentialPlaying('a')

  jb.pause() // 系统让位
  jb.setSelectionLocked(true)
  jb.ensurePlaying('b')
  await flush()
  assert.equal(jb.currentTrack?.id, 'a', '锁住时选中不了别的曲目')
  assert.equal(host.elements.length, 1)

  jb.ensurePlaying('a') // 同一首、非用户暂停 → resume()，官方这一路不看 beatmap.Disabled
  await flush()
  assert.equal(jb.getSnapshot().playing, true, '同一首的续播不受选中锁影响')
})

test('38g(D169)：选中被锁不影响用户暂停 / 恢复（官方 stop/play/toggle 都不看 beatmap.Disabled）', async () => {
  const { jb } = await sequentialPlaying('a')

  jb.setSelectionLocked(true)
  jb.pause(true) // 用户暂停
  assert.equal(jb.getSnapshot().playing, false)
  jb.togglePlayPause() // 用户恢复
  await flush()
  assert.equal(jb.getSnapshot().playing, true)
})

test('38g(D169)：选中被锁时 toggleShuffle() 照常生效，且不换曲（官方随机按钮不进 updateEnabledStates）', async () => {
  const { jb } = await sequentialPlaying('a')
  assert.equal(jb.getSnapshot().shuffled, false) // sequentialPlaying 关掉了洗牌

  jb.setSelectionLocked(true)
  jb.toggleShuffle()
  await flush()

  assert.equal(jb.getSnapshot().shuffled, true)
  assert.equal(jb.currentTrack?.id, 'a', '换顺序不换曲')
})

test('38g(D169)：上锁不取消已经在飞的开播——38e 的加载窗口语义原样（43s 的次序是先选中、再进 handleStart 上锁）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const slow = slowTrack('slow')
  jb.setQueue([track('a'), slow.track])

  jb.play('slow') // 加载还在飞
  jb.setSelectionLocked(true) // 紧接着进游玩
  assert.equal(host.elements.length, 0, '前置：加载还没完成，元素还没建')

  slow.finish()
  await flush()

  assert.equal(host.elements.length, 1, '锁不该取消这次开播')
  assert.equal(jb.currentTrack?.id, 'slow')
  assert.equal(host.elements.at(-1)!.playCalls, 1, '加载完成后照常 play()')
  assert.equal(jb.getSnapshot().playing, true)
})

test('38g(D169)：解锁之后 next() 恢复换曲', async () => {
  const { jb } = await sequentialPlaying('a')
  jb.setSelectionLocked(true)
  jb.next()
  await flush()
  assert.equal(jb.currentTrack?.id, 'a')

  jb.setSelectionLocked(false)
  jb.next()
  await flush()
  assert.equal(jb.currentTrack?.id, 'b')
})

test('38g：两把锁在快照里，且只在值变化时通知订阅者（浮层靠订阅实时收起 / 恢复队列）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  const seen: Array<{ selectionLocked: boolean; trackControlAllowed: boolean }> = []
  const unsub = jb.subscribe((snap) => seen.push({ selectionLocked: snap.selectionLocked, trackControlAllowed: snap.trackControlAllowed }))

  const before = jb.getSnapshot()
  assert.deepEqual([before.selectionLocked, before.trackControlAllowed], [false, true], '默认：没锁、允许控制音轨')

  jb.setSelectionLocked(true)
  jb.setSelectionLocked(true) // 同值不重复通知
  jb.setTrackControlAllowed(false)
  jb.setTrackControlAllowed(false)
  jb.setSelectionLocked(false)
  unsub()

  assert.deepEqual(seen, [
    { selectionLocked: true, trackControlAllowed: true },
    { selectionLocked: true, trackControlAllowed: false },
    { selectionLocked: false, trackControlAllowed: false },
  ])
})

test('38g(D178)：不允许控制音轨时，用户发起的暂停与切换被忽略（官方 MusicController.cs:200、:214）', async () => {
  const { jb } = await sequentialPlaying('a')
  jb.setTrackControlAllowed(false)

  jb.pause(true)
  assert.equal(jb.getSnapshot().playing, true, '暂停按钮在这段时间里不生效')

  jb.togglePlayPause() // 还在播 → 暂停那一支
  assert.equal(jb.getSnapshot().playing, true)
})

test('38g(D178)：不允许控制音轨时用户发起的恢复被忽略且不留 userPauseRequested；App 自己发起的暂停照常生效', async () => {
  const { jb } = await sequentialPlaying('a')

  jb.setTrackControlAllowed(false)
  jb.togglePlayPause() // 还在播 → 暂停那一支被忽略
  assert.equal(jb.getSnapshot().playing, true)

  jb.pause(true) // 同样被忽略
  assert.equal(jb.getSnapshot().playing, true)

  jb.pause() // App.svelte 的 handleStart：系统让位，不读 AllowTrackControl
  assert.equal(jb.getSnapshot().playing, false, '壳层自己发起的暂停照常生效')

  jb.resume(true) // 窗口里的用户恢复 → 忽略（官方 MusicController.cs:176）
  await flush()
  assert.equal(jb.getSnapshot().playing, false, '不允许控制音轨时用户的恢复不生效')

  jb.setTrackControlAllowed(true) // 进结算页 / 离开锁定区间
  jb.ensurePlaying() // 无参：非用户暂停 → 续播。被忽略的那几次都没有置 userPauseRequested
  await flush()
  assert.equal(jb.getSnapshot().playing, true)
})

test('38g(D178)：不允许控制音轨时用户发起的 togglePlayPause() 恢复同样被忽略', async () => {
  const { jb } = await sequentialPlaying('a')
  jb.pause() // App 让位
  jb.setTrackControlAllowed(false)

  jb.togglePlayPause()
  await flush()
  assert.equal(jb.getSnapshot().playing, false, '窗口里点「播放」不出声')
  assert.equal(jb.getSnapshot().startPending, false, '也没有发出开播请求')
})

test('38g(D178)：不允许控制音轨时，上一首、下一首、点选换曲同样不生效（官方 :244、:348 的条件都含 !AllowTrackControl）', async () => {
  const { host, jb } = await sequentialPlaying('a')
  const elementsBefore = host.elements.length

  jb.setTrackControlAllowed(false) // 注意：只置了音轨控制锁，选中锁没动（#canChangeTrack 的第二个条件单独起作用）
  jb.next()
  jb.prev()
  jb.play('c')
  await flush()

  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(host.elements.length, elementsBefore)
})

test('38g：取租约 → 结算 → 回选歌页的整条序列（含 38e 让位与 43s 的 resume(true)）', async () => {
  const { jb } = await sequentialPlaying('a')

  jb.setSelectionLocked(true) // 进游玩
  jb.setTrackControlAllowed(false)
  jb.pause() // App 的让位
  assert.equal(jb.getSnapshot().playing, false)

  jb.setTrackControlAllowed(true) // 结算页：官方 ResultsScreen.cs:47
  assert.equal(jb.getSnapshot().selectionLocked, true, '结算页选中仍然锁着')

  jb.setSelectionLocked(false) // 离开：还租约
  jb.resume(true) // SongSelect onMount 的续播（官方 OnResuming 的 Play(requestedByUser: true)）
  await flush()
  assert.equal(jb.getSnapshot().playing, true, '离开结算页之后 resume(true) 必须生效')
})

// -------------------------------------------------------------------------------------------
// 28b-2（D170）：进选歌页的渐回。`duckForArrival` 只在音乐没在播时压低总线（官方 `SongSelect.cs:719-732`）。
// 这里的假 AudioContext 时钟不走，轮询（`setInterval`）不真的跑，所以替换成只记数的替身，免得 node 进程挂着不退。
// -------------------------------------------------------------------------------------------

/** 替换全局 `setInterval` / `clearInterval`，返回记下的调用次数与还原函数。`restore` 必须放在 finally 里调。 */
function stubIntervals(): { intervals: number; restore: () => void } {
  const g = globalThis as unknown as { setInterval: unknown; clearInterval: unknown }
  const realSet = g.setInterval
  const realClear = g.clearInterval
  const box = {
    intervals: 0,
    restore: (): void => {
      g.setInterval = realSet
      g.clearInterval = realClear
    },
  }
  g.setInterval = () => {
    box.intervals += 1
    return {}
  }
  g.clearInterval = () => {}
  return box
}

/** `AudioManager` 挂上 duck 之后注册的只读钩子；还没挂上时为 undefined。 */
function readDuckHook(): { volume: number; cutoffHz: number; lowpassAttached: boolean } | undefined {
  const read = (globalThis as unknown as { __owMusicDuckState?: () => { volume: number; cutoffHz: number; lowpassAttached: boolean } }).__owMusicDuckState
  return read?.()
}

// 注意：本组用例顺序有依赖——「在播时什么都不做」必须排在「没在播时压低」之前，它要证明 duck 还没被建出来。
test('D170：音乐在播时 duckForArrival 是空操作，连 duck 都不建（官方 !music.IsPlaying 为假时才 DuckMomentarily）', async () => {
  const stub = stubIntervals()
  try {
    const { jb } = await sequentialPlaying()
    assert.equal(jb.getSnapshot().playing, true)
    jb.duckForArrival()
    assert.equal(readDuckHook(), undefined, '在播时不挂 duck：没有钩子，也就没有节点')
    assert.equal(stub.intervals, 0)
  } finally {
    stub.restore()
  }
})

test('D170：音乐没在播时进选歌页，开播前总线瞬时压到 0、截止 300 Hz；到点后渐回到 1 与 22049（SongSelect.cs:721-732）', async () => {
  const stub = stubIntervals()
  try {
    const jb = new JukeboxPlayer(makeFakeHost())
    jb.setQueue([track('a'), track('b')])
    assert.equal(jb.getSnapshot().playing, false)

    jb.duckForArrival()
    const pressed = readDuckHook()
    assert.ok(pressed, '没在播：挂上 duck')
    assert.equal(pressed.volume, 0, '压低是瞬时的：此刻音量为 0')
    assert.equal(pressed.cutoffHz, 300, '截止缺省 300 Hz')

    // 到点恢复（0 ms）之后，音量回到 1、截止回到直通值；曲线的形状（800 ms OutQuint）在 musicBusWiring.test.mts 里逐点断言。
    await settle()
    const restored = readDuckHook()
    assert.equal(restored?.volume, 1)
    assert.equal(restored?.cutoffHz, 22049)
  } finally {
    stub.restore()
  }
})

// -------------------------------------------------------------------------------------------
// 49e：当前曲目调整（速率 + 是否保持音高）。官方选歌页 `SongSelect.cs:132` `ApplyModTrackAdjustments => true`：打开时对当前曲目套所有 `IApplicableToTrack` mod，
// 进出屏幕各自恢复（`OsuScreen.cs:200-230`）。点唱机只承载「现在要不要变速、变不变调」，求值在 mod 侧（`modSettingsConsumers.ts` 的 `previewTrackAdjustmentOf`）。
// -------------------------------------------------------------------------------------------

test('49e：setTrackAdjustment 对正在播的元素立即生效，清除后回到 1 倍、保持音高', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  const el = host.elements.at(-1)!
  assert.equal(el.playbackRate, 1)
  assert.equal(el.preservesPitch, true)

  jb.setTrackAdjustment({ rate: 1.5, preservePitch: true })
  assert.equal(el.playbackRate, 1.5, 'DT 默认：1.5 倍')
  assert.equal(el.preservesPitch, true, 'DT 默认：变速不变调')

  jb.setTrackAdjustment({ rate: 1.2, preservePitch: false })
  assert.equal(el.playbackRate, 1.2, '改速度立即生效，不需要换曲')
  assert.equal(el.preservesPitch, false, '勾 Adjust pitch：变速变调')

  jb.setTrackAdjustment(null)
  assert.equal(el.playbackRate, 1, '清除：回到 1 倍')
  assert.equal(el.preservesPitch, true, '清除：回到原调（默认保持音高，1 倍时无差别）')
  assert.equal(el.playCalls, 1, '调整不重新开播')
})

test('49e：换曲之后新曲目同样带当前调整（下一首 / 点选另一首 / 上一首）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.play('a')
  await flush()
  jb.setTrackAdjustment({ rate: 0.75, preservePitch: true })

  jb.next()
  await flush()
  const second = host.elements.at(-1)!
  assert.notEqual(second, host.elements[0], '换了元素')
  assert.equal(second.playbackRate, 0.75, '下一首')
  assert.equal(second.preservesPitch, true)

  jb.play('c')
  await flush()
  assert.equal(host.elements.at(-1)!.playbackRate, 0.75, '点选另一首')

  jb.prev()
  await flush()
  assert.equal(host.elements.at(-1)!.playbackRate, 0.75, '上一首')
})

test('49e：先设调整、后开播：第一首就带着它；曲目循环（ended）回预览起点之后速率仍在', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setSongSelectActive(true) // #91：ended 重播（回预览起点）只属于选歌页
  jb.setQueue([{ ...track('a'), previewTime: 40000, lengthMs: 120000 }])
  jb.setTrackAdjustment({ rate: 1.3, preservePitch: false })
  jb.play('a')
  await flush()
  const el = host.elements.at(-1)!
  assert.equal(el.playbackRate, 1.3)
  assert.equal(el.preservesPitch, false)
  el.fireEnded()
  await flush()
  assert.equal(el.playbackRate, 1.3, '循环重播不丢速率')
})

test('49e：暂停中的元素也跟着调整（恢复播放时就是新速率）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await flush()
  jb.pause()
  jb.setTrackAdjustment({ rate: 1.5, preservePitch: true })
  assert.equal(host.elements.at(-1)!.playbackRate, 1.5)
  jb.resume()
  await flush()
  assert.equal(host.elements.at(-1)!.playbackRate, 1.5)
})

// 132：进度条用的两个读数与一个入口。官方 `MusicController.SeekTo`（`MusicController.cs:129-139`）：不允许控制音轨时直接返回；
// 进度条的总长是轨道自己的长度（`NowPlayingOverlay.cs:337`），本仓取元素的 `duration`，元数据还没出来时退回谱面给的长度。

test('132：seekTo 把当前元素的位置跳到给定毫秒；没有元素时是空操作', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.seekTo(5000)
  assert.equal(host.elements.length, 0, '还没有元素：不建元素、不报错')
  jb.play('a')
  await flush()
  jb.seekTo(12_345)
  assert.equal(host.elements.at(-1)!.currentTime, 12.345)
  assert.equal(jb.currentTimeMs(), 12_345)
})

test('132：不允许控制音轨时 seekTo 无效（官方 MusicController.SeekTo 的 AllowTrackControl 守卫）；选中被锁不挡 seek', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await flush()
  jb.seekTo(1000)
  jb.setTrackControlAllowed(false)
  jb.seekTo(9000)
  assert.equal(host.elements.at(-1)!.currentTime, 1, '被挡')
  jb.setTrackControlAllowed(true)
  jb.setSelectionLocked(true)
  jb.seekTo(9000)
  assert.equal(host.elements.at(-1)!.currentTime, 9, '只有 AllowTrackControl 管 seek，beatmap.Disabled 不管')
})

test('132：currentLengthMs 取元素 duration；duration 还不是有限数（元数据未到）时退回队列曲目给的长度；没有曲目为 0', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  assert.equal(jb.currentLengthMs(), 0)
  jb.setQueue([track('a', 0, 90_000)])
  jb.play('a')
  await flush()
  assert.equal(jb.currentLengthMs(), 90_000, 'FakeElement.duration 是 NaN：退回曲目长度')
  host.elements.at(-1)!.duration = 93.5
  assert.equal(jb.currentLengthMs(), 93_500)
})

// 148：快照带上最近一次换曲的方向（官方 `TrackChangeDirection`），给浮层的背景滑动用：next() / prev() 换曲是 next / prev，点选是 none。
test('148：snapshot.trackChangeDirection——next() 之后是 next，prev() 之后是 prev，play(id) 点选是 none', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.toggleShuffle() // 顺序模式，方向与队列顺序一致，便于断言
  assert.equal(jb.getSnapshot().trackChangeDirection, 'none', '还没换过曲')
  jb.play('a')
  await flush()
  assert.equal(jb.getSnapshot().trackChangeDirection, 'none', '点选是 none')

  jb.next()
  await flush()
  assert.equal(jb.currentTrack?.id, 'b')
  assert.equal(jb.getSnapshot().trackChangeDirection, 'next')

  jb.prev()
  await flush()
  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(jb.getSnapshot().trackChangeDirection, 'prev')

  jb.play('c')
  await flush()
  assert.equal(jb.currentTrack?.id, 'c')
  assert.equal(jb.getSnapshot().trackChangeDirection, 'none', '点选把方向重置，不沿用上一次的 prev')
})

// -------------------------------------------------------------------------------------------
// #73：谱面列表试听占用音频（`holdForPreview` / `releaseFromPreview`）——状态表见 `jukebox.ts` `holdForPreview` 的头注释。
// 断言读的是元素的 paused（对应真实 `HTMLMediaElement.paused`）与快照，不读内部字段。
// -------------------------------------------------------------------------------------------

async function playingJukebox(ids: string[] = ['a', 'b']): Promise<{ jb: JukeboxPlayer; host: ReturnType<typeof makeFakeHost> }> {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue(ids.map((id) => track(id)))
  jb.toggleShuffle() // 顺序模式，next() 的落点可预期
  jb.play(ids[0]!)
  await flush()
  assert.equal(host.elements.at(-1)!.paused, false, '前提：点唱机在响')
  return { jb, host }
}
const lastEl = (host: ReturnType<typeof makeFakeHost>): FakeElement => host.elements.at(-1)!

test('#73 自由 + hold：在播则暂停（非用户）；release：接着播，不碰用户暂停标记', async () => {
  const { jb, host } = await playingJukebox()
  jb.holdForPreview()
  assert.equal(lastEl(host).paused, true)
  assert.equal(jb.getSnapshot().playing, false)
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, false)
  assert.equal(jb.getSnapshot().playing, true)
  assert.equal(host.elements.length, 1, '从原位置接着播，不是重新加载')
  jb.pause()
  jb.ensurePlaying()
  await flush()
  assert.equal(lastEl(host).paused, false, '非用户暂停：ensurePlaying 照常续播，说明占用没有留下用户暂停标记')
})

test('#73 自由 + hold：本来没在播（从没开播 / 用户暂停过）→ release 之后仍不播，用户暂停标记保持', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.holdForPreview()
  jb.releaseFromPreview()
  await flush()
  assert.equal(host.elements.length, 0, '从没开播：放回不凭空开播')

  const { jb: jb2, host: host2 } = await playingJukebox()
  jb2.pause(true) // 用户暂停
  jb2.holdForPreview()
  jb2.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host2).paused, true)
  jb2.ensurePlaying()
  await flush()
  assert.equal(lastEl(host2).paused, true, '用户暂停标记还在：ensurePlaying 不替它续播')
})

test('#73 hold 重复调用幂等（A 换 B 不放回）；release 在自由状态是空操作', async () => {
  const { jb, host } = await playingJukebox()
  jb.releaseFromPreview()
  assert.equal(lastEl(host).paused, false, '自由状态的 release 不改变任何东西')
  assert.equal(lastEl(host).playCalls, 1)
  jb.holdForPreview()
  jb.holdForPreview() // 第二次发生在已经暂停之后：不能把「放回意图」覆盖成假
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, false, '先前在播，两次 hold 之后放回仍然接着播')
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).playCalls, 2, '第二次 release 是空操作：不再多播一次')
})

test('#73 占用中：resume() / resume(true) / ensurePlaying() / play() 都不出声，release 之后才响', async () => {
  const { jb, host } = await playingJukebox()
  jb.holdForPreview()
  const before = host.elements.length
  jb.resume()
  jb.resume(true)
  jb.ensurePlaying()
  await flush()
  assert.equal(lastEl(host).paused, true)
  assert.equal(jb.getSnapshot().playing, false)
  jb.play('a') // 点选当前曲目：新元素建好，但不播
  await flush()
  assert.equal(host.elements.length, before + 1)
  assert.equal(lastEl(host).paused, true, '占用中点选：只建元素不播')
  assert.equal(jb.getSnapshot().startPending, false, '占用中没有「即将开播」')
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, false)
  assert.equal(jb.getSnapshot().playing, true)
})

test('#73 占用中：本来没在播的点唱机被 ensurePlaying()（主菜单手势重试）叫起来 → 也只记意图，放回时才响', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  await flush()
  jb.pause() // 自动播放被拦 / 让位之后的状态：非用户暂停
  jb.holdForPreview() // 此刻没在播：放回意图 = 假
  jb.ensurePlaying() // 主菜单 attemptAutoplay 的那一句
  await flush()
  assert.equal(lastEl(host).paused, true, '试听期间主菜单的重试不能把点唱机叫起来')
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, false, '试听一结束，被拦下的开播请求照办')
})

test('#73 占用中：next() 换曲只加载不播，放回后播新的那首', async () => {
  const { jb, host } = await playingJukebox(['a', 'b'])
  jb.holdForPreview()
  jb.next()
  await flush()
  assert.equal(jb.currentTrack?.id, 'b')
  assert.equal(lastEl(host).paused, true)
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, false)
})

test('#73 占用中：系统让位 pause()（进入游玩）→ 放回不接着播；回来由 ensurePlaying() 续播', async () => {
  const { jb, host } = await playingJukebox()
  jb.holdForPreview()
  jb.pause()
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, true, '游玩期间不会因试听结束而响起来')
  jb.ensurePlaying()
  await flush()
  assert.equal(lastEl(host).paused, false)
})

test('#73 占用中：用户暂停 pause(true) → 放回不接着播，用户暂停标记置真', async () => {
  const { jb, host } = await playingJukebox()
  jb.holdForPreview()
  jb.pause(true)
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, true)
  jb.ensurePlaying()
  await flush()
  assert.equal(lastEl(host).paused, true)
})

test('#73 加载窗口里被占用（换首后 load() 还在飞）：加载完成建好元素但不播，放回后播', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a') // 不 flush：load() 还在飞
  assert.equal(jb.getSnapshot().startPending, true)
  jb.holdForPreview()
  assert.equal(jb.getSnapshot().startPending, false, '占用把即将开播取消')
  await flush()
  assert.equal(host.elements.length, 1)
  assert.equal(lastEl(host).paused, true)
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, false)
})

test('#73 加载窗口里放回：还没加载完就 release → 加载完成后照常播', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a')])
  jb.play('a')
  jb.holdForPreview()
  jb.releaseFromPreview() // 同一个同步段内：加载仍在飞
  await flush()
  assert.equal(lastEl(host).paused, false)
})

test('#73 play() 已发出、还没兑现时被占用：取消那次播放，放回后重新播；挂起的 play() 兑现不会盖掉暂停', async () => {
  const { jb, host } = await playingJukebox()
  jb.pause()
  let openGate!: () => void
  lastEl(host).playGate = new Promise<void>((resolve) => (openGate = resolve))
  jb.resume() // play() 挂起
  await flush()
  assert.equal(jb.getSnapshot().startPending, true)
  jb.holdForPreview()
  openGate()
  await flush()
  assert.equal(jb.getSnapshot().playing, false, '挂起的 play() 兑现后不能把占用中的点唱机标成在播')
  assert.equal(lastEl(host).paused, true)
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, false)
})

test('#73 占用中元素放完（ended）：不在试听底下重播；放回时从预览起点接着播', async () => {
  const { jb, host } = await playingJukebox()
  jb.setSongSelectActive(true) // #91：放完回预览起点只属于选歌页（其它屏幕放完接下一首，见文末 #91 用例）
  const el = lastEl(host)
  jb.holdForPreview()
  const plays = el.playCalls
  el.fireEnded()
  await flush()
  assert.equal(el.playCalls, plays)
  jb.releaseFromPreview()
  await flush()
  assert.equal(el.paused, false)
})

test('#73 占用中 togglePlayPause()：按放回意图来回切（意图真 → 用户暂停；意图假 → 用户要播），快照 resumesAfterPreview 同步', async () => {
  const { jb, host } = await playingJukebox()
  jb.holdForPreview()
  assert.equal(jb.getSnapshot().resumesAfterPreview, true, '占用前在播：放回会接着播')
  assert.equal(jb.getSnapshot().playing, false)

  jb.togglePlayPause() // 意图真 → 用户暂停
  assert.equal(jb.getSnapshot().resumesAfterPreview, false)
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, true, '占用中用户按了暂停：放回不播')
  assert.equal(jb.getSnapshot().resumesAfterPreview, false, '放回之后快照不再带占用意图')

  jb.holdForPreview()
  assert.equal(jb.getSnapshot().resumesAfterPreview, false, '用户暂停过：占用时意图假')
  jb.togglePlayPause() // 意图假 → 用户要播（清用户暂停标记）
  assert.equal(jb.getSnapshot().resumesAfterPreview, true)
  assert.equal(lastEl(host).paused, true, '占用中不出声')
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, false, '放回时才响')
})

test('#73 占用中 prev()：播过 5 s 的重播只 seek 到 0 不出声，放回后从 0 接着播；不满 5 s 的换到上一首只加载不播', async () => {
  const { jb, host } = await playingJukebox(['a', 'b'])
  jb.next()
  await flush()
  assert.equal(jb.currentTrack?.id, 'b')
  const el = lastEl(host)
  el.currentTime = 12 // 秒：已过 restart_cutoff_point
  jb.holdForPreview()
  jb.prev()
  await flush()
  assert.equal(el.currentTime, 0)
  assert.equal(el.paused, true)
  assert.equal(jb.currentTrack?.id, 'b', '重播不换曲')
  jb.releaseFromPreview()
  await flush()
  assert.equal(el.paused, false)

  el.currentTime = 1
  jb.holdForPreview()
  jb.prev()
  await flush()
  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(lastEl(host).paused, true, '换到上一首：加载了但不出声')
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, false)
})

// 偏移向导（`OffsetWizard.svelte`）挂载时先 `previews.stop()` 再读快照：试听的放回把点唱机叫回「即将开播」，向导才看得见它并让位。
test('#73 偏移向导的顺序：占用中读快照看不见音乐；先放回（previews.stop()）再读，快照是即将开播，向导的暂停与恢复生效，之后不会有第二次放回把音乐叫起来', async () => {
  const { jb, host } = await playingJukebox()
  jb.holdForPreview()
  const blind = jb.getSnapshot()
  assert.equal(blind.playing || blind.startPending, false, '占用中：向导读到的是「没在播」，这就是旧顺序的缺口')

  jb.releaseFromPreview() // previews.stop()
  const snapshot = jb.getSnapshot()
  assert.equal(snapshot.playing || snapshot.startPending, true, '放回之后：即将开播，向导能看见')
  jb.pause() // 向导：jukeboxWasPlaying 为真 → 让位
  await flush()
  assert.equal(lastEl(host).paused, true, '向导开着：点唱机不响')
  jb.ensurePlaying() // 主菜单的手势重试在向导开着时由 isOverlayOpen('offsetWizard') 挡住；这里直接不调
  jb.resume() // 向导关闭：恢复
  await flush()
  assert.equal(lastEl(host).paused, false)
  assert.equal(lastEl(host).playCalls, 2, '开播一次、向导恢复一次；放回那次开播被向导的暂停取消，没有出过声')
})

// ---- #17 PR-1：结算页继续放的游玩音轨挂在点唱机上（`setExternalTrack`） ----

function fakeExternal(playing = true) {
  const log: string[] = []
  const ext = {
    log,
    playing,
    isPlaying: () => ext.playing,
    timeMs: () => 42_000,
    lengthMs: () => 180_000,
    pause: () => {
      ext.playing = false
      log.push('pause')
    },
    resume: () => {
      ext.playing = true
      log.push('resume')
    },
    stop: () => {
      ext.playing = false
      log.push('stop')
    },
    ended: new Set<() => void>(),
    onEnded: (l: () => void) => {
      ext.ended.add(l)
      return () => {
        ext.ended.delete(l)
      }
    },
  }
  return ext
}

test('结算页音轨：快照的 playing、位置与长度读它；播放 / 暂停按钮暂停与继续它、不碰点唱机自己的那条', async () => {
  const { host, jb } = await sequentialPlaying('a')
  jb.pause() // 进游玩让位
  jb.setTrackControlAllowed(true)
  const ext = fakeExternal()
  const seen: boolean[] = []
  jb.subscribe((s) => seen.push(s.playing))
  jb.setExternalTrack(ext)
  assert.equal(jb.getSnapshot().playing, true, '外部音轨在放，状态显示在播')
  assert.equal(jb.currentTimeMs(), 42_000)
  assert.equal(jb.currentLengthMs(), 180_000)
  const elements = host.elements.length
  jb.togglePlayPause()
  assert.deepEqual(ext.log, ['pause'])
  assert.equal(jb.getSnapshot().playing, false, '暂停后显示暂停')
  jb.togglePlayPause()
  assert.deepEqual(ext.log, ['pause', 'resume'])
  assert.equal(jb.getSnapshot().playing, true)
  assert.equal(host.elements.length, elements, '没有为它新建点唱机的元素')
  assert.deepEqual(seen.slice(-3), [true, false, true])
})

test('结算页音轨：下一首 / 上一首 / 点选队列项照常换曲（选中虽锁、挂着它时对外不算锁），同时停掉它；换曲只停一次', async () => {
  for (const action of ['next', 'prev', 'play'] as const) {
    const { jb } = await sequentialPlaying('b')
    jb.pause()
    jb.setSelectionLocked(true)
    jb.setTrackControlAllowed(true)
    const ext = fakeExternal()
    jb.setExternalTrack(ext)
    assert.equal(jb.getSnapshot().selectionLocked, false, `${action}：挂着时对外不显示锁`)
    if (action === 'play') jb.play('c')
    else jb[action]()
    await flush()
    assert.deepEqual(ext.log, ['stop'], `${action}：停掉结算页的音轨，只停一次`)
    assert.notEqual(jb.currentTrack?.id, 'b', `${action}：换到了点唱机的另一首`)
  }
})

test('结算页音轨：摘下之后锁恢复显示；控制音轨不被允许时（过渡加载页）暂停与换曲都无效', async () => {
  const { jb } = await sequentialPlaying('b')
  jb.pause()
  jb.setSelectionLocked(true)
  const ext = fakeExternal()
  jb.setExternalTrack(ext)
  jb.setTrackControlAllowed(false)
  jb.togglePlayPause()
  jb.next()
  assert.deepEqual(ext.log, [])
  assert.equal(jb.currentTrack?.id, 'b')
  jb.setExternalTrack(null)
  assert.equal(jb.getSnapshot().selectionLocked, true)
  assert.equal(jb.getSnapshot().playing, false)
})

test('结算页音轨：挂着时点唱机的「继续」继续的是它（当前音源），点唱机自己那首不起播', async () => {
  const { jb } = await sequentialPlaying('a')
  jb.pause()
  const ext = fakeExternal(false)
  jb.setExternalTrack(ext)
  jb.setTrackControlAllowed(true)
  jb.resume(true)
  await flush()
  assert.deepEqual(ext.log, ['resume'])
  assert.equal(jb.getSnapshot().playing, true)
})

test('结算页音轨自然放完：点唱机当场发状态变化，playing 变假（按钮马上切回「播放」）；摘下之后不再响应', async () => {
  const { jb } = await sequentialPlaying('a')
  jb.pause()
  const ext = fakeExternal()
  jb.setExternalTrack(ext)
  const seen: boolean[] = []
  jb.subscribe((s) => seen.push(s.playing))
  ext.playing = false // 时钟走到末尾，isPlaying 变假
  for (const l of [...ext.ended]) l()
  assert.deepEqual(seen, [false], '放完那一刻收到一次通知，playing 为假')
  jb.setExternalTrack(null)
  const before = seen.length
  for (const l of [...ext.ended]) l()
  assert.equal(ext.ended.size, 0, '摘下后取消了订阅')
  assert.equal(seen.length, before)
})

// ---- #17 PR-1：真实的 `JukeboxPlayer` + 真实的 `ResultsTrack`：外部音轨就是点唱机的「当前音源」 ----

function realClock(): ResultsTrackClock & { playing: boolean } {
  const c = {
    playing: true,
    durationMs: 100_000,
    currentRate: 1,
    get isPlaying() {
      return c.playing
    },
    getCurrentTimeMs: () => 10_000,
    pause() {
      c.playing = false
    },
    resume() {
      c.playing = true
    },
    setVolume() {},
    dispose() {},
  }
  return c
}

async function jukeboxWithResultsTrack() {
  const { host, jb } = await sequentialPlaying('b')
  jb.pause() // 进游玩让位（非用户）
  jb.setSelectionLocked(true)
  jb.setTrackControlAllowed(true) // 进结算页
  const track = new ResultsTrack(() => () => {})
  const clock = realClock()
  const off = wireResultsTrack({ track, jukebox: jb })
  track.adopt(clock, () => {})
  const ownPlaying = (): boolean => host.elements.some((e) => !e.paused)
  return { host, jb, track, clock, off, ownPlaying }
}

test('结算页的歌 + 试听占用：试听开始先暂停它、记下放回意图；放回时接着放这首结算页的歌，点唱机自己那首始终没出声（同 #74）', async () => {
  const { jb, clock, ownPlaying } = await jukeboxWithResultsTrack()
  assert.equal(jb.getSnapshot().playing, true)
  jb.holdForPreview()
  assert.equal(clock.playing, false, '试听占用时结算页的歌暂停')
  assert.equal(jb.getSnapshot().playing, false)
  assert.equal(jb.getSnapshot().resumesAfterPreview, true, '放回意图')
  jb.releaseFromPreview()
  await flush()
  assert.equal(clock.playing, true, '放回后接着放结算页的歌')
  assert.equal(ownPlaying(), false, '点唱机自己那首没被放起来')
})

test('结算页的歌 + 试听占用期间用户暂停：放回时不接着放', async () => {
  const { jb, clock } = await jukeboxWithResultsTrack()
  jb.holdForPreview()
  jb.togglePlayPause() // 占用中按「暂停」：意图改为不放回
  jb.releaseFromPreview()
  await flush()
  assert.equal(clock.playing, false)
})

test('结算页的歌 + 偏移向导：系统让位的 pause() / resume() 落在结算页的歌上，不放起点唱机自己那首', async () => {
  const { jb, clock, ownPlaying } = await jukeboxWithResultsTrack()
  const wasPlaying = jb.getSnapshot().playing || jb.getSnapshot().startPending // `OffsetWizard.svelte` 的判断
  assert.equal(wasPlaying, true)
  jb.pause()
  assert.equal(clock.playing, false, '向导开着，结算页的歌不压在节拍器上')
  jb.resume()
  await flush()
  assert.equal(clock.playing, true, '关向导后接着放结算页的歌')
  assert.equal(ownPlaying(), false, '不把旧歌放起来')
})

test('结算页的歌被用户暂停后回主菜单：用户暂停标记还在，自动开播（ensurePlaying）不会把点唱机的旧歌放起来', async () => {
  const { jb, track, ownPlaying } = await jukeboxWithResultsTrack()
  jb.togglePlayPause() // 用户暂停
  assert.equal(track.isPlaying(), false)
  track.stop() // 点「首页」
  jb.setSelectionLocked(false)
  jb.ensurePlaying() // 主菜单 `attemptAutoplay`
  await flush()
  assert.equal(jb.getSnapshot().playing, false)
  assert.equal(ownPlaying(), false)
})

test('结算页的歌在放时进度条不可拖（snapshot.seekable 为假），摘下后恢复；点「下一首」之后锁恢复显示、上一首 / 下一首按钮读到锁住', async () => {
  const { jb, track } = await jukeboxWithResultsTrack()
  assert.equal(jb.getSnapshot().seekable, false)
  assert.equal(jb.getSnapshot().selectionLocked, false, '挂着时导航可用')
  jb.next()
  await flush()
  assert.equal(track.active(), false, '下一首把它停掉')
  assert.equal(jb.getSnapshot().seekable, true)
  assert.equal(jb.getSnapshot().selectionLocked, true, '之后点唱机的锁照常显示，按钮据此禁用')
})

// -------------------------------------------------------------------------------------------
// #91：只有选歌页循环预览；其它屏幕（主菜单等）整首从 0 起播、放完接下一首整首。
// 官方：`SongSelect.cs:512-535` `beginLooping` / `endLooping`（`:734` 进屏、`:765` 离屏）只在选歌页期间
// 把轨道置为 `Looping` + `RestartPoint = previewTime`；`MusicController.cs:544-548` `onTrackCompleted`
// 在非 `Looping` 时 `NextTrack`。屏幕信号由 `setSongSelectActive()` 给（`App.svelte` 按 `screen.name === 'select'` 驱动）。
// -------------------------------------------------------------------------------------------

const PREVIEW_MS = 40000
const LENGTH_MS = 120000
const previewSeconds = previewStartMs(PREVIEW_MS, LENGTH_MS) / 1000

/** 预览点远离 0 的顺序队列 a、b、c（关掉洗牌，next 的落点可预期）。 */
function previewJukebox(songSelect: boolean): { jb: JukeboxPlayer; host: ReturnType<typeof makeFakeHost> } {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setSongSelectActive(songSelect)
  jb.setQueue(['a', 'b', 'c'].map((id) => ({ ...track(id), previewTime: PREVIEW_MS, lengthMs: LENGTH_MS })))
  jb.toggleShuffle()
  return { jb, host }
}

test('#91 选歌页：轮播选行（ensurePlaying）的起播位置是预览起点', async () => {
  const { jb, host } = previewJukebox(true)
  jb.ensurePlaying('a')
  await flush()
  assert.equal(lastEl(host).currentTime, previewSeconds)
  assert.equal(jb.currentStartMs(), previewSeconds * 1000)
})

test('#91 非选歌页：play / next / prev 换曲都从曲目的 0 起播（不是预览起点）', async () => {
  const { jb, host } = previewJukebox(false)
  jb.play('a')
  await flush()
  assert.equal(lastEl(host).currentTime, 0, 'play')
  assert.equal(jb.currentStartMs(), 0)
  jb.next()
  await flush()
  assert.equal(jb.currentTrack?.id, 'b')
  assert.equal(lastEl(host).currentTime, 0, 'next')
  jb.prev() // 当前元素还在 0 附近（< 5 s）：走上一首而不是重播
  await flush()
  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(lastEl(host).currentTime, 0, 'prev')
  assert.equal(lastEl(host).paused, false)
})

test('#91 选歌页：放完（ended）回预览起点，同一元素重播，不换曲', async () => {
  const { jb, host } = previewJukebox(true)
  jb.play('a')
  await flush()
  const el = lastEl(host)
  el.currentTime = 119.9
  const elementCount = host.elements.length
  el.fireEnded()
  await flush()
  assert.equal(el.currentTime, previewSeconds)
  assert.equal(el.playCalls, 2)
  assert.equal(host.elements.length, elementCount, '没有换元素')
  assert.equal(jb.currentTrack?.id, 'a')
})

test('#91 非选歌页：放完（ended）接队列下一首，整首从 0 放，旧元素不重播', async () => {
  const { jb, host } = previewJukebox(false)
  jb.play('a')
  await flush()
  const first = lastEl(host)
  first.currentTime = 119.9
  first.fireEnded()
  await flush()
  assert.equal(jb.currentTrack?.id, 'b')
  const second = lastEl(host)
  assert.notEqual(second, first)
  assert.equal(second.currentTime, 0)
  assert.equal(second.paused, false)
  assert.equal(first.playCalls, 1, '旧元素没有被重播')
  assert.equal(jb.getSnapshot().playing, true)
  assert.equal(jb.currentStartMs(), 0)
  // 队列走到头回绕到第一首
  second.fireEnded()
  await flush()
  lastEl(host).fireEnded()
  await flush()
  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(lastEl(host).currentTime, 0)
})

test('#91 选歌页 -> 主菜单，曲目正在放：不回卷到预览起点，放到自然结束再接下一首整首', async () => {
  const { jb, host } = previewJukebox(true)
  jb.play('a')
  await flush()
  const el = lastEl(host)
  el.currentTime = 77.5 // 放到了中段
  const plays = el.playCalls
  const elementCount = host.elements.length
  jb.setSongSelectActive(false) // 离开选歌页（官方 `endLooping`：只关循环，不动位置）
  assert.equal(el.currentTime, 77.5, '没有回卷')
  assert.equal(el.playCalls, plays)
  assert.equal(host.elements.length, elementCount)
  assert.equal(el.paused, false, '继续在放')
  el.fireEnded()
  await flush()
  assert.equal(jb.currentTrack?.id, 'b', '放完接下一首')
  assert.equal(lastEl(host).currentTime, 0, '整首从 0')
  assert.equal(lastEl(host).paused, false)
})

test('#91 主菜单 -> 选歌页：在放的整首不被拉去预览起点；放完时按选歌页回预览起点循环', async () => {
  const { jb, host } = previewJukebox(false)
  jb.play('a')
  await flush()
  const el = lastEl(host)
  el.currentTime = 30
  jb.setSongSelectActive(true)
  assert.equal(el.currentTime, 30, '官方 `beginLooping` 只设 RestartPoint / Looping，不 seek')
  el.fireEnded()
  await flush()
  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(el.currentTime, previewSeconds)
  assert.equal(el.playCalls, 2)
})

test('#91 非选歌页 + 试听占用中放完（ended）：照样排下一首但不出声；放回时下一首整首从 0 起放', async () => {
  const { jb, host } = previewJukebox(false)
  jb.play('a')
  await flush()
  const first = lastEl(host)
  jb.holdForPreview()
  const firstPlays = first.playCalls
  first.fireEnded()
  await flush()
  assert.equal(first.playCalls, firstPlays, '不在试听底下重播')
  assert.equal(jb.currentTrack?.id, 'b')
  const second = lastEl(host)
  assert.notEqual(second, first)
  assert.equal(second.playCalls, 0, '占用期间不出声')
  jb.releaseFromPreview()
  await flush()
  assert.equal(second.paused, false)
  assert.equal(second.currentTime, 0)
})

test('#91 非选歌页 + 换曲被锁（官方 `!AllowTrackControl`）：放完不换曲也不重播，快照 playing 变假', async () => {
  const { jb, host } = previewJukebox(false)
  jb.play('a')
  await flush()
  const el = lastEl(host)
  jb.setTrackControlAllowed(false)
  const elementCount = host.elements.length
  el.fireEnded()
  await flush()
  assert.equal(host.elements.length, elementCount)
  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(el.playCalls, 1)
  assert.equal(jb.getSnapshot().playing, false)
})

// #91 评审：顺播（非选歌页 `ended`）遇到下一首加载失败时自动跳到再下一首，最多试完一轮队列；手动换曲不自动跳。
async function settleChain(): Promise<void> {
  for (let i = 0; i < 20; i++) await flush()
}

function countingTrack(id: string, fails: boolean): { track: JukeboxTrack; loads: () => number } {
  let n = 0
  const base = { ...track(id), previewTime: PREVIEW_MS, lengthMs: LENGTH_MS }
  return {
    track: {
      ...base,
      load: () => {
        n++
        return fails ? Promise.reject(new Error('archive evicted')) : base.load()
      },
    },
    loads: () => n,
  }
}

test('#91 顺播：下一首加载失败，放完第一首后跳到第三首', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const a = countingTrack('a', false)
  const b = countingTrack('b', true)
  const c = countingTrack('c', false)
  jb.setQueue([a.track, b.track, c.track])
  jb.toggleShuffle()
  jb.play('a')
  await settleChain()
  lastEl(host).fireEnded()
  await settleChain()
  assert.equal(b.loads(), 1, '试过第二首')
  assert.equal(jb.currentTrack?.id, 'c')
  assert.equal(jb.getSnapshot().playing, true)
  assert.equal(lastEl(host).currentTime, 0)
})

test('#91 顺播：整轮都加载失败，停下（playing 为假）且不再继续尝试', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  let fail = false
  const mk = (id: string): { track: JukeboxTrack; loads: () => number } => {
    let n = 0
    const base = { ...track(id), previewTime: PREVIEW_MS, lengthMs: LENGTH_MS }
    return { track: { ...base, load: () => { n++; return fail ? Promise.reject(new Error('gone')) : base.load() } }, loads: () => n }
  }
  const [a, b, c] = [mk('a'), mk('b'), mk('c')]
  jb.setQueue([a.track, b.track, c.track])
  jb.toggleShuffle()
  jb.play('a')
  await settleChain()
  fail = true
  const before = a.loads() + b.loads() + c.loads()
  lastEl(host).fireEnded()
  await settleChain()
  const after = a.loads() + b.loads() + c.loads()
  assert.equal(after - before, 3, '最多试完一轮队列（b、c、回到 a）')
  assert.equal(jb.getSnapshot().playing, false)
  await settleChain()
  assert.equal(a.loads() + b.loads() + c.loads(), after, '停下后不再继续尝试')
})

test('#91 手动 next() 遇到加载失败不自动跳（行为不变）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const a = countingTrack('a', false)
  const b = countingTrack('b', true)
  const c = countingTrack('c', false)
  jb.setQueue([a.track, b.track, c.track])
  jb.toggleShuffle()
  jb.play('a')
  await settleChain()
  jb.next()
  await settleChain()
  assert.equal(b.loads(), 1)
  assert.equal(c.loads(), 0, '用户手动切歌：失败就停在那首')
  assert.equal(jb.currentTrack?.id, 'b')
})

// -------------------------------------------------------------------------------------------
// 点唱机四个顽疾（产品裁定，有意偏离官方）：
//   · 目标不在队列里时先 upsert 再起播（`ensurePlaying(id, track)`、`upsertQueueEntry`），不再静默丢；
//   · 主动操作（`play(id)` / `next()` / `prev()`）一律从 0:00 起播，只有选歌页轮播选行（`ensurePlaying(id)`）才从预览点起；
//   · 「上一首」的 5 秒阈值按本次起播后已播时长判，不按绝对位置；
//   · 加载中 / 试听让位中，播放暂停钮的语义是「暂停」：`togglePlayPause()` 取消开播意图。
// -------------------------------------------------------------------------------------------

test('upsert：ensurePlaying(id, track) 遇到不在队列里的目标，先入队再起播，不静默丢', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.ensurePlaying('z') // 没给曲目、队列里又没有：什么也做不了（调用方有责任带上曲目）
  assert.equal(jb.getSnapshot().currentIndex, -1)
  jb.ensurePlaying('z', track('z'))
  await flush()
  assert.equal(jb.currentTrack?.id, 'z')
  assert.equal(jb.getSnapshot().queue.length, 3)
  assert.equal(jb.getSnapshot().playing, true)
})

test('upsert：upsertQueueEntry 已有同 id 就原位替换，没有就追加；追加不打断当前这一轮洗牌（一轮内每首恰好一次，含新追加的）', async () => {
  const host = makeFakeHost()
  let seed = 7
  const jb = new JukeboxPlayer(host, () => ((seed = (seed * 48271) % 2147483647) / 2147483647))
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.play('a')
  await flush()
  const queueBefore = jb.getSnapshot().queue
  jb.upsertQueueEntry({ ...track('b'), title: 'B2' })
  assert.equal(jb.getSnapshot().queue.length, 3, '同 id 原位替换')
  assert.equal(jb.getSnapshot().queue.find((t) => t.id === 'b')?.title, 'B2')
  jb.upsertQueueEntry(track('d'))
  assert.equal(jb.getSnapshot().queue.length, 4)
  assert.equal(jb.currentTrack?.id, 'a', '追加不换当前曲目')
  assert.notEqual(jb.getSnapshot().queue, queueBefore)
  const seen = new Set<string>(['a'])
  for (let i = 0; i < 3; i++) {
    jb.next()
    seen.add(jb.currentTrack!.id)
  }
  assert.deepEqual([...seen].sort(), ['a', 'b', 'c', 'd'], '从 a 起走 3 步恰好覆盖全部四首')
})

test('addMissing：只追加队列里没有的曲目，已有的条目（含用户选的具体难度）与当前曲目、播放状态都不动', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([{ ...track('a'), diffKey: 'picked.osu' }, track('b')])
  jb.play('a')
  await flush()
  jb.addMissing([{ ...track('a'), diffKey: 'rep.osu' }, track('b'), track('c')])
  const q = jb.getSnapshot().queue
  assert.deepEqual(q.map((t) => t.id), ['a', 'b', 'c'])
  assert.equal(q[0]!.diffKey, 'picked.osu', '已有的 a 不被代表难度冲掉')
  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(jb.getSnapshot().playing, true)
  const same = jb.getSnapshot().queue
  jb.addMissing([track('a'), track('c')])
  assert.equal(jb.getSnapshot().queue, same, '没有新的就不动队列（不换引用、不重洗）')
})

test('setQueue 之外的写入口：队列里正在被 retainPresent 标缺的曲目被 upsert 回来，就不再算缺', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  jb.retainPresent(new Set(['b'])) // a 正在播：留着，标缺
  jb.upsertQueueEntry(track('a')) // 重新导入同一集合
  jb.next()
  jb.next()
  await flush()
  assert.ok(['a', 'b'].includes(jb.currentTrack!.id))
  assert.equal(jb.getSnapshot().queue.length, 2)
})

test('主动操作从 0:00 起播：选歌页上 play(id) / next() / prev() 都是 0，只有 ensurePlaying(id)（轮播选行）从预览点起', async () => {
  const { jb, host } = previewJukebox(true)
  jb.ensurePlaying('a')
  await flush()
  assert.equal(lastEl(host).currentTime, previewSeconds, '轮播选行：预览点')
  jb.play('b')
  await flush()
  assert.equal(lastEl(host).currentTime, 0, 'play(id)：浮层点曲目')
  assert.equal(jb.currentStartMs(), 0)
  jb.next()
  await flush()
  assert.equal(jb.currentTrack?.id, 'c')
  assert.equal(lastEl(host).currentTime, 0, 'next()')
  jb.prev()
  await flush()
  assert.equal(jb.currentTrack?.id, 'b')
  assert.equal(lastEl(host).currentTime, 0, 'prev()')
  jb.play('a', 'screen') // 进选歌页时对当前曲目重开（SongSelect 的 enter 路径）：照屏幕走，预览点
  await flush()
  assert.equal(lastEl(host).currentTime, previewSeconds)
})

test('上一首：5 秒阈值按本次起播后已播时长判——选歌页从预览点（≈40 s）起播，刚起播按上一首真的切到上一首', async () => {
  const { jb, host } = previewJukebox(true)
  jb.ensurePlaying('b')
  await flush()
  const el = lastEl(host)
  assert.equal(el.currentTime, previewSeconds)
  jb.prev() // 已播 0 秒
  await flush()
  assert.equal(jb.currentTrack?.id, 'a', '起播不到 5 秒：切到上一首')

  jb.ensurePlaying('c')
  await flush()
  const el2 = lastEl(host)
  el2.currentTime = previewSeconds + 6 // 本次起播后播了 6 秒
  jb.prev()
  assert.equal(jb.currentTrack?.id, 'c', '起播 ≥ 5 秒：重播当前')
  assert.equal(el2.currentTime, 0, '重播 seek 到 0')
  jb.prev() // 重播后计时基准归零：刚重播，不满 5 秒
  await flush()
  assert.equal(jb.currentTrack?.id, 'b', '重播后紧接着再按：真的切到上一首')
})

test('上一首：选歌页循环回绕到预览点后计时基准跟着回到预览点；基准之前的位置回退到官方的绝对位置判据', async () => {
  const { jb, host } = previewJukebox(true)
  jb.ensurePlaying('b')
  await flush()
  const el = lastEl(host)
  el.currentTime = LENGTH_MS / 1000 - 0.1
  el.fireEnded() // 循环：回到预览点
  await flush()
  assert.equal(el.currentTime, previewSeconds)
  el.currentTime = previewSeconds + 2 // 本轮循环播了 2 秒（绝对位置远大于 5 s）
  jb.prev()
  await flush()
  assert.equal(jb.currentTrack?.id, 'a', '本轮循环不到 5 秒：切歌（绝对位置不再算）')

  jb.ensurePlaying('c')
  await flush()
  const el2 = lastEl(host)
  el2.currentTime = 9 // 用户把进度条拖到起播点之前，9 s ≥ 5 s
  jb.prev()
  assert.equal(jb.currentTrack?.id, 'c')
  assert.equal(el2.currentTime, 0, '起播点之前的位置按绝对位置判：≥ 5 秒重播')
  el2.currentTime = 2
  jb.prev()
  await flush()
  assert.equal(jb.currentTrack?.id, 'b', '起播点之前、不满 5 秒：切歌')
})

test('播放/暂停钮：加载窗口里（startPending）togglePlayPause 是「暂停」——取消开播意图，加载完成后不响', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const slow = slowTrack('slow')
  jb.setQueue([slow.track])
  jb.play('slow')
  assert.equal(jb.getSnapshot().startPending, true)
  jb.togglePlayPause()
  assert.equal(jb.getSnapshot().startPending, false, '点暂停 = 取消开播意图')
  slow.finish()
  await flush()
  assert.equal(host.elements.at(-1)!.playCalls, 0)
  assert.equal(jb.getSnapshot().playing, false)
  jb.togglePlayPause() // 之后再点才是播放
  await flush()
  assert.equal(jb.getSnapshot().playing, true)
})

test('播放/暂停钮：play() 已发出、还没兑现（confirming）时 togglePlayPause 同样是暂停', async () => {
  const { jb, host } = await playingJukebox(['a'])
  jb.pause(true)
  const el = lastEl(host)
  let release!: () => void
  el.playGate = new Promise<void>((r) => (release = r))
  jb.resume(true)
  await Promise.resolve()
  assert.equal(jb.getSnapshot().startPending, true)
  jb.togglePlayPause()
  assert.equal(jb.getSnapshot().startPending, false)
  release()
  await flush()
  assert.equal(jb.getSnapshot().playing, false)
})

test('播放/暂停钮：试听让位中（resumesAfterPreview）togglePlayPause 清掉放回意图，放回后不响', async () => {
  const { jb, host } = await playingJukebox(['a'])
  jb.holdForPreview()
  assert.equal(jb.getSnapshot().resumesAfterPreview, true)
  jb.togglePlayPause()
  assert.equal(jb.getSnapshot().resumesAfterPreview, false)
  jb.releaseFromPreview()
  await flush()
  assert.equal(lastEl(host).paused, true)
})

// -------------------------------------------------------------------------------------------
// 点唱机队列 = 整座库：选歌页的搜索 / 筛选 / 模式只决定队列的前缀顺序，不裁小队列（官方 `MusicController.getBeatmapSets()`，`MusicController.cs:459-464`）。
// -------------------------------------------------------------------------------------------

function libRow(setId: string, file: string, storeFiles: readonly string[] = [file]): SongSelectRow {
  return {
    set: { id: setId, sets: storeFiles.map((f) => ({ difficultyFilename: f })) },
    diff: { difficultyFilename: file },
  } as unknown as SongSelectRow
}

test('队列 = 整座库：通过筛选的集合在前（代表难度、显示顺序），被筛掉的集合补在后面，每个集合恰好一条', () => {
  const visible = [libRow('s2', 's2-b.osu', ['s2-a.osu', 's2-b.osu'])] // 搜索只剩 s2，它的代表难度是存储顺序最靠前的那一行（此处传入的就是代表行）
  const nonHidden = [libRow('s1', 's1-a.osu'), libRow('s2', 's2-b.osu', ['s2-a.osu', 's2-b.osu']), libRow('s3', 's3-a.osu')]
  const everything = [...nonHidden, libRow('s4', 's4-hidden.osu')] // s4 的难度全被软隐藏：集合仍在库里，仍在队列里
  const queue = jukeboxLibraryQueue(visible, nonHidden, everything)
  assert.deepEqual(queue.map((r) => r.set.id), ['s2', 's1', 's3', 's4'])
  assert.equal(queue.find((r) => r.set.id === 's2')!.diff.difficultyFilename, 's2-b.osu', '前缀沿用传入的代表行，不被后面的层改写')
  assert.equal(queue.length, new Set(queue.map((r) => r.set.id)).size)
})

test('队列 = 整座库：什么都没筛到（visible 为空）时队列仍是全库；库为空时队列为空', () => {
  const nonHidden = [libRow('s1', 's1-a.osu'), libRow('s2', 's2-a.osu')]
  assert.deepEqual(jukeboxLibraryQueue([], nonHidden, nonHidden).map((r) => r.set.id), ['s1', 's2'])
  assert.deepEqual(jukeboxLibraryQueue([], [], []), [])
})

// ---- #87 漫游电台：整库队列（#99）收起来、电台期间库的改动落在收起来的那份上、出电台原样放回 ----

function radioPort(): { port: import('./jukebox.ts').JukeboxRadioPort; ended: number; nexts: number; toggles: number } {
  const calls = { ended: 0, nexts: 0, toggles: 0 }
  const port = {
    onEnded: () => void calls.ended++,
    onNext: () => void calls.nexts++,
    onBufferingToggle: () => void calls.toggles++,
  }
  return Object.assign(calls, { port })
}

test('#87 电台：进电台收起整库队列；电台期间 retainPresent / addMissing / setQueue 改的是收起来的那份；出电台放回，电台曲目从不进库队列', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.toggleShuffle() // 顺序模式
  jb.play('b')
  await flush()
  const { port } = radioPort()
  jb.enterRadio(port)
  assert.equal(jb.getSnapshot().radio, true)
  assert.deepEqual(jb.getSnapshot().queue, [], '电台队列是空的，直到控制器放上在播的那张')

  assert.equal(await jb.playRadio(track('roam:1'), 0), true)
  assert.deepEqual(jb.getSnapshot().queue.map((t) => t.id), ['roam:1'])

  jb.retainPresent(new Set(['a', 'b'])) // 库里删了 c
  jb.addMissing([track('a'), track('b'), track('d')]) // 库里进了 d
  assert.deepEqual(jb.getSnapshot().queue.map((t) => t.id), ['roam:1'], '电台队列不被库的同步碰')
  assert.equal(jb.currentTrack?.id, 'roam:1')

  jb.exitRadio({ keepSounding: false })
  const snap = jb.getSnapshot()
  assert.equal(snap.radio, false)
  assert.deepEqual(snap.queue.map((t) => t.id), ['a', 'b', 'd'], '库的改动都落在收起来的整库队列上')
  assert.equal(jb.currentTrack?.id, 'b', '当前位置原样放回')
  assert.equal(snap.shuffled, false)
  assert.ok(!snap.queue.some((t) => t.id.startsWith('roam:')))
})

test('#87 电台：电台期间 setQueue（选歌页之外的写入口）也进收起来的那份，不换掉电台的那张', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  const { port } = radioPort()
  jb.enterRadio(port)
  await jb.playRadio(track('roam:1'), 0)
  jb.setQueue([track('x'), track('y')])
  assert.equal(jb.currentTrack?.id, 'roam:1')
  jb.exitRadio({ keepSounding: false })
  assert.deepEqual(jb.getSnapshot().queue.map((t) => t.id), ['x', 'y'])
})

test('#87 电台：放完交给端口（会话按「听过」前进），不在库队列里步进；「下一首」也交给端口', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  const calls = radioPort()
  jb.enterRadio(calls.port)
  await jb.playRadio(track('roam:1'), 0)
  const el = host.elements.at(-1)!
  el.fireEnded()
  assert.equal(calls.ended, 1)
  assert.equal(jb.currentTrack?.id, 'roam:1', '没有在电台队列里换曲')
  assert.equal(host.elements.length, 1, '没有起下一首的元素（下一张由控制器放）')
  jb.next()
  assert.equal(calls.nexts, 1)
})

test('#87 电台（Q7）：「上一首」= 这一首从头放，不换曲', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const { port } = radioPort()
  jb.enterRadio(port)
  await jb.playRadio(track('roam:1', 0, 120_000), 0)
  await flush()
  const el = host.elements.at(-1)!
  el.currentTime = 1.5 // 刚起播 1.5 s：普通点唱机这里会切到上一首，电台照样从头放
  jb.prev()
  assert.equal(el.currentTime, 0)
  assert.equal(jb.currentTrack?.id, 'roam:1')
  assert.equal(host.elements.length, 1)
})

test('#87 电台：playRadio 的起点在建元素那一刻求值（缓冲转正时接上试听此刻的位置）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const { port } = radioPort()
  jb.enterRadio(port)
  let position = 1000
  const started = jb.playRadio(track('roam:1', 0, 120_000), () => 40_000 + position)
  position = 7000 // 加载期间试听又放了一段
  await started
  assert.equal(host.elements.at(-1)!.currentTime, 47)
})

test('#87 电台：缓冲中只显示（标题、长度、进度），不建元素；播放键交给端口（暂停 / 接着放试听）', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const calls = radioPort()
  jb.enterRadio(calls.port)
  jb.showRadio(track('roam:2', 0, 90_000), { progress: 0.4, sounding: true })
  const snap = jb.getSnapshot()
  assert.equal(snap.radioBuffering?.progress, 0.4)
  assert.equal(snap.playing, true, '试听在顶着就算在放')
  assert.equal(snap.seekable, false)
  assert.equal(jb.currentLengthMs(), 90_000)
  assert.equal(jb.currentTimeMs(), 0)
  assert.equal(host.elements.length, 0)
  jb.togglePlayPause()
  assert.equal(calls.toggles, 1)
})

test('#87 电台（Q6 主菜单）：出电台时那首在响就放完：挂在库里当前曲目之后，放完接库里的下一首，之后从队列里拿掉', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.toggleShuffle()
  jb.play('a')
  await flush()
  const { port } = radioPort()
  jb.enterRadio(port)
  await jb.playRadio(track('roam:1'), 0)
  await flush()
  const radioEl = host.elements.at(-1)!
  jb.exitRadio({ keepSounding: true })
  assert.equal(jb.currentTrack?.id, 'roam:1', '电台那首照常放')
  assert.equal(jb.getSnapshot().playing, true)
  assert.equal(radioEl.pauseCalls, 0)
  radioEl.fireEnded()
  await flush()
  assert.equal(jb.currentTrack?.id, 'b', '放完接库里 a 之后的那首')
  assert.deepEqual(jb.getSnapshot().queue.map((t) => t.id), ['a', 'b', 'c'], '电台那首离开当前位置即被拿掉')
})

test('#87 电台（Q6 选歌页）：出电台不留电台那首：元素拆掉，库队列原样', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  const { port } = radioPort()
  jb.enterRadio(port)
  await jb.playRadio(track('roam:1'), 0)
  await flush()
  const radioEl = host.elements.at(-1)!
  jb.exitRadio({ keepSounding: false })
  assert.equal(radioEl.src, null, '电台的元素释放了')
  assert.equal(jb.getSnapshot().playing, false)
  assert.equal(jb.currentTrack?.id, 'a')
  assert.deepEqual(jb.getSnapshot().queue.map((t) => t.id), ['a', 'b'])
})

test('#87 电台：还没放过电台就出来（漫游台只试听过），库里那首的元素不动', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  const libEl = host.elements.at(-1)!
  const { port } = radioPort()
  jb.enterRadio(port)
  jb.exitRadio({ keepSounding: true })
  assert.notEqual(libEl.src, null)
  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(jb.getSnapshot().playing, true)
})

test('#120 电台缓冲转正的交叉淡化：试听占着时建好的电台元素不出声；fadeInRadio 现在就起播（兑现为真），之后试听放回不再重复起播、也不暂停它', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  const { port } = radioPort()
  jb.enterRadio(port)
  jb.holdForPreview() // 缓冲中试听顶着
  assert.equal(await jb.playRadio(track('roam:1', 0, 120_000), 30_000), true)
  const el = host.elements.at(-1)!
  assert.equal(el.playCalls, 0, '试听占着：只建元素，不出声')
  assert.equal(await jb.fadeInRadio(280), true)
  assert.equal(el.playCalls, 1)
  assert.equal(jb.getSnapshot().playing, true)
  jb.releaseFromPreview() // 试听淡出后停下、放回
  await flush()
  assert.equal(el.playCalls, 1, '放回不再起播一次')
  assert.equal(el.pauseCalls, 0)
  assert.equal(jb.getSnapshot().playing, true)
})

test('#120 fadeInRadio：起播被拒兑现为假；不在电台里、没有电台元素也为假', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  assert.equal(await jb.fadeInRadio(280), false, '不在电台里')
  const { port } = radioPort()
  jb.enterRadio(port)
  assert.equal(await jb.fadeInRadio(280), false, '还没有电台元素')
  jb.holdForPreview()
  await jb.playRadio(track('roam:1'), 0)
  host.elements.at(-1)!.nextPlayError = new DOMException('blocked', 'NotAllowedError')
  assert.equal(await jb.fadeInRadio(280), false)
  assert.equal(jb.getSnapshot().playing, false)
})

// ---- #199 漫游电台的续播、跨屏带着走与交叉淡化（`adoptRadio`、`exitRadio` 认回库、`playRadio` 的 `crossfadeMs`）----

/** 假时钟：`advance(ms)` 推进并跑到点的计时器（交叉淡化走完后的释放）。 */
function fakeClock(): { clock: import('./jukebox.ts').JukeboxClock; advance: (ms: number) => void } {
  let now = 0
  let seq = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    clock: {
      now: () => now,
      setTimeout: (fn, ms) => {
        timers.set(++seq, { at: now + ms, fn })
        return seq
      },
      clearTimeout: (h) => void timers.delete(h as number),
    },
    advance(ms) {
      now += ms
      for (const [id, t] of [...timers]) {
        if (t.at > now) continue
        timers.delete(id)
        t.fn()
      }
    },
  }
}

/** 加载要等 `release()` 才兑现的曲目（交叉淡化：加载期间上一首照响）。 */
function gatedTrack(id: string, lengthMs = 120_000): { track: JukeboxTrack; release: () => void } {
  let release: () => void = () => {}
  const loaded = new Promise<JukeboxLoadedTrack>((resolve) => {
    release = () => resolve({ audioBytes: new Uint8Array([9]), controlPoints: fakeControlPoints })
  })
  return { track: { ...track(id, 0, lengthMs), load: () => loaded }, release: () => release() }
}

const laneRows = (jb: JukeboxPlayer): [string, string | null, number][] => jb.audioLanes().map((l) => [l.role, l.trackId, Math.round(l.volume * 100) / 100])

test('#199 进电台时库里那首在响：playRadio 带 crossfadeMs 时加载期间它照响，新的一首起播后两边同时走斜坡（0→1 / 1→0），走完释放旧元素', async () => {
  const host = makeFakeHost()
  const c = fakeClock()
  const jb = new JukeboxPlayer(host, Math.random, c.clock)
  jb.setQueue([track('a', 0, 120_000), track('b')])
  jb.play('a')
  await flush()
  const libEl = host.elements.at(-1)!
  libEl.currentTime = 42
  jb.enterRadio(radioPort().port)
  const g = gatedTrack('roam:1')
  const started = jb.playRadio(g.track, 0, { crossfadeMs: 280 })
  await flush()
  assert.equal(libEl.pauseCalls, 0, '加载期间库里那首不停')
  assert.deepEqual(laneRows(jb), [['retiring', 'a', 1]])
  assert.equal(jb.sounding(), true)
  g.release()
  assert.equal(await started, true)
  await flush()
  const radioEl = host.elements.at(-1)!
  assert.notEqual(radioEl, libEl)
  assert.equal(radioEl.playCalls, 1)
  assert.deepEqual(laneRows(jb), [['retiring', 'a', 1], ['current', 'roam:1', 0]], '起播那一刻：旧的满音量、新的从 0 起')
  assert.equal(jb.audioLanes()[0]!.timeMs, 42_000, '淡出中的那首接着自己的位置响')
  c.advance(140)
  assert.deepEqual(laneRows(jb), [['retiring', 'a', 0.5], ['current', 'roam:1', 0.5]])
  assert.equal(libEl.pauseCalls, 0)
  c.advance(140)
  assert.deepEqual(laneRows(jb), [['current', 'roam:1', 1]], '走完：只剩新的一首，满音量')
  assert.equal(libEl.paused, true)
  assert.equal(libEl.src, null, '旧元素释放了')
  assert.equal(host.srcHoldersAtRevoke.every((n) => n === 0), true, '撤销 URL 时没有元素还拿着它')
})

test('#199 交叉淡化：没要 crossfadeMs 时照旧一刀切；加载期间按暂停，等着淡出的上一首一起停', async () => {
  const host = makeFakeHost()
  const c = fakeClock()
  const jb = new JukeboxPlayer(host, Math.random, c.clock)
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  const libEl = host.elements.at(-1)!
  jb.enterRadio(radioPort().port)
  await jb.playRadio(track('roam:1'), 0)
  assert.equal(libEl.src, null, '不带 crossfadeMs：上一首当场释放')

  const host2 = makeFakeHost()
  const jb3 = new JukeboxPlayer(host2, Math.random, c.clock)
  jb3.setQueue([track('a')])
  jb3.play('a')
  await flush()
  const el = host2.elements.at(-1)!
  jb3.enterRadio(radioPort().port)
  const g = gatedTrack('roam:2')
  const started = jb3.playRadio(g.track, 0, { crossfadeMs: 280 })
  await flush()
  assert.equal(el.pauseCalls, 0)
  jb3.pause(true)
  assert.equal(el.paused, true, '用户暂停：淡出中的那首也停')
  assert.equal(el.src, null)
  assert.equal(jb3.sounding(), false)
  g.release()
  await started
  assert.equal(host2.elements.at(-1)!.playCalls, 0, '加载完也不出声（窗口里暂停过）')
})

test('#199 续播：离开漫游时留下在响的电台曲目，回到漫游台对上同一张卡：adoptRadio 接过去，同一个元素、位置不动、不重放；放完照常交给会话', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  const first = radioPort()
  jb.enterRadio(first.port)
  await jb.playRadio(track('roam:1', 0, 120_000), 0)
  await flush()
  const el = host.elements.at(-1)!
  el.currentTime = 33
  jb.exitRadio({ keepSounding: true })
  assert.equal(jb.currentTrack?.id, 'roam:1')
  const second = radioPort()
  jb.enterRadio(second.port)
  assert.equal(jb.adoptRadio(track('roam:2')), false, '别的卡认不上')
  assert.equal(jb.adoptRadio(track('roam:1', 0, 120_000)), true)
  assert.equal(host.elements.length, 1, '没有新建元素')
  assert.equal(el.currentTime, 33, '从当前进度接着放')
  assert.equal(el.pauseCalls, 0)
  assert.equal(jb.currentTrack?.id, 'roam:1')
  assert.equal(jb.getSnapshot().radio, true)
  assert.equal(jb.getSnapshot().playing, true)
  el.fireEnded()
  assert.equal(second.ended, 1, '接过去的这首放完交给会话')
})

test('#199 续播：主菜单 / 选歌页正放着库里这一首（libraryTrack 认得上）：进电台直接接过去；系统让位过的接着放，用户暂停过的保持暂停', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a', 0, 120_000), track('b')])
  jb.play('a')
  await flush()
  const el = host.elements.at(-1)!
  el.currentTime = 50
  const p = radioPort()
  jb.enterRadio(p.port)
  const radioTrack: JukeboxTrack = { ...track('roam:7', 0, 120_000), libraryTrack: track('a', 0, 120_000) }
  assert.equal(jb.adoptRadio(radioTrack), true)
  assert.equal(host.elements.length, 1)
  assert.equal(el.currentTime, 50)
  assert.equal(jb.currentTrack?.id, 'roam:7')
  el.fireEnded()
  assert.equal(p.ended, 1, '库里那首放完同样交给会话（读此刻的标记）')

  const host2 = makeFakeHost()
  const jb2 = new JukeboxPlayer(host2)
  jb2.setQueue([track('a')])
  jb2.play('a')
  await flush()
  jb2.pause() // 系统让位
  jb2.enterRadio(radioPort().port)
  assert.equal(jb2.adoptRadio({ ...track('roam:7'), libraryTrack: track('a') }), true)
  await flush()
  assert.equal(jb2.getSnapshot().playing, true, '系统让位的接着放')

  const host3 = makeFakeHost()
  const jb3 = new JukeboxPlayer(host3)
  jb3.setQueue([track('a')])
  jb3.play('a')
  await flush()
  jb3.pause(true)
  jb3.enterRadio(radioPort().port)
  assert.equal(jb3.adoptRadio({ ...track('roam:7'), libraryTrack: track('a') }), true)
  await flush()
  assert.equal(jb3.getSnapshot().playing, false, '用户暂停的保持暂停')
  assert.equal(new JukeboxPlayer(makeFakeHost()).adoptRadio(track('roam:7')), false, '不在电台里')
})

test('#199 出电台留下在响的那首：库里也有这一集时认回库队列里那一项（当前位置指向它、换成这张难度的身份、不算「已不在库里」）；选歌页对它 ensurePlaying 是空操作', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b'), track('c')])
  jb.toggleShuffle()
  jb.play('a')
  await flush()
  jb.enterRadio(radioPort().port)
  const home: JukeboxTrack = { ...track('b', 0, 120_000), diffKey: 'b-hard.osu' }
  await jb.playRadio({ ...track('roam:9', 0, 120_000), libraryTrack: home }, 0)
  await flush()
  const el = host.elements.at(-1)!
  el.currentTime = 20
  jb.exitRadio({ keepSounding: true })
  assert.equal(jb.currentTrack?.id, 'b')
  assert.equal(jb.currentTrack?.diffKey, 'b-hard.osu')
  assert.deepEqual(jb.getSnapshot().queue.map((t) => t.id), ['a', 'b', 'c'], '不往库队列里多塞一项')
  assert.equal(el.pauseCalls, 0)
  assert.equal(jb.getSnapshot().playing, true)
  jb.ensurePlaying('b')
  assert.equal(host.elements.length, 2, '同一首：不重放')
  assert.equal(el.currentTime, 20)
  el.fireEnded()
  await flush()
  assert.equal(jb.currentTrack?.id, 'c', '放完照库队列接下一首（不交给电台）')
})

test('#199 从漫游带出来的那首，玩家选了别的谱面才换：换的时候交叉淡化（CARRIED_TRACK_CROSSFADE_MS），之后库里自己的换曲照旧一刀切', async () => {
  const host = makeFakeHost()
  const c = fakeClock()
  const jb = new JukeboxPlayer(host, Math.random, c.clock)
  jb.setQueue([track('a'), track('b')])
  jb.enterRadio(radioPort().port)
  await jb.playRadio(track('roam:3', 0, 120_000), 0)
  await flush()
  const radioEl = host.elements.at(-1)!
  jb.exitRadio({ keepSounding: true })
  jb.ensurePlaying('a') // 选歌页上玩家选了库里的 a
  await flush()
  assert.equal(radioEl.pauseCalls, 0, '还在淡出')
  assert.deepEqual(laneRows(jb), [['retiring', 'roam:3', 1], ['current', 'a', 0]])
  c.advance(CARRIED_TRACK_CROSSFADE_MS)
  assert.equal(radioEl.src, null)
  assert.deepEqual(laneRows(jb), [['current', 'a', 1]])
  const aEl = host.elements.at(-1)!
  jb.ensurePlaying('b')
  await flush()
  assert.equal(aEl.src, null, '库里自己的换曲不淡化')
  assert.deepEqual(laneRows(jb), [['current', 'b', 1]])
})

test('#199 currentTrackMissing：电台出来、库里没有的那首（挂在队列末尾的缺失项）为真；库里认得的、没有当前曲目、换走之后都为假', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  assert.equal(jb.currentTrackMissing, false, '没有当前曲目')
  jb.setQueue([track('a'), track('b')])
  jb.play('a')
  await flush()
  assert.equal(jb.currentTrackMissing, false, '库里的当前曲目')
  jb.enterRadio(radioPort().port)
  await jb.playRadio(track('roam:3', 0, 120_000), 0)
  await flush()
  jb.exitRadio({ keepSounding: true })
  assert.equal(jb.currentTrack?.id, 'roam:3')
  assert.equal(jb.currentTrackMissing, true, '库里没有的那首')
  jb.setQueue([track('a'), track('b')]) // 选歌页重建队列：缺失项照留
  assert.equal(jb.currentTrack?.id, 'roam:3')
  assert.equal(jb.currentTrackMissing, true)
  jb.ensurePlaying('a')
  await flush()
  assert.equal(jb.currentTrack?.id, 'a')
  assert.equal(jb.currentTrackMissing, false, '玩家选了库里的谱面，换走之后')
})

test('#199 currentTrackMissing：库里认得的那一集（libraryTrack）不算缺失', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([track('a'), track('b')])
  jb.enterRadio(radioPort().port)
  await jb.playRadio({ ...track('roam:9', 0, 120_000), libraryTrack: track('b', 0, 120_000) }, 0)
  await flush()
  jb.exitRadio({ keepSounding: true })
  assert.equal(jb.currentTrack?.id, 'b')
  assert.equal(jb.currentTrackMissing, false)
})
