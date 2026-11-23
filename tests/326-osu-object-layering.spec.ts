// 326：osu 物件层序照官方（早的在上），以及 approach circle 到物件时刻起 50 ms 淡出的端到端。
//
// 入口与暂停态取数同 `tests/17b-osu-play-feedback.spec.ts`（`startPlay17b`、`pauseOnce`、`seekPaused`）。
// 读数：钩子 `window.__owVisibility()`（渲染器这一帧真正写进 Pixi 的状态）：`drawIndex` 是圆的容器在物件层里的下标（大的画在上面；只有圆有），
// `approachAlpha` 是 approach circle 的透明度；期望值用同一次读数里的 `trackTimeMs` 算，不用名义时刻。
//
// 先红：两条在实现之前的提交（只有测试与 `drawIndex` 读数）上都红——T1 因为物件层还是创建顺序（c1 在下），T2 因为 approach 还不淡出（S+25 读到 0.9）。
// 证据在 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-layer326/`：`red1-e2e-chunk.txt`（旧版 T1 的红）、`red3-e2e-chunk.txt`（现版 spec 的红）。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { pauseOnce, seekPaused } from './helpers/catch19f-page'
import { waitUntilTrackTime } from './helpers/gameplayReady'
import { buildOsz17b, pressKeyInPageAt, readRuleset, startPlay17b } from './helpers/osu17b-fixtures'
import { HitResult, isHit } from '../src/scoring/hitResult.ts'

// CS 5（半径 32 osu!px）：c1 与 c2 相距约 44 px，两圆重叠；AR 5（preempt 1200 ms）；OD 5。
const MAP = {
  c1: { x: 150, y: 120, t: 2000 }, // 按下，准点命中；先出现
  c2: { x: 190, y: 138, t: 2200 }, // 与 c1 重叠，后出现
  late: { x: 420, y: 260, t: 3600 }, // 不按：看 approach 在物件时刻之后的淡出
} as const
const NO_SAMPLE = '0:0:0:0:'

function mapText(): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:layer326
TitleUnicode:layer326
Artist:layer326
ArtistUnicode:layer326
Creator:layer326
Version:Layer
Tags:
BeatmapID:0
BeatmapSetID:326000

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${MAP.c1.x},${MAP.c1.y},${MAP.c1.t},5,0,${NO_SAMPLE}
${MAP.c2.x},${MAP.c2.y},${MAP.c2.t},1,0,${NO_SAMPLE}
${MAP.late.x},${MAP.late.y},${MAP.late.t},5,0,${NO_SAMPLE}
`
}

interface VisibilityObject {
  readonly kind: string
  readonly time: number
  readonly visible: boolean
  readonly drawIndex?: number
  readonly approachVisible?: boolean
  readonly approachAlpha?: number
}
interface VisibilityRead {
  readonly trackTimeMs: number
  readonly objects: readonly VisibilityObject[]
}

async function readVisibility(page: Page): Promise<VisibilityRead> {
  const snap = await page.evaluate(() => (window as unknown as { __owVisibility?: () => unknown }).__owVisibility?.() ?? null)
  expect(snap, '钩子 __owVisibility 应存在（渲染器已构造）').not.toBeNull()
  return snap as VisibilityRead
}

function circleAt(snap: VisibilityRead, time: number): VisibilityObject {
  const o = snap.objects.find((x) => x.kind === 'circle' && x.time === time)
  expect(o, `t=${snap.trackTimeMs} 时 ${time} 的圆应在场`).toBeTruthy()
  return o!
}

test('物件层序：两个重叠的圆，先出现的（c1）画在上面；c1 命中后 +16、+50 ms 仍在上面', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  const { toClient } = await startPlay17b(page, buildOsz17b(mapText(), 'layer326.osu', 15000), 'layer326')
  // 真实鼠标先挪到 c1 上，再页内到点按 Z（`pressKeyInPageAt`）。
  await waitUntilTrackTime(page, MAP.c1.t - 200)
  const p = toClient(MAP.c1.x, MAP.c1.y)
  await page.mouse.move(p.x, p.y)
  await pressKeyInPageAt(page, info, { key: 'z', code: 'KeyZ', targetMs: MAP.c1.t, maxOvershootMs: 25, maxRetries: 10, seekBackMs: 120 })
  // 命中之后的读数全部实时取、不倒带：seek 会按没有这一下的输入重算，命中就丢了（实测：倒带后 c1 变成 miss）。
  const judgedAt = (await readRuleset(page)).circles.find((c) => c.time === MAP.c1.t)?.judgedAtMs ?? null
  expect(judgedAt, 'c1 应已判定（按下命中）').not.toBeNull()
  // 截图（OW_ARTIFACT_DIR 存在时写入）的方框：两圆之间。
  const centre = toClient(170, 130)
  const clip = { x: centre.x - 110, y: centre.y - 110, width: 220, height: 220 }
  const dir = process.env.OW_ARTIFACT_DIR
  if (dir) fs.mkdirSync(dir, { recursive: true })

  for (const dt of [16, 50]) {
    await waitUntilTrackTime(page, judgedAt! + dt)
    const result = (await readRuleset(page)).circles.find((c) => c.time === MAP.c1.t)?.result ?? null
    // `readRuleset` 的 result 是数字；断言前收窄成判定枚举（运行时不变）。
    expect(result !== null && isHit(result as HitResult), `命中后 +${dt} ms：c1 应仍是命中（读到 result=${result}）`).toBe(true)
    const snap = await readVisibility(page)
    const top = circleAt(snap, MAP.c1.t)
    const under = circleAt(snap, MAP.c2.t)
    expect(top.drawIndex, `c1 的 drawIndex（命中后 +${dt} ms）`).toBeDefined()
    expect(under.drawIndex, `c2 的 drawIndex（命中后 +${dt} ms）`).toBeDefined()
    expect(top.drawIndex!, `命中后 +${dt} ms：c1（早的）应画在 c2 之上，即下标更大`).toBeGreaterThan(under.drawIndex!)
    // 实时帧（不暂停、不倒带）：命中后 +16 ms 时 c2 的 approach 圈还压在已命中的 c1 上；文件名带读数里的轨道时刻。
    if (dir && dt === 16) {
      fs.writeFileSync(path.join(dir, `c2-approach-over-hit-c1-t${Math.round(snap.trackTimeMs)}.png`), await page.screenshot({ clip }))
    }
  }
  // 倒回 1800 取 c2 命中前的对照帧（放在所有命中状态的读数之后）。
  if (dir) {
    await pauseOnce(page)
    await seekPaused(page, 1800)
    fs.writeFileSync(path.join(dir, 'c2-approach-over-c1-t1800.png'), await page.screenshot({ clip }))
  }
  expect(errors).toEqual([])
})

test('approach circle：到物件时刻 S 起 50 ms 线性淡到 0（不按的圆，暂停态逐点读）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { toClient } = await startPlay17b(page, buildOsz17b(mapText(), 'layer326.osu', 15000), 'layer326')
  await pauseOnce(page)
  for (const dt of [0, 25, 49, 50, 100]) {
    await seekPaused(page, MAP.late.t + dt)
    const snap = await readVisibility(page)
    const o = circleAt(snap, MAP.late.t)
    // 期望 = 淡入已满的 0.9（S 时刻淡入项为 1）× (1 − 读数里的 (t − S) / 50)，夹到 [0, 1]。
    const d = snap.trackTimeMs - MAP.late.t
    const want = 0.9 * (1 - Math.min(1, Math.max(0, d / 50)))
    expect(o.approachVisible, `S+${d.toFixed(1)} 时未判定的圆 approach 应显示`).toBe(true)
    expect(o.approachAlpha, `S+${d.toFixed(1)} 时 approach 的 alpha`).toBeCloseTo(want, 6)
  }
  expect(errors).toEqual([])
  // 截图留给人看（OW_ARTIFACT_DIR 存在时写入）：S-25、S、S+25、S+50 四帧，裁到 late 圆附近（同一个 140 px 方框）。
  const dir = process.env.OW_ARTIFACT_DIR
  if (dir) {
    fs.mkdirSync(dir, { recursive: true })
    const lateCentre = toClient(MAP.late.x, MAP.late.y)
    const clip = { x: lateCentre.x - 70, y: lateCentre.y - 70, width: 140, height: 140 }
    for (const d of [-25, 0, 25, 50]) {
      await seekPaused(page, MAP.late.t + d)
      fs.writeFileSync(path.join(dir, `approach-fade-${d >= 0 ? '+' : ''}${d}.png`), await page.screenshot({ clip }))
    }
  }
})
