// 全 app 唯一的"当前生效皮肤"状态——39b 号票（`.scratch/rebuild/issues/39b-imported-skins-apply.md`）
// 把 `ComposedSkin`（39 号票已经写好但从未被构造）真正接进游玩：所有渲染器/`SamplePlayer` 应该读
// 这里导出的 `currentSkin` 单例，而不是 `src/skin/index.ts` 的 `defaultSkin`（`defaultSkin` 仍然
// 保留，是 `currentSkin` 内部的兜底层，见 `ComposedSkin` 构造函数）。
//
// **`currentSkin` 是一个稳定对象引用**：切换/清空玩家皮肤、切歌时更新谱面层、拖动三个开关，
// 全部通过调用它已有的 setter 方法原地更新内部状态,不重新 `new` 一个实例——已经持有这份引用的
// 调用方（各 `skinTextureBridge.ts`、`SamplePlayer`、渲染器的连击色取色）不需要知道"皮肤换了"
// 这件事,下一次查询自然拿到新答案。真正需要主动感知"皮肤内容变了"的只有一类调用方：那些自己
// 按 `elementName` 做了二级缓存的纹理桥接层（同名元素缓存旧的 Promise<Texture>）——那类调用方
// 订阅 `onSkinChanged` 在皮肤切换时清空自己的缓存,不许"要刷新页面才生效"。
//
// 持久化：只存**玩家导入的 `.osk` 原始字节**（不存谱面层——谱面层每次进游玩现场用
// `buildBeatmapSkinLayer` 重新构造,不需要跨会话保留）。三个合成开关是设置键（`SETTINGS_SCHEMA` 的 `beatmapSkinsEnabled` 等，51 R2）。
// 字节各自一个独立的
// IndexedDB 数据库（`createIdbStore` 头注释与 `src/storage/library.ts` 同一条既有约定：同一个
// `dbName` 开两个 `storeName` 会撞上 idb-keyval 只在首次 `open()` 触发的 upgrade,第二个 store
// 可能从未被创建）。
//
// 39l：多套导入皮肤。库里每套皮肤一条原始字节（`raw`，id → 字节）加一条索引（`meta`，id → 名字、作者、判重的键、
// 文件摘要；列表与判重只读索引，不必把几十 MB 的字节全读出来，与 `storage/library.ts` 的 raw + meta 同一做法）。
// 「当前选中哪一套」存成设置项 `currentSkinId`（官方 `OsuSetting.Skin`），不在这里存。列表顺序、随机、上一个与下一个、
// 名字规则、判重、迁移的步骤计划都是 `skinLibrary.ts` 的纯函数，本文件只负责把它们接到存储与 `currentSkin` 上。
// 旧版本只存一条（`osu-web-skin/imported` 的键 `current`）：启动时迁移成库里的一条，见 `migrateLegacyRecord`。
//
// 39c 号票：整个状态机被拆进 `createSkinStateController()` 工厂——与 `src/storage/library.ts` 的
// `createLibraryStore(raw, meta)` 同一条既有约定（见该文件头注释"测试不复用它：各测试文件用内存
// `KvStore` 自己搭一个……"）。`createIdbStore` 需要真实 `indexedDB` 全局，`node --test` 下不存在，
// 拆出工厂让 `currentSkin.test.mts` 能注入内存假 store，覆盖 `restoreCurrentSkin` 的竞态守卫
// （见下方 `explicitActionSeq`）；生产单例仍然是模块底部 `createSkinStateController(skinRecordStore,
// skinLibraryStores)` 这一份，行为与拆分前逐字相同。

import { createIdbStore, generateId } from '../storage/kvStore.ts'
import type { KvStore } from '../storage/kvStore.ts'
import { loadOsk } from './import/loadOsk.ts'
import { ComposedSkin } from './import/ComposedSkin.ts'
import type { ComposedSkinSwitches } from './import/ComposedSkin.ts'
import type { LegacySkinLayer } from './import/LegacySkinLayer.ts'
import { getSetting, setSetting, subscribeSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import {
  BUILTIN_SKIN_ID,
  builtinSkinName,
  UNKNOWN_CREATOR,
  cycleSkinId,
  dedupeDecision,
  fileDigests,
  listSkins,
  pickRandomSkinId,
  planMigration,
  runMigrationPlan,
  skinDisplayString,
  skinIdentityKey,
  skinImportName,
} from './skinLibrary.ts'
import type { FileDigest, SkinEntry } from './skinLibrary.ts'

/** 旧版本的单条记录（`osu-web-skin/imported` 的键 `current`）。39l 起只用于迁移，见 `migrateLegacyRecord`。 */
export interface StoredImportedSkin {
  /** `.osk` 原始字节。 */
  data: ArrayBuffer
  name: string
  importedAt: number
}

/** 库里一套用户皮肤的索引（`meta` 存储，键是 `id`）。字节在 `raw` 存储里，同一个 id。 */
export interface StoredSkinMeta {
  id: string
  /** 显示名（导入时按官方名字规则定，改名后是新名字）。 */
  name: string
  creator: string
  /** 判重的键（`skinIdentityKey`）。改名不动它：它记的是导入的那一包的身份。 */
  key: string
  /** 每个文件的路径与 SHA-256（`dedupeDecision` 用它分辨「复用」与「替换」）。 */
  files: FileDigest[]
  importedAt: number
}

export interface SkinLibraryStores {
  /** id → `.osk` 原始字节——刷新后要重新过一遍 `loadOsk`（而不是序列化解析结果），保证"刷新后仍生效"
   *  这条验收与"首次导入"走同一条解析代码路径,不会出现两条路径各自维护、行为漂移。 */
  raw: KvStore<ArrayBuffer>
  meta: KvStore<StoredSkinMeta>
}

/** `name` 是名字（官方 `SkinInfo.Name`）；`displayName` 是显示名（48x，官方 `SkinInfo.ToString`：`名字 (作者)`），只导入一套时的完成通知用它
 *  （`RealmArchiveModelImporter.cs:179` 的 `GetDisplayString()`）。 */
export type ImportSkinResult =
  | { ok: true; name: string; displayName: string; outcome: 'new' | 'reuse' | 'replace'; id: string }
  | { ok: false; error: string }

const SKIN_RECORD_KEY = 'current'

type Listener = () => void

/**
 * 48u：游玩屏挂着时改「谱面皮肤」「谱面颜色」的两段式换层的参与方（纹理桥、渲染器、故事板……那些开局时按皮肤链装好、渲染帧里同步读的部件）。
 * 官方三个开关一变就 `TriggerSourceChanged`，皮肤化元素同一帧重新取图取色（`BeatmapSkinProvidingContainer.cs:44-46`）；浏览器解码图片是异步的，
 * 所以分两段：先按 `staged`（目标开关下的合成皮肤快照，`ComposedSkin.snapshot`）预载，`currentSkin` 期间继续答旧开关；全部参与方预载完，
 * 在同一个同步段里把开关换上、`onSkinChanged` 通知一次、再按登记顺序调各参与方的 `commit`——这中间没有渲染帧，画面不会一半新一半旧（票面已知偏离）。
 */
export interface SkinSwapParticipant {
  /** 按 `staged` 预载。不该抛（失败的部件由参与方自己按缺图处理）；抛了只记一条告警，不拦提交。 */
  prepare(staged: ComposedSkin): Promise<void>
  /** 提交：`currentSkin` 已经是目标开关、`onSkinChanged` 已经通知过之后同步调用。 */
  commit(staged: ComposedSkin): void
  /** 这一轮作废（又改了一次、离开游玩屏、皮肤层换了要重来），丢掉为 `staged` 预载的东西。 */
  abort?(staged: ComposedSkin): void
}

/** 两个影响画面的开关（「谱面打击音」不经 `SkinSource`，不参与换层）。 */
type VisualSwitches = Pick<ComposedSkinSwitches, 'beatmapSkins' | 'beatmapColours'>

export interface SkinStateController {
  /** 稳定对象引用——见文件头注释。 */
  currentSkin: ComposedSkin
  onSkinChanged(listener: Listener): () => void
  getImportedSkinName(): string | null
  /** 只改内存：把一份已经解析好的层套成玩家皮肤（渲染器与纹理桥的单测装夹具用）。不写库、不改选中；真正的导入是 `importSkin`。 */
  applyImportedSkin(skin: LegacySkinLayer, name: string): Promise<void>
  /** 只改内存：回到内置默认外观（同上，单测夹具用）。删库里的皮肤是 `deleteSkin`。 */
  clearImportedSkin(): void
  setBeatmapSkinLayer(layer: LegacySkinLayer | null): void
  setSkinSwitches(switches: Partial<ComposedSkinSwitches>): void
  /** currentSkin 此刻生效的三个开关（纹理与连击色读的就是它）。游玩屏挂着时「谱面皮肤」「谱面颜色」的改动预载完才到这里（48u）。 */
  getSkinSwitches(): ComposedSkinSwitches
  /** 16e：用户最后一次设的三个开关（含预载中、挂起中的）——界面显示、放行时读打击音开关用它；没有进行中的换层时与 `getSkinSwitches` 相同。 */
  getDesiredSkinSwitches(): ComposedSkinSwitches
  /** 16e：订阅「用户改了开关」（挂起期间也会响；不涉及纹理，纹理变化走 `onSkinChanged`）。 */
  onSkinSwitchesChanged(listener: Listener): () => void
  isSkinRestored(): boolean
  restoreCurrentSkin(): Promise<void>
  setSkinApplyDeferred(deferred: boolean): void
  /** 48u：登记两段式换层的参与方（见 `SkinSwapParticipant`）。`order` 小的先提交（纹理桥 0，消费纹理的 1）。换层进行中登记的，当场为这一轮预载，提交等它。返回注销函数。 */
  registerSkinSwapParticipant(participant: SkinSwapParticipant, order?: number): () => void
  /** 48u：等进行中的换层落定（提交或作废）；没有进行中的就立刻返回。单测与测试钩子用。 */
  whenSkinSwapSettled(): Promise<void>

  // ---- 39l：皮肤库 ----
  /** 订阅「库变了」（列表、选中、名字变了；不含纹理，纹理变化走 `onSkinChanged`）。设置页的列表读它。 */
  onLibraryChanged(listener: Listener): () => void
  /** 列表：内置、「随机」占位、用户皮肤按名字排序（`skinLibrary.ts` 的 `listSkins`）。 */
  getSkinList(): SkinEntry[]
  /** 当前选中的 id；设置里是 `''`、或指向库里已经没有的条目时按内置算。 */
  getSelectedSkinId(): string
  /** 皮肤的显示名（提示条里用）：用户皮肤是 `名字 (作者)`（48x，官方 `SkinInfo.ToString`），内置是文案表里的名字；
   *  库里没有这个 id 时是 `Unknown`（官方 `LookupSkinName`，`OsuGameBase.cs:439`）。 */
  getSkinDisplayName(id: string): string
  /** 导入一份 `.osk`：按官方规则定名字，判重（新增 / 复用 / 替换），写库。只进库、不切换：切换由调用方在用户点完成通知时交给 `selectSkin`
   *  （官方：`RealmArchiveModelImporter.cs:181-189`、`OsuGame.cs:1069`、`:677-688`），结果里的 `id` 就是交给它的。
   *  唯一的例外：被替换掉的恰是当前选中的那一套时，选中跟到新条目。写库失败不抛出（本会话照样能按 id 切过去）。 */
  importSkin(fileName: string, bytes: Uint8Array<ArrayBuffer>): Promise<ImportSkinResult>
  /** 切到某一套（`BUILTIN_SKIN_ID` 是内置）：改选中并出提示，画面套用（游玩中挂起到离开游玩）。找不到的 id 当内置。 */
  selectSkin(id: string): Promise<void>
  /** 删库里的一套；删的是当前这套就回到内置（官方 `SkinSection.cs:253-257`）。 */
  deleteSkin(id: string): Promise<void>
  /** 删库里的全部（300 设置页「删除全部皮肤」，官方 `Maintenance/SkinSettings.cs` 调 `SkinManager.Delete()`）：逐套走 `deleteSkin`，删到当前这套时选中先回内置；
   *  旧版单条记录一并删掉。返回是否真的删掉了东西（给设置页选提示用）。 */
  deleteAllSkins(): Promise<boolean>
  renameSkin(id: string, newName: string): Promise<void>
  /** 随机（官方 `SelectRandomSkin`）：候选含内置、不含当前；`rng` 返回 [0, 1)。 */
  selectRandomSkin(rng?: () => number): Promise<void>
  /** 上一个 / 下一个（官方 `SelectPreviousSkin` / `SelectNextSkin`），跳过「随机」，两端绕回。 */
  cycleSkin(dir: 1 | -1): Promise<void>
}

/** 皮肤包里的真文件（去掉目录条目）。fflate 解出来的字节都落在 `ArrayBuffer` 上，这里把类型收窄给 Web Crypto。 */
function oskFileList(files: ReadonlyMap<string, Uint8Array>): { path: string; bytes: Uint8Array<ArrayBuffer> }[] {
  return [...files].filter(([path]) => !path.endsWith('/')).map(([path, bytes]) => ({ path, bytes: bytes as Uint8Array<ArrayBuffer> }))
}

/**
 * 构造一份独立的皮肤状态机——公开 API 与之前的模块级函数逐字相同,唯一区别是把 `KvStore` 作为参数注入,
 * 不再在模块顶层直接 `createIdbStore()`。生产单例见文件底部;测试用内存假 store
 * 各自构造一份,互不干扰、互不污染真实 IndexedDB。
 * `skinRecordStore` 是旧版本的单条记录（只读它来迁移）；`library` 是 39l 的皮肤库。
 */
export function createSkinStateController(
  skinRecordStore: KvStore<StoredImportedSkin>,
  library: SkinLibraryStores,
): SkinStateController {
  const currentSkin = new ComposedSkin()
  // 32d 2a：连击色归一化接线（票面第 4 条）。`ComposedSkin.setComboColourNormalisationAmount` 是唯一的入口，本文件是唯一调用方。
  // 同步的三个时机：(a) 工厂创建时读一次单例；(b) 订阅设置键，设置页改值即刻生效；(c) 换皮肤时与 `restoreCurrentSkin` 的 finally。
  // (c) 必须有：`bindPersistence()` 开机灌入的持久化值走 `values.set`、不通知订阅者（`store.ts` 的 bindPersistence），
  // 而本工厂在模块加载时就跑了，早于 `bindPersistence`——只有恢复流程结束后再读一次，才拿得到持久化的值。
  function syncComboColourNormalisation(): void {
    currentSkin.setComboColourNormalisationAmount(getSetting(SETTINGS_SCHEMA.comboColourNormalisation))
  }
  syncComboColourNormalisation()
  subscribeSetting(SETTINGS_SCHEMA.comboColourNormalisation, (amount) => currentSkin.setComboColourNormalisationAmount(amount))
  const listeners = new Set<Listener>()

  /** 订阅"皮肤内容变化"（导入新皮肤 / 清空 / 谱面层更新 / 开关切换）。返回取消订阅函数。 */
  function onSkinChanged(listener: Listener): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  function notifySkinChanged(): void {
    for (const listener of listeners) listener()
  }

  const switchListeners = new Set<Listener>()
  function onSkinSwitchesChanged(listener: Listener): () => void {
    switchListeners.add(listener)
    return () => switchListeners.delete(listener)
  }

  let importedSkinName: string | null = null

  /** 39c 号票——竞态守卫用的序号,只挡**这一个**子情形:`restoreCurrentSkin` 的两次 `await` 期间,
   *  用户通过设置页显式换过皮肤(`selectSkin`——含替换当前这套时 `importSkin` 内部那一次——与 `deleteSkin` 删到正在用的那套，最终都落到 `selectSkin`，它在选中项真的变了时递增这个序号；
   *  `applyImportedSkin`/`clearImportedSkin` 也递增，但它们只是单测夹具的入口，设置页不调用，111)。
   *  `restoreCurrentSkin` 在开始异步读取之前先记下序号,读取完成后如果序号变了,说明这份来自持久化
   *  快照的恢复结果已经过期——套用它会用旧状态覆盖用户刚做的、更新的显式操作,探测到过期直接放弃
   *  套用。**它不覆盖"用户什么都没做、只是在 restore 完成前进了游玩"这个更常见的子情形**——那条
   *  路径靠 `App.svelte` 在切到游玩屏之前 `await restoreCurrentSkin()` 挡住（见该文件 leader 裁定
   *  2026-09-23 修复轮 1 item 1、`.scratch/rebuild/issues/39c-skin-reaches-everywhere.md` 第三节
   *  末尾"已知的、本票不必处理的"）：`restoreCurrentSkin` 本身不知道调用方有没有等它,这个序号守卫
   *  单独存在时不足以防住游玩中 `skinTextureBridge.ts` 的 `resolved` 缓存被清空、`getSkinTextureSync`
   *  抛错——这一点此前的注释误导性地把它算作守卫挡掉的后果,已改写。 */
  let explicitActionSeq = 0

  /** 当前已导入的玩家皮肤名字,`null` 代表没有导入任何皮肤(仍然是内置默认外观)。 */
  function getImportedSkinName(): string | null {
    return importedSkinName
  }

  /** 把一份玩家皮肤层套上去并通知纹理桥清缓存；`skin` 为 `null` 是回到内置默认外观。 */
  function setUserSkinNow(skin: LegacySkinLayer | null, name: string | null): void {
    currentSkin.setUserSkin(skin)
    syncComboColourNormalisation()
    importedSkinName = name
    notifySkinChanged()
    restartLiveSwap()
  }

  /**
   * 只改内存：把一份已经解析好的层套成玩家皮肤。39l 之前它同时把字节持久化成唯一的一条记录；
   * 现在持久化是 `importSkin` 的事（写进库；选中由 `selectSkin` 管），这里不写任何存储，只供渲染器与纹理桥的单测装夹具。
   * 不经过游玩中的挂起（设置页与单测都不在游玩中调它）。
   */
  async function applyImportedSkin(skin: LegacySkinLayer, name: string): Promise<void> {
    explicitActionSeq++
    setUserSkinNow(skin, name)
  }

  /** 只改内存：回到内置默认外观(谱面层不受影响)。同 `applyImportedSkin`，不碰库与选中。 */
  function clearImportedSkin(): void {
    explicitActionSeq++
    setUserSkinNow(null, null)
  }

  // ---- 39l：皮肤库 ----

  /** 库的索引（id → 索引条目）。启动时从 `meta` 读进来（`loadLibraryIndex`），之后每次改库同步改它。写盘失败的导入也在里面（本会话可用）。 */
  const index = new Map<string, StoredSkinMeta>()
  /** 本会话导入的层：已经解析好，选中它时不必再读字节重新解压；写盘失败的导入只靠它还能选。删库时一并删。 */
  const sessionLayers = new Map<string, LegacySkinLayer>()
  const libraryListeners = new Set<Listener>()
  /** 选择的序号：连按几次皮肤键时，只有最后一次的结果套用（前面的读字节还没回来就被超过了）。 */
  let selectSeq = 0

  function onLibraryChanged(listener: Listener): () => void {
    libraryListeners.add(listener)
    return () => libraryListeners.delete(listener)
  }

  function notifyLibraryChanged(): void {
    for (const listener of libraryListeners) listener()
  }

  function getSkinList(): SkinEntry[] {
    return listSkins([...index.values()].map((m) => ({ id: m.id, name: m.name, creator: m.creator })))
  }

  function getSelectedSkinId(): string {
    const stored = getSetting(SETTINGS_SCHEMA.currentSkinId)
    return stored === BUILTIN_SKIN_ID || index.has(stored) ? stored : BUILTIN_SKIN_ID
  }

  function getSkinDisplayName(id: string): string {
    if (id === BUILTIN_SKIN_ID) return builtinSkinName()
    const meta = index.get(id)
    return meta ? skinDisplayString(meta.name, meta.creator) : 'Unknown'
  }

  /** 读 `meta` 里全部条目进索引（不覆盖已经在内存里的）。 */
  async function loadLibraryIndex(): Promise<void> {
    for (const meta of await library.meta.values()) if (!index.has(meta.id)) index.set(meta.id, meta)
    notifyLibraryChanged()
  }

  /** 写一套：先字节、后索引，最后进内存索引。 */
  async function writeEntry(id: string, bytes: Uint8Array, meta: StoredSkinMeta): Promise<void> {
    // 显式拷贝成具体的 `ArrayBuffer`：不与调用方后续可能复用的 `bytes` 共享内存（`Uint8Array.buffer` 的类型是 `ArrayBufferLike`）。
    await library.raw.set(id, Uint8Array.from(bytes).buffer as ArrayBuffer)
    await library.meta.set(id, meta)
    index.set(id, meta)
    notifyLibraryChanged()
  }

  /** 回读：把存下的字节与索引读回来，重算判重的键。读不到或解不开返回 null。 */
  async function readbackKey(id: string): Promise<string | null> {
    const [rawBytes, meta] = await Promise.all([library.raw.get(id), library.meta.get(id)])
    if (!rawBytes || !meta) return null
    const loaded = loadOsk(new Uint8Array(rawBytes))
    if (!loaded.ok) return null
    return skinIdentityKey({ name: meta.name, creator: meta.creator, files: oskFileList(loaded.files) })
  }

  /** 只删存储里的两条（先索引、后字节：中途失败最多留下无人引用的字节，不会留下指向空字节的索引）。失败已由存储边界上报，这里不再抛。 */
  async function removeStored(id: string): Promise<void> {
    await library.meta.del(id).catch(() => {})
    await library.raw.del(id).catch(() => {})
  }

  /** 删一套：存储与内存都删。 */
  async function removeEntry(id: string): Promise<void> {
    await removeStored(id)
    index.delete(id)
    sessionLayers.delete(id)
    notifyLibraryChanged()
  }

  /** 写入并回读核对；任何一步失败，清掉写了一半的存储，返回 false（内存里的索引条目由调用方决定留不留）。 */
  async function persistEntry(id: string, bytes: Uint8Array, meta: StoredSkinMeta): Promise<boolean> {
    try {
      await writeEntry(id, bytes, meta)
      if ((await readbackKey(id)) === meta.key) return true
    } catch {
      // 写盘失败已由存储边界上报。
    }
    await removeStored(id)
    return false
  }

  /** 选中的那一套的层：内置是 `null`；用户皮肤先找本会话解析过的，没有就读字节解压。读不出来返回 undefined。 */
  async function loadSkinLayer(id: string): Promise<{ skin: LegacySkinLayer | null; name: string | null } | undefined> {
    if (id === BUILTIN_SKIN_ID) return { skin: null, name: null }
    const name = index.get(id)?.name ?? null
    const cached = sessionLayers.get(id)
    if (cached) return { skin: cached, name }
    try {
      const rawBytes = await library.raw.get(id)
      if (!rawBytes) return undefined
      const loaded = loadOsk(new Uint8Array(rawBytes))
      return loaded.ok ? { skin: loaded.skin, name } : undefined
    } catch {
      return undefined
    }
  }

  /** 套用一套玩家皮肤；游玩中挂起到离开游玩（见 `setSkinApplyDeferred`）。 */
  function applyUserSkin(skin: LegacySkinLayer | null, name: string | null): void {
    if (applyDeferred) {
      pendingUserSkin = { skin, name }
      return
    }
    setUserSkinNow(skin, name)
  }

  async function selectSkin(id: string): Promise<void> {
    const target = id === BUILTIN_SKIN_ID || index.has(id) ? id : BUILTIN_SKIN_ID
    const previous = getSelectedSkinId()
    // 比的是设置里存的原值：从未选过（''）时明确选内置，要把内置的 id 存下来（`skinLibrary.ts` 头注释）。
    if (target === getSetting(SETTINGS_SCHEMA.currentSkinId)) return
    explicitActionSeq++
    const seq = ++selectSeq
    // 先改选中：提示条（`currentSkinId` 是追踪项）立刻出，连按皮肤键时下一次也从这里算起。
    setSetting(SETTINGS_SCHEMA.currentSkinId, target)
    notifyLibraryChanged()
    const loaded = await loadSkinLayer(target)
    if (seq !== selectSeq) return // 后面又选了别的，以后面的为准
    if (!loaded) {
      // 字节读不出来（另一个标签页删了它、存储损坏）：选中退回原来的，画面不动。
      setSetting(SETTINGS_SCHEMA.currentSkinId, previous)
      notifyLibraryChanged()
      return
    }
    applyUserSkin(loaded.skin, loaded.name)
  }

  async function importSkin(fileName: string, bytes: Uint8Array<ArrayBuffer>): Promise<ImportSkinResult> {
    const loaded = loadOsk(bytes)
    if (!loaded.ok) return { ok: false, error: loaded.error }
    const { name, creator } = skinImportName({ iniName: loaded.name, iniCreator: loaded.creator, archiveFileName: fileName })
    const files = oskFileList(loaded.files)
    const key = await skinIdentityKey({ name, creator, files })
    const digests = await fileDigests(files)
    const decision = dedupeDecision([...index.values()], { key, files: digests })
    if (decision.kind === 'reuse') {
      const reused = index.get(decision.id)
      return { ok: true, name: reused?.name ?? name, displayName: getSkinDisplayName(decision.id), outcome: 'reuse', id: decision.id }
    }
    const id = generateId()
    const meta: StoredSkinMeta = { id, name, creator, key, files: digests, importedAt: Date.now() }
    // 内存先有：写盘失败（配额满、隐私模式）也不拦住这局按 id 切到刚导入的皮肤，只是刷新后没有它。
    sessionLayers.set(id, loaded.skin)
    index.set(id, meta)
    const persisted = await persistEntry(id, bytes, meta)
    // 不切换时列表照样要刷新；但被替换掉的恰是当前选中的那一套时，选中必须跟到新的这条，否则旧条目一删选中就指着不存在的记录、退回内置。
    if (decision.kind === 'replace' && getSelectedSkinId() === decision.id) await selectSkin(id)
    else notifyLibraryChanged()
    // 替换：新的写好、回读、选中之后，最后才删旧的；新的没写成就保留旧的。
    if (persisted && decision.kind === 'replace') await removeEntry(decision.id)
    return { ok: true, name, displayName: skinDisplayString(name, creator), outcome: decision.kind, id }
  }

  async function deleteSkin(id: string): Promise<void> {
    if (!index.has(id)) return
    const wasCurrent = getSelectedSkinId() === id
    // 先回内置再删：删的是当前这套时，不让选中指着一条已经没了的记录。
    if (wasCurrent) await selectSkin(BUILTIN_SKIN_ID)
    await removeEntry(id)
  }

  /**
   * 旧版本的单条记录也要删：迁移没成功（解不开等）时它还留着，不删的话下次启动会把它迁回来，等于「删不掉」。
   * 先删旧记录：中途失败时，用户要删的那一条不会在重启后又冒出来。返回是否真的删掉了东西（库里有皮肤，或旧记录还在）。
   */
  async function deleteAllSkins(): Promise<boolean> {
    const hadLegacy = (await skinRecordStore.get(SKIN_RECORD_KEY)) !== undefined
    await skinRecordStore.del(SKIN_RECORD_KEY)
    const ids = [...index.keys()]
    for (const id of ids) await deleteSkin(id)
    return ids.length > 0 || hadLegacy
  }

  async function renameSkin(id: string, newName: string): Promise<void> {
    const meta = index.get(id)
    if (!meta) return
    const renamed: StoredSkinMeta = { ...meta, name: newName }
    index.set(id, renamed)
    if (getSelectedSkinId() === id) importedSkinName = newName
    notifyLibraryChanged()
    await library.meta.set(id, renamed).catch(() => {})
  }

  function selectRandomSkin(rng: () => number = Math.random): Promise<void> {
    return selectSkin(pickRandomSkinId(getSkinList(), getSelectedSkinId(), rng))
  }

  function cycleSkin(dir: 1 | -1): Promise<void> {
    return selectSkin(cycleSkinId(getSkinList(), getSelectedSkinId(), dir))
  }

  /**
   * 旧版本的单条记录迁移成库里的一条（票面裁定 10、A 段审查裁定 2）：写进库、回读核对、设成选中（用户从没选过时）、最后才删旧记录。
   * 任何一步失败，旧记录原样保留，下次启动重来；重复执行幂等（库里已有同键的就不再写）。步骤的计划与失败去向在 `skinLibrary.ts`。
   * 旧记录没有原文件名，名字用它存下的名字，作者用 `loadOsk` 从存下的字节里读出的 skin.ini 作者（空的是 `Unknown`）。
   */
  async function migrateLegacyRecord(): Promise<void> {
    const legacy = await skinRecordStore.get(SKIN_RECORD_KEY)
    if (!legacy) return
    const bytes = new Uint8Array(legacy.data)
    const loaded = loadOsk(bytes)
    if (!loaded.ok) return // 解不开：旧记录原样保留（与改前一致，失败不删）
    const creator = loaded.creator || UNKNOWN_CREATOR
    const files = oskFileList(loaded.files)
    const key = await skinIdentityKey({ name: legacy.name, creator, files })
    const meta: Omit<StoredSkinMeta, 'id'> = { name: legacy.name, creator, key, files: await fileDigests(files), importedAt: legacy.importedAt }
    // 选中是 `''` 才算用户没选过，才设成迁来的这一条；用户在这之前导入、切换过（包括明确选了内置）的，不拿迁来的覆盖他的选择（计划里判）。
    const plan = planMigration({ legacyKey: key, library: [...index.values()], selectedId: getSetting(SETTINGS_SCHEMA.currentSkinId), newId: generateId() })
    await runMigrationPlan(plan, {
      write: (id) => writeEntry(id, bytes, { ...meta, id }),
      readback: readbackKey,
      remove: removeEntry,
      select: async (id) => {
        setSetting(SETTINGS_SCHEMA.currentSkinId, id)
        notifyLibraryChanged()
      },
      deleteLegacy: () => skinRecordStore.del(SKIN_RECORD_KEY),
    })
  }

  /** 谱面层——进入游玩时由 `Gameplay.svelte` 调用,离开时传 `null` 清空(不清空会让下一局没有
   *  自带素材的谱面继续"继承"上一局的贴图,`ComposedSkin.setBeatmapLayer` 头注释已经写过这条)。 */
  function setBeatmapSkinLayer(layer: LegacySkinLayer | null): void {
    currentSkin.setBeatmapLayer(layer)
    notifySkinChanged()
    restartLiveSwap()
  }

  /** 三个合成开关写进设置键（51 R2 P2-44）；设置单例自己负责落盘。 */
  function persistSwitches(switches: ComposedSkinSwitches): void {
    setSetting(SETTINGS_SCHEMA.beatmapSkinsEnabled, switches.beatmapSkins)
    setSetting(SETTINGS_SCHEMA.beatmapColoursEnabled, switches.beatmapColours)
    setSetting(SETTINGS_SCHEMA.beatmapHitsoundsEnabled, switches.beatmapHitsounds)
  }

  /** 设置里存着的三个开关。开机灌入的值不通知订阅者（`store.ts` 的 `bindPersistence`），而本工厂在模块加载时就跑了，所以恢复时现读。 */
  function storedSwitches(): ComposedSkinSwitches {
    return {
      beatmapSkins: getSetting(SETTINGS_SCHEMA.beatmapSkinsEnabled),
      beatmapColours: getSetting(SETTINGS_SCHEMA.beatmapColoursEnabled),
      beatmapHitsounds: getSetting(SETTINGS_SCHEMA.beatmapHitsoundsEnabled),
    }
  }

  /** 三个合成开关(谱面皮肤/谱面颜色/谱面打击音)——设置页 UI 调这个,持久化到设置键。 */
  function setSkinSwitches(switches: Partial<ComposedSkinSwitches>): void {
    if (applyDeferred) {
      // 16e：过渡屏右栏与回放设置面板（官方游玩前设置组）在游玩屏挂着时也能改这三个开关。此时渲染器的纹理已经预载完，直接换开关并 `notifySkinChanged()`
      // 会清纹理桥的缓存，渲染帧里同步取纹理就抛 `not preloaded`（回放里点「谱面打击音」实测过，followpoint）。
      // 48u：官方即时生效（`BeatmapSkinProvidingContainer.cs:44-46`），所以「谱面皮肤」「谱面颜色」走两段式换层（`startLiveSwap`）：参与方按目标开关预载完才换上。
      // 「谱面打击音」不经 SkinSource、不涉及贴图与颜色，直接记进 currentSkin（不通知纹理）；`Gameplay` 放行时读 `getDesiredSkinSwitches` 交给采样播放器。
      // 挂起中的恢复结果（`pendingSwitches`）把这次改动并进去：离开游玩屏套用它时不能把用户刚改的值盖回去。
      const desired = { ...getDesiredSkinSwitches(), ...switches }
      if (pendingSwitches) pendingSwitches = { ...pendingSwitches, ...switches }
      if (switches.beatmapHitsounds !== undefined) currentSkin.setSwitches({ beatmapHitsounds: switches.beatmapHitsounds })
      const live = currentSkin.getSwitches()
      const base: VisualSwitches = liveSwap?.target ?? live
      const next: VisualSwitches = { beatmapSkins: switches.beatmapSkins ?? base.beatmapSkins, beatmapColours: switches.beatmapColours ?? base.beatmapColours }
      if (!sameVisual(next, base)) {
        if (sameVisual(next, live)) endLiveSwap() // 改回了画面上正在用的开关：进行中的那一轮作废，什么也不用换
        else startLiveSwap(next)
      }
      persistSwitches(desired)
      for (const listener of switchListeners) listener()
      return
    }
    currentSkin.setSwitches(switches)
    notifySkinChanged()
    for (const listener of switchListeners) listener()
    persistSwitches(currentSkin.getSwitches())
  }

  function getSkinSwitches(): ComposedSkinSwitches {
    return currentSkin.getSwitches()
  }

  function getDesiredSkinSwitches(): ComposedSkinSwitches {
    if (pendingSwitches) return { ...pendingSwitches }
    return liveSwap ? { ...currentSkin.getSwitches(), ...liveSwap.target } : currentSkin.getSwitches()
  }

  function sameVisual(a: VisualSwitches, b: VisualSwitches): boolean {
    return a.beatmapSkins === b.beatmapSkins && a.beatmapColours === b.beatmapColours
  }

  // ---- 48u：两段式换层（见 `SkinSwapParticipant`） ----

  /** 登记的参与方，按 `order` 稳定排序（提交顺序）。 */
  const participants: { participant: SkinSwapParticipant; order: number }[] = []

  interface LiveSwap {
    readonly target: VisualSwitches
    readonly staged: ComposedSkin
    /** 为这一轮预载过的参与方（登记过、没注销的）。 */
    readonly members: Set<SkinSwapParticipant>
    readonly prepares: Promise<void>[]
    readonly done: Promise<void>
    readonly finish: () => void
  }

  /** 进行中的换层；同一时刻至多一轮。 */
  let liveSwap: LiveSwap | null = null

  function prepareFor(swap: LiveSwap, participant: SkinSwapParticipant): void {
    swap.members.add(participant)
    swap.prepares.push(
      participant.prepare(swap.staged).catch((err: unknown) => {
        console.warn('[currentSkin] a skin swap participant failed to prepare; committing anyway', err)
      }),
    )
  }

  /** 开一轮换到 `target` 的换层（先作废进行中的那一轮）。 */
  function startLiveSwap(target: VisualSwitches): void {
    endLiveSwap()
    let finish!: () => void
    const done = new Promise<void>((resolve) => {
      finish = resolve
    })
    const swap: LiveSwap = { target, staged: currentSkin.snapshot(target), members: new Set(), prepares: [], done, finish }
    liveSwap = swap
    for (const { participant } of participants) prepareFor(swap, participant)
    void runLiveSwap(swap)
  }

  async function runLiveSwap(swap: LiveSwap): Promise<void> {
    // 预载期间登记进来的参与方会往 `prepares` 里追加，等到不再变长为止。
    let settled = -1
    while (settled !== swap.prepares.length) {
      settled = swap.prepares.length
      await Promise.all(swap.prepares)
    }
    if (liveSwap !== swap) return // 作废了（`endLiveSwap` 已经 finish）
    liveSwap = null
    // 同一个同步段：换开关 → 通知一次（纹理桥清掉旧缓存、mania 代数加一……）→ 按登记顺序提交（纹理桥换上预载好的、渲染器换上新部件）。
    currentSkin.setSwitches(swap.target)
    notifySkinChanged()
    for (const { participant } of participants) {
      if (!swap.members.has(participant)) continue
      try {
        participant.commit(swap.staged)
      } catch (err) {
        console.error('[currentSkin] a skin swap participant failed to commit', err)
      }
    }
    swap.finish()
  }

  /** 作废进行中的那一轮（没有就什么也不做）。 */
  function endLiveSwap(): void {
    const swap = liveSwap
    if (!swap) return
    liveSwap = null
    for (const participant of swap.members) participant.abort?.(swap.staged)
    swap.finish()
  }

  /** 皮肤层在换层进行中变了（`setBeatmapSkinLayer`、套用玩家皮肤）：快照过期，按同一个目标重开一轮。 */
  function restartLiveSwap(): void {
    if (liveSwap) startLiveSwap(liveSwap.target)
  }

  function registerSkinSwapParticipant(participant: SkinSwapParticipant, order = 1): () => void {
    let i = participants.length
    while (i > 0 && participants[i - 1]!.order > order) i--
    participants.splice(i, 0, { participant, order })
    if (liveSwap) prepareFor(liveSwap, participant)
    return () => {
      const at = participants.findIndex((p) => p.participant === participant)
      if (at >= 0) participants.splice(at, 1)
      liveSwap?.members.delete(participant)
    }
  }

  async function whenSkinSwapSettled(): Promise<void> {
    while (liveSwap) await liveSwap.done
  }

  /** 39c-manage 修复轮 2（leader 裁定 2026-09-23 item 1）——核实方复核证明修复轮 1 的 3000ms
   *  超时兜底没有关掉竞态，只是把窗口从"恢复比进游玩慢"收窄成了"恢复比 3000ms 慢"：恢复超过
   *  超时之后，`App.svelte` 照样放行进游玩，晚到的 `restoreCurrentSkin()` 完成时照样立刻
   *  `setUserSkin` + `notifySkinChanged()`，游玩中同步取纹理的调用方抛 `not preloaded`，或者更
   *  隐蔽地——纹理按预加载时的默认状态渲染、连击色却实时读到了刚套用的玩家皮肤,一个物件上混出
   *  两套皮肤的半态（复核方 `.tmp/v-39cs-verify/v39cs-r1.spec.ts` 的 C2 探针，`r1-c2-repeat0.png`
   *  实拍到过）。这个挂起开关只挡**这一种来源**——`restoreCurrentSkin()` 读到的持久化恢复结果；
   *  设置页的显式 `importSkin`/`selectSkin`/`deleteSkin`（39l；`applyImportedSkin`/`clearImportedSkin` 仅单测夹具用）在游玩中本来就打不开设置页（`App.svelte`
   *  `settingsOpen && screen.name !== 'play'`），不需要也不应该被这个开关挡。 */
  let applyDeferred = false
  /** 挂起期间收到的玩家皮肤（恢复结果，或 39l 起游玩中按皮肤键切到的那一套；`skin` 为 `null` 是回内置）——
   *  `currentSkin.setUserSkin`/`importedSkinName` 都不在挂起期间改动,
   *  所以纹理与连击色全程读到的是挂起前的旧状态（通常是构造时的默认皮肤），不会出现"纹理默认、
   *  连击色玩家"这种半态。后收到的覆盖先收到的。退出游玩、`setSkinApplyDeferred(false)` 时才一次性套用 + 通知——那时
   *  `Gameplay` 的帧循环已经停了（21e D316：离开游玩的每条路径都先 `stopFrameLoop()`），清空
   *  `skinTextureBridge.ts` 的缓存是安全的；注意 `Gameplay` 卸载是异步的（`GameplayMenu` 淡出 200 ms 里它还挂着），
   *  安全靠的是「帧循环已停」，不是「已经不在游玩里」。 */
  let pendingUserSkin: { skin: LegacySkinLayer | null; name: string | null } | null = null
  /** 39c-manage 修复轮 3（leader 裁定 2026-09-23，核实方复核第 2 轮 R3）——挂起开关此前只包住了
   *  上面那半（导入的皮肤），`restoreCurrentSkin` 第一段读三个合成开关完全不看 `applyDeferred`。
   *  `ComposedSkin` 的连击色实时读开关状态、不经过 `skinTextureBridge.ts` 的缓存，所以开关一旦在
   *  游玩中途生效，同一个物件会立刻换一套颜色来源，不需要任何 `notifySkinChanged()` 就能看见
   *  （复核方 D4：关掉「谱面连击色」、谱面带自己的 Combo1，开关读取慢于超时时同一个圈在同一相位
   *  从谱面红变成默认皮肤橙，2/2 复现，`r2-d4-ring-before-after.png`）。修法与皮肤那半同构：挂起
   *  期间只记下来,不调用 `currentSkin.setSwitches`。 */
  let pendingSwitches: ComposedSkinSwitches | null = null

  /** `App.svelte` 进游玩屏（`screen.name === 'play'`）之前调 `true`，离开游玩屏（回选歌/结算）
   *  时调 `false`。传 `false` 时如果有挂起的开关和/或恢复结果，当场套用。**这一刻不等于「已经不在游玩里」**：
   *  `GameplayMenu` 淡出的 200 ms 里 `Gameplay` 还挂着，结算切换后到下一次 flush 之前也挂着。清缓存安全靠的是
   *  离开游玩的每条路径都先停掉 `Gameplay` 的帧循环（21e D316：`requestQuit` 与 `finishRun` 调 `stopFrameLoop()`），
   *  所以没有任何帧会在清空之后去同步取纹理。**两者一起只
   *  `notifySkinChanged()` 一次**（leader 裁定原话："别让两次通知之间出现半态"）：分两次通知的话，
   *  两次通知之间会有一帧读到"开关已经是新的、皮肤还是挂起前的旧的"（或反过来）这种半态,
   *  跟游玩中途换颜色来源是同一类问题,只是换到了退出游玩的那一刻。 */
  function setSkinApplyDeferred(deferred: boolean): void {
    applyDeferred = deferred
    if (deferred) return
    let changed = false
    // 48u：换层还在预载就离开了游玩屏：这一轮作废，目标开关直接套用（帧循环已停，同挂起的恢复结果），与下面两半合在同一次通知里。
    const swap = liveSwap
    if (swap) {
      endLiveSwap()
      currentSkin.setSwitches(swap.target)
      changed = true
    }
    if (pendingSwitches) {
      currentSkin.setSwitches(pendingSwitches)
      pendingSwitches = null
      changed = true
    }
    if (pendingUserSkin) {
      const result = pendingUserSkin
      pendingUserSkin = null
      currentSkin.setUserSkin(result.skin)
      importedSkinName = result.name
      changed = true
    }
    if (changed) notifySkinChanged()
  }

  /**
   * 应用启动时调用一次(`App.svelte`):从 IndexedDB 恢复已导入的皮肤字节、从设置读回三个开关——验收条件 4
   * "刷新页面后导入的皮肤仍生效"。任何一步失败(记录损坏、`loadOsk` 解不开、IndexedDB 打不开)都
   * 静默回落到"没有导入皮肤 / 默认开关",不抛错、不阻塞应用启动——皮肤缺席或加载失败时玩法必须
   * 完全不受影响,这条是 `SkinSource` 接口本身的硬约束(`types.ts` 头注释),恢复逻辑不能例外。
   */
  let restored = false

  /** 恢复是否已经跑完（无论恢复出了什么结果）——e2e 与"进入游玩前必须等皮肤状态稳定"的调用方用
   *  这个信号，而不是猜一个固定延迟。`App.svelte` 把它包成 `window.__owSkinRestored`（惯例见该文件）。
   *  必须在 `restoreCurrentSkin()` 的 promise resolve 之前设为 true——两者在同一个 microtask 队列里
   *  顺序执行，调用方 `await restoreCurrentSkin()` 之后读到的一定是 true。 */
  function isSkinRestored(): boolean {
    return restored
  }

  async function restoreCurrentSkin(): Promise<void> {
    const seqAtStart = explicitActionSeq
    try {
      try {
        const resolved = storedSwitches()
        // 挂起开关（见 `setSkinApplyDeferred` 头注释「修复轮 3」）：跟皮肤那半同一条判据——读的是
        // **此刻**的 `applyDeferred`，不是本函数开始时的快照。
        if (applyDeferred) {
          pendingSwitches = resolved
        } else {
          currentSkin.setSwitches(resolved)
          // 39c-manage 修复轮 4（leader 裁定 2026-09-23，复核第 3 轮附带观察，39b 起就有）：这里
          // 此前不调用 `notifySkinChanged()`——设置页的三个开关勾选框只在挂载时读一次
          // （`SettingsScreen.svelte` 的 `initialSkinSwitches`），如果设置页在这次恢复完成**之前**
          // 就已经打开，看到的是挂载时的旧值,恢复完成后也不会刷新,直到用户自己去点一下开关或刷新
          // 页面。跟皮肤名字那半同一条既有约定（设置页的 `importSkin`/`selectSkin`/`deleteSkin`——39l 之前是 `applyImportedSkin`/`clearImportedSkin`——都会通知,
          // `SettingsScreen.svelte` 订阅 `onSkinChanged` 保持同步）——开关这半原来漏掉了。
          notifySkinChanged()
        }
      } catch {
        // 保留构造时的默认开关。
      }

      try {
        // 39l：先读库的索引，再把旧版本的单条记录迁进来（迁移可能设选中），最后套用选中的那一套。
        await loadLibraryIndex()
        await migrateLegacyRecord()
        const id = getSelectedSkinId()
        // 内置：构造时就是内置外观，没有要套用的东西；新增的库条目已经由 loadLibraryIndex 通知了设置页。
        if (id === BUILTIN_SKIN_ID) return
        const loaded = await loadSkinLayer(id)
        if (!loaded) return
        // 竞态守卫（见 `explicitActionSeq` 定义处注释）：上面几次 `await` 期间,如果用户已经通过
        // 设置页显式导入、切换或清空过皮肤,`explicitActionSeq` 会变——这份持久化快照已经过期,放弃套用,
        // 让内存里更新的显式状态保持原样。不这样做的后果是:较早发起、较晚 resolve 的恢复请求会用
        // 陈旧字节把用户刚做的操作覆盖回去,并且触发一次不必要的 `notifySkinChanged()`。
        if (explicitActionSeq !== seqAtStart) return
        // 挂起开关（见 `setSkinApplyDeferred` 头注释）：`applyUserSkin` 读的是**此刻**的 `applyDeferred`,
        // 不是 `restoreCurrentSkin` 开始时的快照——只要套用发生的那一刻不在游玩里就是安全的,
        // 跟这次恢复是什么时候发起的无关。
        applyUserSkin(loaded.skin, loaded.name)
      } catch {
        // 保留"没有导入皮肤"的状态。
      }
    } finally {
      // 39b 号票核实方指出的竞态：慢速 IndexedDB 读取有可能在用户已经进入游玩、纹理已经预加载
      // 完毕之后才 resolve——`notifySkinChanged()` 会清空 `skinTextureBridge.ts` 的 `resolved`
      // 缓存，届时任何 `getSkinTextureSync()` 都会抛错。39c-manage 修复轮 1（leader 裁定
      // 2026-09-23 item 1）之前这里是纯 fire-and-forget；`App.svelte` 现在切到游玩屏之前会 `await`
      // 启动时那次调用的 promise（3000ms 超时兜底,防真正卡死的 IndexedDB 拖垮整个游玩入口）——
      // 这只堵住了"恢复快于超时"这一半窗口，超时之后照样放行进游玩，晚到的恢复原样触发
      // `notifySkinChanged()`（修复轮 1 的核实方复核抓到，`v39cs-r1.spec.ts` 的 C2）。修复轮 2
      // 补上另一半：`applyDeferred`/`pendingRestoreResult`（见 `setSkinApplyDeferred` 头注释）——
      // 游玩中恢复完成不再立刻套用/通知，挂起到离开游玩屏才套用。修复轮 3 又补上三个合成开关那半
      // （`pendingSwitches`）——开关此前完全不看 `applyDeferred`，连击色实时读开关状态、不经过
      // 缓存，游玩中途照样能换颜色来源（核实方复核第 2 轮 R3）。两半现在共用同一个 `applyDeferred`
      // 判据、退出游玩时一起套用、只通知一次，这条窗口才算真正堵上。
      // `finally` 保证不管上面两段 try 走哪条分支（含提前 return），`restored` 都会被置真——
      // `isSkinRestored()`/`__owSkinRestored()` 仍然保留：一是给 e2e 一个可观测信号（不用猜固定
      // 延迟），二是防御 `App.svelte` 之外将来新增的、没有走那条 await 的入口重新踩上同一条竞态
      // 窗口（那种入口如果也不调 `setSkinApplyDeferred`，挂起机制同样保护不到它，仍需自己接线）。
      // 32d 2a：连击色归一化在这里再同步一次（见工厂处的注释）；放在 finally 里，不管上面哪条分支返回都会执行。
      syncComboColourNormalisation()
      restored = true
    }
  }

  return {
    currentSkin,
    onSkinChanged,
    getImportedSkinName,
    applyImportedSkin,
    clearImportedSkin,
    setBeatmapSkinLayer,
    setSkinSwitches,
    getSkinSwitches,
    getDesiredSkinSwitches,
    onSkinSwitchesChanged,
    isSkinRestored,
    restoreCurrentSkin,
    setSkinApplyDeferred,
    registerSkinSwapParticipant,
    whenSkinSwapSettled,
    onLibraryChanged,
    getSkinList,
    getSelectedSkinId,
    getSkinDisplayName,
    importSkin,
    selectSkin,
    deleteSkin,
    deleteAllSkins,
    renameSkin,
    selectRandomSkin,
    cycleSkin,
  }
}

/** 旧版本的单条记录：39l 起只读它来迁移，不再写。 */
const skinRecordStore: KvStore<StoredImportedSkin> = createIdbStore<StoredImportedSkin>('osu-web-skin', 'imported')
const skinLibraryStores: SkinLibraryStores = {
  raw: createIdbStore<ArrayBuffer>('osu-web-skin-library', 'skins'),
  meta: createIdbStore<StoredSkinMeta>('osu-web-skin-library-meta', 'meta'),
}

/** 生产单例——真正落 IndexedDB。测试不复用它,见文件头注释。 */
const production = createSkinStateController(skinRecordStore, skinLibraryStores)

/** 全 app 唯一实例——见文件头注释。 */
export const currentSkin = production.currentSkin
export const onSkinChanged = production.onSkinChanged
export const getImportedSkinName = production.getImportedSkinName
export const applyImportedSkin = production.applyImportedSkin
export const clearImportedSkin = production.clearImportedSkin
export const setBeatmapSkinLayer = production.setBeatmapSkinLayer
export const setSkinSwitches = production.setSkinSwitches
export const getSkinSwitches = production.getSkinSwitches
export const getDesiredSkinSwitches = production.getDesiredSkinSwitches
export const onSkinSwitchesChanged = production.onSkinSwitchesChanged
export const isSkinRestored = production.isSkinRestored
export const restoreCurrentSkin = production.restoreCurrentSkin
export const setSkinApplyDeferred = production.setSkinApplyDeferred
export const registerSkinSwapParticipant = production.registerSkinSwapParticipant
export const whenSkinSwapSettled = production.whenSkinSwapSettled
export const onLibraryChanged = production.onLibraryChanged
export const getSkinList = production.getSkinList
export const getSelectedSkinId = production.getSelectedSkinId
export const getSkinDisplayName = production.getSkinDisplayName
export const importSkin = production.importSkin
export const selectSkin = production.selectSkin
export const deleteSkin = production.deleteSkin
export const deleteAllSkins = production.deleteAllSkins
export const renameSkin = production.renameSkin
export const selectRandomSkin = production.selectRandomSkin
export const cycleSkin = production.cycleSkin
