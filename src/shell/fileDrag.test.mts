// 34c 段 A：窗口级拖入计数（`src/shell/fileDrag.ts`）的单测。seam 只有 nextDragDepth。
// 覆盖层可见 = 计数 > 0 这一步在段 B 接线时做，本段不测。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dragCarriesFiles, filesFromDrop, nextDragDepth, type DragEventLike } from './fileDrag.ts'

function run(events: readonly DragEventLike[]): number[] {
  const depths: number[] = []
  let depth = 0
  for (const ev of events) {
    depth = nextDragDepth(depth, ev)
    depths.push(depth)
  }
  return depths
}

const enter: DragEventLike = { type: 'dragenter', hasFiles: true }
const leave: DragEventLike = { type: 'dragleave', hasFiles: true }
const drop: DragEventLike = { type: 'drop', hasFiles: true }
const dragEnd: DragEventLike = { type: 'dragend', hasFiles: true }
const textEnter: DragEventLike = { type: 'dragenter', hasFiles: false }
const textLeave: DragEventLike = { type: 'dragleave', hasFiles: false }

test('进入一次、离开一次：计数 0 → 1 → 0', () => {
  assert.deepEqual(run([enter, leave]), [1, 0])
})

test('进出子元素：先对子元素 dragenter 再对父元素 dragleave，成对计数在边界上不闪烁', () => {
  // 窗口 → 父元素 P → 子元素 C → 回到 P → 离开窗口。
  // 每个元素进入 +1、离开 -1：enter P、enter C、leave P、enter P、leave C、leave P。
  assert.deepEqual(run([enter, enter, leave, enter, leave, leave]), [1, 2, 1, 2, 1, 0])
})

test('计数不小于 0：没有对应的 enter 时 leave 不会变成负数', () => {
  assert.deepEqual(run([leave, leave]), [0, 0])
})

test('drop 归零：拖着进出了几层之后放下，计数立即回到 0', () => {
  assert.deepEqual(run([enter, enter, enter, drop]), [1, 2, 3, 0])
})

test('dragend 归零', () => {
  assert.deepEqual(run([enter, enter, dragEnd]), [1, 2, 0])
})

test('drop 与 dragend 归零不看 hasFiles：结束拖动必须收起覆盖层', () => {
  assert.equal(nextDragDepth(2, { type: 'drop', hasFiles: false }), 0)
  assert.equal(nextDragDepth(2, { type: 'dragend', hasFiles: false }), 0)
})

test('非文件拖动（hasFiles 为假）的 enter/leave 不改计数', () => {
  assert.equal(nextDragDepth(0, textEnter), 0)
  assert.equal(nextDragDepth(0, textLeave), 0)
  assert.equal(nextDragDepth(1, textEnter), 1)
  assert.equal(nextDragDepth(1, textLeave), 1)
})

test('文件与文字拖动穿插：计数只跟文件的 enter/leave 走', () => {
  assert.deepEqual(run([enter, textEnter, textLeave, leave]), [1, 1, 1, 0])
})

// ---- 段 B 接线补的两个函数：dragCarriesFiles、filesFromDrop ----

test('dragCarriesFiles：dataTransfer.types 含 Files 才算文件拖动；文字、链接不算；types 缺失不算', () => {
  assert.equal(dragCarriesFiles(['Files']), true)
  assert.equal(dragCarriesFiles(['text/plain', 'Files']), true)
  assert.equal(dragCarriesFiles(['text/plain', 'text/uri-list']), false)
  assert.equal(dragCarriesFiles([]), false)
  assert.equal(dragCarriesFiles(undefined), false)
})

function fakeFile(name: string): File {
  return { name } as unknown as File
}
function fileItem(file: File, isDirectory: boolean | null) {
  return { kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => (isDirectory === null ? null : { isDirectory }) }
}

test('filesFromDrop：取 items 里的文件；目录条目照官方忽略（裁定 7），文字条目不是文件', () => {
  const a = fakeFile('a.osz')
  const dir = fakeFile('Songs.osz') // 一个名字以 .osz 结尾的文件夹也是目录，不能当归档
  const b = fakeFile('b.olz')
  const got = filesFromDrop({
    items: [fileItem(a, false), fileItem(dir, true), { kind: 'string', getAsFile: () => null }, fileItem(b, null)],
    files: [a, dir, b],
  })
  assert.deepEqual(got.map((f) => f.name), ['a.osz', 'b.olz'])
})

test('filesFromDrop：没有 items 时退回 files；没有 dataTransfer 得空', () => {
  const a = fakeFile('a.osz')
  assert.deepEqual(filesFromDrop({ files: [a] }), [a])
  assert.deepEqual(filesFromDrop(null), [])
})
