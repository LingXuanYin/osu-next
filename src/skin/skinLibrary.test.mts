/** 39l 的 A 段单测（修复轮 A2 起含导入的名字与判重）：列表、随机、上一个与下一个、导入的名字、判重的键与判定、迁移的步骤计划（纯函数，见 skinLibrary.ts）。
 *  期望值一律写成字面量（id、名字、步骤序列、哈希向量），不 import 被测模块的常数来算期望。
 *  键的字面量用 node:crypto 对每个用例注释里写明的字节串算出；SHA-256 本身的单测在 src/storage/sha256.test.mts。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cycleSkinId, dedupeDecision, fileDigests, listSkins, pickRandomSkinId, planMigration, reuseIdForKey, runMigrationPlan, skinIdentityKey, skinImportName } from './skinLibrary.ts'
import type { MigrationOutcome, MigrationPorts } from './skinLibrary.ts'

// 字面量：内置（SkinInfo.cs:20）与「随机」（SkinInfo.cs:24）的 id。
const BUILTIN = 'CFFA69DE-B3E3-4DEE-8563-3C4F425C05D0'
const RANDOM = 'D39DFEFB-477C-4372-B1EA-2BCEA5FB8908'

const bytesOf = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s)

// 用户皮肤 A、B（都是字面名字），列表是 [内置, 随机, A, B]。
const twoUsers = listSkins([
  { id: 'A', name: 'A', creator: '' },
  { id: 'B', name: 'B', creator: '' },
])

// ---- 列表 ----

test('列表：内置、随机，然后用户皮肤按名字不区分大小写排序，并列时按 id', () => {
  const list = listSkins([
    { id: 'u-beta', name: 'beta', creator: '' },
    { id: 'u-Zeta', name: 'Zeta', creator: '' },
    { id: 'u-alpha2', name: 'alpha', creator: '' },
    { id: 'u-ALPHA', name: 'ALPHA', creator: '' },
    { id: 'u-Charlie', name: 'Charlie', creator: '' },
  ])
  assert.deepEqual(list.map((e) => e.id), [BUILTIN, RANDOM, 'u-ALPHA', 'u-alpha2', 'u-beta', 'u-Charlie', 'u-Zeta'])
  assert.deepEqual(list.slice(0, 2), [
    { id: BUILTIN, name: '内置默认外观', displayName: '内置默认外观', kind: 'builtin' },
    { id: RANDOM, name: '随机皮肤', displayName: '随机皮肤', kind: 'random' },
  ])
  assert.equal(list[2].kind, 'user')
})

test('48x 列表项的显示名 = 官方 SkinInfo.ToString（SkinInfo.cs:87-91）：作者非空是「名字 (作者)」，作者为空串只有名字；排序仍按名字（SkinManager.cs:162）', () => {
  const list = listSkins([
    { id: 'u-2', name: 'Bar', creator: 'Abe' },
    { id: 'u-1', name: 'Bar', creator: 'Zed' },
    { id: 'u-3', name: 'Baz', creator: '' },
    { id: 'u-4', name: 'Bar', creator: 'Foo' },
  ])
  // 三套同名 Bar：按名字并列，并列按 id（u-1、u-2、u-4）；若按显示名排，Bar (Abe) 会排到 Bar (Zed) 前面。
  assert.deepEqual(list.slice(2).map((e) => [e.id, e.name, e.displayName]), [
    ['u-1', 'Bar', 'Bar (Zed)'],
    ['u-2', 'Bar', 'Bar (Abe)'],
    ['u-4', 'Bar', 'Bar (Foo)'],
    ['u-3', 'Baz', 'Baz'],
  ])
  // 内置与「随机」的显示名就是它们的名字（39l 裁定 7 / N8、N9，不加作者）。
  assert.deepEqual(list.slice(0, 2).map((e) => e.displayName), ['内置默认外观', '随机皮肤'])
})

test('列表：空库只有内置与随机', () => {
  assert.deepEqual(listSkins([]), [
    { id: BUILTIN, name: '内置默认外观', displayName: '内置默认外观', kind: 'builtin' },
    { id: RANDOM, name: '随机皮肤', displayName: '随机皮肤', kind: 'random' },
  ])
})

// ---- 随机 ----

test('随机不选当前那一套，候选含内置，且从不选到「随机」占位', () => {
  const seen = new Set<string>()
  for (let k = 0; k < 1000; k++) seen.add(pickRandomSkinId(twoUsers, 'A', () => k / 1000))
  assert.deepEqual([...seen].sort(), [BUILTIN, 'B'].sort())
})

test('随机数两端：0 落第一个候选，0.999 落最后一个候选', () => {
  // 当前是 A 时候选按列表序是 [内置, B]
  assert.equal(pickRandomSkinId(twoUsers, 'A', () => 0), BUILTIN)
  assert.equal(pickRandomSkinId(twoUsers, 'A', () => 0.999), 'B')
  // 当前是内置时候选是 [A, B]
  assert.equal(pickRandomSkinId(twoUsers, BUILTIN, () => 0), 'A')
  assert.equal(pickRandomSkinId(twoUsers, BUILTIN, () => 0.999), 'B')
})

test('随机：当前不在列表里时，所有内置与用户皮肤都是候选', () => {
  assert.equal(pickRandomSkinId(twoUsers, 'X', () => 0), BUILTIN)
  assert.equal(pickRandomSkinId(twoUsers, 'X', () => 0.999), 'B')
})

test('随机：只有内置且当前是内置时没有候选，回到内置', () => {
  const only = listSkins([])
  for (const r of [0, 0.5, 0.999]) assert.equal(pickRandomSkinId(only, BUILTIN, () => r), BUILTIN)
})

test('随机：只有一套用户皮肤且当前就是它时，候选只剩内置', () => {
  const one = listSkins([{ id: 'A', name: 'A', creator: '' }])
  assert.equal(pickRandomSkinId(one, 'A', () => 0.7), BUILTIN)
})

// ---- 上一个、下一个 ----

test('上一个、下一个：两端绕回', () => {
  assert.equal(cycleSkinId(twoUsers, 'B', 1), BUILTIN)
  assert.equal(cycleSkinId(twoUsers, BUILTIN, -1), 'B')
})

test('上一个、下一个：跳过「随机」占位', () => {
  assert.equal(cycleSkinId(twoUsers, BUILTIN, 1), 'A')
  assert.equal(cycleSkinId(twoUsers, 'A', -1), BUILTIN)
  assert.equal(cycleSkinId(twoUsers, 'A', 1), 'B')
  assert.equal(cycleSkinId(twoUsers, 'B', -1), 'A')
})

test('上一个、下一个：当前不在列表里时，往前落最后一项，往后落第一项', () => {
  assert.equal(cycleSkinId(twoUsers, 'X', -1), 'B')
  assert.equal(cycleSkinId(twoUsers, 'X', 1), BUILTIN)
})

test('上一个、下一个：只有内置时停在内置', () => {
  const only = listSkins([])
  assert.equal(cycleSkinId(only, BUILTIN, 1), BUILTIN)
  assert.equal(cycleSkinId(only, BUILTIN, -1), BUILTIN)
  assert.equal(cycleSkinId(only, 'X', 1), BUILTIN)
  assert.equal(cycleSkinId(only, 'X', -1), BUILTIN)
})

// ---- 导入的名字（A 段审查裁定 2；官方 SkinImporter.cs:129-153）----

test('导入的名字：skin.ini 有名字且与文件名相同，不加后缀', () => {
  assert.deepEqual(skinImportName({ iniName: 'Foo', iniCreator: 'Bar', archiveFileName: 'Foo.osk' }), { name: 'Foo', creator: 'Bar' })
})

test('导入的名字：skin.ini 的名字与文件名不同，名字后面加 " [文件名]"', () => {
  assert.deepEqual(skinImportName({ iniName: 'Foo', iniCreator: 'Bar', archiveFileName: 'Other.osk' }), { name: 'Foo [Other]', creator: 'Bar' })
})

test('导入的名字：skin.ini 没有名字（缺省或空串）就用文件名去掉 .osk', () => {
  assert.deepEqual(skinImportName({ iniName: undefined, iniCreator: 'Bar', archiveFileName: 'Other.osk' }), { name: 'Other', creator: 'Bar' })
  assert.deepEqual(skinImportName({ iniName: '', iniCreator: 'Bar', archiveFileName: 'Other.osk' }), { name: 'Other', creator: 'Bar' })
})

test('导入的名字：lazer 导出的文件名 "名字 (作者).osk" 不加后缀', () => {
  assert.deepEqual(skinImportName({ iniName: 'Foo', iniCreator: 'Bar', archiveFileName: 'Foo (Bar).osk' }), { name: 'Foo', creator: 'Bar' })
})

test('导入的名字：名字里有非法字符时，去掉非法字符后与文件名一致，不加后缀', () => {
  // 显示串 'a:b? (C)' 去掉 ':' 与 '?' 后是 'ab (C)'，与文件名相同（ModelExtensions.cs:158-162、:179-184）。
  assert.deepEqual(skinImportName({ iniName: 'a:b?', iniCreator: 'C', archiveFileName: 'ab (C).osk' }), { name: 'a:b?', creator: 'C' })
  // U+0001 也在非法字符表里（ModelExtensions.cs:160）。
  assert.deepEqual(skinImportName({ iniName: 'a\u0001b', iniCreator: 'C', archiveFileName: 'ab (C).osk' }), { name: 'a\u0001b', creator: 'C' })
})

test('导入的名字：没有作者（缺省或空串）为 Unknown', () => {
  assert.deepEqual(skinImportName({ iniName: 'Foo', iniCreator: undefined, archiveFileName: 'Foo.osk' }), { name: 'Foo', creator: 'Unknown' })
  assert.deepEqual(skinImportName({ iniName: 'Foo', iniCreator: '', archiveFileName: 'Foo.osk' }), { name: 'Foo', creator: 'Unknown' })
})

test('导入的名字：文件名大写的 .OSK 也去掉', () => {
  assert.deepEqual(skinImportName({ iniName: undefined, iniCreator: undefined, archiveFileName: 'Foo.OSK' }), { name: 'Foo', creator: 'Unknown' })
  assert.deepEqual(skinImportName({ iniName: 'Foo', iniCreator: 'Bar', archiveFileName: 'Foo.OSK' }), { name: 'Foo', creator: 'Bar' })
})

test('导入的名字：文件名中间也出现 .osk 时全部去掉（Replace 不只去第一个）', () => {
  assert.deepEqual(skinImportName({ iniName: undefined, iniCreator: 'Bar', archiveFileName: 'Foo.osk.Bar.osk' }), { name: 'Foo.Bar', creator: 'Bar' })
  assert.deepEqual(skinImportName({ iniName: 'Foo.Bar', iniCreator: 'Bar', archiveFileName: 'Foo.osk.Bar.osk' }), { name: 'Foo.Bar', creator: 'Bar' })
})

// ---- 判重的键（A 段审查裁定 2；官方 RealmArchiveModelImporter.cs:482-499、SkinImporter.cs:41）----
// 键的输入 = 名字的 UTF-8 + "\n" + 作者的 UTF-8 + "\n" + 排序后的 .ini/.json 内容。
// 每个字面量都是 node:crypto 对该用例注释里写明的字节串算出的 SHA-256（小写 hex）。

const SKIN_INI = '[General]\nName: Foo\nAuthor: Bar\n'

test('判重的键：字面量（名字 Foo、作者 Bar，一个 skin.ini）', async () => {
  // 字节串：'Foo\nBar\n' + SKIN_INI
  const files = [{ path: 'skin.ini', bytes: bytesOf(SKIN_INI) }]
  assert.equal(await skinIdentityKey({ name: 'Foo', creator: 'Bar', files }), '3d70953b151e03b93f39fd8c222907a0495b75dcd8a6e71b9f4eb183f5d0a7c7')
})

test('判重的键：只改一个图片文件，键不变（图片不进键）', async () => {
  const ini = { path: 'skin.ini', bytes: bytesOf(SKIN_INI) }
  const k1 = await skinIdentityKey({ name: 'Foo', creator: 'Bar', files: [ini, { path: 'hit.png', bytes: bytesOf('png-1') }] })
  const k2 = await skinIdentityKey({ name: 'Foo', creator: 'Bar', files: [ini, { path: 'hit.png', bytes: bytesOf('png-2') }] })
  assert.equal(k1, '3d70953b151e03b93f39fd8c222907a0495b75dcd8a6e71b9f4eb183f5d0a7c7')
  assert.equal(k2, k1)
})

test('判重的键：文件顺序打乱，键不变；.JSON 大写扩展名也进键', async () => {
  // SKIN.JSON 的 'S'（0x53）小于 skin.ini 的 's'（0x73），排序后 SKIN.JSON 在前：字节串 'Foo\nBar\n' + '{"a":1}' + SKIN_INI
  const ini = { path: 'skin.ini', bytes: bytesOf(SKIN_INI) }
  const json = { path: 'SKIN.JSON', bytes: bytesOf('{"a":1}') }
  const k = await skinIdentityKey({ name: 'Foo', creator: 'Bar', files: [ini, json] })
  assert.equal(k, '06b9abc2ec48d77c155618c912000a0ddbbe82965c0fa6b94a136a40a6de6748')
  assert.equal(await skinIdentityKey({ name: 'Foo', creator: 'Bar', files: [json, ini] }), k)
  assert.notEqual(await skinIdentityKey({ name: 'Foo', creator: 'Bar', files: [ini] }), k)
  assert.notEqual(await skinIdentityKey({ name: 'Foo', creator: 'Bar', files: [ini, { path: 'SKIN.JSON', bytes: bytesOf('{"a":2}') }] }), k)
})

test('判重的键：skin.ini 改一个字节（Bar 改成 Baz），键不同', async () => {
  // 字节串：'Foo\nBar\n' + '[General]\nName: Foo\nAuthor: Baz\n'
  const k = await skinIdentityKey({ name: 'Foo', creator: 'Bar', files: [{ path: 'skin.ini', bytes: bytesOf('[General]\nName: Foo\nAuthor: Baz\n') }] })
  assert.equal(k, 'ebebaf2ca9cd8e869178910b8d4c811b0d71b04300fa6df126b14461a57ae798')
  assert.notEqual(k, '3d70953b151e03b93f39fd8c222907a0495b75dcd8a6e71b9f4eb183f5d0a7c7')
})

test('判重的键：名字不同（文件名不同，A 段审查裁定 2 加的 [文件名] 不同）→ 不同键', async () => {
  const files = [{ path: 'skin.ini', bytes: bytesOf(SKIN_INI) }]
  const a = skinImportName({ iniName: 'Foo', iniCreator: 'Bar', archiveFileName: 'A.osk' })
  const b = skinImportName({ iniName: 'Foo', iniCreator: 'Bar', archiveFileName: 'B.osk' })
  assert.deepEqual([a.name, b.name], ['Foo [A]', 'Foo [B]'])
  assert.notEqual(await skinIdentityKey({ ...a, files }), await skinIdentityKey({ ...b, files }))
})

test('判重的键：名字与作者按 UTF-8 进键（中文名，无 .ini/.json）', async () => {
  // 字节串：'皮肤\nBar\n'
  assert.equal(await skinIdentityKey({ name: '皮肤', creator: 'Bar', files: [] }), '786f8e4ae6ab5f4224990455ef9dccfed2686155f8d8f1155c699cc920c1be5f')
})

// ---- 文件摘要与判定（A 段审查裁定 2；官方 RealmArchiveModelImporter.cs:408-424、:590-594、:644-654）----

const SHA_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' // NIST：SHA-256('abc')
const SHA_EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' // NIST：SHA-256('')

test('文件摘要：fileDigests 逐个算 SHA-256，输出顺序与输入相同', async () => {
  assert.deepEqual(await fileDigests([{ path: 'skin.ini', bytes: bytesOf('abc') }, { path: 'hit.png', bytes: bytesOf('') }]), [
    { path: 'skin.ini', sha: SHA_ABC },
    { path: 'hit.png', sha: SHA_EMPTY },
  ])
})

const library = [
  {
    id: 'L1',
    key: 'K1',
    files: [
      { path: 'skin.ini', sha: SHA_ABC },
      { path: 'hit.png', sha: SHA_EMPTY },
    ],
  },
]

test('判定：库里没有同键的 → 新增', () => {
  assert.deepEqual(dedupeDecision([], { key: 'K1', files: library[0].files }), { kind: 'new' })
  assert.deepEqual(dedupeDecision(library, { key: 'K2', files: library[0].files }), { kind: 'new' })
})

test('判定：同键、两边文件按路径排序后逐个相等（与顺序无关）→ 复用', () => {
  const incoming = { key: 'K1', files: [{ path: 'hit.png', sha: SHA_EMPTY }, { path: 'skin.ini', sha: SHA_ABC }] }
  assert.deepEqual(dedupeDecision(library, incoming), { kind: 'reuse', id: 'L1' })
})

test('判定：同键但多一个文件 → 替换', () => {
  const incoming = { key: 'K1', files: [...library[0].files, { path: 'extra.png', sha: SHA_ABC }] }
  assert.deepEqual(dedupeDecision(library, incoming), { kind: 'replace', id: 'L1' })
})

test('判定：同键、文件名相同但内容不同 → 替换；同键、内容相同但文件名不同 → 也是替换', () => {
  const changed = { key: 'K1', files: [{ path: 'skin.ini', sha: SHA_EMPTY }, { path: 'hit.png', sha: SHA_EMPTY }] }
  assert.deepEqual(dedupeDecision(library, changed), { kind: 'replace', id: 'L1' })
  const renamed = { key: 'K1', files: [{ path: 'skin.ini', sha: SHA_ABC }, { path: 'other.png', sha: SHA_EMPTY }] }
  assert.deepEqual(dedupeDecision(library, renamed), { kind: 'replace', id: 'L1' })
})

// ---- 迁移时库里同键的那条（裁定 10）----

test('迁移时库里同键的那条：reuseIdForKey 按键查，没有同键的返回 null', () => {
  const lib = [{ id: 'id-one', key: 'K1' }]
  assert.equal(reuseIdForKey(lib, 'K1'), 'id-one')
  assert.equal(reuseIdForKey(lib, 'K2'), null)
})

// ---- 迁移 ----

type Fail = 'write' | 'readback' | 'remove' | 'select' | 'deleteLegacy'

/** 内存里的假库：library 是 id → 键；legacy 是旧记录的键（null 表示已删）；fail 里的操作一律抛错。
 *  readbackAs 有值时，回读一律返回它（模拟回读不一致）。 */
function fakeStore(init: { library?: Array<[string, string]>; selected?: string; legacy?: string | null; fail?: Fail[]; readbackAs?: string }) {
  const fail = new Set<Fail>(init.fail ?? [])
  const state = {
    library: new Map<string, string>(init.library ?? []),
    selected: init.selected ?? '',
    legacy: init.legacy === undefined ? 'K1' : init.legacy,
  }
  const log: string[] = []
  const check = (what: Fail, id?: string): void => {
    log.push(id === undefined ? what : `${what} ${id}`)
    if (fail.has(what)) throw new Error(`注入的失败：${what}`)
  }
  const ports: MigrationPorts = {
    async write(id) {
      check('write', id)
      if (state.legacy === null) throw new Error('没有旧记录可写')
      state.library.set(id, state.legacy)
    },
    async readback(id) {
      check('readback', id)
      return init.readbackAs ?? state.library.get(id) ?? null
    },
    async remove(id) {
      check('remove', id)
      state.library.delete(id)
    },
    async select(id) {
      check('select', id)
      state.selected = id
    },
    async deleteLegacy() {
      check('deleteLegacy')
      state.legacy = null
    },
  }
  return { state, ports, log, fail }
}

function asFailure(outcome: MigrationOutcome): Extract<MigrationOutcome, { done: false }> {
  assert.equal(outcome.done, false)
  return outcome as Extract<MigrationOutcome, { done: false }>
}

test('迁移：没有旧记录不做事', async () => {
  const store = fakeStore({ legacy: null })
  const plan = planMigration({ legacyKey: null, library: [], selectedId: '', newId: 'N1' })
  assert.deepEqual(plan, [])
  assert.deepEqual(await runMigrationPlan(plan, store.ports), { done: true })
  assert.deepEqual(store.log, [])
})

test('迁移：有旧记录、库里没有、未选过：写、回读、设选中、删旧的，顺序照此', async () => {
  const plan = planMigration({ legacyKey: 'K1', library: [], selectedId: '', newId: 'N1' })
  assert.deepEqual(plan, [
    { kind: 'write', id: 'N1', key: 'K1' },
    { kind: 'readback', id: 'N1', key: 'K1' },
    { kind: 'select', id: 'N1' },
    { kind: 'deleteLegacy' },
  ])
  const store = fakeStore({})
  assert.deepEqual(await runMigrationPlan(plan, store.ports), { done: true })
  assert.deepEqual(store.log, ['write N1', 'readback N1', 'select N1', 'deleteLegacy'])
  assert.deepEqual([...store.state.library], [['N1', 'K1']])
  assert.equal(store.state.selected, 'N1')
  assert.equal(store.state.legacy, null)
})

test('迁移：写失败时停在 write，旧记录保留，选中不变', async () => {
  const plan = planMigration({ legacyKey: 'K1', library: [], selectedId: '', newId: 'N1' })
  const store = fakeStore({ fail: ['write'] })
  const f = asFailure(await runMigrationPlan(plan, store.ports))
  assert.equal(f.failedAt, 'write')
  assert.equal(f.legacyKept, true)
  assert.equal(f.selectionChanged, false)
  assert.equal(f.leftoverId, null)
  assert.deepEqual(store.log, ['write N1'])
  assert.equal(store.state.library.size, 0)
  assert.equal(store.state.selected, '')
  assert.equal(store.state.legacy, 'K1')
})

test('迁移：回读不一致时停在 readback，删掉本轮写的那条，旧记录保留，选中不变', async () => {
  const plan = planMigration({ legacyKey: 'K1', library: [], selectedId: '', newId: 'N1' })
  const store = fakeStore({ readbackAs: 'WRONG' })
  const f = asFailure(await runMigrationPlan(plan, store.ports))
  assert.equal(f.failedAt, 'readback')
  assert.equal(f.legacyKept, true)
  assert.equal(f.selectionChanged, false)
  assert.equal(f.leftoverId, null)
  assert.deepEqual(store.log, ['write N1', 'readback N1', 'remove N1'])
  assert.equal(store.state.library.size, 0)
  assert.equal(store.state.selected, '')
  assert.equal(store.state.legacy, 'K1')
})

test('迁移：回读不一致且补偿删除也失败时，报告残留的 id，旧记录仍保留', async () => {
  const plan = planMigration({ legacyKey: 'K1', library: [], selectedId: '', newId: 'N1' })
  const store = fakeStore({ readbackAs: 'WRONG', fail: ['remove'] })
  const f = asFailure(await runMigrationPlan(plan, store.ports))
  assert.equal(f.failedAt, 'readback')
  assert.equal(f.leftoverId, 'N1')
  assert.deepEqual([...store.state.library], [['N1', 'K1']])
  assert.equal(store.state.selected, '')
  assert.equal(store.state.legacy, 'K1')
})

test('迁移：设选中失败时停在 select，选中不变，新写的那条留着（下次按键去重）', async () => {
  const plan = planMigration({ legacyKey: 'K1', library: [], selectedId: '', newId: 'N1' })
  const store = fakeStore({ fail: ['select'] })
  const f = asFailure(await runMigrationPlan(plan, store.ports))
  assert.equal(f.failedAt, 'select')
  assert.equal(f.selectionChanged, false)
  assert.deepEqual(store.log, ['write N1', 'readback N1', 'select N1'])
  assert.deepEqual([...store.state.library], [['N1', 'K1']])
  assert.equal(store.state.selected, '')
  assert.equal(store.state.legacy, 'K1')
})

test('迁移：删旧记录失败时停在 deleteLegacy，选中已经是迁来的那条，旧记录保留', async () => {
  const plan = planMigration({ legacyKey: 'K1', library: [], selectedId: '', newId: 'N1' })
  const store = fakeStore({ fail: ['deleteLegacy'] })
  const f = asFailure(await runMigrationPlan(plan, store.ports))
  assert.equal(f.failedAt, 'deleteLegacy')
  assert.equal(f.legacyKept, true)
  assert.equal(f.selectionChanged, true)
  assert.deepEqual(store.log, ['write N1', 'readback N1', 'select N1', 'deleteLegacy'])
  assert.equal(store.state.selected, 'N1')
  assert.equal(store.state.legacy, 'K1')
})

test('迁移：删旧记录失败之后再跑一次，不重复写，只回读并删旧的', async () => {
  const store = fakeStore({ fail: ['deleteLegacy'] })
  const first = planMigration({ legacyKey: 'K1', library: [], selectedId: '', newId: 'N1' })
  asFailure(await runMigrationPlan(first, store.ports))
  store.fail.clear()
  store.log.length = 0
  const again = planMigration({ legacyKey: 'K1', library: [{ id: 'N1', key: 'K1' }], selectedId: 'N1', newId: 'N2' })
  assert.deepEqual(again, [
    { kind: 'readback', id: 'N1', key: 'K1' },
    { kind: 'deleteLegacy' },
  ])
  assert.deepEqual(await runMigrationPlan(again, store.ports), { done: true })
  assert.deepEqual(store.log, ['readback N1', 'deleteLegacy'])
  assert.deepEqual([...store.state.library], [['N1', 'K1']])
  assert.equal(store.state.selected, 'N1')
  assert.equal(store.state.legacy, null)
})

test('迁移：已经迁移过、旧记录已删，再跑不做事', async () => {
  const plan = planMigration({ legacyKey: null, library: [{ id: 'N1', key: 'K1' }], selectedId: 'N1', newId: 'N2' })
  assert.deepEqual(plan, [])
})

test('迁移：库里已有同键的条目（写过、没走到选中），不再写，只回读、设选中、删旧的', () => {
  const plan = planMigration({ legacyKey: 'K1', library: [{ id: 'N1', key: 'K1' }], selectedId: '', newId: 'N2' })
  assert.deepEqual(plan, [
    { kind: 'readback', id: 'N1', key: 'K1' },
    { kind: 'select', id: 'N1' },
    { kind: 'deleteLegacy' },
  ])
})

test('迁移：用户已经选了库里别的皮肤时不覆盖选中', async () => {
  const plan = planMigration({ legacyKey: 'K1', library: [{ id: 'U9', key: 'KU' }], selectedId: 'U9', newId: 'N1' })
  assert.deepEqual(plan, [
    { kind: 'write', id: 'N1', key: 'K1' },
    { kind: 'readback', id: 'N1', key: 'K1' },
    { kind: 'deleteLegacy' },
  ])
  const store = fakeStore({ library: [['U9', 'KU']], selected: 'U9' })
  assert.deepEqual(await runMigrationPlan(plan, store.ports), { done: true })
  assert.equal(store.state.selected, 'U9')
  assert.deepEqual([...store.state.library].sort(), [['N1', 'K1'], ['U9', 'KU']])
  assert.equal(store.state.legacy, null)
})

test('迁移：用户明确选了内置时不覆盖选中', () => {
  const plan = planMigration({ legacyKey: 'K1', library: [], selectedId: BUILTIN, newId: 'N1' })
  assert.deepEqual(plan, [
    { kind: 'write', id: 'N1', key: 'K1' },
    { kind: 'readback', id: 'N1', key: 'K1' },
    { kind: 'deleteLegacy' },
  ])
})

test('迁移：选中指向的条目已不在库里（悬空）时视为没选过，设成迁来的那条', () => {
  const plan = planMigration({ legacyKey: 'K1', library: [], selectedId: 'GONE', newId: 'N1' })
  assert.deepEqual(plan, [
    { kind: 'write', id: 'N1', key: 'K1' },
    { kind: 'readback', id: 'N1', key: 'K1' },
    { kind: 'select', id: 'N1' },
    { kind: 'deleteLegacy' },
  ])
})
