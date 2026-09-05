<script lang="ts">
  // Temporary pipeline-verification harness for the core engine (SPEC.md phase 2).
  // Superseded by the real screens in phase 7 (main menu / song select / results).
  import { onMount } from 'svelte'
  import { loadOsz, getArchiveFile } from '../beatmap/osz'
  import type { BeatmapArchive, Beatmap } from '../beatmap/types'
  import { buildSliderPath } from '../beatmap/sliderPath'
  import { computeStacking } from '../beatmap/stacking'
  import { createPlayfieldApp, PLAYFIELD_WIDTH, PLAYFIELD_HEIGHT, type PlayfieldApp } from '../engine/PixiApp'
  import { AudioClock } from '../engine/AudioClock'
  import { audioManager } from '../audio/AudioManager'
  import { Graphics } from 'pixi.js'

  let archive = $state<BeatmapArchive | null>(null)
  let selectedName = $state<string | null>(null)
  let error = $state<string | null>(null)
  let canvasHost: HTMLDivElement
  let playfield: PlayfieldApp | null = null
  let audioClock: AudioClock | null = null

  // Dev-only tool, no LRU/perf stakes (see design doc) — a plain $state populated by an $effect
  // that awaits the selected difficulty's lazy handle instead of a synchronous $derived, since
  // archive.difficulties now holds cheap DifficultyHandles (meta only) rather than parsed Beatmaps.
  let selectedBeatmap = $state<Beatmap | null>(null)

  $effect(() => {
    const arch = archive
    const name = selectedName
    if (!arch || !name) {
      selectedBeatmap = null
      return
    }
    const handle = arch.difficulties.get(name)
    if (!handle) {
      selectedBeatmap = null
      return
    }
    let cancelled = false
    void handle.load().then((b) => {
      if (!cancelled) selectedBeatmap = b
    }).catch((err) => {
      if (!cancelled) error = String(err)
    })
    return () => { cancelled = true }
  })

  onMount(() => {
    createPlayfieldApp(canvasHost).then((p) => { playfield = p })
    return () => playfield?.destroy()
  })

  async function onFileChosen(e: Event): Promise<void> {
    error = null
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    try {
      const buf = await file.arrayBuffer()
      archive = await loadOsz(buf)
      selectedName = archive.difficulties.keys().next().value ?? null
    } catch (err) {
      error = String(err)
    }
  }

  function renderPreview(beatmap: Beatmap): void {
    if (!playfield) return
    playfield.app.stage.removeChildren()
    const g = new Graphics()

    // Draw playfield bounds for orientation.
    g.rect(0, 0, PLAYFIELD_WIDTH, PLAYFIELD_HEIGHT).stroke({ width: 2, color: 0x444455 })

    const stacked = computeStacking(beatmap)
    for (const { object } of stacked) {
      if (object.kind === 'slider') {
        const path = buildSliderPath(object.curveType, object.controlPoints, object.length)
        g.moveTo(path.points[0].x, path.points[0].y)
        for (const p of path.points.slice(1)) g.lineTo(p.x, p.y)
        g.stroke({ width: 4, color: 0xff66aa, alpha: 0.8 })
      } else if (object.kind === 'circle') {
        g.circle(object.x, object.y, 20).fill({ color: 0x66aaff, alpha: 0.5 }).stroke({ width: 2, color: 0x66aaff })
      }
    }
    playfield.app.stage.addChild(g)
  }

  async function playAudio(): Promise<void> {
    if (!archive || !selectedBeatmap) return
    const audioBytes = getArchiveFile(archive, selectedBeatmap.general.audioFilename)
    if (!audioBytes) { error = `audio file not found in archive: ${selectedBeatmap.general.audioFilename}`; return }
    // 共享 context + 音乐总线（src/audio/AudioManager.ts）—— 这一屏此前也各自 new 一个 context，
    // 每点一次「播放音频」就多一个，且完全不受音量设置管辖。
    const ctx = audioManager.context
    await audioManager.resume()
    audioClock = new AudioClock(ctx, { destination: audioManager.musicGain })
    await audioClock.loadTrack(audioBytes.buffer as ArrayBuffer)
    audioClock.play(selectedBeatmap.general.previewTime > 0 ? selectedBeatmap.general.previewTime : 0)
  }

  $effect(() => {
    if (selectedBeatmap) renderPreview(selectedBeatmap)
  })
</script>

<div class="harness">
  <h1>osu!web — 核心引擎调试台</h1>
  <p class="dim">阶段2验证用临时界面，正式界面见阶段7 UI外壳。选择一个 .osz 谱面文件本地解析并预览。</p>

  <input type="file" accept=".osz" onchange={onFileChosen} />
  {#if error}<p class="err">{error}</p>{/if}

  {#if archive}
    <div class="row">
      <label>
        难度：
        <select bind:value={selectedName}>
          {#each archive.difficulties.keys() as name}
            <option value={name}>{name}</option>
          {/each}
        </select>
      </label>
      <button onclick={playAudio} disabled={!selectedBeatmap}>播放音频（校准 AudioClock）</button>
    </div>

    {#if selectedBeatmap}
      <dl>
        <dt>标题</dt><dd>{selectedBeatmap.metadata.title} ({selectedBeatmap.metadata.artist})</dd>
        <dt>谱面作者</dt><dd>{selectedBeatmap.metadata.creator}</dd>
        <dt>难度版本</dt><dd>{selectedBeatmap.metadata.version}</dd>
        <dt>模式</dt><dd>{selectedBeatmap.general.mode}</dd>
        <dt>物件数</dt><dd>{selectedBeatmap.hitObjects.length}</dd>
        <dt>CS/AR/OD/HP</dt>
        <dd>{selectedBeatmap.difficulty.circleSize} / {selectedBeatmap.difficulty.approachRate} / {selectedBeatmap.difficulty.overallDifficulty} / {selectedBeatmap.difficulty.hpDrainRate}</dd>
      </dl>
    {/if}
  {/if}

  <div class="canvas-host" bind:this={canvasHost}></div>
</div>

<style>
  .harness { padding: 24px; max-width: 900px; margin: 0 auto; }
  .dim { color: var(--dim); }
  .err { color: #ff6666; }
  .row { display: flex; gap: 16px; align-items: center; margin: 12px 0; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; }
  dt { color: var(--dim); }
  .canvas-host { width: 100%; height: 480px; background: var(--panel); border-radius: 8px; margin-top: 16px; overflow: hidden; }
</style>
