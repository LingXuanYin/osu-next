// `summarizeImport` 的单测：结束形态（全部失败、部分成功、零成功取消、有成功取消、取消在最后一个文件之后）
// 加读文件失败的计数。输入是 importOszFiles 的结果（outcomes、cancelled、unprocessed）。
// 期望值写字面量，出处见每条的注释（官方 RealmArchiveModelImporter.cs:158-191 的 finally 分支）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeImport, firstImportedSetId } from './importSummary.ts'
import type { ImportOutcome, ImportResult } from './import.ts'

const imported: ImportOutcome = { kind: 'imported', id: 'a', filename: 'a.osz' }
const duplicate: ImportOutcome = { kind: 'duplicate', filename: 'd.osz', existingId: 'a' }
const replaced: ImportOutcome = {
  kind: 'replaced',
  id: 'r',
  replacedId: 'old',
  replacedContentHash: 'h',
  filename: 'r.osz',
}
const badFile: ImportOutcome = { kind: 'failed', filename: 'bad.osz', error: new Error('not a zip') }
const storeFailure: ImportOutcome = { kind: 'failed', filename: 'store.osz', error: new Error('quota'), phase: 'store' }

test('全部失败（未取消）：状态 failed，失败数等于处理过的文件数（官方 :166-170：Cancelled 态 + 「import failed!」）', () => {
  const result: ImportResult = { outcomes: [badFile, storeFailure], cancelled: false, unprocessed: 0 }
  assert.deepEqual(summarizeImport({ result, total: 2, readFailed: 0 }), {
    state: 'failed',
    successCount: 0,
    failedCount: 2,
    total: 2,
    someUnprocessed: false,
  })
})

test('部分成功（未取消）：完成态，失败数含读文件失败；文案是原来的「导入完成，M 个失败」口径（官方 :172-190；裁定 R6）', () => {
  const result: ImportResult = { outcomes: [imported, badFile], cancelled: false, unprocessed: 0 }
  assert.deepEqual(summarizeImport({ result, total: 3, readFailed: 1 }), {
    state: 'done',
    successCount: 1,
    failedCount: 2,
    total: 3,
    someUnprocessed: false,
  })
})

test('零成功的取消（有文件没处理）：状态 cancelled，不计失败——没处理的文件既不成功也不失败（官方 :162-165：Cancelled 态，文案不改）', () => {
  const result: ImportResult = { outcomes: [], cancelled: true, unprocessed: 3 }
  assert.deepEqual(summarizeImport({ result, total: 3, readFailed: 0 }), {
    state: 'cancelled',
    successCount: 0,
    failedCount: 0,
    total: 3,
    someUnprocessed: true,
  })
})

test('零成功的取消，处理过的文件里有坏的：状态 cancelled，失败数只计处理过的那一个', () => {
  const result: ImportResult = { outcomes: [badFile], cancelled: true, unprocessed: 2 }
  assert.deepEqual(summarizeImport({ result, total: 3, readFailed: 0 }), {
    state: 'cancelled',
    successCount: 0,
    failedCount: 1,
    total: 3,
    someUnprocessed: true,
  })
})

test('有成功、有文件没处理（取消）：一律完成态；someUnprocessed 为真，文案写「已导入 k 个（共 N 个）」（原值 → 新值：原先以 cancelled 为口径，现以有没有文件没处理为口径）', () => {
  const result: ImportResult = { outcomes: [imported, duplicate, replaced], cancelled: true, unprocessed: 2 }
  assert.deepEqual(summarizeImport({ result, total: 5, readFailed: 0 }), {
    state: 'done',
    successCount: 3,
    failedCount: 0,
    total: 5,
    someUnprocessed: true,
  })
})

test('有成功、取消在最后一个文件之后（没有文件没处理）：完成态，someUnprocessed 为假，文案用原完成文案（官方 :172-191 的 Completed）', () => {
  const result: ImportResult = { outcomes: [imported, duplicate, replaced], cancelled: true, unprocessed: 0 }
  assert.deepEqual(summarizeImport({ result, total: 3, readFailed: 0 }), {
    state: 'done',
    successCount: 3,
    failedCount: 0,
    total: 3,
    someUnprocessed: false,
  })
})

test('零成功、取消在最后一个文件之后（没有文件没处理）：状态 cancelled（取消态，文案不改），不是 failed（官方 :162-165 看令牌）', () => {
  const result: ImportResult = { outcomes: [badFile], cancelled: true, unprocessed: 0 }
  assert.deepEqual(summarizeImport({ result, total: 1, readFailed: 0 }), {
    state: 'cancelled',
    successCount: 0,
    failedCount: 1,
    total: 1,
    someUnprocessed: false,
  })
})

test('全部成功（未取消）：完成态，失败数 0', () => {
  const result: ImportResult = { outcomes: [imported, replaced, duplicate], cancelled: false, unprocessed: 0 }
  assert.deepEqual(summarizeImport({ result, total: 3, readFailed: 0 }), {
    state: 'done',
    successCount: 3,
    failedCount: 0,
    total: 3,
    someUnprocessed: false,
  })
})

test('读文件全部失败：没有 outcome，状态 failed，失败数等于读失败数（10b 裁定 2：读失败算进失败个数）', () => {
  const result: ImportResult = { outcomes: [], cancelled: false, unprocessed: 0 }
  assert.deepEqual(summarizeImport({ result, total: 2, readFailed: 2 }), {
    state: 'failed',
    successCount: 0,
    failedCount: 2,
    total: 2,
    someUnprocessed: false,
  })
})

// 完成通知点开后要选中的谱面集（官方 `RealmArchiveModelImporter.cs:181-189` → `OsuGame.cs:1072` `PresentBeatmap(items.First().Value)`）：
// `imported` 是按完成顺序追加的列表，重复返回库里已有的模型也在里面（`:135-136` model 非 null 即加入）。
test('firstImportedSetId：取第一个成功 outcome 的谱面集 id；导入看 id，替换看新 id，重复看库里已有的 id', () => {
  assert.equal(firstImportedSetId([imported]), 'a')
  assert.equal(firstImportedSetId([replaced]), 'r')
  assert.equal(firstImportedSetId([duplicate]), 'a')
  assert.equal(firstImportedSetId([badFile, storeFailure, replaced, imported]), 'r', '跳过失败，取顺序里第一个成功的')
})

test('firstImportedSetId：没有成功的 outcome（零成功、空）没有可跳转的谱面集', () => {
  assert.equal(firstImportedSetId([]), null)
  assert.equal(firstImportedSetId([badFile, storeFailure]), null)
})
