// Load-into-editor / new-blank-beatmap / save-out-of-editor helpers around EditorDocument.ts's
// fromBeatmap/toBeatmap. All actual .osu text encode/decode is delegated to beatmap/parser.ts and
// beatmap/serializer.ts — this module only adapts those to the editor's EditorState shape and to
// a browser download (SPEC.md §0: pure static site, no backend to save to).
import type { Beatmap, RulesetId } from '../beatmap/types'
import { parseBeatmap } from '../beatmap/parser'
import { serializeBeatmap } from '../beatmap/serializer'
import type { AudioClock } from '../engine/AudioClock'
import { fromBeatmap, toBeatmap, type EditorContext, type EditorObjectId, type EditorState } from './EditorDocument'

export function createEditorContext(clock: AudioClock): EditorContext {
  let nextId: EditorObjectId = 1
  return {
    clock,
    nextObjectId: () => nextId++,
  }
}

/** A minimal, valid, empty beatmap — starting point for "new beatmap" in the editor. Field values
 *  are conventional osu! stable defaults (CS/AR/OD/HP 5, 1.4x slider multiplier, 120 BPM single
 *  timing point) regardless of mode, not sourced from any specific reference beatmap or tuned
 *  per-mode (e.g. mania's CS->column-count meaning isn't specially accounted for here). */
export function createBlankBeatmap(mode: RulesetId = 'osu'): Beatmap {
  return {
    formatVersion: 14,
    general: {
      audioFilename: '',
      audioLeadIn: 0,
      previewTime: -1,
      countdown: 0,
      sampleSet: 'Normal',
      stackLeniency: 0.7,
      mode,
      letterboxInBreaks: false,
      widescreenStoryboard: false,
    },
    editor: {
      bookmarks: [],
      distanceSpacing: 1,
      beatDivisor: 4,
      gridSize: 32,
      timelineZoom: 1,
    },
    metadata: {
      title: 'New Beatmap',
      titleUnicode: 'New Beatmap',
      artist: 'Unknown Artist',
      artistUnicode: 'Unknown Artist',
      creator: 'osu!web mapper',
      version: 'Normal',
      source: '',
      tags: [],
      beatmapId: 0,
      beatmapSetId: -1,
    },
    difficulty: {
      hpDrainRate: 5,
      circleSize: 4,
      overallDifficulty: 5,
      approachRate: 5,
      sliderMultiplier: 1.4,
      sliderTickRate: 1,
    },
    timingPoints: [
      {
        time: 0,
        beatLength: 500,
        meter: 4,
        sampleSet: 'Normal',
        sampleIndex: 0,
        volume: 100,
        uninherited: true,
        kiai: false,
        omitFirstBarLine: false,
        sliderVelocityMultiplier: 1,
      },
    ],
    hitObjects: [],
    backgroundFile: null,
    breaks: [],
    comboColours: [],
  }
}

export function newEditorState(context: EditorContext, mode: RulesetId = 'osu'): EditorState {
  return fromBeatmap(createBlankBeatmap(mode), context)
}

export function loadEditorStateFromBeatmap(beatmap: Beatmap, context: EditorContext): EditorState {
  return fromBeatmap(beatmap, context)
}

/** Parses raw `.osu` text (e.g. from a standalone .osu file, not necessarily inside a .osz) into
 *  an EditorState. */
export function loadEditorStateFromOsuText(text: string, context: EditorContext): EditorState {
  return fromBeatmap(parseBeatmap(text), context)
}

export function exportBeatmapText(state: EditorState): string {
  return serializeBeatmap(toBeatmap(state))
}

/** osu!-conventional filename: "Artist - Title (Creator) [Version].osu". docs/FORMATS.md doesn't
 *  specify a sanitization rule for illegal filesystem characters, so this strips Windows' reserved
 *  set (the more restrictive of the two mainstream OSes — a safe superset for either). */
export function suggestedFilename(beatmap: Beatmap): string {
  const raw = `${beatmap.metadata.artist} - ${beatmap.metadata.title} (${beatmap.metadata.creator}) [${beatmap.metadata.version}].osu`
  return raw.replace(/[\\/:*?"<>|]/g, '_')
}

/** Triggers a browser download of the editor's current state as a .osu text file — no backend,
 *  just an object URL + a synthetic <a download> click (SPEC.md §0: pure static site). */
export function downloadBeatmapFile(state: EditorState, filename = suggestedFilename(state.beatmap)): void {
  const text = exportBeatmapText(state)
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}
