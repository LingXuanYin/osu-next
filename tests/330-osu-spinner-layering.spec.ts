// 330：osu 转盘的层序照官方（转盘在跟随点层之下）。
//
// 真实游玩里：转盘在场、跟随线穿过盘面、圆 A 的环爆（判定下层）在盘面上，三者同一帧可见时，跟随线与环爆画在转盘之上；
// 暂停后往回 seek 再走回来，每一帧层序不变。
// 读数是页内场景树（`installPixiAppCapture` 挂的 `window.__owTestPixiApp`，只读）：舞台直接子节点的下标就是绘制顺序（下标大的在上）。
// 同屏的判据是「这一帧里三者都有可见的」，不靠名义时刻。入口、按键与截图同 `tests/326-osu-object-layering.spec.ts`。
// 单测在 `src/modes/osu/OsuPlayfieldRenderer.spinnerLayering.test.mts`。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installPixiAppCapture } from './helpers/failVisual21e'
import { pauseOnce, seekPaused } from './helpers/catch19f-page'
import { waitUntilTrackTime } from './helpers/gameplayReady'
import { buildOsz17b, pressKeyInPageAt, readRuleset, startPlay17b } from './helpers/osu17b-fixtures'

// 转盘圆心 256,192（1000–4000）。A（2000）与 B（2400）同一连击、B 不开新连击：A 离盘心 30 osu!px，B 在盘外，A → B 的跟随线从盘心附近向外。CS 5（半径 32 osu!px）。
const MAP = {
  spinner: { x: 256, y: 192, t: 1000, end: 4000 },
  a: { x: 286, y: 192, t: 2000 }, // 压在转盘的中心环（盘心的白色圆环）上：按下，准点命中；环爆压在中心环上（中心环不透明，截图里看得出压的是哪一层）
  b: { x: 380, y: 250, t: 2400 }, // 不按；盘外
} as const
const NO_SAMPLE = '0:0:0:0:'

function mapText(): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:spin330
TitleUnicode:spin330
Artist:spin330
ArtistUnicode:spin330
Creator:spin330
Version:Spin
Tags:
BeatmapID:0
BeatmapSetID:330000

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
${MAP.spinner.x},${MAP.spinner.y},${MAP.spinner.t},12,0,${MAP.spinner.end},${NO_SAMPLE}
${MAP.a.x},${MAP.a.y},${MAP.a.t},1,0,${NO_SAMPLE}
${MAP.b.x},${MAP.b.y},${MAP.b.t},1,0,${NO_SAMPLE}
`
}

interface OrderReading {
  readonly trackTimeMs: number
  /** 舞台直接子节点的 label，按下标顺序（下标小的在下）。 */
  readonly stageLabels: readonly string[]
  /** 转盘容器在场（某个子节点可见）。 */
  readonly spinnerInUse: boolean
  /** 转盘容器的舞台顶层祖先的下标；不在场为 -1。 */
  readonly spinnerIndex: number
  readonly followIndex: number
  readonly belowIndex: number
  readonly objectsIndex: number
  /** 跟随点层里可见的子节点数。 */
  readonly followShown: number
  /** 判定下层里可见的子节点数（环爆）。 */
  readonly ringsShown: number
}

/** 读场景树：舞台是挂着 `osu-objects` 的那个容器；转盘容器取第一个在场的。 */
async function readOrder(page: Page): Promise<OrderReading> {
  const reading = await page.evaluate(() => {
    type PixiNode = { label: string; children: PixiNode[]; parent: PixiNode | null; visible: boolean }
    const w = window as unknown as { __owTestPixiApp?: { stage: PixiNode }; __owVisibility?: () => { trackTimeMs: number } }
    const app = w.__owTestPixiApp
    if (!app) return null
    const findStage = (n: PixiNode): PixiNode | null => {
      if (n.children.some((c) => c.label === 'osu-objects')) return n
      for (const c of n.children) {
        const hit = findStage(c)
        if (hit) return hit
      }
      return null
    }
    const stage = findStage(app.stage)
    if (!stage) return null
    const labelled = (n: PixiNode, label: string, out: PixiNode[] = []): PixiNode[] => {
      for (const c of n.children) {
        if (c.label === label) out.push(c)
        labelled(c, label, out)
      }
      return out
    }
    const inUse = (n: PixiNode): boolean => n.children.some((c) => c.visible)
    const spinner = labelled(stage, 'osu-spinner').find(inUse) ?? null
    let top: PixiNode | null = null
    if (spinner) {
      let k: PixiNode = spinner
      while (k.parent && k.parent !== stage) k = k.parent
      top = k
    }
    const at = (label: string): number => stage.children.findIndex((c) => c.label === label)
    const visibleKids = (label: string): number => {
      const layer = stage.children.find((c) => c.label === label)
      return layer ? layer.children.filter((c) => c.visible).length : 0
    }
    return {
      trackTimeMs: w.__owVisibility?.()?.trackTimeMs ?? -1,
      stageLabels: stage.children.map((c) => c.label),
      spinnerInUse: spinner !== null,
      spinnerIndex: top ? stage.children.indexOf(top) : -1,
      followIndex: at('osu-follow-points'),
      belowIndex: at('osu-judgement-below'),
      objectsIndex: at('osu-objects'),
      followShown: visibleKids('osu-follow-points'),
      ringsShown: visibleKids('osu-judgement-below'),
    }
  })
  expect(reading, '舞台与转盘的场景树应可读（渲染器已构造）').not.toBeNull()
  return reading as OrderReading
}

test('同屏：转盘、跟随线、判定下层的环爆同一帧在场时，跟随线与环爆画在转盘之上（读场景树顺序，并截图）', async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await installPixiAppCapture(page)
  const { toClient } = await startPlay17b(page, buildOsz17b(mapText(), 'spin330.osu', 15000), 'spin330')
  // 真实鼠标先挪到 A 上，再页内到点按 Z（同 326）。
  await waitUntilTrackTime(page, MAP.a.t - 200)
  const p = toClient(MAP.a.x, MAP.a.y)
  await page.mouse.move(p.x, p.y)
  await pressKeyInPageAt(page, info, { key: 'z', code: 'KeyZ', targetMs: MAP.a.t, maxOvershootMs: 25, maxRetries: 10, seekBackMs: 120 })
  // 命中之后的读数全部实时取、不倒带：seek 会按没有这一下的输入重算，命中就丢了（326 同款）。
  const judgedAt = (await readRuleset(page)).circles.find((c) => c.time === MAP.a.t)?.judgedAtMs ?? null
  expect(judgedAt, 'A 应已判定（按下命中）').not.toBeNull()
  // 命中后 100 ms：GREAT 的环还亮（dt 300 时已淡得看不清），环落在盘心上，压着盘面。
  await waitUntilTrackTime(page, judgedAt! + 100)
  const r = await readOrder(page)
  const where = `t=${r.trackTimeMs.toFixed(0)}，舞台顺序：${r.stageLabels.join(' < ')}`
  // 截图在断言之前写：红的时候也要留下现场（OW_ARTIFACT_DIR 存在时写入）：转盘圆心附近。
  const dir = process.env.OW_ARTIFACT_DIR
  if (dir) {
    fs.mkdirSync(dir, { recursive: true })
    const c = toClient(MAP.spinner.x, MAP.spinner.y)
    const clip = { x: c.x - 170, y: c.y - 170, width: 340, height: 340 }
    fs.writeFileSync(path.join(dir, `spin330-same-frame-t${Math.round(r.trackTimeMs)}.png`), await page.screenshot({ clip }))
  }
  expect(r.spinnerInUse, `转盘应在场（${where}）`).toBe(true)
  expect(r.followShown, `跟随线应有可见的（${where}）`).toBeGreaterThan(0)
  expect(r.ringsShown, `判定下层应有可见的环爆（${where}）`).toBeGreaterThan(0)
  expect(r.spinnerIndex, `转盘应在跟随点层之下（${where}）`).toBeLessThan(r.followIndex)
  expect(r.spinnerIndex, `转盘应在判定下层之下（${where}）`).toBeLessThan(r.belowIndex)
  expect(r.followIndex, `跟随点层应在判定下层之下（${where}）`).toBeLessThan(r.belowIndex)
  expect(r.belowIndex, `判定下层应在物件层之下（${where}）`).toBeLessThan(r.objectsIndex)
  expect(errors).toEqual([])
})

test('往回 seek 之后层序不变：暂停后往回 seek 再走回来，每一帧转盘都在跟随点层之下', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installPixiAppCapture(page)
  await startPlay17b(page, buildOsz17b(mapText(), 'spin330.osu', 15000), 'spin330')
  await pauseOnce(page)
  let framesWithSpinner = 0
  for (const ms of [3000, 2300, 1500, 2300, 3000]) {
    await seekPaused(page, ms)
    const r = await readOrder(page)
    if (!r.spinnerInUse) continue
    framesWithSpinner++
    expect(r.spinnerIndex, `转盘应在跟随点层之下（t=${r.trackTimeMs.toFixed(0)}，舞台顺序：${r.stageLabels.join(' < ')}）`).toBeLessThan(r.followIndex)
  }
  expect(framesWithSpinner, '应有转盘在场的帧').toBeGreaterThan(0)
  expect(errors).toEqual([])
})
