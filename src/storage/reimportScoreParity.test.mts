/**
 * 35 号票追加的两条「照官方、否则玩家会莫名其妙丢成绩」绝对值断言（`.scratch/rebuild/issues/35-library-management.md`），
 * 按官方本地榜的口径（`Online/Leaderboards/LeaderboardManager.cs:74-81`：成绩的谱面哈希等于难度现在的哈希）：
 *
 *   1. 重导入一个内容完全相同的 `.osz` 是无操作，成绩照旧列出。
 *   2. 替换导入后，内容没变的难度（md5 相同）成绩照旧列出（官方 `Beatmaps/BeatmapImporter.cs:93-103` 把成绩转到新难度上，
 *      本仓成绩按 `beatmapMd5` 关联，md5 没变就天然还对得上）；内容变了的难度，旧成绩不再列出（官方旧难度软删除、成绩跟着它走，
 *      `:117-120`），记录仍在成绩库里，不删。
 *
 * 这里把 `storage/import.ts`（写库）、`scores/scoreStore.ts`（成绩记录）与 `scores/scoresOfDifficulty.ts`（列哪些成绩）串起来走一遍：
 * 「重导入之后这条成绩还列不列」取决于重导入后难度的 md5，这条链路必须真正走一遍 `importOszFiles`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import type { KvStore } from './kvStore.ts'
import { createLibraryStore } from './library.ts'
import type { StoredBeatmapSet, StoredBeatmapSetMeta } from './library.ts'
import { importOszFiles } from './import.ts'
import { createScoreStore, listAllScores } from '../scores/scoreStore.ts'
import { scoresOfDifficulty } from '../scores/scoresOfDifficulty.ts'
import type { StoredScoreRecord } from '../scores/types.ts'
import type { Replay } from '../replay/types.ts'
import { ScoreRank } from '../scoring/rank.ts'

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

function newScoreStore() {
  return createScoreStore(memoryStore<StoredScoreRecord>(), memoryStore<Replay>())
}

const encoder = new TextEncoder()

/** `variant` 只改变物件坐标（影响原始字节与 md5），从不改变 `[Metadata]` 里任何字段——
 *  这样测的是「标题 / 艺术家 / 难度名都没变、但内容确实变了」这个场景：旧成绩不能因为名字相同就挂到新难度上。 */
function osuBytes(opts: { version: string; beatmapSetId: number; title?: string; variant?: number }): Uint8Array {
  const title = opts.title ?? 'Test Track'
  const x = 100 + (opts.variant ?? 0)
  return encoder.encode(
    [
      'osu file format v14',
      '',
      '[General]',
      'AudioFilename: audio.mp3',
      'Mode: 0',
      '',
      '[Metadata]',
      `Title:${title}`,
      'Artist:Test Artist',
      'Creator:Test Creator',
      `Version:${opts.version}`,
      `BeatmapSetID:${opts.beatmapSetId}`,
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
      `${x},100,1000,1,0,0:0:0:0:`,
      '',
    ].join('\n'),
  )
}

function osz(entries: Record<string, Uint8Array>): ArrayBuffer {
  return zipSync(entries).buffer as ArrayBuffer
}

function fakeScore(beatmapMd5: string, title: string, version: string): StoredScoreRecord {
  return {
    id: `score-${beatmapMd5}-${version}`,
    beatmapMd5,
    mode: 'osu',
    title,
    artist: 'Test Artist',
    version,
    totalScore: 900000,
    accuracy: 0.95,
    highestCombo: 100,
    rank: ScoreRank.S,
    mods: [],
    playedAt: 0,
  }
}

const idsOf = (list: readonly StoredScoreRecord[]): string[] => list.map((s) => s.id)

test('绝对值断言 1：重导入内容完全相同的 .osz 是无操作，成绩照旧列出', async () => {
  const store = newStore()
  const scores = newScoreStore()
  const data = osz({ 'diff.osu': osuBytes({ version: 'Insane', beatmapSetId: 42 }) })

  const first = await importOszFiles(store, [{ filename: 'set.osz', data }])
  assert.equal(first.outcomes[0].kind, 'imported')
  const meta = await store.meta.get((first.outcomes[0] as { id: string }).id)
  const md5 = meta!.sets[0].beatmapMd5
  assert.notEqual(md5, '') // 前提检查：这份夹具确实能算出一个真实 md5，不是靠退化成空字符串通过

  const score = fakeScore(md5, 'Test Track', 'Insane')
  await scores.records.set(score.id, score)

  // 重导入完全相同的字节。
  const second = await importOszFiles(store, [{ filename: 'set-again.osz', data }])
  assert.equal(second.outcomes[0].kind, 'duplicate') // 不是 replaced/imported——无操作

  // 库里只有一份记录，md5 没有变化。
  const allMeta = await store.meta.values()
  assert.equal(allMeta.length, 1)
  const diff = allMeta[0]!.sets[0]!
  assert.equal(diff.beatmapMd5, md5)

  assert.deepEqual(idsOf(scoresOfDifficulty(await listAllScores(scores), diff)), [score.id])
})

test('绝对值断言 2：替换导入后，内容没变的难度成绩照旧列出；内容变了的难度旧成绩不再列出，记录仍在成绩库里', async () => {
  const store = newStore()
  const scores = newScoreStore()

  const v1 = await importOszFiles(store, [
    {
      filename: 'set-v1.osz',
      data: osz({
        'a.osu': osuBytes({ version: 'Normal', beatmapSetId: 7 }),
        'b.osu': osuBytes({ version: 'Insane', beatmapSetId: 7 }),
      }),
    },
  ])
  assert.equal(v1.outcomes[0].kind, 'imported')
  const v1Meta = await store.meta.get((v1.outcomes[0] as { id: string }).id)
  const aMd5V1 = v1Meta!.sets.find((d) => d.difficultyFilename === 'a.osu')!.beatmapMd5
  const bMd5V1 = v1Meta!.sets.find((d) => d.difficultyFilename === 'b.osu')!.beatmapMd5
  assert.notEqual(aMd5V1, '')
  assert.notEqual(bMd5V1, '')

  const scoreOnA = fakeScore(aMd5V1, 'Test Track', 'Normal')
  const scoreOnB = fakeScore(bMd5V1, 'Test Track', 'Insane')
  await scores.records.set(scoreOnA.id, scoreOnA)
  await scores.records.set(scoreOnB.id, scoreOnB)

  // v2：a.osu 字节完全不变，b.osu 的物件坐标变了（内容变了，`[Metadata]` 的 title/artist/version 原样保留）。
  const v2 = await importOszFiles(store, [
    {
      filename: 'set-v2.osz',
      data: osz({
        'a.osu': osuBytes({ version: 'Normal', beatmapSetId: 7 }),
        'b.osu': osuBytes({ version: 'Insane', beatmapSetId: 7, variant: 1 }),
      }),
    },
  ])
  assert.equal(v2.outcomes[0].kind, 'replaced')

  const v2Meta = await store.meta.get((v2.outcomes[0] as { id: string }).id)
  const aV2 = v2Meta!.sets.find((d) => d.difficultyFilename === 'a.osu')!
  const bV2 = v2Meta!.sets.find((d) => d.difficultyFilename === 'b.osu')!
  assert.equal(aV2.beatmapMd5, aMd5V1) // a 难度字节没变 ⇒ md5 逐字节相同
  assert.notEqual(bV2.beatmapMd5, bMd5V1) // 前提检查：b 内容确实变了

  const allScores = await listAllScores(scores)
  // a 难度：md5 没变，旧成绩照旧列出。
  assert.deepEqual(idsOf(scoresOfDifficulty(allScores, aV2)), [scoreOnA.id])
  // b 难度：难度名照旧是 'Insane'，但内容变了——旧成绩不再列出（官方旧难度软删除，成绩跟着它走）。
  assert.deepEqual(idsOf(scoresOfDifficulty(allScores, bV2)), [])
  // 记录本身不删：两条都还在成绩库里。
  assert.deepEqual(idsOf(allScores).sort(), [scoreOnA.id, scoreOnB.id].sort())
})
