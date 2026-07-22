// Rebindable keymap for osu!catch's discrete left/right/dash keyboard actions (consumed by
// CatcherInputController, modes/catch/input.ts). Deliberately split out of input.ts itself:
// input.ts pulls in pixi.js (CatcherInputController drives a Pixi Container/FederatedPointerEvent
// directly), but App.svelte needs DEFAULT_CATCH_KEYMAP as a plain value at its own top level (the
// fallback argument to settings.get(), read before the 'gameplay' screen — and therefore
// modes/registry.ts/pixi.js — has ever been dynamically imported; see App.svelte's header comment
// on why every mode ruleset is loaded lazily). A top-level `import ... from './input'` there would
// drag pixi.js into the always-loaded main chunk for every visitor, not just the ones who actually
// play catch — exactly the regression that header comment describes fixing for modes/registry.ts
// itself. modes/mania/keymap.ts is the same pattern for the same reason.

/** Action names CatcherInputController dispatches — mirrors CatchAction (MoveLeft/MoveRight/Dash)
 *  from CatchRuleset.cs, minus the "MoveLeft/MoveRight" naming (this project already calls them
 *  'left'/'right' everywhere else, e.g. CatchRuleset.ts's keyboardDirection/InputEvent.action). */
export type CatchActionName = 'left' | 'right' | 'dash'

/** CatchRuleset.cs's GetDefaultKeyBindings(): official dual-binds every action
 *  (Z+Left -> MoveLeft, X+Right -> MoveRight, Shift+MouseLeft -> Dash). This project's other three
 *  modes all use a one-physical-key-per-action keymap (engine/InputManager.ts's
 *  DEFAULT_OSU_KEYMAP/DEFAULT_TAIKO_KEYMAP, and Settings.svelte's shared rebind UI, which assumes
 *  exactly one code maps to any given action) rather than modelling dual bindings, so catch
 *  follows suit here — keeping the arrow-key/Shift half of official's pairing (this project's own
 *  pre-rebind hardcoded default) rather than switching to the Z/X/MouseLeft half. MouseLeft itself
 *  was never modelled at all (this mode's pointer path is direct-positioning, not a discrete
 *  action — see CatcherInputController.dashHeld's own doc), so it isn't a candidate default either
 *  way. */
export const DEFAULT_CATCH_KEYMAP: Record<string, CatchActionName> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ShiftLeft: 'dash',
}
