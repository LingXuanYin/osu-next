<script lang="ts">
  // Timing-point list/edit panel (阶段8 编辑器). Every mutation is expressed as a whole-array
  // SetTimingPointsCommand — see timingCommands.ts's header for why TimingPoint (no stable id)
  // is handled that way instead of the per-id approach commands.ts uses for hit objects.
  import type { SampleSetName, TimingPoint } from '../../beatmap/types'
  import type { EditorCommand, EditorContext, EditorState } from '../EditorDocument'
  import { SetTimingPointsCommand, withTimingPointAdded, withTimingPointRemoved, withTimingPointReplaced } from './timingCommands'

  interface Props {
    editorState: EditorState // not `state` — see OsuEditorCanvas.svelte's note on the $state-rune name collision
    context: EditorContext
    dispatch: (command: EditorCommand) => void
    /** Playhead position, used only to light up the timing point currently in force. */
    currentTimeMs?: number
  }
  let { editorState, context, dispatch, currentTimeMs = 0 }: Props = $props()

  const SAMPLE_SETS: SampleSetName[] = ['None', 'Normal', 'Soft', 'Drum']

  function addPoint(uninherited: boolean): void {
    const time = Math.round(context.clock.getCurrentTimeMs())
    const defaultSampleSet = editorState.beatmap.general.sampleSet === 'None' ? 'Normal' : editorState.beatmap.general.sampleSet
    const point: TimingPoint = {
      time, beatLength: uninherited ? 500 : -100, meter: 4, sampleSet: defaultSampleSet, sampleIndex: 0,
      volume: 100, uninherited, kiai: false, omitFirstBarLine: false, sliderVelocityMultiplier: 1,
    }
    dispatch(new SetTimingPointsCommand(editorState.timingPoints, withTimingPointAdded(editorState.timingPoints, point), 'Add timing point'))
  }

  function removePoint(point: TimingPoint): void {
    dispatch(new SetTimingPointsCommand(editorState.timingPoints, withTimingPointRemoved(editorState.timingPoints, point), 'Remove timing point'))
  }

  function patchPoint(point: TimingPoint, patch: Partial<TimingPoint>): void {
    dispatch(new SetTimingPointsCommand(editorState.timingPoints, withTimingPointReplaced(editorState.timingPoints, point, patch), 'Edit timing point'))
  }

  function setTime(point: TimingPoint, value: number): void { patchPoint(point, { time: Math.round(value) }) }
  function setBpm(point: TimingPoint, bpm: number): void { if (bpm > 0) patchPoint(point, { beatLength: 60000 / bpm }) }
  function setSv(point: TimingPoint, sv: number): void { if (sv > 0) patchPoint(point, { beatLength: -100 / sv, sliderVelocityMultiplier: sv }) }
  function setMeter(point: TimingPoint, meter: number): void { patchPoint(point, { meter: Math.round(meter) }) }
  function setSampleSet(point: TimingPoint, sampleSet: SampleSetName): void { patchPoint(point, { sampleSet }) }
  function setSampleIndex(point: TimingPoint, index: number): void { patchPoint(point, { sampleIndex: Math.round(index) }) }
  function setVolume(point: TimingPoint, volume: number): void { patchPoint(point, { volume: Math.round(volume) }) }
  function toggleKiai(point: TimingPoint): void { patchPoint(point, { kiai: !point.kiai }) }
  function toggleUninherited(point: TimingPoint): void {
    const uninherited = !point.uninherited
    patchPoint(point, { uninherited, beatLength: uninherited ? 500 : -100, sliderVelocityMultiplier: 1 })
  }

  function numValue(e: Event): number {
    return Number((e.target as HTMLInputElement).value)
  }

  /** The last point at or before the playhead — highlighted so "which timing is in force right
   *  now" is answerable at a glance while scrubbing. */
  const activeIndex = $derived.by(() => {
    let idx = -1
    editorState.timingPoints.forEach((p, i) => { if (p.time <= currentTimeMs) idx = i })
    return idx
  })
</script>

<!--
  Real <table> (spreadsheet-style rows/columns), matching the actual current official Timing tab's
  layout. It lives in EditorScreen's full-width bottom dock rather than the right sidebar: nine
  columns inside 240px crushed every header into unreadable fragments ("时间 类型 BPM 拍: 采样 ID
  音| K(").

  Colour coding is this project's own choice, not a reproduction of the official wiki's
  green/blue legend: amber = an uninherited/BPM (tempo) point, cyan = an inherited/SV point, which
  keeps the panel inside the app's blue-family design system while still separating the two kinds.
-->
<div class="timing-points-panel">
  <div class="tp-toolbar">
    <button class="tp-add bpm" onclick={() => addPoint(true)}>
      <span class="dot" aria-hidden="true"></span>+ BPM 点（播放头）
    </button>
    <button class="tp-add sv" onclick={() => addPoint(false)}>
      <span class="dot" aria-hidden="true"></span>+ SV 点（播放头）
    </button>
    <span class="tp-count">{editorState.timingPoints.length} 个时间点</span>
  </div>

  {#if editorState.timingPoints.length === 0}
    <p class="dim empty">暂无时间点。</p>
  {:else}
    <div class="tp-table-wrap">
      <table class="tp-table">
        <colgroup>
          <col style="width:120px" /><col style="width:92px" /><col style="width:118px" /><col style="width:74px" />
          <col style="width:120px" /><col style="width:70px" /><col style="width:84px" /><col style="width:62px" /><col style="width:52px" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">时间</th>
            <th scope="col">类型</th>
            <th scope="col">BPM / SV</th>
            <th scope="col">拍号</th>
            <th scope="col">采样组</th>
            <th scope="col">序号</th>
            <th scope="col">音量</th>
            <th scope="col">Kiai</th>
            <th scope="col"><span class="sr-only">操作</span></th>
          </tr>
        </thead>
        <tbody>
          {#each editorState.timingPoints as point, i (point)}
            <tr class="tp-row" class:inherited={!point.uninherited} class:active={i === activeIndex}>
              <td><input class="cell time" type="number" aria-label="时间 (ms)" value={point.time} onchange={(e) => setTime(point, numValue(e))} /></td>
              <td>
                <button class="cell type-toggle shear" onclick={() => toggleUninherited(point)} title="切换 BPM / SV">
                  <span class="unshear">{point.uninherited ? 'BPM' : 'SV'}</span>
                </button>
              </td>
              <td>
                {#if point.uninherited}
                  <input class="cell strong" type="number" step="0.01" aria-label="BPM" value={(60000 / point.beatLength).toFixed(2)} onchange={(e) => setBpm(point, numValue(e))} />
                {:else}
                  <input class="cell strong" type="number" step="0.01" aria-label="SV" value={point.sliderVelocityMultiplier.toFixed(2)} onchange={(e) => setSv(point, numValue(e))} />
                {/if}
              </td>
              <td><input class="cell meter" type="number" aria-label="拍号" value={point.meter} onchange={(e) => setMeter(point, numValue(e))} /></td>
              <td>
                <select class="cell sampleset" aria-label="采样组" value={point.sampleSet} onchange={(e) => setSampleSet(point, (e.target as HTMLSelectElement).value as SampleSetName)}>
                  {#each SAMPLE_SETS as s (s)}<option value={s}>{s}</option>{/each}
                </select>
              </td>
              <td><input class="cell idx" type="number" aria-label="采样序号" value={point.sampleIndex} onchange={(e) => setSampleIndex(point, numValue(e))} /></td>
              <td><input class="cell volume" type="number" aria-label="音量" value={point.volume} onchange={(e) => setVolume(point, numValue(e))} /></td>
              <td class="kiai-cell"><input class="cell kiai" type="checkbox" aria-label="Kiai" checked={point.kiai} onchange={() => toggleKiai(point)} /></td>
              <td class="remove-cell"><button class="cell remove" title="删除" onclick={() => removePoint(point)}>✕</button></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .timing-points-panel {
    --bpm-colour: var(--amber);
    --sv-colour: var(--cyan);
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
    gap: var(--s4);
    font-size: 0.78rem;
  }

  .tp-toolbar {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s2);
    padding-right: var(--s4);
    border-right: 1px solid var(--line);
  }

  /* Tool buttons, not the screen's main action: small radius + outline, no shear. The shear in
     this panel is reserved for .type-toggle, which is an identity marker rather than a verb
     (site-wide button vocabulary: only the forward-moving action per screen gets the slant). */
  .tp-add {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: var(--r2);
    padding: 6px 14px;
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--text-soft);
    white-space: nowrap;
    transition: border-color var(--t-fast) var(--ease-out), background var(--t-fast) var(--ease-out),
                color var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out);
  }

  .tp-add:hover {
    background: var(--surface-3);
    color: var(--text);
    transform: translateX(2px);
  }

  .tp-add.bpm:hover { border-color: color-mix(in srgb, var(--amber) 60%, transparent); }
  .tp-add.sv:hover { border-color: color-mix(in srgb, var(--cyan) 60%, transparent); }

  .tp-add .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex: none;
  }

  .tp-add.bpm .dot { background: var(--bpm-colour); box-shadow: 0 0 8px color-mix(in srgb, var(--amber) 70%, transparent); }
  .tp-add.sv .dot { background: var(--sv-colour); box-shadow: 0 0 8px color-mix(in srgb, var(--cyan) 70%, transparent); }

  .tp-count {
    margin-top: auto;
    font-size: 0.66rem;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }

  .empty {
    opacity: 0.6;
    margin: 4px 0;
    align-self: center;
  }

  .tp-table-wrap {
    flex: 1;
    min-width: 0;
    overflow: auto;
  }

  .tp-table {
    width: 100%;
    min-width: 792px;
    border-collapse: separate;
    border-spacing: 0 4px;
    table-layout: fixed;
  }

  .tp-table thead th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--surface-1);
    text-align: left;
    padding: 0 8px 6px;
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--faint);
    white-space: nowrap;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  .tp-table tbody tr {
    background: var(--surface-2);
    transition: background var(--t-fast) var(--ease-out), box-shadow var(--t-base) var(--ease-out);
  }

  .tp-table tbody tr:hover { background: var(--surface-3); }

  /* Which timing point is in force at the playhead — pulses with the beat via EditorScreen's
     --pulse so scrubbing has a visible anchor here too. */
  .tp-table tbody tr.active {
    background: var(--surface-3);
    box-shadow: inset 0 0 0 1px rgba(61, 157, 255, calc(0.3 + var(--pulse, 0) * 0.4));
  }

  .tp-table tbody td {
    padding: 3px 4px;
    vertical-align: middle;
  }

  .tp-table tbody tr td:first-child {
    border-left: 3px solid var(--bpm-colour);
    border-radius: var(--r1) 0 0 var(--r1);
    padding-left: 6px;
  }

  .tp-table tbody tr.inherited td:first-child { border-left-color: var(--sv-colour); }

  .tp-table tbody tr td:last-child { border-radius: 0 var(--r1) var(--r1) 0; }

  .kiai-cell,
  .remove-cell { text-align: center; }

  .cell {
    min-width: 0;
    width: 100%;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--r1);
    color: var(--text-soft);
    padding: 4px 6px;
    font-size: 0.76rem;
    font-variant-numeric: tabular-nums;
    transition: border-color var(--t-fast) var(--ease-out), background var(--t-fast) var(--ease-out),
                color var(--t-fast) var(--ease-out);
  }

  .cell.strong { color: var(--text); font-weight: 700; }

  input.cell:hover, input.cell:focus, select.cell:hover, select.cell:focus {
    border-color: var(--line-accent);
    background: rgba(7, 10, 18, 0.6);
    color: var(--text);
  }

  select.cell { color: var(--text-soft); }

  .type-toggle {
    width: 100%;
    font-weight: 800;
    font-size: 0.66rem;
    letter-spacing: 0.06em;
    border-radius: var(--r1);
    background: rgba(7, 10, 18, 0.5);
    border: 1px solid var(--line-strong);
    text-align: center;
  }

  .type-toggle .unshear { display: block; }

  .tp-row.inherited .type-toggle {
    color: var(--sv-colour);
    border-color: color-mix(in srgb, var(--cyan) 45%, transparent);
  }

  .tp-row:not(.inherited) .type-toggle {
    color: var(--bpm-colour);
    border-color: color-mix(in srgb, var(--amber) 45%, transparent);
  }

  .type-toggle:hover { background: rgba(61, 157, 255, 0.12); }

  input.kiai {
    width: 15px;
    height: 15px;
    accent-color: var(--amber);
    cursor: pointer;
  }

  .remove {
    color: var(--rose);
    opacity: 0.6;
    background: transparent;
    border: none;
    transition: opacity var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out);
  }

  .remove:hover { opacity: 1; transform: scale(1.15); }
</style>
