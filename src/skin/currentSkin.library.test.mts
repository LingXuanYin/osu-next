/** 39l B 段：皮肤库在皮肤状态机（`createSkinStateController`）这一条接缝上的行为——多套导入皮肤各存一条、选中单独存、
 *  旧的单条记录迁移、判重、删除、改名、随机与上一个下一个、游玩中延后套用。
 *  纯函数（列表顺序、随机、循环、判重的键）在 `skinLibrary.test.mts` 里测；这里测的是它们接进状态机之后的整体行为。
 *
 *  存储全部用内存假 `KvStore`（`createIdbStore` 需要真实 `indexedDB`，node 下没有，`currentSkin.test.mts` 头注释已记这条既有约定）。
 *  判据（套用的是哪一套）读 `currentSkin.getComboColour(0)`（每套夹具的 Combo1 不同，归一化先关成 0 读原色）：渲染器取连击色就是读这个对象。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { createSkinStateController } from './currentSkin.ts'
import type { ImportSkinResult, SkinStateController, StoredImportedSkin, StoredSkinMeta } from './currentSkin.ts'
import type { KvStore } from '../storage/kvStore.ts'
import { BUILTIN_SKIN_ID, RANDOM_SKIN_ID } from './skinLibrary.ts'
import { resetSettingsStoreForTest, getSetting, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

interface MemoryKv<T> extends KvStore<T> {
  readonly map: Map<string, T>
  /** 返回 true 的写入（set）会抛错，模拟配额耗尽；del 不受影响。 */
  failSet: (key: string, value: T) => boolean
  failDel: (key: string) => boolean
}

/** `events` 是各个存储共用的一份操作记录（`set:<名>`、`del:<名>`），测顺序用。 */
function memoryKv<T>(name: string, events: string[] = []): MemoryKv<T> {
  const map = new Map<string, T>()
  const kv: MemoryKv<T> = {
    map,
    failSet: () => false,
    failDel: () => false,
    get: async (key) => map.get(key),
    set: async (key, value) => {
      if (kv.failSet(key, value)) throw new Error(`QuotaExceededError:${name}`)
      events.push(`set:${name}`)
      map.set(key, value)
    },
    del: async (key) => {
      if (kv.failDel(key)) throw new Error(`DelFailed:${name}`)
      events.push(`del:${name}`)
      map.delete(key)
    },
    keys: async () => [...map.keys()],
    values: async () => [...map.values()],
  }
  return kv
}

const enc = new TextEncoder()

/** 一份最小 .osk：skin.ini（名字、作者、Combo1）加若干文件。 */
function osk(opts: { name?: string; author?: string; combo1?: string; files?: Record<string, string> }): Uint8Array<ArrayBuffer> {
  const lines = ['[General]']
  if (opts.name !== undefined) lines.push(`Name: ${opts.name}`)
  if (opts.author !== undefined) lines.push(`Author: ${opts.author}`)
  lines.push('', '[Colours]', `Combo1: ${opts.combo1 ?? '1,2,3'}`, '')
  const entries: Record<string, Uint8Array> = { 'skin.ini': enc.encode(lines.join('\n')) }
  for (const [path, text] of Object.entries(opts.files ?? {})) entries[path] = enc.encode(text)
  return Uint8Array.from(zipSync(entries))
}

function harness(opts: { legacy?: StoredImportedSkin } = {}) {
  resetSettingsStoreForTest()
  setSetting(SETTINGS_SCHEMA.comboColourNormalisation, 0)
  const events: string[] = []
  const legacy = memoryKv<StoredImportedSkin>('legacy', events)
  if (opts.legacy) legacy.map.set('current', opts.legacy)
  const raw = memoryKv<ArrayBuffer>('raw', events)
  const meta = memoryKv<StoredSkinMeta>('meta', events)
  const controller = createSkinStateController(legacy, { raw, meta })
  return { controller, legacy, raw, meta, events }
}

/** 同一批存储再起一个新的状态机（等于刷新页面）。 */
function reboot(h: ReturnType<typeof harness>): SkinStateController {
  return createSkinStateController(h.legacy, { raw: h.raw, meta: h.meta })
}

const selected = () => getSetting(SETTINGS_SCHEMA.currentSkinId)
/** 导入结果去掉 id 再比（id 是随机生成的，各条用例另外核对它指向库里的哪一条）。 */
const noId = (r: ImportSkinResult) => (r.ok ? { ok: true, name: r.name, outcome: r.outcome } : r)
const names = (c: SkinStateController) => c.getSkinList().map((e) => e.name)
/** 导入只进库、不切换（官方：点完成通知才切）；要「当前选中的是它」做前置的用例，导入后按 id 切过去，等于玩家点了完成通知。 */
async function importThenSelect(h: ReturnType<typeof harness>, fileName: string, bytes: Uint8Array<ArrayBuffer>): Promise<ImportSkinResult> {
  const res = await h.controller.importSkin(fileName, bytes)
  if (res.ok) await h.controller.selectSkin(res.id)
  return res
}

// ---- 导入 ----

test('导入一套新皮肤：原始字节与索引各写一条、进列表', async () => {
  const h = harness()
  const bytes = osk({ name: 'Alpha', author: 'tester', combo1: '10,20,30', files: { 'hitcircle.png': 'png-bytes' } })
  const res = await h.controller.importSkin('Alpha.osk', bytes)
  assert.deepEqual(noId(res), { ok: true, name: 'Alpha', outcome: 'new' })

  assert.equal(h.raw.map.size, 1)
  assert.equal(h.meta.map.size, 1)
  const [id, meta] = [...h.meta.map.entries()][0]
  assert.equal(res.ok && res.id, id, '结果里的 id 就是库里那一条')
  assert.deepEqual(new Uint8Array(h.raw.map.get(id)!), bytes, '原始 .osk 字节原样存下')
  assert.equal(meta.id, id)
  assert.equal(meta.name, 'Alpha')
  assert.equal(meta.creator, 'tester')
  assert.match(meta.key, /^[0-9a-f]{64}$/)
  assert.deepEqual(meta.files.map((f) => f.path).sort(), ['hitcircle.png', 'skin.ini'], '每个文件一条摘要')

  assert.deepEqual(names(h.controller), ['内置默认外观', '随机皮肤', 'Alpha'])
})

test('导入的名字照官方规则：文件名与 skin.ini 的名字不同，名字后面加 [文件名]；skin.ini 没有名字就用文件名去掉 .osk', async () => {
  const h = harness()
  const a = await h.controller.importSkin('my-pack.osk', osk({ name: 'Alpha', author: 'tester' }))
  assert.deepEqual(noId(a), { ok: true, name: 'Alpha [my-pack]', outcome: 'new' })
  const b = await h.controller.importSkin('Plain Pack.osk', osk({ combo1: '4,5,6' }))
  assert.deepEqual(noId(b), { ok: true, name: 'Plain Pack', outcome: 'new' })
  assert.deepEqual(names(h.controller), ['内置默认外观', '随机皮肤', 'Alpha [my-pack]', 'Plain Pack'])
})

test('同样的 .osk 再导入一次：复用库里那条（不新增、不重写），选中不动', async () => {
  const h = harness()
  const a = osk({ name: 'Alpha', author: 'x', combo1: '10,20,30' })
  const b = osk({ name: 'Beta', author: 'x', combo1: '40,50,60' })
  await h.controller.importSkin('Alpha.osk', a)
  await importThenSelect(h, 'Beta.osk', b)
  const alphaId = [...h.meta.map.values()].find((m) => m.name === 'Alpha')!.id
  const betaId = selected()
  assert.notEqual(betaId, alphaId, '前置：现在选中的是 Beta')
  const eventsBefore = h.events.length

  const again = await h.controller.importSkin('Alpha.osk', Uint8Array.from(a))
  assert.deepEqual(noId(again), { ok: true, name: 'Alpha', outcome: 'reuse' })
  assert.equal(again.ok && again.id, alphaId, '复用：id 是库里原来那一条')
  assert.equal(h.meta.map.size, 2, '库里还是两条')
  assert.deepEqual(h.events.slice(eventsBefore), [], '复用不写、不删任何存储')
  assert.equal(selected(), betaId, '复用不切换')
  assert.deepEqual(h.controller.currentSkin.getComboColour(0), { r: 40, g: 50, b: 60 }, '套用的还是 Beta')
})

test('同名同作者同 skin.ini、只换了图的新版本：替换——写新的、选中新的、最后才删旧的（库里还是一条）', async () => {
  const h = harness()
  await importThenSelect(h, 'Alpha.osk', osk({ name: 'Alpha', author: 'x', files: { 'hitcircle.png': 'v1' } }))
  const oldId = [...h.meta.map.keys()][0]
  h.events.length = 0

  const res = await h.controller.importSkin('Alpha.osk', osk({ name: 'Alpha', author: 'x', files: { 'hitcircle.png': 'v2' } }))
  assert.deepEqual(noId(res), { ok: true, name: 'Alpha', outcome: 'replace' })
  assert.equal(h.meta.map.size, 1)
  assert.equal(h.raw.map.size, 1)
  const newId = [...h.meta.map.keys()][0]
  assert.notEqual(newId, oldId)
  assert.equal(res.ok && res.id, newId, '替换：id 是新的那一条')
  assert.equal(selected(), newId, '被替换的恰是当前选中的那一套：选中跟到新条目（不能指着被删掉的旧条目退回内置）')
  assert.equal(h.controller.getSelectedSkinId(), newId)
  assert.deepEqual(names(h.controller), ['内置默认外观', '随机皮肤', 'Alpha'])
  // 顺序：新的两条都写完之后才删旧的（先删索引、再删字节）
  assert.deepEqual(h.events, ['set:raw', 'set:meta', 'del:meta', 'del:raw'])
})

test('替换时新条目写盘失败：旧的原样保留（任何一步失败旧的保留）', async () => {
  const h = harness()
  await h.controller.importSkin('Alpha.osk', osk({ name: 'Alpha', author: 'x', files: { 'hitcircle.png': 'v1' } }))
  const oldId = [...h.meta.map.keys()][0]
  h.raw.failSet = () => true

  const res = await h.controller.importSkin('Alpha.osk', osk({ name: 'Alpha', author: 'x', files: { 'hitcircle.png': 'v2' } }))
  assert.equal(res.ok, true, '写盘失败不拦住这局先用上新皮肤')
  assert.deepEqual([...h.meta.map.keys()], [oldId], '库里仍然只有旧的那条')
  assert.equal(h.raw.map.has(oldId), true)
})

test('写盘失败（配额耗尽）：不抛出，这局照样套用并可在列表里选；库里没有残留；刷新后这套不在', async () => {
  const h = harness()
  h.raw.failSet = () => true
  const res = await importThenSelect(h, 'Alpha.osk', osk({ name: 'Alpha', author: 'x', combo1: '10,20,30' }))
  assert.deepEqual(noId(res), { ok: true, name: 'Alpha', outcome: 'new' })
  assert.equal(h.controller.getImportedSkinName(), 'Alpha')
  assert.deepEqual(h.controller.currentSkin.getComboColour(0), { r: 10, g: 20, b: 30 })
  assert.equal(h.raw.map.size, 0)
  assert.equal(h.meta.map.size, 0)

  const rebooted = reboot(h) // 设置单例留着那个 id（真实环境里由 bindPersistence 持久化）
  await rebooted.restoreCurrentSkin()
  assert.equal(rebooted.getImportedSkinName(), null, '库里没有这一条：回到内置')
})

test('导入损坏的包：返回 ok:false 与原因，库与当前皮肤都不动', async () => {
  const h = harness()
  await importThenSelect(h, 'Alpha.osk', osk({ name: 'Alpha', author: 'x' }))
  const before = selected()
  const res = await h.controller.importSkin('bad.osk', new Uint8Array([1, 2, 3, 4]))
  assert.equal(res.ok, false)
  assert.equal(h.meta.map.size, 1)
  assert.equal(selected(), before)
  assert.equal(h.controller.getImportedSkinName(), 'Alpha')
})

// ---- 导入只进库、不切换（官方：导入完成的通知被点了才切；官方 RealmArchiveModelImporter.cs:181-188、OsuGame.cs:1069、:677-688） ----

test('导入新皮肤：进库、进列表、通知库变了，选中与套用都不动；之后按 id 切过去才套用', async () => {
  const h = harness()
  await importThenSelect(h, 'Beta.osk', osk({ name: 'Beta', author: 'x', combo1: '40,50,60' }))
  const betaId = selected()
  let libraryChanges = 0
  h.controller.onLibraryChanged(() => libraryChanges++)

  const res = await h.controller.importSkin('Alpha.osk', osk({ name: 'Alpha', author: 'x', combo1: '10,20,30' }))
  assert.deepEqual(noId(res), { ok: true, name: 'Alpha', outcome: 'new' })
  assert.equal(h.meta.map.size, 2)
  assert.equal(h.raw.map.size, 2)
  assert.ok(res.ok && h.meta.map.has(res.id), '结果里的 id 是库里新写的那一条')
  assert.deepEqual(names(h.controller), ['内置默认外观', '随机皮肤', 'Alpha', 'Beta'], '列表里有它')
  assert.ok(libraryChanges > 0, '设置页的列表订阅 onLibraryChanged：不通知它就不会刷新')
  assert.equal(selected(), betaId, '选中不动')
  assert.deepEqual(h.controller.currentSkin.getComboColour(0), { r: 40, g: 50, b: 60 }, '套用的还是 Beta')

  await h.controller.selectSkin(res.ok ? res.id : '')
  assert.deepEqual(h.controller.currentSkin.getComboColour(0), { r: 10, g: 20, b: 30 }, '按 id 切过去才套用')
})

test('替换的不是当前选中的那一套：选中不动', async () => {
  const h = harness()
  await h.controller.importSkin('Alpha.osk', osk({ name: 'Alpha', author: 'x', files: { 'hitcircle.png': 'v1' } }))
  await importThenSelect(h, 'Beta.osk', osk({ name: 'Beta', author: 'x', combo1: '40,50,60' }))
  const betaId = selected()

  await h.controller.importSkin('Alpha.osk', osk({ name: 'Alpha', author: 'x', files: { 'hitcircle.png': 'v2' } }))
  assert.equal(h.meta.map.size, 2, 'Alpha 被替换，还是两条')
  assert.equal(selected(), betaId)
})

// ---- 恢复 ----

test('刷新后恢复：选中的那一套从库里读出来套用，其余不动', async () => {
  const h = harness()
  await h.controller.importSkin('Alpha.osk', osk({ name: 'Alpha', author: 'x', combo1: '10,20,30' }))
  await h.controller.importSkin('Beta.osk', osk({ name: 'Beta', author: 'x', combo1: '40,50,60' }))
  const alphaId = [...h.meta.map.values()].find((m) => m.name === 'Alpha')!.id
  await h.controller.selectSkin(alphaId)

  const rebooted = reboot(h)
  assert.equal(rebooted.getImportedSkinName(), null, '前置：新实例还没恢复')
  await rebooted.restoreCurrentSkin()
  assert.equal(rebooted.getImportedSkinName(), 'Alpha')
  assert.deepEqual(rebooted.currentSkin.getComboColour(0), { r: 10, g: 20, b: 30 })
  assert.deepEqual(names(rebooted), ['内置默认外观', '随机皮肤', 'Alpha', 'Beta'], '恢复后列表是库里全部')
  assert.equal(rebooted.getSelectedSkinId(), alphaId)
})

test('刷新后恢复：选中是 ""（从未选过）、内置、或指向库里已经没有的 id，都按内置处理，不套用任何用户皮肤', async () => {
  for (const stored of ['', BUILTIN_SKIN_ID, 'no-such-id']) {
    const h = harness()
    await h.controller.importSkin('Alpha.osk', osk({ name: 'Alpha', author: 'x' }))
    setSetting(SETTINGS_SCHEMA.currentSkinId, stored)
    const rebooted = reboot(h)
    await rebooted.restoreCurrentSkin()
    assert.equal(rebooted.getImportedSkinName(), null, `选中=${JSON.stringify(stored)}`)
    assert.equal(rebooted.getSelectedSkinId(), BUILTIN_SKIN_ID, `选中=${JSON.stringify(stored)}`)
  }
})

// ---- 迁移（票面裁定 10、A 段审查裁定 2）----

function legacyRecord(bytes: Uint8Array<ArrayBuffer>, name: string, importedAt = 123): StoredImportedSkin {
  return { data: bytes.buffer, name, importedAt }
}

test('迁移：旧的单条记录写成库里第一条（字节、名字、导入时间不丢）、设成选中并套用，最后才删旧记录', async () => {
  const bytes = osk({ name: 'Legacy Skin', author: 'old', combo1: '7,8,9', files: { 'hitcircle.png': 'png' } })
  const h = harness({ legacy: legacyRecord(bytes, 'Legacy Skin', 123) })
  await h.controller.restoreCurrentSkin()

  assert.equal(h.meta.map.size, 1)
  const meta = [...h.meta.map.values()][0]
  assert.equal(meta.name, 'Legacy Skin')
  assert.equal(meta.creator, 'old', '作者取 skin.ini 里的')
  assert.equal(meta.importedAt, 123)
  assert.deepEqual(new Uint8Array(h.raw.map.get(meta.id)!), bytes)
  assert.equal(selected(), meta.id)
  assert.equal(h.controller.getImportedSkinName(), 'Legacy Skin')
  assert.deepEqual(h.controller.currentSkin.getComboColour(0), { r: 7, g: 8, b: 9 })
  assert.equal(h.legacy.map.size, 0, '旧记录最后删掉')
  assert.deepEqual(h.events, ['set:raw', 'set:meta', 'del:legacy'], '先写字节与索引，最后才删旧记录')
})

test('迁移：skin.ini 没有作者时作者记成 Unknown', async () => {
  const h = harness({ legacy: legacyRecord(osk({ name: 'No Author' }), 'No Author') })
  await h.controller.restoreCurrentSkin()
  assert.equal([...h.meta.map.values()][0].creator, 'Unknown')
})

test('迁移幂等：删旧记录那一步失败后，下次启动不重复写库，只把旧记录清掉', async () => {
  const bytes = osk({ name: 'Legacy Skin', author: 'old' })
  const h = harness({ legacy: legacyRecord(bytes, 'Legacy Skin') })
  h.legacy.failDel = () => true
  await h.controller.restoreCurrentSkin()
  assert.equal(h.legacy.map.size, 1, '删旧记录失败：旧记录还在')
  assert.equal(h.meta.map.size, 1)
  const firstId = [...h.meta.map.keys()][0]

  h.legacy.failDel = () => false
  const rebooted = reboot(h)
  await rebooted.restoreCurrentSkin()
  assert.equal(h.meta.map.size, 1, '没有重复写')
  assert.deepEqual([...h.meta.map.keys()], [firstId])
  assert.equal(h.legacy.map.size, 0)
  assert.equal(rebooted.getImportedSkinName(), 'Legacy Skin')
})

test('迁移失败不丢：库写入失败 → 旧记录原样保留，库与选中都不动，画面是内置', async () => {
  const h = harness({ legacy: legacyRecord(osk({ name: 'Legacy Skin', author: 'old' }), 'Legacy Skin') })
  h.raw.failSet = () => true
  await h.controller.restoreCurrentSkin()
  assert.equal(h.legacy.map.size, 1)
  assert.equal(h.meta.map.size, 0)
  assert.equal(selected(), '')
  assert.equal(h.controller.getImportedSkinName(), null)
  assert.equal(h.controller.isSkinRestored(), true)
})

test('迁移失败不丢：回读核对不一致 → 补偿删掉本轮写的那一条，旧记录原样保留，选中不动', async () => {
  const h = harness({ legacy: legacyRecord(osk({ name: 'Legacy Skin', author: 'old' }), 'Legacy Skin') })
  const realGet = h.raw.get
  h.raw.get = async (key) => {
    const bytes = await realGet(key)
    return bytes && new Uint8Array(bytes.byteLength).buffer // 读回来是一包零：解不开
  }
  await h.controller.restoreCurrentSkin()
  assert.equal(h.legacy.map.size, 1)
  assert.equal(h.meta.map.size, 0, '写了一半的索引被补偿删掉')
  assert.equal(h.raw.map.size, 0, '写了一半的字节被补偿删掉')
  assert.equal(selected(), '')
})

test('迁移：旧记录的字节解不开 → 旧记录原样保留（失败不删），不写库', async () => {
  const h = harness({ legacy: { data: new Uint8Array([1, 2, 3, 4]).buffer, name: 'Broken', importedAt: 1 } })
  await h.controller.restoreCurrentSkin()
  assert.equal(h.legacy.map.size, 1)
  assert.equal(h.meta.map.size, 0)
})

test('迁移：用户已经明确选过（选中是内置）→ 迁来的那一条写进库但不覆盖他的选择；旧记录照常删', async () => {
  const h = harness({ legacy: legacyRecord(osk({ name: 'Legacy Skin', author: 'old' }), 'Legacy Skin') })
  setSetting(SETTINGS_SCHEMA.currentSkinId, BUILTIN_SKIN_ID)
  await h.controller.restoreCurrentSkin()
  assert.equal(h.meta.map.size, 1)
  assert.equal(selected(), BUILTIN_SKIN_ID)
  assert.equal(h.controller.getImportedSkinName(), null)
  assert.equal(h.legacy.map.size, 0)
})

test('迁移：恢复在等旧记录时用户导入了别的皮肤 → 迁来的那一条进库，但选中与画面仍是用户刚导入的', async () => {
  const h = harness({ legacy: legacyRecord(osk({ name: 'Legacy Skin', author: 'old', combo1: '7,8,9' }), 'Legacy Skin') })
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  const realGet = h.legacy.get
  h.legacy.get = async (key) => {
    await gate
    return realGet(key)
  }
  const restoring = h.controller.restoreCurrentSkin()
  await importThenSelect(h, 'Fresh.osk', osk({ name: 'Fresh', author: 'x', combo1: '40,50,60' }))
  const freshId = selected()
  release()
  await restoring
  assert.equal(selected(), freshId)
  assert.equal(h.controller.getImportedSkinName(), 'Fresh')
  assert.deepEqual(h.controller.currentSkin.getComboColour(0), { r: 40, g: 50, b: 60 })
  assert.deepEqual(names(h.controller), ['内置默认外观', '随机皮肤', 'Fresh', 'Legacy Skin'], '旧的那一套没丢，在列表里')
})

// ---- 切换、删除、改名 ----

/** 导入 Alpha(10,20,30)、Beta(40,50,60)，并选中 Beta，返回两者的 id。 */
async function twoSkins(h: ReturnType<typeof harness>): Promise<{ alpha: string; beta: string }> {
  await h.controller.importSkin('Alpha.osk', osk({ name: 'Alpha', author: 'x', combo1: '10,20,30' }))
  await importThenSelect(h, 'Beta.osk', osk({ name: 'Beta', author: 'x', combo1: '40,50,60' }))
  const idOf = (name: string) => [...h.meta.map.values()].find((m) => m.name === name)!.id
  return { alpha: idOf('Alpha'), beta: idOf('Beta') }
}

const combo0 = (c: SkinStateController) => c.currentSkin.getComboColour(0)

test('切换：选中改成那一套、画面套用那一套的层；选内置清掉玩家层；找不到的 id 当内置', async () => {
  const h = harness()
  const { alpha, beta } = await twoSkins(h)
  await h.controller.selectSkin(alpha)
  assert.equal(selected(), alpha)
  assert.equal(h.controller.getImportedSkinName(), 'Alpha')
  assert.deepEqual(combo0(h.controller), { r: 10, g: 20, b: 30 })
  await h.controller.selectSkin(beta)
  assert.deepEqual(combo0(h.controller), { r: 40, g: 50, b: 60 })
  await h.controller.selectSkin(BUILTIN_SKIN_ID)
  assert.equal(selected(), BUILTIN_SKIN_ID, '明确选内置时存内置的 id，不是空串')
  assert.equal(h.controller.getImportedSkinName(), null)
  await h.controller.selectSkin(alpha)
  await h.controller.selectSkin('no-such-id')
  assert.equal(selected(), BUILTIN_SKIN_ID)
  assert.equal(h.controller.getImportedSkinName(), null)
})

test('切换到已经选中的那一套：什么都不发生（不通知纹理桥清缓存）', async () => {
  const h = harness()
  const { alpha } = await twoSkins(h)
  await h.controller.selectSkin(alpha)
  let skinChanged = 0
  let libraryChanged = 0
  h.controller.onSkinChanged(() => skinChanged++)
  h.controller.onLibraryChanged(() => libraryChanged++)
  await h.controller.selectSkin(alpha)
  assert.deepEqual({ skinChanged, libraryChanged }, { skinChanged: 0, libraryChanged: 0 })
})

test('游玩中切换：选中立即变（提示条照出），画面挂起到离开游玩时一次套用、只通知一次（39l 裁定 5）', async () => {
  const h = harness()
  const { alpha, beta } = await twoSkins(h)
  await h.controller.selectSkin(alpha)
  let skinChanged = 0
  h.controller.onSkinChanged(() => skinChanged++)

  h.controller.setSkinApplyDeferred(true)
  await h.controller.selectSkin(beta)
  assert.equal(selected(), beta, '选中立即变')
  assert.deepEqual(combo0(h.controller), { r: 10, g: 20, b: 30 }, '游玩中画面不换')
  assert.equal(h.controller.getImportedSkinName(), 'Alpha')
  assert.equal(skinChanged, 0, '游玩中不通知纹理桥')

  h.controller.setSkinApplyDeferred(false)
  assert.deepEqual(combo0(h.controller), { r: 40, g: 50, b: 60 }, '离开游玩时套用')
  assert.equal(h.controller.getImportedSkinName(), 'Beta')
  assert.equal(skinChanged, 1)
})

test('游玩中连切几次：离开游玩时只套用最后一次', async () => {
  const h = harness()
  const { alpha, beta } = await twoSkins(h)
  await h.controller.selectSkin(BUILTIN_SKIN_ID)
  h.controller.setSkinApplyDeferred(true)
  await h.controller.selectSkin(alpha)
  await h.controller.selectSkin(beta)
  await h.controller.selectSkin(BUILTIN_SKIN_ID)
  h.controller.setSkinApplyDeferred(false)
  assert.equal(h.controller.getImportedSkinName(), null, '最后一次选的是内置')
})

test('删除当前这一套：库里的字节与索引都删、选中回内置、画面回内置；删非当前的不动选中与画面', async () => {
  const h = harness()
  const { alpha, beta } = await twoSkins(h)
  assert.equal(selected(), beta, '前置：选中的是 Beta')

  await h.controller.deleteSkin(alpha)
  assert.equal(h.meta.map.has(alpha), false)
  assert.equal(h.raw.map.has(alpha), false)
  assert.equal(selected(), beta, '删的不是当前这套：选中不动')
  assert.equal(h.controller.getImportedSkinName(), 'Beta')

  await h.controller.deleteSkin(beta)
  assert.equal(h.meta.map.size, 0)
  assert.equal(h.raw.map.size, 0)
  assert.equal(selected(), BUILTIN_SKIN_ID)
  assert.equal(h.controller.getImportedSkinName(), null)
  assert.deepEqual(names(h.controller), ['内置默认外观', '随机皮肤'])
})

test('删除之后刷新：库里不再有那一套，选中是内置', async () => {
  const h = harness()
  const { beta } = await twoSkins(h)
  await h.controller.deleteSkin(beta)
  const rebooted = reboot(h)
  await rebooted.restoreCurrentSkin()
  assert.deepEqual(names(rebooted), ['内置默认外观', '随机皮肤', 'Alpha'])
  assert.equal(rebooted.getImportedSkinName(), null)
})

test('删除全部皮肤（300 设置页「删除全部皮肤」）：库里的字节与索引全部删掉，选中回内置；库是空的时再删什么都不发生', async () => {
  const h = harness()
  const { beta } = await twoSkins(h)
  assert.equal(selected(), beta, '前置：选中的是 Beta')

  await h.controller.deleteAllSkins()
  assert.equal(h.meta.map.size, 0)
  assert.equal(h.raw.map.size, 0)
  assert.equal(selected(), BUILTIN_SKIN_ID)
  assert.equal(h.controller.getImportedSkinName(), null)
  assert.deepEqual(names(h.controller), ['内置默认外观', '随机皮肤'])

  await h.controller.deleteAllSkins()
  assert.deepEqual(names(h.controller), ['内置默认外观', '随机皮肤'])
})

test('删除全部皮肤：旧版单条记录（迁移没成功、还留着的那条）也一并删掉，重启后不会被迁回来；返回是否真的删掉了东西', async () => {
  // 旧记录是一份合法的 .osk：不删它的话，下次启动一定会迁成库里的一条（用它检验「复活」是否真的会发生）。
  const h = harness({ legacy: legacyRecord(osk({ name: 'Left Over', author: 'old' }), 'Left Over', 1) })
  assert.equal(await h.controller.deleteAllSkins(), true, '旧记录也算「删掉了东西」')
  assert.equal(h.legacy.map.has('current'), false, '旧版单条记录已经删掉')
  const again = reboot(h)
  await again.restoreCurrentSkin()
  assert.deepEqual(names(again), ['内置默认外观', '随机皮肤'], '重启后不会把旧记录迁回来')
  assert.equal(h.meta.map.size, 0)
})

test('删除全部皮肤：库是空的时返回 false（给「没有可删」提示用）', async () => {
  const h = harness()
  assert.equal(await h.controller.deleteAllSkins(), false)
})

test('改名：列表与索引里是新名字（按新名字重新排序），判重的键不变；当前这套改名后套用的名字也跟着变；刷新后仍是新名字', async () => {
  const h = harness()
  const { alpha, beta } = await twoSkins(h)
  const keyBefore = h.meta.map.get(beta)!.key
  await h.controller.renameSkin(beta, 'Aardvark')
  assert.deepEqual(names(h.controller), ['内置默认外观', '随机皮肤', 'Aardvark', 'Alpha'])
  assert.equal(h.controller.getImportedSkinName(), 'Aardvark', 'Beta 是当前这套')
  assert.equal(h.meta.map.get(beta)!.name, 'Aardvark')
  assert.equal(h.meta.map.get(beta)!.key, keyBefore)

  await h.controller.renameSkin(alpha, 'Zed')
  assert.equal(h.controller.getImportedSkinName(), 'Aardvark', '改的不是当前这套：当前的名字不动')

  const rebooted = reboot(h)
  await rebooted.restoreCurrentSkin()
  assert.deepEqual(names(rebooted), ['内置默认外观', '随机皮肤', 'Aardvark', 'Zed'])
  assert.equal(rebooted.getImportedSkinName(), 'Aardvark')
})

// ---- 三个快捷键背后的随机与循环 ----

test('下一个 / 上一个：从没选过皮肤（选中是 ""，等于内置）也按内置算起点，不浪费第一下；跳过「随机」，两端绕回', async () => {
  const h = harness()
  await twoSkins(h) // 列表：内置、随机、Alpha、Beta；选中 Beta
  setSetting(SETTINGS_SCHEMA.currentSkinId, '')
  await h.controller.cycleSkin(1)
  assert.equal(h.controller.getImportedSkinName(), 'Alpha', '从内置往后：跳过「随机」，到 Alpha')
  await h.controller.cycleSkin(1)
  assert.equal(h.controller.getImportedSkinName(), 'Beta')
  await h.controller.cycleSkin(1)
  assert.equal(h.controller.getImportedSkinName(), null, '末尾往后绕回内置')
  await h.controller.cycleSkin(-1)
  assert.equal(h.controller.getImportedSkinName(), 'Beta', '内置往前：跳过「随机」，绕到末尾的 Beta')
  await h.controller.cycleSkin(-1)
  assert.equal(h.controller.getImportedSkinName(), 'Alpha')
  await h.controller.cycleSkin(-1)
  assert.equal(h.controller.getImportedSkinName(), null)
  assert.notEqual(selected(), RANDOM_SKIN_ID)
})

test('随机：候选含内置、不含当前（也不含「随机」本身）；rng 取两端各落在哪一个', async () => {
  const h = harness()
  const { alpha, beta } = await twoSkins(h)
  await h.controller.selectSkin(alpha)
  // 候选按列表顺序：内置、Beta
  await h.controller.selectRandomSkin(() => 0.99)
  assert.equal(selected(), beta)
  await h.controller.selectSkin(alpha)
  await h.controller.selectRandomSkin(() => 0)
  assert.equal(selected(), BUILTIN_SKIN_ID, '内置也在候选里（官方 SkinManager.cs:184-186 没有 Protected 过滤）')
  for (let i = 0; i < 20; i++) {
    const before = selected()
    await h.controller.selectRandomSkin()
    assert.notEqual(selected(), before, '随机不选当前这套')
    assert.notEqual(selected(), RANDOM_SKIN_ID)
  }
})

test('连按皮肤键：后一下从前一下的结果算起，最后只套用最后一次', async () => {
  const h = harness()
  const { alpha, beta } = await twoSkins(h)
  await h.controller.selectSkin(BUILTIN_SKIN_ID)
  const first = h.controller.cycleSkin(1)
  const second = h.controller.cycleSkin(1)
  await Promise.all([first, second])
  assert.equal(selected(), beta)
  assert.deepEqual(combo0(h.controller), { r: 40, g: 50, b: 60 })
  assert.notEqual(alpha, beta)
})

test('切换时字节读不出来（别处删了、存储损坏）：选中退回原来的，画面不动', async () => {
  const h = harness()
  const { alpha, beta } = await twoSkins(h)
  await h.controller.selectSkin(alpha)
  const rebooted = reboot(h) // 新实例没有本会话缓存的层，只能读字节
  await rebooted.restoreCurrentSkin()
  h.raw.map.delete(beta)
  await rebooted.selectSkin(beta)
  assert.equal(selected(), alpha, '选中退回')
  assert.equal(rebooted.getImportedSkinName(), 'Alpha')
  assert.deepEqual(combo0(rebooted), { r: 10, g: 20, b: 30 })
})

test('库变化通知：导入、切换、改名、删除各通知设置页刷新列表', async () => {
  const h = harness()
  let n = 0
  h.controller.onLibraryChanged(() => n++)
  const res = await h.controller.importSkin('Alpha.osk', osk({ name: 'Alpha', author: 'x' }))
  const afterImport = n
  assert.ok(afterImport > 0)
  const id = res.ok ? res.id : ''
  await h.controller.renameSkin(id, 'Alpha2')
  assert.ok(n > afterImport)
  const afterRename = n
  await h.controller.deleteSkin(id)
  assert.ok(n > afterRename)
})

test('连按皮肤键：中间那一次不套用也不通知，画面只换一次', async () => {
  const h = harness()
  await twoSkins(h)
  await h.controller.selectSkin(BUILTIN_SKIN_ID)
  let skinChanged = 0
  h.controller.onSkinChanged(() => skinChanged++)
  await Promise.all([h.controller.cycleSkin(1), h.controller.cycleSkin(1)])
  assert.equal(skinChanged, 1)
})

test('恢复读选中那一套的字节时用户切到了另一套：恢复不拿旧的覆盖用户刚选的', async () => {
  const h = harness()
  const { alpha, beta } = await twoSkins(h)
  await h.controller.selectSkin(alpha)
  const rebooted = reboot(h)
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  let reached!: () => void
  const reading = new Promise<void>((resolve) => (reached = resolve))
  const realGet = h.raw.get
  h.raw.get = async (key) => {
    if (key === alpha) {
      reached()
      await gate // 恢复读 Alpha 的字节卡住；之后读 Beta 的不卡
    }
    return realGet(key)
  }
  const restoring = rebooted.restoreCurrentSkin()
  await reading // 索引已经读进来，恢复正卡在读 Alpha 的字节
  await rebooted.selectSkin(beta)
  release()
  await restoring
  assert.equal(rebooted.getImportedSkinName(), 'Beta')
  assert.deepEqual(combo0(rebooted), { r: 40, g: 50, b: 60 })
})

test('从没选过时明确选内置：把内置的 id 存下来（不是空串）；迁移这一轮没成功时，下次启动也不拿迁来的覆盖这次明确的选择', async () => {
  const h = harness({ legacy: legacyRecord(osk({ name: 'Legacy Skin', author: 'old' }), 'Legacy Skin') })
  h.raw.failSet = () => true // 第一次启动：迁移写库失败，旧记录留着，选中仍是 ''
  await h.controller.restoreCurrentSkin()
  assert.equal(selected(), '')
  await h.controller.selectSkin(BUILTIN_SKIN_ID)
  assert.equal(selected(), BUILTIN_SKIN_ID, '明确选内置：存内置的 id，不是 ""')

  h.raw.failSet = () => false // 第二次启动：存储好了，迁移成功
  const rebooted = reboot(h)
  await rebooted.restoreCurrentSkin()
  assert.equal(h.meta.map.size, 1, '迁来的那一套进了库')
  assert.equal(selected(), BUILTIN_SKIN_ID, '但没覆盖用户明确选的内置')
  assert.equal(rebooted.getImportedSkinName(), null)
  assert.equal(h.legacy.map.size, 0)
})

test('提示条用的名字：内置、库里的、库里没有的（官方 Unknown）', async () => {
  const h = harness()
  const { alpha } = await twoSkins(h)
  assert.equal(h.controller.getSkinDisplayName(BUILTIN_SKIN_ID), '内置默认外观')
  assert.equal(h.controller.getSkinDisplayName(alpha), 'Alpha (x)', '48x：官方 LookupSkinName = SkinInfo.ToString（OsuGameBase.cs:439）')
  assert.equal(h.controller.getSkinDisplayName('gone'), 'Unknown')
})

test('48x 显示名 = 官方 SkinInfo.ToString（SkinInfo.cs:87-91）：列表项与提示条是「名字 (作者)」，名字与排序不变；导入结果另带显示名给完成通知', async () => {
  const h = harness()
  const bar = await importThenSelect(h, 'Bar.osk', osk({ name: 'Bar', author: 'Foo', combo1: '10,20,30' }))
  assert.ok(bar.ok)
  assert.equal(bar.name, 'Bar', '名字不变（设置页状态行用它）')
  assert.equal(bar.displayName, 'Bar (Foo)', '完成通知用的显示名（RealmArchiveModelImporter.cs:179 → GetDisplayString → ToString）')
  assert.equal(h.controller.getSkinDisplayName(bar.id), 'Bar (Foo)')
  assert.equal(h.controller.getImportedSkinName(), 'Bar', '套用的名字不变')

  // skin.ini 没写作者：导入时作者是 Unknown（SkinImporter.cs:47），照样显示。
  const plain = await h.controller.importSkin('Aaa.osk', osk({ combo1: '4,5,6' }))
  assert.ok(plain.ok)
  assert.equal(plain.displayName, 'Aaa (Unknown)')

  const list = h.controller.getSkinList()
  assert.deepEqual(list.map((e) => [e.name, e.displayName]), [
    ['内置默认外观', '内置默认外观'],
    ['随机皮肤', '随机皮肤'],
    ['Aaa', 'Aaa (Unknown)'],
    ['Bar', 'Bar (Foo)'],
  ])

  // 复用库里那一条：显示名是库里那一条的。
  const again = await h.controller.importSkin('Bar.osk', osk({ name: 'Bar', author: 'Foo', combo1: '10,20,30' }))
  assert.ok(again.ok)
  assert.deepEqual([again.outcome, again.name, again.displayName], ['reuse', 'Bar', 'Bar (Foo)'])

  // 改名之后：显示名跟着新名字，作者不变。
  await h.controller.renameSkin(bar.id, 'Zed')
  assert.equal(h.controller.getSkinDisplayName(bar.id), 'Zed (Foo)')
  assert.deepEqual(h.controller.getSkinList().slice(2).map((e) => e.displayName), ['Aaa (Unknown)', 'Zed (Foo)'])
})
