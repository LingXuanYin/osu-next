// 48h：mania 长条头只在「头已命中、开始之后没松过手」时停在判定线；没命中的头、松手之后的头照官方继续滚过判定线
// （官方 `DrawableHoldNote.cs:255-271`，`DrawableHoldNoteHead.cs:56-64`）。内置外观（Argon）与导入旧版皮肤两条绘制路径各一组。
//
// 复跑：`node tools/local/e2e.mjs c-mania 42680 --gpu tests/48h-mania-hold-head.spec.ts`。
//
// 真实入口：选歌页导入 `.osz` 开局；旧版皮肤从设置页导入现画的 `.osk`；按键用真实键盘（4K 的 d f j k，列 0 = d）。
// 读数：`window.__owManiaScroll()` 的 `holds[]`（渲染器写进 Pixi 的头、尾、身位置；`droppedAtMs` 是渲染器这一帧用的「开始之后第一次松手时刻」）。
// 期望值本文件手写，不 import 生产模块的公式：
//   内置（Argon）：判定线 628、滚动长度 598（768 框架，舞台上下各留 30、判定线位置 110），时间跨度 11485 / 8 × 658 / 643.2；
//   旧版（皮肤带键图 → 旧版舞台组件启用，舞台 0..768）：判定线 768 − 124.8 = 643.2、滚动长度 643.2，时间跨度 11485 / 8 = 1435.625；
//   物件 y = 判定线 − (物件时刻 − 现在) / 时间跨度 × 滚动长度（逻辑单位），画布 y = 偏移 + 逻辑 y × 缩放（1280×720：缩放 0.9375、纵向偏移 0）。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { waitUntilTrackTime } from './helpers/gameplayReady'
import { pauseOnce, seekPaused } from './helpers/catch19f-page'
import { NOTE, buildOsz20b, geometryOf, importOszAndStart, readScroll, type ManiaScrollReading } from './helpers/maniaScroll20b'
import { bottomHalf, buildOsk, buildOsz, closeSettings, importOsk, openSettings, skinIni, solid } from './helpers/skin39k'

test.setTimeout(120_000)

interface PathSpec {
  readonly label: string
  readonly hitLine: number
  readonly scrollLength: number
  readonly timeRangeMs: number
  /** 列 0 的长条：头、尾时刻与它在读数里的下标。 */
  readonly headMs: number
  readonly tailMs: number
  readonly index: number
  readonly start: (page: Page) => Promise<void>
}

const ARGON: PathSpec = {
  label: '内置外观',
  hitLine: 628,
  scrollLength: 598,
  timeRangeMs: (11485 / 8) * (658 / 643.2),
  headMs: NOTE.longHeadMs,
  tailMs: NOTE.longTailMs,
  index: 2,
  start: async (page) => {
    await gotoSongSelect(page)
    await importOszAndStart(page, buildOsz20b('fixture-48h-argon'))
  },
}

const LEGACY_HEAD = 3000
const LEGACY_TAIL = 6000
const LEGACY: PathSpec = {
  label: '旧版皮肤',
  hitLine: 643.2,
  scrollLength: 643.2,
  timeRangeMs: 11485 / 8,
  headMs: LEGACY_HEAD,
  tailMs: LEGACY_TAIL,
  index: 0,
  start: async (page) => {
    await gotoSongSelect(page)
    await openSettings(page)
    // 键图让旧版舞台组件启用（官方门 `isLegacySkin && hasKeyTexture`）；音符、长条贴图是纯色，只为让旧版路径画自己的贴图。
    await importOsk(
      page,
      buildOsk(skinIni(), {
        'mania-key1.png': bottomHalf(40, 200, [220, 0, 0]),
        'mania-key2.png': bottomHalf(40, 200, [220, 0, 0]),
        'mania-note1.png': solid(40, 12, [255, 255, 255]),
        'mania-note1H.png': solid(40, 12, [0, 200, 255]),
        'mania-note1T.png': solid(40, 12, [255, 128, 0]),
        'mania-note1L.png': solid(40, 40, [255, 0, 128]),
      }),
    )
    await closeSettings(page)
    await importOszAndStart(page, buildOsz([`64,192,${LEGACY_HEAD},128,0,${LEGACY_TAIL}:0:0:0:0:`]))
  },
}

const close = (actual: number, expected: number, tol: number, label: string): void => {
  expect(Math.abs(actual - expected), `${label}：实际 ${actual}，期望 ${expected}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

function holdOf(r: ManiaScrollReading, index: number): ManiaScrollReading['holds'][number] {
  const hold = r.holds.find((h) => h.index === index)
  expect(hold, `长条 ${index} 应在场（现有 ${JSON.stringify(r.holds.map((h) => h.index))}）`).toBeDefined()
  return hold!
}

interface Sample {
  readonly t: number
  readonly hitLineY: number
  readonly headY: number | null
  readonly tailY: number | null
  readonly headHit: boolean
  readonly droppedAtMs: number | null
}

/** 页内逐帧采样（同一渲染帧只记一次，读数自带那一帧的游玩时刻）。 */
async function startSampler(page: Page, index: number): Promise<void> {
  await page.evaluate((i) => {
    const w = window as unknown as {
      __h48: { running: boolean; samples: unknown[] }
      __owManiaScroll: () => { trackTimeMs: number; hitLineY: number; holds: Array<{ index: number; headY: number; tailY: number; headHit: boolean; droppedAtMs: number | null }> }
    }
    w.__h48 = { running: true, samples: [] }
    let last = Number.NaN
    const tick = (): void => {
      if (!w.__h48.running) return
      const r = w.__owManiaScroll()
      if (r.trackTimeMs !== last) {
        last = r.trackTimeMs
        const h = r.holds.find((x) => x.index === i)
        w.__h48.samples.push({ t: r.trackTimeMs, hitLineY: r.hitLineY, headY: h?.headY ?? null, tailY: h?.tailY ?? null, headHit: h?.headHit ?? false, droppedAtMs: h?.droppedAtMs ?? null })
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, index)
}

async function stopSampler(page: Page): Promise<Sample[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __h48: { running: boolean; samples: Sample[] } }
    w.__h48.running = false
    return w.__h48.samples
  })
}

for (const path of [ARGON, LEGACY]) {
  test(`${path.label}：不按键，头漏判后越过判定线，位置等于按头时刻算出的滚动位置；身子长度不随时间缩短`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await path.start(page)
    await pauseOnce(page)
    const g = await geometryOf(page)
    const yOf = (objectMs: number, nowMs: number): number => g.yOf(path.hitLine - ((objectMs - nowMs) / path.timeRangeMs) * path.scrollLength)

    // 头的 meh 窗 136.5（OD 5）之后都已判 Miss：读两个时刻。
    const readings: Array<{ now: number; hold: ManiaScrollReading['holds'][number] }> = []
    for (const offset of [250, 450]) {
      await seekPaused(page, path.headMs + offset)
      const r = await readScroll(page)
      close(r.hitLineY, g.yOf(path.hitLine), 0.01, '判定线')
      close(r.timeRangeMs, path.timeRangeMs, 1e-3, '时间跨度')
      readings.push({ now: r.trackTimeMs, hold: holdOf(r, path.index) })
    }
    for (const { now, hold } of readings) {
      close(hold.headY, yOf(path.headMs, now), 0.01, `t=${now} 头 y（按头时刻算的滚动位置）`)
      close(hold.tailY, yOf(path.tailMs, now), 0.01, `t=${now} 尾 y`)
      expect(hold.headY, `t=${now} 头已越过判定线`).toBeGreaterThan(g.yOf(path.hitLine) + 20)
      expect(hold.droppedAtMs, '没按过').toBeNull()
    }
    close(readings[1]!.hold.bodyHeight, readings[0]!.hold.bodyHeight, 0.01, '身长不随时间缩短')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test(`${path.label}：真实键盘按住头，一直按住时头停在判定线；按到一半松手，松手后头逐帧离开判定线，位移 = 从松手时刻起按滚动速度走过的距离`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await path.start(page)
    const g = await geometryOf(page)
    const hitLineY = g.yOf(path.hitLine)

    await waitUntilTrackTime(page, path.headMs - 20)
    await startSampler(page, path.index)
    await page.keyboard.down('d')
    await waitUntilTrackTime(page, path.headMs + 900)
    await page.keyboard.up('d')
    await waitUntilTrackTime(page, path.headMs + 1300)
    const samples = await stopSampler(page)

    const dropped = samples.find((s) => s.droppedAtMs !== null)?.droppedAtMs
    expect(dropped, '松手之后读数里应有松手时刻').toBeDefined()
    const release = dropped as number
    expect(release, '松手在头之后、尾之前').toBeGreaterThan(path.headMs + 500)
    expect(release).toBeLessThan(path.tailMs)

    // 真实键盘的按下何时到达游戏由浏览器调度，可能晚于头时刻（仍在判定窗内）。头时刻之后、头还没判的帧：头照官方继续滚
    // （`DrawableHoldNote.cs:255-271` 只在 Head.IsHit 时钉住），位置 = 按头时刻算的滚动位置。
    const yOf = (objectMs: number, nowMs: number): number => g.yOf(path.hitLine - ((objectMs - nowMs) / path.timeRangeMs) * path.scrollLength)
    const beforeHit = samples.filter((s) => s.headY !== null && !s.headHit && s.t >= path.headMs)
    for (const s of beforeHit) close(s.headY!, yOf(path.headMs, s.t), 0.05, `头时刻之后、头还没判 t=${s.t.toFixed(1)} 头 y（照常滚动）`)
    // 一直按住（头已命中、松手之前）：头停在判定线上（回归）。
    const held = samples.filter((s) => s.headY !== null && s.headHit && s.droppedAtMs === null && s.t >= path.headMs && s.t < release)
    expect(held.length, `按住期间至少采到 10 帧（共 ${samples.length} 帧；头时刻之后、头还没判的有 ${beforeHit.length} 帧）`).toBeGreaterThan(10)
    for (const s of held) close(s.headY!, hitLineY, 0.01, `按住中 t=${s.t.toFixed(1)} 头 y`)

    // 松手之后：头 = 判定线 + (t − 松手) / 时间跨度 × 滚动长度，逐帧变大（Down 往下走）。
    const after = samples.filter((s) => s.headY !== null && s.droppedAtMs !== null && s.t > release)
    expect(after.length, `松手之后至少采到 8 帧（共 ${samples.length} 帧）`).toBeGreaterThan(8)
    let previous = hitLineY
    for (const s of after) {
      const expected = hitLineY + ((s.t - release) / path.timeRangeMs) * path.scrollLength * g.gs
      close(s.headY!, expected, 0.05, `松手后 t=${s.t.toFixed(1)} 头 y`)
      expect(s.headY!, `松手后 t=${s.t.toFixed(1)} 头逐帧离开判定线`).toBeGreaterThan(previous)
      previous = s.headY!
    }
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
