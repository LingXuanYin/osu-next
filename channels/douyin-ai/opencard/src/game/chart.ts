/**
 * 节拍表 → 谱面。纯函数，无平台依赖。
 * 本文件在 opencard/src/game 与 src/game 各有一份，内容必须一致（修改时两边同步）。
 */

export interface SongSpec {
  id: string
  title: string
  bpm: number
  beatsPerBar: number
  stepsPerBeat: number
  leadInBars: number
  outroBars: number
  offsetMs: number
  scale: number[]
  chordRoots: number[]
  chordMinor: boolean[]
  bars: string[]
  seed: number
}

export interface ChartNote {
  id: number
  /** 圆圈应被点中的歌曲时间（毫秒） */
  timeMs: number
  /** 落点，0..1 归一化到游戏区 */
  x: number
  y: number
  /** 圆圈里显示的序号（每小节从 1 重新数） */
  comboNumber: number
  /** 0 粉 / 1 青，按小节交替 */
  colorIndex: number
  /** 旋律音级 1-8 */
  degree: number
  barIndex: number
  /** 在整首曲子里的八分格序号（含引入小节） */
  globalStep: number
}

export interface Chart {
  notes: ChartNote[]
  stepMs: number
  beatMs: number
  barMs: number
  leadInMs: number
  songLengthMs: number
}

export class ChartError extends Error {}

const MIN_XY = 0.1
const MAX_XY = 0.9
const MIN_GAP = 0.24

/** mulberry32：固定种子的可复现随机数 */
export function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function validateSong(song: SongSpec): void {
  if (!song || typeof song !== 'object') throw new ChartError('曲目数据缺失')
  if (!(song.bpm > 40 && song.bpm < 300)) throw new ChartError(`BPM 不合法：${song.bpm}`)
  if (!(song.beatsPerBar >= 1 && song.stepsPerBeat >= 1)) throw new ChartError('拍号不合法')
  if (!Array.isArray(song.bars) || song.bars.length === 0) throw new ChartError('节拍表为空')
  if (!Array.isArray(song.scale) || song.scale.length < 8) throw new ChartError('音阶不完整')
  if (!Array.isArray(song.chordRoots) || song.chordRoots.length === 0) throw new ChartError('和弦表为空')
  const steps = song.beatsPerBar * song.stepsPerBeat
  song.bars.forEach((bar, i) => {
    if (typeof bar !== 'string' || bar.length !== steps) {
      throw new ChartError(`第 ${i + 1} 小节长度应为 ${steps} 格`)
    }
    if (!/^[.1-8]+$/.test(bar)) throw new ChartError(`第 ${i + 1} 小节含非法字符`)
  })
}

export function timingOf(song: SongSpec) {
  const beatMs = 60000 / song.bpm
  const stepMs = beatMs / song.stepsPerBeat
  const barMs = beatMs * song.beatsPerBar
  const leadInMs = song.offsetMs + song.leadInBars * barMs
  const totalBars = song.leadInBars + song.bars.length + song.outroBars
  const songLengthMs = song.offsetMs + totalBars * barMs
  return { beatMs, stepMs, barMs, leadInMs, songLengthMs }
}

function farEnough(x: number, y: number, recent: ChartNote[]): boolean {
  for (const n of recent) {
    if (Math.hypot(n.x - x, n.y - y) < MIN_GAP) return false
  }
  return true
}

export function buildChart(song: SongSpec): Chart {
  validateSong(song)
  const { beatMs, stepMs, barMs, leadInMs, songLengthMs } = timingOf(song)
  const stepsPerBar = song.beatsPerBar * song.stepsPerBeat
  const rng = createRng(song.seed)
  const notes: ChartNote[] = []
  let angle = -Math.PI / 2
  let prevStep = -1

  song.bars.forEach((bar, barIndex) => {
    let comboNumber = 0
    for (let s = 0; s < stepsPerBar; s += 1) {
      const ch = bar[s]
      if (ch === '.') continue
      comboNumber += 1
      const globalStep = (song.leadInBars + barIndex) * stepsPerBar + s
      let x = 0.5
      let y = 0.5
      const prev = notes[notes.length - 1]
      if (prev) {
        const gapSteps = globalStep - prevStep
        const dist = Math.min(0.42, Math.max(0.26, 0.2 + gapSteps * 0.05))
        const recent = notes.slice(-3)
        let placed = false
        for (let k = 0; k < 12 && !placed; k += 1) {
          const turn = (rng() - 0.5) * 1.6 + (k === 0 ? 0 : k * 0.55)
          const a = angle + turn
          const nx = prev.x + Math.cos(a) * dist
          const ny = prev.y + Math.sin(a) * dist
          if (nx >= MIN_XY && nx <= MAX_XY && ny >= MIN_XY && ny <= MAX_XY && farEnough(nx, ny, recent)) {
            x = nx
            y = ny
            angle = a
            placed = true
          }
        }
        if (!placed) {
          // 兜底：关于中心镜像，保证仍在场内
          x = Math.min(MAX_XY, Math.max(MIN_XY, 1 - prev.x))
          y = Math.min(MAX_XY, Math.max(MIN_XY, 1 - prev.y))
          angle += Math.PI
        }
      }
      notes.push({
        id: notes.length,
        timeMs: leadInMs + (barIndex * stepsPerBar + s) * stepMs,
        x,
        y,
        comboNumber,
        colorIndex: barIndex % 2,
        degree: Number(ch),
        barIndex,
        globalStep,
      })
      prevStep = globalStep
    }
  })

  if (notes.length === 0) throw new ChartError('节拍表里没有音符')
  return { notes, stepMs, beatMs, barMs, leadInMs, songLengthMs }
}
