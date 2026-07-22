// Stack-based undo/redo over EditorCommand.apply/invert (EditorDocument.ts's shared contract).
// Placement tools should never mutate EditorState fields directly — every change should flow
// through execute() so undo/redo stays authoritative (EditorDocument.ts's own contract note).
//
// Only EditorCommand objects are retained, not full EditorState snapshots: invert() is computed
// once at execute() time (while both `before`/`after` are still at hand) and undo()/redo() replay
// it against whatever the *current* live state is — cheaper than keeping a full state snapshot
// per history entry for a long editing session with many edits.
import type { EditorCommand, EditorState } from './EditorDocument'

interface StackEntry {
  forward: EditorCommand
  inverse: EditorCommand
}

export class EditorHistory {
  private undoStack: StackEntry[] = []
  private redoStack: StackEntry[] = []

  /** Applies `command` to `state`, records it, and clears the redo stack (a fresh edit
   *  invalidates whatever redo history existed). Returns the resulting state. */
  execute(command: EditorCommand, state: EditorState): EditorState {
    const after = command.apply(state)
    const inverse = command.invert(state, after)
    this.undoStack.push({ forward: command, inverse })
    this.redoStack = []
    return after
  }

  /** Applies the most recent command's inverse to `state` (the current live state — callers must
   *  pass whatever EditorState is presently in effect, not a cached copy). Null if nothing to undo. */
  undo(state: EditorState): EditorState | null {
    const entry = this.undoStack.pop()
    if (!entry) return null
    const before = entry.inverse.apply(state)
    this.redoStack.push(entry)
    return before
  }

  /** Re-applies the most recently undone command's forward effect to `state`. Null if nothing to redo. */
  redo(state: EditorState): EditorState | null {
    const entry = this.redoStack.pop()
    if (!entry) return null
    const after = entry.forward.apply(state)
    this.undoStack.push(entry)
    return after
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0
  }

  get undoLabel(): string | null {
    return this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1].forward.label : null
  }

  get redoLabel(): string | null {
    return this.redoStack.length > 0 ? this.redoStack[this.redoStack.length - 1].forward.label : null
  }

  /** Drops all history — call whenever a fresh beatmap is loaded/created into the editor (undoing
   *  past a document swap is undefined; there's nothing sensible to undo into). */
  clear(): void {
    this.undoStack = []
    this.redoStack = []
  }
}
