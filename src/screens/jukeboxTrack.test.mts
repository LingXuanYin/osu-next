// 51 R3 / T1-7：选歌页与主菜单共用的点唱机曲目构造（`jukeboxTrackFor`）。字段照难度元数据逐一搬运，`load` 惰性：只有轮到这首才取归档。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { BeatmapArchive } from '../beatmap/osz.ts'
import { ControlPointInfo } from '../beatmap/controlPoints.ts'
import type { StoredDifficultyMeta } from '../storage/library.ts'
import { jukeboxTrackFor } from './jukeboxTrack.ts'

function diffMeta(over: Partial<StoredDifficultyMeta> = {}): StoredDifficultyMeta {
  return {
    title: 'Title',
    artist: 'Artist',
    titleUnicode: 'タイトル',
    artistUnicode: 'アーティスト',
    previewTime: 1234,
    lengthMs: 56_789,
    difficultyFilename: 'a.osu',
    audioFilename: 'audio.mp3',
    ...over,
  } as StoredDifficultyMeta
}

function archiveWith(options: { audio?: boolean; difficulty?: 'ok' | 'missing' | 'unparsable' }): BeatmapArchive {
  const controlPoints = new ControlPointInfo()
  const files = new Map<string, Uint8Array>()
  if (options.audio !== false) files.set('Audio.MP3', new Uint8Array([1, 2, 3]))
  const difficulties = new Map<string, { meta: never; load: () => Promise<never> }>()
  if (options.difficulty !== 'missing') {
    difficulties.set('a.osu', {
      meta: undefined as never,
      load: async () => (options.difficulty === 'unparsable' ? (null as never) : ({ controlPoints } as never)),
    })
  }
  return { files, difficulties } as unknown as BeatmapArchive
}

test('字段照难度元数据搬运：id 是集合 id，artist 空串变 undefined，diffKey 是难度文件名', () => {
  const track = jukeboxTrackFor('set-1', diffMeta(), async () => null)
  assert.equal(track.id, 'set-1')
  assert.equal(track.title, 'Title')
  assert.equal(track.artist, 'Artist')
  assert.equal(track.titleUnicode, 'タイトル')
  assert.equal(track.artistUnicode, 'アーティスト')
  assert.equal(track.previewTime, 1234)
  assert.equal(track.lengthMs, 56_789)
  assert.equal(track.diffKey, 'a.osu')
  assert.equal(jukeboxTrackFor('set-1', diffMeta({ artist: '' }), async () => null).artist, undefined)
})

test('load 惰性：构造时不取归档；轮到时取一次，音频按文件名（忽略大小写）、控制点来自该难度', async () => {
  let asked: string[] = []
  const archive = archiveWith({})
  const track = jukeboxTrackFor('set-1', diffMeta(), async (id) => {
    asked.push(id)
    return archive
  })
  assert.deepEqual(asked, [])
  const loaded = await track.load()
  assert.deepEqual(asked, ['set-1'])
  assert.deepEqual([...loaded.audioBytes], [1, 2, 3])
  assert.ok(loaded.controlPoints instanceof ControlPointInfo)
  asked = []
})

test('load 的三条失败：归档不存在、缺音频、难度不存在或解析不出', async () => {
  await assert.rejects(jukeboxTrackFor('set-9', diffMeta(), async () => null).load(), /Raw data of beatmap set set-9 not found/)
  await assert.rejects(jukeboxTrackFor('set-9', diffMeta(), async () => archiveWith({ audio: false })).load(), /set-9 is missing audio file audio\.mp3/)
  await assert.rejects(jukeboxTrackFor('set-9', diffMeta(), async () => archiveWith({ difficulty: 'missing' })).load(), /Failed to parse difficulty a\.osu of beatmap set set-9/)
  await assert.rejects(jukeboxTrackFor('set-9', diffMeta(), async () => archiveWith({ difficulty: 'unparsable' })).load(), /Failed to parse difficulty a\.osu/)
})
