// 325：滑条体照官方蛇形出现与收回（`SnakingSliderBody.UpdateProgress`，官方 pinned-b11b274d 的 osu.Game.Rulesets.Osu/Skinning/SnakingSliderBody.cs:73-100）。
//
// 怎么量：回放驱动（实况暂停后 seek 会撤掉实况按键的判定，回放 seek 会按回放帧重判），每个时刻暂停：
//   - 读数：渲染器这一帧画的蛇形段 [snakeStart, snakeEnd]（路径进度），是精确的断言；
//   - 像素：截图上量滑条体占了哪些像素，和同一块区域「滑条还没出现」时的参照图比，只量球、跟随圈、光标都碰不到的区域（跟随圈在追踪时约 2.4 个半径）。
//   1. 直滑条蛇形出现：AR 8 的 preempt 750 ms，蛇形用 preempt / 3 = 250 ms（不是淡入的 400 ms）。走到 80% 时右端在 80% 处。
//   2. 头没打中：结束后 60 ms 体仍是整条，不收回（官方只有头打中才收回，`DrawableSlider.cs:265-268`）。
//   3. 直滑条命中：球到 50% 时，球后面（头端一侧）的体已经吃掉，球前面的留着；到 90% 时球后面没有体；
//      判定后 20 ms 段已经空了，体的 alpha 是 (1 − 20/240) × (1 − 20/40)（整体 240 ms 乘上命中后的 40 ms，`DrawableSlider.cs:359-365`）。
//   4. 折返（2 程）命中：最后一程（奇数）从尾端往回吃：球到 90% 时，球与尾端之间没有体，段是 [0, 0.2]。
import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HitResult, isHit } from '../src/scoring/hitResult.ts'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { gotoSongSelect } from './helpers/navigation'
import { reloadAndSelectFirst, startReplayFromRanking } from './helpers/loader16b'
import { seedWatchReplay, requestSeekHook, readWatchProbe, type FrameAction } from './helpers/watch27'
import { waitForGameplayPlaying, waitForNextRenderFrame } from './helpers/gameplayReady'
import { buildOsz17b, readFeedback, readRuleset } from './helpers/osu17b-fixtures'
import { collectPageErrors } from './helpers/pageErrors'
import { decodePng } from './helpers/pngTools'

test.setTimeout(600_000)

/** 时间线（ms）：速度 = 100 × 1.4 / 500 = 0.28 osu!px/ms；AR 8 → preempt 750。 */
const VEL = 0.28
const spanMs = (len: number): number => len / VEL
const SL = {
  /** 直滑条，不按：头 miss，整条不收回。滑条编号 0。 */
  miss: { x: 60, y: 90, t: 2000, len: 300, slides: 1 },
  /** 直滑条，全程跟住：命中。滑条编号 1。 */
  hit: { x: 60, y: 200, t: 6000, len: 300, slides: 1 },
  /** 折返（2 程），全程跟住：命中，最后一程往回。滑条编号 2。 */
  rev: { x: 60, y: 300, t: 9000, len: 200, slides: 2 },
} as const
type Slider = { x: number; y: number; t: number; len: number; slides: number }
const endOf = (s: Slider): number => s.t + s.slides * spanMs(s.len)
const xEndOf = (s: Slider): number => s.x + s.len

function osuText(): string {
  const sl = (s: Slider) => `${s.x},${s.y},${s.t},6,0,L|${xEndOf(s)}:${s.y},${s.slides},${s.len}`
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:325 SNAKE
TitleUnicode:325 SNAKE
Artist:325
ArtistUnicode:325
Creator:325
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:932501

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:7
ApproachRate:8
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${sl(SL.miss)}
${sl(SL.hit)}
${sl(SL.rev)}
470,360,13000,5,0,0:0:0:0:
`
}

/** 回放：光标在滑条头按下，沿路径走完（折返时往回），最后 30 ms 松开。`miss` 不给任何输入。 */
function replayFrames(): FrameAction[] {
  const out: Array<{ timeMs: number; action: unknown }> = []
  const move = (t: number, x: number, y: number) => out.push({ timeMs: t, action: { kind: 'move', x, y, timeMs: t } })
  const down = (t: number, x: number, y: number) => out.push({ timeMs: t, action: { kind: 'down', x, y, timeMs: t, action: 'primary' } })
  const up = (t: number, x: number, y: number) => out.push({ timeMs: t, action: { kind: 'up', x, y, timeMs: t } })
  move(500, 470, 360)
  for (const s of [SL.hit, SL.rev]) {
    move(s.t - 100, s.x, s.y)
    down(s.t, s.x, s.y)
    const end = endOf(s)
    const span = spanMs(s.len)
    let lastX = s.x
    for (let t = s.t + 8; t <= end + 8; t += 8) {
      const p = Math.min(end, t) - s.t
      const spanIdx = Math.floor(p / span)
      const within = (p - spanIdx * span) / span
      const prog = spanIdx % 2 === 0 ? within : 1 - within
      lastX = s.x + s.len * Math.min(1, Math.max(0, prog))
      move(t, lastX, s.y)
    }
    up(end + 30, lastX, s.y)
  }
  out.sort((a, b) => a.timeMs - b.timeMs)
  return out
}

/** 像素判据：和参照图（同一块区域、滑条还没出现）的 RGB 绝对差之和超过这个数，就算「这里有滑条体」。 */
const DIFF = 45
/** 量取的带宽（osu!px，中线两侧）：体的宽度远大于它，但不会碰到上下两条滑条。 */
const BAND = 12
/** 体「在」：这一带至少一半的采样点不同于参照图（整条体时接近 1.0）。 */
const PRESENT_MIN = 0.5
/**
 * 体「吃掉了」：占比低于这个数。50% 时离球 95–105 px 的那一带靠着跟随圈的外缘，实测 6.3% 的像素不同，那是圈不是体（段的起点读数是精确的 0.5）。
 * 整条体与吃掉之间差一个数量级，取 0.25 两头都分得开。
 */
const EATEN_MAX = 0.25

type ShotPixels = ReturnType<typeof decodePng>
type ToImg = (xo: number, yo: number) => { x: number; y: number }

/** 在 [xFrom, xTo] × 中线带里，有滑条体的采样点占比（每 osu!px 采一列、每 2 个 osu!px 采一行）。 */
function bodyFraction(img: ShotPixels, ref: ShotPixels, toImg: ToImg, xFrom: number, xTo: number, yc: number): number {
  let hit = 0
  let n = 0
  for (let xo = xFrom; xo <= xTo; xo += 1) {
    for (let yo = yc - BAND; yo <= yc + BAND; yo += 2) {
      const p = toImg(xo, yo)
      const a = img.getPixel(p.x, p.y)
      const b = ref.getPixel(p.x, p.y)
      if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > DIFF) hit += 1
      n += 1
    }
  }
  return hit / n
}

/** 从右往左找第一列有滑条体（占比 ≥ 0.5）的 osu 横坐标：就是体的右端（含圆头）。 */
function rightmostBodyX(img: ShotPixels, ref: ShotPixels, toImg: ToImg, xFrom: number, xTo: number, yc: number): number {
  for (let xo = xTo; xo >= xFrom; xo -= 1) if (bodyFraction(img, ref, toImg, xo, xo, yc) >= 0.5) return xo
  return Number.NaN
}

/**
 * 光标拖尾（设置 `cursorTrailEnabled`，默认开）会把光标走过的路画在身体上，量像素时要关掉。写进设置库（库 `settings`、store `kv`，
 * 键即设置键名，与 `tests/helpers/firstRunStorage41.ts` 同一套布局）；随后的 `reloadAndSelectFirst` 重载页面，开机时读到。
 */
async function turnOffCursorTrail(page: Page): Promise<void> {
  await page.evaluate(
    (key) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('settings', 1)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('kv', 'readwrite')
          tx.objectStore('kv').put(false, key)
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
        req.onerror = () => reject(req.error)
      }),
    SETTINGS_SCHEMA.cursorTrailEnabled.key,
  )
}

test('325：滑条体的蛇形出现与收回照官方（回放驱动：每个时刻暂停，读蛇形段并量截图里体的像素范围）', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const shotDir = process.env.OW_325_SHOTS ?? process.env.OW_ARTIFACT_DIR
  const save = (name: string, png: Buffer): void => {
    if (!shotDir) return
    fs.mkdirSync(shotDir, { recursive: true })
    fs.writeFileSync(path.join(shotDir, name), png)
  }

  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'slider325.osz', mimeType: 'application/octet-stream', buffer: buildOsz17b(osuText(), 'slider325.osu', 15000) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30000 })
  await seedWatchReplay(page, replayFrames(), [])
  await turnOffCursorTrail(page)
  await reloadAndSelectFirst(page)
  await startReplayFromRanking(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  const vp = page.viewportSize()!
  await page.mouse.move(8, vp.height - 8)
  await page.keyboard.press('Space')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'replayPaused')
  // 暂停之后等舞台盒子稳定（连续两次读数相同），再等一帧画完，不靠定时等待。
  let lastBox = ''
  await expect
    .poll(
      async () => {
        const now = await page.evaluate(() => {
          const r = (document.querySelector('[data-testid="playfield-stage"]') as HTMLElement).getBoundingClientRect()
          return [r.left, r.top, r.width, r.height].join(',')
        })
        const stable = now === lastBox
        lastBox = now
        return stable
      },
      { timeout: 10_000 },
    )
    .toBe(true)
  await waitForNextRenderFrame(page)

  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const tf = createOsuPlayfieldTransform(box.width, box.height)
  const toClient = (x: number, y: number): { x: number; y: number } => {
    const p = tf.toCanvas(x, y)
    return { x: box.left + p.x, y: box.top + p.y }
  }

  const seekSettle = async (t: number): Promise<void> => {
    await requestSeekHook(page, t)
    await expect
      .poll(
        async () => {
          const p = await readWatchProbe(page)
          return p.playfieldTimeMs === p.trackTimeMs && Math.abs(p.trackTimeMs - t) <= 1
        },
        { timeout: 60_000 },
      )
      .toBe(true)
    await waitForNextRenderFrame(page)
  }

  // 每条滑条一个截图区域（osu 坐标 → 客户端矩形），中线 y 与 x 范围都带 40 的边。
  type Region = { x0: number; x1: number; y: number; clip: { x: number; y: number; width: number; height: number }; origin: { x: number; y: number } }
  const region = (s: Slider): Region => {
    const x0 = s.x - 40
    const x1 = xEndOf(s) + 40
    const a = toClient(x0, s.y - 40)
    const b = toClient(x1, s.y + 40)
    const clip = { x: Math.floor(a.x), y: Math.floor(a.y), width: Math.ceil(b.x) - Math.floor(a.x), height: Math.ceil(b.y) - Math.floor(a.y) }
    return { x0, x1, y: s.y, clip, origin: { x: clip.x, y: clip.y } }
  }
  const toImgOf = (r: Region): ToImg => (xo, yo) => {
    const c = toClient(xo, yo)
    return { x: Math.round(c.x - r.origin.x), y: Math.round(c.y - r.origin.y) }
  }
  const shot = async (r: Region, name: string): Promise<ShotPixels> => {
    const png = await page.screenshot({ clip: r.clip })
    save(name, png)
    return decodePng(png)
  }
  /** 本帧（上一次 seek 之后渲染的那一帧）滑条 `index` 的读数。 */
  const readingOf = async (index: number) => {
    const snap = await readFeedback(page)
    const r = snap.sliders.find((x) => x.index === index)
    return { trackTimeMs: snap.trackTimeMs, ...r! }
  }

  const readings: Record<string, unknown> = {}
  const missRegion = region(SL.miss)
  const hitRegion = region(SL.hit)
  const revRegion = region(SL.rev)

  // 参照图：所有滑条都还没出现（最早的 preempt 窗口在 1250 ms 开始）。
  await seekSettle(1000)
  const refMiss = await shot(missRegion, 'ref-miss.png')
  await seekSettle(5000)
  const refHit = await shot(hitRegion, 'ref-hit.png')
  await seekSettle(8000)
  const refRev = await shot(revRegion, 'ref-rev.png')

  // 1. 直滑条蛇形出现（头没打中，所以只有蛇形与淡入）。AR 8：蛇形 250 ms，淡入 400 ms。
  await seekSettle(SL.miss.t + 100)
  const fullMiss = await shot(missRegion, 'miss-full.png')
  const rightFull = rightmostBodyX(fullMiss, refMiss, toImgOf(missRegion), missRegion.x0, missRegion.x1, SL.miss.y)
  const capEnd = rightFull - xEndOf(SL.miss) // 圆头在尾端之外的半径（两端对称，量一次）
  expect.soft(Number.isFinite(rightFull), '整条体的右端能量到').toBe(true)
  const snakeT = SL.miss.t - 750 + 200 // 蛇形已走 200 / 250 = 0.8
  await seekSettle(snakeT)
  const snakingReading = await readingOf(0)
  const snaking = await shot(missRegion, 'miss-snake-80pct.png')
  const rightSnake = rightmostBodyX(snaking, refMiss, toImgOf(missRegion), missRegion.x0, missRegion.x1, SL.miss.y)
  const wantSnake = SL.miss.x + 0.8 * SL.miss.len + capEnd
  readings.snake80 = { t: snakeT, trackTimeMs: snakingReading.trackTimeMs, snakeStart: snakingReading.snakeStart, snakeEnd: snakingReading.snakeEnd, rightSnake, wantSnake, rightFull }
  expect.soft(Math.abs(snakingReading.snakeEnd - 0.8), `蛇形出现 200 ms 时段的终点 ${snakingReading.snakeEnd}，应为 0.8（旧版按淡入 400 ms 只到 0.5）`).toBeLessThanOrEqual(0.002)
  expect.soft(snakingReading.snakeStart, '蛇形出现时段的起点是头').toBe(0)
  expect.soft(Math.abs(rightSnake - wantSnake), `蛇形出现 200 ms 时体的右端 ${rightSnake}，应在 ${wantSnake.toFixed(0)} 附近`).toBeLessThanOrEqual(24)

  // 2. 头没打中：结束后 60 ms 体仍是整条（不收回）。60 ms 时球已经隐去（球在结束后 50 ms 淡出），只剩体本身。
  const missEnd = endOf(SL.miss)
  await seekSettle(missEnd + 60)
  const missHead = (await readRuleset(page)).circles.find((c) => c.sliderHead && c.time === SL.miss.t)
  const afterMissReading = await readingOf(0)
  const afterMiss = await shot(missRegion, 'miss-end60.png')
  const rightAfter = rightmostBodyX(afterMiss, refMiss, toImgOf(missRegion), missRegion.x0, missRegion.x1, SL.miss.y)
  readings.missEnd60 = { t: missEnd + 60, trackTimeMs: afterMissReading.trackTimeMs, snakeStart: afterMissReading.snakeStart, snakeEnd: afterMissReading.snakeEnd, rightAfter, rightFull }
  expect.soft(missHead?.judged, '头已判定（没打中）').toBe(true)
  expect.soft(missHead?.result !== null && missHead?.result !== undefined && isHit(missHead.result as HitResult), '头没打中').toBe(false)
  expect.soft(afterMissReading.snakeStart, '头没打中：段的起点仍是 0（不从头收回）').toBe(0)
  expect.soft(afterMissReading.snakeEnd, '头没打中：段的终点仍是 1（不从尾收回）').toBe(1)
  expect.soft(Math.abs(rightAfter - rightFull), `头没打中：结束后 60 ms 体的右端 ${rightAfter}，应与整条 ${rightFull} 相同`).toBeLessThanOrEqual(24)

  // 3. 直滑条命中：50% 时球后面（头端一侧）的已经吃掉，球前面（尾端一侧）留着；90% 时球后面没有体；判定后 20 ms 段已经空了。
  //    球和跟随圈（追踪时约 2.4 个半径）盖住球两侧约 90 osu px，所以像素只量离球远的那一段。
  const hitDur = endOf(SL.hit) - SL.hit.t
  const hitXAt = (f: number): number => SL.hit.x + f * SL.hit.len
  const halfT = SL.hit.t + 0.5 * hitDur
  await seekSettle(halfT)
  const hit50Reading = await readingOf(1)
  const hitHalf = await shot(hitRegion, 'hit-50pct.png')
  // 球后面的带：避开头圈（头在 x = 60，半径约 36，右缘到 96）；离球 95–105 px，贴着跟随圈的外缘（见 EATEN_MAX）。
  const behindHalf = bodyFraction(hitHalf, refHit, toImgOf(hitRegion), SL.hit.x + 45, hitXAt(0.5) - 95, SL.hit.y)
  const aheadHalf = bodyFraction(hitHalf, refHit, toImgOf(hitRegion), hitXAt(0.5) + 100, hitXAt(0.5) + 130, SL.hit.y)
  readings.hit50 = { t: halfT, trackTimeMs: hit50Reading.trackTimeMs, snakeStart: hit50Reading.snakeStart, snakeEnd: hit50Reading.snakeEnd, behindHalf, aheadHalf }
  expect.soft(Math.abs(hit50Reading.snakeStart - 0.5), `命中后 50%：段的起点 ${hit50Reading.snakeStart}，应为 0.5（球所在处）`).toBeLessThanOrEqual(0.002)
  expect.soft(hit50Reading.snakeEnd, '命中后 50%：段的终点仍是尾端').toBe(1)
  expect.soft(behindHalf, `命中后 50%：球后面（头端一侧，x 105–115）的体占 ${(behindHalf * 100).toFixed(1)}%，应已吃掉`).toBeLessThan(EATEN_MAX)
  expect.soft(aheadHalf, `命中后 50%：球前面（尾端一侧，离球 100 px 以外）的体占 ${(aheadHalf * 100).toFixed(1)}%，应留着`).toBeGreaterThanOrEqual(PRESENT_MIN)

  const ninetyT = SL.hit.t + 0.9 * hitDur
  await seekSettle(ninetyT)
  const hit90Reading = await readingOf(1)
  const hit90 = await shot(hitRegion, 'hit-90pct.png')
  const behind90 = bodyFraction(hit90, refHit, toImgOf(hitRegion), SL.hit.x + 45, hitXAt(0.9) - 100, SL.hit.y)
  readings.hit90 = { t: ninetyT, trackTimeMs: hit90Reading.trackTimeMs, snakeStart: hit90Reading.snakeStart, snakeEnd: hit90Reading.snakeEnd, behind90 }
  expect.soft(Math.abs(hit90Reading.snakeStart - 0.9), `命中后 90%：段的起点 ${hit90Reading.snakeStart}，应为 0.9`).toBeLessThanOrEqual(0.002)
  expect.soft(behind90, `命中后 90%：球后面的体占 ${(behind90 * 100).toFixed(1)}%，应没有`).toBeLessThan(EATEN_MAX)

  const hitEnd20 = endOf(SL.hit) + 20
  await seekSettle(hitEnd20)
  const hitEndReading = await readingOf(1)
  const hitEnd = await shot(hitRegion, 'hit-end20.png')
  const hitEndBody = bodyFraction(hitEnd, refHit, toImgOf(hitRegion), SL.hit.x + 15, xEndOf(SL.hit) - 110, SL.hit.y)
  readings.hitEnd20 = { t: hitEnd20, trackTimeMs: hitEndReading.trackTimeMs, snakeStart: hitEndReading.snakeStart, snakeEnd: hitEndReading.snakeEnd, hitEndBody, bodyAlpha: hitEndReading.bodyAlpha }
  expect.soft(hitEndReading.snakeStart, '判定后 20 ms：段是空的（起点等于终点）').toBe(hitEndReading.snakeEnd)
  expect.soft(hitEndReading.snakeEnd, '判定后 20 ms：段在尾端').toBe(1)
  expect.soft(hitEndBody, `判定后 20 ms：离开尾端的那一段体占 ${(hitEndBody * 100).toFixed(1)}%，应没有`).toBeLessThan(EATEN_MAX)
  // 体的 alpha：整体 240 ms 乘上命中后的 40 ms（按这一帧实际的时刻算，不取名义时刻）。
  const wantAlpha = (1 - (hitEndReading.trackTimeMs - endOf(SL.hit)) / 240) * (1 - (hitEndReading.trackTimeMs - endOf(SL.hit)) / 40)
  expect.soft(Math.abs(hitEndReading.bodyAlpha - wantAlpha), `判定后 20 ms 体的 alpha ${hitEndReading.bodyAlpha}，应为 ${wantAlpha.toFixed(4)}`).toBeLessThanOrEqual(1e-3)
  const hitHeadResult = headResultOf(await readRuleset(page), SL.hit.t)
  expect.soft(hitHeadResult !== null && isHit(hitHeadResult as HitResult), '命中的滑条头已判为命中').toBe(true)
  // 往回 seek 到 50%：段与体的 alpha 照这一刻重算，不沿用判定之后的状态（体的 40 ms、240 ms 淡出只在结束之后）。
  await seekSettle(halfT)
  const backReading = await readingOf(1)
  readings.hit50Back = { t: halfT, trackTimeMs: backReading.trackTimeMs, snakeStart: backReading.snakeStart, snakeEnd: backReading.snakeEnd, bodyAlpha: backReading.bodyAlpha }
  expect.soft(Math.abs(backReading.snakeStart - 0.5), `往回 seek 到 50%：段的起点 ${backReading.snakeStart}，应为 0.5`).toBeLessThanOrEqual(0.002)
  expect.soft(backReading.bodyAlpha, `往回 seek 到 50%：体的 alpha ${backReading.bodyAlpha}，应为 1`).toBe(1)

  // 4. 折返（2 程）：最后一程（奇数）从尾端往回吃。90% 时球在第 2 程的 80% 处（离头 40 px），段是 [0, 0.2]：尾端一侧的体都吃掉了。
  const revT = SL.rev.t + 0.9 * (endOf(SL.rev) - SL.rev.t)
  await seekSettle(revT)
  const revReading = await readingOf(2)
  const rev90 = await shot(revRegion, 'rev-90pct.png')
  const ballX = SL.rev.x + SL.rev.len * 0.2
  const eaten = bodyFraction(rev90, refRev, toImgOf(revRegion), ballX + 100, xEndOf(SL.rev) - 5, SL.rev.y)
  readings.rev90 = { t: revT, trackTimeMs: revReading.trackTimeMs, snakeStart: revReading.snakeStart, snakeEnd: revReading.snakeEnd, ballX, eaten }
  expect.soft(revReading.snakeStart, '折返 90%：最后一程是奇数，段从头端开始').toBe(0)
  expect.soft(Math.abs(revReading.snakeEnd - 0.2), `折返 90%：段的终点 ${revReading.snakeEnd}，应为 0.2（球的进度）`).toBeLessThanOrEqual(0.002)
  expect.soft(eaten, `折返 90%：球与尾端之间的体占 ${(eaten * 100).toFixed(1)}%，应没有（最后一程从尾端往回吃）`).toBeLessThan(EATEN_MAX)
  const revHeadResult = headResultOf(await readRuleset(page), SL.rev.t)
  expect.soft(revHeadResult !== null && isHit(revHeadResult as HitResult), '折返滑条的头已判为命中').toBe(true)

  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true })
    fs.writeFileSync(path.join(shotDir, '325-readings.json'), JSON.stringify(readings, null, 1))
  }
  info.annotations.push({ type: '325-readings', description: JSON.stringify(readings) })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

/** 滑条头（谱面时刻 `headTime`）的判定结果，没有判定就是 null。 */
function headResultOf(brief: { circles: ReadonlyArray<{ sliderHead: boolean; time: number; result: number | null }> }, headTime: number): number | null {
  const head = brief.circles.find((c) => c.sliderHead && c.time === headTime)
  return head?.result ?? null
}
