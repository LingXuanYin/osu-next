/** `generateId` 的最小行为测试——本地主键只需要本机唯一、格式合法，不需要密码学不可预测。
 *  `createIdbStore` 本身是 idb-keyval 的薄包装，需要真实 IndexedDB，不在 `node --test` 下测：
 *  它的行为通过 library.ts/import.ts 测试里替身实现的 `KvStore<T>` 接口间接覆盖——两边共用同一份
 *  接口契约，替身怎么测，生产实现就该怎么工作。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateId } from './kvStore.ts'

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

test('generateId: 产出合法格式的 UUID v4，且连续调用互不相同', () => {
  const ids = Array.from({ length: 50 }, () => generateId())
  for (const id of ids) assert.match(id, UUID_V4_PATTERN)
  assert.equal(new Set(ids).size, ids.length)
})
