/** `createSkinStateController` 的竞态守卫——39c 号票，`.scratch/rebuild/issues/39c-skin-reaches-everywhere.md`
 *  第三节末尾"已知的、本票不必处理的"一段：`restoreCurrentSkin()` 是 fire-and-forget，如果它在等待
 *  IndexedDB 读取期间用户已经通过设置页显式换过皮肤（39l 起是 `selectSkin`（含替换当前这套时 `importSkin` 内部那一次）/ `deleteSkin`；
 *  `clearImportedSkin()`/`applyImportedSkin()` 现在只给单测夹具用，设置页不调用，111），
 *  这份持久化快照已经过期，不能覆盖回去。
 *
 *  `createIdbStore` 需要真实 `indexedDB` 全局，`node --test` 下不存在（`kvStore.test.mts` 头注释
 *  已经记录这条既有约定）——这里用内存假 `KvStore` 注入 `createSkinStateController`，与
 *  `library.test.mts`/`import.test.mts` 同一套手法。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSkinStateController } from './currentSkin.ts'
import type { SkinLibraryStores, StoredImportedSkin, StoredSkinMeta } from './currentSkin.ts'
import type { KvStore } from '../storage/kvStore.ts'
import { LegacySkinLayer } from './import/LegacySkinLayer.ts'
import { bindPersistence, getSetting, resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

/** 32d 2a：带连击色的导入皮肤（用户层），让 `getComboColour(0)` 的答案来自用户层而不是内置默认。 */
function skinWithComboColour(): LegacySkinLayer {
  return new LegacySkinLayer({ files: new Map(), ini: null, comboColours: [{ r: 1, g: 2, b: 3, a: 255 }] })
}

/** 32d 2a：读不到任何记录的空 store（写入被丢弃），只看开关与收尾的同步。 */
function neverStore<T>(): KvStore<T> {
  return {
    get: async () => undefined,
    set: async () => {},
    del: async () => {},
    keys: async () => [],
    values: async () => [],
  }
}

/** 39l：皮肤库（字节 + 索引）。这个文件的用例不测库本身（见 `currentSkin.library.test.mts`），只需要有一份能装下迁移结果的库。 */
function emptyLibrary(): SkinLibraryStores {
  return { raw: neverStore<ArrayBuffer>(), meta: neverStore<StoredSkinMeta>() }
}

function memoryLibrary(): SkinLibraryStores {
  function memoryKv<T>(): KvStore<T> {
    const map = new Map<string, T>()
    return {
      get: async (key) => map.get(key),
      set: async (key, value) => void map.set(key, value),
      del: async (key) => void map.delete(key),
      keys: async () => [...map.keys()],
      values: async () => [...map.values()],
    }
  }
  return { raw: memoryKv<ArrayBuffer>(), meta: memoryKv<StoredSkinMeta>() }
}

// 32d 2a 连击色归一化接线（票面第 4 条）。期望值字面量：输入 {1,2,3} 经默认 0.2 归一化为 {17,34,50}
// （与 `ComposedSkin.test.mts` 里 `NORMALISED_BASE_COMBO_0` 的字面量相同），0 时是原色。

test('32d 2a 连击色归一化：改键后当前皮肤的连击色跟着变（0.2 → {17,34,50}；0 → 原色 {1,2,3}）', async () => {
  resetSettingsStoreForTest()
  const controller = createSkinStateController(neverStore(), emptyLibrary())
  await controller.applyImportedSkin(skinWithComboColour(), 'probe')
  assert.deepEqual(controller.currentSkin.getComboColour(0), { r: 17, g: 34, b: 50 })
  setSetting(SETTINGS_SCHEMA.comboColourNormalisation, 0)
  assert.deepEqual(controller.currentSkin.getComboColour(0), { r: 1, g: 2, b: 3 })
  setSetting(SETTINGS_SCHEMA.comboColourNormalisation, 0.2)
  assert.deepEqual(controller.currentSkin.getComboColour(0), { r: 17, g: 34, b: 50 })
  resetSettingsStoreForTest()
})

test('32d 2a 连击色归一化：换上的新皮肤拿到当前值（先设 0 再换皮肤 → 新皮肤是原色；再设 0.2 换第二份 → {17,34,50}）', async () => {
  resetSettingsStoreForTest()
  const controller = createSkinStateController(neverStore(), emptyLibrary())
  setSetting(SETTINGS_SCHEMA.comboColourNormalisation, 0)
  await controller.applyImportedSkin(skinWithComboColour(), 'A')
  assert.deepEqual(controller.currentSkin.getComboColour(0), { r: 1, g: 2, b: 3 })
  setSetting(SETTINGS_SCHEMA.comboColourNormalisation, 0.2)
  await controller.applyImportedSkin(skinWithComboColour(), 'B')
  assert.deepEqual(controller.currentSkin.getComboColour(0), { r: 17, g: 34, b: 50 })
  resetSettingsStoreForTest()
})

test('32d 2a 连击色归一化：开机灌入的持久化值（bindPersistence 不通知订阅者）经 restoreCurrentSkin 收尾同步到当前皮肤', async () => {
  resetSettingsStoreForTest()
  const controller = createSkinStateController(neverStore(), emptyLibrary())
  await controller.applyImportedSkin(skinWithComboColour(), 'probe')
  assert.deepEqual(controller.currentSkin.getComboColour(0), { r: 17, g: 34, b: 50 })
  // 开机：持久化的 0 被 bindPersistence 灌进单例（`store.ts` 里是 values.set，不经订阅）。
  const kv = { get: async (key: string) => (key === SETTINGS_SCHEMA.comboColourNormalisation.key ? 0 : undefined), set: async () => {} }
  const unbind = await bindPersistence(kv, { schedule: () => ({ cancel: () => {} }) })
  assert.deepEqual(controller.currentSkin.getComboColour(0), { r: 17, g: 34, b: 50 }, '灌入阶段不通知订阅者：实例仍是默认 0.2')
  await controller.restoreCurrentSkin()
  assert.deepEqual(controller.currentSkin.getComboColour(0), { r: 1, g: 2, b: 3 }, '恢复收尾同步后拿到持久化的 0')
  unbind()
  resetSettingsStoreForTest()
})

function makeFixtureSkin(): LegacySkinLayer {
  return new LegacySkinLayer({ files: new Map(), ini: null, comboColours: null })
}

/** 内存假 `KvStore`：`get()` 的 resolve 时机由调用方通过 `release()` 手动控制，用来在测试里精确
 *  排出"恢复正在等待 IndexedDB 读取期间，用户已经做过显式动作"这个时间窗口——不依赖真实定时器。 */
function makeDelayedStore<T>(initial: T | undefined): { store: KvStore<T>; release: () => void; getCalled: Promise<void> } {
  let value = initial
  let releaseGet: (() => void) | null = null
  let resolveGetCalled: (() => void) | null = null
  const getCalled = new Promise<void>((resolve) => {
    resolveGetCalled = resolve
  })
  const store: KvStore<T> = {
    get: (_key: string) => {
      // 快照 `value` 于调用瞬间——模拟真实 IndexedDB 一次已经在途的读事务不会被同一 store 上
      // 后发生的 `del`/`set` 改变结果（本票要验证的是"读到旧快照后，靠 explicitActionSeq 守卫
      // 主动放弃套用"，不是"读到的值本身被 del() 提前改没了"这个不相干的假象——否则 `del()`
      // 会把闭包里的 `value` 提前改成 `undefined`，`release()` 时 `record` 变量本身就是
      // `undefined`，`restoreCurrentSkin` 走的是 `if (!record) return` 那条早退路径，
      // 根本没碰到守卫那一行，测试会“怎么错都是绿”）。
      const snapshot = value
      return new Promise<T | undefined>((resolve) => {
        releaseGet = () => resolve(snapshot)
        resolveGetCalled?.()
      })
    },
    set: async (_key: string, v: T) => {
      value = v
    },
    del: async () => {
      value = undefined
    },
    keys: async () => [],
    values: async () => [],
  }
  return {
    store,
    release: () => releaseGet?.(),
    getCalled,
  }
}

function immediateStore<T>(initial?: T): KvStore<T> {
  let value = initial
  return {
    get: async () => value,
    set: async (_key, v) => {
      value = v
    },
    del: async () => {
      value = undefined
    },
    keys: async () => [],
    values: async () => [],
  }
}

/** 守卫代码在 `loadOsk` 成功解析**之后**才检查 `explicitActionSeq`（见 `currentSkin.ts`
 *  `restoreCurrentSkin` 内部注释）——测试必须用一份 `loadOsk` 真能解开的合法 `.osk` 字节，
 *  否则会在守卫检查之前就因为 `result.ok === false` 提前 return，测试会"假阳性绿"（怎么错都是绿，
 *  没有真的走到守卫那一行）。 */
async function buildValidOskBytes(name: string): Promise<ArrayBuffer> {
  const { zipSync } = await import('fflate')
  const skinIni = `[General]\nName: ${name}\n`
  const bytes = zipSync({ 'skin.ini': new TextEncoder().encode(skinIni) })
  return Uint8Array.from(bytes).buffer as ArrayBuffer
}

test('restoreCurrentSkin：等待 IndexedDB 期间用户已 clearImportedSkin，过期快照不覆盖', async () => {
  const stored: StoredImportedSkin = { data: await buildValidOskBytes('应该被丢弃的旧皮肤'), name: '应该被丢弃的旧皮肤', importedAt: 1 }
  const delayed = makeDelayedStore<StoredImportedSkin>(stored)
  const controller = createSkinStateController(delayed.store, memoryLibrary())

  const restorePromise = controller.restoreCurrentSkin()
  await delayed.getCalled

  // 恢复正卡在 `skinRecordStore.get()` 里没返回；此时用户在设置页点了"恢复默认外观"。
  controller.clearImportedSkin()
  assert.equal(controller.getImportedSkinName(), null)

  // 现在放行恢复请求——它读到的是「导入过」的旧快照,但因为 `explicitActionSeq` 已经变了,
  // 必须放弃套用,不能把名字改回旧快照的名字。
  delayed.release()
  await restorePromise

  assert.equal(
    controller.getImportedSkinName(),
    null,
    '晚到的 restoreCurrentSkin 不应该用过期快照覆盖用户刚做的 clearImportedSkin',
  )
  assert.equal(controller.isSkinRestored(), true)
})

test('restoreCurrentSkin：等待期间用户 applyImportedSkin 了一份新皮肤，过期快照不覆盖新皮肤', async () => {
  const stored: StoredImportedSkin = { data: await buildValidOskBytes('应该被丢弃的旧皮肤'), name: '应该被丢弃的旧皮肤', importedAt: 1 }
  const delayed = makeDelayedStore<StoredImportedSkin>(stored)
  const controller = createSkinStateController(delayed.store, memoryLibrary())

  const restorePromise = controller.restoreCurrentSkin()
  await delayed.getCalled

  await controller.applyImportedSkin(makeFixtureSkin(), '用户刚导入的新皮肤')
  assert.equal(controller.getImportedSkinName(), '用户刚导入的新皮肤')

  delayed.release()
  await restorePromise

  assert.equal(
    controller.getImportedSkinName(),
    '用户刚导入的新皮肤',
    '晚到的 restoreCurrentSkin 不应该用过期快照覆盖用户刚做的 applyImportedSkin',
  )
})

test('restoreCurrentSkin：没有并发显式动作时，正常按持久化记录恢复（守卫不误伤正常路径）', async () => {
  const recordStore = immediateStore<StoredImportedSkin>({
    data: await buildValidOskBytes('正常恢复'),
    name: '正常恢复',
    importedAt: 1,
  })
  const controller = createSkinStateController(recordStore, memoryLibrary())

  await controller.restoreCurrentSkin()

  assert.equal(controller.getImportedSkinName(), '正常恢复')
  assert.equal(controller.isSkinRestored(), true)
})

/** 39c-manage 修复轮 4（leader 裁定 2026-09-23，复核第 3 轮附带观察，39b 起就有但落在本道文件里）：
 *  `restoreCurrentSkin` 套用三个合成开关的"非挂起"分支（不在游玩中时）此前不调用
 *  `notifySkinChanged()`——`SettingsScreen.svelte` 的三个勾选框只在组件挂载时读一次
 *  `getSkinSwitches()`，如果设置页在这次恢复完成**之前**就已经打开，看到的是挂载时的旧值，恢复
 *  完成后也不会刷新，直到用户自己点一下开关或刷新页面。跟皮肤名字那半（`applyImportedSkin`/
 *  `clearImportedSkin` 都会通知）同一条既有约定，开关这半原来漏掉了。
 *  51 R2（P2-44）：三个开关的持久化来源是 `SETTINGS_SCHEMA` 的 `beatmapSkinsEnabled` 等三个键（不再有独立的 IndexedDB 库）。 */
test('restoreCurrentSkin：不在游玩中（非挂起分支）套用开关时也要通知，设置页勾选框才能跟着刷新', async () => {
  resetSettingsStoreForTest()
  setSetting(SETTINGS_SCHEMA.beatmapColoursEnabled, false)
  const recordStore = immediateStore<StoredImportedSkin>(undefined)
  const controller = createSkinStateController(recordStore, memoryLibrary())

  let notifyCount = 0
  controller.onSkinChanged(() => {
    notifyCount++
  })

  await controller.restoreCurrentSkin()

  assert.equal(controller.getSkinSwitches().beatmapColours, false, '开关应该已经套用成设置里存的值')
  assert.equal(
    notifyCount,
    1,
    '非挂起（不在游玩中）时套用恢复的开关也应该通知——否则设置页的勾选框读不到这次恢复的结果（没有导入过皮肤，这里的唯一一次通知只能来自开关分支）',
  )
  resetSettingsStoreForTest()
})

/** 39c-manage 修复轮 3（leader 裁定 2026-09-23，核实方复核第 2 轮 R3）：`restoreCurrentSkin` 套用三个
 *  合成开关这一段此前完全不看 `applyDeferred`——皮肤那一半已经在修复轮 2 挂起了，开关这一半没有。
 *  `ComposedSkin` 的连击色实时读开关、不经过缓存，游玩中途一旦开关生效就能立刻看见颜色换源
 *  （复刻自核实方 `.tmp/v-39cs-verify/deferSwitches.probe.test.mts`，`assert` 换成本仓惯用的
 *  `node:assert/strict`，并加上"离开游玩时套用 + 只通知一次"的后半段——探针原文只测到挂起期间
 *  不生效，没测退出游玩之后的套用）。 */
test('restoreCurrentSkin：挂起期间(游玩中)三个合成开关不生效，离开游玩时才套用且只通知一次', async () => {
  resetSettingsStoreForTest()
  setSetting(SETTINGS_SCHEMA.beatmapColoursEnabled, false)
  const recordStore = immediateStore<StoredImportedSkin>(undefined)
  const controller = createSkinStateController(recordStore, memoryLibrary())

  let notifyCount = 0
  controller.onSkinChanged(() => {
    notifyCount++
  })

  // 模拟"进游玩屏之后恢复才跑完"——`App.svelte` 在切到游玩屏之前调
  // `setSkinApplyDeferred(true)`，见该文件 handleStart/handleWatch。
  controller.setSkinApplyDeferred(true)
  await controller.restoreCurrentSkin()

  assert.equal(
    controller.getSkinSwitches().beatmapColours,
    true,
    '挂起期间（游玩中）不该套用恢复的开关——构造时的默认值（true）应该原样保持，恢复完成之后、离开游玩之前也一样（核实方 D4 抓到的"游玩中途换颜色来源"）',
  )
  assert.equal(notifyCount, 0, '挂起期间恢复完成不应该触发任何通知')

  // 离开游玩——挂起的开关结果这时候才套用。
  controller.setSkinApplyDeferred(false)

  assert.equal(controller.getSkinSwitches().beatmapColours, false, '离开游玩时应该套用挂起的开关结果')
  assert.equal(notifyCount, 1, '套用挂起结果（哪怕开关和皮肤都挂起了）也应该只通知一次，不能分两次')
  resetSettingsStoreForTest()
})

/** 16e：过渡屏右栏与回放设置面板（官方游玩前设置组）在游玩屏已经挂着时也能改这三个开关。此时渲染器的纹理已经预载完，
 *  直接换开关并 `notifySkinChanged()` 会清纹理桥的缓存、渲染帧里同步取纹理抛 `not preloaded`（回放里点「谱面打击音」实测过：followpoint）。
 *  48u 起「谱面皮肤」「谱面颜色」走两段式换层（`currentSkin.liveSwitch.test.mts`）：同步段里 `currentSkin` 的画面开关不动、`onSkinChanged` 不响，
 *  换层落定时通知一次；持久化、开关视图（`getDesiredSkinSwitches`）与开关订阅者照旧立刻变。「谱面打击音」不涉及贴图，直接记进 currentSkin、不通知纹理。 */
test('16e / 48u setSkinSwitches：游玩屏挂着时视图、订阅者、持久化立刻变；画面开关经换层落定才生效且只通知一次；离开游玩时不再重复通知', async () => {
  resetSettingsStoreForTest()
  const controller = createSkinStateController(neverStore(), emptyLibrary())
  let textureNotices = 0
  let switchNotices = 0
  controller.onSkinChanged(() => textureNotices++)
  controller.onSkinSwitchesChanged(() => switchNotices++)

  controller.setSkinApplyDeferred(true)
  controller.setSkinSwitches({ beatmapSkins: false })
  controller.setSkinSwitches({ beatmapHitsounds: false })

  assert.deepEqual(controller.getDesiredSkinSwitches(), { beatmapSkins: false, beatmapColours: true, beatmapHitsounds: false }, '视图：两次改动合在一起')
  assert.deepEqual(controller.getSkinSwitches(), { beatmapSkins: true, beatmapColours: true, beatmapHitsounds: false }, '同步段里画面开关不动；打击音开关直接记下')
  assert.equal(textureNotices, 0, '同步段里不通知纹理桥（它会清缓存）')
  assert.equal(switchNotices, 2, '开关订阅者每次改动都收到')
  assert.deepEqual(
    [getSetting(SETTINGS_SCHEMA.beatmapSkinsEnabled), getSetting(SETTINGS_SCHEMA.beatmapColoursEnabled), getSetting(SETTINGS_SCHEMA.beatmapHitsoundsEnabled)],
    [false, true, false],
    '持久化照写：三个设置键里是合并后的整份',
  )

  await controller.whenSkinSwapSettled()
  assert.deepEqual(controller.getSkinSwitches(), { beatmapSkins: false, beatmapColours: true, beatmapHitsounds: false }, '换层落定后生效（本局即时生效，48u）')
  assert.equal(textureNotices, 1, '换层落定时只通知一次')
  controller.setSkinApplyDeferred(false)
  assert.equal(textureNotices, 1, '离开游玩时没有挂起的开关，不再通知')
  assert.deepEqual(controller.getDesiredSkinSwitches(), controller.getSkinSwitches(), '视图与 currentSkin 的值一致')
  resetSettingsStoreForTest()
})

test('51 R2 P2-44：开关改动写进 SETTINGS_SCHEMA；刷新（同一份设置上再起一个状态机）后 restoreCurrentSkin 套用回来', async () => {
  resetSettingsStoreForTest()
  const first = createSkinStateController(neverStore(), emptyLibrary())
  first.setSkinSwitches({ beatmapSkins: false, beatmapHitsounds: false })
  assert.equal(getSetting(SETTINGS_SCHEMA.beatmapSkinsEnabled), false)
  assert.equal(getSetting(SETTINGS_SCHEMA.beatmapColoursEnabled), true, '没改的键保持默认')
  assert.equal(getSetting(SETTINGS_SCHEMA.beatmapHitsoundsEnabled), false)

  const second = createSkinStateController(neverStore(), emptyLibrary())
  assert.deepEqual(second.getSkinSwitches(), { beatmapSkins: true, beatmapColours: true, beatmapHitsounds: true }, '新状态机构造时是默认开关')
  await second.restoreCurrentSkin()
  assert.deepEqual(second.getSkinSwitches(), { beatmapSkins: false, beatmapColours: true, beatmapHitsounds: false }, '恢复后是设置里存的值')
  resetSettingsStoreForTest()
})

test('16e setSkinSwitches：不在挂起期间时立刻生效，纹理通知与开关通知各一次（行为不变）', () => {
  resetSettingsStoreForTest()
  const controller = createSkinStateController(neverStore(), emptyLibrary())
  let textureNotices = 0
  let switchNotices = 0
  controller.onSkinChanged(() => textureNotices++)
  controller.onSkinSwitchesChanged(() => switchNotices++)
  controller.setSkinSwitches({ beatmapColours: false })
  assert.equal(controller.getSkinSwitches().beatmapColours, false)
  assert.equal(controller.getDesiredSkinSwitches().beatmapColours, false)
  assert.equal(textureNotices, 1)
  assert.equal(switchNotices, 1)
  resetSettingsStoreForTest()
})
