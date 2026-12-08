// 29 号票：本地成绩持久化层。record/replay 两个独立 store 的理由见 `types.ts` 头注释；
// 与 `storage/library.ts` 的 raw/meta 拆分同构，但权威方向刻意选成相反的一侧：
//
//   - **写入**：先写 `replays`、再写 `records`——中途失败最多留下一份没有对应记录、找不到入口的
//     悬空回放（无害，永远不会被列出/展示），不会出现"排行榜列出一条成绩、点开却读不到回放"的
//     用户可见 bug。
//   - **删除**：先删 `records`、再删 `replays`——中途失败最多留下一份同样找不到入口的悬空回放，
//     不会出现"记录还在排行榜里、点开却读不到回放"。
//
// 两个方向都刻意让"记录"当锚点、"回放"允许滞后/悬空，因为 `records`（轻，`values()` 全表扫描
// 驱动排行榜列表）比 `replays`（重，随谱面时长线性增长）更该被当作"这条成绩是否存在"的权威。

import type { KvStore } from '../storage/kvStore.ts'
import { createIdbStore, generateId } from '../storage/kvStore.ts'
import type { Replay } from '../replay/types.ts'
import type { RulesetId } from '../beatmap/types.ts'
import type { ScoreRank } from '../scoring/rank.ts'
import type { HitResult } from '../scoring/hitResult.ts'
import { toStoredStatistics } from './storedStatistics.ts'
import type { StoredScoreRecord } from './types.ts'
import type { ArcadeModeId } from '../arcade/core/types.ts'

export interface ScoreStore {
  records: KvStore<StoredScoreRecord>
  replays: KvStore<Replay>
}

export function createScoreStore(records: KvStore<StoredScoreRecord>, replays: KvStore<Replay>): ScoreStore {
  return { records, replays }
}

/** 生产环境单例——真正落 IndexedDB，两个独立数据库（CLAUDE.md 记录的既有事实："7 个 store 各自
 *  是一个独立的 IndexedDB 数据库"）。测试不复用它，见各 `*.test.mts` 自己搭的内存 `KvStore`。 */
export const scoreStore: ScoreStore = createScoreStore(
  createIdbStore<StoredScoreRecord>('osu-web-scores', 'records'),
  createIdbStore<Replay>('osu-web-scores-replays', 'replays'),
)

export interface SaveScoreInput {
  beatmapMd5: string
  mode: RulesetId
  title: string
  titleUnicode?: string
  artist: string
  artistUnicode?: string
  version: string
  totalScore: number
  accuracy: number
  highestCombo: number
  rank: ScoreRank
  mods: readonly string[]
  replay: Replay
  /** 48o：各判定结果的计数与满分模拟计数（`ModeRulesetScoreState` 的同名两项），存成 `statistics` / `maximumStatistics`（`storedStatistics.ts`）。不给就不存（旧调用方）。 */
  scoreResultCounts?: ReadonlyMap<HitResult, number>
  maximumResultCounts?: ReadonlyMap<HitResult, number>
  /** #160: arcade mode of the session (`mode` is then the source mode). Written only when given. */
  arcade?: ArcadeModeId
  /** 供测试注入固定时钟；生产默认 `Date.now`。 */
  now?: () => number
}

export async function saveScore(store: ScoreStore, input: SaveScoreInput): Promise<StoredScoreRecord> {
  const id = generateId()
  await store.replays.set(id, input.replay)
  const record: StoredScoreRecord = {
    id,
    beatmapMd5: input.beatmapMd5,
    mode: input.mode,
    title: input.title,
    titleUnicode: input.titleUnicode,
    artist: input.artist,
    artistUnicode: input.artistUnicode,
    version: input.version,
    totalScore: input.totalScore,
    accuracy: input.accuracy,
    highestCombo: input.highestCombo,
    rank: input.rank,
    mods: input.mods,
    playedAt: (input.now ?? Date.now)(),
    // 48o：只在调用方给了计数时才带这两个字段（没给 = 旧形状，字段根本不在记录上）。
    ...(input.scoreResultCounts !== undefined ? { statistics: toStoredStatistics(input.scoreResultCounts) } : {}),
    ...(input.maximumResultCounts !== undefined ? { maximumStatistics: toStoredStatistics(input.maximumResultCounts) } : {}),
    ...(input.arcade !== undefined ? { arcade: input.arcade } : {}),
  }
  await store.records.set(id, record)
  return record
}

export async function listAllScores(store: ScoreStore): Promise<StoredScoreRecord[]> {
  return store.records.values()
}

export async function getReplay(store: ScoreStore, id: string): Promise<Replay | undefined> {
  return store.replays.get(id)
}

export async function deleteScore(store: ScoreStore, id: string): Promise<void> {
  await store.records.del(id)
  await store.replays.del(id)
}

export async function deleteScores(store: ScoreStore, ids: readonly string[]): Promise<void> {
  for (const id of ids) await deleteScore(store, id)
}

/**
 * 删除全部成绩（300 设置页「删除全部成绩」，官方 `ScoreManager.Delete()`）。顺序同 `deleteScore`：先清全部记录（列表的锚点），再清全部回放；
 * 中途失败最多留下找不到入口的悬空回放，不会出现「排行榜列出一条成绩、点开读不到回放」。
 * 返回是否真的删掉了成绩记录（没有成绩时为 false，设置页据此给「没有可删」的提示）。
 */
export async function deleteAllScores(store: ScoreStore): Promise<boolean> {
  const recordIds = await store.records.keys()
  for (const id of recordIds) await store.records.del(id)
  for (const id of await store.replays.keys()) await store.replays.del(id)
  return recordIds.length > 0
}
