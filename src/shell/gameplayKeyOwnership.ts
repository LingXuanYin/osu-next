// 38f（审查裁定 4）：游玩中的键归属。`App.svelte` 原来的 `if (inGameplay) return` 让全局键在游玩中整体让位；官方 `OsuGame.OnPressed` 不按屏幕挡
// （音量键游玩中照常），所以改成逐键判断：游玩键位用的键，游玩先收。
//
// 官方依据：全局的 `GlobalActionContainer` 包着整个屏幕栈，游玩的键位容器（`RulesetKeyBindingContainer`，`osu.Game/Rulesets/UI/RulesetInputManager.cs:215-234`，
// 匹配模式缺省 `Any`）在它里面更深；输入队列里子先于父，框架 `KeyBindingContainer.handleNewPressed`（`pinned-framework-2026.629.0`
// `osu.Framework/Input/Bindings/KeyBindingContainer.cs:206-290`）在处理者返回 true 时整个返回 true、事件不再往上传。
// 所以同一个键既是游玩键位又是全局键位时（例如 Alt+← 与 catch 的向左移动），游玩的赢；`Any` 匹配下多按的 Alt 不挡游玩命中。
//
// 本仓两边各自在 window 上收键，互相看不到谁吞了键，所以壳层在游玩中分发全局键之前先问这个函数。
// 判断只用游玩键位（含玩家的改键），键位表与游玩输入管线用同一份（`resolveRulesetBindings` + `matchActions`）。

import { matchActions, maniaDualStageVariant, resolveRulesetBindings, type PhysicalKey, type RulesetKeyBindingOverrides, type RulesetName, type RulesetScope } from '../settings/keybinds.ts'

/** mania 的单舞台是 1–10 列、双舞台按每舞台列数（1–9）；游玩中的具体变体壳层不知道，取并集（宁多不漏：只会让游玩多收几个键）。 */
const MANIA_SCOPES: readonly RulesetScope[] = [
  ...Array.from({ length: 10 }, (_, i): RulesetScope => ({ ruleset: 'mania', variant: i + 1 })),
  ...Array.from({ length: 9 }, (_, i): RulesetScope => ({ ruleset: 'mania', variant: maniaDualStageVariant(i + 1) })),
]

function scopesOf(mode: RulesetName): readonly RulesetScope[] {
  return mode === 'mania' ? MANIA_SCOPES : [{ ruleset: mode, variant: 1 }]
}

/** 这个键（按下时按住的全部物理键 `pressed`，触发键 `trigger`）是不是当前模式的游玩键位用的。 */
export function rulesetConsumesKey(mode: RulesetName, overrides: RulesetKeyBindingOverrides, pressed: ReadonlySet<PhysicalKey>, trigger: PhysicalKey): boolean {
  return scopesOf(mode).some((scope) => matchActions(resolveRulesetBindings(scope, overrides), pressed, trigger).length > 0)
}
