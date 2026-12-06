// 07b：产品 HUD 的官方布局表（`ArgonSkin.cs`，`pinned-b11b274d`）。期望值全是从 `.cs` 常量手算的字面数，不经过被测模块：
//   - 参考画布 1024 × 768，取短边缩放，贴屏幕边（`OsuGame.cs:940`、`DrawSizePreservingFillContainer`）：1280 × 720 → u = 0.9375，容器 1365.33 × 768。
//   - 血条：位置 (50, 20)、宽 300、BarHeight 30 + 2 × 半径 10 = 高 50（`ArgonSkin.cs:169-176`、`ArgonHealthDisplay.cs:61`、`:239`）。
//   - 血条线：原点 CentreLeft、Y = 20 + 10 = 30、45 × 3（`ArgonSkin.cs:180-183`）。
//   - 分数：原点 TopRight、位置 (50 + 200, 20 + 30) = (250, 50)（`:191-192`）。
//   - 准确率：TopRight 锚点与原点、位置 (−20, 20)（`:198-200`）。
//   - 误差条：宽 26 高 204（见 `hudLayout.ts` 头注释）；第一份 CentreLeft，第二份 CentreRight 锚点、Scale (−1, 1)、原点 CentreLeft（`:214-225`）。
//   - 进度条：BottomCentre、位置 (0, −10)、Scale (0.9, 1)（`:234-235`、`ArgonSongProgress.cs:47-48`）。
//   - 按键计数：BottomRight、位置 (−(26 + 10), −(20 + 46)) = (−36, −66)（`:239-241`）。
//   - 连击：BottomLeft、位置 (36, −66)、Scale 1.3（`:121-125`、`:140-145`）；mania：TopCentre / Origin Centre、Y = 200（`ManiaArgonSkinTransformer.cs:53-55`），
//     上行滚动时锚点换成 BottomCentre、Y = −200（`ArgonManiaComboCounter.cs:41-49`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ARGON_KEY_COUNTER, argonLeaderboardLayout, comboPlacement, hudContainer, hudUnit, placementParts, placementStyle, placeRect, PLACEMENTS, shearedBounds, WEDGES, type Placement } from './hudLayout.ts'

test('单位：参考画布 1024 × 768，取短边缩放，容器填满屏幕', () => {
  assert.equal(hudUnit(1024, 768), 1)
  assert.equal(hudUnit(1280, 720), 0.9375)
  assert.equal(hudUnit(1920, 1080), 1.40625)
  assert.equal(hudUnit(800, 600), 0.78125)
  assert.deepEqual(hudContainer(1024, 768), { width: 1024, height: 768 })
  const wide = hudContainer(1280, 720)
  assert.ok(Math.abs(wide.width - 1365.3333333) < 1e-6)
  assert.equal(wide.height, 768)
})

test('官方位置：1024 × 768 下每个部件的矩形（单位空间）', () => {
  const c = { width: 1024, height: 768 }
  assert.deepEqual(placeRect(PLACEMENTS.health, { width: 300, height: 50 }, c), { x: 50, y: 20, width: 300, height: 50 })
  assert.deepEqual(placeRect(PLACEMENTS.healthLine, { width: 45, height: 3 }, c), { x: 0, y: 28.5, width: 45, height: 3 })
  assert.deepEqual(placeRect(PLACEMENTS.score, { width: 112, height: 26 }, c), { x: 138, y: 50, width: 112, height: 26 })
  assert.deepEqual(placeRect(PLACEMENTS.accuracy, { width: 100, height: 40 }, c), { x: 904, y: 20, width: 100, height: 40 })
  assert.deepEqual(placeRect(PLACEMENTS.hitErrorLeft, { width: 26, height: 204 }, c), { x: 0, y: 282, width: 26, height: 204 })
  assert.deepEqual(placeRect(PLACEMENTS.hitErrorRight, { width: 26, height: 204 }, c), { x: 998, y: 282, width: 26, height: 204 })
  assert.deepEqual(placeRect(PLACEMENTS.keyCounter, { width: 110, height: 45 }, c), { x: 878, y: 657, width: 110, height: 45 })
  assert.deepEqual(placeRect(PLACEMENTS.songProgress, { width: 1024, height: 60 }, c), { x: 51.2, y: 698, width: 921.6, height: 60 })
})

test('官方位置：宽屏下右、下锚点贴屏幕边，左锚点不动', () => {
  const c = hudContainer(1280, 720) // 1365.33 × 768
  const acc = placeRect(PLACEMENTS.accuracy, { width: 100, height: 40 }, c)
  assert.ok(Math.abs(acc.x + acc.width - (1365.3333333 - 20)) < 1e-6)
  assert.equal(acc.y, 20)
  const right = placeRect(PLACEMENTS.hitErrorRight, { width: 26, height: 204 }, c)
  assert.ok(Math.abs(right.x + right.width - 1365.3333333) < 1e-6)
  const left = placeRect(PLACEMENTS.hitErrorLeft, { width: 26, height: 204 }, c)
  assert.equal(left.x, 0)
  assert.equal(left.y, 282)
})

test('连击：osu / taiko / catch 在左下 × 1.3；mania 在顶部居中 Y = 200，上行滚动换成底部居中 Y = −200', () => {
  const c = { width: 1024, height: 768 }
  const size = { width: 60, height: 30 }
  // 左下：原点在 (36, 768 − 66 = 702)，向右上长 1.3 倍：宽 78 高 39。
  for (const mode of ['osu', 'taiko', 'catch'] as const) {
    assert.deepEqual(placeRect(comboPlacement(mode, 'down'), size, c), { x: 36, y: 663, width: 78, height: 39 })
  }
  // mania：原点 Centre，在 (512, 200)；Scale 1。
  assert.deepEqual(placeRect(comboPlacement('mania', 'down'), size, c), { x: 482, y: 185, width: 60, height: 30 })
  // 上行：BottomCentre 锚点，Y = −200 → 中心 (512, 568)。
  assert.deepEqual(placeRect(comboPlacement('mania', 'up'), size, c), { x: 482, y: 553, width: 60, height: 30 })
})

// 47x：默认 Argon 外观下游玩排行榜的位置与高度。osu / catch：`ArgonSkin.cs:118-119`（TopLeft、(36, 115)，高是组件缺省的 300，`DrawableGameplayLeaderboard.cs:58`）；
// mania：`ManiaArgonSkinTransformer.cs:47-48`（同 (36, 115)）；taiko：`TaikoArgonSkinTransformer.cs:38-43`（Anchor = Origin = BottomLeft、(36, −140)、高 140）。
test('排行榜（默认 Argon）：osu / catch / mania 在左上 (36, 115) 高 300；taiko 在左下 (36, −140) 高 140，底边比 HUD 底边高 140', () => {
  const c = { width: 1024, height: 768 }
  for (const mode of ['osu', 'catch', 'mania'] as const) {
    const frame = argonLeaderboardLayout(mode)
    assert.equal(frame.height, 300, mode)
    assert.deepEqual(placeRect(frame.placement, { width: 277.6, height: frame.height }, c), { x: 36, y: 115, width: 277.6, height: 300 }, mode)
  }
  const taiko = argonLeaderboardLayout('taiko')
  assert.equal(taiko.height, 140)
  // 底边 = 768 − 140 = 628，顶 = 628 − 140 = 488。
  assert.deepEqual(placeRect(taiko.placement, { width: 277.6, height: 140 }, c), { x: 36, y: 488, width: 277.6, height: 140 })
  // 宽屏（1280 × 720 → 容器 1365.33 × 768）：左下锚点不随宽度动。
  assert.deepEqual(placeRect(taiko.placement, { width: 277.6, height: 140 }, hudContainer(1280, 720)), { x: 36, y: 488, width: 277.6, height: 140 })
})

test('两块斜切底板：位置 (−50, 15) 与 (−46, 20)，380 × 72，Shear 0.8；包围盒向左多出 0.8 × 72 = 57.6', () => {
  assert.equal(WEDGES.length, 2)
  assert.deepEqual(shearedBounds(WEDGES[0]!), { x: -107.6, y: 15, width: 437.6, height: 72 })
  assert.deepEqual(shearedBounds(WEDGES[1]!), { x: -103.6, y: 20, width: 437.6, height: 72 })
})

test('CSS 拆分（left / top 的百分比与单位部分 + translate + scale）还原出的矩形等于 placeRect', () => {
  const c = hudContainer(1280, 720)
  const size = { width: 77, height: 33 }
  const placements: Placement[] = [
    PLACEMENTS.health,
    PLACEMENTS.healthLine,
    PLACEMENTS.score,
    PLACEMENTS.accuracy,
    PLACEMENTS.hitErrorLeft,
    PLACEMENTS.hitErrorRight,
    PLACEMENTS.keyCounter,
    PLACEMENTS.songProgress,
    comboPlacement('osu', 'down'),
    comboPlacement('mania', 'down'),
    comboPlacement('mania', 'up'),
  ]
  for (const p of placements) {
    const parts = placementParts(p)
    // 左上角（元素未缩放的盒子在 translate 之前的位置）+ translate + 绕原点缩放。
    const left = parts.left.pct * c.width + parts.left.units
    const top = parts.top.pct * c.height + parts.top.units
    const ox = parts.origin.x * size.width
    const oy = parts.origin.y * size.height
    // 点 q（盒内坐标）→ 屏幕：left + (q − translate·size − origin)·scale + origin... 按 CSS：T(origin) · translate · scale · T(−origin)，盒的左上角位于 (left, top)。
    const map = (qx: number, qy: number): { x: number; y: number } => {
      const tx = parts.translatePct.x * size.width
      const ty = parts.translatePct.y * size.height
      return { x: left + ox + tx + (qx - ox) * parts.scale.x, y: top + oy + ty + (qy - oy) * parts.scale.y }
    }
    const a = map(0, 0)
    const b = map(size.width, size.height)
    const got = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }
    const want = placeRect(p, size, c)
    for (const k of ['x', 'y', 'width', 'height'] as const) {
      assert.ok(Math.abs(got[k] - want[k]) < 1e-5,`${JSON.stringify(p)} 的 ${k}：CSS 还原 ${got[k]}，期望 ${want[k]}`)
    }
  }
})

test('旋转（#10 A7，catch 旧版的彩色方块条 BottomCentre / CentreLeft / −90°）：样式带 rotate，原点是自身的左中；没有旋转的不带', () => {
  const style = placementStyle(PLACEMENTS.colourHitErrorLegacy)
  assert.ok(style.includes('rotate(-90deg)'), style)
  assert.ok(style.includes('transform-origin:0% 50%'), style)
  assert.ok(!placementStyle(PLACEMENTS.hitErrorLeft).includes('rotate'))
})

test('Argon 按键计数器（官方 b1419e36 之后的 `ArgonKeyCounter.cs:25-34`、`:51`、`:58`）：每键 52.5 × 45，指示条高 6（原来 3 × 1.5 = 4.5），内容区顶边距 6 + 4，字号 15 / 21，键间距 2', () => {
  assert.deepEqual(ARGON_KEY_COUNTER, { width: 52.5, height: 45, lineHeight: 6, pressOffset: 4, labelFontSize: 15, countFontSize: 21, spacing: 2 })
})

test('#10 A7：catch 旧版布局的彩色方块条 BottomCentre / CentreLeft / −90° / × 1.7（CatchLegacySkinTransformer.cs:78-87）；旧版横条 BottomCentre / BottomCentre', () => {
  assert.deepEqual(PLACEMENTS.colourHitErrorLegacy, { anchor: { x: 0.5, y: 1 }, origin: { x: 0, y: 0.5 }, position: { x: 0, y: 0 }, scale: { x: 1.7, y: 1.7 }, rotation: -90 })
  assert.deepEqual(PLACEMENTS.legacyBarHitError, { anchor: { x: 0.5, y: 1 }, origin: { x: 0.5, y: 1 }, position: { x: 0, y: 0 }, scale: { x: 1, y: 1 } })
})
