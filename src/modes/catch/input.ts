// Catch's catcher position is continuous, which doesn't fit InputManager's discrete-action
// keymap model (that model is built for taiko/mania's fixed-key judgement). Per the assignment
// brief this mode owns its own raw listeners: pointer movement (via PixiJS's federated event
// system on the mode's own stage container, so it automatically accounts for the playfield's
// letterbox scale/position — see engine/PixiApp.ts), plus a small rebindable code->action table
// (./keymap's DEFAULT_CATCH_KEYMAP, keymap param below) for discrete-speed keyboard control
// (left/right) and dash, matching real osu!catch's input model ("mouse" = direct positioning,
// "keyboard" = capped walk/dash-speed relative movement, CatchRuleset.cs's default keybindings:
// MoveLeft=Z/Left, MoveRight=X/Right, Dash=Shift/MouseLeft — see DEFAULT_CATCH_KEYMAP's own doc for
// how that dual-binding maps onto this project's one-key-per-action convention).
//
// `setDiscreteAction` is a secondary entry point so a future replay-playback path (driven through
// the shared ModeRuleset.applyInput/InputEvent contract, action names 'left'/'right'/'dash') can
// also drive the catcher without needing real DOM events. `onInputEvent` is the reverse
// direction — see its doc below.

import { Container, Rectangle } from 'pixi.js'
import type { FederatedPointerEvent } from 'pixi.js'
import type { AudioClock } from '../../engine/AudioClock'
import type { InputEvent } from '../shared/Ruleset'
import { DEFAULT_CATCH_KEYMAP, type CatchActionName } from './keymap'

// Re-exported so existing importers (CatchRuleset.ts, and anything reaching for "catch's input
// types") can keep reaching for them from this file — only App.svelte's top-level import needs to
// go straight to ./keymap instead, to avoid pulling pixi.js into its always-loaded main chunk (see
// ./keymap's header for why).
export { DEFAULT_CATCH_KEYMAP }
export type { CatchActionName }

export class CatcherInputController {
  private readonly stage: Container
  private readonly clock: AudioClock
  private readonly keymap: Map<string, CatchActionName>
  /** Optional replay-recording bypass (modes/shared/Ruleset.ts's ModeRuleset.setInputEventListener)
   *  — fired for left/right/dash keymap transitions only; continuous pointer/keyboard-driven
   *  catcher movement has no discrete InputEvent to emit and is instead captured out-of-band
   *  by ReplayRecorder's periodic cursorSource sampling, exactly like osu!'s cursor position. */
  private readonly onInputEvent?: (event: InputEvent) => void
  private pointerX: number | null = null
  private leftHeld = false
  private rightHeld = false
  private dashKeyHeld = false

  constructor(
    stage: Container,
    clock: AudioClock,
    keymap: Record<string, CatchActionName>,
    onInputEvent?: (event: InputEvent) => void,
  ) {
    this.stage = stage
    this.clock = clock
    this.keymap = new Map(Object.entries(keymap))
    this.onInputEvent = onInputEvent
    // A huge hit area so the catcher can be steered from anywhere on screen, not just directly
    // over the (possibly small, letterboxed) playfield — matches real osu!catch's "anywhere on
    // the game window moves the catcher" mouse behaviour.
    stage.eventMode = 'static'
    stage.hitArea = new Rectangle(-100000, -100000, 200000, 200000)
    stage.on('pointermove', this.onPointerMove)
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
  }

  private onPointerMove = (event: FederatedPointerEvent): void => {
    const local = event.getLocalPosition(this.stage)
    this.pointerX = local.x
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat) return
    const action = this.keymap.get(event.code)
    if (!action) return
    if (action === 'left' && !this.leftHeld) {
      this.leftHeld = true
      this.onInputEvent?.({ timeMs: this.clock.getCurrentTimeMs(), action: 'left', down: true })
    } else if (action === 'right' && !this.rightHeld) {
      this.rightHeld = true
      this.onInputEvent?.({ timeMs: this.clock.getCurrentTimeMs(), action: 'right', down: true })
    } else if (action === 'dash' && !this.dashKeyHeld) {
      this.dashKeyHeld = true
      this.onInputEvent?.({ timeMs: this.clock.getCurrentTimeMs(), action: 'dash', down: true })
    }
  }

  private onKeyUp = (event: KeyboardEvent): void => {
    const action = this.keymap.get(event.code)
    if (!action) return
    if (action === 'left' && this.leftHeld) {
      this.leftHeld = false
      this.onInputEvent?.({ timeMs: this.clock.getCurrentTimeMs(), action: 'left', down: false })
    } else if (action === 'right' && this.rightHeld) {
      this.rightHeld = false
      this.onInputEvent?.({ timeMs: this.clock.getCurrentTimeMs(), action: 'right', down: false })
    } else if (action === 'dash' && this.dashKeyHeld) {
      this.dashKeyHeld = false
      this.onInputEvent?.({ timeMs: this.clock.getCurrentTimeMs(), action: 'dash', down: false })
    }
  }

  /** Replay/InputManager-compatible entry point: action 'left'/'right'/'dash', mirroring the raw key state. */
  setDiscreteAction(action: string, down: boolean): void {
    if (action === 'left') this.leftHeld = down
    else if (action === 'right') this.rightHeld = down
    else if (action === 'dash') this.dashKeyHeld = down
  }

  /** -1/0/1: net keyboard direction. Takes priority over pointer following while held. */
  get keyboardDirection(): -1 | 0 | 1 {
    if (this.leftHeld === this.rightHeld) return 0
    return this.leftHeld ? -1 : 1
  }

  /** CatchRuleset.cs's Dash action (Shift/MouseLeft) — MouseLeft is not implemented here (this
   *  mode's pointer path is direct-positioning only, matching ModRelax's input model — see
   *  CatchRuleset.ts's advanceCatcher doc), only whichever key `keymap` binds to 'dash' (Shift by
   *  default — see DEFAULT_CATCH_KEYMAP). */
  get dashHeld(): boolean {
    return this.dashKeyHeld
  }

  get lastPointerX(): number | null {
    return this.pointerX
  }

  dispose(): void {
    this.stage.off('pointermove', this.onPointerMove)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
  }
}
