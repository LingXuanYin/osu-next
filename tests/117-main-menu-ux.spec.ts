// 117：主菜单的 UI/UX 自查条目（`.scratch/rebuild/audit-2026-11-16/findings.md` A-01、A-02、A-04、A-08、A-09、A-10、A-12、A-14、A-16、A-18、A-19、A-20）。
//
// 期望值都从官方源码（pinned-b11b274d）与 osu-framework 缓动的闭式来，不调用产品的实现：
//   单位 u = min(W/1024, (H − 40·s1)/768)，s1 = min(W/1024, H/768)（`OsuGame.cs:940`、`:1103-1110`、`:1722`）；
//   OutElastic / Out / OutQuint / OutExpo 见下面的闭式（framework `DefaultEasingFunction.cs`）。
// 动效的逐帧采样（rAF，performance.now）与帧间隔写进 `OW_ARTIFACT_DIR`（远端 队列 拉回）或本用例的输出目录。
// 时钟：共享 logo 与主菜单的进场 / 退场读可冻结的 `__owHandoffClock`（`tests/helpers/sharedLogo05e.ts`）。
import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { gotoSongSelect } from './helpers/navigation'
import { globalSettled } from './helpers/songSelect43m'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { advanceHandoff, freezeHandoff, installHandoffClock, readLogoFrame, settleFrames, thawHandoff, waitForLogoSettled } from './helpers/sharedLogo05e'

test.setTimeout(120_000)
test.use({ storageState: parallaxOffAtBoot })

const ELASTIC_K = (2 * Math.PI) / 0.3
const outElastic = (p: number): number => 2 ** (-10 * p) * Math.sin((p - 0.075) * ELASTIC_K) + 1 - 2 ** -10 * Math.sin(0.925 * ELASTIC_K) * p
const outExpo = (p: number): number => 1 - 2 ** (-10 * p) + 2 ** -10 * p

function unitFor(w: number, h: number): number {
  const s1 = Math.min(w / 1024, h / 768)
  return Math.min(w / 1024, (h - 40 * s1) / 768)
}

function artifact(info: TestInfo, name: string, data: unknown): void {
  const dir = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '117') : info.outputPath()
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), typeof data === 'string' ? data : JSON.stringify(data, null, 1))
}

/** 帧间隔统计（p50 / p95 / 最大，> 25 ms 的帧数）。 */
function frameStats(times: readonly number[]): { frames: number; p50: number; p95: number; max: number; over25: number } {
  const d = times.slice(1).map((t, i) => t - times[i]!).sort((a, b) => a - b)
  const q = (k: number): number => d[Math.min(d.length - 1, Math.floor(k * d.length))] ?? 0
  return { frames: d.length, p50: q(0.5), p95: q(0.95), max: d[d.length - 1] ?? 0, over25: d.filter((x) => x > 25).length }
}

async function gotoMenuInitial(page: Page): Promise<void> {
  await installHandoffClock(page)
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
  await page.mouse.move(5, 5)
  await expect.poll(async () => (await readLogoFrame(page)).alpha, { timeout: 5_000 }).toBeGreaterThan(0.999)
  await page.waitForSelector('[data-testid="game-wide-flash"]', { state: 'detached', timeout: 5_000 })
}

async function expand(page: Page): Promise<void> {
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.mouse.move(5, 5)
  await waitForLogoSettled(page)
  await page.waitForTimeout(800) // 按钮 150 ms 延迟 + 500 ms 展开
}

interface MotionReading {
  hoverScale: number
  bounceScale: number
  dragX: number
  dragY: number
  amplitudeScale: number
  beatScale: number
  trianglesVelocity: number
}

/** 逐帧采样 `__owLogoMotion()` 与时间戳，持续 `ms`。 */
async function sampleMotion(page: Page, ms: number): Promise<{ t: number; m: MotionReading; w: number }[]> {
  return page.evaluate(
    (dur) =>
      new Promise<{ t: number; m: MotionReading; w: number }[]>((resolve) => {
        const out: { t: number; m: MotionReading; w: number }[] = []
        const read = (window as unknown as { __owLogoMotion?: () => MotionReading }).__owLogoMotion
        const visual = document.querySelector('[data-testid="menu-logo-visual"]')
        const t0 = performance.now()
        const tick = (): void => {
          const t = performance.now()
          out.push({ t, m: read ? read() : ({} as MotionReading), w: visual?.getBoundingClientRect().width ?? NaN })
          if (t - t0 < dur) requestAnimationFrame(tick)
          else resolve(out)
        }
        requestAnimationFrame(tick)
      }),
    ms,
  )
}

for (const vp of [
  { width: 1920, height: 1080 },
  { width: 800, height: 600 },
]) {
  test.describe(`A-01 视口 ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp })
    test('主菜单整块按屏幕单位 u 等比缩放：logo 直径 432.4·s1 / 216.2u、搁板高 100u、按钮宽 160u、提示条宽 620u', async ({ page }, info) => {
      const errors = collectPageErrors(page)
      const u = unitFor(vp.width, vp.height)
      // 131：Initial 态工具栏收起，屏幕层单位是 s1（`OsuGame.cs:1722` 的 toolbarOffset 为 0）；展开、工具栏滑入之后才是 u。
      const s1 = Math.min(vp.width / 1024, vp.height / 768)
      // 134：球径 = 贴图 460 × 0.94 = 432.4 个单位（`OsuLogo.cs:42`、`IntroSequence.cs:21`），TopLevel 再乘 0.5（`ButtonSystem.cs:514`）。
      const ball = 460 * 0.94
      await gotoMenuInitial(page)
      const initial = await waitForLogoSettled(page)
      expect(Math.abs(initial.diameter - ball * s1), `Initial 直径 ${initial.diameter}，应为 ${ball * s1}`).toBeLessThan(0.5)
      await expand(page)
      const geo = await page.evaluate(() => {
        const r = (sel: string): DOMRect => document.querySelector(sel)!.getBoundingClientRect()
        return {
          band: r('.mm-band').height,
          play: r('[data-testid="menu-button-play"]').width,
          settings: r('[data-testid="menu-button-settings"]').width,
          tip: (document.querySelector('[data-testid="menu-tip"]') as HTMLElement).offsetWidth,
        }
      })
      const top = await readLogoFrame(page)
      artifact(info, `A01-geo-${vp.width}.json`, { u, initial, top, geo })
      await page.screenshot({ path: join(process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '117') : info.outputPath(), `A01-expanded-${vp.width}.png`) })
      expect(Math.abs(top.diameter - 0.5 * ball * u), `TopLevel 直径 ${top.diameter}`).toBeLessThan(0.5)
      expect(Math.abs(geo.band - 100 * u), `搁板高 ${geo.band}`).toBeLessThan(1)
      expect(Math.abs(geo.play - 160 * u), `开始游玩宽 ${geo.play}`).toBeLessThan(1)
      expect(Math.abs(geo.settings - 160 * u), `设置宽 ${geo.settings}`).toBeLessThan(1)
      // 310：提示条外宽 原值 520u → 新值 620u。理由：官方 `MenuTipDisplay.cs:63-70`，文本宽 600 + 外边距 10 × 2 = 620。
      expect(Math.abs(geo.tip - 620 * u), `提示条宽 ${geo.tip}`).toBeLessThan(1)
      expect(errors).toEqual([])
    })
  })
}

test('A-02：悬停 500 ms OutElastic 放大到 1.1；按住 1000 ms Out 缩到 0.9；拖动按 len^0.6 跟手，松开 800 ms OutElastic 回原处', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await gotoMenuInitial(page)
  const ball = (await page.getByTestId('menu-logo').boundingBox())!
  const cx = ball.x + ball.width / 2
  const cy = ball.y + ball.height / 2
  const restW = (await page.getByTestId('menu-logo-visual').boundingBox())!.width

  // 悬停：逐帧采样 700 ms，与 OutElastic 闭式比对。
  // 零点取指针进入球的那一刻（页内 `pointerenter` 监听记的 performance.now()，与产品处理同一事件时读的时钟同源）。
  await page.evaluate(() => {
    const w = window as unknown as { __enterT: number | null }
    w.__enterT = null
    document.querySelector('[data-testid="menu-logo"]')!.addEventListener('pointerenter', () => (w.__enterT ??= performance.now()))
  })
  await page.mouse.move(cx, cy)
  const hover = await sampleMotion(page, 700)
  const hoverStart = await page.evaluate(() => (window as unknown as { __enterT: number }).__enterT)
  const hoverErr = hover.map((s) => Math.abs(s.m.hoverScale - (1 + 0.1 * outElastic(Math.min(1, Math.max(0, (s.t - hoverStart) / 500)))))).filter((x) => Number.isFinite(x))
  const hoveredW = (await page.getByTestId('menu-logo-visual').boundingBox())!.width
  // 按住：1000 ms。
  await page.mouse.down()
  await page.waitForTimeout(1100)
  const pressed = await page.evaluate(() => (window as unknown as { __owLogoMotion: () => MotionReading }).__owLogoMotion())
  const pressedW = (await page.getByTestId('menu-logo-visual').boundingBox())!.width
  // 拖动：按住往右下 300 / 80 px。134：球径 432.4 个屏幕单位以后，原来的 150 / 40 px 松开时仍在球上，而 logo 的拖动不挡点击
  // （`OsuLogo.cs:436` `DragBlocksClick => false`，framework `MouseButtonEventManager.cs:130`）⇒ 会点到 logo、展开菜单；拖到球外再松开才是「只拖不点」。
  const DRAG_X = 300
  const DRAG_Y = 80
  await page.mouse.move(cx + DRAG_X, cy + DRAG_Y, { steps: 6 })
  await settleFrames(page, 3)
  const dragged = (await page.getByTestId('menu-logo-visual').boundingBox())!
  const draggedMotion = await page.evaluate(() => (window as unknown as { __owLogoMotion: () => MotionReading }).__owLogoMotion())
  await page.mouse.up()
  await page.waitForTimeout(1000)
  const back = (await page.getByTestId('menu-logo-visual').boundingBox())!
  artifact(info, 'A02-logo-interaction.json', { restW, hoveredW, pressedW, pressed, dragged, draggedMotion, back, hover, hoverStats: frameStats(hover.map((s) => s.t)), hoverMaxErr: Math.max(...hoverErr) })

  // 节拍与振幅会让球在 ±1% 里起伏（静息 60 BPM），宽度比较留 1.5%。
  expect(hoveredW / restW, `悬停后宽度比 ${hoveredW / restW}`).toBeGreaterThan(1.1 * 0.985)
  expect(Math.max(...hoverErr), '悬停缩放与 OutElastic 闭式的最大偏差（采样时刻与产品时钟同为 performance.now，偏差来自一帧以内的时刻差）').toBeLessThan(0.03)
  expect(Math.abs(pressed.bounceScale - 0.9), `按住 1.1 s 后的按下缩放 ${pressed.bounceScale}`).toBeLessThan(1e-3)
  expect(pressedW / hoveredW, `按下后宽度比 ${pressedW / hoveredW}`).toBeLessThan(0.9 * 1.015)
  // 拖动：屏幕 (DRAG_X, DRAG_Y)，logo 本地单位 = 球径 / 432.4，位移 = 悬停 × 单位 × (len/单位)^0.6 的方向分量。
  const unitPx = ball.width / (460 * 0.94)
  const len = Math.hypot(DRAG_X, DRAG_Y) / unitPx
  const wantPx = draggedMotion.hoverScale * unitPx * len ** 0.6
  const gotPx = Math.hypot(dragged.x + dragged.width / 2 - cx, dragged.y + dragged.height / 2 - cy)
  expect(Math.abs(gotPx - wantPx), `拖动位移 ${gotPx} px，应为 ${wantPx} px`).toBeLessThan(1.5)
  expect(Math.hypot(back.x + back.width / 2 - cx, back.y + back.height / 2 - cy), '松开 1 s 后回到原处').toBeLessThan(1)
  expect(errors).toEqual([])
})

test('A-09 / A-14：球随节拍「快压慢弹」（60 ms 压到 1 − 0.02·adj，再两拍 OutQuint 回弹）；球面有 12 个 TrianglesV2 三角，拍上提速', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await gotoMenuInitial(page)
  // 静息：没有曲目，60 BPM 默认拍（`BeatSyncedContainer` 的 idle 拍），amp = 0.4 ⇒ 最低 0.992。
  const samples = await sampleMotion(page, 2300)
  const ballW = samples.map((s) => s.w)
  const beat = samples.map((s) => s.m.beatScale)
  const minBeat = Math.min(...beat)
  // 快压慢弹：从最近的 1 走到最低点用时约 60 ms，从最低点回弹 90% 用时远长于它（OutQuint 两拍：1 − 0.1^0.2 = 0.37 × 2000 ≈ 740 ms）。
  // 取第一个波谷的局部最低点（不取全局最低：各拍波谷随采样相位差几个万分之一，全局最低若落在窗口末尾那一拍，回弹会被窗口截断）。
  let iMin = beat.findIndex((v) => v < 1 - 0.5 * (1 - minBeat))
  while (iMin < beat.length - 1 && beat[iMin + 1]! < beat[iMin]!) iMin++
  let iStart = iMin
  while (iStart > 0 && beat[iStart - 1]! > beat[iStart]! + 1e-6) iStart--
  let iBack = iMin
  while (iBack < beat.length - 1 && beat[iBack]! < 1 - 0.1 * (1 - minBeat)) iBack++
  const attackMs = samples[iMin]!.t - samples[iStart]!.t
  const releaseMs = samples[iBack]!.t - samples[iMin]!.t
  const tri = await page.evaluate(() => {
    const host = document.querySelector('[data-testid="menu-logo-ball"] [data-triangles]') as HTMLElement | null
    if (!host) return null
    return { count: Number(host.dataset.count), thickness: host.dataset.thickness, scaleAdjust: host.dataset.scaleAdjust, rates: host.getAnimations({ subtree: true }).map((a) => a.playbackRate) }
  })
  const velocities = samples.map((s) => s.m.trianglesVelocity)
  artifact(info, 'A09-beat.json', { minBeat, attackMs, releaseMs, ballW, beat, velocities, tri, stats: frameStats(samples.map((s) => s.t)) })
  expect(Math.max(...ballW) / Math.min(...ballW), '球的屏幕宽度随拍变化（此前是空层在缩放，球恒定）').toBeGreaterThan(1.004)
  expect(Math.abs(minBeat - 0.992), `最低点 ${minBeat}`).toBeLessThan(0.002)
  expect(attackMs, `压缩用时 ${attackMs} ms`).toBeLessThan(120)
  expect(releaseMs, `回弹用时 ${releaseMs} ms`).toBeGreaterThan(300)
  expect(tri, '球里有三角纹').not.toBeNull()
  expect(tri!.count).toBe(12)
  expect(tri!.thickness).toBe('0.009')
  expect(tri!.scaleAdjust).toBe('3')
  // 没有曲目时 Damp 底数 0.9（每毫秒），提速在一帧之内就落回大半：只要求拍上看得到高出静息速度 0.5。
  expect(Math.max(...velocities), '拍上提速（+0.4×3，随即快速回落）').toBeGreaterThan(0.52)
  expect(new Set(tri!.rates.map((r) => r.toFixed(3))).size, '三角的动画速度跟着 Velocity（所有三角同一个值）').toBe(1)
  expect(errors).toEqual([])
})

test('A-08：Impact 环不在球的遮罩里，从球边（0.94）扩到 1.12，环宽是 10 个 logo 本地单位', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await gotoMenuInitial(page)
  const ballBox = (await page.getByTestId('menu-logo').boundingBox())!
  await freezeHandoff(page)
  await page.getByTestId('menu-logo').click()
  // 补间的起点是输入之后的第一帧读到的冻结时刻（官方也是在处理输入的那一帧起变换）；先让这一帧走完再推进，
  // 否则低刷新率下（本机 32 Hz）推进先于这一帧，读数整体晚一帧。
  await settleFrames(page, 2)
  await advanceHandoff(page, 200 + 125) // Impact 在 200 ms 处开始，取它的一半
  const r = await page.evaluate(() => {
    const impact = document.querySelector('.menu-logo-impact') as HTMLElement
    const clips: string[] = []
    for (let el = impact.parentElement; el && !el.classList.contains('shared-logo-layer'); el = el.parentElement) {
      const cs = getComputedStyle(el)
      if (cs.overflow !== 'visible' || cs.clipPath !== 'none') clips.push(`${el.className}:${cs.overflow}`)
    }
    const ir = impact.getBoundingClientRect()
    const br = document.querySelector('[data-testid="menu-logo-ball"]')!.getBoundingClientRect()
    return { clips, impactW: ir.width, ballW: br.width, border: parseFloat(getComputedStyle(impact).borderTopWidth), alpha: Number(getComputedStyle(impact).opacity) }
  })
  await page.screenshot({ path: join(process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '117') : info.outputPath(), 'A08-impact-half.png'), clip: { x: ballBox.x - 60, y: ballBox.y - 60, width: ballBox.width + 120, height: ballBox.height + 120 } })
  await thawHandoff(page)
  artifact(info, 'A08-impact.json', r)
  expect(r.clips, 'Impact 环的祖先（到共享层为止）没有裁剪').toEqual([])
  // ripple 是加法拷贝（官方 `OsuLogo.cs:142` `Blending.Additive`）：圆盘的 `plus-lighter` 要对页面相加，它到共享层之间的祖先不得成为隔离组
  // （`transform`、`opacity < 1`、`filter`、`isolation` 都会让它只在组内相加、再按普通 alpha 压到页面上）。
  const rippleIsolators = await page.evaluate(() => {
    const disc = document.querySelector('.menu-logo-ripple-disc') as HTMLElement
    const out: string[] = []
    for (let el = disc.parentElement; el && !el.classList.contains('shared-logo-layer'); el = el.parentElement) {
      const cs = getComputedStyle(el)
      if (cs.transform !== 'none' || Number(cs.opacity) < 1 || cs.filter !== 'none' || cs.isolation === 'isolate') {
        out.push(`${el.className}: transform ${cs.transform}, opacity ${cs.opacity}, filter ${cs.filter}, isolation ${cs.isolation}`)
      }
    }
    return { out, blend: getComputedStyle(disc).mixBlendMode }
  })
  expect(rippleIsolators.blend).toBe('plus-lighter')
  expect(rippleIsolators.out, 'ripple 圆盘到共享层之间没有隔离组').toEqual([])
  // 半程缩放 0.94 + 0.18 × 0.5 = 1.03，环盒 = 球 / 0.94 × 1.03（球此时已在缩向 0.5，比值不变）。
  expect(Math.abs(r.impactW / r.ballW - 1.03 / 0.94), `环 / 球 = ${r.impactW / r.ballW}`).toBeLessThan(0.02)
  expect(r.alpha, '半程 FadeOutFromOne(In)：1 − 0.25').toBeCloseTo(0.75, 2)
  expect(errors).toEqual([])
})

test('A-16：Esc 收起时 logo 先原地停 150 ms，再 800 ms OutExpo 回屏心、scale 1', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await gotoMenuInitial(page)
  await expand(page)
  const top = await readLogoFrame(page)
  await freezeHandoff(page)
  await page.keyboard.press('Escape')
  await settleFrames(page, 2) // 同 A-08：收起补间的起点落在 Esc 之后第一帧
  await advanceHandoff(page, 140)
  const at140 = await readLogoFrame(page)
  await advanceHandoff(page, 410) // 550：延迟后 400 ms
  const at550 = await readLogoFrame(page)
  await thawHandoff(page)
  artifact(info, 'A16-collapse.json', { top, at140, at550 })
  expect(Math.abs(at140.scale - top.scale), `140 ms 时 scale ${at140.scale}（应仍是 ${top.scale}）`).toBeLessThan(1e-6)
  expect(Math.abs(at140.cx - top.cx), '140 ms 时 cx 未动').toBeLessThan(0.01)
  expect(Math.abs(at550.scale - (0.5 + 0.5 * outExpo(400 / 800))), `550 ms 时 scale ${at550.scale}`).toBeLessThan(1e-3)
  expect(errors).toEqual([])
})

test('A-10 / A-20：展开态按钮没有浏览器默认底色；焦点环画在斜切填充上，按钮还没长出来时不画', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await gotoMenuInitial(page)
  await expand(page)
  const bg = await page.evaluate(() => ['play', 'settings'].map((r) => getComputedStyle(document.querySelector(`[data-testid="menu-button-${r}"]`)!).backgroundColor))
  expect(bg, '按钮自己的底色').toEqual(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'])
  // 键盘把焦点移到「设置」：环在填充上，按钮矩形盒本身不画环。
  await page.keyboard.press('ArrowLeft')
  const ring = await page.evaluate(() => {
    const b = document.querySelector('[data-testid="menu-button-settings"]') as HTMLElement
    const fill = b.querySelector('.mm-button-fill') as HTMLElement
    return { focused: document.activeElement === b, button: getComputedStyle(b).outlineStyle, fill: getComputedStyle(fill).outlineStyle }
  })
  const row = (await page.locator('.mm-row').boundingBox())!
  await page.screenshot({ path: join(process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '117') : info.outputPath(), 'A20-focus-ring.png'), clip: { x: row.x + row.width / 2 - 260, y: row.y + row.height / 2 - 80, width: 520, height: 160 } })
  expect(ring).toEqual({ focused: true, button: 'none', fill: 'solid' })
  // Esc 收起，再用鼠标点 logo：展开的头 150 ms 按钮宽 0，焦点已在「开始游玩」上，此时不画环。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await waitForLogoSettled(page)
  await page.getByTestId('menu-logo').click()
  const early = await page.evaluate(() => {
    const b = document.querySelector('[data-testid="menu-button-play"]') as HTMLElement
    const fill = b.querySelector('.mm-button-fill') as HTMLElement
    return { focused: document.activeElement === b, width: b.getBoundingClientRect().width, button: getComputedStyle(b).outlineStyle, fill: getComputedStyle(fill).outlineStyle }
  })
  artifact(info, 'A10-A20.json', { bg, ring, early })
  expect(early.focused, '焦点已送到「开始游玩」').toBe(true)
  expect(early.width, '此刻按钮还没长出来').toBeLessThan(50)
  expect({ button: early.button, fill: early.fill }).toEqual({ button: 'none', fill: 'none' })
  expect(errors).toEqual([])
})

test('A-12：展开态按 P 进选歌页；按 O / S 打开设置', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMenuInitial(page)
  await expand(page)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('o')
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.keyboard.press('s')
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('p')
  await expect(page.getByTestId('song-select')).toBeVisible()
  expect(errors).toEqual([])
})

test('A-04 / A-18：从选歌页按 Esc 回主菜单，第一帧背景就在（只淡入菜单内容）；跑马灯 4000 ms 开始淡出', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await installHandoffClock(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'ticker-117.osz',
    mimeType: 'application/octet-stream',
    buffer: buildMenuTestOsz({ 'a.osu': buildMenuTestOsu({ setId: 117001, version: 'A', previewTimeMs: 500, lastObjectTimeMs: 20000, title: 'Ticker 117' }) }, toneWav(25)),
  })
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 10_000 })
  await page.getByTestId('beatmap-set').first().click()
  await globalSettled(page)
  // 跑马灯的 is-visible 什么时候挂上、什么时候撤：页内记时刻（MutationObserver）。
  await page.evaluate(() => {
    const w = window as unknown as { __tk: { on: number | null; off: number | null } }
    w.__tk = { on: null, off: null }
    new MutationObserver(() => {
      const el = document.querySelector('[data-testid="menu-ticker"]')
      if (!el) return
      if (el.classList.contains('is-visible') && w.__tk.on === null) w.__tk.on = performance.now()
      if (!el.classList.contains('is-visible') && w.__tk.on !== null && w.__tk.off === null) w.__tk.off = performance.now()
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true })
  })
  await freezeHandoff(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await settleFrames(page, 3)
  const t0 = await page.evaluate(() => {
    const stage = document.querySelector('[data-testid="main-menu"]') as HTMLElement
    const content = stage.querySelector('.mm-content') as HTMLElement | null
    return { stage: getComputedStyle(stage).opacity, content: content ? getComputedStyle(content).opacity : null, select: document.querySelectorAll('[data-testid="song-select"]').length }
  })
  const shot = await page.screenshot({ path: join(process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '117') : info.outputPath(), 'A04-resume-t0.png') })
  void shot
  await thawHandoff(page)
  expect(t0.stage, '整屏（含背景）不再从 0 淡入').toBe('1')
  expect(t0.content, '菜单内容从 0 淡入').toBe('0')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __tk: { off: number | null } }).__tk.off), { timeout: 8_000 }).not.toBeNull()
  const tk = await page.evaluate(() => (window as unknown as { __tk: { on: number; off: number } }).__tk)
  artifact(info, 'A04-A18.json', { t0, ticker: tk, fadeOutAfterMs: tk.off - tk.on })
  expect(Math.abs(tk.off - tk.on - 4000), `跑马灯在显示后 ${tk.off - tk.on} ms 开始淡出`).toBeLessThan(150)
  expect(errors).toEqual([])
})

test.describe('A-19 视口 1280×720', () => {
  test.use({ viewport: { width: 1280, height: 720 } })
  test('提示换上（挂载、开关由关变开）时先 600 ms 不可见、再 800 ms 淡入弹出，停 1000 + 80 × 字数 后 2000 ms 淡出；折行时各行等长', async ({ page }, info) => {
    const errors = collectPageErrors(page)
    await gotoMenuInitial(page)
    const read = (): Promise<{ text: string; raw: string; duration: number | null; lines: number[] }> =>
      page.evaluate(() => {
        const el = document.querySelector('[data-testid="menu-tip"]') as HTMLElement
        const anims = el.getAnimations()
        const duration = anims.length > 0 ? Number(anims[0]!.effect?.getComputedTiming().duration ?? NaN) : null
        // 310：标题行与正文分行（官方 `AddParagraph`），标题行单独占一行；折行只看正文，标题行不计入「各行等长」。
        const body = el.querySelector<HTMLElement>('.mm-tip-body') ?? el
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
        const rows = new Map<number, number>()
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const s = n.textContent ?? ''
          for (let i = 0; i < s.length; i++) {
            if (/\s/.test(s[i]!)) continue
            const range = document.createRange()
            range.setStart(n, i)
            range.setEnd(n, i + 1)
            const r = range.getBoundingClientRect()
            if (r.width < 0.5) continue
            const k = Math.round(r.top / 4)
            rows.set(k, (rows.get(k) ?? 0) + 1)
          }
        }
        // 310 改（原值：正文 = 卡片文字去掉加粗的标题与分隔符；新值：正文 = `.mm-tip-body` 的文字）。理由：标题与分隔符现在在标题行里，
        // 正文单独一块；envelope 的时长按正文字数（`tipEnvelopeKeyframes(tip.length)`），与这里的 `wantDuration` 对得上。
        const text = body.textContent ?? ''
        return { text, raw: el.textContent ?? '', duration, lines: [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c) }
      })
    // 官方换条只发生在挂载与开关由关变开时（`MenuTipDisplay.cs:79`）：关掉、等卡片卸载，再打开让卡片重新挂载，从新卡片的动画起点逐帧采样不透明度。
    // 随机可能抽到同一条，所以判据不依赖「文字变了」，只认「出现了一张新卡片」。
    // 新卡片的时刻由页面里的 MutationObserver 抓：卡片挂载与动画创建在同一次 Svelte 刷新里，观察者回调在其后的微任务里，动画此时已经在了；
    // 采样在回调里同步起步（动画若还没挂上就等下一帧再取）。用 expect.poll 等的话间隔会拉长到 1 s，晚看到时 600 ms 之前的帧已经过去，「采到了 600 ms 之前的帧」就红。
    const first = await read()
    await page.evaluate(() => (window as unknown as { __owSetMenuTips: (v: boolean) => void }).__owSetMenuTips(false))
    await expect(page.getByTestId('menu-tip')).toHaveCount(0)
    const samples = await page.evaluate(
      () =>
        new Promise<{ t: number; a: number; s: string }[]>((resolve, reject) => {
          const out: { t: number; a: number; s: string }[] = []
          const giveUp = setTimeout(() => {
            observer.disconnect()
            reject(new Error('8 s 内没有出现新的提示卡片'))
          }, 8_000)
          const sample = (el: HTMLElement, anim: Animation): void => {
            out.push({ t: Number(anim.currentTime ?? NaN), a: Number(getComputedStyle(el).opacity), s: getComputedStyle(el).transform })
            if (out.length < 200 && Number(anim.currentTime ?? 0) < 1600) requestAnimationFrame(() => sample(el, anim))
            else resolve(out)
          }
          const start = (el: HTMLElement): void => {
            const anim = el.getAnimations()[0]
            if (anim) sample(el, anim)
            else requestAnimationFrame(() => start(el))
          }
          const observer = new MutationObserver(() => {
            const el = document.querySelector<HTMLElement>('[data-testid="menu-tip"]')
            if (!el) return
            observer.disconnect()
            clearTimeout(giveUp)
            start(el)
          })
          observer.observe(document.body, { childList: true, subtree: true })
          ;(window as unknown as { __owSetMenuTips: (v: boolean) => void }).__owSetMenuTips(true)
        }),
    )
    const now = await read()
    // 「提示」标题与分隔符之外的正文字数（官方 `tip.ToString().Length`）。
    const wantDuration = 600 + 1000 + 80 * now.text.length + 2000
    artifact(info, 'A19-tip.json', { first, now, wantDuration, samples, stats: frameStats(samples.map((s) => s.t)) })
    expect(now.duration, `包络时长 ${now.duration}，应为 ${wantDuration}`).toBeCloseTo(wantDuration, 0)
    const before600 = samples.filter((s) => s.t < 580)
    expect(before600.length, '采到了 600 ms 之前的帧').toBeGreaterThan(0)
    expect(Math.max(...before600.map((s) => s.a)), '600 ms 之前不可见').toBeLessThan(0.01)
    const inMid = samples.filter((s) => s.t > 950 && s.t < 1050)
    if (inMid.length > 0) expect(Math.abs(inMid[0]!.a - (1 - (1 - (inMid[0]!.t - 600) / 800) ** 5)), '淡入是 OutQuint').toBeLessThan(0.03)
    if (now.lines.length > 1) {
      expect(Math.min(...now.lines) / Math.max(...now.lines), `各行字数 ${JSON.stringify(now.lines)}`).toBeGreaterThan(0.5)
    }
    expect(errors).toEqual([])
  })
})
