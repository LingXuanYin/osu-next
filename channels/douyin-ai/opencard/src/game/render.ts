/**
 * Canvas 2D 绘制。只用 arc / fillRect / fillText 等基础能力，坐标单位为画布 CSS 像素。
 * 本文件在 opencard/src/game 与 src/game 各有一份，内容必须一致（修改时两边同步）。
 */
import type { Chart } from './chart'
import { notePosition, APPROACH_MS, FADE_OUT_MS, type GameState, type Judgement, type Layout } from './engine'

/** 用到的 2D context 子集；避免依赖 DOM lib 类型 */
export interface Ctx2D {
  fillStyle: unknown
  strokeStyle: unknown
  lineWidth: number
  globalAlpha: number
  font: string
  textAlign: string
  textBaseline: string
  beginPath(): void
  closePath(): void
  arc(x: number, y: number, r: number, start: number, end: number): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  fill(): void
  stroke(): void
  fillRect(x: number, y: number, w: number, h: number): void
  fillText(text: string, x: number, y: number): void
}

export const THEME = {
  bg: '#15121d',
  pink: '#ff66ab',
  cyan: '#36cbe2',
  text: '#f4f6fa',
  miss: '#fe2c55',
  dim: 'rgba(244,246,250,0.45)',
  track: 'rgba(244,246,250,0.12)',
}

export interface HudLabels {
  readyText: string
  goText: string
  judgementLabels: Record<Judgement, string>
}

const POPUP_MS = 420
const FONT = 'sans-serif'

function noteColor(colorIndex: number) {
  return colorIndex === 0 ? THEME.pink : THEME.cyan
}

function judgementColor(j: Judgement) {
  if (j === 'perfect') return THEME.cyan
  if (j === 'great') return THEME.pink
  if (j === 'good') return THEME.text
  return THEME.miss
}

function clamp01(v: number) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function circle(ctx: Ctx2D, x: number, y: number, r: number) {
  ctx.beginPath()
  ctx.arc(x, y, Math.max(0.5, r), 0, Math.PI * 2)
}

function drawBackground(ctx: Ctx2D, layout: Layout, chart: Chart | null, songTimeMs: number) {
  ctx.globalAlpha = 1
  ctx.fillStyle = THEME.bg
  ctx.fillRect(0, 0, layout.width, layout.height)
  if (!chart || songTimeMs < 0) return
  // 每拍一圈脉冲环，粉青按小节交替
  const beatPhase = (songTimeMs - (chart.leadInMs % chart.beatMs)) / chart.beatMs
  const beatIndex = Math.floor(beatPhase)
  const p = beatPhase - beatIndex
  if (p < 0.45) {
    const k = p / 0.45
    const maxR = Math.hypot(layout.width, layout.height) / 2
    const barIndex = Math.floor(songTimeMs / chart.barMs)
    ctx.globalAlpha = 0.16 * (1 - k)
    ctx.strokeStyle = barIndex % 2 === 0 ? THEME.pink : THEME.cyan
    ctx.lineWidth = 6
    circle(ctx, layout.width / 2, layout.height / 2 + 10, maxR * (0.15 + 0.85 * k))
    ctx.stroke()
    ctx.globalAlpha = 1
  }
}

function drawHitCircle(ctx: Ctx2D, x: number, y: number, r: number, color: string, label: string, alpha: number) {
  ctx.globalAlpha = alpha
  ctx.fillStyle = 'rgba(21,18,29,0.9)'
  circle(ctx, x, y, r)
  ctx.fill()
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(3, r * 0.16)
  circle(ctx, x, y, r - ctx.lineWidth / 2)
  ctx.stroke()
  ctx.strokeStyle = THEME.text
  ctx.lineWidth = 2
  circle(ctx, x, y, r * 0.62)
  ctx.stroke()
  ctx.fillStyle = THEME.text
  ctx.font = `bold ${Math.round(r * 0.78)}px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, x, y + 1)
  ctx.globalAlpha = 1
}

function drawHud(ctx: Ctx2D, state: GameState, layout: Layout, songTimeMs: number, accuracyText: string) {
  const chart = state.chart
  // 进度条
  const progress = clamp01(songTimeMs / chart.songLengthMs)
  ctx.globalAlpha = 1
  ctx.fillStyle = THEME.track
  ctx.fillRect(0, 0, layout.width, 3)
  ctx.fillStyle = THEME.pink
  ctx.fillRect(0, 0, layout.width * progress, 3)
  // 分数（左上）、准确率（右上）
  ctx.fillStyle = THEME.text
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.font = `bold 18px ${FONT}`
  ctx.fillText(String(state.score).padStart(7, '0'), 10, 19)
  ctx.textAlign = 'right'
  ctx.font = `bold 14px ${FONT}`
  ctx.fillStyle = THEME.dim
  ctx.fillText(accuracyText, layout.width - 10, 19)
  // 连击（左下）
  if (state.combo > 0) {
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = THEME.text
    ctx.font = `bold 20px ${FONT}`
    ctx.fillText(`${state.combo}x`, 10, layout.height - 8)
  }
}

function drawCountdown(ctx: Ctx2D, chart: Chart, layout: Layout, songTimeMs: number, labels: HudLabels) {
  if (songTimeMs >= chart.leadInMs || songTimeMs < 0) return
  const beat = Math.floor(songTimeMs / chart.beatMs)
  const beatsInLeadIn = Math.round(chart.leadInMs / chart.beatMs)
  const remain = beatsInLeadIn - beat
  let text = labels.readyText
  if (remain <= 1) text = labels.goText
  else if (remain <= 4) text = String(remain - 1)
  const p = (songTimeMs % chart.beatMs) / chart.beatMs
  ctx.globalAlpha = 0.35 + 0.65 * (1 - p)
  ctx.fillStyle = remain <= 1 ? THEME.cyan : THEME.text
  ctx.font = `bold ${remain <= 4 ? 44 : 30}px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, layout.width / 2, layout.height / 2)
  ctx.globalAlpha = 1
}

/** 游戏中的一帧 */
export function drawGame(
  ctx: Ctx2D,
  state: GameState,
  layout: Layout,
  songTimeMs: number,
  labels: HudLabels,
  accuracyText: string,
) {
  const chart = state.chart
  drawBackground(ctx, layout, chart, songTimeMs)
  const notes = chart.notes
  const r = layout.radius
  const start = Math.max(0, state.cursor - 8)
  let end = start
  while (end < notes.length && notes[end].timeMs - songTimeMs <= APPROACH_MS) end += 1

  // 先画晚的再画早的，早的压在上面
  for (let i = end - 1; i >= start; i -= 1) {
    const note = notes[i]
    const ns = state.notes[i]
    const pos = notePosition(note, layout)
    const color = noteColor(note.colorIndex)
    if (ns.judgement === null) {
      const p = clamp01(1 - (note.timeMs - songTimeMs) / APPROACH_MS)
      const fadeIn = clamp01(p / 0.3)
      drawHitCircle(ctx, pos.x, pos.y, r, color, String(note.comboNumber), fadeIn)
      // 外圈收缩
      ctx.globalAlpha = fadeIn
      ctx.strokeStyle = color
      ctx.lineWidth = 3
      circle(ctx, pos.x, pos.y, r * (1 + 2.2 * (1 - p)))
      ctx.stroke()
      ctx.globalAlpha = 1
    } else {
      const since = songTimeMs - ns.judgedAt
      if (since < FADE_OUT_MS) {
        const k = since / FADE_OUT_MS
        if (ns.judgement === 'miss') {
          ctx.globalAlpha = 1 - k
          ctx.strokeStyle = THEME.miss
          ctx.lineWidth = 4
          const d = r * 0.5
          ctx.beginPath()
          ctx.moveTo(pos.x - d, pos.y - d)
          ctx.lineTo(pos.x + d, pos.y + d)
          ctx.moveTo(pos.x + d, pos.y - d)
          ctx.lineTo(pos.x - d, pos.y + d)
          ctx.stroke()
          ctx.globalAlpha = 1
        } else {
          ctx.globalAlpha = 1 - k
          ctx.strokeStyle = judgementColor(ns.judgement)
          ctx.lineWidth = 4
          circle(ctx, pos.x, pos.y, r * (1 + 0.35 * k))
          ctx.stroke()
          ctx.globalAlpha = 1
        }
      }
    }
  }

  // 判定字上飘
  for (let i = start; i < end; i += 1) {
    const ns = state.notes[i]
    if (ns.judgement === null) continue
    const since = songTimeMs - ns.judgedAt
    if (since < 0 || since >= POPUP_MS) continue
    const pos = notePosition(notes[i], layout)
    const k = since / POPUP_MS
    ctx.globalAlpha = 1 - k
    ctx.fillStyle = judgementColor(ns.judgement)
    ctx.font = `bold 15px ${FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(labels.judgementLabels[ns.judgement], pos.x, pos.y - r - 8 - 12 * k)
    ctx.globalAlpha = 1
  }

  drawHud(ctx, state, layout, songTimeMs, accuracyText)
  drawCountdown(ctx, chart, layout, songTimeMs, labels)
}

/** 非游戏态（开始前 / 结算 / 加载）的静态画面：底色 + 一个示意圆圈 */
export function drawIdle(ctx: Ctx2D, layout: Layout, showSample: boolean) {
  drawBackground(ctx, layout, null, -1)
  if (!showSample) return
  const r = layout.radius
  const x = layout.width / 2
  const y = layout.fieldTop + layout.fieldHeight * 0.18
  ctx.globalAlpha = 0.5
  ctx.strokeStyle = THEME.cyan
  ctx.lineWidth = 3
  circle(ctx, x, y, r * 1.9)
  ctx.stroke()
  ctx.globalAlpha = 1
  drawHitCircle(ctx, x, y, r, THEME.pink, '1', 0.9)
}
