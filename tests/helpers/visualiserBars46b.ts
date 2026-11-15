import type { Page } from '@playwright/test'

// 46b：频谱环从 1000 个 `<rect class="logo-visualiser-bar">` 改成每轮一条 `<path class="logo-visualiser-round">`（5 条，每条 200 根条）。
// 量条形几何的用例原先读每个 rect 的 `y` / `height` / `width` 再用 `getScreenCTM()` 换到屏幕；这里把同一件事换到路径上：
// 每根条在 `d` 里是 `M 根左 l 根左→根右 l 根右→尖右 l 尖右→尖左 z`（产品 `createVisualiserRoundPath` 的写法），按出现顺序就是索引 i。
// 拆回四个角之后照旧乘路径的 `getScreenCTM()`（含这一轮的 `rotate(72° × j)`），量的仍是浏览器真正画出来的屏幕几何。
//
// 页内函数（`addInitScript` 装，跨导航有效；在第一次 `goto` 之前调 `installVisualiserBarReader`）：
//   window.__owTestVisualiserBars(scope)          → 每根条 { j, i, length }（length = 用户单位条长，|根→尖|）
//   window.__owTestVisualiserBarScreen(scope, j, i) → 那根条的屏幕几何（CSS px）：根部中点、尖端中点、根左、根右、CTM 的线性缩放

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
    const w = window as unknown as {
      __owTestVisualiserBars: (scope: string) => { j: number; i: number; length: number }[]
      __owTestVisualiserBarScreen: (scope: string, j: number, i: number) => unknown
    }
    const rounds = (scope: string): SVGPathElement[] => {
      const root = document.querySelector(scope)
      return root ? (Array.from(root.querySelectorAll('.logo-visualiser-round')) as SVGPathElement[]) : []
    }
    /** 一轮的每根条：四个角（路径局部坐标）。 */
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
    w.__owTestVisualiserBars = (scope) =>
      rounds(scope).flatMap((p, j) =>
        parse(p.getAttribute('d') ?? '').map((b, i) => ({ j, i, length: Math.hypot(b.tipRight.x - b.rootRight.x, b.tipRight.y - b.rootRight.y) })),
      )
    w.__owTestVisualiserBarScreen = (scope, j, i) => {
      const p = rounds(scope)[j]
      const b = p ? parse(p.getAttribute('d') ?? '')[i] : undefined
      const ctm = p?.getScreenCTM()
      if (!p || !b || !ctm) return null
      const at = (q: Pt): Pt => {
        const r = new DOMPoint(q.x, q.y).matrixTransform(ctm)
        return { x: r.x, y: r.y }
      }
      const mid = (a: Pt, c: Pt): Pt => ({ x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 })
      return {
        root: at(mid(b.rootLeft, b.rootRight)),
        tip: at(mid(b.tipLeft, b.tipRight)),
        rootLeft: at(b.rootLeft),
        rootRight: at(b.rootRight),
        ctmScale: Math.hypot(ctm.a, ctm.b),
      }
    }
  })
}
