// 33 段 B：`src/scores/` 的文案随界面语言走（en / ja / ko；zh 逐字不变的断言留在各模块原有的单测里），以及成绩记录带上原文标题 / 艺术家。
// 期望值由本文件独立写出：en 取官方 `TimeDisplayExtensions.cs:60-105` 的简写（`5 secs` / `3 mins` / `2 hrs` / `2dys` / `3mos` / `2yrs`）与
// `BeatmapLeaderboardScore.Tooltip.cs:230`（`d MMMM yyyy HH:mm`、12 小时制 `h:mm tt`）；ja / ko 是自译。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank } from '../scoring/rank.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
import type { KvStore } from '../storage/kvStore.ts'
import type { Replay } from '../replay/types.ts'
import { failedScoreInput } from './failedScoreInput.ts'
import { rankAriaLabel } from './rankBadgeStyle.ts'
import { SCORE_MENU_LABELS, scoreMenuEntries } from './scoreContextMenu.ts'
import { statsUnavailableMessage, type StatsUnavailableReason } from './scoreDetail.ts'
import { createScoreStore, saveScore } from './scoreStore.ts'
import { formatAbsoluteDateTime, formatShortRelativeTime } from './scoreTimeLabel.ts'
import type { StoredScoreRecord } from './types.ts'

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

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = new Date(2026, 9, 14, 12, 0, 0).getTime()
const ago = (ms: number): number => NOW - ms

test('相对时间 en：官方简写，单复数分开（1 min / 5 mins、1dy / 2dys、1mo / 3mos、1yr / 2yrs）', () => {
  inLanguage('en', () => {
    assert.equal(formatShortRelativeTime(ago(0), NOW), 'just now')
    assert.equal(formatShortRelativeTime(ago(30 * SECOND), NOW), '30 secs')
    assert.equal(formatShortRelativeTime(ago(MINUTE), NOW), '1 min')
    assert.equal(formatShortRelativeTime(ago(5 * MINUTE), NOW), '5 mins')
    assert.equal(formatShortRelativeTime(ago(HOUR), NOW), '1 hr')
    assert.equal(formatShortRelativeTime(ago(3 * HOUR), NOW), '3 hrs')
    assert.equal(formatShortRelativeTime(ago(DAY), NOW), '1dy')
    assert.equal(formatShortRelativeTime(ago(2 * DAY), NOW), '2dys')
    assert.equal(formatShortRelativeTime(new Date(2026, 8, 14, 12, 0, 0).getTime(), NOW), '1mo')
    assert.equal(formatShortRelativeTime(new Date(2026, 7, 14, 12, 0, 0).getTime(), NOW), '2mos')
    assert.equal(formatShortRelativeTime(new Date(2025, 9, 14, 12, 0, 0).getTime(), NOW), '1yr')
    assert.equal(formatShortRelativeTime(new Date(2023, 9, 14, 12, 0, 0).getTime(), NOW), '3yrs')
    assert.equal(formatShortRelativeTime(0, NOW), '-')
  })
})

test('相对时间 ja / ko', () => {
  inLanguage('ja', () => {
    assert.equal(formatShortRelativeTime(ago(0), NOW), 'たった今')
    assert.equal(formatShortRelativeTime(ago(45 * SECOND), NOW), '45 秒前')
    assert.equal(formatShortRelativeTime(ago(5 * MINUTE), NOW), '5 分前')
    assert.equal(formatShortRelativeTime(ago(3 * HOUR), NOW), '3 時間前')
    assert.equal(formatShortRelativeTime(ago(2 * DAY), NOW), '2 日前')
    assert.equal(formatShortRelativeTime(new Date(2026, 7, 14, 12, 0, 0).getTime(), NOW), '2 か月前')
    assert.equal(formatShortRelativeTime(new Date(2023, 9, 14, 12, 0, 0).getTime(), NOW), '3 年前')
  })
  inLanguage('ko', () => {
    assert.equal(formatShortRelativeTime(ago(0), NOW), '방금')
    assert.equal(formatShortRelativeTime(ago(45 * SECOND), NOW), '45초 전')
    assert.equal(formatShortRelativeTime(ago(5 * MINUTE), NOW), '5분 전')
    assert.equal(formatShortRelativeTime(ago(3 * HOUR), NOW), '3시간 전')
    assert.equal(formatShortRelativeTime(ago(2 * DAY), NOW), '2일 전')
    assert.equal(formatShortRelativeTime(new Date(2026, 7, 14, 12, 0, 0).getTime(), NOW), '2개월 전')
    assert.equal(formatShortRelativeTime(new Date(2023, 9, 14, 12, 0, 0).getTime(), NOW), '3년 전')
  })
})

test('绝对日期 en：官方 `d MMMM yyyy HH:mm`；12 小时制 `h:mm tt`', () => {
  const at = (hour: number, minute: number): number => new Date(2026, 9, 14, hour, minute).getTime()
  inLanguage('en', () => {
    assert.equal(formatAbsoluteDateTime(at(8, 5), true), '14 October 2026 08:05')
    assert.equal(formatAbsoluteDateTime(at(23, 59), true), '14 October 2026 23:59')
    assert.equal(formatAbsoluteDateTime(at(8, 5), false), '14 October 2026 8:05 AM')
    assert.equal(formatAbsoluteDateTime(at(23, 59), false), '14 October 2026 11:59 PM')
    assert.equal(formatAbsoluteDateTime(at(0, 5), false), '14 October 2026 12:05 AM')
    assert.equal(formatAbsoluteDateTime(at(12, 30), false), '14 October 2026 12:30 PM')
    assert.equal(formatAbsoluteDateTime(new Date(2026, 0, 3, 9, 0).getTime(), true), '3 January 2026 09:00')
    assert.equal(formatAbsoluteDateTime(0, false), '-')
  })
})

test('绝对日期 ja / ko', () => {
  const at = (hour: number, minute: number): number => new Date(2026, 9, 14, hour, minute).getTime()
  inLanguage('ja', () => {
    assert.equal(formatAbsoluteDateTime(at(8, 5), true), '2026年10月14日 08:05')
    assert.equal(formatAbsoluteDateTime(at(8, 5), false), '2026年10月14日 午前8:05')
    assert.equal(formatAbsoluteDateTime(at(23, 59), false), '2026年10月14日 午後11:59')
  })
  inLanguage('ko', () => {
    assert.equal(formatAbsoluteDateTime(at(8, 5), true), '2026년 10월 14일 08:05')
    assert.equal(formatAbsoluteDateTime(at(8, 5), false), '2026년 10월 14일 오전 8:05')
    assert.equal(formatAbsoluteDateTime(at(23, 59), false), '2026년 10월 14일 오후 11:59')
  })
})

test('成绩右键菜单的文字随语言：en 取官方 `SongSelectStrings.UseTheseMods` / `WatchReplay`', () => {
  inLanguage('en', () => {
    assert.equal(SCORE_MENU_LABELS.useMods, 'Use these mods')
    assert.equal(SCORE_MENU_LABELS.watchReplay, 'Watch replay')
    assert.equal(SCORE_MENU_LABELS.delete, 'Delete')
    const labels = scoreMenuEntries({ copyable: ['HD'] }).flatMap((entry) => (entry.kind === 'item' ? [entry.label] : []))
    assert.deepEqual(labels, ['Use these mods', 'Watch replay', 'Delete'])
  })
  inLanguage('ja', () => {
    const labels = scoreMenuEntries({ copyable: ['HD'] }).flatMap((entry) => (entry.kind === 'item' ? [entry.label] : []))
    assert.equal(labels.length, 3)
    assert.ok(labels.every((label) => /[\u3040-\u30ff\u3400-\u9fff]/.test(label)), `ja 菜单应是日文：${labels.join(' / ')}`)
  })
  inLanguage('ko', () => {
    const labels = scoreMenuEntries({ copyable: ['HD'] }).flatMap((entry) => (entry.kind === 'item' ? [entry.label] : []))
    assert.ok(labels.every((label) => /[\uac00-\ud7af]/.test(label)), `ko 菜单应是韩文：${labels.join(' / ')}`)
  })
})

test('评级小牌的可读名称随语言', () => {
  inLanguage('en', () => {
    assert.equal(rankAriaLabel(ScoreRank.X), 'Rank SS')
    assert.equal(rankAriaLabel(ScoreRank.SH), 'Rank S (silver)')
    assert.equal(rankAriaLabel(ScoreRank.A), 'Rank A')
  })
  inLanguage('ja', () => assert.equal(rankAriaLabel(ScoreRank.XH), 'ランク SS（シルバー）'))
  inLanguage('ko', () => assert.equal(rankAriaLabel(ScoreRank.XH), '랭크 SS(실버)'))
})

test('详情页「算不出统计」的说明随语言：三种原因各一句、点明各自的原因、不含 CJK（en）', () => {
  const reasons: StatsUnavailableReason[] = ['beatmapMissing', 'replayMissing', 'resimFailed']
  inLanguage('en', () => {
    const messages = reasons.map(statsUnavailableMessage)
    assert.equal(new Set(messages).size, 3)
    for (const message of messages) assert.doesNotMatch(message, /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/, message)
    assert.match(statsUnavailableMessage('beatmapMissing'), /library/)
    assert.match(statsUnavailableMessage('replayMissing'), /replay/i)
    for (const message of messages) assert.match(message, /re-?simulat/i)
  })
  for (const language of ['ja', 'ko'] as const) {
    inLanguage(language, () => {
      const messages = reasons.map(statsUnavailableMessage)
      assert.equal(new Set(messages).size, 3)
      for (const message of messages) assert.doesNotMatch(message, /[一-鿿]{6}/, '不得是整句中文')
    })
  }
})

// ---- 成绩记录带上原文标题 / 艺术家（段 A 审查分给段 B：从排行榜进详情页走记录回退时，元数据开关也要生效）----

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

const REPLAY: Replay = { formatVersion: 1, mode: 'osu', mods: [], frames: [] }

test('saveScore 把 titleUnicode / artistUnicode 存进记录', async () => {
  const store = createScoreStore(memoryStore<StoredScoreRecord>(), memoryStore<Replay>())
  const record = await saveScore(store, {
    beatmapMd5: 'md5-u',
    mode: 'osu',
    title: 'Romanised',
    titleUnicode: 'ユニコード',
    artist: 'Artist',
    artistUnicode: 'アーティスト',
    version: 'Hard',
    totalScore: 1,
    accuracy: 1,
    highestCombo: 1,
    rank: ScoreRank.S,
    mods: [],
    replay: REPLAY,
  })
  assert.equal(record.titleUnicode, 'ユニコード')
  assert.equal(record.artistUnicode, 'アーティスト')
  assert.equal((await store.records.get(record.id))?.titleUnicode, 'ユニコード')
})

test('失败局入库的输入带上原文标题 / 艺术家', () => {
  const input = failedScoreInput({
    beatmapMd5: 'md5-f',
    beatmap: { general: { mode: 'osu' }, metadata: { title: 'T', titleUnicode: 'タイトル', artist: 'A', artistUnicode: 'アーティスト', version: 'V' } },
    mods: [],
    state: { totalScore: 1, accuracy: 0.5, highestCombo: 1, rank: ScoreRank.D },
    replay: REPLAY,
    playedAt: 1,
  })
  assert.equal(input.titleUnicode, 'タイトル')
  assert.equal(input.artistUnicode, 'アーティスト')
})
