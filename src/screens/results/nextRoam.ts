// #87 结算页的「下一张漫游谱面」（Next Roam Map）：官方没有这个按钮，有意偏离官方，见 #87：漫游要一键开下一局。
// 写法照「重试」（`Results.svelte` 底栏的斜切按钮）；这里只是把会话状态翻成按钮上的字（纯函数，单测在旁边）。

import { t } from '../../i18n/index.ts'
import { RoamStrings } from '../../i18n/strings/roam.ts'

/** 按钮的状态：`ready` 点了就开；`preparing` 预下载还在下（点了变 `waiting`，好了就开）；`failed` 预下载失败（点了跳过它、换下一张）。 */
export type NextRoamPhase = 'ready' | 'preparing' | 'waiting' | 'failed'

export interface NextRoamView {
  readonly phase: NextRoamPhase
  /** 预下载进度 0..1；不知道总大小时 `null`。 */
  readonly progress: number | null
  /** 开局会带上的 mods（选歌页当前选的那一组）的缩写；空数组不显示。 */
  readonly mods: readonly string[]
}

/** 按钮上的主文案。 */
export function nextRoamLabel(view: NextRoamView): string {
  switch (view.phase) {
    case 'ready':
      return t(RoamStrings.nextReady)
    case 'preparing':
      return view.progress === null ? t(RoamStrings.nextPreparingUnknown) : t(RoamStrings.nextPreparing, { percent: Math.round(view.progress * 100) })
    case 'waiting':
      return t(RoamStrings.nextWaiting)
    case 'failed':
      return t(RoamStrings.nextFailed)
  }
}

/** 按钮上 mods 那一小段（`HD HR`）；没有 mods 时 `null`。 */
export function nextRoamModsHint(view: NextRoamView): string | null {
  return view.mods.length > 0 ? view.mods.join(' ') : null
}
