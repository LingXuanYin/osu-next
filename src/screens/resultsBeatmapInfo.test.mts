// 51 R3 / T1-9：`resultsBeatmapInfoOf` 把谱面元数据的六个字段原样搬进结算页的谱面信息，不多不少。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { resultsBeatmapInfoOf } from './resultsBeatmapInfo.ts'

test('六个字段原样搬运（含原文标题 / 艺术家），不带别的元数据', () => {
  const beatmap = parseBeatmap(
    'osu file format v14\n\n[Metadata]\nTitle:T\nTitleUnicode:タ\nArtist:A\nArtistUnicode:ア\nCreator:C\nVersion:V\nSource:S\nTags:x y\n',
    { onWarning: () => {} },
  )
  assert.deepEqual(resultsBeatmapInfoOf(beatmap.metadata), {
    title: 'T',
    titleUnicode: 'タ',
    artist: 'A',
    artistUnicode: 'ア',
    creator: 'C',
    version: 'V',
  })
})
