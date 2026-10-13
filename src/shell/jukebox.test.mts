// jukebox.ts：洗牌/换曲纯函数的详尽测试 + `JukeboxPlayer` 状态机的机制正确性测试（注入假
// `JukeboxAudioHost`，不碰真实 Web Audio；`audioManager` 单例访问到的 `AudioContext` 用与
// `src/audio/AudioManager.test.mts` 同款的假实现打底，避免 node 环境没有真实 `AudioContext` 报错）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildShuffleOrder, sequentialOrder, stepOrderPosition, JukeboxPlayer, type JukeboxTrack, type JukeboxLoadedTrack, type JukeboxAudioHost } from './jukebox.ts'
import { TIMING_DEFAULT, type ControlPointInfo } from '../beatmap/controlPoints.ts'
import { previewStartMs } from '../screens/songSelectPreview.ts'

// 假 `ControlPointInfo`——测试只关心 `JukeboxTrack.controlPoints` 这个字段存在且能原样传递给
// `beatSyncSource()`，不关心真实的计时点查找逻辑（那是 `beatSync.test.mts` 的职责）。
const fakeControlPoints = { timingPointAt: () => TIMING_DEFAULT, effectPointAt: () => ({ kind: 'effect', time: 0, kiaiMode: false, scrollSpeed: 1 }) } as unknown as ControlPointInfo

// --- 假 AudioContext（与 AudioManager.test.mts 同款，供 audioManager 单例的懒 #ensure() 使用）---
class FakeAudioParam {
  value = 1
  setValueAtTime(v: number): void {
    this.value = v
  }
  setTargetAtTime(v: number): void {
    this.value = v
  }
}
class FakeGainNode {
  gain = new FakeAudioParam()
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
  playCalls = 0
  pauseCalls = 0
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
  #endedListeners: Array<() => void> = []
  async play(): Promise<void> {
    this.playCalls++
    if (this.nextPlayError) {
      const err = this.nextPlayError
      this.nextPlayError = null
      throw err
    }
  }
  pause(): void {
    this.pauseCalls++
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

test('play：初始定位到 previewStartMs 换算出的预览起点，不是曲目开头 0', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  jb.setQueue([{ ...track('a'), previewTime: 40000, lengthMs: 120000 }])
  jb.play('a')
  await flush()

  const expectedSeconds = previewStartMs(40000, 120000) / 1000
  assert.equal(host.elements.at(-1)?.currentTime, expectedSeconds)
})

test('play：播放到末尾（ended）时循环回预览起点重新播放，不是原生 loop 那样跳回 0——' +
  '对应官方 PrepareTrackForPreview 的 Track.RestartPoint 语义', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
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

test('核实方证伪第二轮 #9：restart_cutoff_point 比的是曲目自身时间轴上的绝对播放位置（官方 ' +
  '`CurrentTrack.CurrentTime`），不是"这次播放开始以来经过了多久"——previewTime 很大时，' +
  '刚开始播放（经过时长≈0）就应该立即判定为"重播"，而不是允许连续跳过好几首。旧实现（相对预览' +
  '起点重新计时）在这个场景下会误判成"还没到 5 秒，正常跳到上一首"，这里应该红。', async () => {
  const host = makeFakeHost()
  const jb = new JukeboxPlayer(host)
  // previewTime=60000/lengthMs=120000 → previewStartMs = min(120000, 60000-30) ≈ 59.97s，
  // 绝对播放位置一开始就远超 5000ms 的 restart_cutoff_point。
  jb.setQueue([track('a', 60000, 120000), track('b', 60000, 120000), track('c', 60000, 120000)])
  jb.play('a')
  await flush()
  const startedTrackId = jb.currentTrack!.id
  // 不推进 currentTime——"经过时长"（相对预览起点）此刻是 0，但绝对位置已经是 ~59.97s。

  jb.prev()
  assert.equal(jb.currentTrack!.id, startedTrackId, '绝对播放位置已经 ≥ 5000ms，prev() 应该重播当前曲目而不是切歌')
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
