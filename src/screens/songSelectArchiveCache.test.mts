// 152：选歌页的单份归档缓存。官方试听与开局是同一个 `WorkingBeatmap`（`BeatmapManager.GetWorkingBeatmap` 带缓存）：
// 试听解出的音频与难度进开局用的同一份缓存，开局只补解还缺的部分，不再读库，也不重复解已经解过的文件。
// 读库与解压是注入的：记下每一次读库、每一次解压实际解出了哪些文件（解压本身用真的 `unzipOsz`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { unzipOsz } from '../beatmap/osz.ts'
import type { EntrySelector } from '../beatmap/oszWorkerProtocol.ts'
import { SetArchiveCache } from './songSelectArchiveCache.ts'

function osu(version: string): Uint8Array {
  return new TextEncoder().encode(`osu file format v14\n\n[General]\nAudioFilename: Audio.mp3\n\n[Metadata]\nVersion:${version}\n`)
}

function setZip(): ArrayBuffer {
  const zip = zipSync({
    'hard.osu': osu('Hard'),
    'easy.osu': osu('Easy'),
    'audio.mp3': new Uint8Array(4000).fill(9),
    'bg.jpg': new Uint8Array(3000).fill(3),
    'sb/star.png': new Uint8Array(200).fill(5),
  })
  return zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer
}

function probe(sets: Record<string, ArrayBuffer>) {
  const reads: string[] = []
  /** 每一次解压实际解出的文件名。 */
  const unzipped: string[][] = []
  const cache = new SetArchiveCache({
    readRaw: async (setId) => {
      reads.push(setId)
      return sets[setId] ?? null
    },
    unzip: async (data: ArrayBuffer, selector: EntrySelector) => {
      const files = await unzipOsz(data, selector)
      unzipped.push([...files.keys()].sort())
      return files
    },
  })
  return { cache, reads, unzipped }
}

test('试听后开始：开局不再读库，补解时不再解试听已经解过的音频与难度；开局拿到的是整份归档', async () => {
  const { cache, reads, unzipped } = probe({ s: setZip() })

  const preview = await cache.entries('s', ['Audio.mp3', 'HARD.osu'])
  assert.ok(preview)
  assert.deepEqual(reads, ['s'])
  assert.deepEqual(unzipped, [['audio.mp3', 'hard.osu']], '试听只解音频与这一份难度')

  const full = await cache.full('s')
  assert.ok(full)
  assert.deepEqual(reads, ['s'], '开局不再读库')
  assert.deepEqual(unzipped[1], ['bg.jpg', 'easy.osu', 'sb/star.png'], '开局只补解还缺的文件')
  assert.deepEqual([...full.files.keys()].sort(), ['audio.mp3', 'bg.jpg', 'easy.osu', 'hard.osu', 'sb/star.png'])
  assert.deepEqual([...full.difficulties.keys()].sort(), ['easy.osu', 'hard.osu'])
  assert.equal((await full.difficulties.get('hard.osu')!.load()).metadata.version, 'Hard')
  assert.deepEqual([...full.files.get('audio.mp3')!], [...new Uint8Array(4000).fill(9)], '试听解出的音频字节原样进整份归档')
})

test('试听的解压还在飞时点开始：只读一次库，开局等试听解完再补解，同一批文件不解两遍', async () => {
  const { cache, reads, unzipped } = probe({ s: setZip() })
  const [preview, full] = await Promise.all([cache.entries('s', ['audio.mp3', 'hard.osu']), cache.full('s')])
  assert.ok(preview && full)
  assert.deepEqual(reads, ['s'])
  assert.deepEqual(unzipped, [['audio.mp3', 'hard.osu'], ['bg.jpg', 'easy.osu', 'sb/star.png']])
})

test('整份之后：再开局、再试听同集任何难度都直接给同一份整份归档，不读库不解压（开局的音轨缓存按归档对象认，`playTrackCache.ts`）', async () => {
  const { cache, reads, unzipped } = probe({ s: setZip() })
  const full = await cache.full('s')
  assert.deepEqual(unzipped, [['audio.mp3', 'bg.jpg', 'easy.osu', 'hard.osu', 'sb/star.png']], '没试听过：一次解整份')
  assert.equal(await cache.full('s'), full)
  assert.equal(await cache.entries('s', ['audio.mp3', 'easy.osu']), full)
  assert.deepEqual(reads, ['s'])
  assert.equal(unzipped.length, 1)
})

test('同集试听另一份难度：只补解这一份，音频不再解', async () => {
  const { cache, reads, unzipped } = probe({ s: setZip() })
  await cache.entries('s', ['audio.mp3', 'hard.osu'])
  const easy = await cache.entries('s', ['audio.mp3', 'easy.osu'])
  assert.ok(easy?.difficulties.has('easy.osu'))
  assert.deepEqual(reads, ['s'])
  assert.deepEqual(unzipped, [['audio.mp3', 'hard.osu'], ['easy.osu']])
})

test('换到别的集合丢掉旧的一份；forget 之后（删除、被重新导入替换）重新读库', async () => {
  const { cache, reads } = probe({ s: setZip(), t: setZip() })
  await cache.full('s')
  await cache.full('t')
  await cache.full('s')
  assert.deepEqual(reads, ['s', 't', 's'])
  cache.forget('s')
  await cache.full('s')
  assert.deepEqual(reads, ['s', 't', 's', 's'])
})

test('库里没有这一集：两种取法都给 null，下次再来重新读库（不把「没有」记下来）', async () => {
  const { cache, reads } = probe({})
  assert.equal(await cache.entries('x', ['audio.mp3']), null)
  assert.equal(await cache.full('x'), null)
  assert.deepEqual(reads, ['x', 'x'])
})
