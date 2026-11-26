// 34c 段 A：导入入口的纯函数（`src/storage/importSources.ts`）的单测。
// seam 只有三个导出：classifyImportName（扩展名归类）、planDirectoryImport（目录规划）、packFolderSet（集合打包，
// 且打包结果要穿过导入本体 importOszFiles）。内部的目录树不测。
// 内存仓库与 .osu 字节的写法照 import.test.mts（同一套 KvStore 约定，不依赖 IndexedDB）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync, zipSync } from 'fflate'
import type { ImportFile } from './import.ts'
import { importOszFiles } from './import.ts'
import type { KvStore } from './kvStore.ts'
import { createLibraryStore } from './library.ts'
import type { StoredBeatmapSet, StoredBeatmapSetMeta } from './library.ts'
import { classifyImportName, packFolderSet, planDirectoryImport } from './importSources.ts'

function memoryStore<T>(): KvStore<T> {
  const map = new Map<string, T>()
  return {
    get: async (key) => map.get(key),
    set: async (key, value) => {
      map.set(key, value)
    },
    del: async (key) => {
      map.delete(key)
    },
    keys: async () => [...map.keys()],
    values: async () => [...map.values()],
  }
}

function newStore() {
  return createLibraryStore(memoryStore<StoredBeatmapSet>(), memoryStore<StoredBeatmapSetMeta>())
}

const encoder = new TextEncoder()

function osuBytes(version: string): Uint8Array {
  return encoder.encode(
    [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.mp3',
      'Mode: 0',
      '',
      '[Metadata]',
      'Title:Test Track',
      'Artist:Test Artist',
      'Creator:Test Creator',
      `Version:${version}`,
      '',
      '[Difficulty]',
      'HPDrainRate:5',
      'CircleSize:4',
      'OverallDifficulty:5',
      'ApproachRate:5',
      'SliderMultiplier:1.4',
      'SliderTickRate:1',
      '',
      '[HitObjects]',
      '100,100,1000,1,0,0:0:0:0:',
      '',
    ].join('\n'),
  )
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

// ---- classifyImportName ----

test('classifyImportName：.osz、.olz 归谱面；.osk 归皮肤', () => {
  assert.equal(classifyImportName('set.osz'), 'beatmap')
  assert.equal(classifyImportName('set.olz'), 'beatmap')
  assert.equal(classifyImportName('skin.osk'), 'skin')
})

test('classifyImportName：.zip 不认（官方只认 .osk，SkinImporter.cs:39）', () => { // zip-negative
  assert.equal(classifyImportName('skin.zip'), null) // zip-negative
  assert.equal(classifyImportName('Skin.ZIP'), null) // zip-negative
})

test('classifyImportName：扩展名不分大小写', () => {
  assert.equal(classifyImportName('SET.OSZ'), 'beatmap')
  assert.equal(classifyImportName('Set.Olz'), 'beatmap')
  assert.equal(classifyImportName('Skin.OSK'), 'skin')
})

test('classifyImportName：其余一律 null——谱面内部的 .osu、成绩 .osr、无扩展名、扩展名只是名字的一部分', () => {
  for (const name of ['diff.osu', 'replay.osr', 'readme.txt', 'LICENSE', 'set.osz.txt', 'osz', 'set.']) {
    assert.equal(classifyImportName(name), null, name)
  }
})

test('classifyImportName：以最后一个点起算，无主名的 .osz 也认', () => {
  assert.equal(classifyImportName('.osz'), 'beatmap')
})

// ---- planDirectoryImport ----

test('planDirectoryImport：所选目录顶层的归档按扩展名收，深层的归档不收，输出按路径排序', () => {
  const plan = planDirectoryImport([
    'Sel/a.osz',
    'Sel/B.OSK',
    'Sel/c.zip', // zip-negative：目录顶层的 .zip 被忽略
    'Sel/d.olz',
    'Sel/readme.txt',
    'Sel/e.osr',
    'Sel/Group/x.osz',
    'Sel/Group/Deep/y.osk',
  ])
  assert.deepEqual(plan.archives, [
    { path: 'Sel/B.OSK', kind: 'skin' },
    { path: 'Sel/a.osz', kind: 'beatmap' },
    { path: 'Sel/d.olz', kind: 'beatmap' },
  ])
  assert.deepEqual(plan.folderSets, [])
})

test('planDirectoryImport：直接含 .osu 的子目录整个算一个集合（含下层文件）；所选目录本身的 .osu 不算集合', () => {
  const plan = planDirectoryImport([
    'Sel/loose.osu',
    'Sel/Set1/a.osu',
    'Sel/Set1/b.osu',
    'Sel/Set1/Sub/bg.png',
    'Sel/Set1/Sub/deep.osz',
  ])
  assert.deepEqual(plan.archives, [])
  assert.deepEqual(plan.folderSets, [
    {
      root: 'Sel/Set1',
      paths: ['Sel/Set1/Sub/bg.png', 'Sel/Set1/Sub/deep.osz', 'Sel/Set1/a.osu', 'Sel/Set1/b.osu'],
    },
  ])
})

test('planDirectoryImport：不直接含 .osu 的中间目录不成集合，往它的子目录里找', () => {
  const plan = planDirectoryImport([
    'Sel/Group/readme.txt',
    'Sel/Group/Set2/a.osu',
    'Sel/Group/Set2/img.png',
    'Sel/Group/Other/notes.txt',
  ])
  assert.deepEqual(plan.archives, [])
  assert.deepEqual(plan.folderSets, [{ root: 'Sel/Group/Set2', paths: ['Sel/Group/Set2/a.osu', 'Sel/Group/Set2/img.png'] }])
})

test('planDirectoryImport：集合目录里更深的 .osu 子目录不另成集合（找到集合就不再往下）', () => {
  const plan = planDirectoryImport(['Sel/Set1/a.osu', 'Sel/Set1/Diffs/b.osu'])
  assert.deepEqual(plan.folderSets, [{ root: 'Sel/Set1', paths: ['Sel/Set1/Diffs/b.osu', 'Sel/Set1/a.osu'] }])
})

test('planDirectoryImport：.osu 的判定不分大小写', () => {
  const plan = planDirectoryImport(['Sel/Set1/A.OSU', 'Sel/Set1/img.png'])
  assert.deepEqual(plan.folderSets, [{ root: 'Sel/Set1', paths: ['Sel/Set1/A.OSU', 'Sel/Set1/img.png'] }])
})

test('planDirectoryImport：输出与输入顺序无关，集合按目录名排序，集合内文件按路径排序', () => {
  const input = ['Sel/Zeta/z.osu', 'Sel/top.osz', 'Sel/Alpha/a.png', 'Sel/Mid/m.osu', 'Sel/another.osk', 'Sel/Alpha/a.osu']
  const plan = planDirectoryImport(input)
  assert.deepEqual(planDirectoryImport([...input].reverse()), plan)
  assert.deepEqual(plan.archives, [
    { path: 'Sel/another.osk', kind: 'skin' },
    { path: 'Sel/top.osz', kind: 'beatmap' },
  ])
  assert.deepEqual(
    plan.folderSets.map((s) => s.root),
    ['Sel/Alpha', 'Sel/Mid', 'Sel/Zeta'],
  )
  assert.deepEqual(plan.folderSets[0].paths, ['Sel/Alpha/a.osu', 'Sel/Alpha/a.png'])
})

test('planDirectoryImport：空目录得到空结果；只有一段的路径不在所选目录下，忽略', () => {
  assert.deepEqual(planDirectoryImport([]), { archives: [], folderSets: [] })
  assert.deepEqual(planDirectoryImport(['loose.osz']), { archives: [], folderSets: [] })
})

// ---- packFolderSet ----

test('packFolderSet：文件名取集合目录名加 .osz；条目名相对集合目录、用 /；内容原样保留', () => {
  const packed = packFolderSet('Pack/Set1', [
    { path: 'Pack/Set1/a.osu', data: osuBytes('Easy') },
    { path: 'Pack/Set1/Sub/bg.png', data: encoder.encode('png-bytes') },
  ])
  assert.equal(packed.filename, 'Set1.osz')
  const entries = unzipSync(new Uint8Array(packed.data))
  assert.deepEqual(Object.keys(entries).sort(), ['Sub/bg.png', 'a.osu'])
  assert.deepEqual(entries['Sub/bg.png'], encoder.encode('png-bytes'))
})

test('packFolderSet 穿过导入本体：打包结果交给 importOszFiles，集合进库，难度数与文件夹里的 .osu 数一致', async () => {
  const packed = packFolderSet('Pack/Set1', [
    { path: 'Pack/Set1/a.osu', data: osuBytes('Easy') },
    { path: 'Pack/Set1/b.osu', data: osuBytes('Hard') },
    { path: 'Pack/Set1/Sub/bg.png', data: encoder.encode('png-bytes') },
  ])
  const store = newStore()
  const result = await importOszFiles(store, [packed])
  assert.equal(result.outcomes[0].kind, 'imported')
  const id = (result.outcomes[0] as { id: string }).id
  assert.ok(await store.raw.get(id))
  const meta = await store.meta.get(id)
  assert.ok(meta)
  assert.equal(meta!.sets.length, 2, '难度数 = 文件夹里的 .osu 数')
  assert.deepEqual(meta!.sets.map((d) => d.difficultyFilename).sort(), ['a.osu', 'b.osu'])
})

test('packFolderSet 穿过导入本体：非 ASCII 的难度文件名（日文）打包、导入后名字不变', async () => {
  const packed = packFolderSet('Pack/Set1', [
    { path: 'Pack/Set1/Normal.osu', data: osuBytes('Normal') },
    { path: 'Pack/Set1/むずかしい.osu', data: osuBytes('Hard') },
  ])
  const store = newStore()
  const result = await importOszFiles(store, [packed])
  assert.equal(result.outcomes[0].kind, 'imported')
  const id = (result.outcomes[0] as { id: string }).id
  const meta = await store.meta.get(id)
  assert.ok(meta)
  assert.deepEqual(meta!.sets.map((d) => d.difficultyFilename).sort(), ['Normal.osu', 'むずかしい.osu'])
})

test('packFolderSet：条目不在集合目录下时抛错，不静默丢文件', () => {
  assert.throws(
    () => packFolderSet('Pack/Set1', [{ path: 'Pack/Other/a.osu', data: osuBytes('X') }]),
    (err: unknown) => err instanceof Error && err.message.includes('Pack/Other/a.osu'),
  )
})

// ---- 规划 → 打包 → 导入（三者接起来，结果各自进库） ----

test('规划 → 打包 → 导入：顶层归档与两个集合各自进库，难度数与各自的 .osu 数一致', async () => {
  const bytes = new Map<string, Uint8Array>([
    ['Sel/top.osz', new Uint8Array(toArrayBuffer(zipSync({ 'x.osu': osuBytes('Top') })))],
    ['Sel/Set1/a.osu', osuBytes('S1-A')],
    ['Sel/Set1/b.osu', osuBytes('S1-B')],
    ['Sel/Set1/Sub/bg.png', encoder.encode('png-bytes')],
    ['Sel/Set2/c.osu', osuBytes('S2-C')],
    ['Sel/notes.txt', encoder.encode('ignored')],
  ])
  const plan = planDirectoryImport([...bytes.keys()])
  const files: ImportFile[] = [
    ...plan.archives.map((a) => ({
      filename: a.path.slice(a.path.lastIndexOf('/') + 1),
      data: toArrayBuffer(bytes.get(a.path)!),
    })),
    ...plan.folderSets.map((s) => packFolderSet(s.root, s.paths.map((p) => ({ path: p, data: bytes.get(p)! })))),
  ]

  const store = newStore()
  const result = await importOszFiles(store, files)
  assert.deepEqual(
    result.outcomes.map((o) => o.kind),
    ['imported', 'imported', 'imported'],
  )
  const metas = await store.meta.values()
  assert.deepEqual(metas.map((m) => m.sets.length).sort(), [1, 1, 2])
  assert.deepEqual(metas.map((m) => m.filename).sort(), ['Set1.osz', 'Set2.osz', 'top.osz'])
})
