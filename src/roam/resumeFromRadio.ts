// #135 漫游台整曲播放中开始游玩，从电台当前位置接续。官方没有这种开局方式（官方开局总从谱面开头起：`Player.StartGameplay` 的 `GameplayClockContainer.Reset(startClock: true)`，`Player.cs:1169-1174`），
// 有意偏离官方，见 #135 与 PRODUCT.md 漫游一段。
//
// 做法（leader 定）：开局照常起，输入交给电台自动，再把这一局往前 seek 到接续点（#121 的 `radioSeek`：自动在手的前跳，中间的物件由自动按各自的时刻判定，
// 静音追帧），玩家按任一游玩键接手（#87）。所以接续点之前不会出 Miss、不掉血；这一局 `everAuto` 为真、另记 `resumed`，不进成绩库（`radioRunStorable`）。
//
// 适用条件（这里一处判，`Gameplay` 开局时调）：
//   · 开关开（设置 `roamResumeFromRadio`，缺省开）；
//   · 玩家在漫游台按「开始游玩」那一刻，点唱机在放这张卡的整曲（不是缓冲中顶着的官方试听，也没被暂停）；放行那一刻它仍在放同一首整曲。
//     按的那一刻是试听、下载期间转正成整曲的，也从头开（issue：预览态照常从头开局）；结算页「下一张」、重开不经漫游台的「开始游玩」，从头开；
//   · 电台自动对这一局可用（`radioAutoAvailability` 为 `available`：RX / AP / AS / CN 不行）；
//   · 接续点（放行那一刻点唱机的时刻）晚于第一个物件（不晚的话开头本来就近），且接续点之后到最后一个物件结束还剩 ≥ 30 s。
// 不满足任何一条：返回 `null`，开局和以前完全一样。

import type { RadioAutoAvailability } from '../screens/radioAuto.ts'

/** 接续点之后至少还要有这么多可打的（毫秒）。 */
export const ROAM_RESUME_MIN_REMAINING_MS = 30_000

/** 某一刻点唱机的读数（`jukebox.getSnapshot()` 与 `currentTimeMs()`）。 */
export interface RoamResumeJukebox {
  /** 当前曲目的 id；电台的整曲是 `roam:<在线集合号>`（`radioTrackId`）。 */
  readonly trackId: string | null
  /** 真的在响（`playing`）。 */
  readonly playing: boolean
  /** 电台缓冲中、官方试听在顶着（`radioBuffering !== null`）。 */
  readonly buffering: boolean
  readonly timeMs: number
}

export interface RoamResumeInput {
  readonly enabled: boolean
  /** 这一局的电台曲目 id（`radioTrackId(在线集合号)`）。 */
  readonly radioTrackId: string
  /** 玩家在漫游台按「开始游玩」那一刻的点唱机；不是从漫游台的「开始游玩」开的局为 `null`。 */
  readonly atPress: RoamResumeJukebox | null
  /** 过渡屏放行那一刻（点唱机让位之前）的点唱机。 */
  readonly atRelease: RoamResumeJukebox
  readonly availability: RadioAutoAvailability
  /** 第一个物件的时刻；没有物件为 `null`。 */
  readonly firstObjectMs: number | null
  /** 最后一个物件结束的时刻（`getLastObjectTime`）。 */
  readonly lastObjectEndMs: number
}

/** 壳层在放行那一刻交给 `Gameplay` 的那一半（另一半——电台自动可不可用、物件的时刻——`Gameplay` 自己有）。`releasedAtPerfMs`：点唱机让位的那一刻（`performance.now()`，测试钩子报缺口用）。 */
export type RoamResumeFacts = Pick<RoamResumeInput, 'enabled' | 'radioTrackId' | 'atPress' | 'atRelease'> & { readonly releasedAtPerfMs: number }

function playingFull(j: RoamResumeJukebox, trackId: string): boolean {
  return j.trackId === trackId && j.playing && !j.buffering
}

/** 接续点（毫秒）；不接续为 `null`。 */
export function roamResumeAtMs(input: RoamResumeInput): number | null {
  if (!input.enabled || input.atPress === null) return null
  if (!playingFull(input.atPress, input.radioTrackId) || !playingFull(input.atRelease, input.radioTrackId)) return null
  if (input.availability !== 'available' || input.firstObjectMs === null) return null
  const at = input.atRelease.timeMs
  if (!(at > input.firstObjectMs)) return null
  if (input.lastObjectEndMs - at < ROAM_RESUME_MIN_REMAINING_MS) return null
  return at
}
