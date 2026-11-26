// 存储失败的分类、文案与出口（10b 号票，第一阶段审查裁定 1–4）。
//
// 三件事：把 IndexedDB 层的失败归成四类之一（`classifyStorageError`）、给每类一句用户文案
// （`STORAGE_FAILURE_COPY`）、把"发生过一次失败"交给装配好的出口（`setStorageFailureSink`，
// 由 `main.ts` 接到 `pushError`）。零框架依赖：不 import shell/，与 kvStore.ts 同层。
//
// 上报放在 kvStore.ts 的边界，不在调用点：调用方吞掉错误（`currentSkin.ts` 的 catch 等）也照样出卡片。

import { t } from '../i18n/index.ts'
import { StorageStrings } from '../i18n/strings/storage.ts'

export type StorageFailureCategory = 'quota' | 'readwrite' | 'unavailable' | 'unknown'

/**
 * 打开阶段的失败：`indexedDB.open` 同步抛错或请求失败、取事务时抛错——idb-keyval 的回调还没进去。
 * 裁定 2：这一段一律归「不可用」（配额除外），不按名字判，因为各浏览器在这一步给的名字不一样。
 * 只给分类器用：kvStore.ts 边界上报之后把 `cause` 原样抛给调用方，这个标记不往外抛。
 */
export class StorageOpenError extends Error {
  constructor(cause: unknown) {
    super('IndexedDB open failed', { cause })
    this.name = 'StorageOpenError'
  }
}

/** 判定表：DOMException 的 name → 类别（裁定 3）。表外的一律归 unknown。 */
const CATEGORY_BY_NAME: ReadonlyMap<string, StorageFailureCategory> = new Map<string, StorageFailureCategory>([
  ['QuotaExceededError', 'quota'],
  ['SecurityError', 'unavailable'],
  ['AbortError', 'readwrite'],
  ['UnknownError', 'readwrite'],
  ['InvalidStateError', 'readwrite'],
  ['ConstraintError', 'readwrite'],
  ['NotFoundError', 'readwrite'],
  ['NotReadableError', 'readwrite'],
  ['VersionError', 'readwrite'],
  // 这几种说明我们自己的代码写错了（裁定 3 / D4）：玩家清理空间、刷新都没用，不给「读写失败」的行动建议。
  ['DataCloneError', 'unknown'],
  ['DataError', 'unknown'],
  ['ReadOnlyError', 'unknown'],
  ['TransactionInactiveError', 'unknown'],
  ['InvalidAccessError', 'unknown'],
  ['SyntaxError', 'unknown'],
])

/** 旧版 DOMException 码：QuotaExceededError 的 code 是 22，name 缺失时兜底认它。 */
const LEGACY_QUOTA_CODE = 22

/** cause 链最多往下看的层数（防环、防深链）。 */
const MAX_CAUSE_DEPTH = 4

/** 边界报告过的原始错误对象。导入分流（`isStorageFailure`）靠它认出「边界已经出过卡片」的失败，
 *  包括 indexedDB 缺失时抛出的 TypeError/ReferenceError——它们不是 DOMException，只按名字认不出来。 */
const reportedErrors = new WeakSet<object>()

function categoryOfNode(node: object): StorageFailureCategory | undefined {
  const { name, code } = node as { name?: unknown; code?: unknown }
  if (typeof name === 'string') {
    const hit = CATEGORY_BY_NAME.get(name)
    if (hit !== undefined) return hit
  }
  if (code === LEGACY_QUOTA_CODE) return 'quota'
  return undefined
}

/**
 * 把一个拒绝对象归到四类之一。只看它自己和 cause 链上的 name/code，不做 `instanceof DOMException`
 * （跨 realm 不可靠）。
 */
export function classifyStorageError(err: unknown): StorageFailureCategory {
  if (err instanceof StorageOpenError) {
    return classifyStorageError(err.cause) === 'quota' ? 'quota' : 'unavailable'
  }
  let node: unknown = err
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth++) {
    if (typeof node !== 'object' || node === null) break
    const hit = categoryOfNode(node)
    if (hit !== undefined) return hit
    node = (node as { cause?: unknown }).cause
  }
  return 'unknown'
}

/**
 * 导入分流用（票面第 4 条）：这个失败是不是存储层的失败。只认两种：打开阶段的错误（StorageOpenError），
 * 和边界已经上报过的原始错误（reportedErrors，见 markStorageErrorReported）。DOMException 本身不算：
 * 读文件时的 NotReadableError 也是 DOMException，但它没有经过边界、没有卡片，分流掉它就成了静默
 * （10b 2a 第二轮裁定 b）。沿 cause 链看最多 MAX_CAUSE_DEPTH 层。
 */
export function isStorageFailure(err: unknown): boolean {
  let node: unknown = err
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth++) {
    if (typeof node !== 'object' || node === null) return false
    if (node instanceof StorageOpenError || reportedErrors.has(node)) return true
    node = (node as { cause?: unknown }).cause
  }
  return false
}

/** 四句用户文案（裁定 4，leader 定稿；`zh` 译文表里逐字照抄）。getter：读的时候才取词，所以随界面语言走。 */
export const STORAGE_FAILURE_COPY: Readonly<Record<StorageFailureCategory, string>> = {
  get quota() {
    return t(StorageStrings.failureQuota)
  },
  get readwrite() {
    return t(StorageStrings.failureReadWrite)
  },
  get unavailable() {
    return t(StorageStrings.failureUnavailable)
  },
  get unknown() {
    return t(StorageStrings.failureUnknown)
  },
}

/** 出口的形状：类别 + 出错的位置（`dbName/storeName.op`）。 */
export type StorageFailureSink = (category: StorageFailureCategory, where: string) => void

let sink: StorageFailureSink | undefined

/** 装配出口。`main.ts` 在第一次 IDB 调用之前调用一次；传 `undefined` 撤销（只给测试用）。 */
export function setStorageFailureSink(next: StorageFailureSink | undefined): void {
  sink = next
}

/** 登记一个原始错误对象：它对应的失败已经上报过了（导入分流 `isStorageFailure` 认得出它）。 */
export function markStorageErrorReported(err: unknown): void {
  if (typeof err === 'object' && err !== null) reportedErrors.add(err)
}

/** 这个对象是不是边界已经上报过的原始错误。只认精确的那个对象，不沿 cause 链走：`ignoreReportedStorageFailure`（kvStore.ts）
 *  靠它决定吞不吞，任何没经过边界上报的错误（包括套了一层 cause 的）都必须原样抛出去。 */
export function isReportedStorageError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && reportedErrors.has(err)
}

/**
 * 上报一次存储失败。边界（kvStore.ts）每次失败调用一次，`err` 是原始错误对象。
 * 没装出口时只 `console.warn` 一行、不抛；出口自己抛错也吞掉并 `console.error`，保证边界能把原始错误原样抛出去。
 */
export function reportStorageFailure(category: StorageFailureCategory, where: string, err?: unknown): void {
  markStorageErrorReported(err)
  if (category === 'unknown') console.error(`[storage] Unclassified storage error (${where}):`, err)
  if (sink === undefined) {
    console.warn(`[storage] ${category} failure (${where}), the storage failure sink is not wired`)
    return
  }
  try {
    sink(category, where)
  } catch (sinkErr) {
    console.error(`[storage] The storage failure sink itself threw (${where}):`, sinkErr)
  }
}
