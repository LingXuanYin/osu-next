// #160 Bounce (rhythm brick breaker): catch the falling notes with a catcher you drag left and right; every catch fires a
// ball that breaks a brick of the wall above on the beat. A pure position mode: touch / mouse drag the catcher directly
// (mouse hover too), the keyboard moves it with left / right (Z / X) and dashes with Shift. No button actions.

import { HitResult } from '../../scoring/hitResult.ts'
import type { ArcadeModeDef } from '../core/types.ts'
import { bounceAutoplay } from './autoplay.ts'
import { BounceRenderer } from './BounceRenderer.ts'
import { BounceRuleset } from './BounceRuleset.ts'
import { BOUNCE_CONVERTER_VERSION, BOUNCE_WALK_SPEED, convertBounce, type BounceFruit } from './convert.ts'

const WINDOW_SCALE = 1

export const bounceMode: ArcadeModeDef<BounceFruit> = {
  id: 'bounce',
  available: true,
  converterVersion: BOUNCE_CONVERTER_VERSION,
  convert: convertBounce,
  createRuleset: () => new BounceRuleset({ id: 'bounce', convert: convertBounce, windowScale: WINDOW_SCALE }),
  createRenderer: (playfieldRoot, initialWidth, initialHeight) => BounceRenderer.create(playfieldRoot, initialWidth, initialHeight),
  autoplay: (ruleset) => bounceAutoplay(ruleset as BounceRuleset),
  keyBindings: {},
  keyCounterActions: [],
  // Catching has no timing window: like the official catch fruits (`EmptyHitWindows`), one tier with a zero window.
  meterWindows: () => [{ result: HitResult.Great, lengthMs: 0 }],
  resultKinds: [HitResult.Great, HitResult.Miss],
  windowScale: WINDOW_SCALE,
  position: {
    keyboardAxis: {
      axis: 'x',
      negativeKeys: ['arrowleft', 'z'],
      positiveKeys: ['arrowright', 'x'],
      speed: BOUNCE_WALK_SPEED,
      dashKeys: ['shift'],
      dashMultiplier: 2,
    },
    hover: true,
  },
}
