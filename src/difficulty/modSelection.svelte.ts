// Shared "selected mods" state for single-player play (docs/SPEC.md §0 selectpage bullet: footer
// = 返回 + mod 选择入口"必须实现" + 开始游玩). This module does NOT invent a new mods concept —
// the acronym vocabulary below is exactly the subset difficulty/osu/classic.ts's resolveMods()
// already implements (see that function's own "A deliberately small subset of the full mod
// matrix (EZ/HR/DT/NC/HT/DC/HD/FL/RX/NF/SO/TD)" comment), which every DifficultyCalculator.calculate
// (beatmap, mods?: string[]) and PerformanceCalculator.calculate's ScoreInput.mods (difficulty/
// types.ts) already accept. What was missing was purely UI-selectable *state* for that concept —
// no screen exposed a control for it before this file + SongSelect.svelte's footer mod panel.
//
// `.svelte.ts` extension / singleton-class-instance shape mirrors audio/previewPlayer.svelte.ts
// (see that file's own doc comment for why: Svelte 5 disallows exporting a reassigned
// module-level `$state` binding, so a class instance with private `#selected` + a public getter/
// methods is the standard way to share rune state across components here).
//
// Consumption status (2026-07-20, be honest about this — do not read more integration into it
// than exists): SongSelect.svelte is currently the only writer (its footer's mod panel) AND the
// only reader (it re-derives displayed star ratings through the selected mods, since
// DifficultyCalculator.calculate already accepts a mods argument — so toggling a mod here has an
// immediate, real, verifiable effect on this screen). Nothing past SongSelect reads it yet:
// App.svelte's handleSongSelected, GameplayScreen.svelte (actual judgement/HP/scroll-speed
// effects) and Results.svelte's toScoreInput()/pp calculation call sites were not touched by this
// change and do not consult this store. Wiring "selected mods actually change live gameplay and
// the saved score's mods" end-to-end is a separate integration task outside this file's scope —
// this store exists so that future work has real shared state to read from, not fabricated inert
// UI.

export interface ModDef {
  acronym: string
  name: string
  description: string
  /** Mods that must be deselected when this one is selected — mirrors resolveMods()'s actual
   *  branching (DT/NC are alternate takes on the same ×1.5 clock-rate change; HT/DC the same
   *  ×0.75; EZ/HR scale CS/AR/OD/HP in opposite directions), not an invented rule. */
  excludes: string[]
}

// Exactly the acronym set difficulty/osu/classic.ts's resolveMods() understands — deliberately
// not a superset invented here (adding an acronym the calculator doesn't branch on would make
// selecting it a genuinely fake no-op, which is the one thing this file is meant to avoid).
export const AVAILABLE_MODS: ModDef[] = [
  { acronym: 'EZ', name: 'Easy', description: '降低 CS / AR / OD / HP', excludes: ['HR'] },
  { acronym: 'HR', name: 'Hard Rock', description: '提高 CS / AR / OD / HP', excludes: ['EZ'] },
  // Pitch honesty (docs/AUDIO.md 决策点 A): DT/HT are officially 变速不变调 (BASS Tempo), but this
  // build has no time-stretch yet, so they currently shift pitch like NC/DC — labelled as such, not
  // passed off as official. NC/DC are 变调 officially too (BASS Frequency), so those match.
  { acronym: 'HT', name: 'Half Time', description: '播放速度 ×0.75（本作暂会降调；官方为变速不变调）', excludes: ['DT', 'NC', 'DC'] },
  { acronym: 'DC', name: 'Daycore', description: '播放速度 ×0.75（降调，与官方一致）', excludes: ['DT', 'NC', 'HT'] },
  { acronym: 'DT', name: 'Double Time', description: '播放速度 ×1.5（本作暂会升调；官方为变速不变调）', excludes: ['HT', 'DC', 'NC'] },
  { acronym: 'NC', name: 'Nightcore', description: '播放速度 ×1.5（升调，与官方一致）', excludes: ['HT', 'DC', 'DT'] },
  { acronym: 'HD', name: 'Hidden', description: '物件提前淡出', excludes: [] },
  { acronym: 'FL', name: 'Flashlight', description: '限制可视范围，随连击缩小', excludes: [] },
  { acronym: 'NF', name: 'No Fail', description: '血量归零也不会失败', excludes: [] },
  { acronym: 'SO', name: 'Spun Out', description: '转盘自动完成', excludes: [] },
  { acronym: 'RX', name: 'Relax', description: '按键判定自动处理', excludes: [] },
  { acronym: 'TD', name: 'Touch Device', description: '按触屏设备规则计分', excludes: [] },
]

class ModSelectionStore {
  #selected = $state<string[]>([])

  /** Read-only view — mutate via toggle()/clear() so every write funnels through the
   *  exclusion rule below. */
  get selected(): string[] { return this.#selected }

  isSelected(acronym: string): boolean { return this.#selected.includes(acronym) }

  toggle(acronym: string): void {
    if (this.#selected.includes(acronym)) {
      this.#selected = this.#selected.filter((m) => m !== acronym)
      return
    }
    const excludes = AVAILABLE_MODS.find((m) => m.acronym === acronym)?.excludes ?? []
    this.#selected = [...this.#selected.filter((m) => !excludes.includes(m)), acronym]
  }

  clear(): void {
    this.#selected = []
  }
}

/** The single shared mod-selection instance for the whole app. */
export const modSelection = new ModSelectionStore()
