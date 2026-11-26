// 43c：`songSelectLayout.ts` 的闭式与官方两层缩放链逐步复现一致，且与预测表（写于任何 43c 代码之前，
// `.tmp/43c-verify/predictions-v2.md`）的数值一致。
//
// 闭式推导（u = s1·s2）：
//   s1 = min(W/1024, H/768)；内层 ChildSize = (W/s1, H/s1 − 40)；s2 = min((W/s1)/1024, (H/s1 − 40)/768)
//   ⇒ u = s1·s2 = min(W/1024, (H − 40·s1)/768)。
//   bonus = max(0, DrawWidth/DrawHeight − 2)，DrawWidth = W/u、DrawHeight = (H − 40·s1)/u（两层都按 u 还原到 px）。
//   ⇒ bonus·u = max(0, u·W/(H − 40·s1) − 2u)。宽屏下 s2 受高度约束（u = (H − 40·s1)/768）时化为 W/768 − 2u；
//   s2 受宽度约束时 DrawWidth = 1024、DrawHeight ≥ 768 ⇒ 宽高比 ≤ 4/3 < 2 ⇒ bonus = 0，而 W/768 − 2u = W/768 − 2W/1024 < 0
//   也夹到 0。⇒ 两种情形下 bonus·u = max(0, W/768 − 2u) 都精确。下面的扫描就是在验这一步。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  officialChain,
  songSelectMetrics,
  columnsFromMetrics,
  songSelectCssVars,
  LOGO_BALL_UNITS,
  LOGO_FACADE_FROM_BOTTOM_UNITS,
  FOOTER_HEIGHT_UNITS,
  CAROUSEL_GAP_UNITS,
  CAROUSEL_BLEED_TOP_UNITS,
  CAROUSEL_BLEED_BOTTOM_UNITS,
  FILTER_HEIGHT_FROM_SCREEN_TOP_UNITS,
  carouselGeometry,
  carouselScrollTarget,
  carouselPanelXOffset,
  carouselLayout,
  carouselItemBottom,
  layoutPx,
  PANEL_UNITS,
  CAROUSEL_ROW_UNITS,
  type PanelKind,
} from './songSelectLayout.ts'

const close = (actual: number, expected: number, tol: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${what}: ${actual} vs ${expected} (tol ${tol})`)

test('闭式列宽 = 官方两层缩放链逐步复现（扫描 4:3 到 32:9、横纵各种尺寸）', () => {
  let worst = 0
  for (let W = 640; W <= 5120; W += 37) {
    for (let H = 480; H <= 2160; H += 29) {
      const o = officialChain(W, H)
      const m = songSelectMetrics(W, H)
      const c = columnsFromMetrics(m, W)
      worst = Math.max(worst, Math.abs(o.u - m.u), Math.abs(o.left - c.left), Math.abs(o.right - c.right), Math.abs(o.middle - c.middle))
      worst = Math.max(worst, Math.abs(o.bonus * o.u - m.bonusU))
    }
  }
  assert.ok(worst < 1e-9, `最大偏差 ${worst}`)
})

test('预测表 v2 的五个视口：u、三列宽、页脚、logo、页脚槽', () => {
  // [W, H, u, L, M, R, footerTop, logoD, logoCx, logoCy, slot0x, slot1x]
  const rows: Array<[number, number, number, number, number, number, number, number, number, number, number, number]> = [
    [1920, 1080, 1.333008, 933.105, 53.789, 933.105, 1013.35, 230.56, 1818.69, 1032.01, 415.9, 579.86],
    [1440, 900, 1.11084, 720, 0, 720, 844.46, 192.13, 1355.58, 860.01, 346.58, 483.22],
    [1280, 720, 0.888672, 622.07, 35.859, 622.07, 675.57, 153.7, 1212.46, 688.01, 277.27, 386.57],
    [2560, 1080, 1.333008, 999.837, 426.862, 1133.301, 1013.35, 230.56, 2458.69, 1032.01, 415.9, 579.86],
    [1024, 768, 0.947917, 512, 0, 512, 720.6, 163.95, 951.96, 733.88, 295.75, 412.34],
  ]
  for (const [W, H, u, L, M, R, footTop, D, cx, cy, s0, s1] of rows) {
    const m = songSelectMetrics(W, H)
    const c = columnsFromMetrics(m, W)
    const at = `${W}x${H}`
    close(m.u, u, 1e-6, `${at} u`)
    close(c.left, L, 1e-3, `${at} L`)
    close(c.middle, M, 1e-3, `${at} M`)
    close(c.right, R, 1e-3, `${at} R`)
    close(H - m.footerPx, footTop, 0.01, `${at} footer top`)
    close(m.logoDiameterPx, D, 0.01, `${at} logo D`)
    close(W - m.logoCentreFromRightPx, cx, 0.01, `${at} logo cx`)
    close(H - m.logoCentreFromBottomPx, cy, 0.01, `${at} logo cy`)
    close(m.footerSlotX0Px, s0, 0.01, `${at} slot0 x`)
    close(m.footerSlotX0Px + m.footerSlotStepPx, s1, 0.01, `${at} slot1 x`)
  }
})

test('logo 球径代用值：0.4 × 0.94 × 460 单位（贴图边长不在代码里，见常数头注释）', () => {
  close(LOGO_BALL_UNITS, 0.4 * 0.94 * 460, 1e-12, 'LOGO_BALL_UNITS')
})

test('拐点：cap 自 W/H ≈ 1.72797 起生效，bonus 自 W/H ≈ 1.89583 起为正', () => {
  const H = 1000
  // cap 未生效：左 = W/2
  const below = songSelectMetrics(1.72 * H, H)
  assert.ok(columnsFromMetrics(below, 1.72 * H).left === 0.86 * H)
  const above = songSelectMetrics(1.74 * H, H)
  assert.ok(columnsFromMetrics(above, 1.74 * H).left < 0.87 * H)
  assert.equal(songSelectMetrics(1.89 * H, H).bonusU, 0)
  assert.ok(songSelectMetrics(1.9 * H, H).bonusU > 0)
})

test('CSS 变量串：全部是 px 长度，含列宽夹取与页脚 / logo / 槽位', () => {
  const s = songSelectCssVars(songSelectMetrics(1280, 720))
  for (const k of ['--ss-col-left-max', '--ss-col-right-min', '--ss-col-right-max', '--ss-footer-h', '--ss-logo-d', '--ss-slot-x0']) {
    assert.match(s, new RegExp(`${k}: [0-9.]+px`))
  }
  assert.ok(!/NaN|Infinity/.test(s))
})

/** 轮播 visibleHalfHeight 的逐项相加版本（单测的 oracle，产品代码里只有闭式那一份）：右列高 = DrawHeight − 页脚（`SongSelect.cs:188`）；
 *  轮播盒 = 右列再扣上下内边距 `HEIGHT_FROM_SCREEN_TOP + 5` / `5`（`:269-270`）；出血 `BleedTop = HEIGHT_FROM_SCREEN_TOP + 5`、
 *  `BleedBottom = ScreenFooter.HEIGHT + 5`（`:276-277`）；`visibleHalfHeight = (DrawHeight + BleedBottom + BleedTop) / 2`（`Carousel.cs:963`，
 *  这里的 DrawHeight 是轮播盒的高）。单位：选歌页单位。 */
function officialVisibleHalfHeightUnits(drawHeight: number): number {
  const columnH = drawHeight - FOOTER_HEIGHT_UNITS
  const carouselH = columnH - (FILTER_HEIGHT_FROM_SCREEN_TOP_UNITS + CAROUSEL_GAP_UNITS) - CAROUSEL_GAP_UNITS
  const bleedTop = FILTER_HEIGHT_FROM_SCREEN_TOP_UNITS + CAROUSEL_GAP_UNITS
  const bleedBottom = FOOTER_HEIGHT_UNITS + CAROUSEL_GAP_UNITS
  return (carouselH + bleedBottom + bleedTop) / 2
}

test('vhh：闭式 (H − 40·s1)/2 = 官方轮播 visibleHalfHeight 逐项相加 × u（扫描同上）', () => {
  let worst = 0
  for (let W = 640; W <= 5120; W += 37) {
    for (let H = 480; H <= 2160; H += 29) {
      const o = officialChain(W, H)
      const m = songSelectMetrics(W, H)
      const vhhU = officialVisibleHalfHeightUnits(o.drawHeight)
      worst = Math.max(worst, Math.abs(vhhU * o.u - m.carouselVisibleHalfHeightPx))
      // 代数恒等：轮播盒 + 两段出血 = 选歌页高 ⇒ visibleHalfHeight = 选歌页高 / 2（单位）
      worst = Math.max(worst, Math.abs(vhhU - o.drawHeight / 2))
    }
  }
  assert.ok(worst < 1e-9, `最大偏差 ${worst}`)
})

test('vhh：五个视口的 px 值，且都大于 logo 压进列表的深度', () => {
  // [W, H, vhhPx]：(H − 40·s1)/2，s1 = min(W/1024, H/768)
  const rows: Array<[number, number, number]> = [
    [1920, 1080, 511.875],
    [1440, 900, 426.5625],
    [1280, 720, 341.25],
    [2560, 1080, 511.875],
    [1024, 768, 364],
  ]
  for (const [W, H, vhh] of rows) {
    const m = songSelectMetrics(W, H)
    close(m.carouselVisibleHalfHeightPx, vhh, 1e-9, `${W}x${H} vhh`)
    // logo 上缘 = H − (36 + 球径/2)u；列表底 = H − (50 + 5)u ⇒ logo 压进列表 (36 + 球径/2 − 55)u
    const overlapPx = (LOGO_FACADE_FROM_BOTTOM_UNITS + LOGO_BALL_UNITS / 2 - FOOTER_HEIGHT_UNITS - CAROUSEL_GAP_UNITS) * m.u
    assert.ok(overlapPx > 0, `${W}x${H} logo 应当压进列表（${overlapPx}）`)
    assert.ok(m.carouselVisibleHalfHeightPx > overlapPx, `${W}x${H} 留白 ${m.carouselVisibleHalfHeightPx} 应大于 logo 压入深度 ${overlapPx}`)
  }
})

test('136 几何：照官方（滚动元素带出血、底 = 屏幕底；行高 72u、居中线 = 滚动口高 − vhh = vhh、首部 = 居中线 + 136u、尾部 = vhh + 55u）', () => {
  // 1280×720：u = 0.888671875，vhh = 341.25。136 起滚动元素上下带出血（`SongSelect.cs:276-277`）：顶 = 选歌页顶、底 = 屏幕底，滚动口高 = 选歌页高 = 2·vhh。
  const m = songSelectMetrics(1280, 720)
  const sp = 2 * m.carouselVisibleHalfHeightPx
  const g = carouselGeometry(m, sp)
  close(g.vhh, 341.25, 1e-12, 'vhh')
  close(g.rowHeight, layoutPx(72 * m.u), 0, 'rowHeight')
  close(g.rowHeight, 63.984375, 0, 'rowHeight = 72u 量化到 1/64')
  close(g.centre, layoutPx(341.25), 0, 'centre = 选歌页正中（官方：可视区 = 轮播盒 + 两段出血 = 整个选歌页，居中线在它的正中）')
  close(g.head, layoutPx(g.centre + 136 * m.u), 0, 'head')
  close(g.tail, layoutPx(341.25 + 55 * m.u), 0, 'tail = vhh + BleedBottom（未夹取）')
  assert.equal(CAROUSEL_BLEED_TOP_UNITS, 136)
  assert.equal(CAROUSEL_BLEED_BOTTOM_UNITS, 55)
  // 选中第 0 行时 scrollTop = BleedTop + 行高/2（官方：target = 首项中心 − vhh + BleedTop = vhh + h/2 − vhh + BleedTop）
  const one = carouselLayout(g, ['set'])
  close(carouselScrollTarget(g, one, 0), layoutPx(g.centre + 136 * m.u) + g.rowHeight / 2 - g.centre, 1e-12, 'target(0)')
})

test('136 几何：最大滚动量 = 官方 `Scroll` 的可滚范围（内容 yPos + vhh − 轮播盒高，`Carousel.cs:858,897`）；滚到顶时首项、滚到底时末项的屏幕 y 与官方相同', () => {
  const kindsCycle: PanelKind[] = ['group', 'set', 'beatmap', 'beatmap', 'standalone']
  for (const [W, H] of [[1920, 1080], [1440, 900], [1280, 720], [2560, 1080], [1024, 768]] as const) {
    const m = songSelectMetrics(W, H)
    const vhh = m.carouselVisibleHalfHeightPx
    const sp = 2 * vhh // 滚动元素 = 整个选歌页（顶 = 选歌页顶，底 = 屏幕底）
    const seq: PanelKind[] = Array.from({ length: 23 }, (_, i) => kindsCycle[i % kindsCycle.length]!)
    const g = carouselGeometry(m, sp, seq[seq.length - 1])
    const layout = carouselLayout(g, seq)
    const bleedTop = CAROUSEL_BLEED_TOP_UNITS * m.u
    const bleedBottom = CAROUSEL_BLEED_BOTTOM_UNITS * m.u
    // 官方：内容高 = vhh + total + vhh（`:858` 首项 y = vhh、`:897` SetLayoutHeight(yPos + vhh)），轮播盒高 = 2·vhh − BleedTop − BleedBottom
    const officialExtent = vhh + layout.total + vhh - (2 * vhh - bleedTop - bleedBottom)
    const ourExtent = g.head + layout.total + g.tail - sp
    close(ourExtent, officialExtent, 2 / 64, `${W}x${H} 最大滚动量`)
    // 滚到顶：首项顶的屏幕 y（相对选歌页顶）。官方 = 轮播盒顶 BleedTop + 首项 y vhh。
    close(g.head, vhh + bleedTop, 1 / 64, `${W}x${H} 滚到顶时首项顶`)
    // 滚到底：末项底的屏幕 y。官方 = BleedTop + (vhh + total) − 可滚范围 = vhh − BleedBottom。
    close(g.head + layout.total - ourExtent, vhh - bleedBottom, 2 / 64, `${W}x${H} 滚到底时末项底`)
  }
})

test('43o 面板高度：分组 54 / 集合 72 / 集内难度 45 / 单独难度 72（官方 DEFAULT_HEIGHT 45 x 1.2 / 1.6 / 1 / 1.6），最高 72', () => {
  assert.deepEqual(PANEL_UNITS, { group: 54, set: 72, beatmap: 45, standalone: 72 })
  assert.equal(CAROUSEL_ROW_UNITS, 72)
  const m = songSelectMetrics(1280, 720)
  const g = carouselGeometry(m, 510)
  for (const kind of ['group', 'set', 'beatmap', 'standalone'] as PanelKind[]) {
    close(g.panelHeights[kind], layoutPx(PANEL_UNITS[kind] * m.u), 0, 'panelHeights.' + kind)
  }
  close(g.rowHeight, g.panelHeights.set, 0, 'rowHeight = 最高的面板 = 集合面板')
})

test('43g 几何：所有量都是 1/64 px 的整数倍（Chromium LayoutUnit），行数再多也不累积误差', () => {
  for (let W = 640; W <= 3840; W += 113) {
    for (let H = 480; H <= 2160; H += 97) {
      const m = songSelectMetrics(W, H)
      for (const sp of [40, 200, 333.3, 510, 849.7]) {
        const g = carouselGeometry(m, sp)
        const vals: Record<string, number> = { rowHeight: g.rowHeight, centre: g.centre, head: g.head, tail: g.tail, ...g.panelHeights }
        for (const [k, v] of Object.entries(vals)) {
          assert.ok(Number.isInteger(v * 64), `${W}x${H} sp=${sp} ${k}=${v} 不是 1/64 的整数倍`)
        }
      }
    }
  }
})

test('43o 几何：任意视口 x 任意滚动口高 x 任意面板序列，每一项都能滚到居中线、居中时整块可见，滚到底时末项整块可见', () => {
  const kinds: PanelKind[] = ['group', 'set', 'beatmap', 'standalone']
  // 序列：单一种类 x 各个长度，加几条混合序列（末项分别是四种）
  const sequences: PanelKind[][] = []
  for (const k of kinds) for (const n of [1, 2, 7]) sequences.push(Array.from({ length: n }, () => k))
  sequences.push(['group', 'set', 'beatmap', 'beatmap', 'beatmap'])
  sequences.push(['group', 'set', 'beatmap', 'beatmap', 'group', 'set'])
  sequences.push(['set', 'beatmap', 'standalone'])
  sequences.push(['group', 'standalone', 'standalone', 'group', 'beatmap'])
  let checked = 0
  for (let W = 800; W <= 3840; W += 211) {
    for (let H = 600; H <= 2160; H += 131) {
      const m = songSelectMetrics(W, H)
      for (let sp = 80; sp <= H; sp += 23) {
        for (const seq of sequences) {
          const lastKind = seq[seq.length - 1]!
          const g = carouselGeometry(m, sp, lastKind)
          if (sp < g.rowHeight) continue
          const layout = carouselLayout(g, seq)
          const contentH = g.head + layout.total + g.tail
          const maxScroll = Math.max(0, contentH - sp)
          const at = `${W}x${H} sp=${sp} [${seq.join(',')}]`
          // 居中线让最高的面板整块可见 => 任何面板居中时都整块可见
          assert.ok(g.centre - g.rowHeight / 2 >= -1e-9 && g.centre + g.rowHeight / 2 <= sp + 1e-9, `${at} 居中线 ${g.centre} 让行出界`)
          for (let i = 0; i < seq.length; i++) {
            const target = carouselScrollTarget(g, layout, i)
            assert.ok(target >= -1e-9, `${at} 第 ${i} 项目标 ${target} < 0`)
            assert.ok(target <= maxScroll + 1e-9, `${at} 第 ${i} 项目标 ${target} > 最大滚动量 ${maxScroll}`)
            checked++
          }
          // 滚到底：末项底 = sp - tail >= 末项高
          if (contentH > sp) {
            assert.ok(sp - g.tail >= layout.heights[seq.length - 1]! - 1e-9, `${at} 滚到底时末项底 ${sp - g.tail} < 末项高 ${layout.heights[seq.length - 1]}`)
          }
        }
      }
    }
  }
  assert.ok(checked > 10000, `扫描覆盖面太小：${checked}`)
})

test('43o 几何：尾部留白看末项自己的高——末项是 45u 的集内难度时 tail 比按 72u 算的更大（缺省 lastKind 时按最高面板）', () => {
  const m = songSelectMetrics(1280, 720)
  const sp = 267 // 压矮
  const byBeatmap = carouselGeometry(m, sp, 'beatmap')
  const byStandalone = carouselGeometry(m, sp, 'standalone')
  const byDefault = carouselGeometry(m, sp)
  close(byBeatmap.tail, layoutPx(sp - byBeatmap.panelHeights.beatmap), 0, 'tail(beatmap) = sp - 45u')
  close(byStandalone.tail, layoutPx(sp - byStandalone.panelHeights.standalone), 0, 'tail(standalone) = sp - 72u')
  assert.equal(byDefault.tail, byStandalone.tail)
  assert.ok(byBeatmap.tail > byStandalone.tail)
  // 反证：压矮且末项是 45u 的难度面板时，tail 若仍按 72u 算，末项就够不到居中线
  const g = carouselGeometry(m, sp, 'beatmap')
  const seq: PanelKind[] = ['group', 'set', 'beatmap']
  const layout = carouselLayout(g, seq)
  const maxScroll = g.head + layout.total + g.tail - sp
  const wrongTail = layoutPx(sp - g.rowHeight)
  const wrongMax = g.head + layout.total + wrongTail - sp
  assert.ok(carouselScrollTarget(g, layout, 2) <= maxScroll + 1e-9, '按末项高算：够得到')
  assert.ok(carouselScrollTarget(g, layout, 2) > wrongMax + 1e-9, '若按 72u 算：够不到（这是 tail 必须看末项的理由）')
})

test('43o 前缀和：tops/heights/total 与逐项暴力累加逐位相等；gap 回调落在项之前；坐标都是 1/64 px 的整数倍', () => {
  const m = songSelectMetrics(1920, 1080)
  const g = carouselGeometry(m, 849)
  const kindsCycle: PanelKind[] = ['group', 'set', 'beatmap', 'beatmap', 'beatmap', 'standalone', 'set']
  const seq: PanelKind[] = Array.from({ length: 5003 }, (_, i) => kindsCycle[i % kindsCycle.length]!)
  const layout = carouselLayout(g, seq)
  let y = 0
  for (let i = 0; i < seq.length; i++) {
    assert.equal(layout.gaps[i], 0)
    assert.equal(layout.tops[i], y, `tops[${i}]`)
    assert.equal(layout.heights[i], g.panelHeights[seq[i]!])
    assert.ok(Number.isInteger(layout.tops[i]! * 64), `tops[${i}] 不是 1/64 的整数倍`)
    y += g.panelHeights[seq[i]!]
    assert.equal(carouselItemBottom(layout, i), y)
  }
  assert.equal(layout.total, y)
  // gap 钩子（43n 的面板间距）：第 i 项（i >= 1）之前加 gap(i)，首项之前永远没有间距
  const gapped = carouselLayout(g, seq.slice(0, 40), (i) => (i % 3 === 0 ? 6.3 : -3))
  let yy = 0
  for (let i = 0; i < 40; i++) {
    const gp = i === 0 ? 0 : layoutPx(i % 3 === 0 ? 6.3 : -3)
    assert.equal(gapped.gaps[i], gp)
    yy += gp
    assert.equal(gapped.tops[i], yy)
    yy += g.panelHeights[seq[i]!]
  }
  assert.equal(gapped.total, yy)
  const empty = carouselLayout(g, [])
  assert.equal(empty.count, 0)
  assert.equal(empty.total, 0)
})

test('43o 滚动目标：居中 = head + 项中心 - centre；回落到集合 / 分组（toTopOfItem）取项的顶', () => {
  const m = songSelectMetrics(1920, 1080)
  const g = carouselGeometry(m, 849)
  const seq: PanelKind[] = ['group', 'set', 'beatmap', 'beatmap']
  const layout = carouselLayout(g, seq)
  for (let i = 0; i < seq.length; i++) {
    const centre = layout.tops[i]! + layout.heights[i]! / 2
    close(carouselScrollTarget(g, layout, i), g.head + centre - g.centre, 1e-12, `项 ${i} 居中`)
    close(carouselScrollTarget(g, layout, i, true), g.head + layout.tops[i]! - g.centre, 1e-12, `项 ${i} 取顶`)
  }
  // 不同种类的项：第 3 项的顶不是 3 x 行高
  assert.notEqual(layout.tops[3], 3 * g.rowHeight)
})

test('43g 几何：滚动口矮时的两道夹取（本仓自定）——居中线夹到行高/2，尾部夹到「滚动口高 − 行高」（136：滚动口含下出血 55u）', () => {
  const m = songSelectMetrics(1280, 720) // vhh 341.25；官方居中线 = sp − 341.25（滚动元素底 = 屏幕底）
  const sp = 267 + 55 * m.u // 轮播盒 267，加 136 的下出血：官方居中线 = −25.4，落在滚动口之上
  const short = carouselGeometry(m, sp)
  close(short.centre, layoutPx(short.rowHeight / 2), 0, '压矮：居中线夹到行高/2')
  close(short.tail, layoutPx(sp - short.rowHeight), 0, '压矮：尾部 = 滚动口高 − 行高（缺省末项 = 最高面板）')
  close(short.head, layoutPx(short.centre + 136 * m.u), 0, '压矮：首部仍 = 居中线 + BleedTop')
  const tiny = carouselGeometry(m, 40) // 比一行还矮
  assert.equal(tiny.tail, 0)
  const m1080 = songSelectMetrics(1920, 1080)
  // 1080p：滚动口 = 2·vhh = 1023.75 > vhh + 55u + 行高，不夹取 ⇒ 尾部 = vhh + 55u
  assert.equal(carouselGeometry(m1080, 1023.75).tail, layoutPx(511.875 + 55 * m1080.u))
})

test('43g 横向偏移：offsetX = (3 − √(9 − dist²))·vhh，dist = |行中心 − 居中线| / vhh；居中处为 0、对称、单调', () => {
  const m = songSelectMetrics(1920, 1080)
  const g = carouselGeometry(m, 849)
  close(carouselPanelXOffset(g, g.centre), 0, 1e-12, '居中处')
  // 只取与滚动口相交的距离（居中线 ≈ 337，滚动口 849 ⇒ 上方 ≤ 0.75 vhh、下方 ≤ 1.1 vhh）
  for (const d of [0.1, 0.3, 0.5, 0.7]) {
    const expected = (3 - Math.sqrt(9 - d * d)) * g.vhh
    close(carouselPanelXOffset(g, g.centre + d * g.vhh), expected, 1e-9, `dist ${d} 下方`)
    close(carouselPanelXOffset(g, g.centre - d * g.vhh), expected, 1e-9, `dist ${d} 上方`)
  }
  // dist > 3 时判别式夹到 0：偏移 = 3·vhh（用一个够高的滚动口——居中线在它底部上方 vhh 处——让居中线上方 4 vhh 仍在滚动口内）
  const tall = carouselGeometry(m, 5 * 849)
  assert.ok(tall.centre - 4 * tall.vhh > 0)
  close(carouselPanelXOffset(tall, tall.centre - 4 * tall.vhh), 3 * tall.vhh, 1e-9, 'dist 4')
  let prev = -1
  for (let y = g.centre; y <= g.scrollport + g.rowHeight / 2; y += 7) {
    const x = carouselPanelXOffset(g, y)
    assert.ok(x >= prev, `离中心越远偏移越大：${y} → ${x} < ${prev}`)
    prev = x
  }
  // 完全在滚动口外的行（本仓自定）：取滚动口边缘外半行处的偏移，不再增大
  const below = carouselPanelXOffset(g, g.scrollport + g.rowHeight / 2)
  close(carouselPanelXOffset(g, g.scrollport + 10 * g.rowHeight), below, 1e-12, '滚动口下方很远')
  const above = carouselPanelXOffset(g, -g.rowHeight / 2)
  close(carouselPanelXOffset(g, -10 * g.rowHeight), above, 1e-12, '滚动口上方很远')
  const expBelow = (3 - Math.sqrt(9 - ((g.scrollport + g.rowHeight / 2 - g.centre) / g.vhh) ** 2)) * g.vhh
  close(below, expBelow, 1e-9, '边缘外半行处 = 官方公式')
})

test('43o 横向偏移：面板高度按种类变，「与滚动口相交」按这一项自己的高算（itemHeight）；缺省 = 最高面板，旧调用不变', () => {
  const m = songSelectMetrics(1920, 1080)
  const g = carouselGeometry(m, 849)
  const h = g.panelHeights.beatmap // 45u，比最高面板矮
  // 中心恰在滚动口下沿外半个 45u：按自己的高算，它刚好露出边 ⇒ 公式值；按最高面板算，它还在「相交」范围内、也是公式值——两者在这一点相等
  const edge = g.scrollport + h / 2
  const own = carouselPanelXOffset(g, edge, h)
  close(own, (3 - Math.sqrt(9 - ((edge - g.centre) / g.vhh) ** 2)) * g.vhh, 1e-9, '自己的高 45u：边缘处 = 官方公式')
  // 再往下 10 行：夹到边缘处，不再增大
  close(carouselPanelXOffset(g, g.scrollport + 10 * g.rowHeight, h), own, 1e-12, '夹取点取决于自己的高')
  // 对照：按最高面板的半高夹取，夹取点更靠外，值更大
  assert.ok(carouselPanelXOffset(g, g.scrollport + 10 * g.rowHeight) > own)
  // 缺省参数 = rowHeight，与旧签名行为一致
  assert.equal(carouselPanelXOffset(g, g.centre + 100), carouselPanelXOffset(g, g.centre + 100, g.rowHeight))
})
