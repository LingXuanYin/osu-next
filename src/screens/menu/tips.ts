import type { Message } from '../../i18n/core.ts'
import { t } from '../../i18n/index.ts'
import { MenuStrings } from '../../i18n/strings/menu.ts'
import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { resolveGlobalBindings, type GlobalCategory, type GlobalShortcutOverrides } from '../../settings/keybinds.ts'
import { formatSlot } from '../../settings/keybindEditorLogic.ts'

/**
 * 主菜单提示的池（官方 `MenuTipDisplay.cs:123-229` `getRandomTip()` 的 30 个 case，英文逐字取自 `MenuTipStrings.cs`）。
 * 一条提示只在它说的功能本仓真实存在时才进池；`officialCase` 是它在官方 switch 里的 case 号，池按官方顺序排。
 *
 * 不放进池的 case（本仓没有对应功能，放进来就是一句假话）：
 *   4 5 缩放设置（`settings/schema.ts` 排除了 `Scaling` / `UIScale`）· 6 osu!direct（没有谱面浏览大厅）· 8 多线程（浏览器版没有这个机制）·
 *   9 在 mod 选择里向右滚动找新 mod（本仓 mod 面板是纵向滚动的卡片网格，`overflow-x: hidden`）· 10 网页内容 · 12 维护设置里恢复误删内容 ·
 *   13 播放列表 · 14 15 Ctrl-F11 / Ctrl-F2 统计 · 19 20 皮肤编辑器 · 29 谱面浏览浮层里 Shift 点击。
 * 放进池且需要核实的三条：
 *   2 看自动游玩时换皮肤：自动游玩与回放同属 `isWatching`，判定中以外设置抽屉可用（`overlayGate.ts`），换皮肤游玩中即时生效（48u，`tests/48u-skin-switch-during-play.spec.ts`）⇒ 放；
 *   3 每次更新都有新功能：不是某个功能的描述，是对开发节奏的泛称，没有句子会因此失实 ⇒ 放；
 *   9 见上，不放。
 */
export interface MenuTip {
  readonly officialCase: number
  readonly message: Message
  /** 句子里的具名占位符 → 该动作的类别与动作 id；取这个动作绑定的第一个槽位（官方 `GetReadableKeyCombinationsFor(...).FirstOrDefault()`）。 */
  readonly keys?: Readonly<Record<string, { readonly category: GlobalCategory; readonly action: string }>>
}

const chordOf = (category: GlobalCategory, action: string) => ({ chord: { category, action } })

export const MENU_TIP_POOL: readonly MenuTip[] = [
  { officialCase: 0, message: MenuStrings.tipToolbar, keys: chordOf('general', 'toggleToolbar') },
  { officialCase: 1, message: MenuStrings.tipSettings, keys: chordOf('overlays', 'toggleSettings') },
  { officialCase: 2, message: MenuStrings.tipDynamicSettings },
  { officialCase: 3, message: MenuStrings.tipNewFeatures },
  { officialCase: 7, message: MenuStrings.tipReplaySeeking },
  { officialCase: 11, message: MenuStrings.tipBeatmapRightClick },
  { officialCase: 16, message: MenuStrings.tipReplayPausing, keys: chordOf('replay', 'togglePauseReplay') },
  { officialCase: 17, message: MenuStrings.tipConfigurableHotkeys },
  { officialCase: 18, message: MenuStrings.tipPeekHud, keys: chordOf('inGame', 'holdForHud') },
  { officialCase: 21, message: MenuStrings.tipModPresets },
  { officialCase: 22, message: MenuStrings.tipModCustomisation },
  {
    officialCase: 23,
    message: MenuStrings.tipSkinShortcuts,
    keys: {
      random: { category: 'general', action: 'randomSkin' },
      previous: { category: 'general', action: 'previousSkin' },
      next: { category: 'general', action: 'nextSkin' },
    },
  },
  { officialCase: 24, message: MenuStrings.tipReplaySettings, keys: chordOf('replay', 'toggleReplaySettings') },
  { officialCase: 25, message: MenuStrings.tipCopyMods },
  { officialCase: 26, message: MenuStrings.tipAutoplayShortcut },
  { officialCase: 27, message: MenuStrings.tipLazer },
  { officialCase: 28, message: MenuStrings.tipAbsoluteScroll },
]

/**
 * 官方 `RNG.Next(0, available_tips)`（`MenuTipDisplay.cs:123`）：在池里均匀随机取一条的下标，可能与上一条相同。
 * 随机源可注入（单测传定值；运行时用 `Math.random`，与 `uiSoundHub.ts` 同一惯例）。随机源返回 1 时也夹进范围内。
 */
export function pickTipIndex(length: number, random: () => number = Math.random): number {
  if (length <= 0) return 0
  return Math.min(length - 1, Math.floor(random() * length))
}

/**
 * 一条提示在当前界面语言下的完整正文：带按键的把该动作绑定的第一个槽位嵌进句子（读玩家的真实键位，与 `App.svelte` 解析快捷键用的是
 * 同一套 `resolveGlobalBindings` + `formatSlot`），没有任何绑定就是 `(none)`（官方 `InputSettingsStrings.ActionHasNoKeyBinding`，
 * 直接嵌在句子里，`MenuTipDisplay.cs:131`）。
 */
export function menuTipText(tip: MenuTip, overrides: GlobalShortcutOverrides): string {
  const params: Record<string, string> = {}
  for (const [name, { category, action }] of Object.entries(tip.keys ?? {})) {
    const slot = resolveGlobalBindings(category, overrides).get(action)?.find((candidate) => candidate !== null) ?? null
    params[name] = formatSlot(slot)
  }
  return (t as (message: Message, params: Record<string, string>) => string)(tip.message, params)
}

/** 官方 `MenuTipDisplay.cs:110-118` 的几个时长。 */
const TIP_IN_DELAY_MS = 600
const TIP_IN_MS = 800
const TIP_HOLD_BASE_MS = 1000
const TIP_HOLD_PER_CHAR_MS = 80
const TIP_OUT_MS = 2000
const TIP_FROM_SCALE = 0.9

/**
 * 117（A-19）：一条提示换上之后 `elapsedMs` 时的透明度与缩放（官方 `MenuTipDisplay.ShowNextTip`，`MenuTipDisplay.cs:110-118`）：
 * `FadeOut().ScaleTo(0.9)` 瞬时；`Delay(600)` 后 `FadeInFromZero(800, OutQuint)` 与 `ScaleTo(1, 800, OutElasticHalf)`；
 * `Delay(1000 + 80 × 字数).Then()` 之后 `FadeOutFromOne(2000, OutQuint)`。`Delay` 从序列起点累加、`Then` 取当前偏移与已有变换结束的较大者，
 * 所以淡出从 1600 + 80 × 字数 开始。`tipLength` 是官方 `tip.ToString().Length`（只算正文，不含「提示」标题）。
 * 换条只发生在卡片挂载与「主菜单提示」开关由关变开时（官方 `LoadComplete` 的 `BindValueChanged(…, true)` 与 `MainMenu.OnResuming`）；
 * 每次换条都从 0 重放这条包络，一条提示淡出之后卡片留空，不会自己换下一条。
 */
export function tipFrameAt(elapsedMs: number, tipLength: number): { alpha: number; scale: number } {
  const t = elapsedMs - TIP_IN_DELAY_MS
  if (t < 0) return { alpha: 0, scale: TIP_FROM_SCALE }
  const pIn = Math.min(1, t / TIP_IN_MS)
  const scale = TIP_FROM_SCALE + (1 - TIP_FROM_SCALE) * applyEasing(Easing.OutElasticHalf, pIn)
  const outStart = TIP_HOLD_BASE_MS + TIP_HOLD_PER_CHAR_MS * tipLength
  if (t < outStart) return { alpha: applyEasing(Easing.OutQuint, pIn), scale }
  const pOut = Math.min(1, (t - outStart) / TIP_OUT_MS)
  return { alpha: 1 - applyEasing(Easing.OutQuint, pOut), scale }
}

/**
 * `tipFrameAt` 整条包络的 Web Animation 关键帧（`MenuTipDisplay.svelte` 播放）。缩放会过冲（OutElasticHalf），CSS 缓动画不出，
 * 所以按时间采样：进场 800 ms 每 20 ms 一帧，淡出 2000 ms 每 50 ms 一帧，其余段是直线（值不变）。`durationMs` 是整条包络的长度。
 */
export function tipEnvelopeKeyframes(tipLength: number): { keyframes: Keyframe[]; durationMs: number } {
  const outStart = TIP_IN_DELAY_MS + TIP_HOLD_BASE_MS + TIP_HOLD_PER_CHAR_MS * tipLength
  const durationMs = outStart + TIP_OUT_MS
  const times: number[] = [0, TIP_IN_DELAY_MS]
  for (let t = 20; t <= TIP_IN_MS; t += 20) times.push(TIP_IN_DELAY_MS + t)
  if (outStart > TIP_IN_DELAY_MS + TIP_IN_MS) times.push(outStart)
  for (let t = 50; t <= TIP_OUT_MS; t += 50) times.push(outStart + t)
  const keyframes = times.map((t) => {
    const f = tipFrameAt(t, tipLength)
    return { offset: t / durationMs, opacity: f.alpha, transform: `scale(${f.scale})` }
  })
  return { keyframes, durationMs }
}
