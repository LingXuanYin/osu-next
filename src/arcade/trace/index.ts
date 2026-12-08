// #160 Trace (律动轨线): the mode definition. Portrait, full-screen anywhere tap, one action `tap`.

import { arcadeMeterWindows } from '../core/hitWindows.ts'
import { LANE_RESULT_KINDS } from '../core/laneJudge.ts'
import type { ArcadeModeDef } from '../core/types.ts'
import { traceAutoplay } from './autoplay.ts'
import { convertTrace, TRACE_ACTION, TRACE_CONVERTER_VERSION, type TraceObject } from './convert.ts'
import { TraceRenderer } from './TraceRenderer.ts'
import { TraceRuleset } from './TraceRuleset.ts'

/** Space and every letter key: on desktop any key under the hand taps (the shell's framed-mode hint says so). */
export const TRACE_KEYS: readonly string[] = ['space', ...'abcdefghijklmnopqrstuvwxyz']

const windowScale = 1

export const traceMode: ArcadeModeDef<TraceObject> = {
  id: 'trace',
  available: true,
  converterVersion: TRACE_CONVERTER_VERSION,
  convert: convertTrace,
  createRuleset: () => new TraceRuleset({ id: 'trace', convert: convertTrace, windowScale }),
  createRenderer: (playfieldRoot, initialWidth, initialHeight) => TraceRenderer.create(playfieldRoot, initialWidth, initialHeight),
  autoplay: traceAutoplay,
  keyBindings: { [TRACE_ACTION]: TRACE_KEYS },
  keyCounterActions: [TRACE_ACTION],
  meterWindows: (overallDifficulty) => arcadeMeterWindows(overallDifficulty, windowScale),
  resultKinds: LANE_RESULT_KINDS,
  windowScale,
}
