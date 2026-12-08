// #160: the only construction point of arcade modes, the arcade counterpart of `src/modes/registry.ts` (which delegates
// every arcade branch here). The play screen never imports a concrete arcade mode.

import type { Container } from 'pixi.js'
import type { AudioClock } from '../engine/AudioClock.ts'
import type { RendererOptions } from '../modes/shared/visibilityWiring.ts'
import type { ModeRuleset } from '../modes/types.ts'
import type { ReplayFrame } from '../replay/types.ts'
import { attachArcadeInput, type ArcadeInputHandle } from './core/arcadeInput.ts'
import type { ArcadeModeDef, ArcadeModeId, ArcadeRenderer } from './core/types.ts'
import { ARCADE_MODE_IDS } from './core/types.ts'
import { bounceMode } from './bounce/index.ts'
import { dashMode } from './dash/index.ts'
import { scanlineMode } from './scanline/index.ts'
import { traceMode } from './trace/index.ts'

export const ARCADE_MODES: Readonly<Record<ArcadeModeId, ArcadeModeDef>> = {
  trace: traceMode,
  dash: dashMode,
  scanline: scanlineMode,
  bounce: bounceMode,
}

export function arcadeModeDef(id: ArcadeModeId): ArcadeModeDef {
  return ARCADE_MODES[id]
}

/** Arcade modes that are shipped (shown in the switcher), in switcher order. */
export function availableArcadeModes(): ArcadeModeId[] {
  return ARCADE_MODE_IDS.filter((id) => ARCADE_MODES[id].available)
}

export function createArcadeRuleset(id: ArcadeModeId): ModeRuleset {
  return ARCADE_MODES[id].createRuleset()
}

export function createArcadeRenderer(id: ArcadeModeId, playfieldRoot: Container, initialWidth: number, initialHeight: number, options: RendererOptions): Promise<ArcadeRenderer> {
  return ARCADE_MODES[id].createRenderer(playfieldRoot, initialWidth, initialHeight, options)
}

/** `renderer` must be the one created for the same session as `ruleset` (`createArcadeRenderer` for the same mode). */
export function attachArcadeModeInput(id: ArcadeModeId, target: HTMLElement, clock: AudioClock, ruleset: ModeRuleset, renderer: ArcadeRenderer): ArcadeInputHandle {
  return attachArcadeInput(target, clock, ruleset, renderer, ARCADE_MODES[id].keyBindings, ARCADE_MODES[id].position)
}

/** `ruleset` comes from `createArcadeRuleset(id)` and has been `loadBeatmap`ed. */
export function arcadeAutoplayFrames(id: ArcadeModeId, ruleset: ModeRuleset): ReplayFrame[] {
  return ARCADE_MODES[id].autoplay(ruleset)
}
