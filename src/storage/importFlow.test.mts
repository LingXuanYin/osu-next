// 34c 段 B：导入流程模块（`src/storage/importFlow.ts`）的单测。接缝是它的公开函数：
//   importPickedFiles / importDroppedFiles / importDirectory / subscribe；真的 importOszFiles、真的通知队列，
//   只有「游玩状态」与「文件的字节」是注入的（假的状态源、假的文件对象）。
// 票面「第一阶段审查」裁定 1（非目标文件静默）、2（目录范围）、5（多个 .osk 全部进库、导入后照官方不切换）、
// 6（游玩中排队）、8（.olz 收）、9（一条流程、一次只读一份字节）。段 C：皮肤的导入本体（`importSkin`）与「点通知才切」是注入的假端口。

import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import type { KvStore } from './kvStore.ts'
import { createLibraryStore } from './library.ts'
import type { StoredBeatmapSet, StoredBeatmapSetMeta } from './library.ts'
import { createImportGate, type ImportGateSource } from './importGate.ts'
import { createImportFlow, hasOngoingImportCard, type ImportRunReport, type ImportSourceFile } from './importFlow.ts'
import type { LocalUserPlayingState } from '../screens/localPlayingState.ts'
import { activate, completeProgress, endCancelledProgress, getAll, pushError, pushProgress, requestClose, resetNotificationsForTest, subscribe as subscribeNotifications } from '../shell/notifications.ts'

afterEach(() => resetNotificationsForTest())

test('335：还有导入没完成（进度卡还在进行中，含因游玩暂停）才算有导入；完成、取消，或者不是导入的卡都不算', () => {
  assert.equal(hasOngoingImportCard(getAll()), false)
  pushProgress('import-test-1', '导入中…', { current: 0, total: 2 })
  assert.equal(hasOngoingImportCard(getAll()), true)
  pushProgress('import-test-2', '谱面导入因游玩暂停…')
  completeProgress('import-test-1', '导入完成')
  assert.equal(hasOngoingImportCard(getAll()), true, '第二批还在排队，仍算有导入')
  endCancelledProgress('import-test-2')
  assert.equal(hasOngoingImportCard(getAll()), false)
  pushError('别的错误')
  assert.equal(hasOngoingImportCard(getAll()), false, '不是导入的通知不算')
})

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

const encoder = new TextEncoder()

function osuBytes(version: string): Uint8Array {
  return encoder.encode(
    [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.mp3',
      'Mode: 0',
      '',
      '[Metadata]',
      'Title:Test Track',
      'Artist:Test Artist',
      'Creator:Test Creator',
      `Version:${version}`,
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

function oszBytes(version: string): Uint8Array {
  return zipSync({ [`${version}.osu`]: osuBytes(version) })
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

/** 读取计数：`arrayBuffer()` 进入时 +1、读完 -1，记下同一时刻最多有几份在读。 */
function readMeter() {
  const meter = { active: 0, max: 0, reads: [] as string[] }
  return meter
}
type Meter = ReturnType<typeof readMeter>

function fakeFile(name: string, bytes: Uint8Array | Error, meter?: Meter, relativePath = ''): ImportSourceFile {
  return {
    name,
    webkitRelativePath: relativePath,
    arrayBuffer: async () => {
      if (meter) {
        meter.active++
        meter.max = Math.max(meter.max, meter.active)
        meter.reads.push(relativePath || name)
      }
      try {
        await new Promise<void>((resolve) => setImmediate(resolve)) // 让并发读有机会重叠
        if (bytes instanceof Error) throw bytes
        return toArrayBuffer(bytes)
      } finally {
        if (meter) meter.active--
      }
    },
  }
}

function dirFile(path: string, bytes: Uint8Array | Error, meter?: Meter): ImportSourceFile {
  return fakeFile(path.slice(path.lastIndexOf('/') + 1), bytes, meter, path)
}

interface FakeSource {
  readonly source: ImportGateSource
  set(next: LocalUserPlayingState): void
}

function fakeSource(initial: LocalUserPlayingState): FakeSource {
  let state = initial
  const subscribers = new Set<(s: LocalUserPlayingState) => void>()
  return {
    source: {
      get: () => state,
      subscribe: (cb) => {
        subscribers.add(cb)
        return () => {
          subscribers.delete(cb)
        }
      },
    },
    set(next) {
      state = next
      for (const cb of [...subscribers]) cb(next)
    },
  }
}

/** 假的皮肤端口：内容是 'bad' 的算无效皮肤包，其余按文件名去掉扩展名当名字、`名字 (tester)` 当显示名（48x，官方 SkinInfo.ToString）、
 *  `id-名字` 当 id。记下导入与「切换到这一套」的调用。 */
function fakeSkins() {
  const calls = { imports: [] as string[], presented: [] as string[] }
  return {
    calls,
    port: {
      importSkin: async (fileName: string, bytes: Uint8Array<ArrayBuffer>) => {
        calls.imports.push(fileName)
        if (new TextDecoder().decode(bytes) === 'bad') return { ok: false as const, error: '不是有效的皮肤包' }
        const name = fileName.slice(0, fileName.lastIndexOf('.'))
        return { ok: true as const, name, displayName: `${name} (tester)`, id: `id-${name}` }
      },
      presentSkin: (id: string) => {
        calls.presented.push(id)
      },
    },
  }
}

function setup(initial: LocalUserPlayingState = 'notPlaying') {
  const store = createLibraryStore(memoryStore<StoredBeatmapSet>(), memoryStore<StoredBeatmapSetMeta>())
  const playing = fakeSource(initial)
  const skins = fakeSkins()
  const flow = createImportFlow({ store, gate: createImportGate(playing.source), skins: skins.port })
  const reports: ImportRunReport[] = []
  flow.subscribe((report) => {
    reports.push(report)
  })
  return { store, playing, flow, reports, skins: skins.calls }
}

function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

const messages = () => getAll().map((n) => n.message)

// ---- 选歌页的文件输入 ----

test('importPickedFiles：选中的文件全部进库，进度卡走到完成，订阅者收到 outcomes', async () => {
  const { store, flow, reports } = setup()
  await flow.importPickedFiles([fakeFile('a.osz', oszBytes('A')), fakeFile('b.osz', oszBytes('B'))])

  assert.equal((await store.meta.values()).length, 2)
  assert.equal(reports.length, 1)
  assert.deepEqual(
    reports[0].outcomes.map((o) => o.kind),
    ['imported', 'imported'],
  )
  assert.equal(reports[0].importError, null)
  const cards = getAll()
  assert.equal(cards.length, 1)
  assert.equal(cards[0].kind, 'progress')
  assert.equal(cards[0].done, true)
  // 118 E-16：多于一个时写个数，末尾提示可点（官方 `RealmArchiveModelImporter.cs:176-183`「Imported {n} beatmaps! Click to view.」）。
  assert.equal(cards[0].message, '导入完成：2 个谱面集，点击查看')
})

test('118 E-16：只导入一个谱面集时写它的名字「艺术家 - 标题 (谱师)」，末尾提示可点（官方 :178-183 GetDisplayString → BeatmapMetadataInfoExtensions.cs:57-65）', async () => {
  const { flow } = setup()
  await flow.importPickedFiles([fakeFile('a.osz', oszBytes('A'))])
  assert.equal(getAll()[0].message, '导入完成：Test Artist - Test Track (Test Creator)，点击查看')
})

test('118 E-16：进行中的文案照官方形状——还没有一个完成时「准备中」，之后「已完成 k/N」（官方 :116「import is initialising...」、:139「Imported {current} of {total} beatmaps」）', async () => {
  const { flow } = setup()
  const seen: string[] = []
  const unsub = subscribeNotifications((items) => {
    for (const n of items) if (n.kind === 'progress' && !n.done && seen[seen.length - 1] !== n.message) seen.push(n.message)
  })
  await flow.importPickedFiles([fakeFile('a.osz', oszBytes('A')), fakeFile('b.osz', oszBytes('B'))])
  unsub()
  assert.deepEqual(seen, ['正在导入谱面：准备中…', '正在导入谱面：已完成 1/2', '正在导入谱面：已完成 2/2'])
})

test('importPickedFiles：选中的文件不分扩展名全部交给导入本体（文件输入的 accept 只是对话框的过滤）', async () => {
  const { store, flow, reports } = setup()
  await flow.importPickedFiles([fakeFile('weird.bin', oszBytes('W'))])
  assert.equal((await store.meta.values()).length, 1)
  assert.equal(reports[0].outcomes[0].kind, 'imported')
})

test('importPickedFiles：一次只读一份字节——同一时刻在读的文件数最多 1，且按给定顺序读', async () => {
  const { flow } = setup()
  const meter = readMeter()
  await flow.importPickedFiles([
    fakeFile('a.osz', oszBytes('A'), meter),
    fakeFile('b.osz', oszBytes('B'), meter),
    fakeFile('c.osz', oszBytes('C'), meter),
  ])
  assert.equal(meter.max, 1)
  assert.deepEqual(meter.reads, ['a.osz', 'b.osz', 'c.osz'])
})

test('importPickedFiles：坏文件只让它自己失败，其余照常完成；失败数写进错误通知、完成文案与 report', async () => {
  const { store, flow, reports } = setup()
  await flow.importPickedFiles([
    fakeFile('a.osz', oszBytes('A')),
    fakeFile('broken.osz', encoder.encode('this is not a zip')),
    fakeFile('c.osz', oszBytes('C')),
  ])
  assert.equal((await store.meta.values()).length, 2)
  assert.deepEqual(
    reports[0].outcomes.map((o) => o.kind),
    ['imported', 'failed', 'imported'],
  )
  const failMessage = '1 个文件导入失败（无法读取、不是合法的 .osz，或没有可解析的难度）'
  assert.equal(reports[0].importError, failMessage)
  assert.ok(messages().includes(failMessage), '错误通知')
  assert.ok(messages().includes('导入完成，1 个失败，点击查看'), '完成文案')
})

test('importPickedFiles：读文件失败的算进失败数，不进导入本体，其余照常', async () => {
  const { store, flow, reports } = setup()
  await flow.importPickedFiles([fakeFile('gone.osz', new Error('NotReadableError')), fakeFile('ok.osz', oszBytes('OK'))])
  assert.equal((await store.meta.values()).length, 1)
  assert.equal(reports[0].outcomes.length, 1)
  assert.equal(reports[0].importError, '1 个文件导入失败（无法读取、不是合法的 .osz，或没有可解析的难度）')
})

test('importPickedFiles：全部失败时进度卡以取消态外观结束，文案「导入失败」', async () => {
  const { flow } = setup()
  await flow.importPickedFiles([fakeFile('broken.osz', encoder.encode('nope'))])
  const card = getAll().find((n) => n.kind === 'progress')
  assert.ok(card)
  assert.equal(card!.message, '导入失败')
  assert.equal(card!.cancelled, true)
})

test('importPickedFiles：重复内容报 duplicate，替换所需的订阅者反应由 outcomes 带出，并发一条「已跳过」提示', async () => {
  const { flow, reports } = setup()
  await flow.importPickedFiles([fakeFile('a.osz', oszBytes('A'))])
  await flow.importPickedFiles([fakeFile('a-again.osz', oszBytes('A'))])
  assert.equal(reports[1].outcomes[0].kind, 'duplicate')
  assert.ok(messages().includes('a-again.osz：内容与库里已有的谱面完全相同，已跳过，成绩不受影响。'))
})

test('subscribe：退订后不再收到；订阅者的异步反应被等到，才算这次导入结束', async () => {
  const { flow, store } = setup()
  let finished = false
  const unsubscribed: ImportRunReport[] = []
  flow.subscribe(async () => {
    await settle()
    finished = true
  })
  const off = flow.subscribe((r) => {
    unsubscribed.push(r)
  })
  off()
  await flow.importPickedFiles([fakeFile('a.osz', oszBytes('A'))])
  assert.equal(finished, true)
  assert.equal(unsubscribed.length, 0)
  assert.equal((await store.meta.values()).length, 1)
})

// ---- 窗口拖放 ----

test('importDroppedFiles：.osz 与 .olz（不分大小写）进库', async () => {
  const { store, flow } = setup()
  await flow.importDroppedFiles([fakeFile('a.OSZ', oszBytes('A')), fakeFile('b.olz', oszBytes('B'))])
  assert.equal((await store.meta.values()).length, 2)
})

test('importDroppedFiles：非目标文件静默（裁定 1）——没有通知、没有导入、订阅者也不被惊动', async () => {
  const { store, flow, reports, skins } = setup()
  await flow.importDroppedFiles([
    fakeFile('notes.txt', encoder.encode('hi')),
    fakeFile('replay.osr', encoder.encode('osr')),
    fakeFile('folder-without-extension', new Error('is a directory')),
  ])
  assert.equal(getAll().length, 0)
  assert.equal(reports.length, 0)
  assert.equal((await store.meta.values()).length, 0)
  assert.deepEqual(skins.imports, [])
})

test('importDroppedFiles：混着拖，只有目标文件进批次，进度的分母只数它们', async () => {
  const { store, flow } = setup()
  const meter = readMeter()
  await flow.importDroppedFiles([
    fakeFile('notes.txt', encoder.encode('hi'), meter),
    fakeFile('a.osz', oszBytes('A'), meter),
    fakeFile('tool.exe', encoder.encode('exe'), meter),
  ])
  assert.deepEqual(meter.reads, ['a.osz'], '非目标文件的字节一个都没读')
  assert.equal((await store.meta.values()).length, 1)
  const card = getAll()[0]
  assert.equal(card.message, '导入完成：Test Artist - Test Track (Test Creator)，点击查看')
})

// ---- 窗口拖放：皮肤（段 C） ----

test('importDroppedFiles：.osk（不分大小写）走皮肤端口，一次只读一份、按给定顺序；不碰谱面库，不惊动谱面订阅者', async () => {
  const { store, flow, reports, skins } = setup()
  const meter = readMeter()
  await flow.importDroppedFiles([
    fakeFile('Alpha.osk', encoder.encode('a'), meter),
    fakeFile('Beta.OSK', encoder.encode('b'), meter),
    fakeFile('Gamma.OSK', encoder.encode('c'), meter),
  ])
  assert.deepEqual(skins.imports, ['Alpha.osk', 'Beta.OSK', 'Gamma.OSK'], '多个 .osk 全部进库（裁定 5）')
  assert.equal(meter.max, 1)
  assert.deepEqual(meter.reads, ['Alpha.osk', 'Beta.OSK', 'Gamma.OSK'])
  assert.equal((await store.meta.values()).length, 0)
  assert.equal(reports.length, 0, '谱面订阅者（选歌页刷新列表）不必为皮肤醒来；设置页的列表订阅皮肤库自己的 onLibraryChanged')
})

test('importDroppedFiles：导入完成后不切换；点完成通知才切到成功导入的第一个（官方 RealmArchiveModelImporter.cs:181-189、OsuGame.cs:1069 items.First）', async () => {
  const { flow, skins } = setup()
  await flow.importDroppedFiles([fakeFile('Alpha.osk', encoder.encode('a')), fakeFile('Beta.osk', encoder.encode('b'))])
  assert.deepEqual(skins.presented, [], '导入只进库，不动当前皮肤')
  const card = getAll().find((n) => n.kind === 'progress')!
  assert.equal(card.done, true)
  assert.equal(card.message, '已导入 2 个皮肤，点击使用「Alpha」')
  activate(card.id)
  assert.deepEqual(skins.presented, ['id-Alpha'], '点通知才切；一次拖多个：切第一个，不是最后一个')
})

test('importDroppedFiles：第一个失败时，点通知切到成功导入的第一个（不是文件顺序里的第一个）', async () => {
  const { flow, skins } = setup()
  await flow.importDroppedFiles([
    fakeFile('broken.osk', encoder.encode('bad')),
    fakeFile('Beta.osk', encoder.encode('b')),
    fakeFile('Gamma.osk', encoder.encode('c')),
  ])
  assert.deepEqual(skins.presented, [])
  activate(getAll().find((n) => n.kind === 'progress')!.id)
  assert.deepEqual(skins.presented, ['id-Beta'])
})

test('importDroppedFiles：只有一个皮肤时导入完就切到它（#170，有意偏离官方：官方点通知才切），通知写这一个的显示名「名字 (作者)」并说明已在用（48x；官方 RealmArchiveModelImporter.cs:179 GetDisplayString → SkinInfo.ToString）', async () => {
  const { flow, skins } = setup()
  await flow.importDroppedFiles([fakeFile('Solo.osk', encoder.encode('s'))])
  assert.deepEqual(skins.presented, ['id-Solo'], '单个皮肤导入完立即切换，不等点通知')
  assert.equal(getAll()[0].message, '已导入皮肤「Solo (tester)」，已切换为当前皮肤')
  activate(getAll()[0].id)
  assert.deepEqual(skins.presented, ['id-Solo'], '通知不再带切换动作（已经切了）')
})

test('importDroppedFiles：坏皮肤包只让它自己失败（错误通知带文件名与原因），其余照常；完成文案写「已导入 k 个（共 N 个）」', async () => {
  const { flow, skins } = setup()
  await flow.importDroppedFiles([
    fakeFile('Alpha.osk', encoder.encode('a')),
    fakeFile('broken.osk', encoder.encode('bad')),
    fakeFile('Gamma.osk', encoder.encode('c')),
  ])
  assert.deepEqual(skins.imports, ['Alpha.osk', 'broken.osk', 'Gamma.osk'])
  assert.ok(messages().includes('皮肤加载失败（broken.osk）：不是有效的皮肤包'))
  assert.ok(messages().includes('已导入 2 个（共 3 个），点击使用「Alpha」'), '没有全部导入：官方的「k of N」形状')
  assert.deepEqual(skins.presented, [], '点通知之前不切')
  activate(getAll().find((n) => n.kind === 'progress')!.id)
  assert.deepEqual(skins.presented, ['id-Alpha'])
})

test('importDroppedFiles：读文件失败也算这一个失败，其余照常', async () => {
  const { flow, skins } = setup()
  await flow.importDroppedFiles([fakeFile('gone.osk', new Error('NotReadableError')), fakeFile('Ok.osk', encoder.encode('o'))])
  assert.deepEqual(skins.imports, ['Ok.osk'], '读不出来的没进导入本体')
  assert.ok(messages().some((m) => m.startsWith('皮肤加载失败（gone.osk）')))
  assert.ok(messages().includes('已导入 1 个（共 2 个），点击使用「Ok」'))
})

test('importDroppedFiles：皮肤全部失败时进度卡以取消态外观结束，文案「导入失败」，没有切换，点它也不切换', async () => {
  const { flow, skins } = setup()
  await flow.importDroppedFiles([fakeFile('broken.osk', encoder.encode('bad'))])
  assert.deepEqual(skins.presented, [])
  const card = getAll().find((n) => n.kind === 'progress')!
  assert.equal(card.message, '导入失败')
  assert.equal(card.cancelled, true)
  activate(card.id)
  assert.deepEqual(skins.presented, [])
})

test('importDroppedFiles：只有 .zip 时什么也不发生（官方只认 .osk，SkinImporter.cs:39）', async () => { // zip-negative
  const { store, flow, skins, reports } = setup()
  await flow.importDroppedFiles([fakeFile('Zeta.zip', encoder.encode('z'))]) // zip-negative
  assert.deepEqual(skins.imports, [])
  assert.equal(getAll().length, 0)
  assert.equal(reports.length, 0)
  assert.equal((await store.meta.values()).length, 0)
})

test('importDroppedFiles：谱面和皮肤混着拖，各自一批、各一张进度卡，谱面先', async () => {
  const { store, flow, skins, reports } = setup()
  await flow.importDroppedFiles([fakeFile('Alpha.osk', encoder.encode('a')), fakeFile('a.osz', oszBytes('A')), fakeFile('b.osz', oszBytes('B'))])
  assert.equal((await store.meta.values()).length, 2)
  assert.deepEqual(skins.imports, ['Alpha.osk'])
  assert.equal(reports.length, 1)
  const cards = getAll().filter((n) => n.kind === 'progress')
  assert.deepEqual(cards.map((c) => c.message), ['导入完成：2 个谱面集，点击查看', '已导入皮肤「Alpha (tester)」，已切换为当前皮肤'])
})

test('游玩中拖入皮肤：与谱面同一个闸门（官方 OsuGame.cs:450-452 三个导入器一起暂停）——卡片写因游玩暂停，字节没读；回到不在游玩才导入', async () => {
  const { flow, playing, skins } = setup('playing')
  const meter = readMeter()
  const done = flow.importDroppedFiles([fakeFile('Alpha.osk', encoder.encode('a'), meter)])
  await settle()
  await settle()
  assert.equal(getAll().length, 1)
  assert.equal(getAll()[0].message, '皮肤导入因游玩暂停…')
  assert.equal(getAll()[0].done, false)
  assert.deepEqual(skins.imports, [])
  assert.deepEqual(skins.presented, [], '游玩期间没有导入，也没有切换')
  assert.equal(meter.reads.length, 0)

  playing.set('notPlaying')
  await done
  assert.deepEqual(skins.imports, ['Alpha.osk'])
  assert.deepEqual(skins.presented, ['id-Alpha'], '#170：单个皮肤导入完成就切（画面套用在不在游玩时由皮肤端口自己挂到离开游玩）')
  assert.equal(getAll()[0].message, '已导入皮肤「Alpha (tester)」，已切换为当前皮肤')
})

test('排队中的皮肤卡被取消：不再导入，卡片以取消态结束，保留「因游玩暂停」的文字', async () => {
  const { flow, playing, skins } = setup('playing')
  const done = flow.importDroppedFiles([fakeFile('Alpha.osk', encoder.encode('a'))])
  await settle()
  const id = getAll()[0].id
  requestClose(id)
  await done
  playing.set('notPlaying')
  await settle()
  assert.deepEqual(skins.imports, [])
  assert.deepEqual(skins.presented, [])
  const card = getAll().find((n) => n.id === id)!
  assert.equal(card.cancelled, true)
  assert.equal(card.message, '皮肤导入因游玩暂停…')
})

test('importDirectory：顶层的 .osk 当皮肤导入，.zip 被忽略；目录里只有皮肤时不说「没有找到」', async () => { // zip-negative
  const { flow, skins } = setup()
  await flow.importDirectory([
    dirFile('Pack/Alpha.osk', encoder.encode('a')),
    dirFile('Pack/Beta.zip', encoder.encode('b')), // zip-negative
    dirFile('Pack/Deep/Gamma.osk', encoder.encode('c')), // 更深层的归档不收
  ])
  assert.deepEqual(skins.imports, ['Alpha.osk'])
  assert.ok(!messages().includes('没有找到可导入的谱面'))
})

// ---- 游玩中排队 ----

test('游玩中拖入：进度卡写因游玩暂停，库里没有、字节没读；回到不在游玩才导入并走到完成', async () => {
  const { store, flow, playing, reports } = setup('playing')
  const meter = readMeter()
  const done = flow.importDroppedFiles([fakeFile('a.osz', oszBytes('A'), meter)])
  await settle()
  await settle()

  assert.equal(getAll().length, 1)
  assert.match(getAll()[0].message, /因游玩暂停/)
  assert.equal(getAll()[0].done, false)
  assert.equal((await store.meta.values()).length, 0)
  assert.equal(meter.reads.length, 0)
  assert.equal(reports.length, 0)

  playing.set('notPlaying')
  await done
  assert.equal((await store.meta.values()).length, 1)
  assert.equal(reports.length, 1)
  assert.equal(getAll()[0].message, '导入完成：Test Artist - Test Track (Test Creator)，点击查看')
})

test('break 也算在游玩（官方 OsuGame.cs:450）：break 中拖入同样排队', async () => {
  const { store, flow, playing } = setup('break')
  const done = flow.importDroppedFiles([fakeFile('a.osz', oszBytes('A'))])
  await settle()
  await settle()
  assert.equal((await store.meta.values()).length, 0)
  playing.set('notPlaying')
  await done
  assert.equal((await store.meta.values()).length, 1)
})

test('排队时进度卡被取消：不再导入，卡片以取消态结束，保留「因游玩暂停」的文字', async () => {
  const { store, flow, playing, reports } = setup('playing')
  const done = flow.importDroppedFiles([fakeFile('a.osz', oszBytes('A'))])
  await settle()
  const id = getAll()[0].id
  requestClose(id)
  await done // 取消后不必等游玩结束
  assert.equal((await store.meta.values()).length, 0)
  const card = getAll().find((n) => n.id === id)
  assert.ok(card)
  assert.equal(card!.cancelled, true)
  assert.equal(card!.done, true)
  assert.match(card!.message, /因游玩暂停/)
  playing.set('notPlaying') // 之后回到不在游玩也不会补导
  await settle()
  assert.equal((await store.meta.values()).length, 0)
  assert.equal(reports.length, 1, '取消也是一次结束，订阅者照样收到（outcomes 为空）')
  assert.equal(reports[0].outcomes.length, 0)
})

// ---- 目录导入 ----

function directory(meter?: Meter): ImportSourceFile[] {
  return [
    dirFile('Songs/top1.osz', oszBytes('Top1'), meter),
    dirFile('Songs/top2.OSZ', oszBytes('Top2'), meter),
    dirFile('Songs/broken.osz', encoder.encode('not a zip'), meter),
    dirFile('Songs/readme.txt', encoder.encode('ignored'), meter),
    dirFile('Songs/Group/deep.osz', oszBytes('Deep'), meter), // 更深层的归档不收
    dirFile('Songs/SetA/a-easy.osu', osuBytes('A-Easy'), meter),
    dirFile('Songs/SetA/a-hard.osu', osuBytes('A-Hard'), meter),
    dirFile('Songs/SetA/img/bg.png', encoder.encode('png'), meter),
    dirFile('Songs/skin.osk', encoder.encode('osk'), meter), // 顶层的皮肤包也导入（皮肤批次，见下面的用例）
  ]
}

test('importDirectory：顶层归档与集合文件夹进库，坏文件跳过其余完成，深层归档没进', async () => {
  const { store, flow, reports } = setup()
  await flow.importDirectory(directory())
  const metas = await store.meta.values()
  assert.deepEqual(metas.map((m) => m.filename).sort(), ['SetA.osz', 'top1.osz', 'top2.OSZ'])
  assert.deepEqual(metas.find((m) => m.filename === 'SetA.osz')!.sets.map((d) => d.difficultyFilename).sort(), ['a-easy.osu', 'a-hard.osu'])
  assert.deepEqual(
    reports[0].outcomes.map((o) => o.kind),
    ['failed', 'imported', 'imported', 'imported'],
    '先顶层归档（按路径排序：broken、top1、top2），再集合文件夹',
  )
  assert.equal(reports[0].importError, '1 个文件导入失败（无法读取、不是合法的 .osz，或没有可解析的难度）')
  assert.ok(messages().includes('导入完成，1 个失败，点击查看'))
})

test('importDirectory：一次只读一份——整个目录导入下来，同一时刻在读的文件数最多 1', async () => {
  const { flow } = setup()
  const meter = readMeter()
  await flow.importDirectory(directory(meter))
  assert.equal(meter.max, 1)
  assert.ok(!meter.reads.includes('Songs/Group/deep.osz'), '深层归档的字节没读')
  assert.ok(!meter.reads.includes('Songs/readme.txt'), '非目标文件的字节没读')
})

test('importDirectory：什么都没找到，给一句「没有找到可导入的谱面」，不出进度卡', async () => {
  const { flow, reports } = setup()
  await flow.importDirectory([dirFile('Empty/readme.txt', encoder.encode('x')), dirFile('Empty/Group/deep.osz', oszBytes('D'))])
  assert.deepEqual(messages(), ['没有找到可导入的谱面'])
  assert.equal(getAll()[0].kind, 'info')
  assert.equal(reports.length, 0)
})

test('importDirectory：空目录（一个文件都没有）同样是「没有找到可导入的谱面」', async () => {
  const { flow } = setup()
  await flow.importDirectory([])
  assert.deepEqual(messages(), ['没有找到可导入的谱面'])
})

test('importDirectory：游玩中同样排队，进度卡写因游玩暂停', async () => {
  const { store, flow, playing } = setup('playing')
  const done = flow.importDirectory(directory())
  await settle()
  await settle()
  assert.equal((await store.meta.values()).length, 0)
  assert.match(getAll()[0].message, /因游玩暂停/)
  playing.set('notPlaying')
  await done
  assert.equal((await store.meta.values()).length, 3)
})

test('#87 importPickedFiles 带来源：漫游下载的导入在 report 上标 origin roam（选歌页据此不跳到刚导入的集合、不切模式）；不带时是 user', async () => {
  const { flow, reports } = setup()
  await flow.importPickedFiles([fakeFile('a.osz', oszBytes('A'))], { origin: 'roam' })
  await flow.importPickedFiles([fakeFile('b.osz', oszBytes('B'))])
  assert.deepEqual(
    reports.map((r) => r.origin),
    ['roam', 'user'],
  )
})

test('importDroppedFiles quietSuccess：全部成功时收起进度卡、不出完成卡（渠道自己出通知）；有失败时照常报', async () => {
  const { store, flow, reports } = setup()
  await flow.importDroppedFiles([fakeFile('a.osz', oszBytes('A'))], { quietSuccess: true })
  assert.equal((await store.meta.values()).length, 1)
  assert.equal(reports[0].outcomes[0].kind, 'imported')
  await settle()
  assert.deepEqual(getAll(), [])
  await flow.importDroppedFiles([fakeFile('broken.osz', encoder.encode('this is not a zip'))], { quietSuccess: true })
  await settle()
  assert.ok(getAll().length > 0, 'a failed quiet import still shows its cards')
})
