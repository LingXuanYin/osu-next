// #159：移动端音频解锁（见 gestureUnlock.ts）。用假的事件目标与假 context 逐条核对：哪些事件挂上、何时摘掉、被挂起后重新挂上、静音缓冲。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UNLOCK_GESTURE_EVENTS, installGestureUnlock, preferPlaybackAudioSession, type ListenerTarget, type UnlockableContext } from './gestureUnlock.ts'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

class FakeTarget implements ListenerTarget {
  readonly listeners = new Map<string, Set<() => void>>()
  addEventListener(type: string, listener: () => void): void {
    let set = this.listeners.get(type)
    if (!set) this.listeners.set(type, (set = new Set()))
    set.add(listener)
  }
  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener)
  }
  count(): number {
    let n = 0
    for (const set of this.listeners.values()) n += set.size
    return n
  }
  fire(type: string): void {
    for (const l of [...(this.listeners.get(type) ?? [])]) l()
  }
}

class FakeContext implements UnlockableContext {
  state = 'suspended'
  readonly sampleRate = 48000
  readonly destination = { tag: 'destination' }
  /** 只有这些事件里的 resume 会成功（模拟浏览器的激活手势表）。 */
  activating = new Set<string>(['pointerup', 'touchend', 'click', 'keydown'])
  currentEvent = ''
  resumeCalls = 0
  started: number[] = []
  #stateListeners: (() => void)[] = []
  resume(): Promise<void> {
    this.resumeCalls++
    if (!this.activating.has(this.currentEvent)) return Promise.reject(new Error('NotAllowedError'))
    this.setState('running')
    return Promise.resolve()
  }
  createBuffer(channels: number, length: number, sampleRate: number): unknown {
    return { channels, length, sampleRate }
  }
  createBufferSource() {
    return {
      buffer: null as unknown,
      connect: (_d: never) => undefined,
      start: (when?: number) => void this.started.push(when ?? 0),
    }
  }
  addEventListener(_type: 'statechange', listener: () => void): void {
    this.#stateListeners.push(listener)
  }
  setState(next: string): void {
    this.state = next
    for (const l of this.#stateListeners) l()
  }
}

function fire(target: FakeTarget, ctx: FakeContext, type: string): void {
  ctx.currentEvent = type
  target.fire(type)
}

test('手势表含触屏真正算激活的 pointerup / touchend / click，以及 pointerdown、keydown', () => {
  assert.deepEqual([...UNLOCK_GESTURE_EVENTS].sort(), ['click', 'keydown', 'pointerdown', 'pointerup', 'touchend'])
})

test('context 已在跑：不挂任何监听', () => {
  const target = new FakeTarget()
  const ctx = new FakeContext()
  ctx.state = 'running'
  const unlock = installGestureUnlock(target, ctx)
  assert.equal(unlock.armed, false)
  assert.equal(target.count(), 0)
})

test('安卓触屏：pointerdown 里 resume 被拒，同一次点按的 pointerup 解锁，之后摘掉全部监听', async () => {
  const target = new FakeTarget()
  const ctx = new FakeContext()
  const unlock = installGestureUnlock(target, ctx)
  assert.equal(target.count(), UNLOCK_GESTURE_EVENTS.length)
  fire(target, ctx, 'pointerdown')
  await flush()
  assert.equal(ctx.state, 'suspended')
  assert.equal(unlock.armed, true)
  fire(target, ctx, 'pointerup')
  await flush()
  assert.equal(ctx.state, 'running')
  assert.equal(unlock.armed, false)
  assert.equal(target.count(), 0)
})

test('iOS：touchend 解锁，手势里播了一个 1 个采样的静音缓冲', async () => {
  const target = new FakeTarget()
  const ctx = new FakeContext()
  installGestureUnlock(target, ctx)
  fire(target, ctx, 'touchend')
  await flush()
  assert.equal(ctx.state, 'running')
  assert.deepEqual(ctx.started, [0])
})

test('解锁后被挂起（iOS 来电 / 切后台的 interrupted）：重新挂上监听，下一次手势再解锁', async () => {
  const target = new FakeTarget()
  const ctx = new FakeContext()
  const unlock = installGestureUnlock(target, ctx)
  fire(target, ctx, 'click')
  await flush()
  assert.equal(unlock.armed, false)
  ctx.setState('interrupted')
  assert.equal(unlock.armed, true)
  assert.equal(target.count(), UNLOCK_GESTURE_EVENTS.length)
  fire(target, ctx, 'touchend')
  await flush()
  assert.equal(ctx.state, 'running')
  assert.equal(unlock.armed, false)
})

test('context 被关闭：摘掉监听、不再挂', () => {
  const target = new FakeTarget()
  const ctx = new FakeContext()
  const unlock = installGestureUnlock(target, ctx)
  ctx.setState('closed')
  assert.equal(unlock.armed, false)
  assert.equal(target.count(), 0)
})

test('页面回到前台且 context 不在跑：试一次 resume（被拒也不抛）；在后台时不试', async () => {
  const target = new FakeTarget()
  const ctx = new FakeContext()
  let onVisibility: (() => void) | null = null
  const doc = { visibilityState: 'hidden', addEventListener: (_t: 'visibilitychange', l: () => void) => void (onVisibility = l) }
  installGestureUnlock(target, ctx, doc)
  onVisibility!()
  assert.equal(ctx.resumeCalls, 0)
  doc.visibilityState = 'visible'
  ctx.currentEvent = 'visibilitychange'
  onVisibility!()
  await flush()
  assert.equal(ctx.resumeCalls, 1)
  assert.equal(ctx.state, 'suspended')
})

test('没有 createBuffer 的 context（最小实现）也能解锁', async () => {
  const target = new FakeTarget()
  let state = 'suspended'
  const ctx: UnlockableContext = {
    get state() {
      return state
    },
    resume: async () => void (state = 'running'),
  }
  const unlock = installGestureUnlock(target, ctx)
  target.fire('keydown')
  await flush()
  assert.equal(state, 'running')
  assert.equal(unlock.armed, false)
})

test('iOS 静音拨片：有 audioSession 时设为 playback；没有或只读时什么都不做', () => {
  const nav = { audioSession: { type: 'auto' } }
  preferPlaybackAudioSession(nav)
  assert.equal(nav.audioSession.type, 'playback')
  preferPlaybackAudioSession({})
  preferPlaybackAudioSession(undefined)
  const frozen = { audioSession: Object.freeze({ type: 'auto' }) }
  assert.doesNotThrow(() => preferPlaybackAudioSession(frozen))
})
