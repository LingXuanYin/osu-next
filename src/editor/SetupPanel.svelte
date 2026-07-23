<script lang="ts">
  // Setup workflow stage (阶段8 编辑器): the beatmap's own metadata (title/artist/creator/version/
  // source/tags) and difficulty parameters (CS/AR/OD/HP/SliderMultiplier/SliderTickRate) — none of
  // this was editable before (EditorScreen.svelte's Setup tab sat permanently disabled and every
  // one of these fields was only ever read, never written). Ruleset-agnostic (unlike
  // ObjectPropertiesPanel.svelte/TimingPointsPanel.svelte, which live under editor/osu/ — metadata
  // and difficulty parameters aren't osu!-standard-specific), so this lives directly under
  // src/editor/ alongside EditorDocument.ts.
  //
  // Every field commits through SetMetadataCommand/SetDifficultyCommand (setupCommands.ts) so
  // undo/redo (src/editor/history.ts) covers Setup edits exactly like every other panel — matches
  // TimingPointsPanel.svelte's "whole-section snapshot, patch on commit" pattern.
  import type { DifficultySection, MetadataSection } from '../beatmap/types'
  import type { EditorCommand, EditorState } from './EditorDocument'
  import { SetDifficultyCommand, SetMetadataCommand } from './setupCommands'

  interface Props {
    editorState: EditorState
    dispatch: (command: EditorCommand) => void
  }
  let { editorState, dispatch }: Props = $props()

  function patchMetadata(patch: Partial<MetadataSection>, label = '编辑元数据'): void {
    const before = editorState.beatmap.metadata
    dispatch(new SetMetadataCommand(before, { ...before, ...patch }, label))
  }

  function patchDifficulty(patch: Partial<DifficultySection>, label = '编辑难度设置'): void {
    const before = editorState.beatmap.difficulty
    dispatch(new SetDifficultyCommand(before, { ...before, ...patch }, label))
  }

  function textValue(e: Event): string {
    return (e.target as HTMLInputElement).value
  }

  function numValue(e: Event): number {
    return Number((e.target as HTMLInputElement).value)
  }

  function setTitle(e: Event): void { patchMetadata({ title: textValue(e) }, '编辑标题') }
  function setArtist(e: Event): void { patchMetadata({ artist: textValue(e) }, '编辑艺术家') }
  function setCreator(e: Event): void { patchMetadata({ creator: textValue(e) }, '编辑谱师') }
  function setVersion(e: Event): void { patchMetadata({ version: textValue(e) }, '编辑难度名') }
  function setSource(e: Event): void { patchMetadata({ source: textValue(e) }, '编辑来源') }

  /** Tags are stored as a string[] (beatmap/types.ts's MetadataSection) but edited as one
   *  space-separated field, matching the official [Metadata] `Tags` line's own on-disk shape
   *  (space-separated, see docs/FORMATS.md). */
  function tagsText(tags: string[]): string {
    return tags.join(' ')
  }
  function setTags(e: Event): void {
    const tags = textValue(e).split(/\s+/).filter((t) => t.length > 0)
    patchMetadata({ tags }, '编辑标签')
  }

  /** docs/FORMATS.md's documented clamp ranges for each field — mirrored here since the editor
   *  commands themselves don't clamp (SetDifficultyCommand just replaces the section wholesale). */
  const isMania = $derived(editorState.beatmap.general.mode === 'mania')
  const csRange = $derived(isMania ? { min: 1, max: 18, step: 1 } : { min: 0, max: 10, step: 0.1 })

  function clamp(value: number, min: number, max: number): number {
    if (Number.isNaN(value)) return min
    return Math.min(max, Math.max(min, value))
  }

  function setCS(e: Event): void { patchDifficulty({ circleSize: clamp(numValue(e), csRange.min, csRange.max) }, '编辑 CS') }
  function setAR(e: Event): void { patchDifficulty({ approachRate: clamp(numValue(e), 0, 10) }, '编辑 AR') }
  function setOD(e: Event): void { patchDifficulty({ overallDifficulty: clamp(numValue(e), 0, 10) }, '编辑 OD') }
  function setHP(e: Event): void { patchDifficulty({ hpDrainRate: clamp(numValue(e), 0, 10) }, '编辑 HP') }
  function setSliderMultiplier(e: Event): void { patchDifficulty({ sliderMultiplier: clamp(numValue(e), 0.4, 3.6) }, '编辑 Slider Multiplier') }
  function setSliderTickRate(e: Event): void { patchDifficulty({ sliderTickRate: clamp(numValue(e), 0.5, 8) }, '编辑 Slider Tick Rate') }
</script>

<!--
  Two cards side by side: metadata (text) on the left, difficulty parameters (numeric sliders'
  worth of fields, same fields the 谱面概览 meters in EditorScreen.svelte already visualise read-
  only) on the right — mirrors the official Setup screen's Metadata/Difficulty section split
  (osu.Game/Screens/Edit/Setup/{MetadataSection,DifficultySection}.cs) without reproducing its
  layout chrome.
-->
<div class="setup-panel">
  <section class="setup-card">
    <h2 class="card-heading">元数据</h2>
    <div class="field-grid">
      <label class="field">
        <span class="field-label">标题</span>
        <input type="text" value={editorState.beatmap.metadata.title} onchange={setTitle} />
      </label>
      <label class="field">
        <span class="field-label">艺术家</span>
        <input type="text" value={editorState.beatmap.metadata.artist} onchange={setArtist} />
      </label>
      <label class="field">
        <span class="field-label">谱师</span>
        <input type="text" value={editorState.beatmap.metadata.creator} onchange={setCreator} />
      </label>
      <label class="field">
        <span class="field-label">难度名</span>
        <input type="text" value={editorState.beatmap.metadata.version} onchange={setVersion} />
      </label>
      <label class="field wide">
        <span class="field-label">来源</span>
        <input type="text" value={editorState.beatmap.metadata.source} onchange={setSource} />
      </label>
      <label class="field wide">
        <span class="field-label">标签 <em>空格分隔</em></span>
        <input type="text" value={tagsText(editorState.beatmap.metadata.tags)} onchange={setTags} />
      </label>
    </div>
  </section>

  <section class="setup-card">
    <h2 class="card-heading">难度设置</h2>
    <div class="field-grid">
      <label class="field">
        <span class="field-label">CS</span>
        <input type="number" min={csRange.min} max={csRange.max} step={csRange.step} value={editorState.beatmap.difficulty.circleSize} onchange={setCS} />
      </label>
      <label class="field">
        <span class="field-label">AR</span>
        <input type="number" min="0" max="10" step="0.1" value={editorState.beatmap.difficulty.approachRate} onchange={setAR} />
      </label>
      <label class="field">
        <span class="field-label">OD</span>
        <input type="number" min="0" max="10" step="0.1" value={editorState.beatmap.difficulty.overallDifficulty} onchange={setOD} />
      </label>
      <label class="field">
        <span class="field-label">HP</span>
        <input type="number" min="0" max="10" step="0.1" value={editorState.beatmap.difficulty.hpDrainRate} onchange={setHP} />
      </label>
      <label class="field">
        <span class="field-label">Slider Multiplier</span>
        <input type="number" min="0.4" max="3.6" step="0.1" value={editorState.beatmap.difficulty.sliderMultiplier} onchange={setSliderMultiplier} />
      </label>
      <label class="field">
        <span class="field-label">Slider Tick Rate</span>
        <input type="number" min="0.5" max="8" step="0.5" value={editorState.beatmap.difficulty.sliderTickRate} onchange={setSliderTickRate} />
      </label>
    </div>
  </section>
</div>

<style>
  .setup-panel {
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
    gap: var(--s4);
    padding: var(--s2);
    overflow-y: auto;
  }

  .setup-card {
    flex: 1;
    min-width: 0;
    background: linear-gradient(180deg, var(--surface-1), rgba(17, 24, 39, 0.72));
    border: 1px solid var(--line);
    border-radius: var(--r3);
    padding: var(--s4);
    box-shadow: var(--shadow-1);
    align-self: flex-start;
  }

  .card-heading {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 0 0 var(--s4);
    font-size: 0.7rem;
    font-weight: 800;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: var(--faint);
  }

  .card-heading::before {
    content: '';
    flex: none;
    width: 3px;
    height: 12px;
    background: var(--accent);
    opacity: 0.8;
    transform: skewX(var(--shear));
  }

  .field-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--s3) var(--s4);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }

  .field.wide {
    grid-column: 1 / -1;
  }

  .field-label {
    font-size: 0.66rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--faint);
  }

  .field-label em {
    font-style: normal;
    opacity: 0.7;
    letter-spacing: 0.02em;
    text-transform: none;
  }

  .field input {
    min-width: 0;
    width: 100%;
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: var(--r1);
    padding: 8px 10px;
    color: var(--text);
    font-size: 0.88rem;
    font-weight: 600;
    transition: border-color var(--t-fast) var(--ease-out), background var(--t-fast) var(--ease-out),
                box-shadow var(--t-base) var(--ease-out);
  }

  .field input[type='number'] { font-variant-numeric: tabular-nums; }

  .field input:hover { border-color: var(--line-accent); }

  .field input:focus {
    border-color: var(--accent);
    background: var(--surface-3);
    box-shadow: var(--glow-soft);
  }
</style>
