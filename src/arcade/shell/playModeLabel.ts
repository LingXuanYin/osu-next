// #160: display name of a play mode. Official rulesets keep their brand names (not translated, `RULESET_DESCRIPTION`);
// arcade names go through i18n (`src/i18n/strings/arcade.ts`).

import { t } from '../../i18n/index.ts'
import { ArcadeStrings } from '../../i18n/strings/arcade.ts'
import { isArcadeMode, type PlayModeId } from '../../modes/playMode.ts'
import { RULESET_DESCRIPTION } from '../../shell/rulesetSelector.ts'
import type { ArcadeModeId } from '../core/types.ts'

function arcadeLabel(mode: ArcadeModeId): string {
  switch (mode) {
    case 'trace':
      return t(ArcadeStrings.modeTrace)
    case 'dash':
      return t(ArcadeStrings.modeDash)
    case 'scanline':
      return t(ArcadeStrings.modeScanline)
    case 'bounce':
      return t(ArcadeStrings.modeBounce)
  }
}

export function playModeLabel(mode: PlayModeId): string {
  return isArcadeMode(mode) ? arcadeLabel(mode) : RULESET_DESCRIPTION[mode]
}
