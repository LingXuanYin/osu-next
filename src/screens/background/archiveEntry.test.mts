// 43q：从 .osz 的原始字节里只取一个文件（背景图）。名字比较与 `getArchiveFile` 一致：忽略大小写与斜杠方向。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { readArchiveEntry } from './archiveEntry.ts'

const zip = zipSync({
  'audio.mp3': new Uint8Array([1, 2, 3]),
  'Sub/BG.jpg': new Uint8Array([9, 8, 7, 6]),
  'a.osu': new Uint8Array([0]),
})

test('按名字取出那一个文件的原始字节', () => {
  assert.deepEqual(readArchiveEntry(zip, 'Sub/BG.jpg'), new Uint8Array([9, 8, 7, 6]))
})

test('忽略大小写与斜杠方向（.osu 里写的名字和归档条目名常不一致）', () => {
  assert.deepEqual(readArchiveEntry(zip, 'sub\\bg.JPG'), new Uint8Array([9, 8, 7, 6]))
})

test('接受 ArrayBuffer（IndexedDB 里存的就是 ArrayBuffer）', () => {
  const buffer = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer
  assert.deepEqual(readArchiveEntry(buffer, 'audio.mp3'), new Uint8Array([1, 2, 3]))
})

test('归档里没有这个文件：null', () => {
  assert.equal(readArchiveEntry(zip, 'missing.png'), null)
})
