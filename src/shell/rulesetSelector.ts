// 301：工具栏模式选择器的纯逻辑（官方 `osu.Game/Overlays/Toolbar/ToolbarRulesetSelector.cs`、`ToolbarRulesetTabButton.cs`）。
// 按钮的排布、动效与禁用态在 `Toolbar.svelte`；这里只放不依赖 DOM 的部分，便于单测。

import type { RulesetId } from '../beatmap/types.ts'
import { RULESET_IDS } from '../modes/globalRuleset.ts'
import type { PlayModeId } from '../modes/playMode.ts'
import { ARCADE_MODE_IDS } from '../arcade/core/types.ts'
import { arcadeModeDef } from '../arcade/registry.ts'

/** 悬停标题：官方 `Ruleset.Description`（`OsuRuleset.cs:255`、`TaikoRuleset.cs:195`、`CatchRuleset.cs:174`、`ManiaRuleset.cs:312`）。品牌名，不翻译。 */
export const RULESET_DESCRIPTION: Readonly<Record<RulesetId, string>> = {
  osu: 'osu!',
  taiko: 'osu!taiko',
  catch: 'osu!catch',
  mania: 'osu!mania',
}

/** 按键的修饰状态（DOM 事件里取）：`altGraph` 即 `getModifierState('AltGraph')`，`composing` 即 `isComposing`（输入法组字中）。 */
export interface RulesetHotkeyModifiers {
  readonly altKey?: boolean
  readonly altGraph?: boolean
  readonly composing?: boolean
}

/**
 * Ctrl+1–9（官方 `ToolbarRulesetSelector.cs:156-168`）：`Digit1`..`Digit9` 取第 n 个模式。
 * 返回 `null` = 不是这组键，不处理；返回 `{ mode: null }` = 是这组键但没有对应的模式，官方仍然吞掉它（`return true`），调用方同样吞掉。
 * 用 `code` 而不用 `key`：官方取的是顶排数字键（`Key.Number1`），小键盘不算。
 * 本仓多两条不处理：Alt 与 AltGr（Windows 的 AltGr 报成 Ctrl+Alt，会打出字符，那是输入，不是快捷键）、输入法组字中（官方 `TextBox.cs:1210-1211` 组字时先吞键）。
 * 输入框聚焦本身不挡：官方 `TextBox.cs:1245` 只在有文字输入待处理时吞键，Ctrl+数字不产生文字，所以照常往上传。
 * #160: deviation from the official 5-9 being swallowed: Ctrl+5-8 select the arcade modes in switcher order (trace, dash,
 * scanline, bounce). An arcade mode that is not shipped yet is swallowed like an empty official slot; Ctrl+9 stays swallowed.
 */
export function rulesetHotkey(code: string, mods: RulesetHotkeyModifiers = {}): { readonly mode: PlayModeId | null } | null {
  const match = /^Digit([1-9])$/.exec(code)
  if (match === null) return null
  if (mods.altKey === true || mods.altGraph === true || mods.composing === true) return null
  const index = Number(match[1]) - 1
  if (index < RULESET_IDS.length) return { mode: RULESET_IDS[index] ?? null }
  const arcade = ARCADE_MODE_IDS[index - RULESET_IDS.length]
  return { mode: arcade !== undefined && arcadeModeDef(arcade).available ? arcade : null }
}

/**
 * 模式选择器禁用的屏（官方 `DisallowExternalBeatmapRulesetChanges`：结算页 `ResultsScreen.cs:45`；游玩的加载相位 `PlayerLoader.cs:61`，
 * 游玩与其余相位（暂停、休息、回放）同属 `Player`，`OsuScreen.cs:137` 把它交给屏幕依赖里的 `Ruleset` 租约）。禁用时整块变灰，`ToolbarRulesetSelector.cs:99-102`。
 * 选歌、主菜单、Intro 不禁用。
 */
export function rulesetDisabledFor(screen: string): boolean {
  return screen === 'play' || screen === 'results'
}

/** 按钮宽与线宽（单位 s1，与 `Toolbar.svelte` 的 `.ruleset-btn`、`.ruleset-line` 的 CSS 一致）。组里按钮紧挨着，没有间距。 */
export const RULESET_BUTTON_UNITS = 40
export const RULESET_LINE_UNITS = 18

/**
 * 线的左边（px）：第 `index` 个按钮的中心减去半条线宽。`s1` 是此刻的单位（`screenUnits(w, h).s1`，与 CSS 的 `--s1` 同源）。
 * 不量 DOM：量布局会在片头挂载的同一个任务里强制一次布局，片头的挂载时刻随之往后推（282）。
 */
export function rulesetLineLeftPx(index: number, s1: number): number {
  return s1 * (RULESET_BUTTON_UNITS * index + (RULESET_BUTTON_UNITS - RULESET_LINE_UNITS) / 2)
}
