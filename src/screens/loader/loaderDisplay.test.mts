// 16b S1 U7：过渡屏展示项（官方 BeatmapMetadataDisplay.cs:118-226 的标题、艺术家、难度名、Source、Mapper、星级）。
// 展示项只有官方那几项；形状用例钉住展示项的集合。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildLoaderDisplay, pickRomanisable, type LoaderDisplayInput } from './loaderDisplay.ts'

function input(overrides: Partial<LoaderDisplayInput> = {}): LoaderDisplayInput {
  return {
    title: 'Romanised Title',
    titleUnicode: '原文标题',
    artist: 'Artist',
    artistUnicode: '原文艺人',
    difficultyName: 'Insane',
    source: 'Some Source',
    mapper: 'mapper',
    stars: 5.678,
    ...overrides,
  }
}

// ---- 标题与艺术家：官方 RomanisableString 的默认口径 ----

test('U7 pickRomanisable：罗马字与原文都有时，按偏好取一个；缺一项就用另一项', () => {
  assert.equal(pickRomanisable('Title', '标题', false), 'Title')
  assert.equal(pickRomanisable('Title', '标题', true), '标题')
  assert.equal(pickRomanisable('', '标题', false), '标题')
  assert.equal(pickRomanisable('Title', '', true), 'Title')
  assert.equal(pickRomanisable('Title', undefined, true), 'Title')
  assert.equal(pickRomanisable('', undefined, false), '')
})

test('U7 标题与艺术家缺省显示罗马字（官方 ShowUnicode 默认 false），与选歌页的行文本一致', () => {
  const display = buildLoaderDisplay(input())
  assert.equal(display.title, 'Romanised Title')
  assert.equal(display.artist, 'Artist')
})

test('U7 偏好原文时标题与艺术家取原文', () => {
  const display = buildLoaderDisplay(input({ preferOriginal: true }))
  assert.equal(display.title, '原文标题')
  assert.equal(display.artist, '原文艺人')
})

test('U7 Source 与 Mapper 为空时显示 "-"（官方 BeatmapMetadataDisplay.cs:278）', () => {
  const display = buildLoaderDisplay(input({ source: '', mapper: '' }))
  assert.equal(display.source, '-')
  assert.equal(display.mapper, '-')
  assert.equal(buildLoaderDisplay(input()).source, 'Some Source')
})

test('U7 难度名原样显示（官方 :188 不加占位）', () => {
  assert.equal(buildLoaderDisplay(input()).difficultyName, 'Insane')
})

// ---- 星级：只格式化一个已经算好的数 ----

test('U7 星级：向下取整到两位后显示两位小数（官方 FormatStarRating，FormatUtils.cs:46-53）', () => {
  assert.equal(buildLoaderDisplay(input({ stars: 5.678 })).stars, '5.67')
  assert.equal(buildLoaderDisplay(input({ stars: 4.35 })).stars, '4.34')
  assert.equal(buildLoaderDisplay(input({ stars: -1 })).stars, '-')
})

test('形状：展示项只有官方 BeatmapMetadataDisplay 有的六项', () => {
  assert.deepEqual(Object.keys(buildLoaderDisplay(input())).sort(), ['artist', 'difficultyName', 'mapper', 'source', 'stars', 'title'])
})
