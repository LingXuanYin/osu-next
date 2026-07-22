<script lang="ts">
  // Selected-object property sidebar (阶段8 编辑器): time/position/hitSound/curve-type for a single
  // selection, plus a transform block (flip/rotate/scale/reverse — PARITY #17) shown for any
  // non-empty selection regardless of size. The single-object fields and the transform block are
  // independent sections: picking one object still shows both.
  import type { HitObject, SliderCurveType } from '../../beatmap/types'
  import type { EditorCommand, EditorHitObject, EditorState } from '../EditorDocument'
  import { ReplaceObjectsCommand, SetObjectCommand } from './commands'
  import { PLAYFIELD_CENTER, flipObjects, reverseObjects, rotateObjects, scaleObjects, selectionCenter } from './selectionTransforms'

  interface Props {
    editorState: EditorState // not `state` — see OsuEditorCanvas.svelte's note on the $state-rune name collision
    dispatch: (command: EditorCommand) => void
  }
  let { editorState, dispatch }: Props = $props()

  const selected = $derived.by(() => {
    if (editorState.selectedIds.size !== 1) return null
    const id = [...editorState.selectedIds][0]
    return editorState.objects.find((o) => o.id === id) ?? null
  })

  /** Every currently-selected object (any size, including 1) — feeds the transform block, which
   *  operates the same way whether one object or many are selected. */
  const selectedEntries = $derived.by((): EditorHitObject[] => editorState.objects.filter((o) => editorState.selectedIds.has(o.id)))

  function commit(next: HitObject): void {
    if (selected) dispatch(new SetObjectCommand(selected.id, next))
  }

  function numValue(e: Event): number {
    return Number((e.target as HTMLInputElement).value)
  }

  function setTime(e: Event): void { if (selected) commit({ ...selected.object, time: Math.round(numValue(e)) }) }
  function setX(e: Event): void { if (selected) commit({ ...selected.object, x: Math.round(numValue(e)) }) }
  function setY(e: Event): void { if (selected) commit({ ...selected.object, y: Math.round(numValue(e)) }) }

  function toggleHitSound(flag: 'normal' | 'whistle' | 'finish' | 'clap'): void {
    if (!selected) return
    commit({ ...selected.object, hitSound: { ...selected.object.hitSound, [flag]: !selected.object.hitSound[flag] } })
  }

  /** PARITY #18: curve type is per-slider (not per-control-point — v14 .osu only ever carries one
   *  curveType letter per slider, see docs/research/beatmap-format.md §4.1), so this is just a
   *  four-way toggle wired straight to the existing SetObjectCommand. */
  function setCurveType(type: SliderCurveType): void {
    if (!selected || selected.object.kind !== 'slider') return
    commit({ ...selected.object, curveType: type })
  }
  const CURVE_TYPES: Array<{ value: SliderCurveType; label: string }> = [
    { value: 'linear', label: '直线' },
    { value: 'bezier', label: '贝塞尔' },
    { value: 'perfectCircle', label: '正圆' },
    { value: 'centripetalCatmullRom', label: 'Catmull-Rom' },
  ]

  // --- transform block (PARITY #17) -------------------------------------------------------------
  let originMode = $state<'selection' | 'playfield'>('selection')
  let rotateDeg = $state(15)
  let scaleFactor = $state(1.25)

  function currentOrigin() {
    return originMode === 'playfield' ? PLAYFIELD_CENTER : selectionCenter(selectedEntries)
  }

  /** flipObjects/rotateObjects always return a transformed array; scaleObjects returns the *same*
   *  array reference back when its single-slider special case rolls back an out-of-bounds/invalid
   *  scale (OsuSelectionScaleHandler.scaleSlider) — that reference equality is the "don't dispatch
   *  anything" signal. */
  function applyReplace(next: EditorHitObject[], label: string): void {
    if (next === selectedEntries) return
    dispatch(new ReplaceObjectsCommand(next, label))
  }

  function doFlip(axis: 'horizontal' | 'vertical'): void {
    applyReplace(flipObjects(selectedEntries, axis, currentOrigin()), axis === 'horizontal' ? 'Flip horizontally' : 'Flip vertically')
  }
  function doRotate(): void {
    applyReplace(rotateObjects(selectedEntries, rotateDeg, currentOrigin()), 'Rotate selection')
  }
  function doScale(): void {
    applyReplace(scaleObjects(selectedEntries, scaleFactor, currentOrigin()), 'Scale selection')
  }
  function doReverse(): void {
    applyReplace(reverseObjects(selectedEntries, editorState.beatmap), 'Reverse selection')
  }

  /** OsuSelectionHandler.CanReverse: reversing a single circle is a no-op (nothing to mirror), so
   *  the button only lights up for an actual multi-object selection or a slider (whose own path
   *  reverses even alone). */
  const canReverse = $derived(editorState.selectedIds.size > 1 || selectedEntries.some((e) => e.object.kind === 'slider'))

  /** Playfield preview: shows where in the 512x384 field the selected object sits. Cheap, and it
   *  turns the inspector's dead space into something that actually tells you something. */
  const PF_W = 512
  const PF_H = 384
</script>

<!--
  Inspector card modelled on lazer's right-hand Compose toolbox: a coloured kind badge up top
  (sharing this project's editor combo palette so the badge, the timeline markers and the
  playfield circles all speak the same colour language), a mini playfield locator, position fields
  grouped as a 2-column X/Y pair the way a coordinate readout normally reads, hit-sound checkboxes
  reskinned as toggle chips, a curve-type toggle for sliders, and — for any non-empty selection —
  a transform block (flip/rotate/scale/reverse) mirroring lazer's SelectionBox/rotation+scale
  handlers, simplified to number-input-plus-apply-button per those handlers' own documented
  "single atomic operation, built for button clicks" entry point (see selectionTransforms.ts).
-->
<div class="object-properties">
  {#if editorState.selectedIds.size === 0}
    <div class="empty-state">
      <svg class="empty-icon" viewBox="0 0 48 48" aria-hidden="true">
        <circle cx="24" cy="24" r="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="4 5" />
        <circle cx="24" cy="24" r="3.2" fill="currentColor" />
      </svg>
      <p class="dim empty">选中一个或多个物件以编辑其属性。</p>
    </div>
  {:else}
    {#if selected}
      <div class="kind-badge shear" data-kind={selected.object.kind}>
        <span class="unshear">
          <span class="kind-dot" aria-hidden="true"></span>
          {selected.object.kind}
        </span>
      </div>

      <!-- Locator and coordinate readout sit side by side: the 4:3 playfield thumbnail letterboxed
           itself into a full-width box, wasting ~130px of column width on empty margins while the
           fields it describes were pushed a scroll-length below the fold. Paired, they cost 112px
           instead of 224 and the numbers finally sit next to the dot they move. -->
      <div class="locator">
        <svg class="pf-preview" viewBox="0 0 {PF_W} {PF_H}" aria-hidden="true">
          <rect x="1" y="1" width={PF_W - 2} height={PF_H - 2} class="pf-frame" />
          <line x1={PF_W / 2} y1="0" x2={PF_W / 2} y2={PF_H} class="pf-cross" />
          <line x1="0" y1={PF_H / 2} x2={PF_W} y2={PF_H / 2} class="pf-cross" />
          <line x1={selected.object.x} y1="0" x2={selected.object.x} y2={PF_H} class="pf-guide" />
          <line x1="0" y1={selected.object.y} x2={PF_W} y2={selected.object.y} class="pf-guide" />
          <circle cx={selected.object.x} cy={selected.object.y} r="26" class="pf-dot" />
        </svg>

        <div class="coords">
          <label class="field">
            <span class="field-label">时间 <em>ms</em></span>
            <input type="number" value={selected.object.time} onchange={setTime} />
          </label>

          <div class="field-pair">
            <label class="field">
              <span class="field-label">X</span>
              <input type="number" value={selected.object.x} onchange={setX} />
            </label>
            <label class="field">
              <span class="field-label">Y</span>
              <input type="number" value={selected.object.y} onchange={setY} />
            </label>
          </div>
        </div>
      </div>

      <fieldset class="hitsounds">
        <legend>Hit Sound</legend>
        <div class="chip-grid">
          <label class="chip" class:on={selected.object.hitSound.normal}>
            <input type="checkbox" checked={selected.object.hitSound.normal} onchange={() => toggleHitSound('normal')} />
            <svg class="chip-icon" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="5" fill="currentColor" /></svg>
            Normal
          </label>
          <label class="chip" class:on={selected.object.hitSound.whistle}>
            <input type="checkbox" checked={selected.object.hitSound.whistle} onchange={() => toggleHitSound('whistle')} />
            <svg class="chip-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10c3-4 11-4 14 0M5 10c2.4-2.6 7.6-2.6 10 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
            Whistle
          </label>
          <label class="chip" class:on={selected.object.hitSound.finish}>
            <input type="checkbox" checked={selected.object.hitSound.finish} onchange={() => toggleHitSound('finish')} />
            <svg class="chip-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v3M10 14v3M3 10h3M14 10h3M5.5 5.5l2 2M12.5 12.5l2 2M5.5 14.5l2-2M12.5 7.5l2-2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
            Finish
          </label>
          <label class="chip" class:on={selected.object.hitSound.clap}>
            <input type="checkbox" checked={selected.object.hitSound.clap} onchange={() => toggleHitSound('clap')} />
            <svg class="chip-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 8l4 5 8-9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
            Clap
          </label>
        </div>
      </fieldset>

      {#if selected.object.kind === 'slider'}
        <fieldset class="curve-type">
          <legend>曲线类型</legend>
          <div class="curve-buttons">
            {#each CURVE_TYPES as ct (ct.value)}
              <button type="button" class="mini-btn" class:active={selected.object.kind === 'slider' && selected.object.curveType === ct.value} onclick={() => setCurveType(ct.value)}>
                {ct.label}
              </button>
            {/each}
          </div>
          <p class="dim small point-count">控制点：{selected.object.controlPoints.length}</p>
        </fieldset>
      {/if}
    {:else}
      <div class="multi-badge">
        <span class="kind-dot" aria-hidden="true"></span>
        已选中 {editorState.selectedIds.size} 个物件
      </div>
    {/if}

    <fieldset class="transform-block">
      <legend>变换</legend>

      <div class="origin-toggle">
        <label><input type="radio" name="origin" value="selection" bind:group={originMode} /> 选区中心</label>
        <label><input type="radio" name="origin" value="playfield" bind:group={originMode} /> 画面中心</label>
      </div>

      <div class="transform-row">
        <button type="button" class="mini-btn wide" onclick={() => doFlip('horizontal')}>水平翻转</button>
        <button type="button" class="mini-btn wide" onclick={() => doFlip('vertical')}>垂直翻转</button>
      </div>

      <div class="transform-row">
        <label class="field">
          <span class="field-label">旋转 <em>deg</em></span>
          <input type="number" step="1" value={rotateDeg} onchange={(e) => (rotateDeg = numValue(e))} />
        </label>
        <button type="button" class="mini-btn" onclick={doRotate}>应用</button>
      </div>

      <div class="transform-row">
        <label class="field">
          <span class="field-label">缩放 <em>×</em></span>
          <input type="number" step="0.05" min="0.05" value={scaleFactor} onchange={(e) => (scaleFactor = numValue(e))} />
        </label>
        <button type="button" class="mini-btn" onclick={doScale}>应用</button>
      </div>

      <button type="button" class="mini-btn wide" onclick={doReverse} disabled={!canReverse}>反转顺序</button>
    </fieldset>
  {/if}
</div>

<style>
  .object-properties {
    /* Same four-colour editor combo family used by Timeline.svelte and OsuEditorCanvas.svelte —
       blue / cyan / violet / light blue, i.e. inside the app's design system rather than the
       saturated red-yellow-green clash this used to carry. */
    --circle-colour: var(--accent);
    --slider-colour: var(--cyan);
    --spinner-colour: var(--violet);
    --hold-colour: var(--mint);
    display: flex;
    flex-direction: column;
    /* Fills the inspector card's scroll body when the property set is short (so the empty state
       centres instead of clinging to the top), never shrinks when it is tall — the card's own
       overflow handles the rest. */
    flex: 1 0 auto;
    /* s2, not s3: the inspector has to clear 239px of card at a 900px viewport, and every gap here
       is multiplied across the stack. See the .locator note for the rest of that budget. */
    gap: var(--s2);
    font-size: 0.82rem;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    /* auto margins centre it in whatever height the card hands over */
    margin: auto 0;
    gap: var(--s2);
    padding: var(--s4) 0 var(--s2);
    text-align: center;
  }

  .empty-icon {
    width: 40px;
    height: 40px;
    color: var(--faint);
    transform-origin: 50% 50%;
    animation: idle-spin 14s linear infinite;
  }

  @keyframes idle-spin { to { transform: rotate(360deg); } }

  .empty {
    margin: 0;
    font-size: 0.76rem;
    color: var(--faint);
    line-height: 1.5;
  }

  .kind-badge {
    display: inline-flex;
    align-items: center;
    align-self: flex-start;
    padding: 5px 14px;
    border-radius: var(--r1);
    background: var(--surface-3);
    border: 1px solid var(--line-strong);
    font-weight: 800;
    font-size: 0.7rem;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    animation: badge-in var(--t-base) var(--ease-spring);
  }

  @keyframes badge-in {
    from { opacity: 0; transform: skewX(var(--shear)) translateX(-8px); }
  }

  .kind-badge .unshear {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .kind-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--dim);
    flex: none;
  }

  .kind-badge[data-kind='circle'] { border-color: color-mix(in srgb, var(--circle-colour) 55%, transparent); }
  .kind-badge[data-kind='slider'] { border-color: color-mix(in srgb, var(--slider-colour) 55%, transparent); }
  .kind-badge[data-kind='spinner'] { border-color: color-mix(in srgb, var(--spinner-colour) 55%, transparent); }
  .kind-badge[data-kind='maniaHold'] { border-color: color-mix(in srgb, var(--hold-colour) 55%, transparent); }

  .kind-badge[data-kind='circle'] .kind-dot { background: var(--circle-colour); box-shadow: 0 0 9px var(--circle-colour); }
  .kind-badge[data-kind='slider'] .kind-dot { background: var(--slider-colour); box-shadow: 0 0 9px var(--slider-colour); }
  .kind-badge[data-kind='spinner'] .kind-dot { background: var(--spinner-colour); box-shadow: 0 0 9px var(--spinner-colour); }
  .kind-badge[data-kind='maniaHold'] .kind-dot { background: var(--hold-colour); box-shadow: 0 0 9px var(--hold-colour); }

  /* Multi-selection state: same pill language as the single-object kind badge, neutral colour
     since a mixed-kind selection has no one kind colour to speak for it. */
  .multi-badge {
    display: inline-flex;
    align-items: center;
    align-self: flex-start;
    gap: 8px;
    padding: 5px 14px;
    border-radius: var(--r1);
    background: var(--surface-3);
    border: 1px solid var(--line-strong);
    font-weight: 800;
    font-size: 0.7rem;
    color: var(--text-soft);
    animation: badge-in var(--t-base) var(--ease-spring);
  }

  .multi-badge .kind-dot { background: var(--accent); box-shadow: 0 0 9px var(--accent); }

  /* Locator + coordinate readout as one row. Sized so the whole inspector clears the Object card
     without scrolling at a 900px viewport — it used to overflow by 148px, which clipped the X/Y
     inputs down to an 8px sliver of their top border (reading as a bare underline) and pushed the
     hit-sound group off the card entirely. */
  .locator {
    display: grid;
    /* 116px is free height-wise: the 4:3 thumbnail comes out 87px tall, still under the 112px the
       stacked fields need, so the row height is set by the fields either way. */
    grid-template-columns: 116px 1fr;
    gap: var(--s2);
    align-items: center;
  }

  .coords {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    min-width: 0;
  }

  .pf-preview {
    width: 100%;
    aspect-ratio: 4 / 3;
    display: block;
    border-radius: var(--r1);
    background: rgba(7, 10, 18, 0.6);
  }

  /* The viewBox is 512 wide but renders ~104px, so scaled strokes would land at sub-pixel widths
     and disappear. non-scaling-stroke keeps them at real device pixels. */
  .pf-frame,
  .pf-cross,
  .pf-guide,
  .pf-dot { vector-effect: non-scaling-stroke; }

  .pf-frame { fill: none; stroke: var(--line-strong); stroke-width: 1; }
  .pf-cross { stroke: rgba(234, 240, 250, 0.07); stroke-width: 1; }
  .pf-guide { stroke: rgba(61, 157, 255, 0.4); stroke-width: 1; stroke-dasharray: 3 3; }

  .pf-dot {
    fill: color-mix(in srgb, var(--accent) 55%, transparent);
    stroke: var(--accent-bright);
    stroke-width: 1.5;
    transition: cx var(--t-base) var(--ease-out), cy var(--t-base) var(--ease-out);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .field-label {
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--faint);
  }

  .field-label em {
    font-style: normal;
    opacity: 0.7;
    letter-spacing: 0.04em;
  }

  /* Number inputs carry an intrinsic min-content width wider than a 1fr grid track, which used to
     push the X/Y pair (and the whole inspector) past the sidebar's right edge. */
  .field input[type='number'] {
    min-width: 0;
    width: 100%;
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: var(--r1);
    padding: 7px 10px;
    color: var(--text);
    font-size: 0.94rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    transition: border-color var(--t-fast) var(--ease-out), background var(--t-fast) var(--ease-out),
                box-shadow var(--t-base) var(--ease-out);
  }

  .field input[type='number']:hover { border-color: var(--line-accent); }

  .field input[type='number']:focus {
    border-color: var(--accent);
    background: var(--surface-3);
    box-shadow: var(--glow-soft);
  }

  .field-pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--s2);
  }

  /* Borderless group: <fieldset>/<legend> stay for the grouping semantics, but the drawn box cost
     ~20px of chrome for a four-item toggle set and made this the only labelled block in the
     inspector that didn't read like 时间/X/Y. Now the legend styles as a peer of .field-label. */
  fieldset.hitsounds,
  fieldset.curve-type,
  fieldset.transform-block {
    display: flex;
    flex-direction: column;
    gap: var(--s1);
    border: 0;
    padding: 0;
    margin: 0;
    min-width: 0;
  }

  legend {
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--faint);
    padding: 0;
  }

  /* One row of four rather than 2x2: halves the block's height, and four equal tiles read as a
     hit-sound pad instead of a checkbox list. */
  .chip-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
  }

  .chip {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    padding: 6px 3px;
    text-align: center;
    border-radius: var(--r1);
    background: var(--surface-2);
    border: 1px solid transparent;
    font-size: 0.6rem;
    font-weight: 700;
    letter-spacing: 0.01em;
    color: var(--dim);
    cursor: pointer;
    transition: background var(--t-fast) var(--ease-out), color var(--t-fast) var(--ease-out),
                border-color var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out),
                box-shadow var(--t-base) var(--ease-out);
  }

  .chip:hover {
    border-color: var(--line-accent);
    color: var(--text-soft);
    transform: translateY(-1px);
  }

  .chip.on {
    background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 34%, transparent), color-mix(in srgb, var(--accent-deep) 30%, transparent));
    border-color: color-mix(in srgb, var(--accent) 62%, transparent);
    color: var(--text);
    box-shadow: var(--glow-soft);
  }

  .chip-icon {
    width: 15px;
    height: 15px;
    flex: none;
    color: inherit;
  }

  .chip input[type='checkbox'] {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  /* --- curve type (#18) --------------------------------------------------------------------- */
  .curve-buttons {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
  }

  .point-count {
    margin: 0;
  }

  /* --- transform block (#17) ----------------------------------------------------------------- */
  .origin-toggle {
    display: flex;
    gap: var(--s3);
    font-size: 0.68rem;
    color: var(--dim);
  }

  .origin-toggle label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
  }

  .transform-row {
    display: flex;
    align-items: flex-end;
    gap: 6px;
  }

  .transform-row .field {
    flex: 1;
  }

  .mini-btn {
    flex: none;
    background: var(--surface-2);
    color: var(--text-soft);
    border: 1px solid var(--line);
    border-radius: var(--r1);
    padding: 7px 10px;
    font-size: 0.7rem;
    font-weight: 700;
    cursor: pointer;
    transition: color var(--t-fast) var(--ease-out), background var(--t-fast) var(--ease-out),
                border-color var(--t-fast) var(--ease-out);
  }

  .mini-btn.wide { flex: 1; }

  .mini-btn:hover:not(:disabled) {
    color: var(--text);
    background: var(--surface-3);
    border-color: var(--line-accent);
  }

  .mini-btn:disabled { opacity: 0.4; cursor: default; }

  .mini-btn.active {
    background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 34%, transparent), color-mix(in srgb, var(--accent-deep) 30%, transparent));
    border-color: color-mix(in srgb, var(--accent) 62%, transparent);
    color: var(--text);
  }
</style>
