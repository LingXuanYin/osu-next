// #160 Scanline (扫描节拍): the mode definition. Landscape; a BPM-locked line sweeps back and forth over the playfield
// and the objects (Click, Hold, Drag) sit where it passes. One button action `tap` (anywhere on the screen, or a key);
// drags follow the line with the finger (position input). On desktop the mouse hovers the position and clicks or the
// keys press.

import { arcadeMeterWindows } from '../core/hitWindows.ts'
import { LANE_RESULT_KINDS } from '../core/laneJudge.ts'
import type { ArcadeModeDef } from '../core/types.ts'
import { scanlineAutoplay } from './autoplay.ts'
import { convertScanline, SCANLINE_ACTION, SCANLINE_CONVERTER_VERSION, type ScanlineObject } from './convert.ts'
import { ScanlineRenderer } from './ScanlineRenderer.ts'
import { ScanlineRuleset } from './ScanlineRuleset.ts'

export const SCANLINE_KEYS: readonly string[] = ['z', 'x', 'c', 'v', 'space']

const windowScale = 1

export const scanlineMode: ArcadeModeDef<ScanlineObject> = {
  id: 'scanline',
  available: true,
  converterVersion: SCANLINE_CONVERTER_VERSION,
  convert: convertScanline,
  createRuleset: () => new ScanlineRuleset({ id: 'scanline', convert: convertScanline, windowScale }),
  createRenderer: (playfieldRoot, initialWidth, initialHeight) => ScanlineRenderer.create(playfieldRoot, initialWidth, initialHeight),
  autoplay: (ruleset) => scanlineAutoplay(ruleset as ScanlineRuleset),
  keyBindings: { [SCANLINE_ACTION]: SCANLINE_KEYS },
  keyCounterActions: [SCANLINE_ACTION],
  meterWindows: (overallDifficulty) => arcadeMeterWindows(overallDifficulty, windowScale),
  resultKinds: LANE_RESULT_KINDS,
  windowScale,
  position: { hover: true },
}
