// #160: shell texts of the arcade modes (Trace, Dash, Scanline, Bounce): mode names, the toolbar group, the collapsed
// phone-portrait mode menu. Arcade modes are original (no official counterpart): English written here, zh / ja / ko translated here.
// Mode-internal texts belong to each mode's own file (`arcadeTrace.ts`, `arcadeDash.ts`, ...).

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/arcade.ts'
import ko from '../locales/ko/arcade.ts'
import zh from '../locales/zh/arcade.ts'

export const ArcadeStrings = {
  modeTrace: msg('arcade.mode.trace', 'Trace'),
  modeDash: msg('arcade.mode.dash', 'Dash'),
  modeScanline: msg('arcade.mode.scanline', 'Scanline'),
  modeBounce: msg('arcade.mode.bounce', 'Bounce'),

  /** Toolbar group label (screen readers) and the arcade half of the collapsed phone menu. */
  groupLabel: msg('arcade.toolbar.group', 'Arcade modes'),
  /** Toolbar tooltip second line of an arcade button. */
  tooltipSub: msg('arcade.toolbar.tooltip_sub', 'arcade mode, plays any beatmap'),
  /** The official half of the collapsed phone menu. */
  officialGroupLabel: msg('arcade.toolbar.official_group', 'Official modes'),
  /** Collapsed phone-portrait mode button (opens the mode menu). */
  modeMenuButton: msg('arcade.toolbar.mode_menu', 'Game mode: {mode}'),
}

registerTranslations({ zh, ja, ko })
