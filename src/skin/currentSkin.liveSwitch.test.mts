/** 48u：游玩屏挂着时改「谱面皮肤」「谱面颜色」即时作用于本局（官方 `BeatmapSkinProvidingContainer.cs:44-46` 三个开关一变就 `TriggerSourceChanged`）。
 *  接缝：`createSkinStateController`（`currentSkin` 的挂起语义与两段式换层）。
 *  已知偏离（票面 brief）：浏览器解码图片是异步的，新开关所需纹理由参与方（纹理桥、渲染器）按「目标开关下的合成皮肤快照」预载完之前，
 *  `currentSkin` 继续答旧开关；预载完成后在同一个同步段里切过去，贴图与颜色只经一次 `onSkinChanged` 通知一起生效（官方是同一帧切）。
 *  期望值：谱面层的图与颜色是本文件造的可区分字面量；「内置」的答案取一份不带谱面层的 `ComposedSkin`（与被测的控制器无共享状态）。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSkinStateController } from './currentSkin.ts'
import type { SkinLibraryStores, StoredSkinMeta } from './currentSkin.ts'
import type { KvStore } from '../storage/kvStore.ts'
import { LegacySkinLayer } from './import/LegacySkinLayer.ts'
import { ComposedSkin } from './import/ComposedSkin.ts'
import { resetSettingsStoreForTest } from '../settings/store.ts'

function neverStore<T>(): KvStore<T> {
  return { get: async () => undefined, set: async () => {}, del: async () => {}, keys: async () => [], values: async () => [] }
}

function emptyLibrary(): SkinLibraryStores {
  return { raw: neverStore<ArrayBuffer>(), meta: neverStore<StoredSkinMeta>() }
}

/** 只有 PNG 头（签名 + IHDR）的最小图：`LegacySkinLayer` 只把字节编成 data URI，不解码。 */
function fakePng(width = 8, height = 8): Uint8Array {
  const out = new Uint8Array(33)
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(out.buffer)
  view.setUint32(8, 13)
  out.set([0x49, 0x48, 0x44, 0x52], 12)
  view.setUint32(16, width)
  view.setUint32(20, height)
  out[24] = 8
  out[25] = 6
  return out
}

/** 谱面层：自带 `hitcircle` 与纯红连击色（与 `buildBeatmapSkinLayer` 同一组选项：不探测 @2x）。 */
function beatmapLayer(): LegacySkinLayer {
  return new LegacySkinLayer({
    files: new Map([['hitcircle.png', fakePng(12, 12)]]),
    ini: null,
    comboColours: [{ r: 255, g: 0, b: 0, a: 255 }],
    allowHighResolutionSprites: false,
    allowManiaConfigLookups: false,
    allowVersionLookups: false,
  })
}

const BUILTIN = new ComposedSkin()

interface Probe {
  url: string | null
  colour: { r: number; g: number; b: number }
}

function probe(skin: { getTextureUrl(n: string): string | null; getComboColour(i: number): { r: number; g: number; b: number } }): Probe {
  const { r, g, b } = skin.getComboColour(1)
  return { url: skin.getTextureUrl('hitcircle'), colour: { r, g, b } }
}

function deferred(): { promise: Promise<void>; release: () => void } {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

function setup() {
  resetSettingsStoreForTest()
  const controller = createSkinStateController(neverStore(), emptyLibrary())
  controller.setBeatmapSkinLayer(beatmapLayer())
  const before = probe(controller.currentSkin)
  const builtin = probe(BUILTIN)
  assert.notEqual(before.url, builtin.url, '夹具：谱面层答 hitcircle')
  assert.notDeepEqual(before.colour, builtin.colour, '夹具：谱面层的连击色与内置可区分')
  const notices: Probe[] = []
  controller.onSkinChanged(() => notices.push(probe(controller.currentSkin)))
  return { controller, before, builtin, notices }
}

test('48u 游玩屏挂着时关掉「谱面皮肤」「谱面颜色」：预载完成之前仍是旧开关、不通知；预载完成后切到新开关，贴图与颜色在同一次通知里生效', async () => {
  const { controller, before, builtin, notices } = setup()
  const gate = deferred()
  const staged: Probe[] = []
  const committed: Probe[] = []
  controller.registerSkinSwapParticipant({
    prepare: async (skin) => {
      staged.push(probe(skin))
      await gate.promise
    },
    commit: () => committed.push(probe(controller.currentSkin)),
  })

  controller.setSkinApplyDeferred(true)
  controller.setSkinSwitches({ beatmapSkins: false, beatmapColours: false })
  assert.deepEqual(controller.getDesiredSkinSwitches(), { beatmapSkins: false, beatmapColours: false, beatmapHitsounds: true }, '开关视图立刻是用户设的值')
  await flush()

  assert.deepEqual(staged, [builtin], '参与方拿到的是目标开关下的合成皮肤快照：图与颜色都是内置的')
  assert.deepEqual(probe(controller.currentSkin), before, '预载完成之前 currentSkin 仍答旧开关（图与颜色都还是谱面的）')
  assert.deepEqual(notices, [], '预载完成之前不通知（纹理桥此时清缓存会让渲染帧同步取纹理抛错）')
  assert.deepEqual(committed, [])

  gate.release()
  await controller.whenSkinSwapSettled()

  assert.deepEqual(notices, [builtin], '只通知一次，通知时图与颜色已经一起换成新开关的')
  assert.deepEqual(committed, [builtin], '参与方的提交在同一个同步段里、通知之后调用')
  assert.deepEqual(controller.getSkinSwitches(), { beatmapSkins: false, beatmapColours: false, beatmapHitsounds: true })
  controller.setSkinApplyDeferred(false)
  assert.equal(notices.length, 1, '离开游玩屏时没有挂起的开关，不再通知')
  resetSettingsStoreForTest()
})

test('48u 预载期间又改了一次：前一次作废（参与方收到 abort），只按最后一次的开关提交、只通知一次', async () => {
  const { controller, builtin, notices } = setup()
  const gates: ReturnType<typeof deferred>[] = []
  const aborted: Probe[] = []
  let commits = 0
  controller.registerSkinSwapParticipant({
    prepare: async () => {
      const gate = deferred()
      gates.push(gate)
      await gate.promise
    },
    commit: () => commits++,
    abort: (skin) => aborted.push(probe(skin)),
  })
  controller.setSkinApplyDeferred(true)
  controller.setSkinSwitches({ beatmapColours: false })
  await flush()
  controller.setSkinSwitches({ beatmapSkins: false })
  await flush()
  assert.equal(gates.length, 2, '第二次改动开了新的一轮预载')
  assert.equal(aborted.length, 1, '第一轮作废')

  gates[0]!.release()
  await flush()
  assert.deepEqual(notices, [], '作废的那一轮预载完成也不提交')
  gates[1]!.release()
  await controller.whenSkinSwapSettled()
  assert.equal(commits, 1)
  assert.deepEqual(notices, [builtin], '最后的开关（两项都关）一次生效')
  controller.setSkinApplyDeferred(false)
  resetSettingsStoreForTest()
})

test('48u 预载期间离开游玩屏：当场套用目标开关、只通知一次，进行中的这一轮作废，之后预载完成也不再通知', async () => {
  const { controller, builtin, notices } = setup()
  const gate = deferred()
  let aborts = 0
  let commits = 0
  controller.registerSkinSwapParticipant({ prepare: () => gate.promise, commit: () => commits++, abort: () => aborts++ })
  controller.setSkinApplyDeferred(true)
  controller.setSkinSwitches({ beatmapSkins: false, beatmapColours: false })
  await flush()

  controller.setSkinApplyDeferred(false)
  assert.deepEqual(notices, [builtin], '离开游玩屏时直接套用（帧循环此时已停）')
  assert.equal(aborts, 1)
  gate.release()
  await controller.whenSkinSwapSettled()
  assert.equal(commits, 0)
  assert.equal(notices.length, 1)
  resetSettingsStoreForTest()
})

test('48u 预载期间才登记的参与方（游玩屏晚于开关改动挂上）也拿到同一份快照，提交等它预载完', async () => {
  const { controller, builtin, notices } = setup()
  const first = deferred()
  controller.registerSkinSwapParticipant({ prepare: () => first.promise, commit: () => {} })
  controller.setSkinApplyDeferred(true)
  controller.setSkinSwitches({ beatmapSkins: false, beatmapColours: false })
  await flush()

  const late = deferred()
  const lateStaged: Probe[] = []
  let lateCommits = 0
  controller.registerSkinSwapParticipant({
    prepare: async (skin) => {
      lateStaged.push(probe(skin))
      await late.promise
    },
    commit: () => lateCommits++,
  })
  assert.deepEqual(lateStaged, [builtin])
  first.release()
  await flush()
  assert.deepEqual(notices, [], '晚登记的参与方还没预载完，不提交')
  late.release()
  await controller.whenSkinSwapSettled()
  assert.equal(lateCommits, 1)
  assert.deepEqual(notices, [builtin])
  controller.setSkinApplyDeferred(false)
  resetSettingsStoreForTest()
})

test('48u 只改「谱面打击音」：不涉及贴图与颜色，不开换层、不通知纹理（打击音开关不在本票范围，Gameplay 放行时读最新值）', async () => {
  const { controller, notices } = setup()
  let prepares = 0
  controller.registerSkinSwapParticipant({ prepare: async () => void prepares++, commit: () => {} })
  controller.setSkinApplyDeferred(true)
  controller.setSkinSwitches({ beatmapHitsounds: false })
  await controller.whenSkinSwapSettled()
  assert.equal(prepares, 0)
  assert.deepEqual(notices, [])
  assert.equal(controller.getDesiredSkinSwitches().beatmapHitsounds, false)
  controller.setSkinApplyDeferred(false)
  resetSettingsStoreForTest()
})
