// 39m：osu 导入旧版皮肤时的打击反馈（命中后变换、kiai 闪、判定贴图、滑条 tick / 尾、跟随圈、跟随点帧动画）的端到端。
//
// 入口：首页 → 选歌页设置里导入合成 .osk（纯色 PNG、纯 ASCII 文件名）→ 选歌页导入合成 .osz → 开始 → 游玩。
// 读数：钩子 `window.__owOsuFeedback()`（渲染器这一帧真正写进 Pixi 节点的值）。预测值全部写在本文件里，公式来自官方源码（出处写在公式旁，`pinned-b11b274d`），
// 不 import 产品里的曲线函数。像素：`page.screenshot()` 解码，纯色贴图 + 已知 alpha 读回颜色（正期望）。
// 时间：静态量用暂停态 seek 定格；要真实输入的（命中、滑条追踪）在页内 rAF 逐帧采样，每个样本带渲染器自己收到的谱面时间。
//
// 缺图回落（「已知偏离」）：官方在皮肤链末端还有 classic 默认皮肤层，各层都没带某个旧版部件时由它答出；classic 的贴图不是 MIT、不可抄，
// 本仓此时画内置的 Argon 外观（DEBTS D405）。带这个标记的用例只断言「画的是内置那一路、不报错」，不当作官方行为。
//
// 拔线：每条用例的拔线由 `/tdd` 的先红后绿满足（节点单测 `OsuPlayfieldRenderer.legacyFeedback.test.mts` 在旧渲染器上 25/27 红）；
// 这里的端到端只证明接线与像素。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { disableBreakLighten, importSkinViaSettings, pauseOnce, seekPaused } from './helpers/catch19f-page'
import { seekToTrackTime, waitForGameplayPlaying, waitForNextRenderFrame, waitUntilTrackTime } from './helpers/gameplayReady'
import { gotoSongSelect } from './helpers/navigation'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildSolidColorPng, decodePng } from './helpers/skin39d'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import {
  FOLLOWCIRCLE_MAP,
  MISS_MAP,
  buildOsz17b,
  circleDiameterPx,
  driveSlider,
  dropUndoneSamples,
  followCircleOsz,
  followOsz,
  hitObjectScale,
  inQuad,
  missOsz,
  outQuad,
  pressKeyInPageAt,
  readFeedback,
  readFeedbackAt,
  readRuleset,
  startSampler,
  stopSampler,
  stopSamplerWithBrief,
  type OsuFeedbackSnapshot,
  type RulesetBrief,
} from './helpers/osu17b-fixtures'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

test.setTimeout(120_000)

// ───────────────────────────────────────────────────────────────────────────────────────────
// 夹具
// ───────────────────────────────────────────────────────────────────────────────────────────

const NO_SAMPLE = '0:0:0:0:'
const SCALE_CS5 = hitObjectScale(5)

function mapOsz(opts: { title: string; setId: number; ar?: number; timing: readonly string[]; objects: readonly string[]; audioMs: number; name: string }): Buffer {
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:${opts.title}
TitleUnicode:${opts.title}
Artist:39m
ArtistUnicode:39m
Creator:39m
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${opts.setId}

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:${opts.ar ?? 5}
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${opts.timing.join('\n')}

[HitObjects]
${opts.objects.join('\n')}
`
  return buildOsz17b(text, `${opts.name}.osu`, opts.audioMs)
}

/** 命中变换：一个圆在屏幕中央 3000，再一个远处的 6000 让这一局不会在命中后马上结算。 */
function hitMap(): Buffer {
  return mapOsz({
    title: '39m HIT',
    setId: 939101,
    timing: ['0,500,4,1,1,100,1,0'],
    objects: [`256,192,3000,5,0,${NO_SAMPLE}`, `100,100,6000,1,0,${NO_SAMPLE}`],
    audioMs: 12000,
    name: '39m-hit',
  })
}

/** kiai：红线 400 ms 一拍，2000 起带 kiai。拍点 2000 + 400n。AR 0（preempt 1800）：圆 1（4300）从 2900 起完全不透明；新连击，没有跟随点。 */
function kiaiMap(): Buffer {
  return mapOsz({
    title: '39m KIAI',
    setId: 939102,
    ar: 0,
    timing: ['0,400,4,1,1,100,1,0', '2000,400,4,1,1,100,1,1'],
    objects: [`100,150,3000,5,0,${NO_SAMPLE}`, `300,200,4300,5,0,${NO_SAMPLE}`, `450,100,6500,5,0,${NO_SAMPLE}`],
    audioMs: 14000,
    name: '39m-kiai',
  })
}

/** 回落：圆 A(1000)、B(1800) 有跟随点，滑条 S(3500) 追踪；都没有对应贴图。 */
function fallbackMap(): Buffer {
  return mapOsz({
    title: '39m FALLBACK',
    setId: 939103,
    timing: ['0,500,4,1,1,100,1,0'],
    objects: [`100,100,1000,5,0,${NO_SAMPLE}`, `300,100,1800,1,0,${NO_SAMPLE}`, `150,300,3500,6,0,L|400:300,1,250`],
    audioMs: 12000,
    name: '39m-fallback',
  })
}

const solid = (w: number, h: number, rgb: [number, number, number]): Buffer => buildSolidColorPng(w, h, [rgb[0], rgb[1], rgb[2], 255])

/** 旧版命中圈的三张图：圆（白，吃连击色）、overlay（深灰，不透明，盖在圆上）、approach（全透明）。 */
function circleFiles(): Record<string, Buffer> {
  return {
    'hitcircle.png': solid(128, 128, [255, 255, 255]),
    'hitcircleoverlay.png': solid(128, 128, [24, 24, 24]),
    'approachcircle.png': buildSolidColorPng(8, 8, [0, 0, 0, 0]),
  }
}

function oskOf(general: string, files: Record<string, Buffer>): Buffer {
  const ini = `[General]\nName: 39m Fixture Skin\nAuthor: 39m\n${general}\n[Colours]\nCombo1: 60,160,220\n`
  const zipped: Record<string, Uint8Array> = { 'skin.ini': new TextEncoder().encode(ini) }
  for (const [name, buf] of Object.entries(files)) zipped[name] = new Uint8Array(buf)
  return Buffer.from(zipSync(zipped))
}

interface Play {
  readonly box: { left: number; top: number; width: number; height: number }
  readonly toCanvas: (x: number, y: number) => { x: number; y: number }
  readonly toClient: (x: number, y: number) => { x: number; y: number }
}

/** 首页 → 设置里导入 .osk → 选歌导入 .osz → 开始 → 等到时钟真正在走，再等画布尺寸落定（39d 修复轮：`ResizeObserver` 的纠正是异步的）。 */
async function startPlay39m(page: Page, osk: Buffer, osz: Buffer, name: string): Promise<Play> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await disableBreakLighten(page) // `pauseOnce` 等 dim 到 0.7：kiai 谱首个圆在 3000 ms，开场之前算间奏（0.4）
  await importSkinViaSettings(page, osk, `${name}.osk`)
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(400)
  await waitForNextRenderFrame(page)
  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  return {
    box,
    toCanvas: (x, y) => transform.toCanvas(x, y),
    toClient: (x, y) => {
      const p = transform.toCanvas(x, y)
      return { x: box.left + p.x, y: box.top + p.y }
    },
  }
}

type Rgb = readonly [number, number, number]

async function shot(page: Page): Promise<ReturnType<typeof decodePng>> {
  return decodePng(await page.screenshot())
}

function pixelAt(img: ReturnType<typeof decodePng>, play: Play, canvasX: number, canvasY: number): Rgb {
  const [r, g, b] = img.getPixel(Math.round(play.box.left + canvasX), Math.round(play.box.top + canvasY))
  return [r, g, b]
}

function expectRgb(got: Rgb, want: Rgb, tol: number, label: string): void {
  for (let i = 0; i < 3; i++) expect(Math.abs(got[i]! - want[i]!), `${label}：通道 ${i}，读到 ${got.join(',')}，应为 ${want.join(',')}`).toBeLessThanOrEqual(tol)
}

/** 暂停态逐步推进，直到 `done()` 为真（miss 是推进步长判出来的，一步跳过去不一定判）。返回判到时的谱面时刻。 */
async function advanceUntil(page: Page, done: (brief: RulesetBrief) => boolean, fromMs: number, toMs: number, stepMs = 15): Promise<number> {
  for (let t = fromMs; t <= toMs; t += stepMs) {
    await seekPaused(page, t)
    if (done(await readRuleset(page))) return t
  }
  throw new Error(`从 ${fromMs} 推进到 ${toMs} ms 都没有等到目标判定`)
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// 官方公式（本文件自己重写；出处写在每条后面）
// ───────────────────────────────────────────────────────────────────────────────────────────

const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x)

/** `LegacyJudgementPieceOld.cs:48-49`（新式 `LegacyJudgementPieceNew.cs:82-83` 同）：FadeInFromZero(120)，Delay(500).FadeOut(600)；漏接 tick / 尾提前到 250 ms 起（`:65`）。 */
function judgementAlpha(dtMs: number, missedTick: boolean): number {
  const start = missedTick ? 250 : 500
  return dtMs < start ? clamp01(dtMs / 120) : 1 - clamp01((dtMs - start) / 600)
}

/** 官方跟随圈一段的归一化进度（线性 / Out = OutQuad / In = InQuad，`DefaultEasingFunction.cs`）。 */
const outQ = outQuad
const inQ = inQuad

// ───────────────────────────────────────────────────────────────────────────────────────────
// 命中后的变换（Version 2.0 / 1.0）
// ───────────────────────────────────────────────────────────────────────────────────────────

for (const version of ['2.0', '1.0'] as const) {
  test(`命中圈（皮肤 Version ${version}）：命中后圆与 overlay 240 ms 线性淡出并放大到 1.4（Out）；数字${version === '2.0' ? '只淡出 60 ms、不放大' : '随圆 240 ms 淡出、放大到 1.4'}；非 kiai 的谱面闪光为 0`, async ({ page }, info) => {
    const errors = collectPageErrors(page)
    const play = await startPlay39m(page, oskOf(`Version: ${version}\n`, circleFiles()), hitMap(), `hit-${version}`)
    const c = play.toClient(256, 192)
    await waitUntilTrackTime(page, 2750)
    await page.mouse.move(c.x, c.y)
    // 47l：页内到点按键（超出量在派发的同一个任务里读）。原来的 Node 侧派发函数（65 (c) 已删）把两次协议往返算进超出量，本机无负载的全文件跑里这一条 7 次尝试的超出量是 41–91 ms（阈值 40），
    // 用尽重试而红；阈值与重试次数不变。
    // 采样器在按键之前就开着（`dt < 0` 的样本下面跳过）：原来是按完才 `startSampler`，这一次协议往返落在命中之后的 240 ms 窗口里，16 个忙等进程下往返吃掉窗口前半段，
    // 窗口内只读到 4 个样本（要求 ≥ 5）而红过一次（V1.0，×5 里 1 次）。倒回重按时被撤销那次的样本用 `dropUndoneSamples` 丢掉。
    await startSampler(page)
    await pressKeyInPageAt(page, info, { key: 'z', code: 'KeyZ', targetMs: 3000, maxOvershootMs: 40, maxRetries: 6 })
    await waitUntilTrackTime(page, 3450)
    const samples = dropUndoneSamples(await stopSampler(page))
    const brief = await readRuleset(page)
    const circle = brief.circles.find((x) => x.index === 0)!
    expect(circle.result, '前提：真实按下判成 Great').toBe(HitResult.Great)
    const hitMs = circle.judgedAtMs!

    let inWindow = 0
    for (const s of samples) {
      const dt = s.trackTimeMs - hitMs
      if (dt < 0) continue
      const reading = s.circles.find((x) => x.index === 0)
      if (dt >= 240) {
        if (reading) expect(reading.alpha, `dt=${dt.toFixed(0)}：240 ms 之后圆淡完`).toBeLessThanOrEqual(0.01)
        continue
      }
      expect(reading, `dt=${dt.toFixed(0)}：圆还在场`).toBeDefined()
      expect(reading!.kind).toBe('legacy')
      const l = reading!.legacy!
      const d0 = circleDiameterPx(s.canvasScale) // 圆图 128 × 1 倍 = 整圈直径
      const grow = 1 + 0.4 * outQ(dt / 240) // `LegacyMainCirclePiece.cs:162-186`：ScaleTo(1.4, 240, Out)
      const fade = 1 - dt / 240 // FadeOut(240) 线性
      expect(Math.abs(reading!.alpha - fade), `dt=${dt.toFixed(0)}：圆 alpha`).toBeLessThanOrEqual(0.01)
      expect(Math.abs(l.overlayAlpha - fade), `dt=${dt.toFixed(0)}：overlay alpha`).toBeLessThanOrEqual(0.01)
      expect(Math.abs(l.bodyWidthPx - d0 * grow), `dt=${dt.toFixed(0)}：圆宽 ${l.bodyWidthPx} 应为 ${d0 * grow}`).toBeLessThanOrEqual(0.05 + 0.003 * d0 * grow)
      expect(Math.abs(l.overlayWidthPx - d0 * grow), `dt=${dt.toFixed(0)}：overlay 宽`).toBeLessThanOrEqual(0.05 + 0.003 * d0 * grow)
      // `:178-186`：Version > 1.0 时数字只 FadeOut(60)，否则与圆一起 240 ms 淡出、放大。
      const numberFade = version === '2.0' ? Math.max(0, 1 - dt / 60) : fade
      const numberGrow = version === '2.0' ? 1 : grow
      expect(Math.abs(reading!.numberAlpha - numberFade), `dt=${dt.toFixed(0)}：数字 alpha（Version ${version}）`).toBeLessThanOrEqual(0.01)
      expect(Math.abs(l.numberScale - numberGrow), `dt=${dt.toFixed(0)}：数字缩放（Version ${version}）`).toBeLessThanOrEqual(0.005)
      expect(l.flash.alpha, '非 kiai 的谱面不闪').toBeLessThanOrEqual(1e-6)
      inWindow += 1
    }
    expect(inWindow, '读到过 240 ms 窗口内的样本').toBeGreaterThanOrEqual(5)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// kiai 闪（像素）
// ───────────────────────────────────────────────────────────────────────────────────────────

test('kiai 闪：拍点瞬时 0.3、OutSine 在 max(80, 拍长 − 80) ms 淡到 0；加色、画在 overlay 与数字之上（像素亮出 α × 色）；不在 kiai 时不闪', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay39m(page, oskOf('Version: 2.0\n', circleFiles()), kiaiMap(), 'kiai')
  await pauseOnce(page)
  const seek = (ms: number): Promise<void> => seekPaused(page, ms)
  const BEAT = 3200 // 2000 + 400 × 3
  const SPAN = 320 // max(80, 400 − 80)
  const flashOf = (snap: OsuFeedbackSnapshot, index: number) => snap.circles.find((c) => c.index === index)!

  // 不在 kiai（2000 之前）：圆 0（3000）已在场，闪光为 0。
  const before = await readFeedbackAt(page, seek, 1900)
  expect(flashOf(before, 0).legacy!.flash.alpha, '1900：还没进 kiai，不闪').toBeLessThanOrEqual(1e-6)

  // 拍点（官方 `KiaiFlashingDrawable`：BeatSyncedContainer 没有提前量，到拍点 FadeTo(0.3) 瞬时）。
  const atBeat = await readFeedbackAt(page, seek, BEAT)
  const imgBeat = await shot(page)
  const cBeat = flashOf(atBeat, 1)
  const fBeat = cBeat.legacy!.flash
  expect(fBeat.visible, '拍点：闪光可见').toBe(true)
  expect(Math.abs(fBeat.alpha - 0.3), `拍点 alpha ${fBeat.alpha}`).toBeLessThanOrEqual(0.004)
  expect(fBeat.blend, '加色').toBe('add')
  expect(fBeat.childIndex, '闪光是圈内最后一个子元素（画在 overlay 与数字之上）').toBe(fBeat.siblingCount - 1)

  // 拍后 160 ms（半程）：0.3 × (1 − OutSine(0.5)) = 0.3 × (1 − sin(π/4))。
  const mid = await readFeedbackAt(page, seek, BEAT + 160)
  const imgMid = await shot(page)
  const fMid = flashOf(mid, 1).legacy!.flash
  const midP = (mid.trackTimeMs - BEAT) / SPAN
  expect(Math.abs(fMid.alpha - 0.3 * (1 - Math.sin((midP * Math.PI) / 2))), `半程 alpha ${fMid.alpha}`).toBeLessThanOrEqual(0.004)

  // 拍后 360 ms（淡出走完、下一拍 3600 之前）：0。
  const gone = await readFeedbackAt(page, seek, BEAT + 360)
  const imgGone = await shot(page)
  expect(flashOf(gone, 1).legacy!.flash.alpha, '拍后 360 ms：淡完').toBeLessThanOrEqual(1e-6)

  // 像素：overlay 是深灰不透明方块，闪光（加色）盖在它上面，圈内取离中心 0.36 个直径、避开数字的一点；
  // 加色的增量 = α × 闪光色（tint 取钩子读到的、已由单测对照官方的 kiai 色）。
  const px = cBeat.x - 0.36 * cBeat.diameterPx
  const py = cBeat.y
  const base = pixelAt(imgGone, play, px, py)
  expectRgb(base, [24, 24, 24], 3, '没有闪光时圈内取点就是 overlay 的深灰')
  const tint: Rgb = [(fBeat.tint >> 16) & 255, (fBeat.tint >> 8) & 255, fBeat.tint & 255]
  const want = (alpha: number): Rgb => [Math.min(255, 24 + alpha * tint[0]), Math.min(255, 24 + alpha * tint[1]), Math.min(255, 24 + alpha * tint[2])]
  expectRgb(pixelAt(imgBeat, play, px, py), want(fBeat.alpha), 5, '拍点的像素 = 深灰 + 0.3 × 闪光色')
  expectRgb(pixelAt(imgMid, play, px, py), want(fMid.alpha), 5, '半程的像素 = 深灰 + α × 闪光色')
  expect(pixelAt(imgBeat, play, px, py)[0] + pixelAt(imgBeat, play, px, py)[1] + pixelAt(imgBeat, play, px, py)[2], '拍点比淡完之后更亮').toBeGreaterThan(base[0] + base[1] + base[2] + 20)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 判定贴图：旧式 hit0 与漏接 tick / 尾（像素）
// ───────────────────────────────────────────────────────────────────────────────────────────

test('判定（旧式）：Miss 画 hit0（缩放 1.6 → 1、淡入 120 ms、旋转不超 ±8.6°），漏接 tick / 尾画 slidertickmiss / sliderendmiss（缩放 1.2 → 1、淡出自 250 ms 起、无旋转），画在物件层之上；像素 = 贴图色', async ({ page }) => {
  const errors = collectPageErrors(page)
  const files = { ...circleFiles(), 'hit0.png': solid(80, 80, [255, 0, 0]), 'slidertickmiss.png': solid(40, 40, [0, 255, 0]), 'sliderendmiss.png': solid(40, 40, [0, 0, 255]) }
  const play = await startPlay39m(page, oskOf('Version: 2.0\n', files), missOsz(), 'miss-old')
  await pauseOnce(page)
  const seek = (ms: number): Promise<void> => seekPaused(page, ms)
  const legacyOf = (snap: OsuFeedbackSnapshot, result: number) => snap.judgements.filter((j) => j.kind === 'legacy' && j.result === result)

  // —— 圆 Miss（被动，推进步长判出）——
  const j0Probe = await advanceUntil(page, (b) => b.circles.find((c) => c.index === 0)!.judged, MISS_MAP.circleMs + 150, MISS_MAP.circleMs + 600)
  const brief0 = await readRuleset(page)
  const j0 = brief0.circles.find((c) => c.index === 0)!.judgedAtMs!
  expect(j0Probe, '前提').toBeGreaterThanOrEqual(MISS_MAP.circleMs + 149)
  expect(brief0.circles.find((c) => c.index === 0)!.result, '前提：Miss').toBe(HitResult.Miss)

  const early = await readFeedbackAt(page, seek, j0 + 60)
  const e = legacyOf(early, HitResult.Miss).find((j) => Math.abs(j.hitMs - j0) < 1e-6)!
  expect(e, 'Miss 画出了旧版判定').toBeDefined()
  const dtE = early.trackTimeMs - j0
  const unit = SCALE_CS5 * early.canvasScale
  // `LegacyJudgementPieceOld.cs:55-66`：Miss 缩放 1.6 → 1（100 ms In）；淡入 120 ms；旋转 0 → r（120 ms）、|r| ≤ 8.6°。
  expect(e.legacy!.style).toBe('old')
  expect(e.legacy!.layer, '旧式整个代理到物件层之上').toBe('above')
  expect(Math.abs(e.sizePx - 80 * unit * (1.6 - 0.6 * inQ(dtE / 100))), `Miss 宽 ${e.sizePx}`).toBeLessThanOrEqual(0.05 + 0.003 * e.sizePx)
  expect(Math.abs(e.alpha - dtE / 120), `Miss alpha ${e.alpha}`).toBeLessThanOrEqual(0.01)
  expect(Math.abs(e.rotation), 'Miss 旋转 ≤ 8.6°').toBeLessThanOrEqual((8.6 * Math.PI) / 180 + 1e-6)

  const later = await readFeedbackAt(page, seek, j0 + 300)
  const imgMiss = await shot(page)
  const l = legacyOf(later, HitResult.Miss).find((j) => Math.abs(j.hitMs - j0) < 1e-6)!
  expect(Math.abs(l.alpha - 1), '淡入走完、淡出还没开始').toBeLessThanOrEqual(0.01)
  expect(Math.abs(l.sizePx - 80 * unit), '缩放回到 1').toBeLessThanOrEqual(0.05 + 0.003 * l.sizePx)
  expectRgb(pixelAt(imgMiss, play, l.x, l.y), [255, 0, 0], 8, 'Miss 判定中心的像素 = hit0 的红')

  // —— 滑条 tick 与尾（被动）——
  const sliderOf = (b: RulesetBrief) => b.sliders[0]!
  await advanceUntil(page, (b) => sliderOf(b).nested.some((n) => n.kind === 'tick' && n.judged), MISS_MAP.sliderMs + 150, MISS_MAP.sliderMs + 1500)
  const tick = sliderOf(await readRuleset(page)).nested.find((n) => n.kind === 'tick')!
  expect(tick.result, '前提：tick 漏接').toBe(HitResult.LargeTickMiss)
  for (const dtWant of [50, 200]) {
    const snap = await readFeedbackAt(page, seek, tick.judgedAtMs! + dtWant)
    const j = legacyOf(snap, HitResult.LargeTickMiss).find((x) => Math.abs(x.hitMs - tick.judgedAtMs!) < 1e-6)!
    expect(j, `tick miss dt=${dtWant}：画出了 slidertickmiss`).toBeDefined()
    const dt = snap.trackTimeMs - tick.judgedAtMs!
    const at = play.toCanvas(tick.x, tick.y)
    expect(Math.abs(j.x - at.x) + Math.abs(j.y - at.y), '位置在 tick 自己身上、没有位移').toBeLessThanOrEqual(0.6)
    expect(Math.abs(j.rotation), '无旋转').toBeLessThanOrEqual(1e-6)
    expect(Math.abs(j.sizePx - 40 * SCALE_CS5 * snap.canvasScale * (1.2 - 0.2 * inQ(dt / 100))), `tick miss 宽 ${j.sizePx}`).toBeLessThanOrEqual(0.05 + 0.003 * j.sizePx)
    expect(Math.abs(j.alpha - judgementAlpha(dt, true)), `tick miss alpha ${j.alpha}`).toBeLessThanOrEqual(0.01)
    if (dtWant === 200) expectRgb(pixelAt(await shot(page), play, j.x, j.y), [0, 255, 0], 8, 'tick miss 中心像素 = slidertickmiss 的绿')
  }
  // 250 ms 起才开始淡出：dt = 400 时 alpha = 1 − 150 / 600。
  const tickLate = await readFeedbackAt(page, seek, tick.judgedAtMs! + 400)
  const jl = legacyOf(tickLate, HitResult.LargeTickMiss).find((x) => Math.abs(x.hitMs - tick.judgedAtMs!) < 1e-6)!
  expect(Math.abs(jl.alpha - judgementAlpha(tickLate.trackTimeMs - tick.judgedAtMs!, true)), `tick miss 晚段 alpha ${jl.alpha}`).toBeLessThanOrEqual(0.01)

  await advanceUntil(page, (b) => sliderOf(b).nested.some((n) => n.kind === 'tail' && n.judged), tick.judgedAtMs! + 450, MISS_MAP.sliderMs + 2500)
  const tail = sliderOf(await readRuleset(page)).nested.find((n) => n.kind === 'tail')!
  expect(tail.result, '前提：尾漏接').toBe(HitResult.IgnoreMiss)
  const tailSnap = await readFeedbackAt(page, seek, tail.judgedAtMs! + 200)
  const imgTail = await shot(page)
  const jt = legacyOf(tailSnap, HitResult.IgnoreMiss).find((x) => Math.abs(x.hitMs - tail.judgedAtMs!) < 1e-6)!
  expect(jt, '尾 miss 画出了 sliderendmiss').toBeDefined()
  const tailAt = play.toCanvas(tail.x, tail.y)
  expect(Math.abs(jt.x - tailAt.x) + Math.abs(jt.y - tailAt.y), '位置在尾上').toBeLessThanOrEqual(0.6)
  expect(Math.abs(jt.rotation), '无旋转').toBeLessThanOrEqual(1e-6)
  expectRgb(pixelAt(imgTail, play, jt.x, jt.y), [0, 0, 255], 8, '尾 miss 中心像素 = sliderendmiss 的蓝')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 判定贴图：新式 hit300 + particle300（真实命中，暂停后读像素）
// ───────────────────────────────────────────────────────────────────────────────────────────

test('判定（新式）：真实命中 Great 画 hit300 主体（物件层之下，0.9 → 1.05 线性 1100 ms）、加色叠层（物件层之上）与 150 个加色粒子（主体之下）；像素 = 主体的绿', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const files = { ...circleFiles(), 'hit300.png': solid(90, 90, [0, 255, 0]), 'particle300.png': solid(6, 6, [0, 0, 255]) }
  const play = await startPlay39m(page, oskOf('Version: 2.0\n', files), hitMap(), 'hit-new')
  const c = play.toClient(256, 192)
  await waitUntilTrackTime(page, 2750)
  await page.mouse.move(c.x, c.y)
  await pressKeyInPageAt(page, info, { key: 'z', code: 'KeyZ', targetMs: 3000, maxOvershootMs: 40, maxRetries: 6 })
  // 17c：游玩光标（官方在判定层之上）合进来之后，鼠标停在圈心就会把读像素的那一点盖住（白色中心点），所以命中之后把鼠标挪到游玩区角落再读像素。
  const away = play.toClient(40, 340)
  await page.mouse.move(away.x, away.y)
  await waitUntilTrackTime(page, 3290)
  await pauseOnce(page) // 暂停后读数与截图是同一帧
  const snap = await readFeedback(page)
  const img = await shot(page)
  const brief = await readRuleset(page)
  const hit = brief.circles.find((x) => x.index === 0)!
  expect(hit.result, '前提：Great').toBe(HitResult.Great)
  const j = snap.judgements.find((x) => x.kind === 'legacy' && x.result === HitResult.Great)!
  expect(j, '画出了旧版判定').toBeDefined()
  const dt = snap.trackTimeMs - hit.judgedAtMs!
  expect(dt, `前提：暂停落在 240 ms（圈淡完）之后、新式叠层 340 ms 之前，dt=${dt.toFixed(0)}`).toBeGreaterThan(240)
  expect(dt).toBeLessThan(500)
  const lg = j.legacy!
  const unit = SCALE_CS5 * snap.canvasScale
  expect(lg.style, '有 particle300：新式').toBe('new')
  expect(lg.layer, '新式主体留在物件层之下').toBe('below')
  expect(Math.abs(j.sizePx - 90 * unit * (0.9 + (0.15 * dt) / 1100)), `主体宽 ${j.sizePx}（0.9 → 1.05 线性 1100 ms）`).toBeLessThanOrEqual(0.05 + 0.003 * j.sizePx)
  expect(Math.abs(j.alpha - 1), '淡入走完').toBeLessThanOrEqual(0.01)
  expect(lg.overlay, '非 miss：有叠层').not.toBeNull()
  expect(lg.overlay!.layer, '叠层代理到物件层之上').toBe('above')
  expect(lg.overlay!.blend, '叠层加色').toBe('add')
  // `LegacyJudgementPieceNew.cs:86-94`：叠层 alpha = 0.5 → 0（40 ms 起 300 ms 线性），再乘整体 alpha。
  const overlayWant = dt < 40 ? 0.5 : Math.max(0, 0.5 * (1 - (dt - 40) / 300))
  expect(Math.abs(lg.overlay!.alpha - overlayWant), `叠层 alpha ${lg.overlay!.alpha}`).toBeLessThanOrEqual(0.02)
  expect(lg.particles, '新式有粒子').not.toBeNull()
  expect(lg.particles!.layer, '粒子在物件层之下（主体之后）').toBe('below')
  expect(lg.particles!.blend, '粒子加色').toBe('add')
  expect(lg.particles!.count, '粒子在场').toBeGreaterThanOrEqual(50)
  // 像素：圈已淡完，叠层 alpha 很小（加色）、粒子是 6 × 6 的小点，中心取点以主体的绿为主。
  const rgb = pixelAt(img, play, j.x, j.y)
  expect(rgb[1], `主体中心 G=${rgb[1]}`).toBeGreaterThanOrEqual(215)
  expect(rgb[0], `主体中心 R=${rgb[0]}`).toBeLessThanOrEqual(45)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 滑条 tick / 尾命中（Version < 2 的 sliderpoint30 / sliderpoint10）与压掉 miss
// ───────────────────────────────────────────────────────────────────────────────────────────

test('滑条 tick / 尾（皮肤 Version 1.0，带 sliderpoint30 / sliderpoint10）：命中画这两张图（向上 10 单位 300 ms Out、随后 60 ms 淡出）；漏接 tick / 尾什么都不画，也不回落内置圆点', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const files = { ...circleFiles(), 'sliderpoint30.png': solid(24, 24, [255, 255, 0]), 'sliderpoint10.png': solid(36, 36, [255, 0, 255]) }
  const play = await startPlay39m(page, oskOf('Version: 1.0\n', files), followCircleOsz(), 'sliderpoint')
  const { s1, s2 } = FOLLOWCIRCLE_MAP
  await startSampler(page)
  const head1 = play.toClient(s1.x, s1.y)
  await seekToTrackTime(page, s1.t - 300)
  // S1：头按住、跟球走到结束，所有 tick 与尾都命中。
  await driveSlider(page, { headX: head1.x, headY: head1.y, boxLeft: play.box.left, boxTop: play.box.top, sliderIndex: 0, pressAtMs: s1.t, releaseAtMs: null, untilMs: s1.t + 1500 })
  // S2：不碰，头 miss、tick 与尾漏接。
  await seekToTrackTime(page, s2.t - 300)
  await waitUntilTrackTime(page, s2.t + 1500)
  // 47l：S2 在 ≈5393 结束、游玩屏 ≈6393 结算，上面等到 s2.t + 1500 = 6000；停采样与读摘要在同一个页内任务里完成。
  const { samples, brief } = await stopSamplerWithBrief(page)
  const [r1, r2] = brief.sliders as [(typeof brief.sliders)[number], (typeof brief.sliders)[number]]
  const hitTicks = r1.nested.filter((n) => n.kind === 'tick' && n.result === HitResult.LargeTickHit)
  const tail1 = r1.nested.find((n) => n.kind === 'tail')!
  expect(hitTicks.length, '前提：S1 的 tick 被追踪命中').toBeGreaterThanOrEqual(1)
  expect(tail1.result, '前提：S1 的尾命中').toBe(HitResult.SliderTailHit)
  expect(r2.nested.some((n) => n.result === HitResult.LargeTickMiss), '前提：S2 的 tick 漏接').toBe(true)
  expect(r2.nested.some((n) => n.result === HitResult.IgnoreMiss), '前提：S2 的尾漏接').toBe(true)

  const seen = new Set<number>()
  for (const s of samples) {
    const unit = SCALE_CS5 * s.canvasScale
    for (const j of s.judgements) {
      if (j.kind === 'legacy' && j.legacy!.style === 'tick') {
        const isTail = Math.abs(j.hitMs - tail1.judgedAtMs!) < 1e-6
        const nested = isTail ? tail1 : hitTicks.find((n) => Math.abs(n.judgedAtMs! - j.hitMs) < 1e-6)
        expect(nested, `tick 样式的判定来自 S1 命中的 tick 或尾（hitMs=${j.hitMs}）`).toBeDefined()
        seen.add(j.hitMs)
        const dt = s.trackTimeMs - j.hitMs
        const at = play.toCanvas(nested!.x, nested!.y)
        // `LegacyJudgementPieceSliderTickHit`：向上 10 单位（300 ms Out），随后 60 ms 淡出，没有淡入。
        expect(Math.abs(j.x - at.x), 'x 在 tick / 尾上').toBeLessThanOrEqual(0.6)
        expect(Math.abs(j.y - (at.y - 10 * unit * outQ(dt / 300))), `y 向上 10 单位（Out）dt=${dt.toFixed(0)}`).toBeLessThanOrEqual(0.6)
        expect(Math.abs(j.alpha - (dt < 300 ? 1 : Math.max(0, 1 - (dt - 300) / 60))), `alpha dt=${dt.toFixed(0)}`).toBeLessThanOrEqual(0.02)
        const texW = isTail ? 36 : 24
        expect(Math.abs(j.sizePx - texW * unit), `宽（${isTail ? 'sliderpoint10' : 'sliderpoint30'}）`).toBeLessThanOrEqual(0.05 + 0.003 * j.sizePx)
        expect(j.legacy!.layer).toBe('above')
      }
      // 压掉 miss：Version < 2 且带 sliderpoint30 / 10、又没带 slidertickmiss / sliderendmiss：漏接 tick / 尾什么都不画（不回落到内置圆点）。
      if (s.trackTimeMs > s2.t) {
        expect(j.result === HitResult.LargeTickMiss || j.result === HitResult.IgnoreMiss, `漏接 tick / 尾不该有任何判定（kind=${j.kind} result=${j.result}）`).toBe(false)
      }
    }
  }
  expect(seen.size, '读到过 S1 的 tick 与尾的命中图').toBeGreaterThanOrEqual(2)
  // 已知偏离（非官方行为）：S2 的头是 Miss、皮肤没带 hit0，官方由 classic 层画旧版 hit0；本仓画内置的 Argon 文字。
  const headMiss = samples.flatMap((s) => s.judgements).find((j) => j.result === HitResult.Miss)
  expect(headMiss?.kind, '已知偏离：缺 hit0 时 Miss 画内置判定文字').toBe('text')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 旧版跟随圈四态
// ───────────────────────────────────────────────────────────────────────────────────────────

test('跟随圈（旧版）：按下 1 → 2（180 ms Out）与 alpha 0 → 1（60 ms）；tick 脉冲 2.2 → 2（200 ms）；漏接中断 2 → 4（100 ms）与 alpha 1 → 0；滑条结束 2 → 1.6（200 ms Out）、alpha In', async ({ page }) => {
  const errors = collectPageErrors(page)
  const files = { ...circleFiles(), 'sliderfollowcircle.png': solid(256, 256, [255, 255, 255]) }
  const play = await startPlay39m(page, oskOf('Version: 2.0\n', files), followCircleOsz(), 'followcircle')
  await startSampler(page)
  const { s1, s2 } = FOLLOWCIRCLE_MAP
  const head1 = play.toClient(s1.x, s1.y)
  const head2 = play.toClient(s2.x, s2.y)
  await seekToTrackTime(page, s1.t - 300)
  await driveSlider(page, { headX: head1.x, headY: head1.y, boxLeft: play.box.left, boxTop: play.box.top, sliderIndex: 0, pressAtMs: s1.t, releaseAtMs: s1.t + 800, untilMs: s1.t + 1500 })
  await seekToTrackTime(page, s2.t - 300)
  await driveSlider(page, { headX: head2.x, headY: head2.y, boxLeft: play.box.left, boxTop: play.box.top, sliderIndex: 1, pressAtMs: s2.t, releaseAtMs: null, untilMs: s2.t + 1600 })
  // 47l：S2 在 ≈5393 结束、游玩屏 ≈6393 结算，`driveSlider` 跑到 s2.t + 1600；停采样与读摘要在同一个页内任务里完成。
  const { samples, brief } = await stopSamplerWithBrief(page)
  const [r1, r2] = brief.sliders as [(typeof brief.sliders)[number], (typeof brief.sliders)[number]]

  const followOf = (s: OsuFeedbackSnapshot, index: number): { scale: number; alpha: number; blend: string; frame: number; visible: boolean } | null => {
    const sl = s.sliders.find((x) => x.index === index)
    return sl ? { scale: sl.followScale, alpha: sl.followAlpha, blend: sl.followBlend, frame: sl.followFrame, visible: sl.followVisible } : null
  }
  // —— S1：按下、tick 脉冲、漏接中断 ——
  const press = r1.transitions.find((t) => t.tracking)!.timeMs
  // 跟随圈动画的起点：渲染器取 `max(追踪切换时刻, StartTime)`（`OsuPlayfieldRenderer.ts:2629`），与 17b 同一处理（`tests/17b-osu-play-feedback.spec.ts:648`）。
  // 头的按下帧落在 s1.t 之前几毫秒时 `press` 早于 s1.t，动画仍从 s1.t 起算；曲线按 `pressFx` 比，不按 `press` 比。
  const pressFx = Math.max(press, s1.t)
  const tickHit = r1.nested.find((n) => n.kind === 'tick' && n.result === HitResult.LargeTickHit)!
  const broke = r1.nested.find((n) => n.result === HitResult.LargeTickMiss)!
  expect(press, '前提：头被按住、开始追踪').toBeGreaterThan(s1.t - 60)
  expect(press, '前提：头被按住').toBeLessThan(s1.t + 60)
  expect(tickHit, '前提：释放前的 tick 命中').toBeDefined()
  expect(broke, '前提：释放后的 tick 漏接').toBeDefined()
  const T1 = tickHit.judgedAtMs!
  const B = broke.judgedAtMs!
  expect(T1 - press, '前提：按下 180 ms 的变换在 tick 之前走完').toBeGreaterThan(200)
  expect(B - T1, '前提：tick 脉冲 200 ms 在中断之前走完').toBeGreaterThan(200)
  const seen = { pressing: 0, holding: 0, pulse: 0, breaking: 0, after: 0 }
  for (const s of samples) {
    const f = followOf(s, 0)
    if (!f) continue
    const t = s.trackTimeMs
    if (t > r1.endTime) continue
    if (t < press) continue // 按下之前：不在本用例的断言范围
    if (t < pressFx - 1) {
      // 启动前 [press, pressFx-1)：画出来的跟随圈必须是 scale 1、alpha 0。没画出来（followVisible 为假）时 scale / alpha 是陈旧读数
      //（实测 scale 约 2.67、alpha 1），不断言它们（17b 同款：没画出来的帧不做 alpha 0 断言）。这一段在实测里通常没有样本（采样间隔约 17 ms），不要求 ≥ 1。
      if (f.visible) {
        expect(Math.abs(f.scale - 1), `S1 启动前 t=${t.toFixed(0)}：scale ${f.scale}，应为 1`).toBeLessThanOrEqual(0.04)
        expect(Math.abs(f.alpha), `S1 启动前 t=${t.toFixed(0)}：alpha ${f.alpha}，应为 0`).toBeLessThanOrEqual(0.04)
      }
      continue
    }
    let wantScale: number
    let wantAlpha: number
    if (t < T1) {
      const dt = t - pressFx
      wantScale = 1 + outQ(dt / 180) // `LegacyFollowCircle.cs:23-30`：ScaleTo(1) 再 ScaleTo(2, min(180, 剩余), Out)
      wantAlpha = clamp01(dt / 60) // FadeTo(0) 再 FadeTo(1, min(60, 剩余))
      seen[dt < 180 ? 'pressing' : 'holding'] += 1
    } else if (t < T1 + 200) {
      wantScale = 2.2 - 0.2 * ((t - T1) / 200) // tick：缩放已 ≥ 2 时 ScaleTo(2.2) 再 200 ms 回 2
      wantAlpha = 1
      seen.pulse += 1
    } else if (t < B) {
      wantScale = 2
      wantAlpha = 1
      seen.holding += 1
    } else if (t < B + 100) {
      wantScale = 2 + 2 * ((t - B) / 100) // 中断：ScaleTo(4, 100)、FadeOut(100)
      wantAlpha = 1 - (t - B) / 100
      seen.breaking += 1
    } else {
      wantScale = 4
      wantAlpha = 0
      seen.after += 1
    }
    expect(f.blend, '旧版跟随圈是 normal 混合').toBe('normal')
    expect(f.frame, '旧版跟随圈有帧序号').toBeGreaterThanOrEqual(0)
    expect(Math.abs(f.scale - wantScale), `S1 t=${t.toFixed(0)}：scale ${f.scale}，官方 ${wantScale}`).toBeLessThanOrEqual(0.04)
    expect(Math.abs(f.alpha - wantAlpha), `S1 t=${t.toFixed(0)}：alpha ${f.alpha}，官方 ${wantAlpha}`).toBeLessThanOrEqual(0.04)
  }
  expect(seen.pressing, '读到过按下过渡的样本').toBeGreaterThanOrEqual(2)
  expect(seen.holding, '读到过稳态样本').toBeGreaterThanOrEqual(5)
  expect(seen.pulse, '读到过 tick 脉冲样本').toBeGreaterThanOrEqual(5)
  expect(seen.breaking, '读到过中断过渡样本').toBeGreaterThanOrEqual(2)
  expect(seen.after, '读到过中断之后的样本').toBeGreaterThanOrEqual(3)

  // —— S2：按住到结束：2 → 1.6（200 ms Out）、alpha 1 → 0（200 ms In），再乘滑条整体 240 ms 的结束淡出（`DrawableSlider.cs:351-355`）——
  let ending = 0
  for (const s of samples) {
    const f = followOf(s, 1)
    if (!f) continue
    const dt = s.trackTimeMs - r2.endTime
    if (dt < 0 || dt > 200) continue
    ending += 1
    expect(Math.abs(f.scale - (2 - 0.4 * outQ(dt / 200))), `S2 结束后 dt=${dt.toFixed(0)}：scale ${f.scale}`).toBeLessThanOrEqual(0.04)
    expect(Math.abs(f.alpha - (1 - inQ(dt / 200)) * (1 - dt / 240)), `S2 结束后 dt=${dt.toFixed(0)}：alpha ${f.alpha}`).toBeLessThanOrEqual(0.04)
  }
  expect(ending, '读到过 S2 结束动画的样本').toBeGreaterThanOrEqual(3)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 跟随点帧动画（像素）
// ───────────────────────────────────────────────────────────────────────────────────────────

test('跟随点（旧版）：followpoint-0.. 按 AnimationFramerate 循环，每点从自己淡入那一刻显示第 0 帧；暂停时帧不动；每帧显示尺寸不超过 128 × 64；像素 = 当前帧的颜色', async ({ page }) => {
  const errors = collectPageErrors(page)
  // 三帧都是 20 × 10 的纯色（红、绿、蓝）：点与点相距 32 个单位，帧画得太大会盖住邻点的中心，像素对不上；尺寸上限由下一条用例单独量。
  const files = {
    ...circleFiles(),
    'followpoint-0.png': solid(20, 10, [255, 0, 0]),
    'followpoint-1.png': solid(20, 10, [0, 255, 0]),
    'followpoint-2.png': solid(20, 10, [0, 0, 255]),
  }
  const play = await startPlay39m(page, oskOf('Version: 2.0\nAnimationFramerate: 10\n', files), followOsz(), 'followpoint')
  await pauseOnce(page)
  const seek = (ms: number): Promise<void> => seekPaused(page, ms)
  // A(100,100)@1000 → B(300,100)@1800：点 d = 48、80、112、144；出现时刻 = 1000 + d/200 × 800 − 800 = 392、520、648、776（17b E2 的同一份官方几何，`FollowPointConnection.cs:63-122`）。
  const appear = [392, 520, 648, 776]
  const frameColours: Rgb[] = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
  ]
  let pixelsChecked = 0
  for (const t of [900, 960, 1010, 1075, 1150]) {
    const snap = await readFeedbackAt(page, seek, t)
    const img = await shot(page)
    const points = [...snap.followPoints].sort((a, b) => a.x - b.x)
    expect(points.length, `t=${t}：四个点都在场`).toBe(4)
    points.forEach((p, i) => {
      const want = Math.floor((snap.trackTimeMs - appear[i]!) / 100) % 3 // 帧长 1000 / AnimationFramerate(10) = 100 ms，从出现那一刻第 0 帧、循环
      expect(p.frame, `t=${t} 点 ${i + 1}：帧序号（出现 ${appear[i]}）`).toBe(want)
      expect(p.blend, '旧版跟随点是 normal 混合').toBe('normal')
      if (p.alpha >= 0.97) {
        // 落定的点（出现后 400 ms 起）：缩放 = Scale，宽 = 20 × Scale × 画布比例。
        const wantW = 20 * SCALE_CS5 * snap.canvasScale
        expect(Math.abs(p.widthPx - wantW), `落定的点 ${i + 1} 宽 ${p.widthPx}，应为 ${wantW}`).toBeLessThanOrEqual(0.05 + 0.005 * wantW)
        expectRgb(pixelAt(img, play, p.x, p.y), frameColours[want]!, 14, `t=${t} 点 ${i + 1} 帧 ${want} 中心像素`)
        pixelsChecked += 1
      }
    })
  }
  expect(pixelsChecked, '读过足够多落定点的像素').toBeGreaterThanOrEqual(10)

  // 暂停期间帧不动：同一个暂停时刻隔一段真实时间再读，帧序号不变。
  const frozenA = (await readFeedbackAt(page, seek, 1075)).followPoints.map((p) => p.frame)
  await page.waitForTimeout(350)
  const frozenB = (await readFeedback(page)).followPoints.map((p) => p.frame)
  expect(frozenB, '暂停期间帧不动').toEqual(frozenA)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('跟随点（旧版）：单张 followpoint 超过 128 × 64 时居中裁到 128 × 64（官方 maxSize = (2 × OBJECT_RADIUS, OBJECT_RADIUS)）；只有一帧不轮播；像素游程量得出裁后尺寸', async ({ page }) => {
  const errors = collectPageErrors(page)
  // 圆、overlay、approach、hit0 都用全透明的图：红色游程只会被跟随点自己截断，不会被圆盖住（点与圆心只差 48 个单位，圆半径 32，点半宽 32）。
  const clear = (w: number): Buffer => buildSolidColorPng(w, w, [0, 0, 0, 0])
  const files = { 'hitcircle.png': clear(128), 'hitcircleoverlay.png': clear(128), 'approachcircle.png': clear(8), 'hit0.png': clear(8), 'followpoint.png': solid(300, 150, [255, 0, 0]) }
  // A(100,100)@1000 → B(212,100)@1800：距离 112，只有 d = 48 一个点（d < 距离 − 32 = 80；d = 80 不满足）；出现时刻 = 1000 + 48/112 × 800 − 800 = 542.9，落定后到 1342.9 才开始淡出；
  // A 在 1150 左右被动 Miss、100 ms 内淡完，所以读 1300（A 的圈与判定都已不在，B 在 1800 才到、离点心 64 个单位）。
  const osz = mapOsz({ title: '39m CAP', setId: 939104, timing: ['0,500,4,1,1,100,1,0'], objects: [`100,100,1000,5,0,${NO_SAMPLE}`, `212,100,1800,1,0,${NO_SAMPLE}`], audioMs: 12000, name: '39m-cap' })
  const play = await startPlay39m(page, oskOf('Version: 2.0\n', files), osz, 'followpoint-cap')
  await pauseOnce(page)
  const seek = (ms: number): Promise<void> => seekPaused(page, ms)
  const snap = await readFeedbackAt(page, seek, 1300)
  const img = await shot(page)
  expect(snap.followPoints.length, '一个点').toBe(1)
  const p = snap.followPoints[0]!
  expect(p.alpha, '落定').toBeGreaterThan(0.97)
  expect(p.frame, '单张图恒第 0 帧').toBe(0)
  const wantW = 128 * SCALE_CS5 * snap.canvasScale
  const wantH = 64 * SCALE_CS5 * snap.canvasScale
  expect(Math.abs(p.widthPx - wantW), `宽 ${p.widthPx}，应为 ${wantW}（不裁会是 300 × Scale × 画布比例）`).toBeLessThanOrEqual(0.05 + 0.005 * wantW)
  expect(Math.abs(p.heightPx - wantH), `高 ${p.heightPx}，应为 ${wantH}`).toBeLessThanOrEqual(0.05 + 0.005 * wantH)
  // 像素：以点中心为起点，沿水平、竖直方向数连续的红色像素，量出屏上真实的裁后尺寸。
  const isRed = (x: number, y: number): boolean => {
    const [r, g, b] = pixelAt(img, play, x, y)
    return r > 200 && g < 60 && b < 60
  }
  const run = (dx: number, dy: number): number => {
    let n = 0
    while (n < 400 && isRed(p.x + dx * (n + 1), p.y + dy * (n + 1))) n += 1
    return n
  }
  expect(isRed(p.x, p.y), '中心是红').toBe(true)
  const runW = run(1, 0) + run(-1, 0) + 1
  const runH = run(0, 1) + run(0, -1) + 1
  expect(Math.abs(runW - wantW), `水平红色游程 ${runW}px，应约 ${wantW.toFixed(1)}px`).toBeLessThanOrEqual(3)
  expect(Math.abs(runH - wantH), `竖直红色游程 ${runH}px，应约 ${wantH.toFixed(1)}px`).toBeLessThanOrEqual(3)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// 缺图回落（已知偏离，非官方行为）
// ───────────────────────────────────────────────────────────────────────────────────────────

test('已知偏离（非官方行为）：皮肤没带 hit0 / sliderfollowcircle / followpoint 时画内置的 Argon 判定文字、跟随点箭头、跟随圈（官方此时由 classic 层画旧版部件，D405）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const play = await startPlay39m(page, oskOf('Version: 2.0\n', circleFiles()), fallbackMap(), 'fallback')
  await startSampler(page)
  const headS = play.toClient(150, 300)
  // 圆 A、B 的 Miss 与 A → B 的跟随点要在真实时间里经过才读得到（seek 跳过去，它们 800 ms 的寿命早已走完），所以这里等，不 seek。
  await waitUntilTrackTime(page, 3200)
  await driveSlider(page, { headX: headS.x, headY: headS.y, boxLeft: play.box.left, boxTop: play.box.top, sliderIndex: 0, pressAtMs: 3500, releaseAtMs: null, untilMs: 4500 })
  const samples = await stopSampler(page)
  const all = samples.flatMap((s) => s.judgements)
  const texts = all.filter((j) => j.result === HitResult.Miss)
  expect(texts.length, '圆 A、B 没按，Miss').toBeGreaterThan(0)
  for (const j of texts) expect(j.kind, '缺 hit0：画内置判定文字').toBe('text')
  const points = samples.flatMap((s) => s.followPoints)
  expect(points.length, '圆 A → B 之间有跟随点').toBeGreaterThan(0)
  for (const p of points) {
    expect(p.frame, '缺 followpoint：内置箭头（没有帧序号）').toBe(-1)
    expect(p.blend, '内置箭头加色').toBe('add')
  }
  const follows = samples.map((s) => s.sliders.find((x) => x.index === 0)).filter((x) => x && x.followVisible && x.followAlpha > 0.5)
  expect(follows.length, '滑条追踪时有跟随圈').toBeGreaterThan(0)
  for (const f of follows) {
    expect(f!.followFrame, '缺 sliderfollowcircle：内置跟随圈（没有帧序号）').toBe(-1)
    expect(f!.followBlend, '内置跟随圈加色').toBe('add')
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('已知偏离（非官方行为）：皮肤只带 hit0、不带 slidertickmiss / sliderendmiss 时，漏接 tick / 尾画内置的 Argon 圆点；Miss 仍画旧版 hit0', async ({ page }) => {
  const errors = collectPageErrors(page)
  const files = { ...circleFiles(), 'hit0.png': solid(80, 80, [255, 0, 0]) }
  await startPlay39m(page, oskOf('Version: 2.0\n', files), missOsz(), 'miss-fallback')
  await startSampler(page)
  await waitUntilTrackTime(page, MISS_MAP.sliderMs + 1300)
  const samples = await stopSampler(page)
  const all = samples.flatMap((s) => s.judgements)
  expect(all.some((j) => j.kind === 'legacy' && j.result === HitResult.Miss), 'Miss 画旧版 hit0').toBe(true)
  expect(all.some((j) => j.kind === 'dot' && j.result === HitResult.LargeTickMiss), '缺 slidertickmiss：内置圆点（已知偏离）').toBe(true)
  expect(all.some((j) => j.kind === 'dot' && j.result === HitResult.IgnoreMiss), '缺 sliderendmiss：内置圆点（已知偏离）').toBe(true)
  expect(all.some((j) => j.kind === 'legacy' && (j.result === HitResult.LargeTickMiss || j.result === HitResult.IgnoreMiss)), '漏接 tick / 尾没有旧版判定').toBe(false)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
