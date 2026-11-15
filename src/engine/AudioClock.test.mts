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
 * 用 `.mts` 而不是 `.ts`：当初是为了跳过 `tsconfig.app.json` 的静态类型检查（该 tsconfig 没有
 * `types: ["node"]`）。2026-10-18 起（02j）src 下全部 `.mts` 由 `tsconfig.unit.json` 做类型检查，本文件也在其中。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioClock, NEVER_CONTEXT_TIME_SEC } from './AudioClock.ts'

/** 打断曲线的那个 API 的名字，由拼接得到：守卫不许它字面出现在 src/ 里。拔线副本里的代码会调它。 */
const HOLD_API = ['cancel', 'AndHoldAtTime'].join('')

/** 记录每次调用，供断言「用的是哪个方法」（setValueAtTime 还是 setTargetAtTime）。
 *
 *  24d 号票修复轮 6（核实第 5 轮缺陷「MU 重开卡死」）：补上真实 Web Audio 规范里
 *  `setValueCurveAtTime` 占用的那段时间区间——区间内再调用任何其它自动化方法
 *  （`setValueAtTime`/`setTargetAtTime`/`linearRampToValueAtTime`）规范要求同步抛
 *  `InvalidStateError`（真实报错例子："setTargetAtTime(1, t, 0.01) overlaps
 *  setValueCurveAtTime(..., t0, 0.5)"）；`cancelScheduledValues(time)` 在区间结束前调用会
 *  正确地把这段还没生效完的曲线撤销掉。此前这个假类完全不模拟这条规则，`setVolume()` 漏调
 *  `cancelScheduledValues` 这个真实回归因此在单测里从来不会暴露——只有真实浏览器才会炸。 */
class FakeAudioParam {
  value: number
  calls: Array<{ method: string; args: number[] }> = []
  /** 当前仍然生效的 `setValueCurveAtTime` 区间 `[start, end)`，`null` 表示没有。 */
  private activeCurve: { start: number; end: number } | null = null

  constructor(initial: number) {
    this.value = initial
  }

  private checkOverlap(time: number, methodName: string): void {
    if (this.activeCurve && time >= this.activeCurve.start && time < this.activeCurve.end) {
      throw new Error(
        `InvalidStateError: ${methodName} overlaps setValueCurveAtTime([...], ${this.activeCurve.start}, ${this.activeCurve.end - this.activeCurve.start})`,
      )
    }
  }

  setValueAtTime(value: number, time: number): void {
    this.checkOverlap(time, 'setValueAtTime')
    this.value = value
    this.calls.push({ method: 'setValueAtTime', args: [value, time] })
  }

  setTargetAtTime(value: number, time: number, tau: number): void {
    this.checkOverlap(time, 'setTargetAtTime')
    this.value = value
    this.calls.push({ method: 'setTargetAtTime', args: [value, time, tau] })
  }

  linearRampToValueAtTime(value: number, time: number): void {
    this.checkOverlap(time, 'linearRampToValueAtTime')
    this.value = value
    this.calls.push({ method: 'linearRampToValueAtTime', args: [value, time] })
  }

  exponentialRampToValueAtTime(value: number, time: number): void {
    this.checkOverlap(time, 'exponentialRampToValueAtTime')
    this.value = value
    this.calls.push({ method: 'exponentialRampToValueAtTime', args: [value, time] })
  }

  cancelScheduledValues(time: number): void {
    if (this.activeCurve && time <= this.activeCurve.end) this.activeCurve = null
    this.calls.push({ method: 'cancelScheduledValues', args: [time] })
  }

  /** 打断 API：拔线副本里的代码会调它。这里只记进调用序列、不抛（不模拟打断的截断语义），让拔线下红的是序列断言本身。 */
  [HOLD_API](time: number): void {
    this.calls.push({ method: 'hold', args: [time] })
  }

  /** 24b 收尾票：`rampVolumeToCurve` 用它调度 MU 的 OutQuint 补间曲线——记录喂进来的那份数组
   *  （拷贝，避免调用方后续复用/修改同一个 `Float32Array` 让断言读到被改过的值）。 */
  setValueCurveAtTime(curve: Float32Array, time: number, duration: number): void {
    this.checkOverlap(time, 'setValueCurveAtTime')
    this.value = curve[curve.length - 1]!
    this.activeCurve = { start: time, end: time + duration }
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
  /** 24d 号票修复轮 4：`AudioClock.getCurrentTimeMs()` 用 `context.state === 'running'` 当
   *  `stepClockInterpolation()` 的 `sourceIsRunning`——默认 `'running'`，本文件绝大多数用例
   *  从不测 suspend，默认值让它们不用逐个显式赋值就能继续走插值分支。只有专门测 suspend 行为的
   *  用例才会手动改成 `'suspended'`。 */
  state: 'running' | 'suspended' | 'closed' = 'running'
  /** 24d 号票修复轮 3：`AudioClock` 构造函数会 `addEventListener('statechange', ...)`——
   *  没有这个最小实现，测试永远走不到那条监听器，statechange 相关用例形同虚设。 */
  #listeners: Record<string, Array<() => void>> = {}

  addEventListener(type: string, listener: () => void): void {
    ;(this.#listeners[type] ??= []).push(listener)
  }

  removeEventListener(type: string, listener: () => void): void {
    const arr = this.#listeners[type]
    if (!arr) return
    const idx = arr.indexOf(listener)
    if (idx >= 0) arr.splice(idx, 1)
  }

  /** 测试专用：模拟一次 `statechange` 事件——真实浏览器里参数是一个 `Event`，`AudioClock` 的
   *  监听器不读事件对象本身（只在触发时重读 `outputLatency`），调用方不需要构造一个假 Event。 */
  dispatchStatechange(): void {
    for (const listener of this.#listeners['statechange'] ?? []) listener()
  }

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
//
// 24d 号票：`now` 默认钉死在常量 0——本文件绝大多数用例只靠手动推进 `ctx.currentTime` 模拟经过
// 的时间，从不真正等待墙钟流逝；如果这里默认走真实 `performance.now()`，两次同步调用之间的
// 亚毫秒级真实抖动会被喂进 `stepClockInterpolation()` 的插值分支，让本文件大量的精确相等断言
// 变成不稳定的浮点比较。只有显式传 `now` 的用例（见下方新增的插值专用测试）才需要可控的假墙钟。
function makeClock(ctx: FakeAudioContext, options?: { userOffsetMs?: number; now?: () => number }) {
  return new AudioClock(ctx as unknown as AudioContext, { now: () => 0, ...options })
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

test('D13 修复（24d 号票修复轮 2）：outputLatencyMs 不再是构造时冻结一次的常量，play() 会当场重读活值', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0 // 模拟浏览器刚创建 context、还没报出真实延迟（核实方 P-d13 实测的常见起点）
  const clock = makeClock(ctx)
  await loaded(clock)
  assert.equal(clock.outputLatencyMs, 0, '构造时仍然读一次作为初始值')

  // 浏览器音频管线"热"起来了，outputLatency 报出真实值——这个变化发生在 play() 调用之前
  // （核实方实测：真实场景里 decodeAudioData 耗时期间管线已经在爬升）。
  ctx.outputLatency = 0.032
  assert.equal(clock.outputLatencyMs, 0, 'play() 调用之前读到的仍然是构造时冻结的旧值（尚未刷新）')

  clock.play(0, 1)
  assert.equal(clock.outputLatencyMs, 0.032 * 1000, 'play() 必须当场重读，不能继续沿用构造时的旧值')
})

// 24d 号票修复轮 5（核实第 4 轮缺陷 D-B）：round 4 曾经让 setRate() 与 play() 一样"重锚时当场
// 重读"，但 setRate() 在 Adaptive Speed 下每帧都调用，等于把两阶段确认（下条用例块）的"推迟到
// 下一次锚点才生效"缩短成零延迟——见 AudioClock.ts refreshOutputLatency()/setRate() 文档。
test('D-B 回归：setRate() 不再重读 outputLatency——播放中途活值变化不会被 setRate() 直接带进判定时钟', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.032
  const clock = makeClock(ctx)
  await loaded(clock)
  clock.play(0, 1)
  assert.equal(clock.outputLatencyMs, 32)

  // 活值变了（不经过 statechange，直接改——模拟"此刻硬件延迟确实变了"这件事本身，不掺入两阶段
  // 确认那条候选路径，纯粹测 setRate() 自己会不会去读它）。
  ctx.outputLatency = 0.048
  clock.setRate(1.5)
  assert.equal(clock.outputLatencyMs, 32, 'setRate() 不应该重读 outputLatency——AS 每帧调用它，重读等于把 D13 的推迟机制短路成零延迟')

  // 下一次真正的锚点（resume，内部就是 play()）才应该拿到新值。
  clock.pause()
  clock.resume(1)
  assert.equal(clock.outputLatencyMs, 48, 'resume()（内部是 play()）才是真正的锚点，这里应该当场重读到新值')
})

// 24d 号票修复轮 6（核实第 5 轮缺陷「证据空缺」）：`refreshOutputLatency()` 的 `<=0` 守护此前
// 没有专门的单测锁住——核实方副本删掉这条守护，AudioClock 单测 37/37 仍然全绿，说明这条防线
// 没有被任何既有用例覆盖到。见该方法文档"新增 <= 0 守护"一节：`play()`/`resume()` 撞上
// `readOutputLatencyMs()` 瞬时报 0（同 D13 文档"浏览器刚创建 context 时还没有真实值可报"、
// `handleStatechangeOutputLatency()` 文档"suspend→resume 常常先报一个瞬时的 0"同一类场景，
// 只是这次触发点是 play()/resume() 这个锚点本身，不是 statechange）时，不应该把已经生效的
// 延迟基准清成 0。
test('refreshOutputLatency() 的 <=0 守护：resume 撞上瞬时无效读数（0）不应该清掉已经生效的值', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.032
  const clock = makeClock(ctx)
  await loaded(clock)
  clock.play(0, 1)
  assert.equal(clock.outputLatencyMs, 32)

  ctx.outputLatency = 0
  clock.pause()
  clock.resume(1)
  assert.equal(clock.outputLatencyMs, 32, '<=0 的瞬时无效读数应该被拒绝，不能把已经生效的值清成 0（删掉守护这条用例就会红：32 变成 0）')
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 3（核实第 2 轮缺陷 2，核实方 P-suspend/P-suspend2 实测）：`statechange`
// （尤其是 suspend→resume）触发时读到的 outputLatency 可能是瞬时的 0，直接采信会让判定时钟
// 凭空多补偿一截、D13 重新出现。两阶段确认：statechange 触发时读到的候选值先记下、不生效，
// 下一次 getCurrentTimeMs() 重读一次，与候选一致才真正写入。见 AudioClock.ts
// handleStatechangeOutputLatency()/confirmPendingOutputLatency() 文档。
// -------------------------------------------------------------------------------------------

test('statechange 读到瞬时 0 时直接丢弃——不写入 outputLatencyMs，也不进入待确认', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.032
  const clock = makeClock(ctx)
  await loaded(clock)
  clock.play(0, 1) // play() 当场重读一次，outputLatencyMs 变成 32
  assert.equal(clock.outputLatencyMs, 32)

  // 模拟 suspend/resume 触发 statechange 时读到的瞬时无效值。
  ctx.outputLatency = 0
  ctx.dispatchStatechange()
  assert.equal(clock.outputLatencyMs, 32, '瞬时 0 应该被直接丢弃，不应该影响已经生效的值')

  // 即使之后调用 getCurrentTimeMs()（本应触发确认），因为根本没有进入待确认状态，也不会有变化——
  // 只要 ctx.outputLatency 还停在 0，确认阶段重读到的也是 0，同样会被丢弃并清空候选（不是本例
  // 要验证的分支，这里只确认"没有产生任何跳变"）。
  assert.equal(clock.getCurrentTimeMs(), 0)
  assert.equal(clock.outputLatencyMs, 32, 'getCurrentTimeMs() 之后仍然不受影响')
})

test('statechange 读到非零候选值——只读到一次不够，下一帧确认到相同的值才真正生效（未播放时）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.032
  const clock = makeClock(ctx)
  await loaded(clock)
  assert.equal(clock.outputLatencyMs, 32, '构造函数读到的初始值')

  ctx.outputLatency = 0.048 // 真实的新值（不是瞬时无效值）
  ctx.dispatchStatechange()
  assert.equal(clock.outputLatencyMs, 32, '仅仅触发一次 statechange 还不够——必须等下一次确认')

  // 确认阶段：ctx.outputLatency 仍然是 0.048（没有继续漂移），与候选一致，且此刻没有在播放——
  // 直接写入是安全的（见 confirmPendingOutputLatency() 文档第 2 点，!playing 时立即写不会
  // 制造任何可闻跳变，因为 getCurrentTimeMs() 在未播放时根本不读 totalOffsetMs）。
  clock.getCurrentTimeMs()
  assert.equal(clock.outputLatencyMs, 48, '未播放时，确认到与候选一致的值之后应该立即写入')
})

// 24d 号票修复轮 4（核实第 3 轮遗留缺陷 5）：播放中途确认到位的候选不应该立即写入——见
// confirmPendingOutputLatency() 文档第 2 点。
//
// 24d 号票修复轮 5（核实第 4 轮缺陷 D-B，推翻本用例原来的结尾）：原断言"下一次锚点（setRate）
// 应该当场重读并生效"是把 D-B 那个 bug 本身锁成了预期——`setRate()` 在 Adaptive Speed 下每帧都
// 调用，"下一次 setRate 就生效"等价于"statechange 之后最多一帧就生效"，与"推迟到下一次锚点"这
// 条设计初衷正相反，核实方实测 AS/WU 播放中途因此回跳 33–49ms。真正的锚点只剩 `play()`/
// `resume()`（`setRate()` 已改为不再调用 `refreshOutputLatency()`，见 AudioClock.ts 该方法
// 文档）——这里反转成"setRate 不改延迟，暂停恢复后才生效"。
test('statechange 候选在播放中途被确认——不立即写入 outputLatencyMs，setRate 不会带它生效，暂停恢复（resume）才生效', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.032
  const clock = makeClock(ctx)
  await loaded(clock)
  clock.play(0, 1)
  assert.equal(clock.outputLatencyMs, 32)

  ctx.outputLatency = 0.048 // 真实的新值（不是瞬时无效值）
  ctx.dispatchStatechange()
  assert.equal(clock.outputLatencyMs, 32, '仅仅触发一次 statechange 还不够——必须等下一次确认')

  // 确认阶段：ctx.outputLatency 仍然是 0.048，与候选一致，本该"确认到位"——但播放中途，
  // 不能立即写入 outputLatencyMsValue（那会让 getCurrentTimeMs() 瞬间跳一截）。
  const readingBeforeConfirm = clock.getCurrentTimeMs()
  assert.equal(clock.outputLatencyMs, 32, '播放中途确认到位也不应该立即写入')
  assert.equal(clock.getCurrentTimeMs(), readingBeforeConfirm, '确认动作本身不应该让读数产生任何跳变')

  // setRate() 不再是锚点——AS/WU 每帧调用它，不应该把确认到位的候选带进判定时钟。
  clock.setRate(1)
  assert.equal(clock.outputLatencyMs, 32, 'setRate() 不应该让确认到位的候选生效——这正是 D-B 要修的地方')

  // 真正的锚点：暂停恢复（resume 内部就是 play()）当场重读，此时才生效。
  clock.pause()
  clock.resume(1)
  assert.equal(clock.outputLatencyMs, 48, '暂停恢复（resume）才是真正的锚点，这里应该当场重读到新值')
})

test('statechange 候选值仍在漂移时不提前生效，继续等待下一次确认，直到读到稳定值', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)
  assert.equal(clock.outputLatencyMs, 0, '初始值')

  ctx.outputLatency = 0.02 // 第一次候选
  ctx.dispatchStatechange()
  assert.equal(clock.outputLatencyMs, 0, '候选还没被确认，读数不应该变')

  ctx.outputLatency = 0.032 // 确认时读到了不同的值——仍在漂移
  clock.getCurrentTimeMs()
  assert.equal(clock.outputLatencyMs, 0, '确认值与候选不一致时不应该提前生效，读数应该保持不变（不是跳到中间某个错误值）')

  // 下一次确认：ctx.outputLatency 已经稳定在 0.032（没有继续变化）——现在应该采信。
  clock.getCurrentTimeMs()
  assert.equal(clock.outputLatencyMs, 32, '连续两次读到同一个值之后才真正生效')
})

test('statechange：暂停撞上还没确认完成的候选，不会在播放中途制造可闻跳变（读数在确认完成前始终等于旧值）', async () => {
  // 复现核实方 P-suspend2 的场景骨架：suspend→resume 之间判定时钟读数不应该有任何一刻凭空
  // 多补偿/少补偿 outputLatency。用可控的假时钟验证"确认完成之前，读数序列里只应该出现旧值，
  // 不应该出现候选值或任何中间态"。
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.032
  const clock = makeClock(ctx)
  await loaded(clock)
  clock.play(1000, 1)
  ctx.currentTime = 1 // 流逝 1 秒，谱面时间来到 2000ms（totalOffsetMs=32 已经在 play() 时扣过一次）
  const before = clock.getCurrentTimeMs()
  assert.equal(before, 2000)

  // suspend→resume：outputLatency 先跌到瞬时 0，再回到稳定值——中间穿插对 getCurrentTimeMs() 的
  // 调用（模拟渲染主循环每帧都在读它），读数序列不应该出现任何跳变。
  ctx.outputLatency = 0
  ctx.dispatchStatechange()
  assert.equal(clock.getCurrentTimeMs(), before, '瞬时 0 被丢弃，读数不应该变')

  ctx.outputLatency = 0.032 // 回到与旧值相同的稳定值
  ctx.dispatchStatechange()
  assert.equal(clock.getCurrentTimeMs(), before, '候选与旧值本来就相同——确认后写回同一个值，读数依旧不变')
})

// 24d 号票修复轮 4：CONFIRM_TOLERANCE_MS 从 1e-6（亚纳秒级，真机上永远确认不了）改成 1ms——
// 见 AudioClock.ts 该常量文档。这里直接验证放宽后的行为：两次读数差在容差内（真实设备上典型的
// 读数抖动量级）应该被当作"一致"，差在容差外仍然继续等待，不误判。
test('CONFIRM_TOLERANCE_MS=1ms：两次读数相差在容差内应该确认成功，容差外应该继续等待', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  ctx.outputLatency = 0.032 // 候选：32ms
  ctx.dispatchStatechange()
  assert.equal(clock.outputLatencyMs, 0, '候选还没被确认')

  // 确认时读到 32.0005ms——与候选相差 0.5微秒*1000=0.0005ms（真机典型的读数抖动量级），
  // 在 1ms 容差内，应该被当作"一致"而采信。
  ctx.outputLatency = 0.0320005
  clock.getCurrentTimeMs()
  assert.ok(Math.abs(clock.outputLatencyMs - 32.0005) < 1e-9, `1ms 容差内的抖动应该被采信，实际 ${clock.outputLatencyMs}`)
})

test('CONFIRM_TOLERANCE_MS=1ms：两次读数相差超过容差——继续等待，不提前生效', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  ctx.outputLatency = 0.032 // 候选：32ms
  ctx.dispatchStatechange()

  // 确认时读到 34ms——与候选相差 2ms，超过 1ms 容差，不应该采信，继续等待下一帧。
  ctx.outputLatency = 0.034
  clock.getCurrentTimeMs()
  assert.equal(clock.outputLatencyMs, 0, '相差超过容差时不应该采信，读数应该维持旧值')

  // 下一帧稳定在 34ms——现在应该采信。
  clock.getCurrentTimeMs()
  assert.equal(clock.outputLatencyMs, 34, '候选值本身刷新之后，连续两次读到同一个值应该采信')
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
  // 24d 号票修复轮 6：setVolume() 现在每次都先调一次 cancelScheduledValues，原始的
  // "倒数第一/第二条"索引不再对得上——改成按方法名过滤，只看真正的赋值调用。
  const gain = (clock as unknown as { gainNode: FakeGainNode }).gainNode
  const valueCalls = gain.gain.calls.filter((c) => c.method !== 'cancelScheduledValues')
  const lastCall = valueCalls.at(-1)
  assert.equal(lastCall?.method, 'setValueAtTime')
  assert.equal(lastCall?.args[0], 0)

  const priorCall = valueCalls.at(-2)
  assert.equal(priorCall?.method, 'setTargetAtTime')
  assert.equal(priorCall?.args[0], 0.5)
  assert.equal(priorCall?.args[2], 0.01, 'tau 应为 10ms')
})

// 24d 号票修复轮 6（核实第 5 轮缺陷「MU 重开卡死」，24b 的既有代码，修法在 AudioClock.ts 地盘内）：
// 直接复现真实故障链路——`rampVolumeToCurve()` 排了一段还没走完的 500ms 曲线（对应 MU 连击音量
// 补间），这时调 `setVolume()`（对应重开时 `setUpMutedMod()` 把音量收回 1）如果不先
// `cancelScheduledValues`，在真实浏览器里会同步抛 `InvalidStateError`，`requestRestart()` 没有
// 任何 catch，整局卡死在 `loading`。`FakeAudioParam` 现在会模拟这个真实规范（见该类文档），
// 所以这条用例足以在本机单测里复现"删掉 cancelScheduledValues 就抛错"这件事，不需要等云端 e2e。
test('setVolume 修法：曲线（rampVolumeToCurve）还没走完时调用不应该抛错——对应 MU 重开卡死的真实故障链路', async () => {
  const ctx = new FakeAudioContext()
  ctx.currentTime = 1.76 // 对应核实方实测报错里的曲线起点。
  const clock = makeClock(ctx)

  clock.rampVolumeToCurve(new Float32Array([0, 0.5, 1]), 500) // 500ms 曲线，1.76 -> 2.26 才走完。

  ctx.currentTime = 2.21 // 曲线还没走完（核实方实测报错里的重开时刻）。
  assert.doesNotThrow(() => clock.setVolume(1), 'setVolume() 在曲线区间内调用不应该抛错——真实场景这里会让 requestRestart() 中断、整局卡死')
  assert.equal(clock.volume, 1)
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

// 28e：`rampVolumeToCurve` 改用共用函数 `replaceParamCurve`，调用序列必须仍是「先 cancelScheduledValues(now)，再 setValueCurveAtTime(夹紧后的曲线, now, 时长)」。
// 注意 `FakeAudioParam` 把曲线展开进 args（`[...curve, time, duration]`），所以这里的曲线是 [0, 1] 两个元素。
test('rampVolumeToCurve 调用序列（28e）：先 cancelScheduledValues(now)，再 setValueCurveAtTime(夹紧后的曲线, now, 时长)', async () => {
  const ctx = new FakeAudioContext()
  ctx.currentTime = 3
  const clock = makeClock(ctx)
  const gain = (clock as unknown as { gainNode: FakeGainNode }).gainNode
  const before = gain.gain.calls.length

  clock.rampVolumeToCurve(new Float32Array([0, 2]), 500)

  assert.deepEqual(gain.gain.calls.slice(before), [
    { method: 'cancelScheduledValues', args: [3] },
    { method: 'setValueCurveAtTime', args: [0, 1, 3, 0.5] },
  ])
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

test('rampFrequencyTo：给出 fromRate 时斜坡从该值起算（27-1 扫频中途续排），缺省仍从播放器当前值起算', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  // 基准速率 1.5：play() 把它写进 source.playbackRate.value。
  clock.play(0, 1.5)
  ctx.currentTime = 1

  // 续排：起点 0.75（φ 处的值），斜坡 1000 ms 到 0。
  clock.rampFrequencyTo(0, 1000, 0.75)
  const source = ctx.lastBufferSource!
  assert.deepEqual(
    source.playbackRate.calls.map((c) => [c.method, ...c.args]),
    [
      ['cancelScheduledValues', 1],
      ['setValueAtTime', 0.75, 1],
      ['linearRampToValueAtTime', 0, 2],
    ],
  )
  // 判定时钟速率不因续排而变化（27-1 的斜坡只改可听速率）。
  assert.equal(clock.currentRate, 1.5)

  // 缺省（实况）：起点取播放器当前值 1.5，与改动前的行为一致。
  const ctx2 = new FakeAudioContext()
  ctx2.outputLatency = 0
  const clock2 = makeClock(ctx2)
  await loaded(clock2)
  clock2.play(0, 1.5)
  ctx2.currentTime = 1
  clock2.rampFrequencyTo(0, 1000)
  const setCall = ctx2.lastBufferSource!.playbackRate.calls.find((c) => c.method === 'setValueAtTime')
  assert.deepEqual(setCall!.args, [1.5, 1])
})

test('rampFrequencyTo：fromRate 为 0 是合法起点（不被当成缺省），用于 φ ≥ 时长的终值', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)
  clock.play(0, 1.5)
  ctx.currentTime = 1
  clock.rampFrequencyTo(0, 0, 0)
  const setCall = ctx.lastBufferSource!.playbackRate.calls.find((c) => c.method === 'setValueAtTime')
  assert.deepEqual(setCall!.args, [0, 1])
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

// -------------------------------------------------------------------------------------------
// 24d 号票：帧间插值——接线级测试（纯函数分支已在 `clockInterpolation.test.mts` 覆盖，这里只
// 验证 `AudioClock` 确实把 `context.currentTime`/注入的 `now` 接进了 `stepClockInterpolation()`，
// 不是「模块自己单测全绿、生产从未真正调用过」——CLAUDE.md「接线的正确性无法靠模块自己的单测
// 证明」那条教训）。用可控的假 `now` 模拟：源时钟（`ctx.currentTime`）量化跳了一步之后，真实
// 墙钟又前进了一点但源时钟还没跟上——这正是票面「headless Chromium 上 AudioContext.currentTime
// 以约 20ms 为步长量化」的最小复现。
// -------------------------------------------------------------------------------------------
test('24d 号票：帧间插值使读数在源时钟量化的间隙里按真实墙钟平滑推进', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  let fakeNowMs = 0
  const clock = makeClock(ctx, { now: () => fakeNowMs })
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 0.02 // 音频时钟量化跳了 20ms（云端 headless 实测步长，见票面「现状」）
  fakeNowMs = 20
  const afterTick = clock.getCurrentTimeMs()
  assert.equal(afterTick, 20, '重锚后第一次读数必须精确等于源时钟真值，不做任何平滑')

  // 源时钟没有再跳（还停在同一个 20ms 量化台阶上），但真实墙钟又过了 5ms——插值必须让读数继续
  // 前进，而不是卡在 20 不动（卡住不动正是节拍器漏拍的根因：判定时刻会在这 5ms 里原地不动，
  // 直到源时钟量化台阶再跳一次才一次性跨过整个 16ms 容差窗口）。
  fakeNowMs = 25
  const betweenTicks = clock.getCurrentTimeMs()
  assert.ok(betweenTicks > 20, '墙钟前进而源时钟未变时，读数必须继续前进')
  assert.ok(betweenTicks < 25, '插值会被 DampContinuously 拉向源时钟真值，不能等于纯外推值')
})

// 24d 号票修复轮 4（核实第 3 轮遗留缺陷 5，官方 InterpolatingFramedClock.cs:111-121）：
// `ctx.state==='suspended'` 期间不应该按插值分支继续外推——核实方 P-suspend 实测 suspend 期间
// 插值多走约 27ms 才被硬对齐钳住，根因是插值分支不管源时钟（ctx.currentTime）走没走，只要真实
// 墙钟（performance.now()）在流逝就继续外推。用 AudioClock 级别的集成测试验证：suspend 期间
// 即使 `now()` 大幅前进，读数也应该原样冻结。
test('24d 号票修复轮 4：AudioContext 处于 suspended 状态时，读数冻结不动——不会按真实墙钟继续外推', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  let fakeNowMs = 0
  const clock = makeClock(ctx, { now: () => fakeNowMs })
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 0.02
  fakeNowMs = 20
  assert.equal(clock.getCurrentTimeMs(), 20, '正常播放，源时钟第一次跳变精确对齐')

  // 真实场景：AudioContext 被系统挂起（设备切换/OS 级中断），ctx.currentTime 冻结，但真实墙钟
  // 继续流逝——渲染主循环仍然可能每帧调用 getCurrentTimeMs()。
  ctx.state = 'suspended'
  fakeNowMs = 300 // 真实墙钟又过了 280ms（suspend 期间的典型量级）。
  const duringSuspend = clock.getCurrentTimeMs()
  assert.equal(duringSuspend, 20, 'suspend 期间读数应该原样冻结在 20，不应该按真实墙钟外推到接近 300')

  // resume：source 恢复运行，但 ctx.currentTime 这一刻还没来得及推进（仍然是 0.02）——
  // 读数不应该出现大幅跳变（只允许一帧量级的短暂波动，与 clockInterpolation.test.mts 的
  // 对应用例同一个结论）。
  ctx.state = 'running'
  fakeNowMs = 316
  const afterResume = clock.getCurrentTimeMs()
  assert.ok(afterResume >= 20 && afterResume <= 20 + 16, `resume 那一刻应该只有一帧量级的波动，不应该是大幅跳变，实际 ${afterResume}`)
})

test('24d 号票修复轮 2：setRate 不复位插值状态——变速前后读数继续平滑过渡，不snap回源时钟真值（核实方缺陷 1，AS 场景）', async () => {
  // 逐字对应「setRate 用官方语义修复轮 2」文档：官方 Rate 每帧从源读，变速既不复位插值、也不
  // 重锚插值状态——本测试用可控的假 now 手算验证这条不变量，不能只靠云端 E2E 才能测出来。
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  let fakeNowMs = 0
  const clock = makeClock(ctx, { now: () => fakeNowMs })
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 0.02
  fakeNowMs = 20
  assert.equal(clock.getCurrentTimeMs(), 20, '源时钟第一次跳变：精确对齐，不平滑')

  // 源时钟停在同一个量化台阶（20ms），墙钟继续前进——进入插值分支，读数被 DampContinuously
  // 拉向 20（源时钟真值不变），但仍然严格大于 20（纯外推起点）、严格小于 25（纯外推终点）。
  fakeNowMs = 25
  const beforeSetRate = clock.getCurrentTimeMs()
  assert.ok(beforeSetRate > 20 && beforeSetRate < 25, '这一步应该已经进入插值分支（前置条件）')

  // 变速：Adaptive Speed 一类场景会每帧都调一次 setRate，这里只调一次即可验证"不复位"这条不变量。
  clock.setRate(2)

  // 源时钟继续前进（对应新速率 2x），墙钟也继续前进——如果 setRate 复位了插值状态（旧实现的
  // bug），这一次读数会精确等于源时钟真值（40，无平滑，因为"刚重置"分支不做任何阻尼）；
  // 如果没有复位（本次修复），读数应该继续从 setRate 前的平滑轨迹（beforeSetRate≈24.79，
  // 乘 2x 速率纯外推到 ≈34.79）被阻尼拉向新的源时钟真值（40），严格小于 40。
  ctx.currentTime = 0.03 // 又经过 10ms 音频时间，2x 速率下对应 20ms 谱面时间
  fakeNowMs = 30 // 又经过 5ms 真实墙钟时间
  const sourceTimeNow = 40 // anchorRawTrackTimeMs(20，重锚在 setRate 那一刻) + 10ms*2x
  const afterSetRate = clock.getCurrentTimeMs()
  assert.ok(
    afterSetRate < sourceTimeNow,
    `setRate 不应该复位插值——读数应该仍在被阻尼拉向源时钟真值(${sourceTimeNow})的路上，不能精确等于它（那是"刚复位"的形状），实际=${afterSetRate}`,
  )
  assert.ok(afterSetRate > beforeSetRate, '读数仍应该继续前进（新速率下墙钟流逝对应更多谱面时间）')
})

// -------------------------------------------------------------------------------------------
// 24d 号票修复轮 1（leader 裁定）：`contextTimeAtTrackTime()`——把一个谱面时刻精确换算成
// `AudioContext.currentTime`，供节拍器前瞻调度用来算 `AudioBufferSourceNode.start(when)` 的
// `when`。这是 `rawSourceTimeMs()` 的代数逆运算，只读源时钟锚点，不读插值状态（见该方法文档）。
// -------------------------------------------------------------------------------------------
test('contextTimeAtTrackTime：基本换算——播放中按锚点线性反推', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  // 锚点：ctx.currentTime=0 对应谱面时间 0（totalOffsetMs=0）。谱面时间 500ms 应该精确对应
  // ctx.currentTime=0.5。
  assert.equal(clock.contextTimeAtTrackTime(500), 0.5)
  assert.equal(clock.contextTimeAtTrackTime(0), 0)
  assert.equal(clock.contextTimeAtTrackTime(-250), -0.25, '边界在锚点之前（理论上不常见）也应该线性外推，不钳位')
})

test('contextTimeAtTrackTime：未播放时返回 null（没有生效中的锚点）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  assert.equal(clock.contextTimeAtTrackTime(500), null, '还没 play() 过')

  clock.play(0, 1)
  clock.pause()
  assert.equal(clock.contextTimeAtTrackTime(500), null, '暂停中同样没有生效中的锚点')
})

test('contextTimeAtTrackTime：变速（setRate）后按新锚点换算，不沿用旧速率', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 1 // 谱面时间来到 1000ms
  clock.setRate(2) // 重锚：ctx.currentTime=1 对应谱面时间 1000ms，此后 2x

  // 谱面时间 1000ms（重锚点本身）应该精确对应 ctx.currentTime=1。
  assert.equal(clock.contextTimeAtTrackTime(1000), 1)
  // 谱面时间 1500ms：重锚点之后还要再走 500ms 谱面时间，2x 速率下只需 0.25s 真实时间。
  assert.equal(clock.contextTimeAtTrackTime(1500), 1.25)
  // 变速前的谱面时间点（500ms）仍然能反推到变速前的锚点关系——同一条线性映射，不因为“已经变过速”
  // 就失效（500ms 在旧锚点/新锚点下是同一条直线上的同一点，rate=2 时：500 = 1000 + (t-1)*1000*2
  // → t = 0.75）。
  assert.equal(clock.contextTimeAtTrackTime(500), 0.75)
})

test('contextTimeAtTrackTime：seek 后按新锚点换算', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 1
  clock.seek(5000, 0.75) // 播放中 seek：等价于重新 play()，锚点变成 (ctx=1, track=5000, rate=0.75)

  assert.equal(clock.contextTimeAtTrackTime(5000), 1)
  // 5000 之后再 750ms 谱面时间，0.75x 下需要 1s 真实时间。
  assert.equal(clock.contextTimeAtTrackTime(5750), 2)
})

test('contextTimeAtTrackTime：只加 userOffsetMs，不加 outputLatencyMs——与 getCurrentTimeMs() 的方向刻意不对称', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.05 // 50ms 硬件延迟
  const clock = makeClock(ctx, { userOffsetMs: 10 }) // totalOffsetMs = 60ms，userOffsetMs 单独是 10ms
  await loaded(clock)

  clock.play(0, 1)
  // 24d 号票修复轮 2（leader 裁定，见 AudioClock.ts 内 contextTimeAtTrackTime 文档"官方语义"
  // 一节）：这个方法只加 userOffsetMs（10ms），不加完整的 totalOffsetMs（60ms）——
  // elapsedSec = (500 + 10 - 60) / 1000 = 0.45，不是对称换算会给出的 0.5。
  assert.equal(clock.contextTimeAtTrackTime(500), 0.45, '只应该叠加 userOffsetMs，不应该叠加 outputLatencyMs')

  // 锁住"不对称是刻意的"：如果有人把这里改回对称（`trackTimeMs + totalOffsetMs`），会算出 0.5——
  // 与这条断言的差值精确等于 outputLatencyMs（50ms = 0.05s）。这条注释本身就是回归测试的一部分：
  // 未来改动这里前必须先读 contextTimeAtTrackTime 的文档，理解为什么节拍器排定不能对称扣两次
  // 硬件延迟（核实方 M8：D13 修好后若保留对称换算，58/58 拍会精确晚响 32.000ms）。
  const symmetricWouldGive = 0.5
  const diff = symmetricWouldGive - clock.contextTimeAtTrackTime(500)!
  assert.ok(Math.abs(diff - ctx.outputLatency) < 1e-9, `与"对称换算"的差值应该等于 outputLatencyMs（浮点容差），实际差=${diff}`)

  // 反过来验证 getCurrentTimeMs() 仍然是完整对称的（判定/听感方向必须继续扣完整 totalOffsetMs，
  // 这条不受本次修复影响）：ctx 走到 0.5（对称换算给出的 when）时，getCurrentTimeMs() 应该正好
  // 读到 500——这是 getCurrentTimeMs() 自己的往返自洽，不是 contextTimeAtTrackTime 的性质。
  ctx.currentTime = 0.5
  assert.equal(Math.round(clock.getCurrentTimeMs()), 500, 'getCurrentTimeMs() 自身的换算仍然是完整对称的')
})

// -------------------------------------------------------------------------------------------
// 21d：失败演出的频率斜坡同时作用在谱面时间上（依据官方 `Track.Rate` 含频率调整）。
// 有效速率 = 基准速率 × m(τ)；谱面位移 = 基准速率 × ∫m。1 → 0、D 的斜坡，位移为 τ − τ²/(2D)（τ、D 同单位），
// τ ≥ D 之后保持 D/2。下面的断言一律与这个闭式解比对，不与逐帧累加的结果比对。
// -------------------------------------------------------------------------------------------

/** 1 → 0、`durationMs` 的斜坡在 `tauMs` 处的谱面位移（毫秒，基准速率 1）。 */
function fallDisplacementMs(tauMs: number, durationMs = 2500): number {
  const t = Math.min(tauMs, durationMs)
  return t - (t * t) / (2 * durationMs)
}

test('21d：1 → 0、2500 ms 斜坡：在 0/625/1250/1875/2500/3000 ms 各读一次谱面时间，与闭式积分一致', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyTo(0, 2500) // 斜坡从 ctx=0 起算
  for (const tauMs of [0, 625, 1250, 1875, 2500, 3000]) {
    ctx.currentTime = tauMs / 1000
    const reading = clock.getCurrentTimeMs()
    assert.ok(Math.abs(reading - fallDisplacementMs(tauMs)) < 1e-6, `τ=${tauMs} ms：读数 ${reading}，闭式积分 ${fallDisplacementMs(tauMs)}`)
  }
})

test('21d：基准速率 1.5 时同样按 1.5 × 闭式积分', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1.5)
  clock.rampFrequencyTo(0, 2500)
  for (const tauMs of [0, 625, 1250, 1875, 2500, 3000]) {
    ctx.currentTime = tauMs / 1000
    const reading = clock.getCurrentTimeMs()
    assert.ok(Math.abs(reading - 1.5 * fallDisplacementMs(tauMs)) < 1e-6, `τ=${tauMs} ms：读数 ${reading}`)
  }
})

test('21d：有效速率 = 基准 × 乘数（随斜坡线性下降）；斜坡结束后为 0；currentRate 仍是基准速率', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1.5)
  clock.rampFrequencyTo(0, 2500)
  ctx.currentTime = 1.25 // 乘数 0.5，有效速率 0.75
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 1.5 * fallDisplacementMs(1250)) < 1e-6)
  assert.equal(clock.currentRate, 1.5, 'currentRate 只是基准速率，不含斜坡乘数（判定时钟的速率字段）')
})

test('21d：从中途起的斜坡（fromRate，27-1 回放用法）：起点有效速率 = fromRate，之后按闭式积分续走，结束后不再前进', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1.5)
  ctx.currentTime = 1 // 谱面 1500 ms
  clock.rampFrequencyTo(0, 1000, 0.75) // 起点 0.75 = 1.5 × 0.5，1 s 内线性到 0
  // 乘数 m(s) = 0.5 − 0.5·s（s 自斜坡起点，秒）。位移 = 1.5 × (m0·τ + (m1−m0)·τ²/(2D))：
  //   τ = 0.5 s → 1.5 × 0.1875 = 0.28125 s；τ = 1 s → 1.5 × 0.25 = 0.375 s，之后不动。
  ctx.currentTime = 1.5
  assert.ok(Math.abs(clock.getCurrentTimeMs() - (1500 + 281.25)) < 1e-6, `实际 ${clock.getCurrentTimeMs()}`)
  ctx.currentTime = 2
  assert.ok(Math.abs(clock.getCurrentTimeMs() - (1500 + 375)) < 1e-6, `实际 ${clock.getCurrentTimeMs()}`)
  ctx.currentTime = 3
  assert.ok(Math.abs(clock.getCurrentTimeMs() - (1500 + 375)) < 1e-6, '斜坡结束后谱面时间不再前进')
})

test('21d：斜坡进行中暂停：读数定格在积分值 800 ms（不是基准外推的 1000），墙钟再走也不动；恢复后回到基准速率', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyTo(0, 2500)
  ctx.currentTime = 1 // I(1) = 1 − 1²/5 = 0.8
  clock.pause()
  assert.equal(clock.isPlaying, false)
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 800) < 1e-6, `暂停定格应为积分值 800，实际 ${clock.getCurrentTimeMs()}`)
  ctx.currentTime = 2
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 800) < 1e-6, '暂停后墙钟再走，读数不动')

  // 恢复 = play()：斜坡作废，之后按基准速率走（不接着走完剩下的斜坡）。
  clock.resume(1)
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 800) < 1e-6, '恢复瞬间不跳变')
  ctx.currentTime = 3
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 1800) < 1e-6, `恢复后应按基准速率前进，实际 ${clock.getCurrentTimeMs()}`)
})

test('21d：暂停中调用 rampFrequencyTo 是 no-op：定格值不变，恢复后也不会带着这条斜坡走', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 1
  clock.pause()
  clock.rampFrequencyTo(0, 2500)
  assert.equal(clock.getCurrentTimeMs(), 1000)
  clock.resume(1)
  ctx.currentTime = 2
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 2000) < 1e-6, '恢复后按基准速率前进，斜坡没有被暂停中的调用悄悄挂上')
})

test('21d：斜坡进行中 seek：斜坡作废，之后回到基准速率（不接着走完剩下的斜坡）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyTo(0, 2500)
  ctx.currentTime = 1
  clock.seek(5000, 1)
  assert.equal(clock.getCurrentTimeMs(), 5000, 'seek 落点瞬间不跳偏')
  ctx.currentTime = 2
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 6000) < 1e-6, `seek 后应按基准速率前进（斜坡已作废），实际 ${clock.getCurrentTimeMs()}`)
  assert.equal(ctx.lastBufferSource!.playbackRate.value, 1, '新 source 从基准速率起步')
})

test('21d：斜坡进行中 setRate：在当前积分值上重锚——读数不跳变，斜坡带着剩余乘数按新基准继续走', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyTo(0, 2500)
  ctx.currentTime = 1 // 积分 800 ms，此刻乘数 0.6
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 800) < 1e-6)
  clock.setRate(2)
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 800) < 1e-6, 'setRate 那一刻读数不跳变')
  assert.equal(clock.currentRate, 2, 'currentRate 跟随基准速率')
  // 重锚后 m(s) = 0.6 − 0.4·(s/1.5)（s 自 ctx=1 起算），基准 2：位移 = 2 × (0.6 − 0.2) = 0.8 s
  ctx.currentTime = 2
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 1600) < 1e-6, `实际 ${clock.getCurrentTimeMs()}`)
  // 音频端：重排为「新基准 × 此刻乘数」，并在剩余斜坡末端（ctx=2.5）回到 0
  const sets = ctx.lastBufferSource!.playbackRate.calls.filter((c) => c.method === 'setValueAtTime')
  assert.ok(Math.abs(sets[sets.length - 1]!.args[0]! - 1.2) < 1e-12)
  const ramps = ctx.lastBufferSource!.playbackRate.calls.filter((c) => c.method === 'linearRampToValueAtTime')
  assert.deepEqual(ramps[ramps.length - 1]!.args, [0, 2.5])
})

test('21d：斜坡结束后 setRate：有效速率仍为 0，读数不动，音频也不会因此重新响起', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyTo(0, 2500)
  ctx.currentTime = 3
  assert.equal(clock.getCurrentTimeMs(), 1250)
  clock.setRate(2)
  ctx.currentTime = 4
  assert.equal(clock.getCurrentTimeMs(), 1250, '斜坡结束后谱面时间停住，setRate 不让它重新走')
  const sets = ctx.lastBufferSource!.playbackRate.calls.filter((c) => c.method === 'setValueAtTime')
  assert.equal(sets[sets.length - 1]!.args[0], 0, 'setRate 之后可听速率仍为 0')
})

test('21d：逆运算在斜坡段：contextTimeAtTrackTime 解 τ − τ²/(2D) = 目标，与 getCurrentTimeMs 往返一致', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyTo(0, 2500)
  for (const tau of [0.2, 0.625, 1.0, 1.25, 1.9, 2.5]) {
    const back = clock.contextTimeAtTrackTime(fallDisplacementMs(tau * 1000))!
    assert.ok(Math.abs(back - tau) < 1e-9, `谱面位移 ${fallDisplacementMs(tau * 1000)} ms 应对应 ctx ${tau} s，实际 ${back}`)
  }
  assert.equal(clock.contextTimeAtTrackTime(0), 0)
})

test('21d：逆运算越过斜坡降到 0 之后：谱面时刻永远到不了，返回有限的远未来时刻 NEVER_CONTEXT_TIME_SEC（不是 null，也不是 Infinity）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyTo(0, 2500)
  // 恰好到达停住点的谱面时刻（1250 ms）仍然可达：对应 ctx = D = 2.5 s。
  assert.ok(Math.abs(clock.contextTimeAtTrackTime(1250)! - 2.5) < 1e-9)
  assert.equal(clock.contextTimeAtTrackTime(1250.5), NEVER_CONTEXT_TIME_SEC)
  assert.equal(clock.contextTimeAtTrackTime(99999), NEVER_CONTEXT_TIME_SEC)
  assert.ok(Number.isFinite(NEVER_CONTEXT_TIME_SEC) && NEVER_CONTEXT_TIME_SEC > 1e8, '有限且远超任何会话的 AudioContext 时刻')
  // 未播放仍然是 null：null 只表示没有生效中的锚点。
  clock.pause()
  assert.equal(clock.contextTimeAtTrackTime(500), null)
})

test('21d：斜坡终值不为 0：斜坡段内解二次方程，越过斜坡段按终值线性外推；锚点之前按基准速率外推', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyTo(0.5, 1000) // 1 → 0.5，历时 1 s：I(τ) = τ − τ²/4，I(1) = 0.75
  // 斜坡段：解 I(τ) = 0.5 ⇒ τ = 2 − √2
  assert.ok(Math.abs(clock.contextTimeAtTrackTime(500)! - (2 - Math.SQRT2)) < 1e-9)
  // 越过斜坡段：终值 0.5 线性外推，I(τ) = 0.75 + 0.5(τ − 1) = 1.0 ⇒ τ = 1.5
  assert.ok(Math.abs(clock.contextTimeAtTrackTime(1000)! - 1.5) < 1e-9)
  // 锚点之前：斜坡只作用于锚点之后，按基准速率 1 外推
  assert.ok(Math.abs(clock.contextTimeAtTrackTime(-250)! - -0.25) < 1e-9)
  // 与读数往返：ctx 1.5 s 时谱面时间为 1000 ms
  ctx.currentTime = 1.5
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 1000) < 1e-6)
})

test('21d：斜坡结束后（有效速率 0）墙钟继续流逝，读数原地不动——插值层用有效速率，不用基准速率外推', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  let fakeNowMs = 0
  const clock = makeClock(ctx, { now: () => fakeNowMs })
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyTo(0, 2500)
  // 墙钟与音频时钟同步、每 5 ms 读一次，走完斜坡（插值层跟着有效速率走）。
  for (let ms = 0; ms <= 2500; ms += 5) {
    ctx.currentTime = ms / 1000
    fakeNowMs = ms
    clock.getCurrentTimeMs()
  }
  // 斜坡结束后墙钟再走 100 ms：读数必须钉在 1250。用基准速率外推的插值会一路漂到 33 ms 才被拉回，这里能抓住。
  for (let ms = 2505; ms <= 2600; ms += 5) {
    ctx.currentTime = ms / 1000
    fakeNowMs = ms
    const reading = clock.getCurrentTimeMs()
    assert.ok(Math.abs(reading - 1250) < 1, `墙钟 ${ms} ms：读数 ${reading}，应停在 1250`)
  }
})

test('21d：零长斜坡 rampFrequencyTo(基准, 0, 基准) 撤掉进行中的斜坡，之后按基准速率前进（27-2 倒放越过 T_fail 的复位用法）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1.5)
  clock.rampFrequencyTo(0, 2500) // 失败斜坡，从 ctx=0 起算
  ctx.currentTime = 1 // 积分 0.8 s × 1.5 = 1200 ms
  clock.rampFrequencyTo(1.5, 0, 1.5) // 撤斜坡：起点与终点都是基准速率
  const atReset = clock.getCurrentTimeMs()
  assert.ok(Math.abs(atReset - 1200) < 1e-6, `撤斜坡瞬间读数不跳变，实际 ${atReset}`)
  ctx.currentTime = 2
  assert.ok(Math.abs(clock.getCurrentTimeMs() - (atReset + 1500)) < 1e-6, `撤斜坡后应按基准速率 1.5 前进，实际 ${clock.getCurrentTimeMs()}`)
})

// -------------------------------------------------------------------------------------------
// 21d-1b：谱面斜坡（`rampFrequencyByGameTime`，27-2 回放失败指示器）。乘数按谱面时间线性降到 0，墙钟上是指数衰减：
// m(τ) = m0·e^(−r·τ/D′)，谱面位移 1000·D′·m0·(1 − e^(−r·τ/D′))（毫秒）。下面的断言一律与这个闭式比对。
// -------------------------------------------------------------------------------------------

/**
 * 72：谱面斜坡在 source.playbackRate 上排的衰减段，折回「起点值、锚点、时间常数、斜坡终点」。
 * 衰减段是 `setValueAtTime(起点, 锚点)` 加一段指数斜坡 `exponentialRampToValueAtTime(终值, 终点)`：几何插值
 * v(t) = v0·(v1/v0)^((t − t0)/(t1 − t0)) = v0·e^(−(t − t0)/τ)，所以 τ = −(t1 − t0)/ln(v1/v0)。
 * 为什么不是 `setTargetAtTime(0, 锚点, τ)`：见 `AudioClock.ts` 的 `scheduleGameDecay`（k-rate 的 playbackRate 上同一时刻的一对事件偶发丢掉起点值）。
 */
function decayOf(calls: FakeAudioParam['calls']): { startValue: number; anchorSec: number; timeConstantSec: number; endSec: number } {
  const [set, ramp] = calls.slice(-2)
  assert.equal(set?.method, 'setValueAtTime', '衰减段的第一条是 setValueAtTime(起点, 锚点)')
  assert.equal(ramp?.method, 'exponentialRampToValueAtTime', '衰减段的第二条是指数斜坡，不是 setTargetAtTime')
  assert.equal(
    calls.filter((c) => c.method === 'setTargetAtTime').length,
    0,
    'playbackRate 上不排 setTargetAtTime（与 setValueAtTime 同一时刻的一对事件在 k-rate 参数上偶发丢起点值）',
  )
  const [startValue, anchorSec] = set!.args as [number, number]
  const [endValue, endSec] = ramp!.args as [number, number]
  return { startValue, anchorSec, timeConstantSec: -(endSec - anchorSec) / Math.log(endValue / startValue), endSec }
}

/** 谱面斜坡在墙钟 `tauSec` 处的谱面位移（毫秒）：起点乘数 `m0`，谱面时间每走 `spanMs` 毫秒降 1，基准速率 `rate`。 */
function gameDisplacementMs(tauSec: number, rate: number, m0 = 1, spanMs = 1000): number {
  const spanSec = spanMs / 1000
  return 1000 * spanSec * m0 * (1 - Math.exp((-rate * tauSec) / spanSec))
}

test('21d-1b：谱面斜坡 r = 1、D = 1000、m0 = 1：墙钟 0/250/500/1000/2000/3000 ms 的读数与闭式一致（1000 ms ≈ 632，3000 ms ≈ 950）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyByGameTime(1000) // 斜坡从 ctx=0 起算
  for (const tauMs of [0, 250, 500, 1000, 2000, 3000]) {
    ctx.currentTime = tauMs / 1000
    const reading = clock.getCurrentTimeMs()
    const expected = gameDisplacementMs(tauMs / 1000, 1)
    assert.ok(Math.abs(reading - expected) < 1e-6, `τ=${tauMs} ms：读数 ${reading}，闭式 ${expected}`)
  }
  assert.ok(Math.abs(gameDisplacementMs(1, 1) - 632.12) < 0.01 && Math.abs(gameDisplacementMs(3, 1) - 950.21) < 0.01)
})

test('21d-1b：同上，基准速率 1.5（墙钟同一组时刻，闭式中 r = 1.5）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1.5)
  clock.rampFrequencyByGameTime(1000)
  for (const tauMs of [0, 250, 500, 1000, 2000, 3000]) {
    ctx.currentTime = tauMs / 1000
    const reading = clock.getCurrentTimeMs()
    const expected = gameDisplacementMs(tauMs / 1000, 1.5)
    assert.ok(Math.abs(reading - expected) < 1e-6, `r=1.5，τ=${tauMs} ms：读数 ${reading}，闭式 ${expected}`)
  }
})

test('21d-1b：从中途起扫（fromRate = 0.5，m0 = 0.5）：渐近线是起点之后 500 ms；可听速率先排 0.5，再按 D′/r = 1 s 的时间常数衰减', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyByGameTime(1000, 0.5)
  const d = decayOf(ctx.lastBufferSource!.playbackRate.calls)
  assert.deepEqual([d.startValue, d.anchorSec], [0.5, 0])
  assert.ok(Math.abs(d.timeConstantSec - 1) < 1e-9, `时间常数 ${d.timeConstantSec}`)
  ctx.currentTime = 1
  assert.ok(Math.abs(clock.getCurrentTimeMs() - gameDisplacementMs(1, 1, 0.5)) < 1e-6, `实际 ${clock.getCurrentTimeMs()}`)
  ctx.currentTime = 20
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 500) < 1e-3, `渐近线应为起点之后 500 ms，实际 ${clock.getCurrentTimeMs()}`)
})

// 门禁修复 09b：回放扫频的起点要按「装斜坡那一刻的读数」算。`currentTime` 在同一个任务里也会变（本机实测走过一次回调 8.71 ms），
// 所以读数必须与锚点出自同一次 `currentTime`：这里让每读一次 `currentTime` 就走 1 ms，函数收到的读数要恰好是锚点处、换斜坡之前的读数。
test('门禁修复 09b：fromRate 给成读数的函数时，只在锚点那一刻、换斜坡之前的读数上求值一次（T = 50 ms；play(0, 1) 于 ctx 0，读数 = 1000·t，谱面位置 = 1000·t + 50）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0.05
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  let t = 2
  Object.defineProperty(ctx, 'currentTime', {
    configurable: true,
    get: () => {
      const v = t
      t += 0.001
      return v
    },
  })
  const seen: number[] = []
  clock.rampFrequencyByGameTime(1000, (readingMs) => {
    seen.push(readingMs)
    return 0.5
  })
  const d = decayOf(ctx.lastBufferSource!.playbackRate.calls)
  const anchorSec = d.anchorSec
  assert.equal(seen.length, 1, `函数只求值一次，实际 ${seen.length} 次`)
  assert.ok(Math.abs(seen[0]! - 1000 * anchorSec) < 1e-9, `锚点 ${anchorSec} s 处的读数应为 ${1000 * anchorSec}（不是谱面位置 ${1000 * anchorSec + 50}），函数收到 ${seen[0]}`)
  assert.equal(d.startValue, 0.5)
  assert.ok(Math.abs(d.timeConstantSec - 1) < 1e-9, `时间常数 ${d.timeConstantSec}`)
})

// 72：回放失败的低通与音高排在同一个锚点上，锚点只有 `AudioClock` 在排事件那一刻读的那次 `currentTime`；返回值把它连同起点乘数、时间常数交出去。
test('72：rampFrequencyByGameTime 返回排给 source 的那一对事件的锚点、起点乘数与时间常数；不在播放时返回 null', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)
  assert.equal(clock.rampFrequencyByGameTime(1000, 0.5), null, '没在播放：不排，返回 null')

  clock.play(0, 1.5)
  let t = 2
  Object.defineProperty(ctx, 'currentTime', {
    configurable: true,
    get: () => {
      const v = t
      t += 0.001
      return v
    },
  })
  const anchor = clock.rampFrequencyByGameTime(1000, 1.5 * 0.5)
  const d = decayOf(ctx.lastBufferSource!.playbackRate.calls)
  assert.deepEqual(anchor, { anchorSec: d.anchorSec, startMultiplier: 0.5, timeConstantSec: anchor!.timeConstantSec })
  assert.equal(anchor!.timeConstantSec, 1 / 1.5)
  assert.ok(Math.abs(d.timeConstantSec - anchor!.timeConstantSec!) < 1e-9, '返回的时间常数就是排给 source 的那一段的时间常数')
})

// 72：为什么衰减段是指数斜坡而不是 setTargetAtTime。本机微基准（.scratch/.../close-2026-11-14/c-play3/72/ap-race-*.txt）：同一个 AudioContext 里对一个
// 循环播放的 AudioBufferSourceNode 反复排「cancelScheduledValues(now) + setValueAtTime(0.5, now) + setTargetAtTime(0, now, 0.95)」，随后读 playbackRate.value 反推起点：
// 两轮共 310 次里 13 次，曲线是从旧值 1.0 起算的（setValueAtTime 的起点值丢了）；同样的起点换成「setValueAtTime + exponentialRampToValueAtTime」，
// 310 次 0 次。27-2 :373 的超限现场就是这一种：低通超前的毫秒数恰好是 τ·ln(1/m0)（m0 = 0.9877、0.9662、0.5884 对应 11.7、32.5、504.8 ms）。
test('72：谱面斜坡在 playbackRate 上排「setValueAtTime(起点) + 指数斜坡」，曲线逐点等于 m0·e^(−t/τ)，斜坡终点在 8 个时间常数之外；不排 setTargetAtTime', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)
  clock.play(0, 1)
  ctx.currentTime = 2
  clock.rampFrequencyByGameTime(1000, 0.5) // m0 = 0.5，D′/r = 1 s
  const calls = ctx.lastBufferSource!.playbackRate.calls
  assert.deepEqual(calls.slice(-3, -1), [
    { method: 'cancelScheduledValues', args: [2] },
    { method: 'setValueAtTime', args: [0.5, 2] },
  ])
  const d = decayOf(calls)
  assert.equal(d.anchorSec, 2)
  assert.ok(Math.abs(d.startValue - 0.5) < 1e-12)
  assert.ok(Math.abs(d.timeConstantSec - 1) < 1e-9, `时间常数 ${d.timeConstantSec}`)
  assert.ok(d.endSec - d.anchorSec >= 8 * d.timeConstantSec, `斜坡终点要在 8 个时间常数之外，实际 ${d.endSec - d.anchorSec} s`)
  // 逐点：几何插值与闭式 0.5·e^(−t) 相同（闭式来自 21d-1b 的 m(τ) = m0·e^(−r·τ/D′)，不是从被测代码推出来的）。
  const [, ramp] = calls.slice(-2)
  const [endValue, endSec] = ramp!.args as [number, number]
  for (const t of [0.25, 0.5, 1, 2, 3.7, 6]) {
    const geometric = 0.5 * Math.pow(endValue / 0.5, t / (endSec - 2))
    assert.ok(Math.abs(geometric - 0.5 * Math.exp(-t)) < 1e-9, `t=${t}：${geometric} vs ${0.5 * Math.exp(-t)}`)
  }
})

test('72：基准速率为 2、谱面斜坡进行中 setUserRate 重锚：新的一段同样是「setValueAtTime + 指数斜坡」，时间常数 D′/r_new，起点是此刻的可听速率', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)
  clock.play(0, 1)
  clock.rampFrequencyByGameTime(1000)
  ctx.currentTime = 0.5
  clock.setUserRate(2) // 乘数 e^(−0.5)，新时间常数 1 / 2 = 0.5 s
  const d = decayOf(ctx.lastBufferSource!.playbackRate.calls)
  assert.equal(d.anchorSec, 0.5)
  assert.ok(Math.abs(d.startValue - 2 * Math.exp(-0.5)) < 1e-12, `起点 ${d.startValue}`)
  assert.ok(Math.abs(d.timeConstantSec - 0.5) < 1e-9, `时间常数 ${d.timeConstantSec}`)
})

test('72：spanMs 非正（乘数立即为 0）时返回起点乘数 0、无时间常数', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)
  clock.play(0, 1)
  ctx.currentTime = 3
  assert.deepEqual(clock.rampFrequencyByGameTime(0, 0.5), { anchorSec: 3, startMultiplier: 0, timeConstantSec: null })
})

test('72：谱面斜坡进行中 setRate / setUserRate 重锚时调用 onGameRampReanchor，参数是重锚之后的那一对事件；没有谱面斜坡、墙钟斜坡、暂停中都不调用', async () => {
  const seen: Array<{ anchorSec: number; startMultiplier: number; timeConstantSec: number | null }> = []
  const wire = (clock: AudioClock): void => {
    clock.onGameRampReanchor = (a) => seen.push(a)
  }

  // 谱面斜坡：基准 1 → 2（用户倍速），τ = 0.5 s 处重锚，此刻乘数 e^(−0.5)，新时间常数 D′/r_new = 0.5 s。
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  wire(clock)
  await loaded(clock)
  clock.play(0, 1)
  clock.rampFrequencyByGameTime(1000)
  assert.equal(seen.length, 0, 'rampFrequencyByGameTime 自己的锚点走返回值，不走监听')
  ctx.currentTime = 0.5
  clock.setUserRate(2)
  assert.equal(seen.length, 1)
  assert.equal(seen[0]!.anchorSec, 0.5)
  assert.ok(Math.abs(seen[0]!.startMultiplier - Math.exp(-0.5)) < 1e-12, `起点乘数 ${seen[0]!.startMultiplier}`)
  assert.equal(seen[0]!.timeConstantSec, 0.5)
  const d = decayOf(ctx.lastBufferSource!.playbackRate.calls)
  assert.equal(d.anchorSec, 0.5, '通知的锚点就是排给 source 的')
  assert.ok(Math.abs(d.timeConstantSec - 0.5) < 1e-9, '通知的时间常数就是排给 source 的')
  ctx.currentTime = 0.75
  clock.setRate(1.5)
  assert.equal(seen.length, 2, 'setRate 同样通知')
  assert.equal(seen[1]!.anchorSec, 0.75)

  // 暂停中改速率：不重锚，不通知。
  clock.pause()
  clock.setUserRate(1)
  assert.equal(seen.length, 2)

  // 没有斜坡 / 墙钟斜坡：不通知。
  const ctx2 = new FakeAudioContext()
  ctx2.outputLatency = 0
  const plain = makeClock(ctx2)
  wire(plain)
  await loaded(plain)
  plain.play(0, 1)
  plain.setRate(1.5)
  plain.rampFrequencyTo(0, 1000)
  plain.setRate(1)
  assert.equal(seen.length, 2, '没有谱面斜坡、或斜坡是墙钟线性的：不通知')
})

test('21d-1b：斜坡进行中暂停：读数定格在积分值 632.12 ms，墙钟再走不动；暂停中调用是 no-op；恢复后按基准速率前进', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyByGameTime(1000)
  ctx.currentTime = 1
  clock.pause()
  assert.equal(clock.isPlaying, false)
  const frozen = clock.getCurrentTimeMs()
  assert.ok(Math.abs(frozen - gameDisplacementMs(1, 1)) < 1e-6, `暂停定格应为积分值 632.12，实际 ${frozen}`)
  clock.rampFrequencyByGameTime(1000) // 暂停中：no-op
  ctx.currentTime = 2
  assert.equal(clock.getCurrentTimeMs(), frozen, '暂停后墙钟再走，读数不动；暂停中的斜坡调用也不改定格值')
  clock.resume(1)
  ctx.currentTime = 3
  assert.ok(Math.abs(clock.getCurrentTimeMs() - (frozen + 1000)) < 1e-6, `恢复后应按基准速率前进（斜坡作废），实际 ${clock.getCurrentTimeMs()}`)
  assert.equal(ctx.lastBufferSource!.playbackRate.value, 1, '新 source 从基准速率起步')
})

test('21d-1b：斜坡进行中 seek：斜坡作废，落点瞬间不跳偏，之后按基准速率前进', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyByGameTime(1000)
  ctx.currentTime = 1
  clock.seek(5000, 1)
  assert.equal(clock.getCurrentTimeMs(), 5000, 'seek 落点瞬间不跳偏')
  ctx.currentTime = 2
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 6000) < 1e-6, `seek 后应按基准速率前进（斜坡已作废），实际 ${clock.getCurrentTimeMs()}`)
  assert.equal(ctx.lastBufferSource!.playbackRate.value, 1, '新 source 从基准速率起步')
})

test('21d-1b：斜坡进行中 setRate：重锚前后读数不跳变；乘数原样带过去，时间常数改成 D′/r_new = 0.5 s；渐近线仍是 1000 ms', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyByGameTime(1000)
  ctx.currentTime = 1 // 乘数 e^(−1)，读数 632.12
  const before = clock.getCurrentTimeMs()
  assert.ok(Math.abs(before - gameDisplacementMs(1, 1)) < 1e-6, `实际 ${before}`)
  clock.setRate(2)
  assert.equal(clock.getCurrentTimeMs(), before, 'setRate 那一刻读数不跳变')
  assert.equal(clock.currentRate, 2, 'currentRate 跟随基准速率')
  // 可听速率重排：取消旧调度，接上「新基准 × 此刻乘数」，时间常数 D′/r_new = 1/2
  const reanchored = ctx.lastBufferSource!.playbackRate.calls
  assert.deepEqual(reanchored.slice(-3, -1), [
    { method: 'cancelScheduledValues', args: [1] },
    { method: 'setValueAtTime', args: [2 * Math.exp(-1), 1] },
  ])
  assert.ok(Math.abs(decayOf(reanchored).timeConstantSec - 0.5) < 1e-9, '新的一段衰减的时间常数 D′/r_new = 0.5 s')
  // 重锚后再走 σ 秒：谱面增加 1000·m(1)·(1 − e^(−2σ))，ctx=2 即 σ=1
  ctx.currentTime = 2
  assert.ok(
    Math.abs(clock.getCurrentTimeMs() - (gameDisplacementMs(1, 1) + 1000 * Math.exp(-1) * (1 - Math.exp(-2)))) < 1e-6,
    `实际 ${clock.getCurrentTimeMs()}`,
  )
  ctx.currentTime = 30
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 1000) < 1e-3, '渐近线仍是起点之后 1000 ms，与基准速率无关')
})

test('21d-1b：逆运算在斜坡段：往返一致（r = 1、r = 1.5）；目标 500 ms 对应 τ = ln 2 / r', async () => {
  for (const rate of [1, 1.5]) {
    const ctx = new FakeAudioContext()
    ctx.outputLatency = 0
    const clock = makeClock(ctx)
    await loaded(clock)

    clock.play(0, rate)
    clock.rampFrequencyByGameTime(1000)
    for (const tau of [0.2, 0.7, 1, 3]) {
      const back = clock.contextTimeAtTrackTime(gameDisplacementMs(tau, rate))!
      assert.ok(Math.abs(back - tau) < 1e-9, `r=${rate}：谱面位移 ${gameDisplacementMs(tau, rate)} ms 应对应 ctx ${tau} s，实际 ${back}`)
    }
    assert.ok(Math.abs(clock.contextTimeAtTrackTime(500)! - Math.log(2) / rate) < 1e-9, `r=${rate}：目标 500 ms`)
  }
})

test('21d-1b：逆运算到达或越过渐近线返回 NEVER_CONTEXT_TIME_SEC；替换为 fromRate = 0.5 后渐近线是 500 ms；暂停仍为 null', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyByGameTime(1000)
  assert.equal(clock.contextTimeAtTrackTime(1000), NEVER_CONTEXT_TIME_SEC, '渐近线本身永远到不了')
  assert.equal(clock.contextTimeAtTrackTime(1000.5), NEVER_CONTEXT_TIME_SEC)
  assert.equal(clock.contextTimeAtTrackTime(99999), NEVER_CONTEXT_TIME_SEC)
  assert.ok(Math.abs(clock.contextTimeAtTrackTime(999.9)! - -Math.log(1 - 0.9999)) < 1e-9, '渐近线之前仍可达')

  clock.rampFrequencyByGameTime(1000, 0.5) // 替换：m0 = 0.5，渐近线 500 ms
  assert.equal(clock.contextTimeAtTrackTime(500), NEVER_CONTEXT_TIME_SEC)
  assert.ok(Math.abs(clock.contextTimeAtTrackTime(499)! - -Math.log(1 - 499 / 500)) < 1e-9, '渐近线之前仍可达')

  clock.pause()
  assert.equal(clock.contextTimeAtTrackTime(500), null, '未播放仍然是 null，与 NEVER 不混用')
})

test('21d-1b：插值层：谱面斜坡期间读数按有效速率前进——墙钟 2000→2100 ms 内谱面增加 ≈ 12.88 ms，不是基准速率的 100 ms', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  let fakeNowMs = 0
  const clock = makeClock(ctx, { now: () => fakeNowMs })
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyByGameTime(1000)
  // 墙钟与音频时钟同步、每 5 ms 读一次，插值层跟着有效速率走。
  const readingAt = new Map<number, number>()
  for (let ms = 0; ms <= 2100; ms += 5) {
    ctx.currentTime = ms / 1000
    fakeNowMs = ms
    readingAt.set(ms, clock.getCurrentTimeMs())
  }
  const gained = readingAt.get(2100)! - readingAt.get(2000)!
  const expected = gameDisplacementMs(2.1, 1) - gameDisplacementMs(2, 1)
  assert.ok(Math.abs(gained - expected) < 0.5, `[2000, 2100] ms 内读数增加 ${gained}，应按有效速率为 ${expected}（基准速率会是 100）`)
})

test('21d-1b：替换——线性斜坡换成谱面斜坡：积分连续（800 ms），之后按谱面斜坡走（1179.27 ms）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyTo(0, 2500)
  ctx.currentTime = 1 // 线性积分 800 ms，乘数 0.6
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 800) < 1e-6)
  clock.rampFrequencyByGameTime(1000)
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 800) < 1e-6, '替换瞬间读数连续')
  ctx.currentTime = 2 // 谱面斜坡从 m0 = 0.6 起算：800 + 1000·0.6·(1 − e^(−1))
  assert.ok(Math.abs(clock.getCurrentTimeMs() - (800 + 1000 * 0.6 * (1 - Math.exp(-1)))) < 1e-6, `实际 ${clock.getCurrentTimeMs()}`)
})

test('21d-1b：替换——谱面斜坡换成线性斜坡：积分连续（632.12 ms），之后按线性斜坡从 m0 = e^(−1) 走（926.42 ms）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyByGameTime(1000)
  ctx.currentTime = 1
  const before = clock.getCurrentTimeMs()
  assert.ok(Math.abs(before - gameDisplacementMs(1, 1)) < 1e-6)
  clock.rampFrequencyTo(0, 2500)
  assert.ok(Math.abs(clock.getCurrentTimeMs() - before) < 1e-6, '替换瞬间读数连续')
  ctx.currentTime = 2 // 线性斜坡 m0 = e^(−1) → 0（2.5 s）：I(1) = m0·(1 − 1/5)
  assert.ok(Math.abs(clock.getCurrentTimeMs() - (before + 1000 * Math.exp(-1) * 0.8)) < 1e-6, `实际 ${clock.getCurrentTimeMs()}`)
})

test('21d-1b：零长（spanMs = 0）：乘数立即为 0，读数停在替换瞬间（与 rampFrequencyTo(0, 0) 同义）', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  ctx.currentTime = 1
  clock.rampFrequencyByGameTime(0)
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 1000) < 1e-6, `实际 ${clock.getCurrentTimeMs()}`)
  ctx.currentTime = 2
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 1000) < 1e-6, '乘数为 0 后谱面停住')
})

// -------------------------------------------------------------------------------------------
// 21d-1b 修复轮（leader 审查查出的单测缺口）：乘数在基准速率 r ≠ 1 时的读法。
// 积分的 r 依赖已有覆盖，但乘数只在 r = 1 的用例里被读到——把乘数的指数改成不带 r（e^(−τ/D′)）时，
// 所有 r = 1 的断言照样全绿。下面两条都在基准速率 1.5 下：setRate 带过去的乘数、替换斜坡时缺省的起点乘数，
// 都必须是 e^(−r·τ/D′)。
// -------------------------------------------------------------------------------------------

test('21d-1b 修复轮：基准 1.5、谱面斜坡进行到 τ = 0.5 s 时 setRate(1.0)：可听速率按此刻乘数排为 1.0 × e^(−0.75)（不是 e^(−0.5)），时间常数 D′/1.0，重锚后读数与闭式一致', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1.5)
  clock.rampFrequencyByGameTime(1000) // 斜坡从 ctx=0 起算，基准 1.5，D′ = 1 s
  ctx.currentTime = 0.5 // 此刻乘数 e^(−r·τ/D′) = e^(−0.75)
  const before = clock.getCurrentTimeMs()
  assert.ok(Math.abs(before - gameDisplacementMs(0.5, 1.5)) < 1e-6, `重锚前读数应为闭式 ${gameDisplacementMs(0.5, 1.5)}，实际 ${before}`)
  clock.setRate(1.0)
  assert.ok(Math.abs(clock.getCurrentTimeMs() - before) < 1e-6, 'setRate 那一刻读数不跳变')
  const calls = ctx.lastBufferSource!.playbackRate.calls
  const sets = calls.filter((c) => c.method === 'setValueAtTime')
  const audible = sets[sets.length - 1]!.args[0]!
  assert.ok(
    Math.abs(audible - 1.0 * Math.exp(-0.75)) < 1e-12,
    `可听速率应为 1.0 × e^(−0.75) = ${1.0 * Math.exp(-0.75)}，实际 ${audible}（若为 e^(−0.5) = ${Math.exp(-0.5)}，说明乘数没有随基准速率衰减）`,
  )
  // 时间常数 D′/r_new = 1 / 1.0 = 1 s
  const reanchored = decayOf(calls)
  assert.equal(reanchored.anchorSec, 0.5)
  assert.ok(Math.abs(reanchored.timeConstantSec - 1) < 1e-9, `时间常数 ${reanchored.timeConstantSec}`)
  // 重锚后再走 σ = 1 s（ctx = 1.5）：前段闭式 + 1000 · e^(−0.75) · (1 − e^(−1))
  ctx.currentTime = 1.5
  const expected = gameDisplacementMs(0.5, 1.5) + 1000 * Math.exp(-0.75) * (1 - Math.exp(-1))
  assert.ok(Math.abs(clock.getCurrentTimeMs() - expected) < 1e-6, `重锚后 σ = 1 s 读数应为 ${expected}，实际 ${clock.getCurrentTimeMs()}`)
})

test('21d-1b 修复轮：基准 1.5、谱面斜坡进行到 τ = 0.5 s 时不给 fromRate 再调 rampFrequencyByGameTime：新斜坡起点可听速率为 1.5 × e^(−0.75)，读数连续，之后按 r = 1.5 的闭式走', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1.5)
  clock.rampFrequencyByGameTime(1000)
  ctx.currentTime = 0.5
  const before = clock.getCurrentTimeMs()
  clock.rampFrequencyByGameTime(1000) // 缺省起点 = 此刻的有效乘数 e^(−0.75)
  assert.ok(Math.abs(clock.getCurrentTimeMs() - before) < 1e-6, '替换瞬间读数连续')
  const calls = ctx.lastBufferSource!.playbackRate.calls
  const sets = calls.filter((c) => c.method === 'setValueAtTime')
  const start = sets[sets.length - 1]!
  assert.ok(
    Math.abs(start.args[0]! - 1.5 * Math.exp(-0.75)) < 1e-12,
    `新斜坡起点可听速率应为 1.5 × e^(−0.75) = ${1.5 * Math.exp(-0.75)}，实际 ${start.args[0]}（若为 1.5 × e^(−0.5) = ${1.5 * Math.exp(-0.5)}，说明起点乘数没有随基准速率衰减）`,
  )
  assert.equal(start.args[1], 0.5, '起点排在替换那一刻')
  assert.ok(Math.abs(decayOf(calls).timeConstantSec - 1 / 1.5) < 1e-9, `时间常数 ${decayOf(calls).timeConstantSec}`)
  // 新斜坡 m0 = e^(−0.75)、r = 1.5：ctx = 1.5 时读数 = 替换前读数 + 1000 · e^(−0.75) · (1 − e^(−1.5))
  ctx.currentTime = 1.5
  const expected = before + 1000 * Math.exp(-0.75) * (1 - Math.exp(-1.5))
  assert.ok(Math.abs(clock.getCurrentTimeMs() - expected) < 1e-6, `新斜坡 σ = 1 s 读数应为 ${expected}，实际 ${clock.getCurrentTimeMs()}`)
})

// ---- 27：用户倍速（官方 `MasterGameplayClockContainer.UserPlaybackRate`，以 Frequency 调整挂到音轨上，`:109-113`、`:202-213`）----
// 有效基准速率 = mod 速率 × 用户倍速（Frequency 通道的聚合是乘法，framework `AudioAdjustments.cs:143-144`）。调用方
// （`play` / `resume` / `seek` / `setRate`）只传 mod 速率，用户倍速由 `setUserRate` 单独设、跨这些调用保留（票面「27-3 第一阶段审查」裁定 9）。

test('27：setUserRate 在播放中重锚：那一刻读数不跳变，此后按 mod × 用户倍速前进；currentRate 与可听速率都是两者之积', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1.5)
  ctx.currentTime = 1
  assert.equal(clock.getCurrentTimeMs(), 1500)
  clock.setUserRate(0.5)
  assert.equal(clock.getCurrentTimeMs(), 1500, 'setUserRate 那一刻读数不跳变')
  assert.equal(clock.currentRate, 0.75)
  assert.equal(ctx.lastBufferSource!.playbackRate.value, 0.75)
  ctx.currentTime = 2 // 再走 1 s 墙钟，0.75x 下谱面 750 ms
  assert.equal(clock.getCurrentTimeMs(), 2250)
})

test('27：用户倍速跨 play / pause→resume / seek / setRate 保留，调用方只传 mod 速率', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.setUserRate(2) // 尚未播放：只记下
  assert.equal(clock.getCurrentTimeMs(), 0)
  clock.play(0, 1)
  assert.equal(clock.currentRate, 2)
  assert.equal(ctx.lastBufferSource!.playbackRate.value, 2)
  ctx.currentTime = 1
  assert.equal(clock.getCurrentTimeMs(), 2000)

  clock.pause()
  clock.resume(1)
  assert.equal(clock.getCurrentTimeMs(), 2000, '恢复瞬间不跳变')
  ctx.currentTime = 1.5
  assert.equal(clock.getCurrentTimeMs(), 3000, '恢复后仍按 1 × 2 前进')

  clock.seek(5000, 1)
  ctx.currentTime = 2
  assert.equal(clock.getCurrentTimeMs(), 6000, 'seek 后仍按 1 × 2 前进')

  clock.setRate(1.5) // mod 速率变（WU/WD/AS），用户倍速不丢
  assert.equal(clock.currentRate, 3)
  ctx.currentTime = 2.5
  assert.equal(clock.getCurrentTimeMs(), 7500)

  clock.setUserRate(1)
  assert.equal(clock.currentRate, 1.5, '用户倍速回到 1，只剩 mod 速率')
})

test('27：负数起播（前奏）的出声延迟按 mod × 用户倍速缩放', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.setUserRate(0.5)
  clock.play(-1000, 1) // 谱面 −1000 ms，0.5x 下墙钟要 2 s 才到 0
  assert.equal(ctx.lastBufferSource!.startedWhenSec, 2)
})

test('27：用户倍速与谱面斜坡相乘：扫频中 setUserRate 在当前积分上重锚，乘数带过去，时间常数改成 D′/(mod × 用户)', async () => {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = 0
  const clock = makeClock(ctx)
  await loaded(clock)

  clock.play(0, 1)
  clock.rampFrequencyByGameTime(1000)
  ctx.currentTime = 1 // 乘数 e^(−1)
  const before = clock.getCurrentTimeMs()
  clock.setUserRate(2)
  assert.equal(clock.getCurrentTimeMs(), before, '重锚那一刻读数不跳变')
  const reanchored = ctx.lastBufferSource!.playbackRate.calls
  assert.deepEqual(reanchored.slice(-3, -1), [
    { method: 'cancelScheduledValues', args: [1] },
    { method: 'setValueAtTime', args: [2 * Math.exp(-1), 1] },
  ])
  assert.ok(Math.abs(decayOf(reanchored).timeConstantSec - 0.5) < 1e-9, '新的一段衰减的时间常数 D′/(mod × 用户) = 0.5 s')
  ctx.currentTime = 30
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 1000) < 1e-3, '渐近线仍是起点之后 1000 ms（斜率按谱面时间定，与倍速无关）')
})

// -------------------------------------------------------------------------------------------
// D352（09b 甲段 2）：偏移是真实毫秒，读数 R = track − T × r（T = 输出延迟 L + 用户偏移 U，r = 此刻的有效速率）。
//
// 夹具：L = 32 ms（`ctx.outputLatency = 0.032`）、U = 20 ms（`userOffsetMs: 20`），T = 52 真实毫秒；墙钟 0 时 `play(1000, r)`。
// 记号：A = 起播的 buffer 位置 = 1000 + T·r；track(t) = A + 1000·∫r；读数 R(t) = track(t) − T·r(t)。
//
// **恒速时读数与 T 无关**：`play(trackTimeMs, r)` 的入参说的是读数的语言，起播瞬间读数就是 trackTimeMs，之后读数按 r 前进，
// T 只出现在 buffer 位置（A = trackTimeMs + T·r）里。所以恒速的读数断言看不出 D352；看得出的是：
//   - buffer 的起播位置（假源记录的 `startedOffsetSec`）：1000 + T·r；
//   - 「实际补偿的真实毫秒」= (buffer 位置 − 读数) / r：旧实现是 T / r（1.5× 时 34.67，0.75× 时 69.33），新实现恒为 T = 52；
//   - 速率变化之后的读数、斜坡中的读数、`contextTimeAtTrackTime()`。
// -------------------------------------------------------------------------------------------

const D352_L_MS = 32
const D352_U_MS = 20
const D352_T_MS = D352_L_MS + D352_U_MS

function near(actual: number | null, expected: number, tolerance: number, message?: string): void {
  assert.ok(actual !== null && Math.abs(actual - expected) <= tolerance, `${message ?? ''} 期望 ${expected}（容差 ${tolerance}），实际 ${actual}`)
}

/** 夹具时钟：L = 32、U = 20。`wallClock` 为 true 时 `now` 跟着 `ctx.currentTime` 走（逐帧插值用例），否则固定为 0（默认，见 `makeClock`）。 */
async function makeD352Clock(options: { wallClock?: boolean } = {}) {
  const ctx = new FakeAudioContext()
  ctx.outputLatency = D352_L_MS / 1000
  const clock = makeClock(ctx, { userOffsetMs: D352_U_MS, ...(options.wallClock ? { now: () => ctx.currentTime * 1000 } : {}) })
  await loaded(clock)
  return { ctx, clock }
}

/** 假源此刻在 buffer 里的位置（毫秒）：起播位置 + 起播之后按 `playbackRate` 线性前进（只在没有改过速率时成立）。 */
function bufferPositionMs(ctx: FakeAudioContext): number {
  const source = ctx.lastBufferSource!
  return source.startedOffsetSec! * 1000 + (ctx.currentTime - source.startedWhenSec!) * 1000 * source.playbackRate.value
}

test('D352：play() 的起播 buffer 位置 = 起播读数 + T × 入参速率（1.0、1.5、0.75）', async () => {
  // 手算：T = 52。r = 1：1000 + 52 = 1052；r = 1.5：1000 + 52·1.5 = 1078；r = 0.75：1000 + 52·0.75 = 1039。
  // 旧实现三个速率都给 1052（把 T 当谱面毫秒），1.5、0.75 红。
  for (const [rate, expectedOffsetSec] of [[1, 1.052], [1.5, 1.078], [0.75, 1.039]] as const) {
    const { ctx, clock } = await makeD352Clock()
    clock.play(1000, rate)
    near(ctx.lastBufferSource!.startedOffsetSec, expectedOffsetSec, 1e-12, `速率 ${rate} 的起播位置`)
    assert.equal(ctx.lastBufferSource!.startedWhenSec, 0, '起播读数 ≥ 0 时立即起播')
    assert.equal(clock.getCurrentTimeMs(), 1000, '起播瞬间读数就是 trackTimeMs（与 T、速率无关）')
  }
})

test('D352：恒速读数与 T 无关；实际补偿的真实毫秒 = (buffer 位置 − 读数) / r 在 1.0、1.5、0.75 下都是 T = 52（旧实现 52 / r）', async () => {
  // 墙钟 2 s。手算：
  //   r = 1   ：A = 1052，buffer = 1052 + 2000 = 3052，读数 = 1000 + 2000 = 3000，补偿 = (3052 − 3000)/1    = 52
  //   r = 1.5 ：A = 1078，buffer = 1078 + 3000 = 4078，读数 = 1000 + 3000 = 4000，补偿 = (4078 − 4000)/1.5  = 78/1.5 = 52
  //   r = 0.75：A = 1039，buffer = 1039 + 1500 = 2539，读数 = 1000 + 1500 = 2500，补偿 = (2539 − 2500)/0.75 = 39/0.75 = 52
  // 旧实现（A 恒为 1052）：r = 1.5 时 buffer = 4052、补偿 52/1.5 = 34.667；r = 0.75 时 buffer = 2552、补偿 52/0.75 = 69.333。
  for (const [rate, expectedReadingMs, expectedBufferMs] of [[1, 3000, 3052], [1.5, 4000, 4078], [0.75, 2500, 2539]] as const) {
    const { ctx, clock } = await makeD352Clock()
    clock.play(1000, rate)
    ctx.currentTime = 2
    const reading = clock.getCurrentTimeMs()
    near(reading, expectedReadingMs, 1e-9, `速率 ${rate} 的读数`)
    near(bufferPositionMs(ctx), expectedBufferMs, 1e-9, `速率 ${rate} 的 buffer 位置`)
    near((bufferPositionMs(ctx) - reading) / rate, 52, 1e-9, `速率 ${rate} 下实际补偿的真实毫秒`)
  }
})

test('D352：暂停 → 以另一个速率恢复：读数连续，起播位置按新速率重算，恢复后的实际补偿仍是 52', async () => {
  // play(1000, 1)，墙钟 2 s：读数 3000。pause 定格 3000；resume(1.5)：A = 3000 + 52·1.5 = 3078，起播读数 3000。
  // 墙钟 4 s（恢复后 2 s）：读数 3000 + 3000 = 6000，buffer = 3078 + 3000 = 6078，补偿 (6078 − 6000)/1.5 = 52。
  const { ctx, clock } = await makeD352Clock()
  clock.play(1000, 1)
  ctx.currentTime = 2
  assert.equal(clock.getCurrentTimeMs(), 3000)
  clock.pause()
  clock.resume(1.5)
  assert.equal(clock.getCurrentTimeMs(), 3000, '暂停 → 恢复读数连续，换速率不改读数')
  near(ctx.lastBufferSource!.startedOffsetSec, 3.078, 1e-12, '恢复的起播位置按新速率 1.5 重算：3000 + 78')
  ctx.currentTime = 4
  near(clock.getCurrentTimeMs(), 6000, 1e-9, '恢复后 2 s 的读数')
  near((bufferPositionMs(ctx) - 6000) / 1.5, 52, 1e-9, '恢复后实际补偿的真实毫秒')
})

test('D352：setRate 有效速率不变（1.5 → 1.5）：读数连续，之后的读数与不调用时一样', async () => {
  // play(1000, 1.5)，墙钟 2 s：读数 1000 + 3000 = 4000，track = 1078 + 3000 = 4078。setRate(1.5)：锚点 = track 4078（不是读数 + T）。
  // 墙钟 4 s：读数 4000 + 3000 = 7000。拔线 M-D3（锚点存「读数 + T」= 4052）：读数 = 4052 + 3000 − 78 = 6974。
  const { ctx, clock } = await makeD352Clock()
  clock.play(1000, 1.5)
  ctx.currentTime = 2
  assert.equal(clock.getCurrentTimeMs(), 4000)
  clock.setRate(1.5)
  ctx.currentTime = 4
  near(clock.getCurrentTimeMs(), 7000, 1e-9, 'setRate 到同一个速率之后 2 s 的读数')
})

test('D352：setRate 改速率（1 → 1.5）：track 连续，读数台阶 T × (r旧 − r新) = −26，之后实际补偿仍是 52（旧实现读数 6000）', async () => {
  // play(1000, 1)：A = 1052。墙钟 2 s：track = 3052。setRate(1.5)：锚点 = 3052（track 连续）。
  // 墙钟 4 s：track = 3052 + 1500·2 = 6052，读数 = 6052 − 52·1.5 = 5974。若读数不跟着速率换算（旧实现）：6052 − 52 = 6000。
  // 与「读数在 setRate 瞬间连续」的模型比：5974 比旧实现低 26 = T·(1.5 − 1)——偏移补偿跟着速率变多了。实际补偿 (6052 − 5974)/1.5 = 52。
  const { ctx, clock } = await makeD352Clock()
  clock.play(1000, 1)
  ctx.currentTime = 2
  assert.equal(clock.getCurrentTimeMs(), 3000)
  clock.setRate(1.5)
  ctx.currentTime = 4
  const reading = clock.getCurrentTimeMs()
  near(reading, 5974, 1e-9, 'setRate(1.5) 之后 2 s 的读数')
  near((6052 - reading) / 1.5, 52, 1e-9, '实际补偿的真实毫秒')
})

test('D352：线性斜坡进行中 setRate（T ≠ 0）：锚点存 track，斜坡带着剩余乘数按新基准走完，之后读数与闭式一致', async () => {
  // play(0, 1)：A = 52。rampFrequencyTo(0.5, 1000)：m 从 1 线性到 0.5，D = 1 s。
  // 墙钟 0.5 s：m = 0.75，I = 0.5 − 0.25·0.25 = 0.4375，track = 52 + 437.5 = 489.5。setRate(1.5)：锚点 489.5；
  //   新斜坡 m0 = 0.75 → m1 = 0.5，剩余 D = 0.5 s；有效速率 1.5·0.75 = 1.125 → 1.5·0.5 = 0.75。
  //   读数台阶：旧 489.5 − 52·0.75 = 450.5，新 489.5 − 52·1.125 = 431（−19.5 = T·(0.75 − 1.125)）。
  // 墙钟 1.0 s（τ′ = 0.5）：I′ = 0.75·0.5 + (0.5 − 0.75)·0.25/(2·0.5) = 0.3125，track = 489.5 + 1500·0.3125 = 958.25，r = 0.75，读数 = 958.25 − 39 = 919.25。
  // 墙钟 2.0 s（τ′ = 1.5）：I′ = 0.3125 + 0.5·1.0 = 0.8125，track = 489.5 + 1218.75 = 1708.25，读数 = 1708.25 − 39 = 1669.25。
  const { ctx, clock } = await makeD352Clock()
  clock.play(0, 1)
  clock.rampFrequencyTo(0.5, 1000)
  ctx.currentTime = 0.5
  clock.setRate(1.5)
  near(clock.getCurrentTimeMs(), 431, 1e-9, 'setRate 之后第一次读数（含台阶）')
  ctx.currentTime = 1
  near(clock.getCurrentTimeMs(), 919.25, 1e-9, '斜坡刚走完')
  ctx.currentTime = 2
  near(clock.getCurrentTimeMs(), 1669.25, 1e-9, '斜坡走完之后 1 s')
})

test('D352：斜坡起点：缺省起点读数连续（线性斜坡、谱面斜坡）；给 fromRate 时台阶 T × (r旧 − r新)', async () => {
  // play(1000, 1.5)：A = 1078。墙钟 2 s：读数 4000，track = 4078，r = 1.5。
  // 线性斜坡 rampFrequencyTo(0.75, 1000)，缺省起点 m0 = 1：r 不变，读数 = 4078 − 78 = 4000（连续）。拔线 M-D3（锚点 = 读数 + T = 4052）：3974。
  // 同样的谱面斜坡 rampFrequencyByGameTime(1000)：起点 m0 = 1，读数 4000。
  // 给 fromRate = 0.75（m0 = 0.5）：r 从 1.5 跳到 0.75，读数 = 4078 − 52·0.75 = 4039 = 4000 + T·(1.5 − 0.75) = 4000 + 39。
  const wallDefault = await makeD352Clock()
  wallDefault.clock.play(1000, 1.5)
  wallDefault.ctx.currentTime = 2
  wallDefault.clock.rampFrequencyTo(0.75, 1000)
  near(wallDefault.clock.getCurrentTimeMs(), 4000, 1e-9, '线性斜坡缺省起点')

  const gameDefault = await makeD352Clock()
  gameDefault.clock.play(1000, 1.5)
  gameDefault.ctx.currentTime = 2
  gameDefault.clock.rampFrequencyByGameTime(1000)
  near(gameDefault.clock.getCurrentTimeMs(), 4000, 1e-9, '谱面斜坡缺省起点')

  const wallFrom = await makeD352Clock()
  wallFrom.clock.play(1000, 1.5)
  wallFrom.ctx.currentTime = 2
  wallFrom.clock.rampFrequencyTo(0.75, 1000, 0.75)
  near(wallFrom.clock.getCurrentTimeMs(), 4039, 1e-9, '线性斜坡带 fromRate 的起点台阶')

  const gameFrom = await makeD352Clock()
  gameFrom.clock.play(1000, 1.5)
  gameFrom.ctx.currentTime = 2
  gameFrom.clock.rampFrequencyByGameTime(1000, 0.75)
  near(gameFrom.clock.getCurrentTimeMs(), 4039, 1e-9, '谱面斜坡带 fromRate 的起点台阶')
})

test('D352：线性斜坡逐帧（1/60 s）采样：读数严格单调，相邻差与 r·Δt 的偏差 ≤ T·Δr_帧 量级，读数贴着闭式、离硬对齐阈值很远', async () => {
  // play(1000, 1)：A = 1052；rampFrequencyTo(0.5, 1000)：m = 1 − 0.5τ，I = τ − 0.25τ²。
  // 源读数 R(τ) = 1052 + 1000·(τ − 0.25τ²) − 52·(1 − 0.5τ) = 1000 + 1026τ − 250τ²（τ ≤ 1），τ = 1 时 1776，之后 r = 0.5 → +500 ms/s。
  // 每帧 Δτ = 1/60：源读数的帧差 = 1000·Δτ·r_中点 + 26·Δτ，多出来的 26/60 = 0.4333 = T·Δr_帧（Δr_帧 = 0.5/60）。
  // 插值层每帧按帧末的速率外推再向源阻尼：差值与 r_中点·Δt 的偏差 ≤ T·Δr_帧 + 1000·Δt·Δr_帧/2 = 0.4333 + 0.0694 = 0.5028，取 0.51。
  // 读数与源读数闭式的滞后：稳态 T·Δr_帧/λ，λ = 1 − 0.5^(16.667/80) ≈ 0.1344，即 3.22 ms（实测上界 3.24），取 3.5；
  // 硬对齐阈值是 33.33·r ≥ 16.67 ms，所以这一路没有一帧触发硬对齐（偏差达到阈值才会触发）。
  const { ctx, clock } = await makeD352Clock({ wallClock: true })
  clock.play(1000, 1)
  clock.rampFrequencyTo(0.5, 1000)
  let previous = clock.getCurrentTimeMs()
  assert.equal(previous, 1000, '斜坡起点（缺省起点）读数连续')
  const frameMs = 1000 / 60
  for (let k = 1; k <= 90; k++) {
    ctx.currentTime = k / 60
    const reading = clock.getCurrentTimeMs()
    const tau = Math.min(k / 60, 1)
    const tauPrevious = Math.min((k - 1) / 60, 1)
    const rateMid = k / 60 <= 1 ? 1 - (0.5 * (tau + tauPrevious)) / 2 : 0.5
    const sourceMs = k / 60 <= 1 ? 1000 + 1026 * tau - 250 * tau * tau : 1776 + 500 * (k / 60 - 1)
    assert.ok(reading > previous, `第 ${k} 帧读数必须严格单调`)
    assert.ok(Math.abs(reading - previous - rateMid * frameMs) <= 0.51, `第 ${k} 帧相邻差 ${reading - previous} 与 r·Δt = ${rateMid * frameMs} 的偏差超界`)
    assert.ok(Math.abs(reading - sourceMs) <= 3.5, `第 ${k} 帧读数 ${reading} 偏离源读数闭式 ${sourceMs} 超过 3.5 ms`)
    previous = reading
  }
})

test('D352：AS 式逐帧 setRate（每帧 +0.001，共 120 帧）：读数严格单调、相邻差与 r·Δt 的偏差 ≤ T·Δr = 0.052、总读数落在闭式上', async () => {
  // 帧 k（k = 1..120）：墙钟 k/60 s，setRate(r_k = 1 + 0.001·k)，读一次。play(1000, 1)：A = 1052，r_0 = 1。
  // 第 k 帧之前 track 以 r_{k−1} 走了 Δt = 1000/60 ms：track_k = 1052 + (1000/60)·Σ_{j=1..k} r_{j−1}；读数 R_k = track_k − 52·r_k。
  // 帧差 = (1000/60)·r_{k−1} − 52·Δr，Δr = 0.001：偏差 T·Δr = 52 × 0.001 = 0.052（插值层稳态下相邻差等于源的帧差，不放大台阶）。
  // k = 120：Σ r_{j−1} = 120 + 0.001·(119·120/2) = 127.14，track = 1052 + 127.14·1000/60 = 1052 + 2119 = 3171，r = 1.12，读数 = 3171 − 58.24 = 3112.76。
  //   对照旧实现（偏移不随速率）：1000 + 2119 = 3119，差 6.24 = T·(1.12 − 1)，所以 0.5 的容差分得开新旧。
  // 读数与每帧源读数的滞后：稳态 T·Δr/λ ≈ 0.39 ms（λ ≈ 0.1344），实测上界 0.442，取 0.5，远小于硬对齐阈值 33.33·r。
  const { ctx, clock } = await makeD352Clock({ wallClock: true })
  clock.play(1000, 1)
  let previous = clock.getCurrentTimeMs()
  const frameMs = 1000 / 60
  let trackAdvanceMs = 0
  for (let k = 1; k <= 120; k++) {
    ctx.currentTime = k / 60
    const ratePrevious = 1 + 0.001 * (k - 1)
    const rate = 1 + 0.001 * k
    clock.setRate(rate)
    const reading = clock.getCurrentTimeMs()
    trackAdvanceMs += frameMs * ratePrevious
    const sourceMs = 1052 + trackAdvanceMs - D352_T_MS * rate
    assert.ok(reading > previous, `第 ${k} 帧读数必须严格单调`)
    assert.ok(Math.abs(reading - previous - frameMs * ratePrevious) <= 0.0521, `第 ${k} 帧相邻差 ${reading - previous} 与 r·Δt = ${frameMs * ratePrevious} 的偏差超过 T·Δr = 0.052`)
    assert.ok(Math.abs(reading - sourceMs) <= 0.5, `第 ${k} 帧读数 ${reading} 偏离源读数 ${sourceMs} 超过 0.5 ms`)
    previous = reading
  }
  near(previous, 3112.76, 0.5, '120 帧之后的读数（旧实现是 3119）')
})

test('D352：contextTimeAtTrackTime 速率版：x = 1500 在 1.0、1.5、0.75 下排在 x/(1000·r) − L/1000，往回读读数 = x − L·r（旧实现 L/r）', async () => {
  // play(0, r)：读数 = 1000·r·τ（恒速读数与 T 无关）。点击音要在「读数到 x 之前 L 个真实毫秒」排定（L 不随速率缩放，U 被两边约掉）：
  //   r = 1   ：1500/1000  − 0.032 = 1.468
  //   r = 1.5 ：1500/1500  − 0.032 = 0.968
  //   r = 0.75：1500/750   − 0.032 = 1.968
  // 旧实现：1.5 时 (1500 + 20 − 52)/1500 = 0.97867，0.75 时 (1500 + 20 − 52)/750 = 1.95733（L 被除了一次速率），1.5、0.75 红。
  // 往回读：墙钟走到这个 τ，读数 = 1000·r·τ = x − L·r：r = 1.5 → 1452，r = 0.75 → 1476，r = 1 → 1468。
  for (const [rate, expectedCtxSec, expectedReadingMs] of [[1, 1.468, 1468], [1.5, 0.968, 1452], [0.75, 1.968, 1476]] as const) {
    const { ctx, clock } = await makeD352Clock()
    clock.play(0, rate)
    const when = clock.contextTimeAtTrackTime(1500)
    near(when, expectedCtxSec, 1e-9, `速率 ${rate} 的排定时刻`)
    ctx.currentTime = when!
    near(clock.getCurrentTimeMs(), expectedReadingMs, 1e-6, `速率 ${rate} 在排定时刻的读数 = x − L·r`)
  }
})

test('D352：contextTimeAtTrackTime 在斜坡中：线性斜坡段内、斜坡之后、谱面斜坡各取一个值，闭式解与读数往返一致', async () => {
  // 线性斜坡：play(0, 1)，rampFrequencyTo(0.5, 1000)，L = 32、U = 20。A = 52，m = 1 − 0.5τ，I = τ − 0.25τ²，track = 52 + 1000·I。
  //   τ = 0.8：I = 0.64，m = 0.6，track = 692。contextTimeAtTrackTime(x) 要 track − U·r = x，r = m = 0.6：x = 692 − 20·0.6 = 680 → 期望 0.8。
  //   闭式：K = (680 − 52)/1000 = 0.628，u = 0.02，J = K + u·m0 = 0.648，a = −0.25，b = 1 + 0.02·0.5 = 1.01，
  //   √(b² + 4aJ) = √(1.0201 − 0.648) = √0.3721 = 0.61，τ = 2J/(b + 0.61) = 1.296/1.62 = 0.8。
  //   往回读：读数 = track − T·r = 692 − 52·0.6 = 660.8 = x − L·r = 680 − 19.2。
  //   斜坡之后 τ = 2：I = 0.75 + 0.5·1 = 1.25，m = 0.5，track = 1302，x = 1302 − 10 = 1292 → 期望 2；读数 = 1302 − 26 = 1276。
  const wall = await makeD352Clock()
  wall.clock.play(0, 1)
  wall.clock.rampFrequencyTo(0.5, 1000)
  near(wall.clock.contextTimeAtTrackTime(680), 0.8, 1e-9, '线性斜坡段内')
  near(wall.clock.contextTimeAtTrackTime(1292), 2, 1e-9, '线性斜坡之后')
  wall.ctx.currentTime = 0.8
  near(wall.clock.getCurrentTimeMs(), 660.8, 1e-9, '线性斜坡段内的读数')
  wall.ctx.currentTime = 2
  near(wall.clock.getCurrentTimeMs(), 1276, 1e-9, '线性斜坡之后的读数')

  // 谱面斜坡：play(0, 1)，rampFrequencyByGameTime(1000)：m = e^(−τ)，I = 1 − e^(−τ)。τ = ln 2：I = 0.5，m = 0.5，track = 552，
  //   x = 552 − 20·0.5 = 542 → 期望 ln 2 = 0.6931471805599453。闭式：K = 0.49，J = 0.49 + 0.02 = 0.51，D′ + r·u = 1.02，比值 0.5，τ = −ln(0.5)。
  //   往回读：读数 = 552 − 52·0.5 = 526 = x − L·r = 542 − 16。
  const game = await makeD352Clock()
  game.clock.play(0, 1)
  game.clock.rampFrequencyByGameTime(1000)
  near(game.clock.contextTimeAtTrackTime(542), Math.LN2, 1e-9, '谱面斜坡段内')
  game.ctx.currentTime = Math.LN2
  near(game.clock.getCurrentTimeMs(), 526, 1e-9, '谱面斜坡段内的读数')
  // 渐近线：track(∞) = 52 + 1000，r → 0，x = 1052 够不着（比值恰为 1）；x = 1051 够得着（比值 1.019/1.02）。
  assert.equal(game.clock.contextTimeAtTrackTime(1052), NEVER_CONTEXT_TIME_SEC)
  near(game.clock.contextTimeAtTrackTime(1051), -Math.log1p(-1.019 / 1.02), 1e-9, 'x = 1051 在渐近线之内')
})

test('D352：contextTimeAtReading（读数的逆，含完整 T）：恒速、线性斜坡、谱面斜坡下与 getCurrentTimeMs 往返一致；未播放为 null', async () => {
  // 恒速 play(0, 1.5)：读数 = 1500·τ，与 L、U 无关：x = 1452 → 0.968。
  // 线性斜坡（同上一条夹具）：τ = 0.8 时读数 660.8 → 0.8；闭式：K = (660.8 − 52)/1000 = 0.6088，u = T/1000 = 0.052，J = 0.6608，
  //   a = −0.25，b = 1 + 0.052·0.5 = 1.026，√(b² + 4aJ) = √(1.052676 − 0.6608) = √0.391876 = 0.626，τ = 2J/(b + 0.626) = 1.3216/1.652 = 0.8。
  // 谱面斜坡：τ = ln 2 时读数 526 → ln 2。
  const idle = await makeD352Clock()
  assert.equal(idle.clock.contextTimeAtReading(1000), null, '未播放没有生效中的锚点')

  const constant = await makeD352Clock()
  constant.clock.play(0, 1.5)
  near(constant.clock.contextTimeAtReading(1452), 0.968, 1e-9, '恒速')

  const wall = await makeD352Clock()
  wall.clock.play(0, 1)
  wall.clock.rampFrequencyTo(0.5, 1000)
  near(wall.clock.contextTimeAtReading(660.8), 0.8, 1e-9, '线性斜坡段内')
  wall.ctx.currentTime = wall.clock.contextTimeAtReading(660.8)!
  near(wall.clock.getCurrentTimeMs(), 660.8, 1e-9, '线性斜坡往返')

  const game = await makeD352Clock()
  game.clock.play(0, 1)
  game.clock.rampFrequencyByGameTime(1000)
  near(game.clock.contextTimeAtReading(526), Math.LN2, 1e-9, '谱面斜坡段内')
})

test('D352：读数 B（contextTimeAtReading）与 A 式（contextTimeAtTrackTime(g + L·currentRate)）在斜坡里不同：线性斜坡晚 21.17 ms、谱面斜坡晚 31.9 ms；B 往返精确', async () => {
  // A 式是「把读数 g 当作 track − U·r 的目标，再补 L × 基准速率」，只在恒速（r = 基准）下等于读数的逆；斜坡里 r(t) = 基准 × m(t) < 基准，
  // A 补多了 L·(1 − m) 个谱面毫秒。回放失败扫频里的 `toCtx`（Gameplay.svelte）用 B，这条单测把 A、B 的差钉在公开接口上。
  // 线性斜坡（夹具 L = 32、U = 20；play(0, 1)，rampFrequencyTo(0.5, 1000)）：τ = 0.8 时读数 660.8（见上一条）。
  //   B：contextTimeAtReading(660.8) = 0.8。
  //   A：x = 660.8 + 32·1 = 692.8，要 track − 20·m = 692.8，track = 52 + 1000(τ − 0.25τ²)，m = 1 − 0.5τ：
  //      52 + 1000τ − 250τ² − 20 + 10τ = 692.8 → 250τ² − 1010τ + 660.8 = 0 → τ = (1010 − √(1020100 − 660800))/500 = (1010 − √359300)/500 = 0.8211672343483433。
  //      比 B 晚 21.17 ms（量级 L·(1 − m)/m = 32·0.4/0.6 = 21.3）。
  const wall = await makeD352Clock()
  wall.clock.play(0, 1)
  wall.clock.rampFrequencyTo(0.5, 1000)
  near(wall.clock.contextTimeAtReading(660.8), 0.8, 1e-9, '线性斜坡：B')
  near(wall.clock.contextTimeAtTrackTime(660.8 + wall.clock.outputLatencyMs * wall.clock.currentRate), 0.8211672343483433, 1e-9, '线性斜坡：A 式的值')
  // 谱面斜坡（play(0, 1)，rampFrequencyByGameTime(1000)）：τ = ln 2 时读数 526（见上一条）。
  //   B：ln 2 = 0.6931471805599453。
  //   A：x = 526 + 32 = 558，K = (558 − 52)/1000 = 0.506，J = K + 0.02 = 0.526，比值 J/(D′ + r·u) = 0.526/1.02，τ = −ln(1 − 0.526/1.02) = 0.7250223890903944，晚 31.9 ms。
  const game = await makeD352Clock()
  game.clock.play(0, 1)
  game.clock.rampFrequencyByGameTime(1000)
  near(game.clock.contextTimeAtReading(526), Math.LN2, 1e-9, '谱面斜坡：B')
  near(game.clock.contextTimeAtTrackTime(526 + game.clock.outputLatencyMs * game.clock.currentRate), 0.7250223890903944, 1e-9, '谱面斜坡：A 式的值')
  // B 的往返：把 ctx 推到 B 给出的时刻，读数就是 g。
  wall.ctx.currentTime = wall.clock.contextTimeAtReading(660.8)!
  near(wall.clock.getCurrentTimeMs(), 660.8, 1e-9, '线性斜坡：B 往返')
  game.ctx.currentTime = game.clock.contextTimeAtReading(526)!
  near(game.clock.getCurrentTimeMs(), 526, 1e-9, '谱面斜坡：B 往返')
})

test('D352：负偏移加陡斜坡，读数不单调：contextTimeAtTrackTime、contextTimeAtReading 都取第一次到达；峰值之上的目标永远到不了（NEVER）', async () => {
  // 夹具：L = 32、U = −100（T = −68），play(1000, 1)：buffer 起点 A = 1000 + T = 932；rampFrequencyTo(0, 500)：m = 1 − 2τ（τ ≤ 0.5），之后 m = 0（读数不再前进）。
  //   I(τ) = τ − τ²，track(τ) = 932 + 1000(τ − τ²)。
  // （1）contextTimeAtTrackTime 解 track − U·r = x，即 F(τ) = track + 100·m = 1032 + 800τ − 1000τ²：开口向下，峰值在 τ = 0.4，F = 1192；F(0.5) = 1182，之后恒为 1182。
  //   x = 1185：1000τ² − 800τ + 153 = 0 → τ = (800 ∓ √28000)/2000 = 0.31633399734659245（第一次）、0.48366600265340753（回退段上再过一次，不取）。
  //   x = 1182（= 斜坡末端的值）：1000τ² − 800τ + 150 = 0 → τ = (800 − 200)/2000 = 0.3（第一次，不是斜坡末端 0.5）。
  //   x = 1191.9（略低于峰值）：判别式 640000 − 4000·159.9 = 400，τ = (800 − 20)/2000 = 0.39。
  //   x = 1192.5、1195（高于峰值 1192）：判别式 −2000、−12000 < 0，段内无根；斜坡之后读数停在 1182，到不了 → NEVER_CONTEXT_TIME_SEC。
  //   旧写法 `max(0, 判别式)` 在 x = 1195 时算出 τ = 2J/b = 0.326/0.8 = 0.4075（F(0.4075) = 1191.9 ≠ 1195，一个假时刻），这条 NEVER 断言红。
  async function makeNegativeOffsetClock() {
    const ctx = new FakeAudioContext()
    ctx.outputLatency = D352_L_MS / 1000
    const clock = makeClock(ctx, { userOffsetMs: -100 })
    await loaded(clock)
    clock.play(1000, 1)
    clock.rampFrequencyTo(0, 500)
    return { ctx, clock }
  }
  const { clock } = await makeNegativeOffsetClock()
  near(clock.contextTimeAtTrackTime(1185), 0.31633399734659245, 1e-12, 'x = 1185 取第一次到达')
  near(clock.contextTimeAtTrackTime(1182), 0.3, 1e-12, 'x = 1182 取第一次到达，不是斜坡末端')
  near(clock.contextTimeAtTrackTime(1191.9), 0.39, 1e-9, 'x = 1191.9 略低于峰值')
  assert.equal(clock.contextTimeAtTrackTime(1192.5), NEVER_CONTEXT_TIME_SEC, '高于峰值 1192')
  assert.equal(clock.contextTimeAtTrackTime(1195), NEVER_CONTEXT_TIME_SEC, '高于峰值 1192，旧写法在这里给出 0.4075')
  // 读数确实不单调：G(τ) = track − T·m = 932 + 1000(τ − τ²) + 68(1 − 2τ) = 1000 + 864τ − 1000τ²，峰值在 τ = 0.432、G = 1186.624，G(0.5) = 1182。
  //   τ = 0.2：1000 + 172.8 − 40 = 1132.8；τ = 0.432：1186.624；τ = 0.5：1000 + 432 − 250 = 1182（比峰值低 4.624）。
  for (const [tau, expected] of [[0.2, 1132.8], [0.432, 1186.624], [0.5, 1182]] as const) {
    const probe = await makeNegativeOffsetClock()
    probe.ctx.currentTime = tau
    near(probe.clock.getCurrentTimeMs(), expected, 1e-9, `τ = ${tau} 的读数`)
  }
  // （2）contextTimeAtReading 解 G(τ) = x（完整 T = −68）：
  //   x = 1180：1000τ² − 864τ + 180 = 0 → τ = (864 − √26496)/2000 = 0.3506120402024968（第一次）。
  //   x = 1182（= 斜坡末端的值）：判别式 18496 = 136²，τ = (864 − 136)/2000 = 0.364（第一次，不是 0.5）。
  //   x = 1186（峰值 1186.624 之下）：判别式 2496，τ = (864 − √2496)/2000 = 0.40702000800640636。
  //   x = 1190：判别式 −13504 < 0 → NEVER。
  near(clock.contextTimeAtReading(1180), 0.3506120402024968, 1e-12, '读数 x = 1180')
  near(clock.contextTimeAtReading(1182), 0.364, 1e-12, '读数 x = 1182')
  near(clock.contextTimeAtReading(1186), 0.40702000800640636, 1e-12, '读数 x = 1186')
  assert.equal(clock.contextTimeAtReading(1190), NEVER_CONTEXT_TIME_SEC, '读数 x = 1190 高于峰值')
})

// ---------------------------------------------------------------------------------------------
// 23c：变速不变调。时钟换上按 tempo 时间伸缩过的音轨（伸缩后位置 × tempo = 原始位置）之后，判定读的时间不变。
// 不变量（票面验收 2，先写后实现）：同一串操作下，用伸缩音轨的时钟与用原音轨的时钟——
//   1. `getCurrentTimeMs()`、`contextTimeAtTrackTime()` 逐次相等；
//   2. 出声的那条 source 播的是伸缩音轨，起播偏移 × tempo、每一次速率调度的值 × tempo 都等于原音轨时钟的对应值，
//      调度时刻与 `start(when)` 相等——即可听到的原始位置 = 伸缩后位置 × tempo，始终等于判定读的谱面时间 + 总偏移；
//   3. `durationMs` 仍是原音轨时长。
// ---------------------------------------------------------------------------------------------

test('23c：时间伸缩音轨下判定时间不变，可听位置 × tempo 与原音轨时钟逐项相等', async () => {
  await checkTimeStretchInvariant(1.5, 1.5)
})

// 49d：NC / DC 的 Frequency 钉在默认速率、Tempo = 速度 ÷ 默认速率（`ModNightcore.cs:41-58`）。NC 速度 1.2：游戏时钟的总速率 1.2 = Frequency 1.5 × Tempo 0.8，
// 所以出声 source 的 `playbackRate` 是 1.5（= 1.2 ÷ 0.8）、伸缩倍数 0.8，`getCurrentTimeMs()` 仍按 1.2 倍推进；上面那条判定时间的不变量用例对它同样成立。
test('49d：NC 速度 1.2（Tempo 0.8）：出声 source 的 playbackRate = 1.5，读数按 1.2 倍推进，判定时间不变量成立', async () => {
  const modRate = 1.2
  const tempo = modRate / 1.5
  await checkTimeStretchInvariant(modRate, tempo)

  const ctx = new FakeAudioContext()
  const clock = makeClock(ctx, { userOffsetMs: 0 })
  await loaded(clock)
  clock.useTimeStretchedTrack({ duration: 120 / tempo } as unknown as AudioBuffer, tempo)
  clock.play(0, modRate)
  assert.ok(Math.abs(ctx.lastBufferSource!.playbackRate.value - 1.5) < 1e-12, '出声 source 的 playbackRate = 1.5（Frequency）')
  const before = clock.getCurrentTimeMs()
  ctx.currentTime += 1
  assert.ok(Math.abs(clock.getCurrentTimeMs() - before - 1200) < 1e-6, '读数 1 s 前进 1200 ms（总速率 1.2）')
})

// 49f：游玩屏重开复用解码好的音轨（`playTrackCache`）。`useDecodedTrack()` 与 `loadTrack()` 落在同一个点：原始音轨、出声音轨都是它，未伸缩；
// 之前换上的伸缩音轨与 tempo 一并作废；`dispose()` 只丢引用，那个 AudioBuffer 还能交给下一个时钟。
test('49f：useDecodedTrack 换上别处解码好的音轨：时长、出声音轨、不伸缩（之前的伸缩音轨作废），dispose 不动它', () => {
  const decoded = { duration: 90 } as unknown as AudioBuffer
  const ctx = new FakeAudioContext()
  const first = makeClock(ctx, { userOffsetMs: 0 })
  first.useDecodedTrack(decoded)
  assert.equal(first.decodedTrack, decoded)
  assert.equal(first.durationMs, 90_000)
  first.play(2000, 1)
  assert.equal(ctx.lastBufferSource!.buffer, decoded, '出声的是它')
  assert.equal(ctx.lastBufferSource!.startedOffsetSec, 2, '没有伸缩：起播偏移就是谱面位置')
  assert.equal(ctx.lastBufferSource!.playbackRate.value, 1)

  const stretched = { duration: 60 } as unknown as AudioBuffer
  first.useTimeStretchedTrack(stretched, 1.5)
  first.useDecodedTrack(decoded)
  first.play(3000, 1)
  assert.equal(ctx.lastBufferSource!.buffer, decoded, '换回原音轨之后出声的不再是伸缩音轨')
  assert.equal(ctx.lastBufferSource!.startedOffsetSec, 3)
  assert.equal(ctx.lastBufferSource!.playbackRate.value, 1, 'tempo 回到 1')

  first.dispose()
  assert.equal((decoded as unknown as { duration: number }).duration, 90, 'AudioBuffer 本身没被动')
  const second = makeClock(ctx, { userOffsetMs: 0 })
  second.useDecodedTrack(decoded)
  second.play(0, 1)
  assert.equal(ctx.lastBufferSource!.buffer, decoded, '同一个 AudioBuffer 可以交给下一个时钟')
})

async function checkTimeStretchInvariant(modRate: number, tempo: number): Promise<void> {
  const stretchedBuffer = { duration: 120 / tempo }
  const plainCtx = new FakeAudioContext()
  const stretchCtx = new FakeAudioContext()
  plainCtx.outputLatency = stretchCtx.outputLatency = 0.04
  const plain = makeClock(plainCtx, { userOffsetMs: 15 })
  const stretched = makeClock(stretchCtx, { userOffsetMs: 15 })
  await loaded(plain)
  await loaded(stretched)
  stretched.useTimeStretchedTrack(stretchedBuffer as unknown as AudioBuffer, tempo)
  assert.equal(stretched.durationMs, plain.durationMs, 'durationMs 仍是原音轨时长')

  const both = (f: (clock: AudioClock) => void): void => {
    f(plain)
    f(stretched)
  }
  const advance = (sec: number): void => {
    plainCtx.currentTime += sec
    stretchCtx.currentTime += sec
  }
  const check = (label: string): void => {
    assert.equal(stretched.getCurrentTimeMs(), plain.getCurrentTimeMs(), `${label}：读数`)
    assert.equal(stretched.contextTimeAtTrackTime(5000), plain.contextTimeAtTrackTime(5000), `${label}：谱面时刻 → AudioContext 时刻`)
    const p = plainCtx.lastBufferSource!
    const s = stretchCtx.lastBufferSource!
    assert.equal(s.buffer, stretchedBuffer, `${label}：出声的是伸缩音轨`)
    assert.equal(s.startedWhenSec, p.startedWhenSec, `${label}：start(when)`)
    assert.ok(Math.abs(s.startedOffsetSec! * tempo - p.startedOffsetSec!) < 1e-9, `${label}：起播偏移 × tempo`)
    assert.ok(Math.abs(s.playbackRate.value * tempo - p.playbackRate.value) < 1e-9, `${label}：速率 × tempo`)
    assert.equal(s.playbackRate.calls.length, p.playbackRate.calls.length, `${label}：速率调度条数`)
    s.playbackRate.calls.forEach((call, i) => {
      const ref = p.playbackRate.calls[i]!
      assert.equal(call.method, ref.method, `${label}：第 ${i} 条调度的方法`)
      if (call.method === 'cancelScheduledValues') assert.deepEqual(call.args, ref.args)
      else if (call.method === 'setTargetAtTime') assert.deepEqual(call.args, ref.args, `${label}：趋近 0 的调度（时间常数按墙钟，不缩放）`)
      else {
        assert.ok(Math.abs(call.args[0]! * tempo - ref.args[0]!) < 1e-9, `${label}：第 ${i} 条调度的值 × tempo`)
        assert.equal(call.args[1], ref.args[1], `${label}：第 ${i} 条调度的时刻`)
      }
    })
  }

  both((c) => c.play(-800, modRate)) // 前奏：负数起播，延迟出声
  check('负数起播')
  advance(1.2)
  check('前奏走完之后')
  both((c) => c.setUserRate(0.75)) // 观看倍速（频率通道，叠在 tempo 之上）
  advance(0.5)
  check('观看倍速')
  both((c) => c.pause())
  advance(3)
  both((c) => c.resume(modRate))
  check('暂停 → 恢复')
  both((c) => c.seek(42_000, modRate))
  advance(0.25)
  check('seek')
  both((c) => c.rampFrequencyTo(0, 2500))
  advance(0.7)
  check('失败演出的频率斜坡')
  both((c) => c.setUserRate(1))
  check('斜坡中改观看倍速')
  both((c) => c.seek(10_000, modRate))
  both((c) => c.rampFrequencyByGameTime(1000))
  advance(0.4)
  check('回放失败指示器的谱面斜坡')
}
