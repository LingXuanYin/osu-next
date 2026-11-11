// 16b S1：过渡屏左侧的提示卡列表（官方 `PlayerLoader` 的 `disclaimers`）。
//
// 官方出处（`pinned-b11b274d`）：
//   - `osu.Game/Screens/Play/PlayerLoader.cs:310-313`：`Beatmap.EpilepsyWarning` 为真时加一张癫痫卡。
//   - `PlayerLoader.cs:315-336`：另外两类卡（成绩处理公告、Loved/Qualified）依赖在线服务，本项目无后端，不做。
//   - `PlayerLoader.cs:345-346`：`showStoryboards.BindValueChanged(val => epilepsyWarning?.FadeTo(val ? 1 : 0, 250, OutQuint), true)`。
//     关掉故事板只是把它**淡到不可见**，卡片仍在容器里。
//   - `osu.Framework/Graphics/Containers/Container.cs:118`：`Count => Children.Count`——所以它照样计入
//     `PlayerLoader.cs:57` 的 `disclaimers.Count * 500`。
//   - 文案：`osu.Game/Localisation/PlayerLoaderStrings.cs:15,20`。
//   - 卡片本身只有悬停高亮、没有确认按钮；癫痫卡的 `Action` 为空（`PlayerLoaderDisclaimer.cs:111-115`）。
//
// 卡片是**列表**不是二值：停留时长一律由 `pushDelayMs(cards.length)` 算，见 `playerLoaderRules.ts`。

/** 一张提示卡。`visible` 区分「在列表里」与「当前可见」——两者都影响停留时长。 */
export interface LoaderCard {
  /** 目前只有癫痫卡一类；成绩处理公告与 Loved/Qualified 需要在线服务（`PlayerLoader.cs:315-336`）。 */
  id: 'epilepsy'
  title: string
  body: string
  /** 官方 `showStoryboards` 为假时 `FadeTo(0, 250, OutQuint)`（`PlayerLoader.cs:345`）；仍在列表里。 */
  visible: boolean
}

/** `PlayerLoaderStrings.cs:15` 原文：`This beatmap contains scenes with rapidly flashing colours`。 */
const EPILEPSY_TITLE = '该谱面含有快速闪烁的画面'

/** `PlayerLoaderStrings.cs:20` 原文：`Please take caution if you are affected by epilepsy.` */
const EPILEPSY_BODY = '如果你对光敏感或有癫痫，请谨慎继续。'

export interface BuildCardsInput {
  /** `beatmap.general.epilepsyWarning`（本仓 `src/beatmap/parser.ts` 已经解析 `[General] EpilepsyWarning`）。 */
  epilepsyWarning: boolean
  /**
   * 官方 `OsuSetting.ShowStoryboard`（`PlayerLoader.cs:206,345`），本仓设置键 `showStoryboard`（37b），`PlayerLoader.svelte` 读设置传进来。缺省按「故事板开着」处理，与官方默认一致。
   */
  showStoryboard?: boolean
}

/**
 * 按官方顺序构造提示卡列表（`PlayerLoader.cs:310-336`）。
 *
 * 缺省 `showStoryboard` 视为 true。`showStoryboard === false` 时癫痫卡仍在列表里，只是 `visible: false`——
 * 官方那里是 250 ms 淡出（`Container.cs:118` 的计数不变），视觉上的淡出由 S2 按 `visible` 做。
 */
export function buildCards(input: BuildCardsInput): LoaderCard[] {
  if (!input.epilepsyWarning) return []
  return [
    {
      id: 'epilepsy',
      title: EPILEPSY_TITLE,
      body: EPILEPSY_BODY,
      visible: input.showStoryboard !== false,
    },
  ]
}
