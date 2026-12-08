// #160 S3: roam stage texts that only exist in an arcade mode (the roam stage feeds the arcade converters). Arcade modes are
// original (no official counterpart): English written here, zh / ja / ko translated here.

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/arcadeRoam.ts'
import ko from '../locales/ko/arcadeRoam.ts'
import zh from '../locales/zh/arcadeRoam.ts'

export const ArcadeRoamStrings = {
  /** Status strip subtitle in an arcade mode: the arcade mode, then the official mode the beatmaps come from. */
  channel: msg('arcade.roam.channel', '{mode} · from {source} beatmaps'),
  /** Tuning drawer, under the disabled "start from where the radio is" switch: why radio auto is not offered. */
  radioAutoOff: msg('arcade.roam.radio_auto_off', 'Radio auto is off in arcade modes: Start always plays from the top, and AT plays the whole run.'),
}

registerTranslations({ zh, ja, ko })
