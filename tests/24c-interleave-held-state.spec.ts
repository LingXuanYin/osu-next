// 24c 号票收尾轮：核实方（v-24c-r1，opus 独立对抗核实）交接的交错场景补测——原稿
// `.tmp/v-24c-r1-specs/v24c-interleave.spec.ts`，本轮实现方整理进仓库（票面 `.scratch/rebuild/
// issues/24c-blocked-press-still-held.md`，核实报告 `.tmp/24c-verify-r1.md` §1/§5/§8(4)）。
//
// `tests/24c-blocked-press-held-state.spec.ts` 只覆盖了票面「偏离场景」字面写的那一种时序
// （全部松开后再按一个被拦的键）。这里补的是"放行键与被拦键交错按下/松开"的排列——合并 down/up
// 布尔模型（`CursorTrack`）不区分具体按键，理论上任意交错顺序都应该只要"还有任意一个点击动作
// 按着"就保持按住；下面 5 条从真实键盘/指针事件（`InputCapture` → `Gameplay.svelte` 门分支 →
// `OsuRuleset`）逐一实测这个不变量，不直接调 `ruleset.applyInput()`。
//
// 每条测试头部标注它在核实方 HEAD 对照跑里的角色：
//   「语义证明」= 纯 HEAD 上也绿——不是 24c 要修的那个 bug 本身会踩中的路径，证明的是"合并模型在
//     这种交错顺序下语义仍然正确"这件事本身，不作为修复前红的证据。
//   「修复检测器」= 纯 HEAD 上红（核实方记录的行号/现象见各条注释）——真正验证 24c 修复本体的用例。
//
// 夹具与 `tests/24c-blocked-press-held-state.spec.ts` 同一套：单滑条 80px（头 256,192→336,192），
// `SliderMultiplier=0.4`（官方 `[0.4,3.6]` 硬夹紧下限）/`SliderTickRate=1`/`beatLength=10000`——
// 头 3000ms，唯一 tick 13000ms，尾 23000ms（逐字核算见该文件头注释，不重复推导）。光标全程停在
// 头部坐标，不跟随滑条球移动（同一理由：排除"是否精确跟随"这个无关变量）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, seekToTrackTime, waitForNextRenderFrame } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { HitResult } from '../src/scoring/hitResult.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

function buildOsz(osuText: string, fileName: string, durationMs: number): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

function buildOsu(label: string, setId: number, hitObjectLine: string): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,10000,4,2,0,100,1,0

[Metadata]
Title:24c interleave ${label}
TitleUnicode:24c interleave ${label}
Artist:24c-agent
ArtistUnicode:24c-agent
Creator:24c-agent
Version:${label}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:0.4
SliderTickRate:1

[HitObjects]
${hitObjectLine}
`
}

// 头 3000ms、唯一 tick 13000ms、尾 23000ms——与 `tests/24c-blocked-press-held-state.spec.ts` 同一
// 逐字核算（`SliderMultiplier=0.4`/`SliderTickRate=1`/`beatLength=10000`/长度 80px）。
const SLIDER_LINE = '256,192,3000,2,0,L|336:192,1,80'
// 单个 23000ms 转盘，起点与上面滑条的头对齐，只是为了复用同一套时间常量，不代表两者必须相等。
const SPINNER_LINE = '256,192,3000,12,0,23000,0:0:0:0:'

async function stageBox(page: Page): Promise<{ left: number; top: number; width: number; height: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
}

const readGateBlockedCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { __owInputBlockingGateBlockedCount?: number }).__owInputBlockingGateBlockedCount ?? 0)

const readCursorDown = (page: Page) =>
  page.evaluate(() => (window as unknown as { __owOsuCursorIsDownAt: () => boolean }).__owOsuCursorIsDownAt())

function readCounts(page: Page): Promise<Record<number, number>> {
  return page.evaluate(() => {
    const r = (
      window as unknown as { __owGameplayRuleset?: () => { getScoreState: () => { scoreResultCounts: ReadonlyMap<number, number> } } | null }
    ).__owGameplayRuleset?.()
    const out: Record<number, number> = {}
    const c = r?.getScoreState().scoreResultCounts
    if (c) for (const [k, v] of c) out[k] = v
    return out
  })
}

function readSpinner(page: Page): Promise<{ current: number; total: number; spins: number }> {
  return page.evaluate(() => {
    const r = (
      window as unknown as { __owGameplayRuleset?: () => { spinnerStates: Array<{ currentRotationDeg: number; totalRotationDeg: number; completedFullSpins: number }> } | null }
    ).__owGameplayRuleset?.()
    const s = r!.spinnerStates[0]!
    return { current: s.currentRotationDeg, total: s.totalRotationDeg, spins: s.completedFullSpins }
  })
}

async function startPlay(
  page: Page,
  acronym: 'SG' | 'AL',
  label: string,
  setId: number,
  hitObjectLine: string,
): Promise<{ box: Awaited<ReturnType<typeof stageBox>>; transform: ReturnType<typeof createOsuPlayfieldTransform> }> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  const osz = buildOsz(buildOsu(label, setId, hitObjectLine), `24c-interleave-${label.toLowerCase()}.osu`, 26000)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `24c-interleave-${label.toLowerCase()}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await openSongSelectMods(page)
  const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
  await chip.click()
  await expect(chip).toHaveClass(/active/)
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  const box = await stageBox(page)
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  return { box, transform }
}

/** 修复前必红的那一类断言（`readCursorDown` 恒为 `false` 时会一直重试）——显式给短超时，
 *  理由与 `tests/24c-blocked-press-held-state.spec.ts` 头注释"为什么滑条要拉这么长"一节相同：
 *  不能让轮询吃满默认超时、把游玩拖到自然播完。 */
async function expectStillDown(page: Page, message: string): Promise<void> {
  await waitForNextRenderFrame(page)
  expect(await readCursorDown(page), message).toBe(true)
}

async function expectTickHit(page: Page, label: string): Promise<void> {
  await seekToTrackTime(page, 14500)
  const counts = await readCounts(page)
  expect(counts[HitResult.LargeTickHit] ?? 0, `${label}: tick 应命中，counts=${JSON.stringify(counts)}`).toBe(1)
  expect(counts[HitResult.LargeTickMiss] ?? 0, `${label}: 不应有 tick miss，counts=${JSON.stringify(counts)}`).toBe(0)
}

// ---------------------------------------------------------------------------------------------
// 场景 A（语义证明——核实方记录纯 HEAD 上也绿，不是修复本体的检测器）：
// 按住放行键 → 滑条身体期间按下被拦键（被拦，不影响） → 松开放行键，被拦键仍按住 → 应仍按住。
// 修复前也绿的原因：放行键从没释放过，`CursorTrack` 的按住区间本来就没关过；这条测的是"被拦键
// 的按下/松开不会误关一个仍然合法打开着的区间"，与 24c 要修的"被拦的按下本身要不要开区间"是
// 两件事，放在这里是为了和场景 B 对照，证明合并模型两边都对。
// ---------------------------------------------------------------------------------------------

test('SG-A（语义证明）：按住 Z（放行）→ X 被拦 → 松开 Z，X 仍按住：应保持按住、tick 命中', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, transform } = await startPlay(page, 'SG', 'SGA', 924401, SLIDER_LINE)
  const head = transform.toCanvas(256, 192)
  await page.mouse.move(box.left + head.x, box.top + head.y)

  await seekToTrackTime(page, 3000)
  await page.keyboard.down('z')
  await expect.poll(() => readCursorDown(page), { timeout: 3000 }).toBe(true)

  await seekToTrackTime(page, 6000)
  const before = await readGateBlockedCount(page)
  await page.keyboard.down('x')
  expect(await readGateBlockedCount(page), 'X 应被 SG 门拦下').toBe(before + 1)

  await seekToTrackTime(page, 9000)
  await page.keyboard.up('z')
  await expectStillDown(page, 'SG-A：松开 Z 后 X（被拦，仍按住）应该继续保持按住状态')

  await expectTickHit(page, 'SG-A')

  await page.keyboard.up('x')
  await waitForNextRenderFrame(page)
  expect(await readCursorDown(page), 'SG-A：全部松开后光标应回到未按下').toBe(false)
  expect(errors).toEqual([])
})

test('AL-A（语义证明）：按住 Z（放行）→ X 按放行又松开 → X 再按被拦 → 松开 Z，X 仍按住：应保持按住、tick 命中', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, transform } = await startPlay(page, 'AL', 'ALA', 924402, SLIDER_LINE)
  const head = transform.toCanvas(256, 192)
  await page.mouse.move(box.left + head.x, box.top + head.y)

  await seekToTrackTime(page, 3000)
  await page.keyboard.down('z')
  await expect.poll(() => readCursorDown(page), { timeout: 3000 }).toBe(true)

  await seekToTrackTime(page, 5000)
  const before = await readGateBlockedCount(page)
  await page.keyboard.down('x')
  expect(await readGateBlockedCount(page), 'AL：X（换键）第一次应放行').toBe(before)
  await page.keyboard.up('x')

  await seekToTrackTime(page, 6000)
  await page.keyboard.down('x')
  expect(await readGateBlockedCount(page), 'AL：X 连按第二下（同键）应被拦').toBe(before + 1)

  await seekToTrackTime(page, 9000)
  await page.keyboard.up('z')
  await expectStillDown(page, 'AL-A：松开 Z 后 X（被拦，仍按住）应该继续保持按住状态')

  await expectTickHit(page, 'AL-A')

  await page.keyboard.up('x')
  await waitForNextRenderFrame(page)
  expect(await readCursorDown(page), 'AL-A：全部松开后光标应回到未按下').toBe(false)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 场景 B（修复检测器——核实方记录纯 HEAD 上红：SG-B 在 `expectStillDown` 那一行，AL-B 同理）：
// 全部松开后按住被拦键（24c 修复本体：这次按下要开区间）→ 放行键按下又松开（不应误关区间）→
// 被拦键仍按住。这是票面「偏离场景」字面写的那种时序，加了一段放行键的按下/松开做对照。
// ---------------------------------------------------------------------------------------------

test('SG-B（修复检测器）：Z 打头后松开 → X 被拦并按住 → Z（放行）按下再松开：应保持按住、tick 命中', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, transform } = await startPlay(page, 'SG', 'SGB', 924403, SLIDER_LINE)
  const head = transform.toCanvas(256, 192)
  await page.mouse.move(box.left + head.x, box.top + head.y)

  await seekToTrackTime(page, 3000)
  await page.keyboard.down('z')
  await expect.poll(() => readCursorDown(page), { timeout: 3000 }).toBe(true)
  await page.keyboard.up('z')
  await expect.poll(() => readCursorDown(page), { timeout: 3000 }).toBe(false)

  await seekToTrackTime(page, 5000)
  const before = await readGateBlockedCount(page)
  await page.keyboard.down('x')
  expect(await readGateBlockedCount(page), 'X 应被 SG 门拦下').toBe(before + 1)
  await expectStillDown(page, 'SG-B：X 被拦但按住，光标应处于按下状态（24c 修复本体——修复前这里红）')

  await seekToTrackTime(page, 7000)
  await page.keyboard.down('z')
  expect(await readGateBlockedCount(page), 'SG：Z（同键）应放行').toBe(before + 1)
  await seekToTrackTime(page, 9000)
  await page.keyboard.up('z')
  await expectStillDown(page, 'SG-B：Z 松开后 X（被拦）仍按住，光标应仍处于按下状态')

  await expectTickHit(page, 'SG-B')

  await page.keyboard.up('x')
  await waitForNextRenderFrame(page)
  expect(await readCursorDown(page), 'SG-B：全部松开后光标应回到未按下').toBe(false)
  expect(errors).toEqual([])
})

test('AL-B（修复检测器）：Z 打头后松开 → Z 再按被拦并按住 → X（放行）按下再松开：应保持按住、tick 命中', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, transform } = await startPlay(page, 'AL', 'ALB', 924404, SLIDER_LINE)
  const head = transform.toCanvas(256, 192)
  await page.mouse.move(box.left + head.x, box.top + head.y)

  await seekToTrackTime(page, 3000)
  await page.keyboard.down('z')
  await expect.poll(() => readCursorDown(page), { timeout: 3000 }).toBe(true)
  await page.keyboard.up('z')
  await expect.poll(() => readCursorDown(page), { timeout: 3000 }).toBe(false)

  await seekToTrackTime(page, 5000)
  const before = await readGateBlockedCount(page)
  await page.keyboard.down('z')
  expect(await readGateBlockedCount(page), 'AL：Z 连按第二下（同键）应被拦').toBe(before + 1)
  await expectStillDown(page, 'AL-B：Z 被拦但按住，光标应处于按下状态（24c 修复本体——修复前这里红）')

  await seekToTrackTime(page, 7000)
  await page.keyboard.down('x')
  expect(await readGateBlockedCount(page), 'AL：X（换键）应放行').toBe(before + 1)
  await seekToTrackTime(page, 9000)
  await page.keyboard.up('x')
  await expectStillDown(page, 'AL-B：X 松开后 Z（被拦）仍按住，光标应仍处于按下状态')

  await expectTickHit(page, 'AL-B')

  await page.keyboard.up('z')
  await waitForNextRenderFrame(page)
  expect(await readCursorDown(page), 'AL-B：全部松开后光标应回到未按下').toBe(false)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// 转盘（修复检测器——核实方记录纯 HEAD 上红：画两圈期间旋转量约 0，见断言消息里的行为描述）：
// 被拦键按住期间画圈应该累积旋转（`DrawableSpinner` 读 `PressedActions`，同一套 `isDownAt` 机制），
// 松开后画圈不应该再累积（对照，证明这条测的确实是"按住状态"而不是"随便画都算"）。
// ---------------------------------------------------------------------------------------------

test('SG 转盘（修复检测器）：Z 放行后松开 → X 被拦并按住画两圈应累积约 720°；松开后再画一圈不应累积', async ({ page }) => {
  const errors = collectPageErrors(page)
  const { box, transform } = await startPlay(page, 'SG', 'SGSPIN', 924405, SPINNER_LINE)
  const R = 100
  const at = (theta: number) => {
    const p = transform.toCanvas(256 + R * Math.cos(theta), 192 + R * Math.sin(theta))
    return { x: box.left + p.x, y: box.top + p.y }
  }
  const circle = async (turns: number) => {
    const steps = 24
    for (let i = 1; i <= turns * steps; i++) {
      const p = at((2 * Math.PI * i) / steps)
      await page.mouse.move(p.x, p.y)
      await page.waitForTimeout(25)
    }
    await waitForNextRenderFrame(page)
    await waitForNextRenderFrame(page)
  }
  const p0 = at(0)
  await page.mouse.move(p0.x, p0.y)

  await seekToTrackTime(page, 5000)
  await page.keyboard.down('z')
  await page.keyboard.up('z')
  await waitForNextRenderFrame(page)
  expect(await readCursorDown(page)).toBe(false)

  const before = await readGateBlockedCount(page)
  await page.keyboard.down('x')
  expect(await readGateBlockedCount(page), 'X 应被 SG 门拦下').toBe(before + 1)

  const s0 = await readSpinner(page)
  await circle(2)
  const s1 = await readSpinner(page)
  const heldDelta = Math.abs(s1.current - s0.current)
  expect(heldDelta, `被拦键按住期间画两圈应累积约 720°，实际 ${heldDelta}（s0=${JSON.stringify(s0)} s1=${JSON.stringify(s1)}）——修复前这里约为 0`).toBeGreaterThan(600)

  await page.keyboard.up('x')
  await waitForNextRenderFrame(page)
  expect(await readCursorDown(page)).toBe(false)
  await circle(1)
  const s2 = await readSpinner(page)
  const releasedDelta = Math.abs(s2.current - s1.current)
  expect(releasedDelta, `全部松开后画圈不应累积旋转，实际 ${releasedDelta}（s1=${JSON.stringify(s1)} s2=${JSON.stringify(s2)}）`).toBeLessThan(30)
  expect(errors).toEqual([])
})
