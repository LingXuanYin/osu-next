// 124 / F-01：解包与解析挪到 Worker 之后，过线程边界回来的谱面要和主线程直接解析的逐字段相同（控制点查询照常可用），
// 只解出点名的文件（试听不解视频、不解别的难度）。Node 没有 Worker：用 `structuredClone` 走一遍同样的边界（与 `difficulty/workerClient.test.mts` 同一手法）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { parseBeatmap } from './parser.ts'
import { assertEntrySizeAllowed, assertNoCaseOnlyDuplicates, findCaseOnlyDuplicate, handleOszWorkerRequest, MAX_ARCHIVE_ENTRY_BYTES, rehydrateParsedBeatmap, unzipSelected, type OszWorkerResponse } from './oszWorkerProtocol.ts'
import { loadOszEntries } from './osz.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = ['controlpoint-difficulty-multiplier.osu', 'multi-segment-slider.osu', 'omit-barline-control-points.osu', 'controlpoint-custom-samplebank.osu']

function parsedFrom(response: OszWorkerResponse) {
  assert.equal(response.ok, true)
  if (!response.ok || response.result.kind !== 'parsed' || !response.result.parsed) throw new Error('expected a parsed beatmap')
  // 结构化克隆就是过 `postMessage` 的那一步；占位里没有闭包，克隆不抛。
  return rehydrateParsedBeatmap(structuredClone(response.result.parsed))
}

for (const name of FIXTURES) {
  test(`parse 过线程边界：${name} 与主线程直接解析逐字段相同，控制点查询结果相同`, () => {
    const bytes = new Uint8Array(fs.readFileSync(path.join(here, 'fixtures/legacy-decoder', name)))
    const direct = parseBeatmap(new TextDecoder().decode(bytes))
    const viaWorker = parsedFrom(handleOszWorkerRequest({ id: 1, op: 'parse', bytes }).response)

    const { controlPoints: a, timingPoints: ta, ...restDirect } = direct
    const { controlPoints: b, timingPoints: tb, ...restWorker } = viaWorker
    assert.deepEqual(restWorker, restDirect)
    assert.deepEqual(tb, ta)
    assert.strictEqual(viaWorker.timingPoints, viaWorker.controlPoints.timingPoints, 'timingPoints 是控制点的镜像')
    assert.deepEqual(b.allControlPoints, a.allControlPoints)
    for (const t of [-1000, 0, 500, 1234, 5000, 60_000]) {
      assert.deepEqual(b.timingPointAt(t), a.timingPointAt(t))
      assert.deepEqual(b.difficultyPointAt(t), a.difficultyPointAt(t))
      assert.deepEqual(b.samplePointAt(t), a.samplePointAt(t))
      assert.deepEqual(b.effectPointAt(t), a.effectPointAt(t))
    }
  })
}

test('parseEntry：只解出点名的那一个 .osu（忽略大小写与斜杠方向）；没有这一份时结果为 null', () => {
  const osu = fs.readFileSync(path.join(here, 'fixtures/legacy-decoder', FIXTURES[1]!))
  const zip = zipSync({ 'Sub/Hard.osu': new Uint8Array(osu), 'other.osu': new Uint8Array([1, 2, 3]) })
  const beatmap = parsedFrom(handleOszWorkerRequest({ id: 2, op: 'parseEntry', data: zip, name: 'sub/hard.osu' }).response)
  assert.equal(beatmap.hitObjects.length, parseBeatmap(osu.toString('utf8')).hitObjects.length)
  const missing = handleOszWorkerRequest({ id: 3, op: 'parseEntry', data: zip, name: 'nope.osu' }).response
  assert.ok(missing.ok && missing.result.kind === 'parsed' && missing.result.parsed === null)
})

test('unzip：解出的字节可以整块转移（每个文件各有自己的缓冲区）', () => {
  const zip = zipSync({ 'a.osu': new Uint8Array([1, 2, 3]), 'b.wav': new Uint8Array(5000).fill(7) })
  const { response, transfer } = handleOszWorkerRequest({ id: 4, op: 'unzip', data: zip, selector: { kind: 'all' } })
  assert.ok(response.ok && response.result.kind === 'files')
  if (!response.ok || response.result.kind !== 'files') return
  assert.deepEqual(Object.keys(response.result.files).sort(), ['a.osu', 'b.wav'])
  assert.equal(transfer.length, 2)
})

test('loadOszEntries：试听只解出音频与这一份难度，视频与别的难度不在结果里', async () => {
  const osu = new TextEncoder().encode('osu file format v14\n\n[General]\nAudioFilename: Audio.mp3\n\n[Metadata]\nVersion:Hard\n')
  const zip = zipSync({ 'hard.osu': osu, 'easy.osu': osu, 'audio.mp3': new Uint8Array([9, 9]), 'video.avi': new Uint8Array(1000) })
  const archive = await loadOszEntries(zip.buffer as ArrayBuffer, ['Audio.mp3', 'HARD.osu'])
  assert.deepEqual([...archive.files.keys()].sort(), ['audio.mp3', 'hard.osu'])
  assert.deepEqual([...archive.difficulties.keys()], ['hard.osu'])
  assert.equal((await archive.difficulties.get('hard.osu')!.load()).metadata.version, 'Hard')
})

// ppy/osu PR 38845 / 39003：单个条目解出后的体积上限 200 MiB（latest-20261126:ZipArchiveReader.cs:36）。
test('条目体积上限是 200 MiB；恰好等于上限放行，多 1 字节拒绝', () => {
  assert.equal(MAX_ARCHIVE_ENTRY_BYTES, 200 * 1024 * 1024)
  assert.doesNotThrow(() => assertEntrySizeAllowed('a.mp3', MAX_ARCHIVE_ENTRY_BYTES))
  assert.throws(() => assertEntrySizeAllowed('a.mp3', MAX_ARCHIVE_ENTRY_BYTES + 1), /exceeds allowable limit/)
})

test('unzip：要解出的条目声明体积超过上限就抛，没被选中的大条目不受影响（不 inflate 就拒绝）', () => {
  const zip = zipSync({ 'big.avi': new Uint8Array(100).fill(1), 'small.osu': new Uint8Array(5).fill(2) })
  assert.throws(() => unzipSelected(zip, { kind: 'all' }, 50), /big\.avi/)
  const onlySmall = unzipSelected(zip, { kind: 'extensions', extensions: ['.osu'] }, 50)
  assert.deepEqual(Object.keys(onlySmall), ['small.osu'])
  const request = handleOszWorkerRequest({ id: 9, op: 'unzip', data: zip, selector: { kind: 'all' } })
  assert.ok(request.response.ok, '缺省上限 200 MiB 下小归档照常解')
})

// ppy/osu PR 38792：文件名只差大小写的条目拒绝导入（RealmArchiveModelImporter.cs:520-535，OrdinalIgnoreCase、路径标准化后比）。
test('findCaseOnlyDuplicate：只差大小写或斜杠方向的名字算重复，目录条目不参与', () => {
  assert.equal(findCaseOnlyDuplicate(['audio.mp3', 'bg.jpg', 'Audio.MP3']), 'audio.mp3')
  assert.equal(findCaseOnlyDuplicate(['sb/Dot.png', 'sb\u005cdot.PNG']), 'sb/dot.png')
  assert.equal(findCaseOnlyDuplicate(['a.osu', 'b.osu', 'sb/', 'SB/']), null)
  assert.equal(findCaseOnlyDuplicate(['a.osu', 'a2.osu']), null)
})

test('assertNoCaseOnlyDuplicates：读中央目录，有只差大小写的条目就抛，否则放行', () => {
  const dup = zipSync({ 'audio.mp3': new Uint8Array([1]), 'Audio.MP3': new Uint8Array([2]), 'a.osu': new Uint8Array([3]) })
  assert.throws(() => assertNoCaseOnlyDuplicates(dup), /Multiple files with the name "audio\.mp3" \(ignoring case\)/)
  const ok = zipSync({ 'audio.mp3': new Uint8Array([1]), 'a.osu': new Uint8Array([3]) })
  assert.doesNotThrow(() => assertNoCaseOnlyDuplicates(ok))
})
