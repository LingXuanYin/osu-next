<script lang="ts">
  // Beatmap editor shell (SPEC.md phase 8): toolbar (new/open/save, undo/redo), transport
  // (play/pause + seek), and the timeline — everything an editing session needs regardless of
  // which mode's placement tool is active. Object placement itself is delegated to a per-mode
  // component built against the same src/editor/EditorDocument.ts contract this file uses
  // (currently only osu!standard's — see the `.object-layer` section below); other modes fall
  // back to a placeholder until their own placement tool exists.
  //
  // Always starts from a blank in-memory beatmap (src/editor/persistence.ts's
  // createBlankBeatmap()) — there's no "pick a beatmap to edit" entry point yet (SongSelect is
  // play-only). "打开 .osz 谱面" loads an existing set's first difficulty (+ its audio) via the
  // same beatmap/osz.ts loader GameplayScreen/SongSelect already use.
  import { onMount } from 'svelte'
  import type { Beatmap, RulesetId, TimingPoint } from '../beatmap/types'
  import { loadOsz, getArchiveFile } from '../beatmap/osz'
  import { AudioClock } from '../engine/AudioClock'
  import { audioManager } from '../audio/AudioManager'
  import Timeline from '../editor/Timeline.svelte'
  import OsuEditorCanvas from '../editor/osu/OsuEditorCanvas.svelte'
  import TaikoEditorTimeline from '../editor/taiko/TaikoEditorTimeline.svelte'
  import CatchEditorCanvas from '../editor/catch/CatchEditorCanvas.svelte'
  import ManiaEditorCanvas from '../editor/mania/ManiaEditorCanvas.svelte'
  import ObjectPropertiesPanel from '../editor/osu/ObjectPropertiesPanel.svelte'
  import TimingPointsPanel from '../editor/osu/TimingPointsPanel.svelte'
  import { EditorHistory } from '../editor/history'
  import { fromBeatmap } from '../editor/EditorDocument'
  import type { EditorCommand, EditorContext, EditorState } from '../editor/EditorDocument'
  import { EDITOR_COMBO_HEX, comboIndices } from '../editor/composeWindow'
  import { beatSync } from './beatSync.svelte'
  import {
    createEditorContext,
    newEditorState,
    downloadBeatmapFile,
    suggestedFilename,
  } from '../editor/persistence'

  interface Props {
    onBack?: () => void
  }
  let { onBack }: Props = $props()

  let audioContext: AudioContext | null = null
  // $state (not a plain `let`) so `durationMs` below actually recomputes when a track loads/clears
  // — GameplayScreen.svelte doesn't need this because it never reads its clock through $derived.
  let audioClock = $state<AudioClock | null>(null)
  let hasAudio = $state(false)
  // AudioClock is a plain class, so Svelte 5 does NOT proxy it — `$derived(audioClock?.durationMs)`
  // only ever re-ran when the *reference* changed, i.e. never after loadTrack() resolved, which is
  // why the transport used to sit at "0:00.000 / 0:00.000" with a track loaded and the timeline
  // collapsed to its 1s floor. Mirroring the value into real state once the decode finishes fixes
  // both.
  let durationMs = $state(0)

  let editorState = $state<EditorState | null>(null)
  // Retained (not just passed through once to fromBeatmap/newEditorState) because the active
  // placement tool needs it too — nextObjectId() must keep counting from wherever the currently
  // loaded document left off, not restart, and it shares the same `clock` reference `audioClock`
  // wraps so click-time timestamps line up with the transport/timeline.
  let editorContext = $state<EditorContext | null>(null)
  let currentTimeMs = $state(0)
  let isPlaying = $state(false)

  const history = new EditorHistory()
  let canUndo = $state(false)
  let canRedo = $state(false)
  // EditorHistory is a plain class (not $state), so its undoLabel/redoLabel getters aren't
  // tracked by Svelte's reactivity on their own — mirror them into $state alongside canUndo/
  // canRedo in refreshHistoryFlags() so the toolbar tooltips actually stay live.
  let undoLabel = $state<string | null>(null)
  let redoLabel = $state<string | null>(null)

  let openInput = $state<HTMLInputElement | undefined>(undefined)
  let importError = $state<string | null>(null)
  let importing = $state(false)
  /** Blob URL of the loaded set's background art, used (blurred + dimmed) as the screen backdrop
   *  so the editor has actual depth instead of a flat black sheet. */
  let backgroundUrl = $state<string | null>(null)

  // Which mode "新建空谱面" creates — only osu!/taiko currently have a placement tool wired in
  // (see the .object-layer branch below), but the selector still offers all four so opening the
  // resulting blank beatmap's mode is a deliberate choice, not silently locked to osu!.
  const NEW_MAP_MODE_LABEL: Record<RulesetId, string> = { osu: 'osu!', taiko: 'taiko', catch: 'catch', mania: 'mania' }
  let newMapMode = $state<RulesetId>('osu')

  onMount(() => {
    startBlank()
    uiRaf = requestAnimationFrame(uiFrame)
    return () => {
      cancelAnimationFrame(uiRaf)
      teardownAudio()
      setBackground(null)
    }
  })

  function refreshHistoryFlags(): void {
    canUndo = history.canUndo
    canRedo = history.canRedo
    undoLabel = history.undoLabel
    redoLabel = history.redoLabel
  }

  /** A real AudioClock is created even for a track-less blank beatmap, rather than a separate
   *  "no clock" code path — the transport/timeline code never has to special-case a null clock,
   *  it just never has a track loaded (hasAudio stays false, play() is never called). */
  function freshAudioClock(): AudioClock {
    teardownAudio()
    // 全 app 唯一的共享 AudioContext（src/audio/AudioManager.ts）。此前这里是 `new AudioContext()`，
    // 每开一个文档就多一个 —— 浏览器对同时存活的 context 数量有硬上限。试听走 musicGain 总线，
    // 因此编辑器里的播放同样受设置页的「音乐 / 总音量」控制。
    audioContext = audioManager.context
    void audioManager.resume()
    audioClock = new AudioClock(audioContext, { destination: audioManager.musicGain })
    durationMs = 0
    return audioClock
  }

  function teardownAudio(): void {
    isPlaying = false
    // 只 dispose 时钟（停播 + 从总线上摘掉自己的 gain），**不关闭 context** ——
    // 它是共享的，关掉会把点唱机、游玩音效一起打死，且 closed 的 context 无法恢复。
    audioClock?.dispose()
    audioClock = null
    audioContext = null
    durationMs = 0
  }

  const IMAGE_MIME: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  }

  function setBackground(bytes: Uint8Array | null, filename = ''): void {
    if (backgroundUrl) URL.revokeObjectURL(backgroundUrl)
    if (!bytes) {
      backgroundUrl = null
      return
    }
    const ext = filename.split('.').pop()?.toLowerCase() ?? ''
    const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: IMAGE_MIME[ext] ?? 'image/jpeg' })
    backgroundUrl = URL.createObjectURL(blob)
  }

  function startBlank(): void {
    const clock = freshAudioClock()
    editorContext = createEditorContext(clock)
    editorState = newEditorState(editorContext, newMapMode)
    hasAudio = false
    currentTimeMs = 0
    setBackground(null)
    history.clear()
    refreshHistoryFlags()
  }

  async function handleOpenOsz(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return

    importing = true
    importError = null
    try {
      const bytes = await file.arrayBuffer()
      const archive = await loadOsz(bytes)
      const beatmap = archive.difficulties.values().next().value as Beatmap | undefined
      if (!beatmap) throw new Error('压缩包内没有可解析的 .osu 难度')

      const clock = freshAudioClock()
      editorContext = createEditorContext(clock)
      editorState = fromBeatmap(beatmap, editorContext)
      currentTimeMs = 0
      history.clear()
      refreshHistoryFlags()

      if (beatmap.backgroundFile) {
        setBackground(getArchiveFile(archive, beatmap.backgroundFile) ?? null, beatmap.backgroundFile)
      } else {
        setBackground(null)
      }

      const audioBytes = getArchiveFile(archive, beatmap.general.audioFilename)
      if (audioBytes) {
        // .slice() copies into a fresh, exact-length ArrayBuffer — decodeAudioData is free to
        // detach/consume it (matches the same pattern GameplayScreen.svelte uses).
        await clock.loadTrack(audioBytes.slice().buffer as ArrayBuffer)
        hasAudio = true
        durationMs = clock.durationMs
      } else {
        hasAudio = false
      }
    } catch (err) {
      importError = err instanceof Error ? err.message : String(err)
    } finally {
      importing = false
    }
  }

  function handleSave(): void {
    if (!editorState) return
    downloadBeatmapFile(editorState)
  }

  function togglePlay(): void {
    if (!audioClock || !hasAudio) return
    if (isPlaying) {
      audioClock.pause()
      isPlaying = false
    } else {
      audioClock.play(currentTimeMs)
      isPlaying = true
    }
  }

  /** AudioClock exposes play()/pause() but no standalone seek — repositioning while paused is
   *  "start playback at the new time, then immediately pause again" (still correctly updates the
   *  clock's internal position); while already playing, it just relocates and keeps going. */
  function handleSeek(timeMs: number): void {
    currentTimeMs = timeMs
    if (!audioClock || !hasAudio) return
    audioClock.play(timeMs)
    if (!isPlaying) audioClock.pause()
  }

  /** The sole entry point placement tools use to mutate the document — routes every change
   *  through EditorHistory so undo/redo stays authoritative (EditorDocument.ts's contract note). */
  function handleDispatch(command: EditorCommand): void {
    if (!editorState) return
    editorState = history.execute(command, editorState)
    refreshHistoryFlags()
  }

  function handleUndo(): void {
    if (!editorState) return
    const restored = history.undo(editorState)
    if (restored) {
      editorState = restored
      refreshHistoryFlags()
    }
  }

  function handleRedo(): void {
    if (!editorState) return
    const restored = history.redo(editorState)
    if (restored) {
      editorState = restored
      refreshHistoryFlags()
    }
  }

  function formatTime(ms: number): string {
    const totalMs = Math.max(0, Math.round(ms))
    const minutes = Math.floor(totalMs / 60_000)
    const seconds = Math.floor((totalMs % 60_000) / 1000)
    const millis = totalMs % 1000
    return `${minutes}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`
  }

  const saveFilename = $derived(editorState ? suggestedFilename(editorState.beatmap) : '')

  // The hit-objects timeline needs a span even with no audio decoded (a blank beatmap has no
  // duration at all) — falling back to "past the last object, at least half a minute" keeps the
  // beat grid at a sane density instead of collapsing onto a 1-second span.
  const timelineSpanMs = $derived.by(() => {
    if (durationMs > 0) return durationMs
    const last = editorState?.objects.at(-1)?.object.time ?? 0
    return Math.max(30_000, last + 8000)
  })

  // --- beat-driven life ------------------------------------------------------------------------
  // ui/beatSync.svelte.ts derives its phase from the song-select jukebox, which is silent while the
  // editor owns playback — so the editor computes its own pulse from the document's timing points
  // against its own AudioClock, and falls back to beatSync (jukebox still playing) and then to a
  // slow resting breath, so the screen is never completely dead.
  let pulse = $state(0)
  let uiRaf = 0
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

  function activeUninherited(points: TimingPoint[], timeMs: number): TimingPoint | null {
    let found: TimingPoint | null = null
    for (const p of points) {
      if (!p.uninherited) continue
      if (p.time > timeMs) break
      found = p
    }
    return found ?? points.find((p) => p.uninherited) ?? null
  }

  function kiaiAt(points: TimingPoint[], timeMs: number): boolean {
    let active = false
    for (const p of points) {
      if (p.time > timeMs) break
      active = p.kiai
    }
    return active
  }

  const activeTiming = $derived(editorState ? activeUninherited(editorState.timingPoints, currentTimeMs) : null)
  const currentBpm = $derived(activeTiming && activeTiming.beatLength > 0 ? 60_000 / activeTiming.beatLength : 0)
  const kiaiNow = $derived(editorState ? kiaiAt(editorState.timingPoints, currentTimeMs) : false)

  function uiFrame(): void {
    if (audioClock && isPlaying) currentTimeMs = audioClock.getCurrentTimeMs()

    if (reduceMotion) {
      pulse = 0
    } else if (isPlaying && activeTiming && activeTiming.beatLength > 0) {
      const beatMs = activeTiming.beatLength
      const phase = ((((currentTimeMs - activeTiming.time) % beatMs) + beatMs) % beatMs) / beatMs
      pulse = Math.exp(-4.2 * phase)
    } else if (beatSync.active) {
      pulse = beatSync.pulse
    } else {
      // Resting breath: never zero, never distracting.
      pulse = 0.1 + 0.1 * Math.sin((performance.now() / 2600) * Math.PI * 2)
    }
    uiRaf = requestAnimationFrame(uiFrame)
  }

  $effect(() => beatSync.attach())

  // Beat-snap divisor control: osu!'s conventional divisor set (matches the choices every mode's
  // own timeline already snaps against — see Timeline.svelte/TaikoEditorTimeline.svelte/
  // CatchEditorCanvas.svelte/ManiaEditorCanvas.svelte's shared `doc.beatDivisor` reads). There's no
  // dedicated EditorCommand for this (it's a session-local view preference, not part of the
  // undo/redo-tracked beatmap edit history — same treatment osu!'s own editors give it), so this
  // writes straight to the real `editorState.beatDivisor` field EditorDocument.ts already defines,
  // rather than inventing a separate, disconnected piece of UI-local state.
  const BEAT_DIVISORS = [1, 2, 3, 4, 6, 8, 12, 16]

  function cycleDivisor(step: 1 | -1): void {
    if (!editorState) return
    const idx = BEAT_DIVISORS.indexOf(editorState.beatDivisor)
    const nextIdx = idx === -1 ? (step > 0 ? 0 : BEAT_DIVISORS.length - 1) : (idx + step + BEAT_DIVISORS.length) % BEAT_DIVISORS.length
    editorState.beatDivisor = BEAT_DIVISORS[nextIdx]
  }

  function handleDivisorWheel(e: WheelEvent): void {
    e.preventDefault()
    cycleDivisor(e.deltaY < 0 ? 1 : -1)
  }

  // --- at-a-glance document stats (fills the inspector when nothing is selected) ----------------
  const stats = $derived.by(() => {
    const objects = editorState?.objects ?? []
    let circles = 0, sliders = 0, spinners = 0, holds = 0
    for (const o of objects) {
      if (o.object.kind === 'circle') circles++
      else if (o.object.kind === 'slider') sliders++
      else if (o.object.kind === 'spinner') spinners++
      else holds++
    }
    return { circles, sliders, spinners, holds, total: objects.length }
  })

  /** Musical position readout — "which measure/beat am I on" is the question an editor is asked
   *  constantly, and nothing on screen answered it before. */
  const barBeat = $derived.by(() => {
    const tp = activeTiming
    if (!tp || tp.beatLength <= 0) return null
    const beats = (currentTimeMs - tp.time) / tp.beatLength
    if (beats < 0) return null
    const meter = Math.max(1, tp.meter)
    return { bar: Math.floor(beats / meter) + 1, beat: Math.floor(beats % meter) + 1, meter }
  })

  // --- combo navigator ---------------------------------------------------------------------
  // The left rail: every combo in the map, with its start time and length. Clicking one seeks
  // there. Real navigation (it drives the same handleSeek the timeline uses), and it gives the
  // Compose view a table of contents instead of leaving the space beside the 4:3 playfield blank.
  const comboGroups = $derived.by(() => {
    const objects = editorState?.objects ?? []
    const indices = comboIndices(objects)
    const groups: Array<{ combo: number; time: number; endTime: number; count: number }> = []
    for (let i = 0; i < objects.length; i++) {
      const last = groups.at(-1)
      if (!last || last.combo !== indices[i]) {
        groups.push({ combo: indices[i], time: objects[i].object.time, endTime: objects[i].object.time, count: 1 })
      } else {
        last.count++
        last.endTime = objects[i].object.time
      }
    }
    return groups
  })

  const activeGroup = $derived.by(() => {
    let idx = -1
    comboGroups.forEach((g, i) => { if (g.time <= currentTimeMs) idx = i })
    return idx
  })

  let comboNavEl = $state<HTMLDivElement | undefined>(undefined)
  $effect(() => {
    const i = activeGroup
    if (!comboNavEl || i < 0) return
    const el = comboNavEl.children[i] as HTMLElement | undefined
    el?.scrollIntoView({ block: 'nearest' })
  })

  function shortTime(ms: number): string {
    const s = Math.max(0, Math.round(ms / 1000))
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  }

  const difficultyMeters = $derived.by(() => {
    const d = editorState?.beatmap.difficulty
    if (!d) return []
    return [
      { key: 'CS', value: d.circleSize },
      { key: 'AR', value: d.approachRate },
      { key: 'OD', value: d.overallDifficulty },
      { key: 'HP', value: d.hpDrainRate },
    ]
  })
</script>

<!--
  Shell layout modelled on osu!lazer's real editor chrome (verified against archived Compose-tab
  screenshots + the official wiki's "Beatmap editor timelines" article — see the task's research
  notes): a persistent top app-bar (file actions + undo/redo, always visible regardless of which
  workflow stage is open) under a row of workflow-stage tabs (Setup/Compose/Design/Timing/Verify —
  this project only ever implements the Compose stage, so the rest sit visibly-but-inertly in that
  strip exactly the way `.placeholder-text` already tells the truth about unimplemented modes
  below); a central canvas + right-hand Object inspector; and, at the bottom, the playback deck
  (transport + the Hit Objects Timeline, which the wiki documents as two separate widgets and which
  stay visually separated inside one dock) above a full-width Timing dock — the timing table has
  nine columns and was unreadably crushed while it lived in the 240px sidebar.
-->
<div class="editor" style="--pulse: {pulse.toFixed(3)}; --kiai: {kiaiNow ? 1 : 0};" class:kiai={kiaiNow}>
  <div class="backdrop" aria-hidden="true">
    {#if backgroundUrl}
      <div class="backdrop-art" style="background-image: url({backgroundUrl})"></div>
    {/if}
    <div class="backdrop-wash"></div>
  </div>

  <header class="app-bar rise-in" style="--i: 0">
    {#if onBack}
      <button class="icon-btn back" onclick={() => onBack?.()}>← 返回主菜单</button>
      <div class="app-bar-divider" aria-hidden="true"></div>
    {/if}

    <div class="tool-group">
      <select class="mode-select" bind:value={newMapMode} aria-label="新建谱面的模式">
        {#each Object.entries(NEW_MAP_MODE_LABEL) as [mode, label] (mode)}
          <option value={mode}>{label}</option>
        {/each}
      </select>
      <button class="icon-btn" onclick={startBlank}>新建空谱面</button>
      <button class="icon-btn with-icon" onclick={() => openInput?.click()} disabled={importing} title="打开 .osz 谱面">
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
        </svg>
        <span>{importing ? '导入中…' : '打开 .osz 谱面'}</span>
      </button>
      <input
        bind:this={openInput}
        class="file-input"
        type="file"
        accept=".osz"
        onchange={handleOpenOsz}
      />
    </div>

    <div class="app-bar-divider" aria-hidden="true"></div>

    <div class="tool-group">
      <button class="icon-btn ghost" onclick={handleUndo} disabled={!canUndo} title={undoLabel ?? ''}>↶ 撤销</button>
      <button class="icon-btn ghost" onclick={handleRedo} disabled={!canRedo} title={redoLabel ?? ''}>↷ 重做</button>
    </div>

    <div class="spacer"></div>

    <button class="save-btn shear" onclick={handleSave} disabled={!editorState} title={saveFilename}>
      <span class="unshear">保存导出 .osu</span>
    </button>
  </header>

  <div class="stage-strip rise-in" style="--i: 1">
    <div class="phase-tabs" role="tablist" aria-label="编辑器工作阶段">
      <span class="phase-tab shear" role="tab" aria-selected="false" aria-disabled="true" title="尚未接入">
        <span class="unshear">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7h9M4 17h9M17 5v4M17 15v4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
            <circle cx="17" cy="9" r="1.8" fill="currentColor" />
            <circle cx="17" cy="19" r="1.8" fill="currentColor" />
          </svg>
          Setup
        </span>
      </span>
      <span class="phase-tab shear active" role="tab" aria-selected="true">
        <span class="unshear">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2" />
            <circle cx="12" cy="12" r="2.3" fill="currentColor" />
          </svg>
          Compose
        </span>
      </span>
      <span class="phase-tab shear" role="tab" aria-selected="false" aria-disabled="true" title="尚未接入">
        <span class="unshear">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="4" y="4" width="11" height="11" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.7" />
            <rect x="9" y="9" width="11" height="11" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.7" />
          </svg>
          Design
        </span>
      </span>
      <span class="phase-tab shear" role="tab" aria-selected="false" aria-disabled="true" title="尚未接入">
        <span class="unshear">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 13l4-6 3 9 3-12 3 9 4-6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          Timing
        </span>
      </span>
      <span class="phase-tab shear" role="tab" aria-selected="false" aria-disabled="true" title="尚未接入">
        <span class="unshear">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 12l5 5L20 6" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          Verify
        </span>
      </span>
    </div>

    {#if editorState}
      <div class="map-ident">
        <div class="map-title">{editorState.beatmap.metadata.title || '未命名谱面'}</div>
        <div class="map-sub">
          <span>{editorState.beatmap.metadata.artist || '未知艺术家'}</span>
          <span class="sep">·</span>
          <span class="version">[{editorState.beatmap.metadata.version || 'Normal'}]</span>
          <span class="sep">·</span>
          <span class="mode-tag shear"><span class="unshear">{NEW_MAP_MODE_LABEL[editorState.beatmap.general.mode]}</span></span>
        </div>
      </div>
    {/if}
  </div>

  {#if importError}<p class="err">{importError}</p>{/if}

  <div class="editing-area">
    {#if editorState}
      <aside class="combo-rail rise-in" style="--i: 2">
        <h2 class="sidebar-heading">段落导航</h2>
        {#if comboGroups.length === 0}
          <div class="rail-empty">
            <svg class="rail-empty-icon" viewBox="0 0 40 40" aria-hidden="true">
              <path d="M12 9h16M9 20h16M6 31h16" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
            </svg>
            <p>尚无物件。在画布上左键点击即可放置。</p>
          </div>
        {:else}
          <div class="combo-list" bind:this={comboNavEl}>
            {#each comboGroups as g, i (i)}
              <button
                class="combo-item"
                class:active={i === activeGroup}
                style="--combo: {EDITOR_COMBO_HEX[g.combo % EDITOR_COMBO_HEX.length]}"
                onclick={() => handleSeek(g.time)}
                title="跳到 {formatTime(g.time)}"
              >
                <span class="combo-bar"></span>
                <span class="combo-index tabular">#{i + 1}</span>
                <span class="combo-time tabular">{shortTime(g.time)}</span>
                <span class="combo-count tabular">{g.count}</span>
              </button>
            {/each}
          </div>
        {/if}
      </aside>
    {/if}

    <div class="stage-frame rise-in" style="--i: 2">
      <div class="object-layer" class:filled={editorState?.beatmap.general.mode !== undefined}>
        {#if editorState && editorContext && editorState.beatmap.general.mode === 'osu'}
          <OsuEditorCanvas {editorState} context={editorContext} dispatch={handleDispatch} {currentTimeMs} />
        {:else if editorState && editorContext && editorState.beatmap.general.mode === 'taiko'}
          <!-- Taiko has no meaningful 2D position (modes/taiko/convert.ts never reads x/y), so its
               placement tool doubles as the timeline itself — the generic bottom Timeline is hidden
               for this mode below rather than rendered redundantly alongside it. -->
          <TaikoEditorTimeline
            {editorState}
            context={editorContext}
            dispatch={handleDispatch}
            {currentTimeMs}
            {durationMs}
            onSeek={handleSeek}
          />
        {:else if editorState && editorContext && editorState.beatmap.general.mode === 'catch'}
          <!-- Catch objects only have a meaningful X + time (modes/catch/convert.ts never reads y),
               so this is a simplified 1D-position+time strip, not a full playfield — same reasoning
               as taiko's, it also replaces the generic bottom Timeline for this mode. -->
          <CatchEditorCanvas
            {editorState}
            context={editorContext}
            dispatch={handleDispatch}
            {currentTimeMs}
            {durationMs}
            onSeek={handleSeek}
          />
        {:else if editorState && editorContext && editorState.beatmap.general.mode === 'mania'}
          <!-- Mania notes only have a meaningful column (x, via modes/mania/columns.ts) + time, so
               this is a standard "piano roll" (N vertical key lanes), also replacing the generic
               bottom Timeline for this mode. -->
          <ManiaEditorCanvas
            {editorState}
            context={editorContext}
            dispatch={handleDispatch}
            {currentTimeMs}
            {durationMs}
            onSeek={handleSeek}
          />
        {:else}
          <!-- Other modes' placement tools don't exist yet — same EditorDocument.ts contract,
               future parallel tasks slot in here the same way the ones above did. -->
          <p class="placeholder-text">
            {editorState ? `${editorState.beatmap.general.mode} 模式的物件摆放工具尚未接入` : '加载中…'}
          </p>
          {#if editorState}
            <p class="dim small">当前谱面：{editorState.beatmap.metadata.title} · {editorState.objects.length} 个物件</p>
          {/if}
        {/if}
      </div>

      {#if editorState}
        <div class="hud hud-tl">
          <span class="hud-chip shear"><span class="unshear">
            {#if barBeat}小节 <b>{barBeat.bar}</b> · 拍 <b>{barBeat.beat}</b>/{barBeat.meter}{:else}COMPOSE{/if}
          </span></span>
        </div>
        <div class="hud hud-tr">
          {#if kiaiNow}
            <span class="hud-chip shear live"><span class="unshear">KIAI</span></span>
          {/if}
          <span class="hud-chip shear ghost"><span class="unshear">{editorState.beatmap.metadata.version || 'Normal'}</span></span>
        </div>
        <div class="hud hud-bl">
          <span class="hud-hint">左键放置 · 拖拽画滑条 · Delete 删除</span>
        </div>
        <div class="hud hud-br">
          <span class="hud-count"><b>{stats.total}</b> 物件</span>
        </div>
      {/if}
    </div>

    {#if editorState && editorContext}
      <aside class="properties-sidebar rise-in" style="--i: 3">
        <!-- Only the Object card scrolls; 谱面概览 is pinned below it and stays reachable no matter
             how tall the selected object's property set gets (a selected slider used to push the
             overview clean off the bottom of the screen, content unreachable). -->
        <section class="sidebar-section object-section">
          <h2 class="sidebar-heading">Object</h2>
          <div class="section-body">
            <ObjectPropertiesPanel {editorState} dispatch={handleDispatch} />
          </div>
        </section>

        <section class="sidebar-section stats-section">
          <h2 class="sidebar-heading">谱面概览</h2>
          <div class="stat-rows">
            <div class="stat-row"><span class="stat-key">圆圈</span><span class="stat-num">{stats.circles}</span></div>
            <div class="stat-row"><span class="stat-key">滑条</span><span class="stat-num">{stats.sliders}</span></div>
            <div class="stat-row"><span class="stat-key">转盘</span><span class="stat-num">{stats.spinners}</span></div>
            <div class="stat-row"><span class="stat-key">时间点</span><span class="stat-num">{editorState.timingPoints.length}</span></div>
          </div>
          <div class="meters">
            {#each difficultyMeters as m (m.key)}
              <div class="meter">
                <span class="meter-key">{m.key}</span>
                <span class="meter-track"><span class="meter-fill" style="width: {Math.min(100, (m.value / 10) * 100)}%"></span></span>
                <span class="meter-val">{m.value.toFixed(1)}</span>
              </div>
            {/each}
          </div>
        </section>
      </aside>
    {/if}
  </div>

  <!-- Playback deck: transport (song player timeline) on the left, the Hit Objects Timeline
       filling the middle, tempo/snap readouts pinned right. Two independent widgets per the wiki,
       docked together so the bottom of the screen reads as one instrument panel. -->
  <div class="deck rise-in" style="--i: 4">
    <div class="transport">
      <button
        class="play-btn"
        class:playing={isPlaying}
        onclick={togglePlay}
        disabled={!hasAudio}
        title={hasAudio ? (isPlaying ? '暂停' : '播放') : '未加载音频'}
      >
        {isPlaying ? '❚❚' : '▶'}
      </button>
      <div class="time-readout">
        <span class="time-now tabular">{formatTime(currentTimeMs)}</span>
        <span class="time-total tabular">/ {formatTime(durationMs)}</span>
        {#if !hasAudio}<span class="no-audio-hint">（新建谱面暂无音频；打开 .osz 谱面包后可试听）</span>{/if}
      </div>
    </div>

    {#if editorState}
      <div class="timeline-slot">
        {#if editorState.beatmap.general.mode === 'osu'}
          <!-- taiko/catch/mania's placement tools each double as their own timeline (see the
               .object-layer branches above) — only osu!standard still needs the generic Hit
               Objects Timeline here. -->
          <Timeline {editorState} {currentTimeMs} durationMs={timelineSpanMs} onSeek={handleSeek} />
        {:else}
          <p class="timeline-note">该模式的时间轴内置于上方的摆放工具中。</p>
        {/if}
      </div>

      <div class="meter-group">
        <div class="readout bpm-readout">
          <span class="readout-key">BPM</span>
          <span class="readout-val tabular">{currentBpm > 0 ? Math.round(currentBpm) : '—'}</span>
        </div>
        <div class="readout">
          <span class="readout-key">拍分度</span>
          <button
            class="divisor-readout"
            type="button"
            title="节拍分度：点击切换，滚轮调整"
            onclick={() => cycleDivisor(1)}
            onwheel={handleDivisorWheel}
          >1/{editorState.beatDivisor}</button>
        </div>
      </div>
    {/if}
  </div>

  {#if editorState && editorContext}
    <!-- TimingPointsPanel is mode-agnostic (operates on editorState.timingPoints, which every
         ruleset shares). It lives in a full-width dock rather than the right sidebar: it's a
         nine-column spreadsheet and 240px crushed every header into unreadable fragments. -->
    <div class="timing-dock rise-in" style="--i: 5">
      <div class="dock-rail">
        <span class="dock-title">TIMING</span>
      </div>
      <div class="dock-body">
        <TimingPointsPanel {editorState} context={editorContext} dispatch={handleDispatch} {currentTimeMs} />
      </div>
    </div>
  {/if}
</div>

<style>
  .editor {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: var(--s4) var(--s5) var(--s4);
    gap: var(--s3);
    isolation: isolate;
  }

  /* ---------- backdrop: the screen used to be a flat black sheet with zero depth ---------- */
  .backdrop {
    position: absolute;
    inset: 0;
    z-index: -1;
    overflow: hidden;
    pointer-events: none;
  }

  .backdrop-art {
    position: absolute;
    inset: -6%;
    background-size: cover;
    background-position: center;
    filter: blur(34px) saturate(1.15) brightness(0.42);
    opacity: 0.55;
    transform: scale(1.06);
    animation: art-in var(--t-slow) var(--ease-out);
  }

  @keyframes art-in {
    from { opacity: 0; transform: scale(1.12); }
  }

  .backdrop-wash {
    position: absolute;
    inset: 0;
    /* Stripes lean at the design system's shear angle — a texture, not a pattern you'd notice
       consciously, but it stops the backdrop from reading as flat paint. */
    background:
      repeating-linear-gradient(96deg, rgba(111, 192, 255, 0.022) 0 1px, transparent 1px 54px),
      radial-gradient(1100px 620px at 18% -12%, rgba(61, 157, 255, 0.16), transparent 62%),
      radial-gradient(900px 560px at 96% 108%, rgba(34, 211, 238, 0.10), transparent 58%),
      radial-gradient(120% 90% at 50% 50%, transparent 45%, rgba(3, 5, 10, 0.55) 100%),
      linear-gradient(180deg, rgba(7, 10, 18, 0.82), rgba(7, 10, 18, 0.94));
  }

  /* ---------- top app-bar: persistent regardless of which phase tab is "open" ---------- */
  .app-bar {
    display: flex;
    align-items: center;
    gap: var(--s2);
    flex-wrap: wrap;
  }

  .app-bar-divider {
    width: 1px;
    align-self: stretch;
    min-height: 20px;
    background: var(--line-strong);
  }

  .spacer { flex: 1; }

  .tool-group {
    display: flex;
    align-items: center;
    gap: var(--s2);
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    gap: var(--s2);
    background: var(--surface-2);
    color: var(--text-soft);
    border: 1px solid var(--line);
    border-radius: var(--r2);
    padding: 8px 13px;
    font-size: 0.8rem;
    font-weight: 600;
    transition: color var(--t-fast) var(--ease-out), background var(--t-fast) var(--ease-out),
                border-color var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out),
                box-shadow var(--t-base) var(--ease-out);
  }

  .icon-btn.with-icon { padding-left: 10px; }

  .icon-btn:hover:not(:disabled) {
    color: var(--text);
    background: var(--surface-3);
    border-color: var(--line-accent);
    transform: translateY(-1px);
    box-shadow: var(--glow-soft);
  }

  .icon-btn:active:not(:disabled) { transform: translateY(0) scale(0.985); }

  .icon-btn:disabled { opacity: 0.4; cursor: default; }

  .icon-btn.ghost { background: transparent; }

  .icon-btn.back { margin-right: 2px; }

  .icon { width: 15px; height: 15px; flex: none; }

  .save-btn {
    border: none;
    padding: 9px 20px;
    background: linear-gradient(115deg, var(--accent-deep), var(--accent));
    color: var(--accent-ink);
    font-size: 0.82rem;
    font-weight: 800;
    letter-spacing: 0.02em;
    box-shadow: var(--glow-soft);
    transition: background var(--t-base) var(--ease-out), box-shadow var(--t-base) var(--ease-out),
                transform var(--t-fast) var(--ease-out);
  }

  .save-btn:hover:not(:disabled) {
    background: linear-gradient(115deg, var(--accent), var(--accent-bright));
    box-shadow: var(--glow);
    transform: translateY(-1px);
  }

  .save-btn:active:not(:disabled) { transform: translateY(0) scale(0.985); }
  .save-btn:disabled { opacity: 0.45; cursor: default; }

  .mode-select {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--r2);
    padding: 8px 10px;
    font-size: 0.8rem;
    font-weight: 600;
    transition: border-color var(--t-fast) var(--ease-out);
  }

  .mode-select:hover { border-color: var(--line-accent); }

  .file-input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  /* ---------- stage strip: phase tabs + which map is open ---------- */
  .stage-strip {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--s5);
  }

  .phase-tabs {
    display: flex;
    align-items: stretch;
    gap: 3px;
  }

  .phase-tab {
    display: flex;
    align-items: center;
    padding: 8px 20px;
    border-radius: var(--r1);
    background: var(--surface-1);
    border: 1px solid var(--line);
    font-size: 0.76rem;
    font-weight: 800;
    letter-spacing: 0.04em;
    color: var(--dim);
    user-select: none;
    transition: background var(--t-base) var(--ease-out), color var(--t-base) var(--ease-out),
                border-color var(--t-base) var(--ease-out), box-shadow var(--t-base) var(--ease-out);
  }

  .phase-tab .unshear {
    display: flex;
    align-items: center;
    gap: 7px;
  }

  .phase-tab[aria-disabled='true'] { opacity: 0.45; cursor: default; }

  .phase-tab.active {
    color: var(--accent-ink);
    background: linear-gradient(115deg, var(--accent-deep), var(--accent-bright));
    border-color: transparent;
    box-shadow: 0 0 calc(12px + var(--pulse) * 20px) rgba(61, 157, 255, calc(0.28 + var(--pulse) * 0.3));
  }

  .map-ident {
    text-align: right;
    min-width: 0;
    overflow: hidden;
  }

  .map-title {
    font-size: 1.42rem;
    font-weight: 800;
    letter-spacing: -0.01em;
    line-height: 1.15;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .map-sub {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    font-size: 0.76rem;
    color: var(--dim);
    white-space: nowrap;
  }

  .map-sub .sep { opacity: 0.5; }
  .map-sub .version { color: var(--cyan); font-weight: 700; }

  /* Mode badge: sheared chip, same identity language as the phase tabs above it. */
  .map-sub .mode-tag {
    display: inline-flex;
    padding: 1px 9px;
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    border: 1px solid var(--line-accent);
    color: var(--accent-bright);
    font-size: 0.68rem;
    font-weight: 800;
    letter-spacing: 0.03em;
  }

  .map-sub .mode-tag .unshear { display: block; }

  .err {
    color: var(--rose);
    margin: 0;
    font-size: 0.85rem;
  }

  /* ---------- central stage + right inspector ---------- */
  .editing-area {
    flex: 1;
    min-height: 200px;
    display: flex;
    gap: var(--s3);
    min-width: 0;
  }

  /* ---------- left rail: combo navigator ---------- */
  .combo-rail {
    flex: none;
    width: 196px;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: linear-gradient(180deg, var(--surface-1), rgba(17, 24, 39, 0.6));
    border: 1px solid var(--line);
    border-radius: var(--r3);
    padding: var(--s4) var(--s3) var(--s3);
    box-shadow: var(--shadow-1);
  }

  /* Centred rather than pinned under the heading: a blank beatmap left a 196x430 void here. */
  .rail-empty {
    margin: auto 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--s3);
    padding-bottom: var(--s5);
    text-align: center;
  }

  .rail-empty p {
    margin: 0;
    font-size: 0.72rem;
    color: var(--faint);
    line-height: 1.6;
  }

  .rail-empty-icon {
    width: 40px;
    height: 40px;
    color: var(--faint);
    opacity: 0.7;
    transform: skewX(var(--shear));
  }

  .combo-list {
    display: flex;
    flex-direction: column;
    gap: 3px;
    overflow-y: auto;
    min-height: 0;
    padding-right: 2px;
    /* Soft cut at the bottom edge so a long combo list reads as "continues below" rather than
       being chopped mid-row. */
    mask-image: linear-gradient(to bottom, #000 92%, transparent 100%);
  }

  .combo-item {
    display: grid;
    grid-template-columns: 4px 30px 1fr auto;
    align-items: center;
    gap: var(--s2);
    padding: 6px 8px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--r1);
    color: var(--dim);
    font-size: 0.7rem;
    text-align: left;
    transition: background var(--t-fast) var(--ease-out), color var(--t-fast) var(--ease-out),
                border-color var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out);
  }

  /* Selection indicator, sheared to match the phase tabs / save button rather than sitting as the
     one perfectly upright pill in a diagonal screen. */
  .combo-bar {
    width: 4px;
    height: 15px;
    border-radius: 1px;
    background: var(--combo);
    opacity: 0.55;
    transform: skewX(var(--shear));
    transition: opacity var(--t-fast) var(--ease-out), height var(--t-fast) var(--ease-out);
  }

  .combo-index { font-weight: 800; }
  .combo-time { color: var(--faint); font-variant-numeric: tabular-nums; }

  .combo-count {
    font-size: 0.64rem;
    color: var(--faint);
    padding: 1px 6px;
    background: var(--surface-2);
    border-radius: var(--r-pill);
  }

  .combo-item:hover {
    background: var(--surface-2);
    color: var(--text-soft);
    transform: translateX(2px);
  }

  .combo-item:hover .combo-bar { opacity: 1; }

  .combo-item.active {
    background: var(--surface-3);
    border-color: rgba(61, 157, 255, calc(0.25 + var(--pulse) * 0.4));
    color: var(--text);
  }

  .combo-item.active .combo-bar {
    opacity: 1;
    height: 21px;
    box-shadow: 0 0 calc(4px + var(--pulse) * 10px) var(--combo);
  }

  .combo-item.active .combo-index { color: var(--accent-bright); }

  .stage-frame {
    position: relative;
    flex: 1;
    min-width: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--r3);
    background:
      radial-gradient(70% 78% at 50% 48%, rgba(61, 157, 255, 0.09), transparent 70%),
      linear-gradient(180deg, rgba(17, 24, 39, 0.55), rgba(7, 10, 18, 0.72));
    overflow: hidden;
    box-shadow: var(--shadow-2),
                inset 0 0 calc(30px + var(--pulse) * 40px) rgba(61, 157, 255, calc(0.03 + var(--pulse) * 0.05 + var(--kiai) * 0.05));
  }

  .object-layer {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--s2);
    text-align: center;
  }

  .placeholder-text { color: var(--dim); margin: 0; }

  .hud {
    position: absolute;
    display: flex;
    gap: var(--s2);
    pointer-events: none;
  }

  .hud-tl { top: 10px; left: 12px; }
  .hud-tr { top: 10px; right: 12px; }
  .hud-bl { bottom: 10px; left: 12px; }
  .hud-br { bottom: 10px; right: 12px; }

  .hud-chip {
    background: rgba(11, 16, 25, 0.72);
    border: 1px solid var(--line-strong);
    padding: 4px 12px;
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.16em;
    color: var(--accent);
  }

  .hud-chip .unshear { display: block; }
  .hud-chip b { color: var(--text); font-size: 0.78rem; font-variant-numeric: tabular-nums; }

  .hud-chip.ghost {
    color: var(--dim);
    letter-spacing: 0.08em;
  }

  .hud-chip.live {
    color: var(--accent-ink);
    background: var(--amber);
    border-color: transparent;
    box-shadow: 0 0 calc(8px + var(--pulse) * 22px) rgba(245, 181, 68, calc(0.3 + var(--pulse) * 0.5));
  }

  .hud-hint,
  .hud-count {
    font-size: 0.68rem;
    color: var(--faint);
    letter-spacing: 0.02em;
  }

  .hud-count b {
    color: var(--text-soft);
    font-size: 0.94rem;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }

  /* ---------- right inspector ---------- */
  .properties-sidebar {
    width: 292px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s3);
    min-height: 0;
    /* Last-resort scroll only: in normal viewports the two cards divide the column exactly and
       this never engages — the Object card's own .section-body absorbs the overflow instead. */
    overflow-y: auto;
    overflow-x: hidden;
  }

  .sidebar-section {
    background: linear-gradient(180deg, var(--surface-1), rgba(17, 24, 39, 0.72));
    border: 1px solid var(--line);
    border-radius: var(--r3);
    padding: var(--s4) var(--s4) var(--s4);
    box-shadow: var(--shadow-1);
  }

  /* Takes the leftover column height (so the empty inspector reads as a centred empty state
     instead of a stub card) and gives it all back when 谱面概览 needs it. */
  .sidebar-section.object-section {
    position: relative;
    flex: 1 1 auto;
    /* Floors the card at the inspector's full natural height (218px of content + heading + padding)
       rather than at an arbitrary stub. The property set is a fixed height for every object kind, so
       this is exact: below ~860px of viewport the card now holds its size and .properties-sidebar's
       last-resort scroll takes over, instead of the card silently swallowing the X/Y fields and the
       hit-sound group. That silent swallow is what made the X/Y inputs read as bare underlines —
       they were clipped to an 8px sliver of their own top border. */
    min-height: 280px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  /* "Continues below" cue, painted over the card rather than masked onto the scroll box — a mask
     on .section-body would fade the scrollbar out too, removing the very affordance it exists to
     advertise. Without it a tall property set ends on a field sliced cleanly in half, which reads
     as a broken layout instead of as scrollable. */
  .object-section::after {
    content: '';
    position: absolute;
    left: 1px;
    right: 1px;
    bottom: 1px;
    height: 32px;
    border-radius: 0 0 var(--r3) var(--r3);
    background: linear-gradient(180deg, rgba(15, 21, 34, 0), rgba(15, 21, 34, 0.94));
    pointer-events: none;
  }

  .section-body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    overflow-x: hidden;
    /* Bleed the scroll gutter into the card padding so the scrollbar rides the card edge rather
       than cutting a channel through the middle of the fields. */
    margin-right: calc(-1 * var(--s2));
    padding-right: var(--s2);
    /* Brighter than the app-wide default: at 292px wide this is the one scrollbar in the editor a
       user actually has to notice. */
    scrollbar-color: rgba(61, 157, 255, 0.55) transparent;
  }

  .sidebar-section.stats-section {
    /* Pinned: natural height, never grows (the old `flex: 1 0 auto` + space-between opened a
       ~90px void between the heading and the counters) and never shrinks. */
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--s3);
  }

  .sidebar-heading {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 0 0 var(--s3);
    font-size: 0.64rem;
    font-weight: 800;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--faint);
  }

  /* Sheared accent tick — the same slant the phase tabs / save button / kind badge carry, applied
     to every panel title so the editor's chrome speaks the site-wide diagonal language. */
  .sidebar-heading::before {
    content: '';
    flex: none;
    width: 3px;
    height: 11px;
    background: var(--accent);
    opacity: 0.8;
    transform: skewX(var(--shear));
  }

  .stat-rows {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--s2);
  }

  .stat-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--s2);
    padding: 6px 10px;
    background: var(--surface-2);
    border-radius: var(--r1);
    border-left: 2px solid var(--line-accent);
  }

  .stat-key { font-size: 0.68rem; color: var(--dim); }

  .stat-num {
    font-size: 1.05rem;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    color: var(--text);
  }

  /* Two columns: the four meters stacked cost ~40px of the sidebar's height, and every pixel the
     overview gives back is a pixel the Object inspector above it doesn't have to scroll. */
  .meters {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 7px var(--s3);
  }

  .meter {
    display: grid;
    grid-template-columns: 22px 1fr 26px;
    align-items: center;
    gap: 6px;
  }

  .meter-key {
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    color: var(--dim);
  }

  .meter-track {
    height: 4px;
    border-radius: var(--r-pill);
    background: var(--surface-3);
    overflow: hidden;
  }

  .meter-fill {
    display: block;
    height: 100%;
    background: linear-gradient(90deg, var(--accent-deep), var(--accent-bright));
    transition: width var(--t-slow) var(--ease-out);
  }

  .meter-val {
    font-size: 0.68rem;
    font-variant-numeric: tabular-nums;
    color: var(--text-soft);
    text-align: right;
  }

  /* ---------- bottom playback deck ---------- */
  .deck {
    display: flex;
    align-items: center;
    gap: var(--s4);
    background: linear-gradient(180deg, var(--surface-1), rgba(11, 16, 25, 0.9));
    border: 1px solid var(--line);
    border-radius: var(--r3);
    padding: var(--s3) var(--s4);
    box-shadow: var(--shadow-2);
  }

  .transport {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--s3);
    min-width: 250px;
  }

  .play-btn {
    flex: none;
    width: 42px;
    height: 42px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    padding: 0;
    font-size: 0.78rem;
    color: var(--accent-ink);
    background: linear-gradient(135deg, var(--accent-bright), var(--accent-deep));
    border: none;
    box-shadow: 0 0 calc(10px + var(--pulse) * 26px) rgba(61, 157, 255, calc(0.25 + var(--pulse) * 0.4));
    transition: transform var(--t-fast) var(--ease-spring), filter var(--t-base) var(--ease-out);
  }

  .play-btn:hover:not(:disabled) { transform: scale(1.07); }
  .play-btn:active:not(:disabled) { transform: scale(0.94); }

  .play-btn:disabled {
    background: var(--surface-3);
    color: var(--faint);
    box-shadow: none;
    cursor: default;
  }

  .play-btn.playing { transform: scale(calc(1 + var(--pulse) * 0.06)); }

  .time-readout {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .time-now {
    font-size: 1.85rem;
    font-weight: 300;
    letter-spacing: -0.02em;
    line-height: 1;
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }

  .time-total {
    font-size: 0.78rem;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }

  .no-audio-hint {
    flex-basis: 100%;
    font-size: 0.64rem;
    color: var(--faint);
    line-height: 1.3;
  }

  .timeline-slot { flex: 1; min-width: 0; }

  .timeline-note {
    margin: 0;
    font-size: 0.74rem;
    color: var(--faint);
    text-align: center;
  }

  .meter-group {
    flex: none;
    display: flex;
    align-items: stretch;
    gap: var(--s2);
    padding-left: var(--s4);
    border-left: 1px solid var(--line);
  }

  .readout {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    min-width: 62px;
  }

  .readout-key {
    font-size: 0.58rem;
    font-weight: 800;
    letter-spacing: 0.14em;
    color: var(--faint);
  }

  .readout-val {
    font-size: 1.35rem;
    font-weight: 700;
    line-height: 1;
    color: var(--accent-bright);
    font-variant-numeric: tabular-nums;
  }

  .bpm-readout .readout-val {
    transform: scale(calc(1 + var(--pulse) * 0.07));
    text-shadow: 0 0 calc(4px + var(--pulse) * 16px) rgba(111, 192, 255, calc(0.15 + var(--pulse) * 0.5));
  }

  .divisor-readout {
    font-variant-numeric: tabular-nums;
    font-size: 1.02rem;
    font-weight: 800;
    line-height: 1;
    padding: 5px 12px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r1);
    color: var(--text);
    background: var(--surface-2);
    transition: border-color var(--t-fast) var(--ease-out), color var(--t-fast) var(--ease-out),
                background var(--t-fast) var(--ease-out), box-shadow var(--t-base) var(--ease-out);
  }

  .divisor-readout:hover,
  .divisor-readout:focus-visible {
    color: var(--accent-ink);
    background: var(--accent);
    border-color: transparent;
    box-shadow: var(--glow-soft);
  }

  /* ---------- bottom timing dock (full width: the 9-column table never fitted the sidebar) --- */
  .timing-dock {
    flex: none;
    display: flex;
    align-items: stretch;
    gap: var(--s3);
    height: 122px;
    background: linear-gradient(180deg, var(--surface-1), rgba(11, 16, 25, 0.9));
    border: 1px solid var(--line);
    border-radius: var(--r3);
    padding: var(--s3) var(--s4);
    box-shadow: var(--shadow-2);
    min-height: 0;
  }

  .dock-rail {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    padding-right: var(--s3);
    border-right: 1px solid var(--line);
  }

  .dock-title {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.28em;
    color: var(--faint);
  }

  .dock-body {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
  }

  .dim { color: var(--dim); }
  .small { font-size: 0.8rem; }

  @media (max-width: 1400px) {
    .properties-sidebar { width: 246px; }
    .combo-rail { width: 168px; }
    .timing-dock { height: 124px; }
  }

  @media (max-width: 1100px) {
    .combo-rail { display: none; }
  }
</style>
