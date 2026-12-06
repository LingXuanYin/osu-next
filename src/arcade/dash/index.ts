// #160 Dash (two-lane dash): one converter, one judgement core, two presentations (the depth runway in portrait, the side
// scroller in landscape). Keys are the same in both: lane 0 = D / F / left / up, lane 1 = J / K / right / down.

import { LANE_RESULT_KINDS } from '../core/laneJudge.ts'
import { arcadeMeterWindows } from '../core/hitWindows.ts'
import type { ArcadeModeDef } from '../core/types.ts'
import { dashAutoplay } from './autoplay.ts'
import { convertDash, DASH_CONVERTER_VERSION, type DashObject } from './convert.ts'
import { DashRenderer } from './DashRenderer.ts'
import { DashRuleset } from './DashRuleset.ts'

const WINDOW_SCALE = 1

export const DASH_KEY_BINDINGS = {
  lane0: ['d', 'f', 'arrowleft', 'arrowup'],
  lane1: ['j', 'k', 'arrowright', 'arrowdown'],
} as const

export const dashMode: ArcadeModeDef<DashObject> = {
  id: 'dash',
  available: true,
  converterVersion: DASH_CONVERTER_VERSION,
  convert: convertDash,
  createRuleset: () => new DashRuleset({ id: 'dash', convert: convertDash, windowScale: WINDOW_SCALE }),
  createRenderer: (playfieldRoot, initialWidth, initialHeight) => DashRenderer.create(playfieldRoot, initialWidth, initialHeight),
  autoplay: (ruleset) => dashAutoplay(ruleset as DashRuleset),
  keyBindings: DASH_KEY_BINDINGS,
  keyCounterActions: ['lane0', 'lane1'],
  meterWindows: (overallDifficulty) => arcadeMeterWindows(overallDifficulty, WINDOW_SCALE),
  resultKinds: LANE_RESULT_KINDS,
  windowScale: WINDOW_SCALE,
}
