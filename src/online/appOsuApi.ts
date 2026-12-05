// #50 D2：osu! API 缓存层的浏览器单例（`OsuApi` 接上账号的已认证请求与 IndexedDB），以及选歌页排行榜的范围（本地 / 全球）。逻辑与单测在 `osuApi.ts`。
//
// 退出登录（或续期被拒、会话被清）时清掉 Best / Recent 缓存与内存里的谱面榜：只在从已登录 / 连接中落到未登录的那一下清，
// 从没登录过的访客不为此开库。

import { writable } from 'svelte/store'
import { createIdbStore } from '../storage/kvStore.ts'
import { osuAccount } from './appAccount.ts'
import { OsuApi } from './osuApi.ts'
import type { AccountPhase } from './osuAccount.ts'

export const osuApi = new OsuApi({
  get: (path) => osuAccount.apiGet(path),
  userId: () => (osuAccount.snapshot.phase === 'signedIn' ? (osuAccount.snapshot.user?.id ?? null) : null),
  now: () => Date.now(),
  store: createIdbStore<unknown>('osu-web-online-cache', 'scores'),
})

let lastPhase: AccountPhase = osuAccount.snapshot.phase
osuAccount.subscribe((snapshot) => {
  const was = lastPhase
  lastPhase = snapshot.phase
  if ((was === 'signedIn' || was === 'connecting') && snapshot.phase === 'signedOut') void osuApi.clear().catch((error: unknown) => console.error('[osu api] clearing the cache failed', error))
})

/**
 * 选歌页排行榜的范围。官方有 本地 / 全球 / 国家 / 好友 / 战队（`BeatmapLeaderboardScope.cs`），本站只做本地与全球：
 * 国家榜、好友榜要 supporter 或好友列表（`BeatmapLeaderboardScope.RequiresSupporter`、`LeaderboardManager.cs:110-121`），战队榜要战队，
 * 都要再开 API 白名单与授权范围（`friends.read`），本 PR 不做。
 * 官方把范围存进设置（`OsuSetting.BeatmapDetailTab`，缺省全球，`BeatmapDetailsArea.Header.cs:103-118`）；本站缺省本地（多数访客没有中转或没登录），只在本次会话内记住。
 */
export type LeaderboardScope = 'local' | 'global'
export const leaderboardScope = writable<LeaderboardScope>('local')
