// #159：全屏与防息屏的降级封装（见 screenControls.ts）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWakeLockKeeper, fullscreenAvailable, isFullscreen, screenWakeLock, toggleFullscreen, type FullscreenDocumentLike, type WakeLockEnv, type WakeLockSentinelLike } from './screenControls.ts'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

class FakeSentinel implements WakeLockSentinelLike {
  released = false
  #listeners: (() => void)[] = []
  async release(): Promise<void> {
    if (this.released) return
    this.released = true
    for (const l of this.#listeners) l()
  }
  addEventListener(_type: 'release', listener: () => void): void {
    this.#listeners.push(listener)
  }
}

function fakeEnv(opts: { reject?: boolean } = {}) {
  const requests: FakeSentinel[] = []
  let onVisibility: (() => void) | null = null
  const doc = { visibilityState: 'visible', addEventListener: (_t: 'visibilitychange', l: () => void) => void (onVisibility = l) }
  const env: WakeLockEnv = {
    navigator: {
      wakeLock: {
        request: async () => {
          if (opts.reject) throw new Error('NotAllowedError')
          const s = new FakeSentinel()
          requests.push(s)
          return s
        },
      },
    },
    document: doc,
  }
  return { env, requests, doc, fireVisibility: () => onVisibility?.() }
}

test('没有 Wake Lock API：不支持，setWanted 是空操作、不抛', () => {
  const keeper = createWakeLockKeeper({})
  assert.equal(keeper.supported, false)
  keeper.setWanted(true)
  assert.equal(keeper.held, false)
  keeper.setWanted(false)
  assert.equal(screenWakeLock.supported, false)
})

test('想要时拿锁，不想要时放掉', async () => {
  const f = fakeEnv()
  const keeper = createWakeLockKeeper(f.env)
  keeper.setWanted(true)
  await flush()
  assert.equal(keeper.held, true)
  assert.equal(f.requests.length, 1)
  keeper.setWanted(false)
  await flush()
  assert.equal(keeper.held, false)
  assert.equal(f.requests[0]!.released, true)
})

test('被拒时静默（不抛、不持有）', async () => {
  const f = fakeEnv({ reject: true })
  const keeper = createWakeLockKeeper(f.env)
  keeper.setWanted(true)
  await flush()
  assert.equal(keeper.held, false)
})

test('后台时浏览器放掉锁；回到前台且仍想要时重新拿', async () => {
  const f = fakeEnv()
  const keeper = createWakeLockKeeper(f.env)
  keeper.setWanted(true)
  await flush()
  await f.requests[0]!.release() // 浏览器在后台放掉
  assert.equal(keeper.held, false)
  f.doc.visibilityState = 'hidden'
  f.fireVisibility()
  await flush()
  assert.equal(f.requests.length, 1, '后台时不拿')
  f.doc.visibilityState = 'visible'
  f.fireVisibility()
  await flush()
  assert.equal(f.requests.length, 2)
  assert.equal(keeper.held, true)
})

test('拿锁途中就不想要了：拿到后立即放掉', async () => {
  const f = fakeEnv()
  const keeper = createWakeLockKeeper(f.env)
  keeper.setWanted(true)
  keeper.setWanted(false)
  await flush()
  assert.equal(keeper.held, false)
  assert.equal(f.requests[0]!.released, true)
})

function fakeDoc(kind: 'standard' | 'webkit' | 'none', opts: { enabled?: boolean; reject?: boolean } = {}) {
  const state = { element: null as unknown }
  const request = async (): Promise<void> => {
    if (opts.reject) throw new Error('denied')
    state.element = {}
  }
  const exit = async (): Promise<void> => {
    state.element = null
  }
  const doc: FullscreenDocumentLike =
    kind === 'standard'
      ? { fullscreenEnabled: opts.enabled ?? true, get fullscreenElement() { return state.element }, documentElement: { requestFullscreen: request }, exitFullscreen: exit }
      : kind === 'webkit'
        ? { webkitFullscreenEnabled: opts.enabled ?? true, get webkitFullscreenElement() { return state.element }, documentElement: { webkitRequestFullscreen: request }, webkitExitFullscreen: exit }
        : { documentElement: {} }
  return doc
}

test('全屏：没有 API（iPhone Safari）或被禁用时不可用，切换返回 unavailable', async () => {
  assert.equal(fullscreenAvailable(undefined), false)
  assert.equal(fullscreenAvailable(fakeDoc('none')), false)
  assert.equal(fullscreenAvailable(fakeDoc('standard', { enabled: false })), false)
  assert.equal(await toggleFullscreen(fakeDoc('none')), 'unavailable')
})

test('全屏：标准与 WebKit 前缀都能进出', async () => {
  for (const kind of ['standard', 'webkit'] as const) {
    const doc = fakeDoc(kind)
    assert.equal(fullscreenAvailable(doc), true, kind)
    assert.equal(await toggleFullscreen(doc), 'entered', kind)
    assert.equal(isFullscreen(doc), true, kind)
    assert.equal(await toggleFullscreen(doc), 'exited', kind)
    assert.equal(isFullscreen(doc), false, kind)
  }
})

test('全屏：被拒时返回 denied、不抛', async () => {
  assert.equal(await toggleFullscreen(fakeDoc('standard', { reject: true })), 'denied')
})
