/**
 * `AudioClock.ts` 的机制正确性测试：全部用一个可控 `currentTime` 的假 `AudioContext`，
 * 不依赖真实浏览器音频栈（Node 没有 Web Audio API）。
 *
 * 覆盖 09 号票验收清单的四条硬性数值断言：
 *   1. 「暂停 → 恢复」对读数是恒等操作（归档从未测过，正是它出错的地方）。
 *   2. 偏移语义：调大偏移后，同一墙钟时刻的读数变小。
 *   3. 速率变更不影响谱面时间语义；恢复与 setRate 都不产生跳变。
 *   4. 精确静音用瞬时赋值（`setValueAtTime`），非精确音量用渐近补间（`setTargetAtTime`）。
 * 另外覆盖负数 `trackTimeMs`（前奏/倒计时）的出声延迟调度。
 *
 * 用 `.mts` 而不是 `.ts`：跳过 `tsconfig.app.json` 的静态类型检查（该 tsconfig 没有
 * `types: ["node"]`，也不认识本文件手搭的假 DOM 类型），只靠 `node --test` 的运行时断言——
 * 与 `src/design/overlayColourProvider.test.mts` 同一套约定。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioClock } from './AudioClock.ts'

/** 记录每次调用，供断言「用的是哪个方法」（setValueAtTime 还是 setTargetAtTime）。 */
class FakeAudioParam {
  value: number
  calls: Array<{ method: string; args: number[] }> = []

  constructor(initial: number) {
    this.value = initial
  }

  setValueAtTime(value: number, time: number): void {
    this.value = value
    this.calls.push({ method: 'setValueAtTime', args: [value, time] })
  }

  setTargetAtTime(value: number, time: number, tau: number): void {
    this.value = value
    this.calls.push({ method: 'setTargetAtTime', args: [value, time, tau] })
  }

  linearRampToValueAtTime(value: number, time: number): void {
    this.value = value
    this.calls.push({ method: 'linearRampToValueAtTime', args: [value, time] })
  }

  cancelScheduledValues(time: number): void {
    this.calls.push({ method: 'cancelScheduledValues', args: [time] })
  }

  /** 24b 收尾票：`rampVolumeToCurve` 用它调度 MU 的 OutQuint 补间曲线——记录喂进来的那份数组
   *  （拷贝，避免调用方后续复用/修改同一个 `Float32Array` 让断言读到被改过的值）。 */
  setValueCurveAtTime(curve: Float32Array, time: number, duration: number): void {
    this.value = curve[curve.length - 1]!
    this.calls.push({ method: 'setValueCurveAtTime', args: [...curve, time, duration] })
  }
}

class FakeGainNode {
  gain = new FakeAudioParam(1)
  connect(): void {}
  disconnect(): void {}
}

class FakeAudioBufferSourceNode {
  buffer: unknown = null
  playbackRate = new FakeAudioParam(1)
  startedWhenSec: number | null = null
  startedOffsetSec: number | null = null
  stopped = false

  connect(): void {}
  disconnect(): void {}

  start(when = 0, offset = 0): void {
    this.startedWhenSec = when
    this.startedOffsetSec = offset
  }

  stop(): void {
    this.stopped = true
  }
}

class FakeAudioContext {
  currentTime = 0
  baseLatency = 0
  outputLatency: number | undefined = undefined
  destination = {}
  lastBufferSource: FakeAudioBufferSourceNode | null = null

  createGain(): FakeGainNode {
    return new FakeGainNode()
  }

  createBufferSource(): FakeAudioBufferSourceNode {
    const source = new FakeAudioBufferSourceNode()
    this.lastBufferSource = source
    return source
  }

  decodeAudioData(_data: ArrayBuffer): Promise<{ duration: number }> {
    return Promise.resolve({ duration: 120 })
  }
}

// eslint 风格断言：把假 context 塞进真实类型的位置。测试文件本身不做静态检查（见文件头注释），
// 这里的 `as unknown as AudioContext` 只是让编辑器少标红，不影响运行时。
function makeClock(ctx: FakeAudioContext, options?: { userOffsetMs?: number }) {
  return new AudioClock(ctx as unknown as AudioContext, options)
}

async function loaded(clock: AudioClock): Promise<void> {
  await clock.loadTrack(new ArrayBuffer(0))
}

test('暂停 → 恢复：同一墙钟瞬间读数不变（归档漏测的那条）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.05 // 50ms，构造一个非零 offset 才能暴露双重扣减
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(1000, 1)
  ctx.currentTime = 2 // 经过 2 秒
  const beforePause = clock.getCurrentTimeMs()
  // trackTimeMs 与 getCurrentTimeMs() 说同一种语言：offset 只在 play() 内部换算成 raw buffer
  // 位置那一次生效，随后 elapsed 时间原样累加，不会在每次读数时再多算一次。
  assert.equal(beforePause, 1000 + 2000)

  clock.pause()
  const rightAfterPause = clock.getCurrentTimeMs()
  assert.equal(rightAfterPause, beforePause, '暂停瞬间读数不应该变化')

  // 墙钟没有继续流逝就立刻恢复：读数必须和暂停前完全一致，不能因为恢复动作本身扣掉一次 offset。
  clock.resume(1)
  const rightAfterResume = clock.getCurrentTimeMs()
  assert.equal(rightAfterResume, beforePause, '暂停→恢复对读数必须是恒等操作')
})

test('多轮暂停/恢复不产生累积漂移', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.05
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  let expectedMs = 0
  for (let round = 0; round < 5; round++) {
    ctx.currentTime += 0.4 // 每轮播放 400ms
    expectedMs += 400
    assert.equal(clock.getCurrentTimeMs(), expectedMs, `第 ${round} 轮播放中读数`)
    clock.pause()
    assert.equal(clock.getCurrentTimeMs(), expectedMs, `第 ${round} 轮暂停后读数`)
    clock.resume(1)
    assert.equal(clock.getCurrentTimeMs(), expectedMs, `第 ${round} 轮恢复后读数（不应该多扣一次 offset）`)
  }
})

test('偏移语义：调大用户偏移后，同一墙钟时刻的读数变小', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx, { userOffsetMs: 0 })
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 1 // 1000ms 流逝，墙钟时刻固定在这里，不再前进
  const before = clock.getCurrentTimeMs()
  assert.equal(before, 1000)

  clock.setUserOffsetMs(200)
  const after = clock.getCurrentTimeMs()
  assert.equal(after, before - 200, '调大偏移 200ms 应该让同一墙钟时刻的读数变小 200ms')
})

test('totalOffsetMs 是硬件延迟与用户偏移之和', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.03
  const clock = makeClock(ctx, { userOffsetMs: 12 })
  await loaded(clock)
  assert.equal(clock.outputLatencyMs, 30)
  assert.equal(clock.totalOffsetMs, 42)
})

test('outputLatency 不可用时退化到 baseLatency', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = undefined
  ctx.baseLatency = 0.02
  const clock = makeClock(ctx)
  await loaded(clock)
  assert.equal(clock.outputLatencyMs, 20)
})

test('速率变更不影响谱面时间语义：resume 必须重新传入速率，且不产生跳变', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 1 // 1x 速率下流逝 1000ms
  assert.equal(clock.getCurrentTimeMs(), 1000)

  clock.pause()
  clock.resume(2) // 恢复时切到 2x（模拟切了 DT）
  assert.equal(clock.getCurrentTimeMs(), 1000, '恢复瞬间不应该跳变')
  assert.equal(clock.currentRate, 2)

  ctx.currentTime = 1.5 // 又流逝 0.5 秒墙钟时间，2x 速率下等于 1000ms 谱面时间
  assert.equal(clock.getCurrentTimeMs(), 2000)
})

test('setRate 在播放中重锚：锚点处连续（不跳变），此后按新速率前进', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 1
  const atRateChange = clock.getCurrentTimeMs()
  assert.equal(atRateChange, 1000)

  clock.setRate(2)
  assert.equal(clock.getCurrentTimeMs(), atRateChange, 'setRate 那一刻读数不应该跳变')

  ctx.currentTime = 1.5
  assert.equal(clock.getCurrentTimeMs(), 2000)
  assert.equal(clock.currentRate, 2)
})

test('seek：播放中再次调用 play() 跳到新位置并换速率，必须重新传入速率', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 1 // 播放了 1 秒，谱面时间来到 1000ms（此处不断言，只是制造「正在播放」的前提）

  // seek 到谱面时间 5000ms，同时切换到 0.75x（HT/DC 一类）——这是本类里 seek 与 resume 共用的
  // 同一个方法：play() 的语义本来就是「(重新)开始播放，使得此刻起读数以 trackTimeMs 为起点」，
  // 不需要独立的 seek() 入口。
  clock.play(5000, 0.75)
  assert.equal(clock.getCurrentTimeMs(), 5000, 'seek 落点瞬间不应该有任何偏差')
  assert.equal(clock.currentRate, 0.75)

  ctx.currentTime = 2 // 又流逝 1 秒墙钟时间，0.75x 速率下等于 750ms 谱面时间
  assert.equal(clock.getCurrentTimeMs(), 5750)
})

test('26 号票 seek()：播放中调用等价于 play()，立即换速率', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 1
  clock.seek(5000, 0.75)
  assert.equal(clock.isPlaying, true, 'seek() 不应该改变播放/暂停这个二元状态')
  assert.equal(clock.getCurrentTimeMs(), 5000)
  assert.equal(clock.currentRate, 0.75)
  ctx.currentTime = 2
  assert.equal(clock.getCurrentTimeMs(), 5750)
})

test('26 号票 seek()：暂停中调用只重写定格的谱面时间，不出声、不切到播放态', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 1 // 谱面时间来到 1000ms
  clock.pause()
  assert.equal(clock.getCurrentTimeMs(), 1000)
  assert.equal(clock.isPlaying, false)

  const sourceBeforeSeek = ctx.lastBufferSource
  clock.seek(5000, 0.75)

  assert.equal(clock.isPlaying, false, '暂停中 seek() 不应该悄悄开始播放')
  assert.equal(clock.getCurrentTimeMs(), 5000, '暂停态下读数应该跟着 seek 跳变')
  assert.equal(ctx.lastBufferSource, sourceBeforeSeek, '不应该创建新的 source（没有真正起播）')

  // 之后真正 resume：应该从 seek 落点继续，而不是跳回 seek 之前的旧暂停点——这正是本方法要
  // 修的 bug（用 play() 代替会让 resume() 读到的 pausedTrackTimeMs 是旧值）。
  clock.resume(1)
  assert.equal(clock.getCurrentTimeMs(), 5000)
  ctx.currentTime = 2
  assert.equal(clock.getCurrentTimeMs(), 6000)
})

test('userOffsetMs getter 反映最近一次 setUserOffsetMs', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx, { userOffsetMs: 5 })
  assert.equal(clock.userOffsetMs, 5)
  clock.setUserOffsetMs(-30)
  assert.equal(clock.userOffsetMs, -30)
})

test('setRate 在尚未播放时只记录速率，不影响暂停态读数', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)
  await loaded(clock)
  assert.equal(clock.getCurrentTimeMs(), 0)
  clock.setRate(1.5)
  assert.equal(clock.getCurrentTimeMs(), 0)
  assert.equal(clock.currentRate, 1.5)
})

test('负数 trackTimeMs（前奏/倒计时）：出声延迟到虚拟位置到达 0，读数期间平滑推进', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(-2000, 1) // 2 秒前奏
  assert.equal(clock.getCurrentTimeMs(), -2000)

  const source = ctx.lastBufferSource
  assert.ok(source)
  assert.equal(source!.startedOffsetSec, 0, 'buffer 内的起播偏移必须钳在 0，不能是负数')
  assert.equal(source!.startedWhenSec, 2, '真正出声的时刻应该延迟到虚拟位置到达 0（此处 context.currentTime=0 + 2 秒）')

  ctx.currentTime = 1
  assert.equal(clock.getCurrentTimeMs(), -1000)
  ctx.currentTime = 2
  assert.equal(clock.getCurrentTimeMs(), 0)
  ctx.currentTime = 3
  assert.equal(clock.getCurrentTimeMs(), 1000)
})

test('负数前奏的延迟按速率缩放（2x 速率下墙钟只需一半时间到达 0）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(-2000, 2)
  const source = ctx.lastBufferSource
  assert.equal(source!.startedWhenSec, 1, '2x 速率下 2000ms 谱面时间只需要 1 秒墙钟时间流逝')
})

test('精确静音必须用 setValueAtTime，非零音量用 setTargetAtTime 渐近补间', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)

  clock.setVolume(0.5)
  assert.equal(clock.volume, 0.5)

  clock.setVolume(0)
  assert.equal(clock.volume, 0)

  // 通过 gainNode 的调用记录反推：最后一次是不是 setValueAtTime(0, ...)。
  // AudioClock 没有暴露 gainNode，借道 context.createGain() 的返回值在构造时已被记录。
  const gain = (clock as unknown as { gainNode: FakeGainNode }).gainNode
  const lastCall = gain.gain.calls.at(-1)
  assert.equal(lastCall?.method, 'setValueAtTime')
  assert.equal(lastCall?.args[0], 0)

  const priorCall = gain.gain.calls.at(-2)
  assert.equal(priorCall?.method, 'setTargetAtTime')
  assert.equal(priorCall?.args[0], 0.5)
  assert.equal(priorCall?.args[2], 0.01, 'tau 应为 10ms')
})

test('rampVolumeToCurve：逐样本夹紧到 [0,1]——负值/超过 1 的样本不能原样喂进 gainNode', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)

  // 24b 收尾票：模拟 MU 在 combo 远超 MuteComboCount 时 mainVolumeAdjust 越界的曲线
  // （`mutedVolume.ts` 的 `computeMutedVolumes` 官方不做二次夹紧，见该文件测试）——
  // `rampVolumeToCurve` 收到的曲线可能长这样，必须在喂给 `gainNode.gain` 之前逐样本夹紧。
  const curve = new Float32Array([1, 0.5, 0, -0.5, -1, -2])
  clock.rampVolumeToCurve(curve, 500)

  assert.equal(clock.volume, 0, '曲线终值为 -2，夹紧后应读到 0')

  const gain = (clock as unknown as { gainNode: FakeGainNode }).gainNode
  const call = gain.gain.calls.find((c) => c.method === 'setValueCurveAtTime')
  assert.ok(call, '应该调用过 setValueCurveAtTime')
  const appliedCurve = call!.args.slice(0, curve.length)
  assert.deepEqual(appliedCurve, [1, 0.5, 0, 0, 0, 0], '喂进 gainNode 的曲线本身必须逐样本夹紧，不能只夹紧 volumeValue 这个标量')
})

test('rampVolumeToCurve：曲线超过 1 的样本同样被夹紧（InverseMuting 场景）', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)

  const curve = new Float32Array([0, 0.5, 1, 1.5, 2])
  clock.rampVolumeToCurve(curve, 500)

  assert.equal(clock.volume, 1)
  const gain = (clock as unknown as { gainNode: FakeGainNode }).gainNode
  const call = gain.gain.calls.find((c) => c.method === 'setValueCurveAtTime')
  const appliedCurve = call!.args.slice(0, curve.length)
  assert.deepEqual(appliedCurve, [0, 0.5, 1, 1, 1])
})

test('rampFrequencyTo 只改变可听播放速率，不触碰判定用的 rate 字段', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 1
  const before = clock.getCurrentTimeMs()

  clock.rampFrequencyTo(0, 2500)
  // 判定时钟的速率与读数完全不受影响：rampFrequencyTo 只是给可听 source 排了一个音频参数斜坡。
  assert.equal(clock.currentRate, 1)
  assert.equal(clock.getCurrentTimeMs(), before)

  const source = ctx.lastBufferSource
  const rampCall = source!.playbackRate.calls.find((c) => c.method === 'linearRampToValueAtTime')
  assert.ok(rampCall, '应该向 source.playbackRate 排了一次线性斜坡')
  assert.equal(rampCall!.args[0], 0)
})

test('play 前调用会抛错：不能在 loadTrack 完成前开始播放', () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)
  assert.throws(() => clock.play(0, 1))
})

test('dispose 停止播放并断开自己的增益节点，不触碰 AudioContext 本身', async () => {
  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx)
  await loaded(clock)
  clock.play(0, 1)
  clock.dispose()
  assert.equal(clock.isPlaying, false)
  // dispose 后再次读时间不应该抛错（buffer 已清空，但类不应该崩）。
  assert.equal(clock.getCurrentTimeMs(), 0)
})
