// 48f：太鼓没代理的物件（鼓卷、未判定 / 漏判的音符、代理之前的摇铃）裁在输入鼓区域右缘以右、条带之内，不再画到输入鼓上；代理出去的内容不裁。
//
// 合同：`.scratch/rebuild/issues/48f-taiko-drumroll-layer-order.md` 文末 Agent Brief。
// 官方（`pinned-b11b274d`）：`TaikoPlayfield.cs:71-82`（输入鼓在宽 180 单位的 `Left overlay`）、`:91-95`（`Right area` 左内边距 180）、`:134-141`（`Masked hit objects content`，`Masking = true`）、
// `:168-171`（`Top level hit objects` 代理层不在被裁的容器里）；framework `CompositeDrawable.DrawNode.cs:95`（`MaskingRect = Source.DrawRectangle`，内边距不缩小裁切）。
//
// 断言纪律：期望几何由本文件手写的官方公式给出（`layoutOf`，`TaikoPlayfieldAdjustmentContainer.cs:36-56`；鼓区宽 180 单位 = 0.9 × 条带高），不 import 产品里的布局函数；
// 像素取 `page.screenshot()` 的真实画面，读数取 `__owTaikoEffects`（裁切矩形读自物件层上真实的遮罩图形）。
// 夹具（自造，非社区谱面，纯 ASCII）：120 BPM，咚 1500（按在 +4 ms → Great），鼓卷 2000–6000（1120 px），垫场咚 8000，无 kiai。
// 鼓卷在 3500 时头早已越过命中点、尾还在右边：整条轨道那一行都被鼓卷盖着，没有裁切时输入鼓上就是鼓卷的颜色。
//
// 「有颜色」用色度（max − min 通道）判：内置输入鼓（灰 51 / 64 的盘、白色中缝）与条带底色（0x14141c）色度都在 40 以下；鼓卷主体（0xeeaa00 / 0xcc6600，旧版主体同色着色）在 150 以上。

import { test, expect, type Page } from '@playwright/test'
import { buildMapOsz, buildOsk, importSkin, layoutOf, newSession, pause, pixelAt, readFx, readVis, seekPaused, shot, solid, stageBox, startGame, waitTrackPrecise, type Rgb } from './helpers/skin39j'

const HIT_MS = 1500
const ROLL = { t: 2000, length: 1120 } // 1120 px / (1.4 × 100 / 500 px/ms) = 4000 ms
const ROLL_CHECK_MS = 3500

const chroma = (p: Rgb): number => Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2])

function expectCloseTo(actual: number, expected: number, tol: number, what: string): void {
  expect(Math.abs(actual - expected), `${what}：期望 ${expected}，实际 ${actual}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

function mapOsz(setId: number): Buffer {
  return buildMapOsz({ setId, hits: [{ t: HIT_MS }, { t: 8000 }], rolls: [ROLL], audioMs: 10000 })
}

/** 在 3500（鼓卷越过命中点期间）暂停，核裁切读数与像素：输入鼓区域内鼓卷那一行没有鼓卷的颜色，鼓区右缘以右是鼓卷。 */
async function checkRollClipped(page: Page, label: string): Promise<void> {
  await seekPaused(page, ROLL_CHECK_MS)
  const box = await stageBox(page)
  const L = layoutOf(box.width, box.height)
  const drumRight = 0.9 * L.barHeight // 180 单位
  const fx = await readFx(page)
  expect(fx.drumRolls.length, `${label}：3500 时鼓卷在场`).toBe(1)
  // 读数用软断言：读数缺了也接着核像素（像素才是玩家看到的）。
  const clip = fx.objectsClip
  expect.soft(clip ?? null, `${label}：物件层应有裁切矩形`).not.toBeNull()
  if (clip) {
    for (const [k, want] of [
      ['left', drumRight],
      ['top', L.barTop],
      ['right', box.width],
      ['bottom', L.barTop + L.barHeight],
    ] as const) {
      expect.soft(Math.abs(clip[k] - want), `${label}：裁切矩形 ${k} 期望 ${want}，实际 ${clip[k]}`).toBeLessThanOrEqual(0.5)
    }
  }
  expect.soft(fx.maskedLayers, `${label}：舞台上只有物件层带裁切`).toEqual(['taiko-objects'])

  const img = await shot(page)
  // 鼓卷主体高 = 0.475 × 条带高（≈ ±44 px），取中线与上下 30 px 三行。
  const rows = [L.laneY - 30, L.laneY, L.laneY + 30]
  const onDrum: string[] = []
  // 画布左缘 0–24 px 有一根 HUD 竖条（绿到紫的渐变线和圆点，盖在整个播放场之上，不归物件层管），从 30 px 起扫。
  for (const y of rows) {
    for (let x = 30; x <= drumRight - 2; x += 2) {
      const p = pixelAt(img, box, x, y)
      if (chroma(p) >= 40) onDrum.push(`(${x}, ${y.toFixed(1)}) = ${p.join(',')}`)
    }
  }
  expect(onDrum, `${label}：输入鼓区域内不应出现鼓卷的颜色（前几处：${onDrum.slice(0, 5).join('；')}）`).toEqual([])
  const right: string[] = []
  for (const y of rows) {
    for (let x = Math.ceil(drumRight + 3); x <= drumRight + 20; x += 1) {
      const p = pixelAt(img, box, x, y)
      if (chroma(p) <= 100) right.push(`(${x}, ${y.toFixed(1)}) = ${p.join(',')}`)
    }
  }
  expect(right, `${label}：输入鼓右缘以右应看到鼓卷（前几处：${right.slice(0, 5).join('；')}）`).toEqual([])
}

test('48f T1：内置外观——Great 后的音符在代理层、弹到条带上方也照样画出来；鼓卷越过命中点时输入鼓区域里没有鼓卷，鼓区右缘以右是鼓卷；裁切矩形 = 输入鼓右缘到画布右缘、条带上下缘', async ({ browser }) => {
  test.setTimeout(180_000)
  const s = await newSession(browser)
  const { page } = s
  await startGame(page, mapOsz(-48601))
  await waitTrackPrecise(page, HIT_MS + 4)
  await page.keyboard.press('f')
  await waitTrackPrecise(page, HIT_MS + 60)
  await pause(page)

  // 命中的音符：τ = 150 时上移 200 · OutQuad(0.5) = 150 单位（`DrawableHit.cs:169-205`），整颗在条带上缘以上。读数说它在代理层；像素说它被画出来了（不受物件层的裁切）。
  const judged = await page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => { objectStates: { time: number; result: number | null; judgedAtMs: number | null }[] } | null }).__owGameplayRuleset?.()
    const o = rs?.objectStates.find((x) => x.time === 1500)
    return o ? { result: o.result, judgedAtMs: o.judgedAtMs } : null
  })
  expect(judged?.result, '咚 1500 应判 Great（HitResult 5）').toBe(5)
  await seekPaused(page, judged!.judgedAtMs! + 150)
  const box = await stageBox(page)
  const L = layoutOf(box.width, box.height)
  const fx = await readFx(page)
  const note = fx.hits.find((h) => h.judgedAtMs !== null)
  expect(note, '应读到命中的音符').toBeDefined()
  expect(note!.layer, '命中的音符在代理层').toBe('taiko-proxy')
  // 位置取可见性钩子里这颗音符容器的真实位置（命中之后它照样随卷动左移，不停在命中点上）。
  const pos = (await readVis(page)).objects.find((o) => o.kind === 'hit' && o.time === HIT_MS)
  expect(pos, '可见性钩子里应有咚 1500').toBeDefined()
  const noteY = pos!.y
  expectCloseTo(noteY, L.laneY + note!.offsetUnits * L.unit, 0.5, '音符圆心 y = 轨道中线 + 上移量')
  const radius = (0.475 * L.barHeight * note!.scale) / 2
  expect(noteY + radius, '这一刻音符整颗在条带上缘以上（否则下面的像素判不出裁不裁）').toBeLessThan(L.barTop)
  const img = await shot(page)
  let maxChroma = 0
  for (let dx = -radius + 2; dx <= radius - 2; dx += 1) maxChroma = Math.max(maxChroma, chroma(pixelAt(img, box, pos!.x + dx, noteY)))
  expect(maxChroma, `条带上方的命中音符应画出来（咚的强调色），不被物件层的裁切裁掉（圆心 (${pos!.x.toFixed(1)}, ${noteY.toFixed(1)})）`).toBeGreaterThan(60)

  await checkRollClipped(page, '内置外观')
  expect(s.errors, `页面错误:\n${s.errors.join('\n')}`).toEqual([])
  await s.close()
})

test('48f T2：导入旧版皮肤（taikohitcircle + taiko-roll-middle）——鼓卷同样裁在输入鼓右缘以右', async ({ browser }) => {
  test.setTimeout(180_000)
  const s = await newSession(browser)
  const { page } = s
  await importSkin(page, buildOsk({ 'taikohitcircle.png': solid(128, 128, [255, 255, 255]), 'taiko-roll-middle.png': solid(16, 128, [255, 255, 255]) }))
  await startGame(page, mapOsz(-48602))
  await pause(page)
  await checkRollClipped(page, '旧版皮肤')
  expect(s.errors, `页面错误:\n${s.errors.join('\n')}`).toEqual([])
  await s.close()
})
