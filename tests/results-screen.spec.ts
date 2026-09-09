// 31 号票：结算页判定明细/时间分布/热力图/跨两局冻结文本契约。
//
// ⚠️ **本文件按票面所有权约束只写、不跑**（31 号票报告："🚫 不要跑 npx playwright test /
// npm run preview / npm run dev——多个 agent 并发会抢 4173 端口互相顶下线"，端到端由 leader
// 事后统一跑）。且这份 spec 依赖的接线（`mode`/`circleSize`/`scoreResultCounts`/
// `maximumResultCounts`/`hitEvents` 传进 `<Results>`）**尚未落地**——本文件描述的是接线完成后
// 应该成立的契约，leader 接线前跑这份 spec 会红在"结果面板没有渲染"这一步，不是本票逻辑的 bug。
// 接线内容见 31 号票最终报告的 wiringForLeader。
//
// 沿用 `gameplay-osu-tracer.spec.ts` 的合成谱面手法（不用真实社区谱面，不违反素材边界）。
import { test, expect } from '@playwright/test'
import { zipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'

interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

const CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 300 },
  { x: 400, y: 100, timeMs: 900 },
  { x: 100, y: 300, timeMs: 1500 },
  { x: 400, y: 300, timeMs: 2100 },
]

function buildTracerOsu(): string {
  const objects = CIRCLES.map((c) => `${c.x},${c.y},${c.timeMs},${c === CIRCLES[0] ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Results Screen Fixture
TitleUnicode:Results Screen Fixture
Artist:31 号票
ArtistUnicode:31 号票
Creator:31 号票
Version:Results
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
}

function buildTracerOsz(): Buffer {
  const osuText = buildTracerOsu()
  const wavDataUri = synthSoundDataUri({
    durationMs: 4000,
    layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }],
    volume: 0.05,
  })
  const wavBase64 = wavDataUri.slice('data:audio/wav;base64,'.length)
  const wavBytes = Uint8Array.from(Buffer.from(wavBase64, 'base64'))
  const zipped = zipSync({
    'results.osu': new TextEncoder().encode(osuText),
    'audio.wav': wavBytes,
  })
  return Buffer.from(zipped)
}

/** 完美演奏一局：导入谱面 → 开始 → 精确点击全部命中圈 → 等结算页出现。可重复调用（每次都是新一局）。 */
async function playOnePerfectRound(page: import('@playwright/test').Page): Promise<void> {
  const startButton = page.getByTestId('start-difficulty')
  await expect(startButton).toBeVisible()
  await startButton.click()

  const stage = page.getByTestId('playfield-stage')
  await expect(stage).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })

  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const targets = CIRCLES.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })

  await page.evaluate(async (scheduledTargets) => {
    function waitUntilTrackTime(target: number): Promise<void> {
      return new Promise((resolve) => {
        function poll() {
          const now = (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs()
          if (now >= target) {
            resolve()
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      })
    }
    const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    for (const t of scheduledTargets) {
      await waitUntilTrackTime(t.timeMs)
      stageEl.dispatchEvent(
        new PointerEvent('pointerdown', { clientX: t.clientX, clientY: t.clientY, button: 0, bubbles: true, cancelable: true }),
      )
    }
  }, targets)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 10_000 })
}

test('osu! 完美演奏：判定明细/时间分布/UR/热力图都渲染出与真实数据一致的内容', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await page.goto('/')

  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'results.osz',
    mimeType: 'application/octet-stream',
    buffer: buildTracerOsz(),
  })

  await playOnePerfectRound(page)

  // 判定明细：4 个物件全部 Great，占比 100%。
  await expect(page.getByTestId('results-breakdown-count-great')).toHaveText('4')
  await expect(page.getByTestId('results-breakdown-percent-great')).toHaveText('100%')

  // 完美演奏没有任何 miss 行——maximumResultCounts 里也不会有 Miss 键（applyBeatmap 模拟全 Great），
  // 所以 miss 行不应该出现（跟"即使 0 次也显示"那条只在 maximumResultCounts 真的包含该键时生效
  // 的语义一致）。
  await expect(page.getByTestId('results-breakdown-row-miss')).toHaveCount(0)

  // 完美演奏、零偏移：时间分布直方图应该只有正中格有计数，UR≈0，平均偏差≈0。
  await expect(page.getByTestId('results-histogram')).toBeVisible()
  await expect(page.getByTestId('results-unstable-rate')).toHaveText(/0\.00/)
  await expect(page.getByTestId('results-average-error')).toHaveText('0.00ms')

  // 热力图：4 次命中都精确命中物件中心 ⇒ 正中格 [16][16] 计数 = 4，其余格全 0。
  const heatmap = page.getByTestId('results-heatmap')
  await expect(heatmap).toBeVisible()
  const centreCell = heatmap.locator('[data-row="16"][data-col="16"]')
  await expect(centreCell).toHaveAttribute('data-count', '4')
  const nonCentreCount = await heatmap.locator('[data-count]:not([data-row="16"][data-col="16"])').evaluateAll(
    (cells) => cells.filter((c) => c.getAttribute('data-count') !== '0').length,
  )
  expect(nonCentreCount, '除正中格外不应该有任何格子有计数').toBe(0)

  expect(errors).toEqual([])
})

test('结算页文本从第一帧起即终值：连续两局，两次结算页出现瞬间数字就已经正确（不是异步补齐）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await page.goto('/')

  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'results.osz',
    mimeType: 'application/octet-stream',
    buffer: buildTracerOsz(),
  })

  // 第一局。
  await playOnePerfectRound(page)
  // 断言用 `toHaveText`（非 `toBeVisible`）：Playwright 在元素刚出现的第一次可查询状态就会读取
  // 文本并比较，如果文本要等一次数值滚动动画结束才对，这里会因为"文本在快照那一刻还不是终值"
  // 而抓到瞬时的错误值——但 `toHaveText` 自带重试轮询，单靠它不足以证明"第一帧就是终值"，
  // 所以额外读一次 `evaluate` 时刻的 DOM 文本，跳过 Playwright 的自动重试。
  const firstRankImmediate = await page.evaluate(
    () => document.querySelector('[data-testid="results-rank"]')?.textContent?.trim(),
  )
  expect(firstRankImmediate).toBe('SS')
  await expect(page.getByTestId('results-rank')).toHaveText('SS')
  await expect(page.getByTestId('results-score')).not.toHaveText('0')

  await page.getByTestId('results-back').click()

  // 回到选歌页，再打一局同一张图（第二局）。
  await page.getByTestId('start-difficulty').click()
  const stage = page.getByTestId('playfield-stage')
  await expect(stage).toBeVisible()

  // 第二局故意只点前两个物件、让后两个自动 miss，验证"每一局的结算页数字互相独立、
  // 不沿用上一局残留的任何状态"（严格不等断言）。
  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const partialTargets = CIRCLES.slice(0, 2).map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })
  await page.evaluate(async (scheduledTargets) => {
    function waitUntilTrackTime(target: number): Promise<void> {
      return new Promise((resolve) => {
        function poll() {
          const now = (window as unknown as { __owCurrentTrackTimeMs: () => number }).__owCurrentTrackTimeMs()
          if (now >= target) {
            resolve()
            return
          }
          requestAnimationFrame(poll)
        }
        poll()
      })
    }
    const stageEl = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    for (const t of scheduledTargets) {
      await waitUntilTrackTime(t.timeMs)
      stageEl.dispatchEvent(
        new PointerEvent('pointerdown', { clientX: t.clientX, clientY: t.clientY, button: 0, bubbles: true, cancelable: true }),
      )
    }
    // 等最后一个物件（第 4 个，2100ms）过期，让第 3/4 个自动 miss，结算页才会出现。
    await waitUntilTrackTime(2100 + 400)
  }, partialTargets)

  await expect(page.getByTestId('results')).toBeVisible({ timeout: 10_000 })

  const secondRankImmediate = await page.evaluate(
    () => document.querySelector('[data-testid="results-rank"]')?.textContent?.trim(),
  )
  // 2 Great + 2 Miss：不可能是 SS——严格不等于第一局，证明两局互相独立、且第二局的文本
  // 同样是"出现即终值"（不是延续第一局残留的 SS 再异步刷新成别的值）。
  expect(secondRankImmediate).not.toBe('SS')
  await expect(page.getByTestId('results-judged')).toHaveText('4 / 4')
  await expect(page.getByTestId('results-breakdown-count-miss')).toHaveText('2')

  expect(errors).toEqual([])
})
