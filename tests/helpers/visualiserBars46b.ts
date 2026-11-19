import type { Page } from '@playwright/test'

// 46b：频谱环从 1000 个 `<rect class="logo-visualiser-bar">` 改成每轮一条 `<path class="logo-visualiser-round">`（5 条，每条 200 根条）。
// 285：频谱环改成一个 `<canvas class="logo-visualiser">`，画布上读不回几何。产品在画布元素上挂读数 `__owVisualiserRound()`：
// 此刻这一轮的路径串 `d`（`createVisualiserRoundPath`，与画布画的 `traceVisualiserRound` 同一几何，单测对拍）、各轮的旋转角、画布半宽（CSS px）。
// 每根条在 `d` 里是 `M 根左 l 根左→根右 l 根右→尖右 l 尖右→尖左 z`，按出现顺序就是索引 i；坐标原点在画布盒心、1 单位 = 1 CSS px（变换之前）。
// 换到屏幕：先转这一轮的角度（与画布里的旋转同一矩阵），再按画布元素此刻的屏幕盒换算——画布与祖先上只有平移与等比缩放（交接、随拍、舞台缩放），
// 所以 屏幕点 = 盒心 + (盒宽 ÷ 排版宽) × 局部点。量的仍是元素真实的屏幕位置与缩放。
//
// 页内函数（`addInitScript` 装，跨导航有效；在第一次 `goto` 之前调 `installVisualiserBarReader`）：
//   window.__owTestVisualiserBars(scope)          → 每根条 { j, i, length }（length = 局部单位条长，|根→尖|）
//   window.__owTestVisualiserBarScreen(scope, j, i) → 那根条的屏幕几何（CSS px）：根部中点、尖端中点、根左、根右、局部到屏幕的线性缩放

export interface VisualiserBarInfo {
  readonly j: number
  readonly i: number
  readonly length: number
}

export interface VisualiserBarScreen {
  readonly root: { x: number; y: number }
  readonly tip: { x: number; y: number }
  readonly rootLeft: { x: number; y: number }
  readonly rootRight: { x: number; y: number }
  readonly ctmScale: number
}

export interface VisualiserBarWindow {
  __owTestVisualiserBars?: (scope: string) => VisualiserBarInfo[]
  __owTestVisualiserBarScreen?: (scope: string, j: number, i: number) => VisualiserBarScreen | null
}

export async function installVisualiserBarReader(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type Pt = { x: number; y: number }
    type Round = { d: string; rounds: number[]; extent: number }
    const w = window as unknown as {
      __owTestVisualiserBars: (scope: string) => { j: number; i: number; length: number }[]
      __owTestVisualiserBarScreen: (scope: string, j: number, i: number) => unknown
    }
    const ring = (scope: string): { el: HTMLElement; round: Round } | null => {
      const el = document.querySelector(scope)?.querySelector('canvas.logo-visualiser') as (HTMLElement & { __owVisualiserRound?: () => Round }) | null
      const round = el?.__owVisualiserRound?.()
      return el && round ? { el, round } : null
    }
    /** 一轮的每根条：四个角（局部坐标）。 */
    const parse = (d: string): { rootLeft: Pt; rootRight: Pt; tipRight: Pt; tipLeft: Pt }[] =>
      d
        .split('M')
        .filter((s) => s.trim() !== '')
        .map((s) => {
          const n = (s.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number)
          const rootLeft = { x: n[0]!, y: n[1]! }
          const rootRight = { x: rootLeft.x + n[2]!, y: rootLeft.y + n[3]! }
          const tipRight = { x: rootRight.x + n[4]!, y: rootRight.y + n[5]! }
          const tipLeft = { x: tipRight.x + n[6]!, y: tipRight.y + n[7]! }
          return { rootLeft, rootRight, tipRight, tipLeft }
        })
    w.__owTestVisualiserBars = (scope) => {
      const r = ring(scope)
      if (!r) return []
      const bars = parse(r.round.d)
      return r.round.rounds.flatMap((_, j) => bars.map((b, i) => ({ j, i, length: Math.hypot(b.tipRight.x - b.rootRight.x, b.tipRight.y - b.rootRight.y) })))
    }
    w.__owTestVisualiserBarScreen = (scope, j, i) => {
      const r = ring(scope)
      const b = r ? parse(r.round.d)[i] : undefined
      const deg = r?.round.rounds[j]
      if (!r || !b || deg === undefined || r.el.offsetWidth === 0) return null
      const rect = r.el.getBoundingClientRect()
      const scale = rect.width / r.el.offsetWidth
      const cx = rect.x + rect.width / 2
      const cy = rect.y + rect.height / 2
      const rad = (deg * Math.PI) / 180
      const cos = Math.cos(rad)
      const sin = Math.sin(rad)
      const at = (q: Pt): Pt => ({ x: cx + scale * (q.x * cos - q.y * sin), y: cy + scale * (q.x * sin + q.y * cos) })
      const mid = (a: Pt, c: Pt): Pt => ({ x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 })
      return {
        root: at(mid(b.rootLeft, b.rootRight)),
        tip: at(mid(b.tipLeft, b.tipRight)),
        rootLeft: at(b.rootLeft),
        rootRight: at(b.rootRight),
        ctmScale: scale,
      }
    }
  })
}
