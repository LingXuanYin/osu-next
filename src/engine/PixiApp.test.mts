/**
 * 141：游玩用的 Pixi 应用跨局复用（官方渲染器进程内只有一个，着色器启动时编一次，`osu.Game/Screens/Loader.cs:117-144`）。
 * 接缝是 `createPixiAppPool` 的 acquire / 归还；创建 Application、上下文丢失探针、DPR 都注入，Node 里不碰 WebGL。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RendererType, type Application } from 'pixi.js'
import { createPixiAppPool, type PixiAppPoolDeps } from './PixiApp.ts'

class FakeContainer {
  readonly children: FakeCanvas[] = []
  appendChild(c: FakeCanvas): void {
    c.remove()
    this.children.push(c)
    c.parent = this
  }
}

class FakeCanvas {
  parent: FakeContainer | null = null
  remove(): void {
    if (!this.parent) return
    this.parent.children.splice(this.parent.children.indexOf(this), 1)
    this.parent = null
  }
}

interface FakeApp {
  canvas: FakeCanvas
  destroyed: boolean
  renders: number
  resizes: Array<[number, number, number | undefined]>
  stageChildren: unknown[]
}

function harness(): {
  deps: Partial<PixiAppPoolDeps>
  created: FakeApp[]
  lost: Set<FakeApp>
  warmCalls: FakeApp[]
  dpr: { value: number }
  container: () => HTMLElement & FakeContainer
} {
  const created: FakeApp[] = []
  const lost = new Set<FakeApp>()
  const warmCalls: FakeApp[] = []
  const dpr = { value: 1 }
  const toApp = (f: FakeApp): Application => {
    const app = {
      canvas: f.canvas,
      ticker: { stop() {} },
      stage: {
        get children() {
          return f.stageChildren
        },
        removeChildren() {
          return f.stageChildren.splice(0)
        },
      },
      renderer: {
        type: RendererType.WEBGL,
        background: { color: 0, alpha: 1 },
        get resolution() {
          return f.resizes.at(-1)?.[2] ?? 1
        },
        resize(w: number, h: number, r?: number) {
          f.resizes.push([w, h, r])
        },
        render() {
          f.renders++
        },
      },
      destroy() {
        f.destroyed = true
        f.canvas.remove()
      },
      __fake: f,
    }
    return app as unknown as Application
  }
  const fakeOf = (app: Application): FakeApp => (app as unknown as { __fake: FakeApp }).__fake
  const deps: Partial<PixiAppPoolDeps> = {
    async createApplication(init) {
      const f: FakeApp = { canvas: new FakeCanvas(), destroyed: false, renders: 0, resizes: [[init.width ?? 0, init.height ?? 0, init.resolution]], stageChildren: [] }
      created.push(f)
      return toApp(f)
    },
    warm(app) {
      warmCalls.push(fakeOf(app))
      return Promise.resolve()
    },
    prelink: () => Promise.resolve(),
    isContextLost: (app) => lost.has(fakeOf(app)),
    devicePixelRatio: () => dpr.value,
    purgeTextures() {},
  }
  return { deps, created, lost, warmCalls, dpr, container: () => new FakeContainer() as unknown as HTMLElement & FakeContainer }
}

const SIZE = { width: 800, height: 600 }

test('① 连续 acquire → 归还 → acquire：只创建一次、拿到同一个应用，预热只做一次', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  const first = await pool.acquire(h.container(), SIZE)
  first.dispose()
  const second = await pool.acquire(h.container(), SIZE)
  assert.equal(h.created.length, 1, '第二局不应再创建 Application')
  assert.equal(second.app, first.app, '两局拿到同一个应用')
  assert.equal(h.warmCalls.length, 1, '着色器预热只在新建时跑')
  await second.warmed
  assert.equal(h.created[0]!.destroyed, false)
})

test('② 归还后 container 里没有 canvas、舞台被清空；下一局的 container 里有且只有这块 canvas', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  const c1 = h.container()
  const first = await pool.acquire(c1, SIZE)
  assert.equal(c1.children.length, 1)
  h.created[0]!.stageChildren.push({}, {})
  first.dispose()
  assert.equal(c1.children.length, 0, '归还时 canvas 移出 DOM')
  assert.equal(h.created[0]!.stageChildren.length, 0, '归还时舞台的子节点被摘掉（不销毁）')
  const c2 = h.container()
  await pool.acquire(c2, SIZE)
  assert.equal(c2.children.length, 1)
  assert.equal(c2.children[0], h.created[0]!.canvas)
})

test('213：detach 只把 canvas 移出 DOM，应用仍借着（舞台不动、不进池）；之后 dispose 才真归还，下一局复用同一个', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  const c1 = h.container()
  const first = await pool.acquire(c1, SIZE)
  h.created[0]!.stageChildren.push({})
  first.detach()
  assert.equal(c1.children.length, 0, 'detach 移出 canvas')
  assert.equal(h.created[0]!.stageChildren.length, 1, 'detach 不碰舞台')
  first.detach() // 重复调用无害
  // 还借着：此时再取只能另建一个不入池的（所以上一局的归还要在下一局取用之前做完，见 `acquirePixiApp` 的 flush）。
  const concurrent = await pool.acquire(h.container(), SIZE)
  assert.equal(h.created.length, 2, '没归还就再取：另建一个')
  concurrent.dispose()
  assert.equal(h.created[1]!.destroyed, true)
  first.dispose()
  assert.equal(h.created[0]!.stageChildren.length, 0, 'dispose 摘空舞台')
  const second = await pool.acquire(h.container(), SIZE)
  assert.equal(second.app, first.app, '归还之后下一局复用同一个')
  first.detach() // 归还之后是空操作：不会把下一局手里的 canvas 摘掉
  assert.notEqual((second.canvas as unknown as FakeCanvas).parent, null)
})

test('③ 槽里的应用上下文丢了：下一次 acquire 销毁旧的、新建一个', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  const first = await pool.acquire(h.container(), SIZE)
  first.dispose()
  h.lost.add(h.created[0]!)
  const second = await pool.acquire(h.container(), SIZE)
  assert.equal(h.created.length, 2, '上下文丢失后重建')
  assert.equal(h.created[0]!.destroyed, true, '旧应用被销毁')
  assert.notEqual(second.app, first.app)
  assert.equal(h.warmCalls.length, 2, '新上下文重新预热')
})

test('④ 复用时按新尺寸 resize，resolution 取当前 devicePixelRatio', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  h.dpr.value = 1
  const first = await pool.acquire(h.container(), SIZE)
  first.dispose()
  h.dpr.value = 2
  await pool.acquire(h.container(), { width: 1024, height: 768 })
  assert.deepEqual(h.created[0]!.resizes.at(-1), [1024, 768, 2])
})

test('归还过的句柄不再碰共享应用：旧句柄的 render / resize / 再次归还都是空操作', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  const first = await pool.acquire(h.container(), SIZE)
  first.dispose()
  const c2 = h.container()
  await pool.acquire(c2, SIZE)
  const renders = h.created[0]!.renders
  const resizes = h.created[0]!.resizes.length
  first.render()
  first.resize(10, 10)
  first.dispose()
  assert.equal(h.created[0]!.renders, renders)
  assert.equal(h.created[0]!.resizes.length, resizes)
  assert.equal(c2.children.length, 1, '旧句柄重复归还不把新一局的 canvas 摘掉')
})

test('上一局还没归还就再 acquire：另建一个不入池的应用，归还时销毁；池里的那个不受影响', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  const held = await pool.acquire(h.container(), SIZE)
  const extra = await pool.acquire(h.container(), SIZE)
  assert.equal(h.created.length, 2)
  assert.notEqual(extra.app, held.app)
  extra.dispose()
  assert.equal(h.created[1]!.destroyed, true, '不入池的应用归还即销毁')
  held.dispose()
  const again = await pool.acquire(h.container(), SIZE)
  assert.equal(again.app, held.app)
  assert.equal(h.created.length, 2)
})

test('reset 销毁池里的应用，下一次 acquire 新建', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  ;(await pool.acquire(h.container(), SIZE)).dispose()
  pool.reset()
  assert.equal(h.created[0]!.destroyed, true)
  await pool.acquire(h.container(), SIZE)
  assert.equal(h.created.length, 2)
})

test('173：游玩画布不开 MSAA（照官方主交换链不带多重采样，`SDL2GraphicsSurface.cs:35-40`、`VeldridDevice.cs:106-123`）', async () => {
  const inits: Array<{ antialias?: boolean }> = []
  const h = harness()
  const base = h.deps.createApplication!
  const pool = createPixiAppPool({
    ...h.deps,
    createApplication: (init) => {
      inits.push(init)
      return base(init)
    },
  })
  await pool.acquire(h.container(), SIZE)
  assert.equal(inits.length, 1)
  assert.equal(inits[0]!.antialias, false, '上下文必须是 antialias:false')
})

test('226：池记录每次 acquire 当时槽的状态与走的路（新建 / 复用 / 不入池 / 上下文丢失重建），归还各记一行', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  const first = await pool.acquire(h.container(), SIZE, { pendingBefore: 3 })
  // 第一个还借着时再取：不入池。
  const extra = await pool.acquire(h.container(), SIZE)
  extra.dispose()
  first.dispose()
  const reused = await pool.acquire(h.container(), SIZE)
  reused.dispose()
  h.lost.add(h.created[0]!)
  await pool.acquire(h.container(), SIZE)

  const acquires = pool.log().filter((e) => e.kind === 'acquire')
  assert.deepEqual(
    acquires.map((e) => [e.slot, e.outcome]),
    [
      ['empty', 'new'],
      ['leased', 'unpooled'],
      ['free', 'reuse'],
      ['free', 'rebuild'],
    ],
  )
  assert.equal(acquires[0]!.pendingBefore, 3)
  assert.equal(acquires[1]!.pendingBefore, null, '直接用池没有队列读数')
  assert.equal(acquires[3]!.contextLost, true, '重建的原因记在那一行里')
  assert.equal(acquires[2]!.contextLost, false)
  assert.deepEqual(
    pool.log().map((e) => (e.kind === 'return' ? `return:${e.pooled}` : e.outcome)),
    ['new', 'unpooled', 'return:false', 'return:true', 'reuse', 'return:true', 'rebuild'],
  )
})

// ---- 247：启动期预建（官方 `Loader.cs:117-144`：渲染器与着色器在启动时备好，`PlayerLoader` 期间不做） ----

test('247：prewarm 在启动期建好应用并留在池里（不借出、canvas 不进 DOM）；第一局直接复用，不再创建', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  await pool.prewarm()
  assert.equal(h.created.length, 1, 'prewarm 建一个应用')
  assert.equal(h.created[0]!.canvas.parent, null, '预建的 canvas 不挂进任何容器')
  const c = h.container()
  const first = await pool.acquire(c, SIZE)
  assert.equal(h.created.length, 1, '第一局复用预建的应用')
  assert.equal(c.children[0], h.created[0]!.canvas)
  assert.deepEqual(h.created[0]!.resizes.at(-1), [SIZE.width, SIZE.height, 1], '按这一局的尺寸 resize')
  assert.deepEqual(
    pool.log().filter((e) => e.kind === 'acquire').map((e) => e.outcome),
    ['reuse'],
  )
  await first.warmed
})

test('247：prewarm 按给定尺寸（启动时的视口）建，第一局同尺寸取用时绘制缓冲不用重新分配', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  await pool.prewarm(SIZE)
  assert.deepEqual(h.created[0]!.resizes[0], [SIZE.width, SIZE.height, 1], '预建就是视口尺寸，不是 1×1')
})

function recordingPrelinks(h: ReturnType<typeof harness>): { deps: Partial<PixiAppPoolDeps>; prelinks: FakeApp[] } {
  const prelinks: FakeApp[] = []
  return {
    prelinks,
    deps: {
      ...h.deps,
      prelink(app) {
        prelinks.push((app as unknown as { __fake: FakeApp }).__fake)
        return Promise.resolve()
      },
    },
  }
}

test('247：启动期预建不起程序链接（片头期间 GPU 进程编程序会让片头掉帧），由 prelink() 起；逐条渲染的预热留到第一次借出', async () => {
  const h = harness()
  const r = recordingPrelinks(h)
  const pool = createPixiAppPool(r.deps)
  await pool.prewarm()
  assert.equal(r.prelinks.length, 0, 'prewarm 不起链接')
  pool.prelink()
  assert.equal(r.prelinks.length, 1, 'prelink() 起链接')
  pool.prelink()
  assert.equal(r.prelinks.length, 1, '只起一次')
  assert.equal(h.warmCalls.length, 0, '没借出之前不做逐条渲染预热')
  const first = await pool.acquire(h.container(), SIZE)
  await first.warmed
  assert.equal(h.warmCalls.length, 1, '第一次借出时做逐条渲染预热')
  first.dispose()
  await (await pool.acquire(h.container(), SIZE)).warmed
  assert.equal(h.warmCalls.length, 1, '之后各局不再重做')
  assert.equal(r.prelinks.length, 1)
})

test('247：预建还在途时调 prelink()：建完就起链接', async () => {
  const h = harness()
  const r = recordingPrelinks(h)
  let finish: () => void = () => undefined
  const base = r.deps.createApplication!
  const pool = createPixiAppPool({
    ...r.deps,
    createApplication: (init) =>
      new Promise((resolve) => {
        finish = () => resolve(base(init))
      }),
  })
  const pre = pool.prewarm()
  pool.prelink()
  assert.equal(r.prelinks.length, 0)
  finish()
  await pre
  assert.equal(r.prelinks.length, 1)
})

test('247：没人调 prelink() 就借出了（或游玩屏自己建的应用）：借出时起链接，逐条预热排在它后面', async () => {
  const h = harness()
  const r = recordingPrelinks(h)
  const pool = createPixiAppPool(r.deps)
  await pool.prewarm()
  const first = await pool.acquire(h.container(), SIZE)
  assert.equal(r.prelinks.length, 1)
  await first.warmed
  assert.equal(h.warmCalls.length, 1)
  const h2 = harness()
  const r2 = recordingPrelinks(h2)
  const fresh = await createPixiAppPool(r2.deps).acquire(h2.container(), SIZE)
  assert.equal(r2.prelinks.length, 1, '游玩屏自己建的应用照旧起链接')
  await fresh.warmed
})

test('247：逐条渲染的预热等预链接落定之后才做', async () => {
  const h = harness()
  let release: () => void = () => undefined
  const order: string[] = []
  const pool = createPixiAppPool({
    ...h.deps,
    prelink() {
      order.push('prelink:start')
      return new Promise<void>((resolve) => {
        release = () => {
          order.push('prelink:done')
          resolve()
        }
      })
    },
    warm() {
      order.push('warm')
      return Promise.resolve()
    },
  })
  const handle = await pool.acquire(h.container(), SIZE)
  await Promise.resolve()
  assert.deepEqual(order, ['prelink:start'])
  release()
  await handle.warmed
  assert.deepEqual(order, ['prelink:start', 'prelink:done', 'warm'])
})

test('247：prewarm 还在建的时候来了 acquire：等它建完再复用，不另建不入池的应用', async () => {
  const h = harness()
  let finish: () => void = () => undefined
  const base = h.deps.createApplication!
  const pool = createPixiAppPool({
    ...h.deps,
    createApplication: (init) =>
      new Promise((resolve) => {
        finish = () => resolve(base(init))
      }),
  })
  const pre = pool.prewarm()
  const acquiring = pool.acquire(h.container(), SIZE)
  finish()
  await pre
  await acquiring
  assert.equal(h.created.length, 1, '只建了一个应用')
  assert.deepEqual(
    pool.log().filter((e) => e.kind === 'acquire').map((e) => e.outcome),
    ['reuse'],
  )
})

test('247：prewarm 失败（拿不到 WebGL 之类）不抛；之后的 acquire 照常新建，错误留给游玩屏报', async () => {
  const h = harness()
  let fail = true
  const base = h.deps.createApplication!
  const pool = createPixiAppPool({
    ...h.deps,
    createApplication: (init) => (fail ? Promise.reject(new Error('no webgl')) : base(init)),
  })
  await pool.prewarm()
  assert.equal(h.created.length, 0)
  fail = false
  await pool.acquire(h.container(), SIZE)
  assert.equal(h.created.length, 1)
})

test('247：池里已经有应用时 prewarm 什么也不做', async () => {
  const h = harness()
  const pool = createPixiAppPool(h.deps)
  const held = await pool.acquire(h.container(), SIZE)
  await pool.prewarm()
  held.dispose()
  await pool.prewarm()
  assert.equal(h.created.length, 1)
})
