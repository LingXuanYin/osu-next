/**
 * 存储失败分类器的单测（10b 裁定 3、票面第 2 条）。期望值全部手写：判定表逐行一条，每条用真实的
 * `DOMException` 构造，不从实现推导。
 */
import { test, mock, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  STORAGE_FAILURE_COPY,
  StorageOpenError,
  classifyStorageError,
  isStorageFailure,
  reportStorageFailure,
  setStorageFailureSink,
} from './storageFailure.ts'
import type { StorageFailureCategory } from './storageFailure.ts'

/** 判定表（票面裁定 3），逐行手写。 */
const NAME_TABLE: ReadonlyArray<readonly [string, StorageFailureCategory]> = [
  ['QuotaExceededError', 'quota'],
  ['SecurityError', 'unavailable'],
  ['AbortError', 'readwrite'],
  ['UnknownError', 'readwrite'],
  ['InvalidStateError', 'readwrite'],
  ['ConstraintError', 'readwrite'],
  ['NotFoundError', 'readwrite'],
  ['NotReadableError', 'readwrite'],
  ['VersionError', 'readwrite'],
  ['DataCloneError', 'unknown'],
  ['DataError', 'unknown'],
  ['ReadOnlyError', 'unknown'],
  ['TransactionInactiveError', 'unknown'],
  ['InvalidAccessError', 'unknown'],
  ['SyntaxError', 'unknown'],
]

afterEach(() => {
  setStorageFailureSink(undefined)
  mock.restoreAll()
})

for (const [name, expected] of NAME_TABLE) {
  test(`判定表：DOMException ${name} -> ${expected}`, () => {
    assert.equal(classifyStorageError(new DOMException('x', name)), expected)
  })
}

test('旧码 22 兜底：name 缺失、code 为 22 -> quota', () => {
  assert.equal(classifyStorageError({ name: undefined, code: 22 }), 'quota')
})

test('打开阶段包着 SecurityError -> unavailable', () => {
  assert.equal(classifyStorageError(new StorageOpenError(new DOMException('x', 'SecurityError'))), 'unavailable')
})

test('打开阶段包着 UnknownError -> unavailable（打开阶段不按名字判，裁定 2）', () => {
  assert.equal(classifyStorageError(new StorageOpenError(new DOMException('x', 'UnknownError'))), 'unavailable')
})

test('打开阶段包着 QuotaExceededError -> quota（配额除外）', () => {
  assert.equal(classifyStorageError(new StorageOpenError(new DOMException('x', 'QuotaExceededError'))), 'quota')
})

test('打开阶段包着非 DOMException 的 TypeError（indexedDB 缺失时 idb-keyval 的抛出）-> unavailable', () => {
  assert.equal(classifyStorageError(new StorageOpenError(new TypeError('Cannot read properties of undefined'))), 'unavailable')
})

test('非 DOMException 的普通 Error（如解析失败）-> unknown', () => {
  assert.equal(classifyStorageError(new Error('archive contains no parseable .osu difficulty')), 'unknown')
})

test('TypeError -> unknown', () => {
  assert.equal(classifyStorageError(new TypeError('x')), 'unknown')
})

test('字符串（即使内容是配额的名字）、undefined、null、数字 -> unknown，不抛出', () => {
  assert.equal(classifyStorageError('QuotaExceededError'), 'unknown')
  assert.equal(classifyStorageError(undefined), 'unknown')
  assert.equal(classifyStorageError(null), 'unknown')
  assert.equal(classifyStorageError(42), 'unknown')
})

test('cause 链：普通 Error 包着 QuotaExceededError -> quota（沿 cause 找到原始名字）', () => {
  const wrapped = new Error('weights IndexedDB 访问失败', { cause: new DOMException('x', 'QuotaExceededError') })
  assert.equal(classifyStorageError(wrapped), 'quota')
})

test('cause 链自己成环：不死循环，归 unknown', () => {
  const loop: { cause?: unknown } = {}
  loop.cause = loop
  assert.equal(classifyStorageError(loop), 'unknown')
})

test('isStorageFailure：打开阶段的错误算；没经过边界上报的 DOMException 不算（名字再像配额也不算）', () => {
  assert.equal(isStorageFailure(new StorageOpenError(new TypeError('x'))), true)
  assert.equal(isStorageFailure(new DOMException('x', 'DataCloneError')), false)
  assert.equal(isStorageFailure(new DOMException('x', 'QuotaExceededError')), false)
})

test('isStorageFailure：普通 Error（解析失败）、字符串、undefined 不算', () => {
  assert.equal(isStorageFailure(new Error('archive contains no parseable .osu difficulty')), false)
  assert.equal(isStorageFailure('x'), false)
  assert.equal(isStorageFailure(undefined), false)
})

test('isStorageFailure：边界已经上报过的原始错误算（indexedDB 缺失时抛出的 TypeError 不是 DOMException）', () => {
  mock.method(console, 'warn', () => {})
  const err = new TypeError("Cannot read properties of undefined (reading 'open')")
  assert.equal(isStorageFailure(err), false)
  reportStorageFailure('unavailable', 'test-db/test-store.get', err)
  assert.equal(isStorageFailure(err), true)
})

test('isStorageFailure：读文件的 NotReadableError（没经过边界）不算；边界报过的同名 DOMException 算', () => {
  mock.method(console, 'warn', () => {})
  const unreadable = new DOMException('x', 'NotReadableError')
  assert.equal(isStorageFailure(unreadable), false)
  const reported = new DOMException('x', 'NotReadableError')
  reportStorageFailure('readwrite', 'osu-web-library/beatmapsets.get', reported)
  assert.equal(isStorageFailure(reported), true)
  assert.equal(isStorageFailure(unreadable), false)
})

test('出口装了：reportStorageFailure 每次调一次 sink(category, where)', () => {
  const calls: Array<[StorageFailureCategory, string]> = []
  setStorageFailureSink((category, where) => {
    calls.push([category, where])
  })
  reportStorageFailure('quota', 'osu-web-library/beatmapsets.set', new DOMException('x', 'QuotaExceededError'))
  reportStorageFailure('readwrite', 'osu-web-favorites/favorites.get')
  assert.deepEqual(calls, [
    ['quota', 'osu-web-library/beatmapsets.set'],
    ['readwrite', 'osu-web-favorites/favorites.get'],
  ])
})

test('没装出口：console.warn 一行，不抛', () => {
  const warn = mock.method(console, 'warn', () => {})
  assert.doesNotThrow(() => reportStorageFailure('unavailable', 'x/y.get'))
  assert.equal(warn.mock.callCount(), 1)
})

test('出口自己抛错：吞掉并 console.error，不把错误传给调用方（边界要原样抛原始错误）', () => {
  const error = mock.method(console, 'error', () => {})
  setStorageFailureSink(() => {
    throw new Error('sink boom')
  })
  assert.doesNotThrow(() => reportStorageFailure('readwrite', 'x/y.get'))
  assert.equal(error.mock.callCount(), 1)
})

test('unknown 类别额外 console.error 一次（开发者可见），用户文案仍是 unknown 那句', () => {
  const error = mock.method(console, 'error', () => {})
  const calls: StorageFailureCategory[] = []
  setStorageFailureSink((category) => {
    calls.push(category)
  })
  reportStorageFailure('unknown', 'x/y.set', new TypeError('boom'))
  assert.deepEqual(calls, ['unknown'])
  assert.equal(error.mock.callCount(), 1)
})

test('四句文案：逐字照票面裁定 4，两两不同', () => {
  assert.equal(
    STORAGE_FAILURE_COPY.quota,
    '存储空间不足，数据没有保存下来——在选歌页选中一份不用的谱面集，打开底部「选项」点「删除整份谱面集」，然后再试。',
  )
  assert.equal(STORAGE_FAILURE_COPY.readwrite, '读写本地数据时出错，刚才的数据可能没有保存或读出来——刷新页面后再试。')
  assert.equal(
    STORAGE_FAILURE_COPY.unavailable,
    '浏览器不让本站使用本地存储，谱面、成绩和设置都存不下来——在浏览器设置里允许本站保存数据，然后刷新页面。',
  )
  assert.equal(STORAGE_FAILURE_COPY.unknown, '本地存储出了未能归类的错误，刚才的数据可能没有保存——刷新页面后再试。')
  assert.equal(new Set(Object.values(STORAGE_FAILURE_COPY)).size, 4)
})
