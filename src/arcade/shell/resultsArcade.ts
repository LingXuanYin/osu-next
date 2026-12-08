// #160: results texts that differ for arcade runs. Official runs get the official strings unchanged.

import { t } from '../../i18n/index.ts'
import { ArcadeStrings } from '../../i18n/strings/arcade.ts'
import { ResultsStrings } from '../../i18n/strings/results.ts'
import { isArcadeMode, type PlayModeId } from '../../modes/playMode.ts'

const arcadeRun = (mode: PlayModeId | undefined): boolean => mode !== undefined && isArcadeMode(mode)

/** The timing gauge's window caption: arcade runs name the window after their Great judgement, official runs keep "300". */
export function gaugeWindowText(mode: PlayModeId | undefined, ms: number): string {
  return arcadeRun(mode) ? t(ArcadeStrings.gaugeWindowGreat, { ms }) : t(ResultsStrings.gaugeWindow, { ms })
}

/** The gauge's screen reader label, same naming rule as `gaugeWindowText`. */
export function gaugeLabelText(mode: PlayModeId | undefined, values: { ur: string; mean: string; window: string | number }): string {
  return arcadeRun(mode) ? t(ArcadeStrings.gaugeLabelGreat, values) : t(ResultsStrings.gaugeLabel, values)
}
