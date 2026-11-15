// 40：往成绩库里播种历史成绩（形状同 `src/scores/scoreStore.ts`），游玩排行榜从选歌页那份清单读到它们。原在 `40-gameplay-leaderboard.spec.ts`，48j 起共用。

import type { Page } from '@playwright/test'
import type { FrameAction } from './watch27'

export interface SeedScore {
  id: string
  totalScore: number
  accuracy: number
  highestCombo: number
  playedAt: number
  /** 回放帧；不给就是空回放（排行榜只读记录，不读回放）。 */
  frames?: FrameAction[]
}

/** 导入后把成绩写进 IndexedDB。md5、标题、模式从库元数据读，与产品落库时用的是同一批字段。 */
export async function seedScores(page: Page, scores: SeedScore[]): Promise<void> {
  const meta = await page.evaluate(
    () =>
      new Promise<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string } | null>((resolve) => {
        const request = indexedDB.open('osu-web-library-meta')
        request.onsuccess = () => {
          const read = request.result.transaction('meta', 'readonly').objectStore('meta').getAll()
          read.onsuccess = () => {
            const sets = read.result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }> }>
            resolve(sets[0]?.sets[0] ?? null)
          }
        }
        request.onerror = () => resolve(null)
      }),
  )
  if (!meta) throw new Error('导入后读不到库元数据')
  await page.evaluate(
    async ({ meta, scores }) => {
      const open = (dbName: string, storeName: string): Promise<IDBDatabase> =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open(dbName, 1)
          request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName)
          }
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const put = (db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const recordsDb = await open('osu-web-scores', 'records')
      const replaysDb = await open('osu-web-scores-replays', 'replays')
      for (const { frames, ...score } of scores) {
        const record = { beatmapMd5: meta.beatmapMd5, mode: meta.mode, title: meta.title, artist: meta.artist, version: meta.version, rank: 3, mods: [] as string[], ...score }
        await put(recordsDb, 'records', record.id, record)
        await put(replaysDb, 'replays', record.id, { formatVersion: 1, mode: meta.mode, mods: [], frames: frames ?? [] })
      }
      recordsDb.close()
      replaysDb.close()
    },
    { meta, scores },
  )
}
