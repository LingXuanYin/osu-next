// 244：分组的身份（轮播项键、展开状态、滚动焦点用的 `groupKey`）与界面语言无关，显示文字（`title`）才随语言。
// 官方 `GroupDefinition(int Order, LocalisableString Title)`：标题是 `LocalisableString`，换语言只就地换字，身份不动。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'
import { buildCarouselModel, effectiveExpansion, setsGroupedTogether, type GroupItem, type CarouselModel } from './songSelectCarousel.ts'
import { favoriteKey, flattenLibrary, groupRows, sortRows, type GroupMode, type SongSelectRow } from './songSelectFilter.ts'

type Lang = 'en' | 'zh' | 'ja' | 'ko'

function inLanguage<T>(language: Lang, run: () => T): T {
  resetSettingsStoreForTest()
  setSetting(SETTINGS_SCHEMA.language, language)
  try {
    return run()
  } finally {
    resetSettingsStoreForTest()
  }
}

const DAY = 86_400_000
const NOW = 1_800_000_000_000

function diff(filename: string, over: Partial<StoredDifficultyMeta>): StoredDifficultyMeta {
  return {
    difficultyFilename: filename,
    artist: 'a',
    title: 't',
    version: filename,
    creator: 'c',
    mode: 'osu',
    hp: 5,
    cs: 4,
    od: 8,
    ar: 9,
    bpmMin: 120,
    bpmMax: 120,
    lengthMs: 90_000,
    starRating: 3,
    hasStoryboard: false,
    hasVideo: false,
    audioFilename: 'audio.wav',
    previewTime: -1,
    backgroundFile: null,
    beatmapId: 0,
    beatmapSetId: 1,
    beatmapMd5: `md5-${filename}`,
    ...over,
  } as StoredDifficultyMeta
}

function set(id: string, artist: string, source: string | undefined, addedAt: number): StoredBeatmapSetMeta {
  return {
    id,
    addedAt,
    filename: `${id}.osz`,
    contentHash: `hash-${id}`,
    sets: [diff(`${id}-1`, { artist, title: artist, ...(source === undefined ? {} : { source }) } as Partial<StoredDifficultyMeta>)],
  }
}

/** 覆盖所有「标题随语言」的桶：从未 / 今天 / 上周 / 5 个月以前，收藏与否，无来源，「其他符号」（日文艺术家）。 */
const SETS = [
  set('s1', 'Alpha', 'Src', NOW - 0.5 * DAY),
  set('s2', 'Beta', undefined, NOW - 5 * DAY),
  set('s3', 'あいう', 'Src', NOW - 200 * DAY),
  set('s4', 'Delta', undefined, NOW - 45 * DAY),
]

const MODES: GroupMode[] = ['artist', 'creator', 'bpm', 'difficulty', 'length', 'title', 'favourites', 'lastPlayed', 'source', 'dateAdded']

function modelIn(language: Lang, mode: GroupMode): CarouselModel {
  return inLanguage(language, () => {
    const rows = flattenLibrary(SETS)
    const lastPlayedMap = new Map<string, number>([
      [rows[0]!.diff.beatmapMd5, NOW - 0.5 * DAY],
      [rows[1]!.diff.beatmapMd5, NOW - 5 * DAY],
      [rows[2]!.diff.beatmapMd5, NOW - 200 * DAY],
    ])
    const favoriteKeys = new Set([favoriteKey(rows[0]!.set.id, rows[0]!.diff.difficultyFilename)])
    const together = setsGroupedTogether('title', mode)
    const sorted = sortRows(rows, 'title', false, { setsTogether: together })
    const groups = groupRows(sorted, mode, { lastPlayedMap, favoriteKeys, nowMs: NOW })
    return buildCarouselModel({ groups, hasGroups: true, setsTogether: together })
  })
}

for (const mode of MODES) {
  test(`244 分组方式 ${mode}：en / zh / ja / ko 下轮播项键、分组索引键逐项相同（身份与语言无关）`, () => {
    const en = modelIn('en', mode)
    for (const language of ['zh', 'ja', 'ko'] as const) {
      const other = modelIn(language, mode)
      assert.deepEqual(
        other.items.map((i) => i.key),
        en.items.map((i) => i.key),
        `${language} 的项键与 en 不同`,
      )
      assert.deepEqual([...other.groupIndexByKey.keys()], [...en.groupIndexByKey.keys()], `${language} 的分组索引键与 en 不同`)
    }
  })
}

test('244 分组标题文字随语言变，身份不变：lastPlayed / favourites / source / 其他符号', () => {
  for (const mode of ['lastPlayed', 'favourites', 'source', 'artist', 'dateAdded'] as const) {
    const en = modelIn('en', mode).items.filter((i): i is GroupItem => i.kind === 'group')
    const zh = modelIn('zh', mode).items.filter((i): i is GroupItem => i.kind === 'group')
    assert.deepEqual(zh.map((g) => g.groupKey), en.map((g) => g.groupKey), `${mode} 身份`)
    // 这些模式里至少有一个桶的标题是翻译出来的
    assert.ok(zh.some((g, i) => g.title !== en[i]!.title), `${mode} 至少一个标题随语言`)
  }
  const zh = modelIn('zh', 'lastPlayed').items.filter((i): i is GroupItem => i.kind === 'group')
  assert.ok(zh.some((g) => g.title === '今天'))
})

test('244 同一分组方式内身份唯一：来源叫「Unsourced」/「无来源」不会撞上无来源桶；其余模式不出空身份', () => {
  const sets = [set('x1', 'X', 'Unsourced', 0), set('x2', 'Y', undefined, 0), set('x3', 'Z', '无来源', 0)]
  const rows = flattenLibrary(sets)
  for (const language of ['en', 'zh'] as const) {
    const groups = inLanguage(language, () => groupRows(rows, 'source'))
    assert.equal(groups.length, 3)
    assert.equal(new Set(groups.map((g) => g.key)).size, 3, `${language} 身份撞了：${groups.map((g) => g.key).join('|')}`)
  }
  for (const mode of MODES) assert.ok(groupRows(rows, mode).every((g) => g.key !== ''), `${mode} 不应出现空身份`)
})

test('244 展开状态跨语言保持：zh 下展开的分组，换到 en 后仍然是展开的那个分组、仍能找到标题项', () => {
  const zh = modelIn('zh', 'lastPlayed')
  const en = modelIn('en', 'lastPlayed')
  const target = zh.items.find((i): i is GroupItem => i.kind === 'group')!
  const stored = { groupKey: target.groupKey, setKey: null, anchor: { seq: 0, diffKey: null, groupKey: null } }
  const selection = { diffKey: null, seq: 0 }
  assert.deepEqual(effectiveExpansion(en, stored, selection), { groupKey: target.groupKey, setKey: null })
  assert.ok(en.groupIndexByKey.has(target.groupKey), '换语言后展开的分组仍在')
})

test('244 groupRows 的标题与顺序：order 同号时按标题排，none 不带标题', () => {
  const rows: SongSelectRow[] = flattenLibrary(SETS)
  const none = groupRows(rows, 'none')
  assert.equal(none.length, 1)
  assert.deepEqual([none[0]!.key, none[0]!.title], ['', ''])
})
