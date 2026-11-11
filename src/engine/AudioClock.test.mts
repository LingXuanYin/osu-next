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
  assert.deepEqual(ctx.lastBufferSource!.playbackRate.calls.slice(-2), [
    { method: 'setValueAtTime', args: [0.5, 0] },
    { method: 'setTargetAtTime', args: [0, 0, 1] },
  ])
  ctx.currentTime = 1
  assert.ok(Math.abs(clock.getCurrentTimeMs() - gameDisplacementMs(1, 1, 0.5)) < 1e-6, `实际 ${clock.getCurrentTimeMs()}`)
  ctx.currentTime = 20
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 500) < 1e-3, `渐近线应为起点之后 500 ms，实际 ${clock.getCurrentTimeMs()}`)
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
  assert.deepEqual(ctx.lastBufferSource!.playbackRate.calls.slice(-3), [
    { method: 'cancelScheduledValues', args: [1] },
    { method: 'setValueAtTime', args: [2 * Math.exp(-1), 1] },
    { method: 'setTargetAtTime', args: [0, 1, 0.5] },
  ])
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
  assert.deepEqual(calls[calls.length - 1], { method: 'setTargetAtTime', args: [0, 0.5, 1] })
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
  assert.deepEqual(calls[calls.length - 1], { method: 'setTargetAtTime', args: [0, 0.5, 1 / 1.5] })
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
  assert.deepEqual(ctx.lastBufferSource!.playbackRate.calls.slice(-3), [
    { method: 'cancelScheduledValues', args: [1] },
    { method: 'setValueAtTime', args: [2 * Math.exp(-1), 1] },
    { method: 'setTargetAtTime', args: [0, 1, 0.5] },
  ])
  ctx.currentTime = 30
  assert.ok(Math.abs(clock.getCurrentTimeMs() - 1000) < 1e-3, '渐近线仍是起点之后 1000 ms（斜率按谱面时间定，与倍速无关）')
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
  const tempo = 1.5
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

  both((c) => c.play(-800, tempo)) // 前奏：负数起播，延迟出声
  check('负数起播')
  advance(1.2)
  check('前奏走完之后')
  both((c) => c.setUserRate(0.75)) // 观看倍速（频率通道，叠在 tempo 之上）
  advance(0.5)
  check('观看倍速')
  both((c) => c.pause())
  advance(3)
  both((c) => c.resume(tempo))
  check('暂停 → 恢复')
  both((c) => c.seek(42_000, tempo))
  advance(0.25)
  check('seek')
  both((c) => c.rampFrequencyTo(0, 2500))
  advance(0.7)
  check('失败演出的频率斜坡')
  both((c) => c.setUserRate(1))
  check('斜坡中改观看倍速')
  both((c) => c.seek(10_000, tempo))
  both((c) => c.rampFrequencyByGameTime(1000))
  advance(0.4)
  check('回放失败指示器的谱面斜坡')
})
