// 39k：mania 旧版舞台组件（舞台边、判定线 hint、舞台前景、键位区、列光、打击光、长条光、小节线）、舞台竖直裁切（D412）、谱面皮肤回落（D312）的端到端 spec。
//
// 复跑：`node tools/local/e2e.mjs 39k 42123 --gpu --trace off tests/39k-mania-legacy-stage.spec.ts`。
//
// **从真实入口进**：设置页导入现画的 `.osk`（贴图是纯色 PNG，文件名纯 ASCII），选歌页导入现造的 mania `.osz`，开局；按键用真实键盘（4K 的 d f j k）。
// 夹具与像素读取见 `tests/helpers/skin39k.ts`。**判据以画布像素为准**，钩子 `window.__owManiaLegacy` / `__owManiaScroll` 是结构对照（`expect.soft`）。
// 动画的数值（淡入淡出时长、帧长、缩放公式）由 `src/modes/mania/ManiaPlayfieldRenderer.legacyPieces.test.mts` 等单测对照官方字面值，这里不重复。
//
// 坐标：逻辑框架 1024×768，4K 单舞台列宽 48、舞台 416..608（宽 192）、列中心 440 / 488 / 536 / 584；旧版舞台留白 0，舞台 y 从 0 到 768，下行判定线 643.2，上行 124.8。
// 键位区图 40×200（上半透明、下半不透明红）：不透明部分在图的下 100 行，贴列底往上画时占 y 668..768；若仍贴判定线往下画则占 743.2 起，(440, 700) 读不到红。
//
// 按键驱动的列光与键位区按下态走 25e 的入口（`Gameplay.svelte` 把 ruleset 的输入通知转给渲染器的 `onRulesetInput`），用真实键盘按 d。

import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { seekToTrackTime, waitForNextRenderFrame, waitUntilTrackTime } from './helpers/gameplayReady'
import {
  bottomHalf,
  buildOsk,
  buildOsz,
  closeSettings,
  importOsk,
  importOszAndStart,
  isColour,
  openSettings,
  pixelAt,
  pixelAtCss,
  readLegacy,
  readScroll,
  skinIni,
  solid,
  stageShot,
  type Rgb,
} from './helpers/skin39k'

test.setTimeout(90_000)

const EDGE_LEFT: Rgb = [255, 128, 0]
const EDGE_RIGHT: Rgb = [0, 200, 255]
const HINT: Rgb = [255, 0, 255]
const FOREGROUND: Rgb = [255, 255, 0]
const KEY_UP: Rgb = [220, 0, 0]
const KEY_DOWN: Rgb = [0, 0, 220]
const LIGHT_TINT: Rgb = [0, 255, 0]
const HOLD_BODY: Rgb = [255, 0, 128]
// 81：这条长条没有按（头在 3000 判 Miss），官方旧版身体从头漏那一刻起 60 ms 内乘上 DarkGray（169/255，`LegacyBodyPiece.cs:173-179`），读数在 3600，早已暗到底。
const HOLD_BODY_DIMMED: Rgb = [Math.round((HOLD_BODY[0] * 169) / 255), Math.round((HOLD_BODY[1] * 169) / 255), Math.round((HOLD_BODY[2] * 169) / 255)]

const KEY_FILES = {
  'mania-key1.png': bottomHalf(40, 200, KEY_UP),
  'mania-key1D.png': bottomHalf(40, 180, KEY_DOWN),
  'mania-key2.png': bottomHalf(40, 200, KEY_UP),
  'mania-key2D.png': bottomHalf(40, 180, KEY_DOWN),
}

/** 带齐旧版舞台组件贴图的皮肤。 */
function fullOsk(extraMania: readonly string[] = [], extraFiles: Record<string, Uint8Array> = {}): Buffer {
  return buildOsk(skinIni(['ColourLight1: 0,255,0', 'ColourBarline: 0,255,0', ...extraMania]), {
    ...KEY_FILES,
    'mania-stage-left.png': solid(20, 100, EDGE_LEFT),
    'mania-stage-right.png': solid(20, 100, EDGE_RIGHT),
    'mania-stage-hint.png': solid(100, 20, HINT),
    'mania-stage-bottom.png': solid(60, 40, FOREGROUND),
    'mania-stage-light.png': solid(30, 200, [255, 255, 255]),
    'lightingN.png': solid(60, 60, [255, 255, 255]),
    ...extraFiles,
  })
}

const TAP_COL0_AT_4000 = '64,192,4000,1,0,0:0:0:0:'

/** 设置页导入皮肤、可选地改滚动方向，回选歌页，导入谱面开局。 */
async function startWithSkin(page: Page, osk: Buffer | null, osz: Buffer, direction: 'down' | 'up' = 'down'): Promise<void> {
  await gotoSongSelect(page)
  await openSettings(page)
  if (osk) await importOsk(page, osk)
  if (direction === 'up') await selectOption(page.getByTestId('settings-mania-scroll-direction'), 'up')
  await closeSettings(page)
  await importOszAndStart(page, osz)
}

/** 音符在判定线上方、还没被判定的位置（谱面时间 3600，音符 4000）；等两帧让画布反映新时间。 */
async function seekToApproach(page: Page): Promise<void> {
  await seekToTrackTime(page, 3600)
  await waitForNextRenderFrame(page)
  await waitForNextRenderFrame(page)
}

test('下行：舞台边、判定线 hint、舞台前景、键位区（贴舞台底往上画、盖在音符之上）、旧版小节线都按皮肤画在画布上', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithSkin(page, fullOsk(), buildOsz([TAP_COL0_AT_4000]))
  await seekToApproach(page)
  // 小节线读数随谱面时间走（见下面「小节线」一段），所以趁 seek 刚落定先读；截图与逐像素读取在 Node 一侧要花几百毫秒，谱面时间在页面里照走。
  const scroll = await readScroll(page)
  const shot = await stageShot(page)

  // 舞台边：两侧各一张，纵向铺满舞台高（0 到 768）。
  for (const y of [10, 300, 700, 758]) {
    expect(isColour(pixelAt(shot, 406, y), EDGE_LEFT), `左舞台边 y=${y}`).toBe(true)
    expect(isColour(pixelAt(shot, 618, y), EDGE_RIGHT), `右舞台边 y=${y}`).toBe(true)
  }
  // 判定线 hint：中心在判定线上（643.2），列中心处读到 hint 的颜色。
  expect(isColour(pixelAt(shot, 440, 634), HINT), 'hint（判定线上方）').toBe(true)
  expect(isColour(pixelAt(shot, 440, 653), HINT), 'hint（判定线下方）').toBe(true)
  // 键位区：不透明部分占 y 668..768（贴列底往上画）。(440, 700) 与 (440, 760) 是键图的红；贴判定线往下画时 (440, 700) 读不到红。
  expect(isColour(pixelAt(shot, 440, 700), KEY_UP), '键图：(440, 700)').toBe(true)
  expect(isColour(pixelAt(shot, 440, 760), KEY_UP), '键图：(440, 760)').toBe(true)
  expect(isColour(pixelAt(shot, 440, 660), KEY_UP), '键图的透明上半不盖住 hint').toBe(false)
  // 舞台前景（60×40 放大 1.6 倍，居中贴舞台底，在键位区之上）：(488, 740) 在列 1 的键图与前景重叠处，读到前景的黄。
  expect(isColour(pixelAt(shot, 488, 740), FOREGROUND), '舞台前景').toBe(true)
  expect(isColour(pixelAt(shot, 440, 740), FOREGROUND), '列 0 在前景（x 464..560）之外').toBe(false)

  const legacy = await readLegacy(page)
  expect.soft(legacy.components).toBe(true)
  expect.soft(legacy.source).toBe('user')
  expect.soft(legacy.version).toBe(2.5)
  expect.soft(legacy.keyArea?.layer).toBe('above')
  expect.soft(legacy.keyArea?.strips[0]?.anchorY).toBe(1)
  expect.soft(legacy.stage?.hitTarget[0]?.hint.visible).toBe(true)
  // 小节线：皮肤的 ColourBarline。读数在上面 seek 之后立刻取的：夹具每 2000 ms 一条线（时间点 0,500,4/4），seek 到 3600，音符线在 4000，
  // 过线后 150 ms 淡出（D409），下一条（6000）在谱面时间约 4570 才进入滚动窗口——约 4150 到 4570 之间读数里一条线也没有。
  // 谱面时间在页面里照走，截图加逐像素读取之后再读就可能落进这段空窗（本机 CPU 限速 3 倍时读在 4421，0 条；远端门禁 S18 红在这里）。
  expect.soft(scroll.barLines.length).toBeGreaterThan(0)
  for (const bar of scroll.barLines) expect.soft(bar.tint, '旧版小节线颜色取 ColourBarline').toBe(0x00ff00)
  expect(errors).toEqual([])
})

test('上行：键位区贴舞台顶并翻转、舞台前景贴舞台顶、hint 绕判定线（124.8）翻转；舞台边不变', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithSkin(page, fullOsk(), buildOsz([TAP_COL0_AT_4000]), 'up')
  await seekToApproach(page)
  const shot = await stageShot(page)

  expect(isColour(pixelAt(shot, 406, 300), EDGE_LEFT), '左舞台边（上行不变）').toBe(true)
  expect(isColour(pixelAt(shot, 618, 300), EDGE_RIGHT), '右舞台边（上行不变）').toBe(true)
  // 键图翻转后不透明部分在 y 0..100。
  expect(isColour(pixelAt(shot, 440, 40), KEY_UP), '上行键图：(440, 40)').toBe(true)
  expect(isColour(pixelAt(shot, 440, 4), KEY_UP), '上行键图：(440, 4)').toBe(true)
  // 键图透明部分之下是 hint（中心 124.8）。
  expect(isColour(pixelAt(shot, 440, 133), HINT), 'hint：判定线下方').toBe(true)
  expect(isColour(pixelAt(shot, 440, 116), HINT), 'hint：判定线上方').toBe(true)
  // 舞台前景贴舞台顶（y 0..64，x 464..560）。
  expect(isColour(pixelAt(shot, 488, 30), FOREGROUND), '上行舞台前景').toBe(true)
  expect(isColour(pixelAt(shot, 488, 740), FOREGROUND), '舞台底不再有前景').toBe(false)

  const legacy = await readLegacy(page)
  expect.soft(legacy.keyArea?.strips[0]?.scaleSign).toBe(-1)
  expect(errors).toEqual([])
})

test('高于 4:3 的窗口（48i）：内容框照官方填满画布，旧版舞台从画布顶铺到画布底，物件裁切（D412）跟着舞台走，很长的长条身体一直画到画布顶，判定线跟着内容框底边走', async ({ page }) => {
  const errors = collectPageErrors(page)
  // 宽高比 1000 / 900 ≈ 1.11，在 1 与 4/3 之间：走 Minimum（D397 的 Maximum 只管竖屏单舞台）。官方 `ManiaPlayfieldAdjustmentContainer.cs:54-60` 与
  // framework `DrawSizePreservingFillContainer.cs:44-70`：缩放 = min(W/1024, H/768)，内容框 = 画布 / 缩放，不留边。
  // 改前（1024×768 的框居中、上下留边）舞台上方有约 75 px 的空白，舞台顶下不到画布顶；D412 原先的「舞台上缘之外没有身体」量的就是这段空白，
  // 照官方它不存在了，裁切边就是画布边。物件裁切本身在内置外观上另有 20j 的像素对照（裁切边 [30, 738] 以上不变）。
  await page.setViewportSize({ width: 1000, height: 900 })
  const bodies = { 'mania-note1L.png': solid(40, 40, HOLD_BODY) }
  // 长条 3000 到 12000：3600 时头早过了判定线、尾远在画面之上，身体从判定线一直铺到舞台顶。
  await startWithSkin(page, fullOsk([], bodies), buildOsz(['64,192,3000,128,0,12000:0:0:0:0:']))
  await seekToApproach(page)
  const shot = await stageShot(page)
  const box = { width: shot.png.width / shot.sx, height: shot.png.height / shot.sy }
  const aspect = box.width / box.height
  expect(aspect > 1 && aspect < 4 / 3, `窗口应当高于 4:3 但不是竖屏（宽高比 ${aspect}）`).toBe(true)
  // 手算：gs = min(W/1024, H/768)；内容框高 = H / gs（1000×900 时 0.9765625、921.6）；下行判定线 = 内容框高 − 124.8（796.8）→ 画布 (H/gs − 124.8) × gs。
  const gs = Math.min(box.width / 1024, box.height / 768)
  const frameHeight = box.height / gs
  expect(frameHeight, '内容框比 768 高').toBeGreaterThan(768 + 40)
  const scroll = await readScroll(page)
  expect(Math.abs(scroll.hitLineY - (frameHeight - 124.8) * gs), `判定线 y=${scroll.hitLineY}，应为 ${(frameHeight - 124.8) * gs}`).toBeLessThan(0.5)
  const legacy = await readLegacy(page)
  expect(legacy.noteClip, '旧版组件启用时音符层挂着裁切').not.toBeNull()
  expect(Math.abs(legacy.noteClip!.top - 0), `裁切上沿 = 舞台顶 = 画布顶（实际 ${legacy.noteClip!.top}）`).toBeLessThan(0.5)
  expect(Math.abs(legacy.noteClip!.bottom - box.height), `裁切下沿 = 舞台底 = 画布底（实际 ${legacy.noteClip!.bottom}）`).toBeLessThan(0.5)
  const columnX = shot.ox + 440 * shot.gs
  // 画布顶下 2 px 与舞台顶下 20 个逻辑单位都读得到身体：舞台顶就是画布顶（改前这里是留白，读不到）。
  for (const y of [2, 20 * gs]) {
    const p = pixelAtCss(shot, columnX, y)
    expect(isColour(p, HOLD_BODY_DIMMED, 70), `画布 y=${y} 处应有长条身体（头漏之后的 DarkGray 染色）：${p.join(',')}`).toBe(true)
  }
  expect(errors).toEqual([])
})

interface Sample {
  t: number
  explosions: Array<{ column: number; x: number; y: number; width: number; alpha: number; additive: boolean }>
  holdLights: Array<{ column: number; x: number; y: number; width: number; alpha: number; additive: boolean }>
  columnLights: Array<{ column: number; alpha: number }>
  strips: Array<{ column: number; height: number }>
}

/** 页内逐帧采样钩子读数（打击光 200 ms 一闪而过，按需读不可靠）。 */
async function startSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __k39: { running: boolean; samples: unknown[] }
      __owManiaLegacy?: () => { stage: { explosions: Array<{ visible: boolean }>; holdLights: Array<{ visible: boolean }>; columnLights: Array<{ visible: boolean }> } | null; keyArea: { strips: unknown[] } | null }
      __owManiaScroll?: () => { trackTimeMs: number }
    }
    w.__k39 = { running: true, samples: [] }
    const tick = (): void => {
      if (!w.__k39.running) return
      const legacy = w.__owManiaLegacy?.()
      const stage = legacy?.stage
      w.__k39.samples.push({
        t: w.__owManiaScroll?.().trackTimeMs ?? -1, // 渲染器最近一帧用的游玩时刻，样本里的各读数就是在这个时刻画的
        explosions: (stage?.explosions ?? []).filter((e) => e.visible),
        holdLights: (stage?.holdLights ?? []).filter((e) => e.visible),
        columnLights: (stage?.columnLights ?? []).filter((e) => e.visible),
        strips: legacy?.keyArea?.strips ?? [],
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

async function stopSampler(page: Page): Promise<Sample[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __k39: { running: boolean; samples: unknown[] } }
    w.__k39.running = false
    return w.__k39.samples as never
  })
}

test('命中与按住（真实键盘）：打击光中心在判定线上、加色，200 ms 内消失；长条光按住期间满亮，松开后消失', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page) // waitUntilTrackTime 要读真实的音轨时间
  await startWithSkin(page, fullOsk([], { 'lightingL.png': solid(50, 50, [255, 255, 255]) }), buildOsz([TAP_COL0_AT_4000, '192,192,4600,128,0,5400:0:0:0:0:']))
  const frame = await stageShot(page)
  const hitLineY = frame.oy + 643.2 * frame.gs
  await seekToTrackTime(page, 3930)
  await startSampler(page)
  await page.keyboard.down('d')
  await page.keyboard.up('d')
  await waitUntilTrackTime(page, 4560)
  await page.keyboard.down('f')
  await waitUntilTrackTime(page, 5000)
  await waitUntilTrackTime(page, 5380)
  await page.keyboard.up('f')
  await waitUntilTrackTime(page, 5800)
  const samples = await stopSampler(page)

  // 打击光：列 0 的单点在 4000 附近命中。
  const tapSamples = samples.filter((s) => s.explosions.some((e) => e.column === 0))
  expect(tapSamples.length, '单点命中应出打击光').toBeGreaterThan(0)
  const peak = Math.max(...tapSamples.map((s) => s.explosions.find((e) => e.column === 0)!.alpha))
  expect(peak, '打击光淡入应达到可见强度').toBeGreaterThan(0.4)
  const e0 = tapSamples[0]!.explosions.find((e) => e.column === 0)!
  expect(Math.abs(e0.y - hitLineY), '打击光中心在判定线上').toBeLessThan(1.5)
  expect(Math.abs(e0.x - (frame.ox + 440 * frame.gs)), '打击光中心在列 0 中心').toBeLessThan(1.5)
  expect(Math.abs(e0.width - 60 * frame.gs), 'lightingN 60 像素 × 缩放 1').toBeLessThan(1.5)
  expect(e0.additive).toBe(true)
  const tapFirst = tapSamples[0]!.t
  const tapLast = tapSamples[tapSamples.length - 1]!.t
  expect(tapLast - tapFirst, '单次打击光不超过 200 ms 加一帧的余量').toBeLessThan(260)
  // 长条：头在 4600 附近命中（列 1），按住到 5380，尾在 5400 附近命中。
  const heldSamples = samples.filter((s) => s.holdLights.some((l) => l.column === 1))
  expect(heldSamples.length, '按住长条应有长条光').toBeGreaterThan(0)
  const steady = heldSamples.filter((s) => s.t > 4800 && s.t < 5300)
  expect(steady.length).toBeGreaterThan(0)
  for (const s of steady) {
    const light = s.holdLights.find((l) => l.column === 1)!
    expect(light.alpha, `按住期间满亮 t=${s.t}`).toBeGreaterThan(0.99)
    expect(Math.abs(light.y - hitLineY), '长条光中心在判定线上').toBeLessThan(1.5)
    expect(Math.abs(light.x - (frame.ox + 488 * frame.gs)), '长条光中心在列 1 中心').toBeLessThan(1.5)
    expect(light.additive).toBe(true)
  }
  expect(Math.abs(steady[0]!.holdLights.find((l) => l.column === 1)!.width - 50 * frame.gs), 'lightingL 50 像素 × 缩放 1').toBeLessThan(1.5)
  const lastSample = samples[samples.length - 1]!
  expect(lastSample.holdLights.length, '松开并过 120 ms 之后长条光消失').toBe(0)
  expect(lastSample.explosions.length, '尾的打击光 200 ms 后也消失').toBe(0)
  // 头与尾各一次打击光（列 1）：头一段、尾一段，中间按住期间没有。
  const col1 = samples.filter((s) => s.explosions.some((e) => e.column === 1))
  expect(col1.some((s) => s.t < 4900), '头的打击光').toBe(true)
  expect(col1.some((s) => s.t > 5300), '尾的打击光').toBe(true)
  expect(col1.some((s) => s.t > 4900 && s.t < 5300), '按住期间不再出打击光').toBe(false)
  expect(errors).toEqual([])
})

test('按键驱动（真实键盘）：按下列光与键位区按下图立即出现，松开后列光淡出、键位区复原', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithSkin(page, fullOsk(), buildOsz([TAP_COL0_AT_4000]))
  await seekToTrackTime(page, 2500)
  await waitForNextRenderFrame(page)
  await page.keyboard.down('d')
  await page.waitForTimeout(250)
  const held = await stageShot(page)
  // 列光（ColourLight1 = 绿）盖在列背景之上、音符之下，纵向 460.8..660.8。
  expect(isColour(pixelAt(held, 440, 600), LIGHT_TINT), '按下后列 0 有绿色列光').toBe(true)
  expect(isColour(pixelAt(held, 488, 600), LIGHT_TINT), '列 1 没按，没有列光').toBe(false)
  // 键位区：按下图（蓝，高 180，仍贴列底）。
  expect(isColour(pixelAt(held, 440, 700), KEY_DOWN), '按下后键图换成按下图').toBe(true)
  await page.keyboard.up('d')
  await page.waitForTimeout(500)
  await waitForNextRenderFrame(page)
  const released = await stageShot(page)
  expect(isColour(pixelAt(released, 440, 600), LIGHT_TINT), '松开 250 ms 之后列光已淡出').toBe(false)
  expect(isColour(pixelAt(released, 440, 700), KEY_UP), '松开 80 ms 之后键图复原').toBe(true)
  expect(errors).toEqual([])
})

test('谱面皮肤回落（D312）：没导入 .osk、谱面自带 mania-key1：旧版组件启用，Version 2.7；关掉谱面皮肤开关后不启用', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithSkin(page, null, buildOsz([TAP_COL0_AT_4000], KEY_FILES))
  await seekToApproach(page)
  const legacy = await readLegacy(page)
  expect(legacy.source).toBe('beatmap')
  expect(legacy.components).toBe(true)
  expect(legacy.version).toBe(2.7)
  const shot = await stageShot(page)
  expect(isColour(pixelAt(shot, 440, 700), KEY_UP), '谱面自带的键图贴列底往上画').toBe(true)
  expect(errors).toEqual([])
})

test('谱面皮肤回落（D312）：关掉「谱面皮肤」开关，谱面自带的 mania-key1 不启用旧版组件', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await page.getByTestId('settings-beatmap-skins-toggle').uncheck()
  await closeSettings(page)
  await importOszAndStart(page, buildOsz([TAP_COL0_AT_4000], KEY_FILES))
  await seekToApproach(page)
  const legacy = await readLegacy(page)
  expect(legacy.source).toBe('builtin')
  expect(legacy.components).toBe(false)
  expect(legacy.stage).toBeNull()
  const shot = await stageShot(page)
  expect(isColour(pixelAt(shot, 440, 700), KEY_UP), '关掉开关后不画谱面自带的键图').toBe(false)
  expect(errors).toEqual([])
})

// 20j 起内置外观是官方 Argon：判定线 768 − 30 − 110 = 628（`ManiaArgonSkinTransformer.cs`、`Stage.HIT_TARGET_POSITION`）；键区是 Argon 的部件，读数里的 keyStrips 报它的锚点（灰线外缘 = 判定线）。
test('未导入皮肤：内置外观（Argon）没有旧版组件、键区贴判定线 628', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithSkin(page, null, buildOsz([TAP_COL0_AT_4000]))
  await seekToApproach(page)
  const legacy = await readLegacy(page)
  expect(legacy.source).toBe('builtin')
  expect(legacy.components).toBe(false)
  expect(legacy.stage).toBeNull()
  expect(legacy.keyArea).toBeNull()
  expect(legacy.noteClip).toBeNull()
  const shot = await stageShot(page)
  const scroll = await readScroll(page)
  expect(Math.abs(scroll.keyStrips[0]!.y - (shot.oy + 628 * shot.gs)), '内置键区仍锚在判定线上').toBeLessThan(1.5)
  expect(errors).toEqual([])
})
