// 渠道的共享排行榜：通过的一局存进本地成绩库后，把成绩报给渠道的服务端（`App.svelte` 的落库处调用）。
// 目前只有 Reddit Devvit：`POST /api/score`，服务端按本帖、本版块各留每人每难度最好成绩（`channels/reddit-devvit/src/server/server.ts`），
// 帖子的启动页显示前几名。网页版与小红书没有服务端，调用是空操作。失败只记一条告警，不影响结算页。
import type { StoredScoreRecord } from '../scores/types.ts'
import { CHANNEL_CAPS } from './platform.ts'

export function reportChannelScore(record: StoredScoreRecord): void {
  if (!CHANNEL_CAPS.sharedLeaderboard) return
  const body = {
    beatmapMd5: record.beatmapMd5,
    mode: record.mode,
    title: record.title,
    artist: record.artist,
    version: record.version,
    rank: record.rank,
    totalScore: record.totalScore,
    accuracy: record.accuracy,
    highestCombo: record.highestCombo,
    mods: [...record.mods],
  }
  fetch('/api/score', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then((res) => {
      // 401 是没登录 Reddit 的观众：不上榜，不算错误。
      if (!res.ok && res.status !== 401) console.warn('[channel] score report failed:', res.status)
    })
    .catch((err: unknown) => console.warn('[channel] score report failed:', err))
}
