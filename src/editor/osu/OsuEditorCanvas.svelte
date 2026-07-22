<script lang="ts">
  // osu!standard object-placement canvas (阶段8 编辑器). Reuses engine/PixiApp.ts's 512x384
  // letterboxed playfield coordinate system exactly as gameplay does (modes/osu/CursorInput.ts
  // is the pattern this follows for screen<->playfield pointer mapping). Unlike gameplay
  // rendering (SPEC.md #3: zero per-frame allocation), this redraws on discrete state changes
  // only (object add/move/select), not a 60fps loop, so a simple "clear and rebuild" approach
  // is the right amount of engineering here.
  //
  // Left click on empty space places a HitCircle at the click position and the current playhead
  // time (context.clock), snapped to the beat-snap distance grid from the previous object unless
  // distance snap is switched off (PARITY #16). Press-and-drag from empty space instead draws a
  // freehand linear slider (control points are the raw drag samples; only the *start* point is
  // distance-snapped). Clicking an existing object selects it; Ctrl/Cmd+click toggles it into/out
  // of a multi-selection instead of collapsing it (PARITY #17's prerequisite); dragging a selected
  // object (or the whole current multi-selection) moves it. Delete removes the selection. Every
  // mutation goes through `dispatch` as an EditorCommand — this component never touches
  // EditorState fields directly.
  //
  // While exactly one Slider is selected, its control points get draggable handles (PARITY #18):
  // plain click-drag on a handle moves it (index 0 rigidly moves the whole slider, mirroring
  // commands.ts's translateHitObject — every other index reshapes just that point); Ctrl+click on
  // the curve body between two handles inserts a new point there; Delete with a handle selected
  // removes just that point (or the whole slider if that would leave <2 points or collapse the
  // path). Curve *type* switching and copy/paste/flip/rotate/scale/reverse (PARITY #17) live in
  // ObjectPropertiesPanel.svelte and OsuEditorCanvas's own keyboard shortcuts respectively — see
  // handleKeyDown below for Ctrl+C/V/D/H/J.
  import { onDestroy, onMount } from 'svelte'
  import { Container, Graphics, Rectangle, Text, type FederatedPointerEvent } from 'pixi.js'
  import { createPlayfieldApp, PLAYFIELD_HEIGHT, PLAYFIELD_WIDTH, type PlayfieldApp } from '../../engine/PixiApp'
  import { csToRadius } from '../../beatmap/difficultyRanges'
  import { buildSliderPath, positionAtSlide, type Vec2 } from '../../beatmap/sliderPath'
  import type { HitObject, HitSample, HitSoundFlags, Slider, SliderControlPoint } from '../../beatmap/types'
  import type { EditorCommand, EditorContext, EditorHitObject, EditorObjectId, EditorState } from '../EditorDocument'
  import {
    AddObjectsCommand,
    MoveObjectsCommand,
    PasteObjectsCommand,
    RemoveObjectsCommand,
    ReplaceObjectsCommand,
    SelectCommand,
    SetObjectCommand,
  } from './commands'
  import { biasForNearestRing, distanceToDuration, findSnappedDistance, getBeatSnapDistance, governingTiming, snapTimeToDivisor } from './distanceSnap'
  import { PLAYFIELD_CENTER, flipObjects } from './selectionTransforms'
  import { EDITOR_COMBO_NUM, WINDOW_AHEAD_MS, WINDOW_BEHIND_MS, comboIndices, comboNumbers } from '../composeWindow'

  interface Props {
    // Named `editorState`, not `state` — matches editor/Timeline.svelte's convention: the
    // `$state` rune's sigil syntax collides with a local/prop binding literally named `state`
    // (Svelte reads `$state` as store-auto-subscription of a store called `state` in that case).
    editorState: EditorState
    context: EditorContext
    dispatch: (command: EditorCommand) => void
    /** Playhead position. Only objects inside [t − WINDOW_BEHIND_MS, t + WINDOW_AHEAD_MS] are
     *  drawn — drawing the whole beatmap at once (what this did before) piled every object in the
     *  map on top of each other in the middle of the playfield, which is unreadable and unusable
     *  for editing. */
    currentTimeMs?: number
  }
  let { editorState, context, dispatch, currentTimeMs = 0 }: Props = $props()

  let containerEl: HTMLDivElement | undefined
  let playfield: PlayfieldApp | null = null
  let stage: Container | null = null
  let gridLayer: Container | null = null
  let objectsLayer: Container | null = null
  let previewLayer: Container | null = null
  let stageReady = $state(false)
  // engine/PixiApp.ts's `resizeTo: container` (pixi.js's ResizePlugin) only re-measures on a
  // native `window` 'resize' event — it has no ResizeObserver on the container itself, so it
  // never notices a *layout-driven* size change (e.g. this container settling to its final flex-
  // computed size a tick after mount, before every sibling panel in EditorScreen.svelte has
  // rendered). When that happens, the canvas gets frozen at a stale size and every click maps to
  // the wrong playfield coordinate until the user happens to resize their browser window. Not
  // engine/PixiApp.ts's file to fix here (out of this task's owner scope) — this ResizeObserver
  // is the equivalent fix from the caller's side: nudge Pixi's own (public, documented)
  // `app.resize()` whenever this container's *actual* box changes.
  let resizeObserver: ResizeObserver | null = null

  // --- distance snap (#16) state --------------------------------------------------------------
  // Both are session-local UI state, not part of EditorState/undo-redo — matches
  // ComposerDistanceSnapProvider.DistanceSpacingMultiplier, which is a plain Bindable outside the
  // BeginChange/EndChange transaction system real osu!lazer's undo stack watches. Seeding from
  // editorState.beatmap.editor.distanceSpacing is deliberately a one-shot read of whatever document
  // was loaded when this component was created, not a live binding — swapping to a different
  // document without remounting this component (EditorScreen.svelte never does that today) would
  // leave the multiplier as-is, same as lazer's own per-editor-session Bindable.
  let distanceSnapEnabled = $state(true)
  // svelte-ignore state_referenced_locally
  let distanceSpacingMultiplier = $state(editorState.beatmap.editor.distanceSpacing || 1.0)

  // --- clipboard (#17) ------------------------------------------------------------------------
  // Deliberately a plain module-scope-shaped variable, not $state and not in EditorState — mirrors
  // EditorClipboard in real osu!lazer, which lives outside the undo/redo-tracked document entirely.
  let clipboard: HitObject[] = []

  // --- control point editing (#18) -------------------------------------------------------------
  // Which control point of the sole selected Slider (if any) is the active drag/delete target.
  // Not part of EditorState — this is transient UI focus, reset whenever the selection stops being
  // exactly one Slider.
  let selectedControlPointIndex = $state<number | null>(null)

  /** Objects the playhead is currently near, with their combo colour/number resolved. */
  const visible = $derived.by(() => {
    const colours = comboIndices(editorState.objects)
    const numbers = comboNumbers(editorState.objects)
    const out: Array<{ entry: (typeof editorState.objects)[number]; combo: number; number: number }> = []
    for (let i = 0; i < editorState.objects.length; i++) {
      const entry = editorState.objects[i]
      const delta = entry.object.time - currentTimeMs
      if (delta < -WINDOW_BEHIND_MS || delta > WINDOW_AHEAD_MS) continue
      out.push({ entry, combo: colours[i], number: numbers[i] })
    }
    return out
  })

  /** The sole selected object when it's a Slider, else null — gates control-point handle drawing
   *  and hit-testing (SliderSelectionBlueprint only shows control points for a single selected
   *  slider, never for a multi-selection or a non-slider). */
  const singleSelectedSlider = $derived.by((): { id: EditorObjectId; object: Slider } | null => {
    if (editorState.selectedIds.size !== 1) return null
    const id = [...editorState.selectedIds][0]
    const entry = editorState.objects.find((o) => o.id === id)
    if (!entry || entry.object.kind !== 'slider') return null
    return { id: entry.id, object: entry.object }
  })

  // Selection stopped being exactly one slider (deselected, multi-selected, different object) —
  // whatever control point was "active" no longer means anything.
  $effect(() => {
    if (!singleSelectedSlider) selectedControlPointIndex = null
  })

  /** Changes only when the *set* of drawn objects (or their positions/selection/styling inputs)
   *  changes, so scrubbing within the same window re-shades existing display objects instead of
   *  rebuilding them 60x/s. Includes each object's own geometry (not just its id) — a plain id/
   *  selection fingerprint isn't enough once objects can move *without* the visible id-set or
   *  selection changing (drag-move, flip/rotate/scale/reverse, control-point edits all do exactly
   *  that), which used to leave stale positions on screen until something else forced a rebuild. */
  const renderSignature = $derived.by(() => {
    const parts = visible.map((v) => {
      const o = v.entry.object
      let geo = `${v.entry.id}:${o.x},${o.y}`
      if (o.kind === 'slider') {
        geo += `,${o.curveType},${o.length.toFixed(2)},${o.controlPoints.map((p) => `${p.x}:${p.y}`).join(';')}`
      }
      return geo
    })
    return `${parts.join('|')}#${[...editorState.selectedIds].join(',')}#${editorState.beatmap.difficulty.circleSize}#${selectedControlPointIndex}`
  })

  const DRAG_THRESHOLD_PX = 6
  const SLIDER_SAMPLE_MIN_DISTANCE = 18
  const CONTROL_POINT_HIT_RADIUS = 9
  const INSERT_HIT_RADIUS = 14
  const MAX_SNAP_RINGS = 16

  const DEFAULT_HIT_SOUND: HitSoundFlags = { normal: true, whistle: false, finish: false, clap: false }
  const DEFAULT_SAMPLE: HitSample = { normalSet: 'None', additionSet: 'None', index: 0, volume: 0, filename: '' }

  type PointerAction =
    | { kind: 'idle' }
    | { kind: 'pending'; startLocal: Vec2; startTimeMs: number }
    | { kind: 'drawingSlider'; startTimeMs: number; points: Vec2[] }
    | { kind: 'movingSelection'; ids: Set<EditorObjectId>; startLocal: Vec2; lastDx: number; lastDy: number }
    | { kind: 'draggingControlPoint'; objectId: EditorObjectId; index: number; startLocal: Vec2; lastDx: number; lastDy: number }

  let action: PointerAction = { kind: 'idle' }

  function radius(): number {
    return csToRadius(editorState.beatmap.difficulty.circleSize)
  }

  /** Scans newest-placed-first as a cheap top-most-wins tiebreak (no real z-order tracked).
   *  Restricted to what's actually drawn, so you can never grab an object you can't see. */
  function hitTest(local: Vec2): EditorObjectId | null {
    const r = radius()
    for (let i = visible.length - 1; i >= 0; i--) {
      const o = visible[i].entry
      const dx = o.object.x - local.x
      const dy = o.object.y - local.y
      if (dx * dx + dy * dy <= r * r) return o.id
    }
    return null
  }

  // --- distance snap (#16) helpers --------------------------------------------------------------

  /** The map's own previous object (by time) relative to `referenceTimeMs` — the distance-snap
   *  grid's origin, mirroring ComposerDistanceSnapProvider's "reference object" (the last placed
   *  object before the one being placed now). `editorState.objects` is kept sorted by time. */
  function findPreviousObject(referenceTimeMs: number): EditorHitObject | null {
    let prev: EditorHitObject | null = null
    for (const entry of editorState.objects) {
      if (entry.object.time > referenceTimeMs) break
      prev = entry
    }
    return prev
  }

  /** Where an object's hit window actually ends, position-wise — a slider's tail, everything
   *  else's own position (OsuDistanceSnapProvider snaps from `referenceObject.EndPosition`). */
  function objectEndPosition(object: HitObject): Vec2 {
    if (object.kind === 'slider') {
      const path = buildSliderPath(object.curveType, object.controlPoints, object.length)
      return positionAtSlide(path, object.slides, 1)
    }
    return { x: object.x, y: object.y }
  }

  /** Folds the user's DistanceSpacingMultiplier into the same multiplicative slot as the timing
   *  point's own SV — real lazer keeps GetBeatSnapDistance() and DistanceSpacingMultiplier as two
   *  separate factors multiplied together by whichever caller wants the on-screen ring spacing;
   *  since distance = duration × SV × sliderMultiplier × 100/divisor is linear in SV, scaling SV by
   *  the spacing multiplier here is exactly equivalent and keeps every distanceSnap.ts call site
   *  needing only one "effective multiplier" number instead of two. */
  function effectiveSvMultiplier(referenceTimeMs: number): number {
    return governingTiming(editorState.beatmap, referenceTimeMs).sliderVelocityMultiplier * distanceSpacingMultiplier
  }

  /** Snaps a raw playfield click into the nearest distance-snap ring around the previous object
   *  (position) and the corresponding beat-snapped time — or returns the click unchanged when
   *  distance snap is off, there's no previous object, or the beatmap has no usable slider
   *  velocity (falls back to a plain integer-rounded time, matching the pre-#16 placement code). */
  function snappedPlacement(rawLocal: Vec2, referenceTimeMs: number): { pos: Vec2; time: number } {
    const fallback = { pos: rawLocal, time: Math.round(referenceTimeMs) }
    if (!distanceSnapEnabled) return fallback
    const prev = findPreviousObject(referenceTimeMs)
    if (!prev) return fallback
    const center = objectEndPosition(prev.object)
    const dx = rawLocal.x - center.x
    const dy = rawLocal.y - center.y
    const rawDistance = Math.hypot(dx, dy)
    if (rawDistance === 0) return fallback
    const sv = effectiveSvMultiplier(prev.object.time)
    const tick = getBeatSnapDistance(editorState.beatmap, editorState.beatDivisor, sv)
    if (!(tick > 0)) return fallback
    const biased = biasForNearestRing(rawDistance, tick)
    const snappedDistance = findSnappedDistance(editorState.beatmap, biased, prev.object.time, editorState.beatDivisor, sv)
    const snappedDuration = distanceToDuration(editorState.beatmap, snappedDistance, prev.object.time, editorState.beatDivisor, sv)
    const time = Math.round(prev.object.time + snappedDuration)
    const scale = snappedDistance / rawDistance
    return { pos: { x: center.x + dx * scale, y: center.y + dy * scale }, time }
  }

  // --- control point editing (#18) helpers ------------------------------------------------------

  function hitTestControlPoint(slider: Slider, local: Vec2): number | null {
    for (let i = 0; i < slider.controlPoints.length; i++) {
      const p = slider.controlPoints[i]
      const dx = p.x - local.x
      const dy = p.y - local.y
      if (dx * dx + dy * dy <= CONTROL_POINT_HIT_RADIUS * CONTROL_POINT_HIT_RADIUS) return i
    }
    return null
  }

  function pointToSegmentDistanceSq(p: Vec2, a: Vec2, b: Vec2): number {
    const abx = b.x - a.x
    const aby = b.y - a.y
    const lenSq = abx * abx + aby * aby
    if (lenSq === 0) return (p.x - a.x) ** 2 + (p.y - a.y) ** 2
    let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq
    t = Math.max(0, Math.min(1, t))
    const cx = a.x + abx * t
    const cy = a.y + aby * t
    return (p.x - cx) ** 2 + (p.y - cy) ** 2
  }

  /** Raw (untrimmed) path length for a set of control points — keeps a slider's authoritative
   *  `length` field in sync with its shape after a control-point add/move/delete, so the rendered
   *  curve neither truncates early nor extends in a straight line past the last edited point.
   *  Exploits buildSliderPath's own "extend past the end" branch (sliderPath.ts's
   *  conformToLength) instead of reimplementing curve tessellation: asking for a target length far
   *  beyond anything reachable on a 512x384 playfield guarantees that branch fires, and the raw
   *  polyline it extends *from* is left untouched in the process — its last entry is exactly the
   *  untrimmed length. sliderPath.ts is explicitly off-limits to edit (task brief), hence this
   *  workaround living here instead of as a proper export there. */
  function rawPathLength(curveType: Slider['curveType'], controlPoints: SliderControlPoint[]): number {
    if (controlPoints.length < 2) return 0
    const probe = buildSliderPath(curveType, controlPoints, 1_000_000)
    const c = probe.cumulativeLength
    return c.length >= 2 ? c[c.length - 2] : probe.totalLength
  }

  /** Ctrl+click on a slider's curve body (SliderSelectionBlueprint.addControlPoint): finds the
   *  control-point segment whose chord is nearest the click and inserts a new point right after
   *  it. Returns false (does nothing) if the click isn't actually close to any segment, so a
   *  Ctrl+click that misses the curve falls through to normal handling. */
  function tryInsertControlPoint(entry: { id: EditorObjectId; object: Slider }, local: Vec2): boolean {
    const points = entry.object.controlPoints
    let bestIndex = -1
    let bestDistSq = Infinity
    for (let i = 0; i < points.length - 1; i++) {
      const d = pointToSegmentDistanceSq(local, points[i], points[i + 1])
      if (d < bestDistSq) {
        bestDistSq = d
        bestIndex = i
      }
    }
    if (bestIndex < 0 || bestDistSq > INSERT_HIT_RADIUS * INSERT_HIT_RADIUS) return false
    const newPoint: SliderControlPoint = { x: Math.round(local.x), y: Math.round(local.y) }
    const nextPoints = [...points.slice(0, bestIndex + 1), newPoint, ...points.slice(bestIndex + 1)]
    const nextSlider: Slider = { ...entry.object, controlPoints: nextPoints, length: rawPathLength(entry.object.curveType, nextPoints) }
    dispatch(new SetObjectCommand(entry.id, nextSlider))
    selectedControlPointIndex = bestIndex + 1
    return true
  }

  /** Delete with a control-point handle selected (SliderSelectionBlueprint.removeControlPoints):
   *  if removing it would leave ≤1 point, or the resulting path collapses to zero length, the
   *  whole slider is deleted instead of leaving a degenerate one behind. Deleting index 0 (the
   *  head) promotes the new first point to be the head, keeping the "slider.x/y === controlPoints[0]"
   *  invariant commands.ts's translateHitObject also maintains. */
  function deleteControlPoint(entry: { id: EditorObjectId; object: Slider }, index: number): void {
    selectedControlPointIndex = null
    const points = entry.object.controlPoints
    if (points.length <= 2) {
      dispatch(new RemoveObjectsCommand(new Set([entry.id])))
      return
    }
    const nextPoints = points.filter((_, i) => i !== index)
    const newLength = rawPathLength(entry.object.curveType, nextPoints)
    if (newLength <= 0) {
      dispatch(new RemoveObjectsCommand(new Set([entry.id])))
      return
    }
    let nextSlider: Slider = { ...entry.object, controlPoints: nextPoints, length: newLength }
    if (index === 0) nextSlider = { ...nextSlider, x: nextPoints[0].x, y: nextPoints[0].y }
    dispatch(new SetObjectCommand(entry.id, nextSlider))
  }

  // --- selection / clipboard / transform helpers (#17) -------------------------------------------

  function selectedEntries(): EditorHitObject[] {
    return editorState.objects.filter((o) => editorState.selectedIds.has(o.id))
  }

  function pasteClipboard(): void {
    if (clipboard.length === 0) return
    // ComposeScreen.Paste(): timeOffset = SnapTime(playhead) − min(pasted StartTime); x/y never move.
    const targetTime = snapTimeToDivisor(editorState.beatmap, currentTimeMs, editorState.beatDivisor)
    const minTime = Math.min(...clipboard.map((o) => o.time))
    const offset = targetTime - minTime
    const entries: EditorHitObject[] = clipboard.map((obj) => ({ id: context.nextObjectId(), object: { ...obj, time: obj.time + offset } }))
    dispatch(new PasteObjectsCommand(entries))
  }

  /** Ctrl+H/Ctrl+J: OsuSelectionHandler.HandleFlip's flipOverOrigin path always mirrors around
   *  OsuGridToolboxGroup's grid origin, which defaults to (and, since this repo has no
   *  grid-origin-move UI, always equals) the playfield centre — NOT the selection's own AABB
   *  centre (that "选区中心" choice only exists for the ObjectPropertiesPanel's button-driven
   *  rotate/scale, which lazer's own docs call out as a simplified, button-only entry point). */
  function applyFlip(axis: 'horizontal' | 'vertical'): void {
    const entries = selectedEntries()
    if (entries.length === 0) return
    const result = flipObjects(entries, axis, PLAYFIELD_CENTER)
    dispatch(new ReplaceObjectsCommand(result, axis === 'horizontal' ? 'Flip horizontally' : 'Flip vertically'))
  }

  function handleDown(e: FederatedPointerEvent): void {
    if (!stage) return
    const local = stage.toLocal(e.global)
    const ctrl = e.ctrlKey || e.metaKey

    // Control-point handles/curve-body of the sole selected slider take priority over everything
    // else — while editing a slider's shape you should never accidentally re-place/re-select.
    const editableSlider = singleSelectedSlider
    if (editableSlider) {
      const cpIndex = hitTestControlPoint(editableSlider.object, local)
      if (cpIndex !== null) {
        selectedControlPointIndex = cpIndex
        action = { kind: 'draggingControlPoint', objectId: editableSlider.id, index: cpIndex, startLocal: local, lastDx: 0, lastDy: 0 }
        return
      }
      if (ctrl && tryInsertControlPoint(editableSlider, local)) return
    }

    const hitId = hitTest(local)
    if (hitId !== null) {
      // Ctrl/Cmd+click toggles membership without starting a drag (SelectionHandler's
      // ControlPressed branch) — the alternative (adding to the drag) makes a stray extra pixel of
      // movement while multi-selecting silently nudge objects, which is worse.
      if (ctrl) {
        const next = new Set(editorState.selectedIds)
        if (next.has(hitId)) next.delete(hitId)
        else next.add(hitId)
        dispatch(new SelectCommand(next))
        return
      }
      // Clicking an object that's already part of the current selection keeps the whole selection
      // and drags it as one; clicking anything else collapses to just that object (matches
      // ensureSelected: only reselect when the hit object *isn't* already selected).
      let ids: Set<EditorObjectId>
      if (editorState.selectedIds.has(hitId)) {
        ids = new Set(editorState.selectedIds)
      } else {
        ids = new Set([hitId])
        dispatch(new SelectCommand(ids))
      }
      action = { kind: 'movingSelection', ids, startLocal: local, lastDx: 0, lastDy: 0 }
      return
    }
    if (editorState.selectedIds.size > 0) dispatch(new SelectCommand(new Set()))
    action = { kind: 'pending', startLocal: local, startTimeMs: context.clock.getCurrentTimeMs() }
  }

  function handleMove(e: FederatedPointerEvent): void {
    if (!stage) return
    const local = stage.toLocal(e.global)

    if (action.kind === 'pending') {
      const dx = local.x - action.startLocal.x
      const dy = local.y - action.startLocal.y
      if (dx * dx + dy * dy >= DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) {
        action = { kind: 'drawingSlider', startTimeMs: action.startTimeMs, points: [action.startLocal, local] }
      }
      renderPreview()
      return
    }

    if (action.kind === 'drawingSlider') {
      const last = action.points[action.points.length - 1]
      const dx = local.x - last.x
      const dy = local.y - last.y
      if (dx * dx + dy * dy >= SLIDER_SAMPLE_MIN_DISTANCE * SLIDER_SAMPLE_MIN_DISTANCE) action.points.push(local)
      else action.points[action.points.length - 1] = local
      renderPreview()
      return
    }

    if (action.kind === 'movingSelection') {
      action.lastDx = local.x - action.startLocal.x
      action.lastDy = local.y - action.startLocal.y
      renderPreview()
      return
    }

    if (action.kind === 'draggingControlPoint') {
      action.lastDx = local.x - action.startLocal.x
      action.lastDy = local.y - action.startLocal.y
      renderPreview()
    }
  }

  function handleUp(): void {
    if (action.kind === 'pending') {
      const { pos, time } = snappedPlacement(action.startLocal, action.startTimeMs)
      const circleObj: HitObject = {
        kind: 'circle', x: Math.round(pos.x), y: Math.round(pos.y), time,
        newCombo: false, comboColourSkip: 0, hitSound: { ...DEFAULT_HIT_SOUND }, samples: { ...DEFAULT_SAMPLE },
      }
      dispatch(new AddObjectsCommand([{ id: context.nextObjectId(), object: circleObj }]))
    } else if (action.kind === 'drawingSlider') {
      // Only the start point is distance-snapped — the rest of the drag is deliberately freehand
      // (this repo has no bezier-handle editing UI at draw time; #18 covers reshaping afterwards).
      const { pos: snappedStart, time: snappedTime } = snappedPlacement(action.points[0], action.startTimeMs)
      const rawPoints = [...action.points]
      rawPoints[0] = snappedStart
      const controlPoints: SliderControlPoint[] = rawPoints.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
      let length = 0
      for (let i = 1; i < controlPoints.length; i++) {
        length += Math.hypot(controlPoints[i].x - controlPoints[i - 1].x, controlPoints[i].y - controlPoints[i - 1].y)
      }
      if (length > 0) {
        const slider: Slider = {
          kind: 'slider', x: controlPoints[0].x, y: controlPoints[0].y, time: snappedTime,
          newCombo: false, comboColourSkip: 0, hitSound: { ...DEFAULT_HIT_SOUND }, samples: { ...DEFAULT_SAMPLE },
          curveType: 'linear', controlPoints, slides: 1, length,
          edgeSounds: [{ ...DEFAULT_HIT_SOUND }, { ...DEFAULT_HIT_SOUND }],
          edgeSamples: [{ normalSet: 'None', additionSet: 'None' }, { normalSet: 'None', additionSet: 'None' }],
        }
        dispatch(new AddObjectsCommand([{ id: context.nextObjectId(), object: slider }]))
      }
    } else if (action.kind === 'movingSelection') {
      if (action.lastDx !== 0 || action.lastDy !== 0) {
        dispatch(new MoveObjectsCommand(action.ids, Math.round(action.lastDx), Math.round(action.lastDy)))
      }
    } else if (action.kind === 'draggingControlPoint') {
      if (action.lastDx !== 0 || action.lastDy !== 0) {
        // Locals, not `action.xyz` read directly inside the closures below — TS's narrowing of
        // `action.kind === 'draggingControlPoint'` doesn't extend into nested callbacks over an
        // outer `let`, since it can't prove `action` wasn't reassigned before the callback runs.
        const targetId = action.objectId
        const idx = action.index
        const dx = Math.round(action.lastDx)
        const dy = Math.round(action.lastDy)
        const entry = editorState.objects.find((o) => o.id === targetId)
        if (entry && entry.object.kind === 'slider') {
          let nextSlider: Slider
          if (idx === 0) {
            // Head handle: rigid whole-slider translate (mirrors commands.ts's translateHitObject
            // — lazer stores the rest of the path relative to the head, so moving the head carries
            // everything with it; this repo stores absolute coordinates, so the equivalent is
            // shifting every point by the same delta).
            nextSlider = {
              ...entry.object,
              x: entry.object.x + dx,
              y: entry.object.y + dy,
              controlPoints: entry.object.controlPoints.map((p) => ({ x: p.x + dx, y: p.y + dy })),
            }
          } else {
            const nextPoints = entry.object.controlPoints.map((p, i) => (i === idx ? { x: p.x + dx, y: p.y + dy } : p))
            nextSlider = { ...entry.object, controlPoints: nextPoints, length: rawPathLength(entry.object.curveType, nextPoints) }
          }
          dispatch(new SetObjectCommand(entry.id, nextSlider))
        }
      }
    }
    action = { kind: 'idle' }
    renderPreview()
  }

  function handleKeyDown(e: KeyboardEvent): void {
    const tag = (document.activeElement?.tagName ?? '').toLowerCase()
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return // don't eat keys while editing a panel field

    if (e.key === 'Delete') {
      if (selectedControlPointIndex !== null && singleSelectedSlider) {
        e.preventDefault()
        deleteControlPoint(singleSelectedSlider, selectedControlPointIndex)
        return
      }
      if (editorState.selectedIds.size === 0) return
      dispatch(new RemoveObjectsCommand(new Set(editorState.selectedIds)))
      return
    }

    const ctrl = e.ctrlKey || e.metaKey
    if (!ctrl) return
    const key = e.key.toLowerCase()
    if (key === 'c') {
      e.preventDefault()
      // $state.snapshot() first: editorState.objects are Svelte 5 reactive ($state) proxies, and
      // structuredClone() on a proxy throws DataCloneError — which silently left `clipboard` empty
      // and made every paste a no-op. snapshot() detaches the proxy into a plain object; the extra
      // structuredClone keeps a fully-mutable, own-copy HitObject (snapshot is deep already, this is
      // belt-and-suspenders for the later `{ ...obj }` spread in pasteClipboard).
      clipboard = selectedEntries().map((o) => structuredClone($state.snapshot(o.object)) as HitObject)
    } else if (key === 'v') {
      e.preventDefault()
      pasteClipboard()
    } else if (key === 'd') {
      e.preventDefault()
      // $state.snapshot() first: editorState.objects are Svelte 5 reactive ($state) proxies, and
      // structuredClone() on a proxy throws DataCloneError — which silently left `clipboard` empty
      // and made every paste a no-op. snapshot() detaches the proxy into a plain object; the extra
      // structuredClone keeps a fully-mutable, own-copy HitObject (snapshot is deep already, this is
      // belt-and-suspenders for the later `{ ...obj }` spread in pasteClipboard).
      clipboard = selectedEntries().map((o) => structuredClone($state.snapshot(o.object)) as HitObject)
      pasteClipboard()
    } else if (key === 'h') {
      e.preventDefault()
      applyFlip('horizontal')
    } else if (key === 'j') {
      e.preventDefault()
      applyFlip('vertical')
    }
  }

  /** Ctrl+Alt+wheel adjusts DistanceSpacingMultiplier by ±0.1/notch, clamped to lazer's own
   *  BindableDouble range [0.1, 6.0] (ComposerDistanceSnapProvider.adjust_step/DistanceSpacingMultiplier). */
  function handleWheel(e: WheelEvent): void {
    if (!(e.ctrlKey && e.altKey)) return
    e.preventDefault()
    const step = e.deltaY < 0 ? 0.1 : -0.1
    distanceSpacingMultiplier = Math.round(Math.min(6, Math.max(0.1, distanceSpacingMultiplier + step)) * 100) / 100
  }

  function handleMultiplierInput(e: Event): void {
    const raw = Number((e.target as HTMLInputElement).value)
    distanceSpacingMultiplier = Number.isFinite(raw) ? Math.min(6, Math.max(0.1, raw)) : 1
  }

  onMount(() => {
    let cancelled = false
    void (async () => {
      if (!containerEl) return
      const pf = await createPlayfieldApp(containerEl)
      if (cancelled) { pf.destroy(); return }
      playfield = pf
      stage = pf.app.stage
      stage.eventMode = 'static'
      stage.hitArea = new Rectangle(0, 0, PLAYFIELD_WIDTH, PLAYFIELD_HEIGHT)
      stage.on('pointerdown', handleDown)
      stage.on('globalpointermove', handleMove)
      stage.on('pointerup', handleUp)
      stage.on('pointerupoutside', handleUp)

      gridLayer = new Container()
      objectsLayer = new Container()
      previewLayer = new Container()
      stage.addChild(gridLayer)
      stage.addChild(objectsLayer)
      stage.addChild(previewLayer)
      drawGrid()

      stageReady = true
      renderObjects()

      // See the `resizeObserver` declaration above: catches layout-driven container size changes
      // that pixi.js's own resizeTo (window-resize-only) can't. `.observe()` also fires once
      // immediately with the current size, so this doubles as a fix for the "container hadn't
      // finished settling at the moment createPlayfieldApp() ran" mount race.
      resizeObserver = new ResizeObserver(() => pf.app.resize())
      resizeObserver.observe(containerEl)
    })()
    window.addEventListener('keydown', handleKeyDown)
    containerEl?.addEventListener('wheel', handleWheel, { passive: false })
    return () => { cancelled = true }
  })

  onDestroy(() => {
    window.removeEventListener('keydown', handleKeyDown)
    containerEl?.removeEventListener('wheel', handleWheel)
    resizeObserver?.disconnect()
    if (stage) {
      stage.off('pointerdown', handleDown)
      stage.off('globalpointermove', handleMove)
      stage.off('pointerup', handleUp)
      stage.off('pointerupoutside', handleUp)
    }
    playfield?.destroy()
  })

  /** Editor object tint. Deliberately NOT the beatmap's own combo colours: inside the editor the
   *  circles are UI, and reading them straight out of the file produced a saturated red/yellow/
   *  green/blue clash against an otherwise blue interface. See composeWindow.ts. */
  function colourFor(comboIndex: number): number {
    return EDITOR_COMBO_NUM[comboIndex % EDITOR_COMBO_NUM.length]
  }

  /** Static playfield chrome: a dimmed field with a 64px placement grid and a bright boundary, so
   *  the 512x384 area reads as a real editing surface rather than an unmarked dark rectangle. */
  function drawGrid(): void {
    if (!gridLayer) return
    for (const child of gridLayer.removeChildren()) child.destroy()
    const g = new Graphics()
    g.rect(0, 0, PLAYFIELD_WIDTH, PLAYFIELD_HEIGHT).fill({ color: 0x070a12, alpha: 0.55 })
    for (let x = 64; x < PLAYFIELD_WIDTH; x += 64) g.moveTo(x, 0).lineTo(x, PLAYFIELD_HEIGHT)
    for (let y = 64; y < PLAYFIELD_HEIGHT; y += 64) g.moveTo(0, y).lineTo(PLAYFIELD_WIDTH, y)
    g.stroke({ width: 1, color: 0x3d9dff, alpha: 0.1 })
    g.moveTo(PLAYFIELD_WIDTH / 2, 0).lineTo(PLAYFIELD_WIDTH / 2, PLAYFIELD_HEIGHT)
    g.moveTo(0, PLAYFIELD_HEIGHT / 2).lineTo(PLAYFIELD_WIDTH, PLAYFIELD_HEIGHT / 2)
    g.stroke({ width: 1, color: 0x3d9dff, alpha: 0.18 })
    g.rect(0.5, 0.5, PLAYFIELD_WIDTH - 1, PLAYFIELD_HEIGHT - 1).stroke({ width: 1.5, color: 0x3d9dff, alpha: 0.42 })
    gridLayer.addChild(g)
  }

  function drawSliderPath(g: Graphics, slider: Slider, colour: number, r: number): void {
    const path = buildSliderPath(slider.curveType, slider.controlPoints, slider.length)
    if (path.points.length < 2) return
    g.moveTo(path.points[0].x, path.points[0].y)
    for (const p of path.points.slice(1)) g.lineTo(p.x, p.y)
    g.stroke({ width: r * 1.75, color: 0x070a12, alpha: 0.55, cap: 'round', join: 'round' })
    g.moveTo(path.points[0].x, path.points[0].y)
    for (const p of path.points.slice(1)) g.lineTo(p.x, p.y)
    g.stroke({ width: r * 1.4, color: colour, alpha: 0.42, cap: 'round', join: 'round' })
  }

  /** Display objects kept per drawn hit object so the per-frame pass can re-shade them by their
   *  distance from the playhead without rebuilding the scene graph. */
  interface RenderedObject {
    timeMs: number
    circle: Graphics
    label: Text
    path: Graphics | null
  }
  let rendered: RenderedObject[] = []

  function renderObjects(): void {
    if (!objectsLayer) return
    for (const child of objectsLayer.removeChildren()) child.destroy()
    rendered = []
    const r = radius()

    // Follow-line trail between consecutive visible objects — cheap, and it makes the reading
    // order of the window obvious instead of leaving a scatter of unrelated dots.
    if (visible.length > 1) {
      const trail = new Graphics()
      trail.moveTo(visible[0].entry.object.x, visible[0].entry.object.y)
      for (const v of visible.slice(1)) trail.lineTo(v.entry.object.x, v.entry.object.y)
      trail.stroke({ width: 1.5, color: 0x6fc0ff, alpha: 0.22 })
      objectsLayer.addChild(trail)
    }

    for (const { entry, combo, number } of visible) {
      const obj = entry.object
      const selected = editorState.selectedIds.has(entry.id)
      const colour = colourFor(combo)

      let path: Graphics | null = null
      if (obj.kind === 'slider') {
        path = new Graphics()
        drawSliderPath(path, obj, colour, r)
        objectsLayer.addChild(path)
      }

      const circle = new Graphics()
      circle
        .circle(0, 0, r)
        .fill({ color: colour, alpha: 0.95 })
        .circle(0, 0, r * 0.86)
        .stroke({ width: 2, color: 0xffffff, alpha: 0.28 })
        .circle(0, 0, r)
        .stroke({ width: selected ? 4 : 3, color: selected ? 0x6fc0ff : 0x070a12, alpha: selected ? 1 : 0.9 })
      if (selected) circle.circle(0, 0, r + 7).stroke({ width: 1.5, color: 0x6fc0ff, alpha: 0.55 })
      circle.position.set(obj.x, obj.y)
      objectsLayer.addChild(circle)

      const label = new Text({
        text: String(number),
        style: {
          fill: 0xffffff,
          fontSize: Math.max(12, r * 0.8),
          fontWeight: '800',
          dropShadow: { color: 0x06121f, blur: 2, distance: 1, angle: Math.PI / 2, alpha: 0.85 },
        },
      })
      label.anchor.set(0.5)
      label.position.set(obj.x, obj.y)
      objectsLayer.addChild(label)

      rendered.push({ timeMs: obj.time, circle, label, path })
    }

    shadeByTime()
    drawControlPointHandles()
  }

  /** Draggable control-point handles for the sole selected slider (PARITY #18) — square markers so
   *  they read as distinct from the round hit-object circles, the head picked out in a different
   *  colour (it's the one that rigidly moves the whole slider on drag), and the currently-active
   *  one (drag/delete target) outlined brighter. */
  function drawControlPointHandles(): void {
    const layer = objectsLayer
    if (!layer) return
    const slider = singleSelectedSlider
    if (!slider) return
    if (!visible.some((v) => v.entry.id === slider.id)) return

    const size = 7
    slider.object.controlPoints.forEach((p, i) => {
      const isHead = i === 0
      const isActive = i === selectedControlPointIndex
      const g = new Graphics()
        .rect(-size / 2, -size / 2, size, size)
        .fill({ color: isHead ? 0xffd166 : 0xffffff, alpha: isActive ? 1 : 0.82 })
        .rect(-size / 2, -size / 2, size, size)
        .stroke({ width: isActive ? 2.5 : 1.5, color: isActive ? 0x6fc0ff : 0x070a12, alpha: 1 })
      g.position.set(p.x, p.y)
      layer.addChild(g)
    })
  }

  /** Fades objects in as they approach the playhead and out (with a slight expansion, like a hit)
   *  as they recede — this is what gives the Compose view motion while the track plays. */
  function shadeByTime(): void {
    for (const item of rendered) {
      const delta = item.timeMs - currentTimeMs
      let alpha: number
      let scale: number
      if (delta >= 0) {
        // Stays fully solid for the first ~350ms so "what am I editing right now" is unambiguous,
        // then eases back — but never below 0.4, or the far end of the window turns to mush.
        const k = Math.min(1, Math.max(0, delta - 350) / (WINDOW_AHEAD_MS - 350))
        alpha = 1 - k * 0.6
        scale = 1 - k * 0.07
      } else {
        const k = Math.min(1, -delta / WINDOW_BEHIND_MS)
        alpha = Math.max(0, 0.95 * (1 - k * k))
        scale = 1 + k * 0.18
      }
      item.circle.alpha = alpha
      item.circle.scale.set(scale)
      item.label.alpha = alpha * 0.95
      if (item.path) item.path.alpha = Math.max(alpha, 0.25)
    }
  }

  function renderPreview(): void {
    if (!previewLayer) return
    for (const child of previewLayer.removeChildren()) child.destroy()

    if (action.kind === 'pending') {
      if (!distanceSnapEnabled) return
      const prev = findPreviousObject(action.startTimeMs)
      if (!prev) return
      const center = objectEndPosition(prev.object)
      const sv = effectiveSvMultiplier(prev.object.time)
      const tick = getBeatSnapDistance(editorState.beatmap, editorState.beatDivisor, sv)
      if (!(tick > 0)) return
      const g = new Graphics()
      const maxR = Math.hypot(PLAYFIELD_WIDTH, PLAYFIELD_HEIGHT)
      const ringCount = Math.min(MAX_SNAP_RINGS, Math.floor(maxR / tick))
      for (let i = 1; i <= ringCount; i++) g.circle(center.x, center.y, tick * i)
      g.stroke({ width: 1, color: 0x6fc0ff, alpha: 0.22 })
      previewLayer.addChild(g)
    } else if (action.kind === 'drawingSlider') {
      const g = new Graphics()
      g.moveTo(action.points[0].x, action.points[0].y)
      for (const p of action.points.slice(1)) g.lineTo(p.x, p.y)
      g.stroke({ width: radius() * 1.4, color: 0xffffff, alpha: 0.4, cap: 'round', join: 'round' })
      previewLayer.addChild(g)
    } else if (action.kind === 'movingSelection') {
      const r = radius()
      for (const entry of editorState.objects) {
        if (!action.ids.has(entry.id)) continue
        const g = new Graphics().circle(0, 0, r).stroke({ width: 2, color: 0xffffff, alpha: 0.6 })
        g.position.set(entry.object.x + action.lastDx, entry.object.y + action.lastDy)
        previewLayer.addChild(g)
      }
    } else if (action.kind === 'draggingControlPoint') {
      // Locals for the same reason as handleUp's draggingControlPoint branch above — narrowing
      // doesn't survive into the .map() closure below.
      const targetId = action.objectId
      const index = action.index
      const lastDx = action.lastDx
      const lastDy = action.lastDy
      const entry = editorState.objects.find((o) => o.id === targetId)
      if (!entry || entry.object.kind !== 'slider') return
      const g = new Graphics()
      if (index === 0) {
        // Dragging the head previews the *whole* slider shifted (it's a rigid move on release).
        const shifted = entry.object.controlPoints.map((p) => ({ x: p.x + lastDx, y: p.y + lastDy }))
        const path = buildSliderPath(entry.object.curveType, shifted, entry.object.length)
        if (path.points.length >= 2) {
          g.moveTo(path.points[0].x, path.points[0].y)
          for (const p of path.points.slice(1)) g.lineTo(p.x, p.y)
          g.stroke({ width: radius() * 1.2, color: 0xffffff, alpha: 0.35, cap: 'round', join: 'round' })
        }
      } else {
        const p = entry.object.controlPoints[index]
        g.rect(-6, -6, 12, 12).fill({ color: 0xffffff, alpha: 0.5 }).rect(-6, -6, 12, 12).stroke({ width: 1.5, color: 0x6fc0ff, alpha: 0.9 })
        g.position.set(p.x + lastDx, p.y + lastDy)
      }
      previewLayer.addChild(g)
    }
  }

  // Rebuild only when the drawn set / selection / circle size / geometry changes…
  $effect(() => {
    void renderSignature
    if (stageReady) renderObjects()
  })

  // …and re-shade every frame the playhead moves, which is far cheaper than rebuilding.
  $effect(() => {
    void currentTimeMs
    if (stageReady) shadeByTime()
  })
</script>

<div class="osu-editor-canvas" bind:this={containerEl}>
  <!-- Distance snap controls (#16): overlaid on the canvas rather than in the shared EditorScreen
       chrome — this is an osu!-placement-tool-specific control (ComposerDistanceSnapProvider is
       per-ruleset), not a document-wide setting, so it belongs with the tool that uses it. -->
  <div class="snap-controls">
    <label class="snap-toggle">
      <input type="checkbox" bind:checked={distanceSnapEnabled} />
      距离吸附
    </label>
    <label class="snap-multiplier">
      <span>×</span>
      <input type="number" min="0.1" max="6" step="0.1" value={distanceSpacingMultiplier.toFixed(2)} onchange={handleMultiplierInput} />
    </label>
  </div>
</div>

<style>
  .osu-editor-canvas {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 300px;
  }

  .snap-controls {
    position: absolute;
    top: 8px;
    left: 8px;
    z-index: 4;
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 5px 9px;
    background: rgba(11, 16, 25, 0.72);
    border: 1px solid var(--line-strong);
    border-radius: var(--r1);
    font-size: 0.66rem;
    font-weight: 700;
    color: var(--dim);
    pointer-events: auto;
  }

  .snap-toggle {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    cursor: pointer;
    user-select: none;
  }

  .snap-multiplier {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--faint);
  }

  .snap-multiplier input {
    width: 42px;
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 2px 4px;
    color: var(--text);
    font-size: 0.66rem;
    font-variant-numeric: tabular-nums;
  }
</style>
