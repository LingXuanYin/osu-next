/**
 * `importOszFiles` 的行为测试：去重、"新版本"替换判据、坏文件不拖垮整批、批量导入、逐文件进度。
 * 内存版 `KvStore<T>` 与 library.test.mts 是同一套约定（自己搭一个 Map 实现，不依赖真实/伪造
 * IndexedDB）。
 */
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import type { KvStore } from './kvStore.ts'
import { createLibraryStore } from './library.ts'
import type { LibraryStore, StoredBeatmapSet, StoredBeatmapSetMeta } from './library.ts'
import { importOszFiles } from './import.ts'
import type { ImportProgress } from './import.ts'
import { summarizeImport } from './importSummary.ts'

function memoryStore<T>(): KvStore<T> {
  const map = new Map<string, T>()
  return {
    get: async (key) => map.get(key),
    set: async (key, value) => {
      map.set(key, value)
    },
    del: async (key) => {
      map.delete(key)
    },
    keys: async () => [...map.keys()],
    values: async () => [...map.values()],
  }
}

function newStore() {
  return createLibraryStore(memoryStore<StoredBeatmapSet>(), memoryStore<StoredBeatmapSetMeta>())
}

const encoder = new TextEncoder()

function osuBytes(opts: { version?: string; beatmapSetId?: number; title?: string } = {}): Uint8Array {
  const version = opts.version ?? 'Normal'
  const title = opts.title ?? 'Test Track'
  return encoder.encode(
    [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.mp3',
      'Mode: 0',
      '',
      '[Metadata]',
      `Title:${title}`,
      'Artist:Test Artist',
      'Creator:Test Creator',
      `Version:${version}`,
      ...(opts.beatmapSetId !== undefined ? [`BeatmapSetID:${opts.beatmapSetId}`] : []),
      '',
      '[Difficulty]',
      'HPDrainRate:5',
      'CircleSize:4',
      'OverallDifficulty:5',
      'ApproachRate:5',
      'SliderMultiplier:1.4',
      'SliderTickRate:1',
      '',
      '[HitObjects]',
      '100,100,1000,1,0,0:0:0:0:',
      '',
    ].join('\n'),
  )
}

/** 打包用的固定修改时间。fflate 缺省取当前时刻，而 zip 的 DOS 时间只有 2 秒分辨率：同一内容在两次打包之间
 *  跨过 2 秒边界，字节就不同。取 1980–2099 之间的一个时刻（fflate 对超出范围的年份会抛错）。 */
const ZIP_MTIME = new Date(2024, 0, 1, 12, 0, 0)

function osz(entries: Record<string, Uint8Array>): ArrayBuffer {
  return zipSync(entries, { mtime: ZIP_MTIME }).buffer as ArrayBuffer
}

test('importOszFiles: 拖入一份 .osz 后谱面进库——raw 与 meta 都写入，刷新页面（重新读 store）仍在', async () => {
  const store = newStore()
  const result = await importOszFiles(store, [
    { filename: 'set.osz', data: osz({ 'diff.osu': osuBytes({ version: 'Easy' }) }) },
  ])

  assert.equal(result.outcomes.length, 1)
  assert.equal(result.outcomes[0].kind, 'imported')
  const id = (result.outcomes[0] as { id: string }).id

  // "刷新页面仍在"落在测试里就是：不复用任何内存态，只靠 store 本身还能查到。
  assert.ok(await store.raw.get(id))
  const meta = await store.meta.get(id)
  assert.ok(meta)
  assert.equal(meta!.sets.length, 1)
  assert.equal(meta!.sets[0].version, 'Easy')
})

test('importOszFiles: 完全相同内容的重复导入被跳过，不产生第二条记录', async () => {
  const store = newStore()
  const data = osz({ 'diff.osu': osuBytes({ version: 'Easy' }) })

  const first = await importOszFiles(store, [{ filename: 'set.osz', data }])
  assert.equal(first.outcomes[0].kind, 'imported')

  const second = await importOszFiles(store, [{ filename: 'set-copy.osz', data }])
  assert.equal(second.outcomes[0].kind, 'duplicate')

  assert.equal((await store.raw.keys()).length, 1)
  assert.equal((await store.meta.values()).length, 1)
})

test('importOszFiles: 同一批里把同一个 .osz 拖了两次，第二次也识别成重复（批内自去重）', async () => {
  const store = newStore()
  const data = osz({ 'diff.osu': osuBytes({ version: 'Easy' }) })

  const result = await importOszFiles(store, [
    { filename: 'set.osz', data },
    { filename: 'set.osz', data },
  ])

  assert.equal(result.outcomes[0].kind, 'imported')
  assert.equal(result.outcomes[1].kind, 'duplicate')
  assert.equal((await store.raw.keys()).length, 1)
})

test('importOszFiles: beatmapSetId 相同、内容不同 ⇒ 判定为新版本，替换旧集合', async () => {
  const store = newStore()

  const v1 = await importOszFiles(store, [
    { filename: 'set-v1.osz', data: osz({ 'diff.osu': osuBytes({ version: 'Easy', beatmapSetId: 12345 }) }) },
  ])
  assert.equal(v1.outcomes[0].kind, 'imported')
  const oldId = (v1.outcomes[0] as { id: string }).id
  // D162：替换之后旧 meta 已删，内容身份只能在替换之前读出来，随后拿它核对 outcome 报告的 `replacedContentHash`。
  const oldContentHash = (await store.meta.get(oldId))!.contentHash

  const v2 = await importOszFiles(store, [
    {
      filename: 'set-v2.osz',
      data: osz({ 'diff.osu': osuBytes({ version: 'Easy (revised)', beatmapSetId: 12345 }) }),
    },
  ])
  assert.equal(v2.outcomes[0].kind, 'replaced')
  const { id: newId, replacedId, replacedContentHash } = v2.outcomes[0] as {
    id: string
    replacedId: string
    replacedContentHash: string
  }
  assert.equal(replacedId, oldId)
  assert.equal(replacedContentHash, oldContentHash, 'outcome 要带被替换的旧集合的内容身份（选歌页据此丢弃它的解析缓存）')
  assert.notEqual(replacedContentHash, (await store.meta.get(newId))!.contentHash, '旧身份不是新集合的身份')
  // 旧集合被真正替换掉——raw/meta 都只剩新的那一份。
  assert.equal(await store.raw.get(oldId), undefined)
  assert.equal(await store.meta.get(oldId), undefined)
  const meta = await store.meta.get(newId)
  assert.equal(meta!.sets[0].version, 'Easy (revised)')
  assert.equal((await store.raw.keys()).length, 1)
})

test('importOszFiles: 替换时清空旧集合的隐藏/已游玩标记——含未变化的难度，镜像官方 ImportAsUpdate 新建全新 BeatmapInfo', async () => {
  // 核实方证伪：隐藏状态按 beatmapMd5 持久化若跨替换存活，会出现"v1=Alpha+Beta、隐藏 Beta，
  // 重导入只含未变的 Beta 的 v2"⇒ 新集合 0 可见难度、整份从列表消失却没有任何提示的反例。
  // 官方出处：`BeatmapImporter.cs` `ImportAsUpdate`（:94-116）——md5（Hash）没变的难度也是
  // "旧 BeatmapInfo 整个被移除、新建一份 updatedBeatmap，只搬运 Scores"，`Hidden`/`LastPlayed`
  // 不在被转移之列。
  const store = newStore()
  const hidden: KvStore<true> = memoryStore<true>()
  const lastPlayed: KvStore<number> = memoryStore<number>()

  const betaBytes = osuBytes({ version: 'BetaDiff', beatmapSetId: 777 })
  const v1 = await importOszFiles(store, [
    {
      filename: 'v1.osz',
      data: osz({ 'a.osu': osuBytes({ version: 'AlphaDiff', beatmapSetId: 777 }), 'b.osu': betaBytes }),
    },
  ])
  assert.equal(v1.outcomes[0].kind, 'imported')
  const set1 = (await store.meta.values())[0]!
  const betaMd5 = set1.sets.find((d) => d.difficultyFilename === 'b.osu')!.beatmapMd5
  assert.notEqual(betaMd5, '')
  // 模拟"隐藏 BetaDiff + 标记它已游玩"——不依赖 libraryFlags.ts 的函数，直接操作 store，
  // 让这条测试只锁 import.ts 自己的清空逻辑，不耦合另一个模块的实现细节。
  await hidden.set(betaMd5, true)
  await lastPlayed.set(betaMd5, 1_700_000_000_000)

  // v2：谱师把 AlphaDiff 删了，只留下字节完全不变的 BetaDiff。
  const v2 = await importOszFiles(
    store,
    [{ filename: 'v2.osz', data: osz({ 'b.osu': betaBytes }) }],
    { hiddenStore: hidden, lastPlayedStore: lastPlayed },
  )
  assert.equal(v2.outcomes[0].kind, 'replaced')

  const sets = await store.meta.values()
  assert.equal(sets.length, 1)
  // 前提：Beta 的字节没变，新集合里它的 md5 与旧的相同（这条测的就是「内容没变的难度也清标记」）。
  assert.equal(sets[0]!.sets.find((d) => d.difficultyFilename === 'b.osu')!.beatmapMd5, betaMd5)
  // 修复前：betaMd5 仍然是 hidden==true，这份难度会被 SongSelect 的 isDifficultyHidden 过滤掉，
  // 新集合 0 可见难度、整份从主列表消失。
  assert.equal(await hidden.get(betaMd5), undefined)
  assert.equal(await lastPlayed.get(betaMd5), undefined)
})

test('importOszFiles: 不传 hiddenStore/lastPlayedStore 时行为不变（向后兼容旧调用点）', async () => {
  const store = newStore()
  const v1 = await importOszFiles(store, [
    { filename: 'v1.osz', data: osz({ 'a.osu': osuBytes({ version: 'A', beatmapSetId: 555 }) }) },
  ])
  assert.equal(v1.outcomes[0].kind, 'imported')
  const v2 = await importOszFiles(store, [
    { filename: 'v2.osz', data: osz({ 'a.osu': osuBytes({ version: 'A (revised)', beatmapSetId: 555 }) }) },
  ])
  assert.equal(v2.outcomes[0].kind, 'replaced')
})

test('importOszFiles: beatmapSetId 缺失（自制/未提交谱面）时，两次导入永远是独立记录，不触发替换', async () => {
  const store = newStore()

  const first = await importOszFiles(store, [
    { filename: 'set-a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) },
  ])
  const second = await importOszFiles(store, [
    { filename: 'set-b.osz', data: osz({ 'diff.osu': osuBytes({ version: 'B' }) }) },
  ])

  assert.equal(first.outcomes[0].kind, 'imported')
  assert.equal(second.outcomes[0].kind, 'imported')
  assert.equal((await store.raw.keys()).length, 2)
})

test('importOszFiles: 批量导入里一个坏 .osz（不是合法 zip）不影响其余文件正常导入', async () => {
  const store = newStore()

  const result = await importOszFiles(store, [
    { filename: 'good-1.osz', data: osz({ 'diff.osu': osuBytes({ version: 'Good 1' }) }) },
    { filename: 'broken.osz', data: new Uint8Array([1, 2, 3, 4, 5]).buffer },
    { filename: 'good-2.osz', data: osz({ 'diff.osu': osuBytes({ version: 'Good 2' }) }) },
  ])

  assert.equal(result.outcomes.length, 3)
  assert.equal(result.outcomes[0].kind, 'imported')
  assert.equal(result.outcomes[1].kind, 'failed')
  assert.equal(result.outcomes[2].kind, 'imported')
  assert.equal((await store.raw.keys()).length, 2)
})

test('importOszFiles: 一个 .osz 里没有任何可解析难度时，标记 failed 而不是导入一条空记录', async () => {
  const store = newStore()
  const result = await importOszFiles(store, [
    { filename: 'no-diff.osz', data: osz({ 'readme.txt': encoder.encode('nothing here') }) },
  ])

  assert.equal(result.outcomes[0].kind, 'failed')
  assert.equal((await store.raw.keys()).length, 0)
})

test('importOszFiles: 条目名只差大小写的 .osz 拒绝导入（failed、不写库），同批其余文件照常导入（ppy/osu PR 38792）', async () => {
  const store = newStore()
  const result = await importOszFiles(store, [
    { filename: 'dup.osz', data: osz({ 'diff.osu': osuBytes({ version: 'Dup' }), 'audio.mp3': new Uint8Array([1]), 'Audio.MP3': new Uint8Array([2]) }) },
    { filename: 'good.osz', data: osz({ 'diff.osu': osuBytes({ version: 'Good' }), 'audio.mp3': new Uint8Array([1]) }) },
  ])
  assert.equal(result.outcomes[0].kind, 'failed')
  assert.match(String((result.outcomes[0] as { error: unknown }).error), /ignoring case/)
  assert.equal(result.outcomes[1].kind, 'imported')
  assert.equal((await store.raw.keys()).length, 1)
})

/** 把 `set` 按发生顺序记进 `events`（用来证明 onProgress 在写库之后）。 */
function logSets<T>(inner: KvStore<T>, name: string, events: string[]): KvStore<T> {
  return {
    ...inner,
    set: async (key, value) => {
      events.push(`${name}.set`)
      return inner.set(key, value)
    },
  }
}

/** 第 n 次 `set` 抛错，其余透传。 */
function failNthSet<T>(inner: KvStore<T>, n: number, error: unknown): KvStore<T> {
  let calls = 0
  return {
    ...inner,
    set: async (key, value) => {
      calls++
      if (calls === n) throw error
      return inner.set(key, value)
    },
  }
}

/** 数 `values()` 的调用次数；`beforeCall` 在第 n 次调用里执行（可以 abort、可以抛错）。 */
function spyValues<T>(inner: KvStore<T>, beforeCall?: (call: number) => void): { store: KvStore<T>; calls: () => number } {
  let calls = 0
  return {
    store: {
      ...inner,
      values: async () => {
        calls++
        beforeCall?.(calls)
        return inner.values()
      },
    },
    calls: () => calls,
  }
}

// 38h 段 A 的计数规则（notes-03 §1 第 2 行、R5）：onProgress 每个文件处理结束后恰好调一次；解析失败计入，
// 库读写失败不计。官方出处：RealmArchiveModelImporter.cs:131-140（Import 返回后才 current++，null 也计）、
// :152-155（抛错不计）。

test('importOszFiles 计数 N=1：onProgress 在写库之后调一次，completed=1（旧：开始时调用，理由见 RealmArchiveModelImporter.cs:131-140）', async () => {
  const events: string[] = []
  const base = newStore()
  const store = { raw: logSets(base.raw, 'raw', events), meta: logSets(base.meta, 'meta', events) }

  await importOszFiles(store, [{ filename: 'a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) }], {
    onProgress: (p) => events.push(`progress:${p.completed}/${p.total}`),
  })

  assert.deepEqual(events, ['raw.set', 'meta.set', 'progress:1/1'])
})

test('importOszFiles 计数 N=2：onProgress 两次，completed 依次 1、2（旧断言 index 0/1、开始时调用，改为结束后的 completed）', async () => {
  const store = newStore()
  const progress: ImportProgress[] = []

  await importOszFiles(
    store,
    [
      { filename: 'a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) },
      { filename: 'b.osz', data: osz({ 'diff.osu': osuBytes({ version: 'B' }) }) },
    ],
    { onProgress: (p) => progress.push(p) },
  )

  assert.deepEqual(
    progress.map((p) => [p.completed, p.total, p.filename]),
    [
      [1, 2, 'a.osz'],
      [2, 2, 'b.osz'],
    ],
  )
})

test('importOszFiles 计数 N=3：completed 依次 1、2、3，total 恒为 3', async () => {
  const store = newStore()
  const progress: ImportProgress[] = []

  await importOszFiles(
    store,
    [
      { filename: 'a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) },
      { filename: 'b.osz', data: osz({ 'diff.osu': osuBytes({ version: 'B' }) }) },
      { filename: 'c.osz', data: osz({ 'diff.osu': osuBytes({ version: 'C' }) }) },
    ],
    { onProgress: (p) => progress.push(p) },
  )

  assert.deepEqual(
    progress.map((p) => [p.completed, p.total]),
    [
      [1, 3],
      [2, 3],
      [3, 3],
    ],
  )
})

test('importOszFiles 计数：坏 .osz（解析失败）计入进度，completed 为 1、2、3；它的 outcome 不带 phase（官方 CreateModel 返回 null 也 current++，RealmArchiveModelImporter.cs:137）', async () => {
  const store = newStore()
  const progress: ImportProgress[] = []

  const result = await importOszFiles(
    store,
    [
      { filename: 'good-1.osz', data: osz({ 'diff.osu': osuBytes({ version: 'Good 1' }) }) },
      { filename: 'broken.osz', data: new Uint8Array([1, 2, 3, 4, 5]).buffer },
      { filename: 'good-2.osz', data: osz({ 'diff.osu': osuBytes({ version: 'Good 2' }) }) },
    ],
    { onProgress: (p) => progress.push(p) },
  )

  assert.deepEqual(progress.map((p) => p.completed), [1, 2, 3])
  assert.equal(result.outcomes[1].kind, 'failed')
  assert.equal((result.outcomes[1] as { phase?: string }).phase, undefined)
})

test('importOszFiles 计数：写库失败不计入进度（completed 为 1、1、2），它的 outcome 带 phase: store（官方 ImportModel 抛错不 current++，RealmArchiveModelImporter.cs:152-155）', async () => {
  const base = newStore()
  const quota = new DOMException('quota', 'QuotaExceededError')
  const store = { raw: failNthSet(base.raw, 2, quota), meta: base.meta }
  const progress: ImportProgress[] = []

  const result = await importOszFiles(
    store,
    [
      { filename: 'a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) },
      { filename: 'b.osz', data: osz({ 'diff.osu': osuBytes({ version: 'B' }) }) },
      { filename: 'c.osz', data: osz({ 'diff.osu': osuBytes({ version: 'C' }) }) },
    ],
    { onProgress: (p) => progress.push(p) },
  )

  assert.deepEqual(progress.map((p) => p.completed), [1, 1, 2])
  assert.equal(result.outcomes[1].kind, 'failed')
  assert.equal((result.outcomes[1] as { phase?: string }).phase, 'store')
  assert.equal((result.outcomes[1] as { error: unknown }).error, quota)
  assert.equal((await base.raw.keys()).length, 2, 'a 与 c 写进库，b 的 raw 没有写入')
})

test('importOszFiles 计数：库读取失败（重复判定的 values 抛错）同样归 store、不计进度，completed 为 0、1', async () => {
  const base = newStore()
  const readErr = new DOMException('read', 'UnknownError')
  const store = { raw: base.raw, meta: spyValues(base.meta, (call) => { if (call === 1) throw readErr }).store }
  const progress: ImportProgress[] = []

  const result = await importOszFiles(
    store,
    [
      { filename: 'a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) },
      { filename: 'b.osz', data: osz({ 'diff.osu': osuBytes({ version: 'B' }) }) },
    ],
    { onProgress: (p) => progress.push(p) },
  )

  assert.deepEqual(progress.map((p) => p.completed), [0, 1])
  assert.equal((result.outcomes[0] as { phase?: string }).phase, 'store')
})

test('importOszFiles 取消：第 2 个文件处理结束后 abort，前两个保留，第 3 个不处理（不碰库、不调 onProgress、没有 outcome），cancelled 为真', async () => {
  const base = newStore()
  const values = spyValues(base.meta)
  const store = { raw: base.raw, meta: values.store }
  const controller = new AbortController()
  const progress: ImportProgress[] = []

  const result = await importOszFiles(
    store,
    [
      { filename: 'a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) },
      { filename: 'b.osz', data: osz({ 'diff.osu': osuBytes({ version: 'B' }) }) },
      { filename: 'c.osz', data: osz({ 'diff.osu': osuBytes({ version: 'C' }) }) },
    ],
    {
      signal: controller.signal,
      onProgress: (p) => {
        progress.push(p)
        if (p.completed === 2) controller.abort()
      },
    },
  )

  assert.deepEqual(progress.map((p) => p.completed), [1, 2])
  assert.deepEqual(result.outcomes.map((o) => o.kind), ['imported', 'imported'])
  assert.equal(result.cancelled, true)
  assert.equal(result.unprocessed, 1, '第三个文件没有处理')
  assert.equal((await base.raw.keys()).length, 2, '已写进库的两份保留，不回滚')
  assert.equal(values.calls(), 2, '第三个文件没碰库：循环顶的检查挡住了它（values 只调了前两次）')
})

test('importOszFiles 取消：abort 发生在最后一个文件处理结束之后：没有文件被跳过（unprocessed 为 0），令牌已取消，cancelled 为真（原值 → 新值：原先「没有文件被跳过则为假」；官方 RealmArchiveModelImporter.cs:162 看的是令牌状态）', async () => {
  const store = newStore()
  const controller = new AbortController()

  const result = await importOszFiles(
    store,
    [
      { filename: 'a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) },
      { filename: 'b.osz', data: osz({ 'diff.osu': osuBytes({ version: 'B' }) }) },
    ],
    {
      signal: controller.signal,
      onProgress: (p) => {
        if (p.completed === 2) controller.abort()
      },
    },
  )

  assert.equal(result.outcomes.length, 2)
  assert.equal(result.cancelled, true)
  assert.equal(result.unprocessed, 0)
})

test('importOszFiles 取消：最后一个文件处理完之后才取消，零成功：cancelled 为真，unprocessed 为 0（官方 :162 令牌已取消）', async () => {
  const store = newStore()
  const controller = new AbortController()

  const result = await importOszFiles(
    store,
    [{ filename: 'broken.osz', data: new Uint8Array([1, 2, 3, 4, 5]).buffer }],
    {
      signal: controller.signal,
      onProgress: () => controller.abort(),
    },
  )

  assert.deepEqual(result.outcomes.map((o) => o.kind), ['failed'])
  assert.equal(result.cancelled, true)
  assert.equal(result.unprocessed, 0)
})

test('importOszFiles 没有取消：cancelled 为假，unprocessed 为 0', async () => {
  const store = newStore()
  const result = await importOszFiles(store, [{ filename: 'a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) }])
  assert.equal(result.cancelled, false)
  assert.equal(result.unprocessed, 0)
})

test('结束形态（经 summarizeImport）：最后一个文件处理完之后才取消、零成功 → 取消态（官方 RealmArchiveModelImporter.cs:162-165，文案不改）', async () => {
  const store = newStore()
  const controller = new AbortController()
  const result = await importOszFiles(
    store,
    [{ filename: 'broken.osz', data: new Uint8Array([1, 2, 3, 4, 5]).buffer }],
    { signal: controller.signal, onProgress: () => controller.abort() },
  )

  const summary = summarizeImport({ result, total: 1, readFailed: 0 })
  assert.equal(summary.state, 'cancelled')
  assert.equal(summary.someUnprocessed, false)
})

test('结束形态（经 summarizeImport）：同样时序、有成功且全部成功 → 完成态，文案用原完成文案（someUnprocessed 为假；官方 :176-179）', async () => {
  const store = newStore()
  const controller = new AbortController()
  const result = await importOszFiles(
    store,
    [{ filename: 'a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) }],
    { signal: controller.signal, onProgress: () => controller.abort() },
  )

  const summary = summarizeImport({ result, total: 1, readFailed: 0 })
  assert.equal(summary.state, 'done')
  assert.equal(summary.someUnprocessed, false)
})

test('importOszFiles 取消：写库之前查到 abort，这一份不写（raw 为空、没有 outcome、不调 onProgress），cancelled 为真', async () => {
  const base = newStore()
  const controller = new AbortController()
  // abort 发生在第 1 个文件的库读取期间：写入之前的第二处检查挡住它。
  const values = spyValues(base.meta, () => controller.abort())
  const store = { raw: base.raw, meta: values.store }
  const progress: ImportProgress[] = []

  const result = await importOszFiles(
    store,
    [{ filename: 'a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) }],
    { signal: controller.signal, onProgress: (p) => progress.push(p) },
  )

  assert.deepEqual(result.outcomes, [])
  assert.equal(result.cancelled, true)
  assert.equal(result.unprocessed, 1)
  assert.equal((await base.raw.keys()).length, 0)
  assert.deepEqual(progress, [])
})

test('importOszFiles 取消：进入时已经 abort，一个文件都不处理', async () => {
  const base = newStore()
  const controller = new AbortController()
  controller.abort()

  const result = await importOszFiles(
    { raw: base.raw, meta: base.meta },
    [{ filename: 'a.osz', data: osz({ 'diff.osu': osuBytes({ version: 'A' }) }) }],
    { signal: controller.signal },
  )

  assert.deepEqual(result.outcomes, [])
  assert.equal(result.cancelled, true)
  assert.equal(result.unprocessed, 1)
  assert.equal((await base.raw.keys()).length, 0)
})

// ---------------------------------------------------------------------------------------------
// 替换的写入顺序（10b 裁定 5、6）：先写新的、再删旧的；新 meta 写失败时回滚刚写的新 raw。
// 注入方式：包一层 KvStore，指定的写/删失败，其余透传给内存底层。
// ---------------------------------------------------------------------------------------------

/** 包一层：`set`/`del` 按指定抛出，其余透传。 */
function withFaults<T>(inner: KvStore<T>, faults: { set?: unknown; del?: unknown }): KvStore<T> {
  return {
    get: inner.get,
    set: async (key, value) => {
      if (faults.set !== undefined) throw faults.set
      return inner.set(key, value)
    },
    del: async (key) => {
      if (faults.del !== undefined) throw faults.del
      return inner.del(key)
    },
    keys: inner.keys,
    values: inner.values,
  }
}

/** 库的全部内容去掉 id 之后的快照（逐项可比）。id 每次导入都是新生成的，只比内容。 */
async function normalizedLibrary(store: LibraryStore) {
  const raws = (await store.raw.values()).map((r) => ({
    filename: r.filename,
    addedAt: r.addedAt,
    bytes: Array.from(new Uint8Array(r.data)).join(','),
  }))
  const metas = (await store.meta.values()).map((m) => ({
    filename: m.filename,
    addedAt: m.addedAt,
    contentHash: m.contentHash,
    sets: m.sets,
  }))
  return { raws, metas }
}

const FIXED_NOW = () => 1_700_000_000_000

/** 先导入 v1，返回 [库, 旧集合的 id, 旧集合的第一个 md5]。 */
async function libraryWithV1() {
  const raw = memoryStore<StoredBeatmapSet>()
  const meta = memoryStore<StoredBeatmapSetMeta>()
  const store = createLibraryStore(raw, meta)
  const v1 = await importOszFiles(
    store,
    [{ filename: 'set.osz', data: osz({ 'diff.osu': osuBytes({ version: 'Easy', beatmapSetId: 12345 }) }) }],
    { now: FIXED_NOW },
  )
  assert.equal(v1.outcomes[0].kind, 'imported')
  const oldId = (v1.outcomes[0] as { id: string }).id
  const oldMd5 = (await meta.get(oldId))!.sets[0].beatmapMd5
  return { raw, meta, store, oldId, oldMd5 }
}

function v2Bytes(): ArrayBuffer {
  return osz({ 'diff.osu': osuBytes({ version: 'Easy (revised)', beatmapSetId: 12345 }) })
}

test('importOszFiles 替换：新 raw 写失败 → 旧 raw、旧 meta、旧标记都还在（故事 536）', async () => {
  const { raw, meta, oldId, oldMd5 } = await libraryWithV1()
  const hidden = memoryStore<true>()
  const lastPlayed = memoryStore<number>()
  await hidden.set(oldMd5, true)
  await lastPlayed.set(oldMd5, 1_700_000_000_000)

  const quota = new DOMException('quota', 'QuotaExceededError')
  const failing = createLibraryStore(withFaults(raw, { set: quota }), meta)
  const result = await importOszFiles(failing, [{ filename: 'set.osz', data: v2Bytes() }], {
    now: FIXED_NOW,
    hiddenStore: hidden,
    lastPlayedStore: lastPlayed,
  })

  assert.equal(result.outcomes[0].kind, 'failed')
  assert.equal((result.outcomes[0] as { error: unknown }).error, quota, '失败的 outcome 带着原始错误对象')
  assert.ok(await raw.get(oldId), '旧 raw 还在')
  assert.ok(await meta.get(oldId), '旧 meta 还在')
  assert.equal(await hidden.get(oldMd5), true, '旧的隐藏标记还在')
  assert.equal(await lastPlayed.get(oldMd5), 1_700_000_000_000, '旧的已游玩标记还在')
  assert.equal((await raw.keys()).length, 1)
  assert.equal((await meta.keys()).length, 1)
})

test('importOszFiles 替换：新 meta 写失败 → 刚写的新 raw 被回滚删掉，旧的都还在', async () => {
  const { raw, meta, oldId } = await libraryWithV1()
  const metaErr = new DOMException('meta', 'UnknownError')

  const failing = createLibraryStore(raw, withFaults(meta, { set: metaErr }))
  const result = await importOszFiles(failing, [{ filename: 'set.osz', data: v2Bytes() }], { now: FIXED_NOW })

  assert.equal(result.outcomes[0].kind, 'failed')
  assert.equal((result.outcomes[0] as { error: unknown }).error, metaErr, 'outcome 带的是 meta 写失败的原始错误')
  assert.deepEqual(await raw.keys(), [oldId], '只剩旧 raw：新 raw 已回滚')
  assert.deepEqual(await meta.keys(), [oldId], '只剩旧 meta')
})

test('importOszFiles 替换：meta 写失败且回滚也失败 → 只记 console.warn，照常记成失败，新 raw 留着（交给 reconcileLibrary）', async () => {
  const { raw, meta, oldId } = await libraryWithV1()
  const metaErr = new DOMException('meta', 'UnknownError')
  const rollbackErr = new DOMException('del', 'UnknownError')
  const warn = mock.method(console, 'warn', () => {})
  try {
    const failing = createLibraryStore(withFaults(raw, { del: rollbackErr }), withFaults(meta, { set: metaErr }))
    const result = await importOszFiles(failing, [{ filename: 'set.osz', data: v2Bytes() }], { now: FIXED_NOW })

    assert.equal(result.outcomes[0].kind, 'failed')
    assert.equal((result.outcomes[0] as { error: unknown }).error, metaErr)
    assert.equal(warn.mock.callCount(), 1, '回滚失败只记一行')
    assert.equal((await raw.keys()).length, 2, '旧 raw + 回滚没删掉的新 raw')
    assert.ok(await raw.get(oldId))
  } finally {
    mock.restoreAll()
  }
})

test('importOszFiles 替换成功：终态与"只导入新版本"的终态逐项相同（id 之外），旧标记清空', async () => {
  const { raw, meta, oldMd5 } = await libraryWithV1()
  const hidden = memoryStore<true>()
  const lastPlayed = memoryStore<number>()
  await hidden.set(oldMd5, true)
  await lastPlayed.set(oldMd5, 1)

  const replaced = await importOszFiles(createLibraryStore(raw, meta), [{ filename: 'set.osz', data: v2Bytes() }], {
    now: FIXED_NOW,
    hiddenStore: hidden,
    lastPlayedStore: lastPlayed,
  })
  assert.equal(replaced.outcomes[0].kind, 'replaced')

  const fresh = createLibraryStore(memoryStore<StoredBeatmapSet>(), memoryStore<StoredBeatmapSetMeta>())
  await importOszFiles(fresh, [{ filename: 'set.osz', data: v2Bytes() }], { now: FIXED_NOW })

  assert.deepEqual(await normalizedLibrary(createLibraryStore(raw, meta)), await normalizedLibrary(fresh))
  assert.deepEqual(await hidden.keys(), [])
  assert.deepEqual(await lastPlayed.keys(), [])
})
