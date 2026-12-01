// #31 镜像选择策略（所有者 2026-12-01 裁定，issue 正文「Several mirrors」一节）。纯函数，随机数由调用方注入。
//
//   搜索：Mino 与 osu.direct 之间每个会话随机挑一个，失败换另一个，两个都失败退到 SayoBot 的最小搜索。
//   下载（集合没有视频）：Mino `/d/<id>` 与 osu.direct 随机，失败换另一个。
//   下载（集合有视频、「无视频」开）：Mino `/d/<id>n` → osu.direct（注明含视频、更大）→ SayoBot（注明很慢），顺序固定。
//   下载（「无视频」关）：Mino 与 osu.direct 随机。
//   设置：自动，或锁定 Mino / osu.direct 之一；锁定时只试那一个，不换；锁定的镜像缺某个能力（osu.direct 没有无视频版）要明说。

import type { MirrorId, MirrorSetting } from './types.ts'

export type DownloadNote = 'includesVideo' | 'verySlow' | 'noVideoUnavailable'

export interface DownloadAttempt {
  readonly mirror: MirrorId
  /** 这一次请求的是无视频版地址。 */
  readonly noVideo: boolean
  readonly notes: readonly DownloadNote[]
}

export function sanitizeMirrorSetting(raw: unknown): MirrorSetting {
  return raw === 'mino' || raw === 'osudirect' ? raw : 'auto'
}

/** 一个会话内的搜索镜像挑选：第一次用到时才抽一次（模块加载时不碰 `Math.random`）。 */
export interface SessionPick {
  current(): 'mino' | 'osudirect'
  /** 某个镜像搜索成功：Mino / osu.direct 之一成为本会话的首选，免得每次搜索都先等失败的那家超时；SayoBot 兜底成功不算。 */
  succeeded(mirror: MirrorId): void
}

export function createSessionPick(random: () => number): SessionPick {
  let picked: 'mino' | 'osudirect' | null = null
  return {
    current: () => (picked ??= random() < 0.5 ? 'mino' : 'osudirect'),
    succeeded: (mirror) => {
      if (mirror === 'mino' || mirror === 'osudirect') picked = mirror
    },
  }
}

const other = (m: 'mino' | 'osudirect'): 'mino' | 'osudirect' => (m === 'mino' ? 'osudirect' : 'mino')

export function planSearch(setting: MirrorSetting, pick: SessionPick): MirrorId[] {
  if (setting !== 'auto') return [setting]
  const first = pick.current()
  return [first, other(first), 'sayobot']
}

export interface DownloadPlanInput {
  readonly setting: MirrorSetting
  /** 搜索结果里的 `video`；镜像没给时为 `null`，按「可能有视频」处理。 */
  readonly hasVideo: boolean | null
  readonly noVideo: boolean
  readonly random: () => number
}

export function planDownload(input: DownloadPlanInput): DownloadAttempt[] {
  const wantsNoVideoVariant = input.noVideo && input.hasVideo !== false
  if (input.setting !== 'auto') {
    // 锁定：只试它。osu.direct 没有无视频版，要无视频而它帮不上时明说。
    if (input.setting === 'osudirect' && wantsNoVideoVariant) return [{ mirror: 'osudirect', noVideo: false, notes: ['noVideoUnavailable'] }]
    return [{ mirror: input.setting, noVideo: input.setting === 'mino' && wantsNoVideoVariant, notes: [] }]
  }
  if (wantsNoVideoVariant) {
    return [
      { mirror: 'mino', noVideo: true, notes: [] },
      { mirror: 'osudirect', noVideo: false, notes: ['includesVideo'] },
      { mirror: 'sayobot', noVideo: true, notes: ['verySlow'] },
    ]
  }
  const first: 'mino' | 'osudirect' = input.random() < 0.5 ? 'mino' : 'osudirect'
  return [
    { mirror: first, noVideo: false, notes: [] },
    { mirror: other(first), noVideo: false, notes: [] },
  ]
}
