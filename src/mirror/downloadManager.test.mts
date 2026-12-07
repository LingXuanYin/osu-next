// 下载管理：一次只下一个、排队，进度与换镜像的说明，下载完进导入，库里已有的集合号。全部注入假的依赖。
import test, { after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createDownloadManager, librarySetIdOf, localSetIds, type DownloadManagerDeps, type DownloadView } from './downloadManager.ts'
import type { DownloadOptions, DownloadOutcome } from './mirrorClient.ts'
import { AllMirrorsFailedError, MirrorError, type ListingCard } from './types.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

// 断言的是英文文案（单测进程默认钉 zh-CN）。
setSetting(SETTINGS_SCHEMA.language, 'en')
after(() => resetSettingsStoreForTest())

const card = (setId: number): ListingCard => ({
  setId,
  title: `T${setId}`,
  titleUnicode: `T${setId}`,
  artist: 'A',
  artistUnicode: 'A',
  creator: 'C',
  status: 'ranked',
  hasVideo: false,
  difficulties: [],
  coverUrl: '',
  previewUrl: '',
})

/** 默认不重试：既有用例测的是失败就是失败；重试自己的用例显式传 `retry`（假时钟加真实的退避表）。 */
function harness(downloadImpl: (c: ListingCard, o: DownloadOptions) => Promise<DownloadOutcome>, retry: DownloadManagerDeps['retry'] = { delaysMs: [] }) {
  const log: string[] = []
  const views: Record<number, (DownloadView | null)[]> = {}
  const manager = createDownloadManager({
    download: downloadImpl,
    importFile: async (file) => {
      log.push(`import:${file.name}`)
    },
    afterImport: async () => {
      log.push('refresh')
    },
    getPrefs: () => ({ setting: 'auto', noVideo: true }),
    retry,
    notify: {
      progress: (id, message, progress) => log.push(`progress:${id}:${message}:${progress?.current ?? '-'}/${progress?.total ?? '-'}`),
      dismiss: (id) => log.push(`dismiss:${id}`),
      cancelled: (id) => log.push(`cancelled:${id}`),
      error: (message) => log.push(`error:${message}`),
    },
  })
  manager.subscribe((setId, view) => (views[setId] ??= []).push(view))
  return { manager, log, views }
}

const outcome = (name: string, mirror: DownloadOutcome['mirror'] = 'mino'): DownloadOutcome => ({ file: new File([new Uint8Array([0x50, 0x4b])], name), mirror, notes: [], failures: [] })

test('下载成功：进度 → 导入 → 刷新库 → 回到空闲；下载进度卡在导入前收掉', async () => {
  const { manager, log, views } = harness(async (c, o) => {
    o.onProgress?.(50, 100)
    return outcome(`${c.setId}.osz`)
  })
  await manager.request(card(1), 'listing')
  assert.deepEqual(
    views[1]!.map((v) => v?.phase ?? 'idle'),
    ['queued', 'downloading', 'downloading', 'importing', 'idle'],
  )
  assert.equal(views[1]![2]!.progress, 0.5)
  assert.ok(log.indexOf('dismiss:download-1') < log.indexOf('import:1.osz'))
  assert.ok(log.indexOf('import:1.osz') < log.indexOf('refresh'))
  assert.equal(manager.viewOf(1), null)
})

test('导入已经成功、只是刷新曲库失败：不算下载失败，记录错误，卡片回到空闲', async () => {
  const log: string[] = []
  const views: (DownloadView | null)[] = []
  const errors: unknown[][] = []
  const original = console.error
  console.error = (...args: unknown[]) => void errors.push(args)
  try {
    const manager = createDownloadManager({
      download: async (c) => outcome(`${c.setId}.osz`),
      importFile: async (file) => void log.push(`import:${file.name}`),
      afterImport: async () => {
        throw new Error('library refresh failed')
      },
      getPrefs: () => ({ setting: 'auto', noVideo: true }),
      notify: {
        progress: () => undefined,
        dismiss: () => undefined,
        cancelled: () => undefined,
        error: (message) => log.push(`error:${message}`),
      },
    })
    manager.subscribe((_, view) => views.push(view))
    await manager.request(card(7), 'listing')
  } finally {
    console.error = original
  }
  assert.deepEqual(log, ['import:7.osz'])
  assert.ok(!views.some((v) => v?.phase === 'failed'))
  assert.equal(views.at(-1), null)
  assert.ok(errors.some((args) => String(args[0]).includes('refreshing the library')))
})

test('进度：没收到数据、或镜像没给大小时是 null（不定进度），知道大小之后才是 0..1', async () => {
  const { manager, views } = harness(async (c, o) => {
    o.onProgress?.(10, null)
    o.onProgress?.(10, 100)
    return outcome(`${c.setId}.osz`)
  })
  await manager.request(card(3), 'listing')
  assert.deepEqual(
    views[3]!.map((v) => (v === null ? 'idle' : v.progress)),
    [null, null, null, 0.1, 1, 'idle'],
  )
})

test('一次只下一个：第二个排队，第一个结束才开始', async () => {
  const order: string[] = []
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const { manager, views } = harness(async (c) => {
    order.push(`start:${c.setId}`)
    if (c.setId === 1) await gate
    order.push(`end:${c.setId}`)
    return outcome(`${c.setId}.osz`)
  })
  const a = manager.request(card(1), 'listing')
  const b = manager.request(card(2), 'listing')
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(order, ['start:1'])
  assert.equal(manager.viewOf(2)!.phase, 'queued')
  release()
  await Promise.all([a, b])
  assert.deepEqual(order, ['start:1', 'end:1', 'start:2', 'end:2'])
  assert.equal(views[2]!.at(-1), null)
})

test('同一个集合重复点击不会重复下载', async () => {
  let calls = 0
  const { manager } = harness(async (c) => {
    calls++
    await new Promise((r) => setTimeout(r, 5))
    return outcome(`${c.setId}.osz`)
  })
  await Promise.all([manager.request(card(1), 'listing'), manager.request(card(1), 'listing')])
  assert.equal(calls, 1)
})

test('换镜像时在卡片与通知上说明（谁失败了、接着试谁、含视频更大 / 很慢）', async () => {
  const { manager, log, views } = harness(async (_c, o) => {
    o.onAttempt?.({ mirror: 'mino', failures: [], notes: [] })
    o.onAttempt?.({ mirror: 'osudirect', failures: [new MirrorError('mino', 'network', 'x')], notes: ['includesVideo'] })
    o.onAttempt?.({ mirror: 'sayobot', failures: [new MirrorError('mino', 'network', 'x'), new MirrorError('osudirect', 'http', 'y', 404)], notes: ['verySlow'] })
    return outcome('3.osz', 'sayobot')
  })
  await manager.request(card(3), 'listing')
  const messages = views[3]!.map((v) => v?.message ?? null)
  assert.ok(messages.some((m) => m !== null && /Mino/.test(m) && /osu\.direct/.test(m) && /larger/.test(m)), `messages: ${JSON.stringify(messages)}`)
  assert.ok(messages.some((m) => m !== null && /SayoBot/.test(m) && /slow/i.test(m)))
  assert.ok(log.some((l) => l.startsWith('progress:download-3:') && /osu\.direct/.test(l)))
})

test('全部失败：卡片留下失败说明（点一下可重试），弹错误通知，下载进度卡收掉', async () => {
  const { manager, log } = harness(async () => {
    throw new AllMirrorsFailedError([new MirrorError('mino', 'network', 'x'), new MirrorError('osudirect', 'http', 'y', 500)])
  })
  await manager.request(card(4), 'listing')
  const view = manager.viewOf(4)!
  assert.equal(view.phase, 'failed')
  assert.match(view.message ?? '', /Mino/)
  assert.match(view.message ?? '', /osu\.direct/)
  assert.ok(log.some((l) => l.startsWith('error:')))
  assert.ok(log.includes('dismiss:download-4'))
  assert.ok(!log.some((l) => l.startsWith('import:')))
  // 失败态可以重新请求
  await manager.request(card(4), 'listing')
  assert.equal(log.filter((l) => l.startsWith('error:')).length, 2)
})

test('取消（通知卡上的取消）：回到空闲，不导入，不弹错误', async () => {
  const { manager, log } = harness(async (_c, o) => {
    await new Promise<void>((_res, rej) => o.signal!.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError'))))
    return outcome('x')
  })
  const p = manager.request(card(5), 'listing')
  await new Promise((r) => setTimeout(r, 5))
  manager.cancel(5)
  await p
  assert.equal(manager.viewOf(5), null)
  assert.ok(log.includes('cancelled:download-5'))
  assert.ok(!log.some((l) => l.startsWith('error:') || l.startsWith('import:')))
})

test('下载用的偏好每次请求时现读（无视频、镜像选择）', async () => {
  const seen: unknown[] = []
  let noVideo = true
  const manager = createDownloadManager({
    download: async (c, o) => {
      seen.push([o.noVideo, o.setting])
      return outcome(`${c.setId}.osz`)
    },
    importFile: async () => undefined,
    afterImport: async () => undefined,
    getPrefs: () => ({ setting: 'mino', noVideo }),
    notify: { progress: () => undefined, dismiss: () => undefined, cancelled: () => undefined, error: () => undefined },
  })
  await manager.request(card(1), 'listing')
  noVideo = false
  await manager.request(card(2), 'listing')
  assert.deepEqual(seen, [
    [true, 'mino'],
    [false, 'mino'],
  ])
})

test('库里已有的集合号：取所有难度的 beatmapSetId，默认值（≤0）不算', () => {
  const ids = localSetIds([
    { sets: [{ beatmapSetId: 10 }, { beatmapSetId: 10 }] },
    { sets: [{ beatmapSetId: -1 }, { beatmapSetId: 0 }] },
    { sets: [{ beatmapSetId: 11 }, { beatmapSetId: 12 }] },
    { sets: [] },
  ])
  assert.deepEqual([...ids].sort(), [10, 11, 12])
})

// ---- 73a：一批下载结束的事件（谱面列表「下完跳到选歌页」的触发点）-----------------------------------------------------------------

function batchHarness(downloadImpl: (c: ListingCard, o: DownloadOptions) => Promise<DownloadOutcome>) {
  const h = harness(downloadImpl)
  const events: number[] = []
  h.manager.subscribeBatchImported((setId) => events.push(setId))
  return { ...h, events }
}
const failing = (c: ListingCard): never => {
  throw new AllMirrorsFailedError([new MirrorError('mino', 'network', `x${c.setId}`)])
}

test('73a 批事件：单个下载成功，带它的集合号', async () => {
  const { manager, events } = batchHarness(async (c) => outcome(`${c.setId}.osz`))
  await manager.request(card(1), 'listing')
  assert.deepEqual(events, [1])
})

test('73a 批事件：两个排队的都成功，队列空时只通知一次，是最后导入成功的那个', async () => {
  const { manager, events } = batchHarness(async (c) => outcome(`${c.setId}.osz`))
  await Promise.all([manager.request(card(1), 'listing'), manager.request(card(2), 'listing')])
  assert.deepEqual(events, [2])
})

test('73a 批事件：成功之后最后一个失败，仍在队列空时通知，是这一批里最后成功的那个', async () => {
  const { manager, events } = batchHarness(async (c) => (c.setId === 2 ? failing(c) : outcome(`${c.setId}.osz`)))
  await Promise.all([manager.request(card(1), 'listing'), manager.request(card(2), 'listing')])
  assert.deepEqual(events, [1])
})

test('73a 批事件：前一个失败、后一个成功，通知后一个', async () => {
  const { manager, events } = batchHarness(async (c) => (c.setId === 1 ? failing(c) : outcome(`${c.setId}.osz`)))
  await Promise.all([manager.request(card(1), 'listing'), manager.request(card(2), 'listing')])
  assert.deepEqual(events, [2])
})

test('73a 批事件：一个都没成功（失败、取消、导入抛错）不通知', async () => {
  const bad = batchHarness(async (c) => failing(c))
  await bad.manager.request(card(7), 'listing')

  const cancelling = batchHarness(async (_c, o) => {
    await new Promise<void>((_res, rej) => o.signal!.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError'))))
    return outcome('x')
  })
  const p = cancelling.manager.request(card(8), 'listing')
  await new Promise((r) => setTimeout(r, 5))
  cancelling.manager.cancel(8)
  await p

  const events: number[] = []
  const original = console.error
  console.error = () => undefined
  try {
    const importing = createDownloadManager({
      download: async (c) => outcome(`${c.setId}.osz`),
      importFile: async () => {
        throw new Error('bad osz')
      },
      afterImport: async () => undefined,
      getPrefs: () => ({ setting: 'auto', noVideo: true }),
      notify: { progress: () => undefined, dismiss: () => undefined, cancelled: () => undefined, error: () => undefined },
    })
    importing.subscribeBatchImported((setId) => events.push(setId))
    await importing.request(card(9), 'listing')
  } finally {
    console.error = original
  }
  assert.deepEqual([...bad.events, ...cancelling.events, ...events], [])
})

test('73a 批事件：排队中被取消的集合会出队——取消之后下一个下载完成，队列仍然算空（回归：它曾永远留在队列里）', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const { manager, events } = batchHarness(async (c) => {
    if (c.setId === 1) await gate
    return outcome(`${c.setId}.osz`)
  })
  const first = manager.request(card(1), 'listing')
  const second = manager.request(card(2), 'listing')
  await new Promise((r) => setTimeout(r, 5))
  manager.cancel(2) // 2 还在排队
  release()
  await Promise.all([first, second])
  assert.deepEqual(events, [1], '取消的 2 不拖住队列，1 一结束就是队列空')
  // 之后再下一个：依然能通知，没有残留的「队列里还有 2」。
  await manager.request(card(3), 'listing')
  assert.deepEqual(events, [1, 3])
})

test('73a 批事件：队列里最后一个排着的被取消，这一批在前一个结束时结束', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const { manager, events } = batchHarness(async (c) => {
    if (c.setId === 1) await gate
    return outcome(`${c.setId}.osz`)
  })
  const first = manager.request(card(1), 'listing')
  const second = manager.request(card(2), 'listing')
  const third = manager.request(card(3), 'listing')
  await new Promise((r) => setTimeout(r, 5))
  manager.cancel(3)
  release()
  await Promise.all([first, second, third])
  assert.deepEqual(events, [2])
})

test('73a 库里集合的 id：按在线集合号找谱面库里的那一份；找不到、默认值（≤0）都是 null', () => {
  const metas = [
    { id: 'lib-a', sets: [{ beatmapSetId: 10 }, { beatmapSetId: 10 }] },
    { id: 'lib-b', sets: [{ beatmapSetId: -1 }] },
    { id: 'lib-c', sets: [{ beatmapSetId: 12 }] },
  ]
  assert.equal(librarySetIdOf(metas, 12), 'lib-c')
  assert.equal(librarySetIdOf(metas, 10), 'lib-a')
  assert.equal(librarySetIdOf(metas, 99), null)
  assert.equal(librarySetIdOf(metas, -1), null)
  assert.equal(librarySetIdOf(metas, 0), null)
})

// #87 来源隔离：漫游的下载（`source: 'roam'`）导入完成后绝不能触发谱面列表的「下完自动跳转」（`presentAfterDownload` 订阅的就是批事件）。
test('#87 批事件：只有漫游来源的下载，导入成功也不通知', async () => {
  const { manager, events } = batchHarness(async (c) => outcome(`${c.setId}.osz`))
  await manager.request(card(1), 'roam')
  await Promise.all([manager.request(card(2), 'roam'), manager.request(card(3), 'roam')])
  assert.deepEqual(events, [])
})

test('#87 批事件：列表与漫游混在一批里，通知的是列表来源里最后导入成功的那个', async () => {
  const { manager, events } = batchHarness(async (c) => outcome(`${c.setId}.osz`))
  await Promise.all([manager.request(card(1), 'listing'), manager.request(card(2), 'roam')])
  assert.deepEqual(events, [1])
})

test('#87 批事件：列表的这一批不等排在后面的漫游下载（漫游的导入在游玩中会被闸门挡住，不能拖住列表的跳转）', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const { manager, events } = batchHarness(async (c) => {
    if (c.setId === 2) await gate
    return outcome(`${c.setId}.osz`)
  })
  const first = manager.request(card(1), 'listing')
  const second = manager.request(card(2), 'roam')
  await first
  assert.deepEqual(events, [1])
  release()
  await second
  assert.deepEqual(events, [1])
})

test('#87 批事件：漫游先请求的集合，列表再点一次同一集合，来源升为列表（用户在列表里点了它，下完照列表的规矩跳转）', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const { manager, events } = batchHarness(async (c) => {
    await gate
    return outcome(`${c.setId}.osz`)
  })
  const roam = manager.request(card(5), 'roam')
  const listing = manager.request(card(5), 'listing')
  assert.equal(roam, listing)
  release()
  await listing
  assert.deepEqual(events, [5])
})

test('#87 导入时带上来源：漫游下载交给导入的是 roam；同一集合被谱面列表再点一次（升级成 listing）就按 listing 导入', async () => {
  const sources: string[] = []
  let release = (): void => {}
  const gate = new Promise<void>((r) => (release = r))
  const manager = createDownloadManager({
    download: async (c) => {
      if (c.setId === 2) await gate
      return outcome(`${c.setId}.osz`)
    },
    importFile: async (_file, source) => void sources.push(source),
    afterImport: async () => undefined,
    getPrefs: () => ({ setting: 'auto', noVideo: true }),
    notify: { progress: () => undefined, dismiss: () => undefined, cancelled: () => undefined, error: () => undefined },
  })
  await manager.request(card(1), 'roam')
  const pending = manager.request(card(2), 'roam')
  void manager.request(card(2), 'listing')
  release()
  await pending
  assert.deepEqual(sources, ['roam', 'listing'])
})

test('#87 漫游来源的下载一律优先无视频版（决策 1），不看玩家的「无视频」偏好；谱面列表照偏好', async () => {
  const seen: { setId: number; noVideo: boolean }[] = []
  const manager = createDownloadManager({
    download: async (c, o) => {
      seen.push({ setId: c.setId, noVideo: o.noVideo })
      return outcome(`${c.setId}.osz`)
    },
    importFile: async () => undefined,
    afterImport: async () => undefined,
    getPrefs: () => ({ setting: 'auto', noVideo: false }),
    notify: { progress: () => undefined, dismiss: () => undefined, cancelled: () => undefined, error: () => undefined },
  })
  await manager.request(card(1), 'roam')
  await manager.request(card(2), 'listing')
  assert.deepEqual(seen, [
    { setId: 1, noVideo: true },
    { setId: 2, noVideo: false },
  ])
})

test('#87 cancelSource：取消这个来源的全部下载（在跑的与排队的），别的来源与被列表升级过的不动', async () => {
  const { manager, log } = harness(async (c, o) => {
    await new Promise<void>((_res, rej) => o.signal!.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError'))))
    return outcome(`${c.setId}.osz`)
  })
  const running = manager.request(card(1), 'roam')
  const queuedRoam = manager.request(card(2), 'roam')
  void manager.request(card(3), 'listing')
  void manager.request(card(4), 'roam')
  void manager.request(card(4), 'listing') // 列表里又点了一次：升为列表来源
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(manager.sourceOf(1), 'roam')
  assert.equal(manager.sourceOf(4), 'listing')
  manager.cancelSource('roam')
  await running
  await queuedRoam
  assert.equal(manager.viewOf(1), null)
  assert.equal(manager.viewOf(2), null)
  assert.notEqual(manager.viewOf(3), null, '列表的下载照常排着')
  assert.notEqual(manager.viewOf(4), null, '升级成列表的不取消')
  assert.equal(manager.sourceOf(1), null)
  assert.ok(!log.some((l) => l.startsWith('import:1') || l.startsWith('import:2')))
  manager.cancel(3)
  manager.cancel(4)
})

test('#87 quiet（漫游台的后台预下载）：不出进度卡与失败通知；同一集合之后有不带 quiet 的请求就转回出卡', async () => {
  let fail = true
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const { manager, log } = harness(async (c) => {
    if (c.setId === 1 && fail) throw new Error('down')
    await gate
    return outcome(`${c.setId}.osz`)
  })
  await manager.request(card(1), 'roam', { quiet: true })
  assert.equal(manager.viewOf(1)?.phase, 'failed', '状态照常给漫游台')
  assert.ok(!log.some((l) => l.startsWith('progress:') || l.startsWith('error:')), log.join(' | '))
  fail = false
  const p = manager.request(card(2), 'roam', { quiet: true })
  await new Promise((r) => setTimeout(r, 5))
  assert.ok(!log.some((l) => l.startsWith('progress:download-2')))
  void manager.request(card(2), 'roam') // 玩家按了开始游玩
  assert.ok(log.some((l) => l.startsWith('progress:download-2')), '转回出卡时立刻补出进度卡')
  release()
  await p
})

// ---- #199 自动重试：只对瞬时失败（网络错、5xx、超时）按 2 s、5 s、10 s 退避，最多三轮，每一轮走一遍镜像链 ----

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const allFailed = (...failures: MirrorError[]): AllMirrorsFailedError => new AllMirrorsFailedError(failures)
const transient = (): AllMirrorsFailedError => allFailed(new MirrorError('mino', 'network', 'x'), new MirrorError('osudirect', 'http', 'y', 503))
const RETRY = { delaysMs: [2000, 5000, 10000] } as const

/** 假时钟下跑一个用例：只换 `setTimeout`（`setImmediate` 留着给 `flush` 用）。 */
async function withFakeClock(body: () => Promise<void>): Promise<void> {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    await body()
  } finally {
    mock.timers.reset()
  }
}

test('重试：瞬时失败后成功。退避 2 s、5 s，期间是下载中且带「第几轮 / 共几轮」，不弹错误，成功后走导入', async () => {
  await withFakeClock(async () => {
    let calls = 0
    const { manager, log, views } = harness(async (c) => {
      calls++
      if (calls < 3) throw transient()
      return outcome(`${c.setId}.osz`)
    }, RETRY)
    const done = manager.request(card(10), 'listing')
    await flush()
    assert.equal(calls, 1)
    const waiting = manager.viewOf(10)!
    assert.equal(waiting.phase, 'downloading', '复用现有的状态类型，不新增 phase')
    assert.deepEqual(waiting.retry, { attempt: 1, of: 3, delayMs: 2000 })
    assert.equal(waiting.progress, null)
    assert.match(waiting.summary ?? '', /Retrying/)
    assert.match(waiting.summary ?? '', /1\/3/)
    mock.timers.tick(1999)
    await flush()
    assert.equal(calls, 1, '没到 2 s 不重试')
    mock.timers.tick(1)
    await flush()
    assert.equal(calls, 2)
    assert.deepEqual(manager.viewOf(10)!.retry, { attempt: 2, of: 3, delayMs: 5000 })
    mock.timers.tick(5000)
    await done
    assert.equal(calls, 3)
    assert.ok(log.includes('import:10.osz'))
    assert.ok(!log.some((l) => l.startsWith('error:')), log.join(' | '))
    assert.ok(views[10]!.every((v) => v === null || v.phase !== 'failed'))
    assert.equal(manager.viewOf(10), null)
    // 新一轮开始的那一刻，重试标记要清掉（卡片不能一直写着「重试中」）。
    assert.ok(views[10]!.some((v) => v !== null && v.phase === 'downloading' && v.retry === undefined && v.message === null))
  })
})

test('重试：三轮都失败后才进失败态并弹一次错误；总共 4 次调用（首次 + 三轮），退避依次 2 s、5 s、10 s', async () => {
  await withFakeClock(async () => {
    let calls = 0
    const { manager, log } = harness(async () => {
      calls++
      throw transient()
    }, RETRY)
    const done = manager.request(card(11), 'listing')
    for (const wait of [2000, 5000, 10000]) {
      await flush()
      assert.equal(manager.viewOf(11)!.retry?.delayMs, wait)
      assert.equal(manager.viewOf(11)!.phase, 'downloading')
      mock.timers.tick(wait)
    }
    await done
    assert.equal(calls, 4)
    const view = manager.viewOf(11)!
    assert.equal(view.phase, 'failed')
    assert.equal(view.retry, undefined)
    assert.equal(log.filter((l) => l.startsWith('error:')).length, 1)
  })
})

test('重试：404、4xx、解析失败不重试，一轮就失败', async () => {
  for (const failures of [
    [new MirrorError('mino', 'http', 'a', 404), new MirrorError('osudirect', 'http', 'b', 404)],
    [new MirrorError('mino', 'http', 'a', 403), new MirrorError('osudirect', 'http', 'b', 429)],
    [new MirrorError('mino', 'parse', 'a'), new MirrorError('osudirect', 'parse', 'b')],
  ]) {
    await withFakeClock(async () => {
      let calls = 0
      const { manager, log } = harness(async () => {
        calls++
        throw allFailed(...failures)
      }, RETRY)
      await manager.request(card(12), 'listing')
      assert.equal(calls, 1, failures.map((f) => `${f.kind}/${f.status}`).join(','))
      assert.equal(manager.viewOf(12)!.phase, 'failed')
      assert.equal(log.filter((l) => l.startsWith('error:')).length, 1)
    })
  }
})

test('重试：镜像链里只要有一家是瞬时失败（超时）就重试，另一家的 404 不代表这个集合不存在', async () => {
  await withFakeClock(async () => {
    let calls = 0
    const { manager } = harness(async (c) => {
      calls++
      if (calls === 1) throw allFailed(new MirrorError('mino', 'http', 'a', 404), new MirrorError('osudirect', 'timeout', 'b'))
      return outcome(`${c.setId}.osz`)
    }, RETRY)
    const done = manager.request(card(13), 'listing')
    await flush()
    mock.timers.tick(2000)
    await done
    assert.equal(calls, 2)
  })
})

test('重试：退避期间用户取消，等待立刻中止，不再发请求，不弹错误，回到空闲', async () => {
  await withFakeClock(async () => {
    let calls = 0
    const { manager, log } = harness(async () => {
      calls++
      throw transient()
    }, RETRY)
    const done = manager.request(card(14), 'listing')
    await flush()
    assert.equal(manager.viewOf(14)!.retry?.attempt, 1)
    manager.cancel(14)
    await done
    assert.equal(calls, 1)
    assert.equal(manager.viewOf(14), null)
    assert.ok(log.includes('cancelled:download-14'))
    assert.ok(!log.some((l) => l.startsWith('error:') || l.startsWith('import:')))
    mock.timers.tick(60_000)
    await flush()
    assert.equal(calls, 1, '取消后时间走完也不重试')
  })
})

test('重试：下载进行中用户取消（AbortSignal）不重试', async () => {
  await withFakeClock(async () => {
    let calls = 0
    const { manager, log } = harness(async (_c, o) => {
      calls++
      await new Promise<void>((_res, rej) => o.signal!.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError'))))
      throw new Error('unreachable')
    }, RETRY)
    const done = manager.request(card(15), 'listing')
    await flush()
    manager.cancel(15)
    await done
    assert.equal(calls, 1)
    assert.ok(log.includes('cancelled:download-15'))
  })
})

test('重试：重试期间不触发批事件；成功后批事件照常通知', async () => {
  await withFakeClock(async () => {
    let calls = 0
    const { manager } = harness(async (c) => {
      if (++calls === 1) throw transient()
      return outcome(`${c.setId}.osz`)
    }, RETRY)
    const batches: number[] = []
    manager.subscribeBatchImported((id) => batches.push(id))
    const done = manager.request(card(16), 'listing')
    await flush()
    assert.deepEqual(batches, [])
    mock.timers.tick(2000)
    await done
    assert.deepEqual(batches, [16])
  })
})
