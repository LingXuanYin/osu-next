// 43q 段 3：面板背景条带的缓存与引用计数（纯模块，读文件、建条带、撤销 URL 都由调用方注入）。
// 官方 `PanelSetBackground` 按背景文件哈希缓存（`PanelSetBackground.cs:54-55,69-70`）；本仓按「集合内容哈希|背景文件名」，同一个键只建一份，
// 引用计数归零（面板出屏）就销毁、撤销 URL（裁定 4：同时解码的大图不超过两张，出屏释放）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStripStore, type StripImage, type StripStoreDeps } from './panelBackgroundStrips.ts'

interface Harness {
  deps: StripStoreDeps
  log: string[]
  builds: Array<{ bytes: Uint8Array; resolve: (img: StripImage) => void }>
  inFlight: () => number
  maxInFlight: () => number
  finishNext: (url?: string) => Promise<void>
}

/** 假的读文件 / 建条带：建条带由用例手动放行。 */
function harness(opts: { maxConcurrent?: number; bytes?: (setId: string, file: string) => Uint8Array | null } = {}): Harness {
  const log: string[] = []
  const builds: Harness['builds'] = []
  let inFlight = 0
  let maxInFlight = 0
  let urlSeq = 0
  const deps: StripStoreDeps = {
    maxConcurrent: opts.maxConcurrent,
    readBytes: async (setId, file) => {
      log.push(`read ${setId}/${file}`)
      return opts.bytes ? opts.bytes(setId, file) : new Uint8Array([1, 2, 3])
    },
    build: (bytes) =>
      new Promise<StripImage>((resolve) => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        log.push('build')
        builds.push({
          bytes,
          resolve: (img) => {
            inFlight -= 1
            resolve(img)
          },
        })
      }),
    afterRemoval: async () => {
      log.push('removed')
    },
    revoke: (url) => log.push(`revoke ${url}`),
  }
  return {
    deps,
    log,
    builds,
    inFlight: () => inFlight,
    maxInFlight: () => maxInFlight,
    finishNext: async (url) => {
      const next = builds.shift()
      assert.ok(next, '没有在建的条带')
      next.resolve({ url: url ?? `blob:${++urlSeq}`, width: 960, height: 150 })
      await new Promise((r) => setImmediate(r))
    },
  }
}

const REQ = (n: number) => ({ key: `hash${n}|bg.jpg`, setId: `set${n}`, file: 'bg.jpg' })
const tick = () => new Promise((r) => setImmediate(r))

test('acquire：读文件、建条带，完成后回调拿到条带', async () => {
  const h = harness()
  const store = createStripStore(h.deps)
  const got: Array<StripImage | null> = []
  store.acquire(REQ(1), (img) => got.push(img))
  await tick()
  await h.finishNext('blob:a')
  assert.deepEqual(got, [{ url: 'blob:a', width: 960, height: 150 }])
  assert.deepEqual(h.log, ['read set1/bg.jpg', 'build'])
})

test('同一个键：只建一份，两个引用都收到同一张；一个释放时不销毁，全部释放才先等 DOM 摘掉再撤销 URL', async () => {
  const h = harness()
  const store = createStripStore(h.deps)
  const a: Array<StripImage | null> = []
  const b: Array<StripImage | null> = []
  const first = store.acquire(REQ(1), (img) => a.push(img))
  const second = store.acquire(REQ(1), (img) => b.push(img))
  await tick()
  assert.equal(h.builds.length, 1)
  await h.finishNext('blob:shared')
  assert.deepEqual(a, b)
  first.release()
  await tick()
  assert.ok(!h.log.some((l) => l.startsWith('revoke')), '还有一个引用，不撤销')
  second.release()
  await tick()
  assert.deepEqual(h.log.slice(-2), ['removed', 'revoke blob:shared'], '先等 DOM 摘掉，再撤销')
})

test('同时在建的条带不超过 maxConcurrent（默认 2）', async () => {
  const h = harness()
  const store = createStripStore(h.deps)
  for (let i = 1; i <= 5; i++) store.acquire(REQ(i), () => {})
  await tick()
  assert.equal(h.inFlight(), 2)
  await h.finishNext()
  await tick()
  assert.equal(h.inFlight(), 2, '一张建完，补上排队的下一张')
  while (h.builds.length > 0) {
    await h.finishNext()
    await tick()
  }
  assert.equal(h.maxInFlight(), 2)
  assert.equal(h.log.filter((l) => l === 'build').length, 5)
})

test('排队时就释放：从没读过文件、没建过条带', async () => {
  const h = harness({ maxConcurrent: 1 })
  const store = createStripStore(h.deps)
  store.acquire(REQ(1), () => {})
  const queued = store.acquire(REQ(2), () => {})
  await tick()
  queued.release()
  await h.finishNext()
  await tick()
  assert.ok(!h.log.includes('read set2/bg.jpg'))
  assert.equal(h.log.filter((l) => l === 'build').length, 1)
})

test('建的过程中全部释放：建完立刻销毁，回调不再被调用', async () => {
  const h = harness()
  const store = createStripStore(h.deps)
  const got: Array<StripImage | null> = []
  const handle = store.acquire(REQ(1), (img) => got.push(img))
  await tick()
  handle.release()
  await h.finishNext('blob:late')
  await tick()
  assert.deepEqual(got, [])
  assert.deepEqual(h.log.slice(-2), ['removed', 'revoke blob:late'])
})

test('背景文件读不到（null）：回调拿到 null，不建条带', async () => {
  const h = harness({ bytes: () => null })
  const store = createStripStore(h.deps)
  const got: Array<StripImage | null> = []
  store.acquire(REQ(1), (img) => got.push(img))
  await tick()
  assert.deepEqual(got, [null])
  assert.equal(h.builds.length, 0)
})

test('全部释放之后再 acquire 同一个键：重新建一份（不复用已经撤销的 URL）', async () => {
  const h = harness()
  const store = createStripStore(h.deps)
  const first = store.acquire(REQ(1), () => {})
  await tick()
  await h.finishNext('blob:1')
  first.release()
  await tick()
  const got: Array<StripImage | null> = []
  store.acquire(REQ(1), (img) => got.push(img))
  await tick()
  await h.finishNext('blob:2')
  assert.deepEqual(got, [{ url: 'blob:2', width: 960, height: 150 }])
})
