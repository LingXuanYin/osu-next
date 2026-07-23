// EditorCommand for the Setup workflow stage (beatmap metadata + difficulty parameters). Mirrors
// timingCommands.ts's whole-value before/after snapshot strategy: MetadataSection/DifficultySection
// are plain value objects with no stable per-field identity scheme of their own, and SetupPanel.svelte
// (the sole caller) already has the full before/after section in hand — it renders straight from
// editorState.beatmap.{metadata,difficulty} — so snapshotting the whole section costs it nothing.

import type { DifficultySection, MetadataSection } from '../beatmap/types'
import type { EditorCommand, EditorState } from './EditorDocument'

export class SetMetadataCommand implements EditorCommand {
  readonly label: string
  constructor(private readonly before: MetadataSection, private readonly after: MetadataSection, label = 'Edit metadata') {
    this.label = label
  }

  apply(state: EditorState): EditorState {
    return { ...state, beatmap: { ...state.beatmap, metadata: this.after } }
  }

  invert(): EditorCommand {
    return new SetMetadataCommand(this.after, this.before, this.label)
  }
}

export class SetDifficultyCommand implements EditorCommand {
  readonly label: string
  constructor(private readonly before: DifficultySection, private readonly after: DifficultySection, label = 'Edit difficulty settings') {
    this.label = label
  }

  apply(state: EditorState): EditorState {
    return { ...state, beatmap: { ...state.beatmap, difficulty: this.after } }
  }

  invert(): EditorCommand {
    return new SetDifficultyCommand(this.after, this.before, this.label)
  }
}
