/**
 * 判定、连击、计分。纯逻辑，时间一律用「歌曲时间」毫秒。
 * 本文件在 opencard/src/game 与 src/game 各有一份，内容必须一致（修改时两边同步）。
 */
import type { Chart, ChartNote } from './chart'

export type Judgement = 'perfect' | 'great' | 'good' | 'miss'

/** 判定窗口（±毫秒） */
export const HIT_WINDOWS = { perfect: 60, great: 110, good: 160 } as const
export const JUDGEMENT_SCORE: Record<Judgement, number> = { perfect: 300, great: 100, good: 50, miss: 0 }
/** 外圈从出现到收缩到圆圈大小的时间 */
export const APPROACH_MS = 1000
/** 判定后圆圈淡出时间 */
export const FADE_OUT_MS = 240

export interface NoteState {
  judgement: Judgement | null
  /** 判定发生的歌曲时间 */
  judgedAt: number
}

export interface GameState {
  chart: Chart
  notes: NoteState[]
  score: number
  combo: number
  maxCombo: number
  counts: Record<Judgement, number>
  /** 第一个还没判定的音符下标（之前的都判过了） */
  cursor: number
  finished: boolean
}

export interface Layout {
  width: number
  height: number
  radius: number
  fieldLeft: number
  fieldTop: number
  fieldWidth: number
  fieldHeight: number
}

export interface TapResult {
  noteId: number
  judgement: Judgement
  offsetMs: number
}

export function createGame(chart: Chart): GameState {
  return {
    chart,
    notes: chart.notes.map(() => ({ judgement: null, judgedAt: 0 })),
    score: 0,
    combo: 0,
    maxCombo: 0,
    counts: { perfect: 0, great: 0, good: 0, miss: 0 },
    cursor: 0,
    finished: false,
  }
}

/** 画布尺寸 → 游戏区。顶部留 HUD 条，底部留连击行 */
export function computeLayout(width: number, height: number): Layout {
  const radius = Math.max(18, Math.min(width, height) * 0.085)
  const hudTop = 34
  const hudBottom = 24
  const pad = radius + 6
  const fieldLeft = pad
  const fieldTop = hudTop + pad
  const fieldWidth = Math.max(1, width - pad * 2)
  const fieldHeight = Math.max(1, height - fieldTop - pad - hudBottom)
  return { width, height, radius, fieldLeft, fieldTop, fieldWidth, fieldHeight }
}

export function notePosition(note: ChartNote, layout: Layout) {
  return {
    x: layout.fieldLeft + note.x * layout.fieldWidth,
    y: layout.fieldTop + note.y * layout.fieldHeight,
  }
}

/** dt = 点击时间 − 音符时间；太早返回 null（不消耗音符） */
export function judgeOffset(dtMs: number): Judgement | null {
  const a = Math.abs(dtMs)
  if (a <= HIT_WINDOWS.perfect) return 'perfect'
  if (a <= HIT_WINDOWS.great) return 'great'
  if (a <= HIT_WINDOWS.good) return 'good'
  return dtMs > 0 ? 'miss' : null
}

function applyJudgement(state: GameState, index: number, judgement: Judgement, at: number) {
  const ns = state.notes[index]
  ns.judgement = judgement
  ns.judgedAt = at
  state.counts[judgement] += 1
  if (judgement === 'miss') {
    state.combo = 0
  } else {
    const multiplier = 1 + Math.min(state.combo, 50) * 0.02
    state.score += Math.round(JUDGEMENT_SCORE[judgement] * multiplier)
    state.combo += 1
    if (state.combo > state.maxCombo) state.maxCombo = state.combo
  }
  while (state.cursor < state.notes.length && state.notes[state.cursor].judgement !== null) {
    state.cursor += 1
  }
}

/**
 * 推进时间：过了 GOOD 窗口还没点的音符判 MISS；过了曲子结尾标记结束。
 * 返回本次新增的 MISS 数。
 */
export function advance(state: GameState, songTimeMs: number): number {
  let misses = 0
  const notes = state.chart.notes
  for (let i = state.cursor; i < notes.length; i += 1) {
    if (state.notes[i].judgement !== null) continue
    if (songTimeMs - notes[i].timeMs > HIT_WINDOWS.good) {
      applyJudgement(state, i, 'miss', notes[i].timeMs + HIT_WINDOWS.good)
      misses += 1
    } else {
      break
    }
  }
  if (!state.finished && state.cursor >= notes.length && songTimeMs >= state.chart.songLengthMs) {
    state.finished = true
  }
  return misses
}

/**
 * 在画布坐标 (px, py) 点了一下。命中圆圈时按时间差判定；
 * 同时压着多个圆圈时判最早的那个。没点中任何可判定圆圈返回 null。
 */
export function tapAt(state: GameState, px: number, py: number, songTimeMs: number, layout: Layout): TapResult | null {
  advance(state, songTimeMs)
  const notes = state.chart.notes
  const hitRadius = layout.radius * 1.25
  for (let i = state.cursor; i < notes.length; i += 1) {
    const note = notes[i]
    if (note.timeMs - songTimeMs > APPROACH_MS) break
    if (state.notes[i].judgement !== null) continue
    const pos = notePosition(note, layout)
    if (Math.hypot(px - pos.x, py - pos.y) > hitRadius) continue
    const dt = songTimeMs - note.timeMs
    const judgement = judgeOffset(dt)
    if (judgement === null) return null
    applyJudgement(state, i, judgement, songTimeMs)
    return { noteId: note.id, judgement, offsetMs: dt }
  }
  return null
}

export function accuracyOf(state: GameState): number {
  const judged = state.counts.perfect + state.counts.great + state.counts.good + state.counts.miss
  if (judged === 0) return 1
  const earned = state.counts.perfect * 300 + state.counts.great * 100 + state.counts.good * 50
  return earned / (judged * 300)
}

export type Rank = 'S' | 'A' | 'B' | 'C' | 'D'

export function rankOf(accuracy: number, misses: number): Rank {
  if (accuracy >= 0.95 && misses === 0) return 'S'
  if (accuracy >= 0.9) return 'A'
  if (accuracy >= 0.8) return 'B'
  if (accuracy >= 0.7) return 'C'
  return 'D'
}

export interface GameSummary {
  score: number
  accuracy: number
  accuracyText: string
  maxCombo: number
  totalNotes: number
  counts: Record<Judgement, number>
  rank: Rank
}

export function summarize(state: GameState): GameSummary {
  const accuracy = accuracyOf(state)
  return {
    score: state.score,
    accuracy,
    accuracyText: `${(accuracy * 100).toFixed(2)}%`,
    maxCombo: state.maxCombo,
    totalNotes: state.chart.notes.length,
    counts: { ...state.counts },
    rank: rankOf(accuracy, state.counts.miss),
  }
}
