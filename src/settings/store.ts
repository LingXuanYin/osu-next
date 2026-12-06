// 32 号票：设置单例——全仓设置值的运行期真值来源。CLAUDE.md「单例是真值来源，持久化只是桥接」
// 与 draft `10-settings-i18n.md` §2.1「两种桥接模式二选一」的落地。本模块自己完全不知道
// IndexedDB／`kvStore.ts` 的存在——`bindPersistence()` 是唯一桥接点，只应在应用启动壳层调用一次
// （开机读一遍 KV 灌入单例，随后订阅单例变更、防抖写回）。
//
// **访问方式硬性约束**（见 `schema.ts` 头注释）：外部一律传整个 `SETTINGS_SCHEMA.xxx` 定义对象，
// 不传字符串字面量。本文件内部用 `def.key` 取出真正的存储键字符串，这是全仓唯一允许读取
// `SettingDefinition.key` 字段的地方之外的另一处——`bindPersistence()` 内部按 `SETTINGS_SCHEMA`
// 的 key 遍历，同样只经由 `Object.keys(SETTINGS_SCHEMA)` 动态取得，不手写任何具体键名。

import { SETTINGS_SCHEMA, type SettingDefinition, type SettingKey } from './schema.ts'

type Listener = (value: unknown) => void

const values = new Map<SettingKey, unknown>(
  (Object.keys(SETTINGS_SCHEMA) as SettingKey[]).map((key) => [key, SETTINGS_SCHEMA[key].default]),
)
const listeners = new Map<SettingKey, Set<Listener>>()

function rawGet(key: SettingKey): unknown {
  return values.get(key)
}

function rawSet(key: SettingKey, value: unknown): void {
  values.set(key, value)
  for (const listener of listeners.get(key) ?? []) listener(value)
}

function rawSubscribe(key: SettingKey, listener: Listener): () => void {
  let set = listeners.get(key)
  if (!set) {
    set = new Set()
    listeners.set(key, set)
  }
  set.add(listener)
  return () => {
    set!.delete(listener)
  }
}

// **为什么这三个函数按 `T`（值类型）泛型，不按 `K extends SettingKey`**：早期版本试过
// `getSetting<K extends SettingKey>(def: SettingsSchema[K]): SettingValue<K>`，传一个具体的
// `SETTINGS_SCHEMA.fpsMeterEnabled` 进去时 TS 没法从"索引访问类型" `SettingsSchema[K]` 反推出
// `K` 的具体字面量，退化成 `K = SettingKey`（全部键的并集），于是 `SettingValue<K>` 变成"所有
// 设置值类型的并集"，调用方拿到的返回值类型形同虚设、且 `setSetting` 会拒绝一切具体类型的实参。
// 直接按 `SettingDefinition<T>` 的 `T` 泛型化则没有这个问题——`T` 从实参对象的具体类型
// （比如 `SettingDefinition<boolean>`）直接读出，不需要反向查表。

/** 读当前值（单例，不是持久化层，永远同步返回）。 */
export function getSetting<T>(def: SettingDefinition<T>): T {
  return rawGet(def.key as SettingKey) as T
}

/** 写入新值并立即通知所有订阅者——「设置改动即时生效」的唯一实现点：任何驱动单例/画面的消费者
 *  都应该订阅这里，而不是自己再轮询一遍持久化层。 */
export function setSetting<T>(def: SettingDefinition<T>, value: T): void {
  rawSet(def.key as SettingKey, value)
}

/** 订阅某个设置键的变更。返回取消订阅函数。不会在订阅的瞬间立即回调一次当前值——需要当前值请先
 *  `getSetting()` 读一遍，再订阅后续变更（与 `AudioClock.ts` 等既有单例模块的订阅约定一致）。 */
export function subscribeSetting<T>(def: SettingDefinition<T>, listener: (value: T) => void): () => void {
  return rawSubscribe(def.key as SettingKey, listener as Listener)
}

/** 仅供测试用：把所有设置值重置回编译期默认值、清空全部订阅者。真实运行期代码不得调用——
 *  这不是「恢复出厂设置」功能（那是改键模块自己的 `reconcileSlots`/差量清空，作用域也更窄），
 *  这里重置的是**运行期单例整体**，用于让每条测试互不污染彼此的全局状态。 */
export function resetSettingsStoreForTest(): void {
  for (const key of Object.keys(SETTINGS_SCHEMA) as SettingKey[]) {
    values.set(key, SETTINGS_SCHEMA[key].default)
  }
  listeners.clear()
}

// ---------------------------------------------------------------------------------------------
// 持久化桥接（draft §2.1 模式 1：「持久化桥接只发生在应用启动壳层」）
// ---------------------------------------------------------------------------------------------

/** `bindPersistence()` 需要的最小 KV 接口——形状故意与 `src/storage/kvStore.ts` 的 `KvStore<T>`
 *  兼容（`get`/`set` 两个方法，`T = unknown`），但本文件不 import 那个类型，避免设置模块与
 *  谱面库模块之间产生不必要的类型耦合；调用方（应用启动壳层）传一个
 *  `createIdbStore<unknown>('settings', 'kv')` 进来即可直接满足这个接口。 */
export interface SettingsKvStore {
  get(key: string): Promise<unknown | undefined>
  set(key: string, value: unknown): Promise<void>
}

export interface CancellableTimer {
  cancel(): void
}

export interface BindPersistenceOptions {
  /** 防抖窗口，默认 100ms：官方 `ConfigManager.QueueBackgroundSave` 的 `Task.Delay(100)`（`ConfigManager.cs:354-362`，50g）。
   *  测试通过注入 `schedule` 绕开真实计时器，这个值本身在测试里无所谓。 */
  readonly debounceMs?: number
  /** 可注入的定时器实现，默认包 `setTimeout`。测试传一个同步/手动推进的假实现，
   *  这样"写入被防抖"这条行为可以在 `node --test` 里不真的等待墙钟时间地断言。 */
  readonly schedule?: (run: () => void, ms: number) => CancellableTimer
  /** 可注入的「页面隐藏」订阅：收到 `onHide` 即表示页面转为隐藏；返回解除订阅的函数。
   *  缺省订阅 `document` 的 `visibilitychange`（变为 hidden）与 `window` 的 `pagehide`。 */
  readonly subscribePageHide?: (onHide: () => void) => () => void
}

function defaultSchedule(run: () => void, ms: number): CancellableTimer {
  const id = setTimeout(run, ms)
  return { cancel: () => clearTimeout(id) }
}

/** 缺省的页面隐藏订阅。没有 DOM 的运行环境（node 单测）里是空操作。 */
function defaultSubscribePageHide(onHide: () => void): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return () => {}
  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') onHide()
  }
  const onPageHide = (): void => onHide()
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', onPageHide)
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pagehide', onPageHide)
  }
}

/**
 * 应用启动壳层调用一次：
 *   1. 开机把 KV 里已存的值灌入单例（KV 没有的键保留编译期默认值）——这一步不触发任何写回。
 *   2. 订阅单例后续的每一次变更，按键分别防抖后写回 KV。
 *   3. 页面转为隐藏（`visibilitychange` 变为 hidden，或 `pagehide`）时，待写的键立即全部写出、取消它们的计时器
 *      （官方 `ConfigManager.Dispose` 同步 `Save`，`ConfigManager.cs:385-392`）。浏览器里 `pagehide` 中的 IndexedDB
 *      写入不保证提交（`tests/39b-imported-skin-gameplay.spec.ts:627` 记过一次实测），所以这里不承诺「关页即不丢」，
 *      刷新前仍须等写回落盘（39b 的做法）。
 * 返回「解除这条桥接」的函数（正常运行不需要调用，测试用来清理）。
 */
export async function bindPersistence(kv: SettingsKvStore, options: BindPersistenceOptions = {}): Promise<() => void> {
  const debounceMs = options.debounceMs ?? 100
  const schedule = options.schedule ?? defaultSchedule
  const subscribePageHide = options.subscribePageHide ?? defaultSubscribePageHide
  const keys = Object.keys(SETTINGS_SCHEMA) as SettingKey[]

  await Promise.all(
    keys.map(async (key) => {
      const stored = await kv.get(key)
      if (stored !== undefined) values.set(key, stored)
    }),
  )

  // 一次性迁移：旧的菜单视差开关 → 视差量（官方 `OsuGame.cs:1405-1406`：`MenuParallaxScale = MenuParallax ? 1 : 0`）。
  // 只在新键从未存过时做；落盘一次，之后下次开机不再依赖旧键。旧键本身留在存储里不动（官方同）。
  const legacyParallax = await kv.get(SETTINGS_SCHEMA.menuParallax.key)
  if (typeof legacyParallax === 'boolean' && (await kv.get(SETTINGS_SCHEMA.menuParallaxScale.key)) === undefined) {
    const migrated = legacyParallax ? 1 : 0
    values.set(SETTINGS_SCHEMA.menuParallaxScale.key as SettingKey, migrated)
    void kv.set(SETTINGS_SCHEMA.menuParallaxScale.key, migrated).catch(() => {})
  }

  // 待写的键：最新的值，与它的防抖计时器。
  const pending = new Map<SettingKey, { value: unknown; timer: CancellableTimer }>()
  const flush = (key: SettingKey): void => {
    const entry = pending.get(key)
    if (!entry) return
    entry.timer.cancel()
    pending.delete(key)
    // 写回失败已由存储边界上报（出卡片），这里只接住拒绝、不再重复提示。
    void kv.set(key, entry.value).catch(() => {})
  }
  const unsubs = keys.map((key) =>
    rawSubscribe(key, (value) => {
      pending.get(key)?.timer.cancel()
      pending.set(key, { value, timer: schedule(() => flush(key), debounceMs) })
    }),
  )
  const unsubPageHide = subscribePageHide(() => {
    for (const key of [...pending.keys()]) flush(key)
  })

  return () => {
    unsubPageHide()
    for (const unsub of unsubs) unsub()
    for (const entry of pending.values()) entry.timer.cancel()
    pending.clear()
  }
}
