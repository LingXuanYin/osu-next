/** 39l 的 A 段单测：列表、随机、上一个与下一个、判重的键、迁移的步骤计划（纯函数，见 skinLibrary.ts）。
 *  期望值一律写成字面量（id、名字、步骤序列、哈希向量），不 import 被测模块的常数来算期望。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cycleSkinId, listSkins, pickRandomSkinId, planMigration, reuseIdForKey, runMigrationPlan, sha256HexPure, skinKeyOf } from './skinLibrary.ts'
import type { MigrationOutcome, MigrationPorts } from './skinLibrary.ts'

// 字面量：内置（SkinInfo.cs:20）与「随机」（SkinInfo.cs:24）的 id。
const BUILTIN = 'CFFA69DE-B3E3-4DEE-8563-3C4F425C05D0'
const RANDOM = 'D39DFEFB-477C-4372-B1EA-2BCEA5FB8908'

function enc(s: string): ArrayBuffer {
  return new TextEncoder().encode(s).buffer as ArrayBuffer
}

// 用户皮肤 A、B（都是字面名字），列表是 [内置, 随机, A, B]。
const twoUsers = listSkins([
  { id: 'A', name: 'A' },
  { id: 'B', name: 'B' },
])

// ---- 列表 ----

test('列表：内置、随机，然后用户皮肤按名字不区分大小写排序，并列时按 id', () => {
  const list = listSkins([
    { id: 'u-beta', name: 'beta' },
    { id: 'u-Zeta', name: 'Zeta' },
    { id: 'u-alpha2', name: 'alpha' },
    { id: 'u-ALPHA', name: 'ALPHA' },
    { id: 'u-Charlie', name: 'Charlie' },
  ])
  assert.deepEqual(list.map((e) => e.id), [BUILTIN, RANDOM, 'u-ALPHA', 'u-alpha2', 'u-beta', 'u-Charlie', 'u-Zeta'])
  assert.deepEqual(list.slice(0, 2), [
    { id: BUILTIN, name: '内置默认外观', kind: 'builtin' },
    { id: RANDOM, name: '随机皮肤', kind: 'random' },
  ])
  assert.equal(list[2].kind, 'user')
})

test('列表：空库只有内置与随机', () => {
  assert.deepEqual(listSkins([]), [
    { id: BUILTIN, name: '内置默认外观', kind: 'builtin' },
    { id: RANDOM, name: '随机皮肤', kind: 'random' },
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
  const one = listSkins([{ id: 'A', name: 'A' }])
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

// ---- 判重的键 ----

test('sha256HexPure 与 NIST 向量一致（含两块的消息与一百万个 a）', () => {
  assert.equal(sha256HexPure(enc('')), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(sha256HexPure(enc('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(
    sha256HexPure(enc('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
  )
  assert.equal(sha256HexPure(enc('a'.repeat(1000000))), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0')
})

test('判重的键：skinKeyOf 对 .osk 字节算 SHA-256（小写十六进制）', async () => {
  assert.equal(await skinKeyOf(enc('')), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(await skinKeyOf(enc('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('判重的键：同字节同键，改一个字节不同键', async () => {
  const k1 = await skinKeyOf(enc('skin-bytes'))
  assert.equal(await skinKeyOf(enc('skin-bytes')), k1)
  assert.notEqual(await skinKeyOf(enc('skin-bytez')), k1)
  const bin = new Uint8Array([1, 2, 3, 4])
  const bin2 = new Uint8Array([1, 2, 3, 5])
  assert.notEqual(await skinKeyOf(bin.buffer as ArrayBuffer), await skinKeyOf(bin2.buffer as ArrayBuffer))
})

test('判重：库里已有同键的条目就复用它的 id，没有同键的返回 null', async () => {
  const k1 = await skinKeyOf(enc('skin-one'))
  const k2 = await skinKeyOf(enc('skin-two'))
  const library = [{ id: 'id-one', key: k1 }]
  assert.equal(reuseIdForKey(library, k1), 'id-one')
  assert.equal(reuseIdForKey(library, k2), null)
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
