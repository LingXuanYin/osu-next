// 266：过渡屏元数据块（官方 `MetadataInfo`）的淡入跑在合成器上，与两侧卡片同一个时钟。
//
// 官方：`PlayerLoader.cs:380-382` `MetadataInfo.Delay(500).FadeIn(500, Easing.OutQuint)`；卡片与右栏 `:622-629` 750 ms 起淡入、横移。
// 两者在同一条时钟上（Player 在后台线程装配，`:549-564`），所以「卡片已经出来、元数据还没出来」不会发生。
// 本仓的卡片与右栏是 140 起的合成器动画（`loaderSideTracks.ts`）；元数据原先由主线程每帧写 `--loader-metadata-alpha`，
// 主线程一停，它就冻住，卡片照走（模块复查 N1）。
//
//   A  元数据淡入途中主线程停 150 ms：屏幕上（CDP 截屏流）的元数据块照样在变亮，单调、且变化幅度跟得上官方曲线。
//   B  定格时钟下读计算样式：元数据的透明度仍是官方曲线（500 ms 起 500 ms OutQuint），曲线与时长没变。
//
// 采样写进 `OW_ARTIFACT_DIR`（远端 队列 跑完拉回 `<gate-dir>/<标签>-art/`）。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect, useRealLoaderClock } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { decodePng } from './helpers/pngTools'
import { installLoaderClock, setLoaderElapsed } from './helpers/loader16b'

// 截屏流量时序时关 tracing：Playwright 每个动作前后拍 DOM 快照，会强制整页排版、拖长主线程任务（261 报告、`tools/local/README.md`）。
test.use({ trace: 'off' })

const ART = process.env.OW_ARTIFACT_DIR

function artifact(name: string, data: unknown): void {
  if (!ART) return
  fs.mkdirSync(ART, { recursive: true })
  fs.writeFileSync(path.join(ART, name), JSON.stringify(data, null, 1))
}

/** 停顿从过渡屏时钟的这一刻起（元数据 500 ms 起淡入，此刻官方 alpha ≈ 0.14，之后 150 ms 里升到 ≈ 0.88）。 */
const STALL_AT_MS = 520
const STALL_MS = 150

function fixtureOsz(): Buffer {
  const osu = buildMenuTestOsu({ setId: 2660001, version: 'Meta', previewTimeMs: 1000, lastObjectTimeMs: 1500, title: '266 Metadata' })
    .replace(/\[HitObjects\][\s\S]*$/, '[HitObjects]\n256,192,1500,1,0,0:0:0:0:\n256,192,7000,1,0,0:0:0:0:\n')
  return buildMenuTestOsz({ 'meta.osu': osu }, toneWav(10))
}

async function importFixture(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([{ name: 'meta.osz', mimeType: 'application/octet-stream', buffer: fixtureOsz() }])
  await expect(page.getByTestId('beatmap-set').or(page.getByTestId('beatmap-row')).first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(1500)
}

/** OutQuint 1 − (1 − x)^5，x = (t − 500) / 500（`PlayerLoader.cs:380-382`）。 */
function officialMetadataAlpha(t: number): number {
  const x = Math.min(1, Math.max(0, (t - 500) / 500))
  return 1 - (1 - x) ** 5
}

test.describe('266 过渡屏元数据块的淡入在合成器上', () => {
  test('A 元数据淡入途中主线程停 150 ms：屏幕上的元数据块照样在变亮（单调、幅度跟得上官方曲线）', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    useRealLoaderClock(page)
    await importFixture(page)
    // 过渡屏根节点铺黑底、元数据块盖一层纯绿：屏幕上那块的绿通道 / 255 就是元数据此刻的有效 alpha（内容层 520 ms 时已是 1）。
    // 只改颜色，不碰位置、透明度与动画。
    await page.addStyleTag({
      content: [
        '.player-loader { background: #000 !important; }',
        '.loader-backdrop { visibility: hidden !important; }',
        '.loader-metadata { position: relative !important; }',
        ".loader-metadata::after { content: ''; position: absolute; inset: 0; z-index: 100; background: rgb(0, 255, 0); }",
      ].join('\n'),
    })
    await page.evaluate(
      ({ at, dur }) => {
        const w = window as unknown as { __stall266: { start: number; end: number; t: number; rect: { x: number; y: number; w: number; h: number } } | null }
        w.__stall266 = null
        const loop = (): void => {
          const root = document.querySelector<HTMLElement>('[data-loader-t]')
          if (root && Number(root.dataset.loaderT) >= at && w.__stall266 === null) {
            const r = document.querySelector<HTMLElement>('[data-testid="loader-metadata"]')!.getBoundingClientRect()
            const t = Number(root.dataset.loaderT)
            const start = performance.timeOrigin + performance.now()
            while (performance.timeOrigin + performance.now() - start < dur) {
              // 忙等
            }
            w.__stall266 = { start, end: performance.timeOrigin + performance.now(), t, rect: { x: r.x, y: r.y, w: r.width, h: r.height } }
            return
          }
          requestAnimationFrame(loop)
        }
        requestAnimationFrame(loop)
      },
      { at: STALL_AT_MS, dur: STALL_MS },
    )
    const cdp = await page.context().newCDPSession(page)
    const shots: { ts: number; data: string }[] = []
    cdp.on('Page.screencastFrame', (f) => {
      shots.push({ ts: f.metadata.timestamp! * 1000, data: f.data })
      void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
    })
    const viewport = page.viewportSize()!
    await cdp.send('Page.startScreencast', { format: 'png', maxWidth: viewport.width / 2, maxHeight: viewport.height / 2, everyNthFrame: 1 })
    await page.keyboard.press('Control+Enter')
    await expect(page.getByTestId('player-loader')).toBeVisible({ timeout: 10_000 })
    await expect.poll(() => page.evaluate(() => (window as unknown as { __stall266: unknown }).__stall266 !== null), { timeout: 15_000 }).toBe(true)
    await page.waitForTimeout(700)
    await cdp.send('Page.stopScreencast')
    const stall = await page.evaluate(
      () => (window as unknown as { __stall266: { start: number; end: number; t: number; rect: { x: number; y: number; w: number; h: number } } }).__stall266,
    )

    // 每帧：元数据块中心 9×9 区域的平均绿通道 / 255（截屏流是视口的一半）。
    const sx = shots.length > 0 ? decodePng(Buffer.from(shots[0]!.data, 'base64')).width / viewport.width : 0.5
    const cx = Math.round((stall.rect.x + stall.rect.w / 2) * sx)
    const cy = Math.round((stall.rect.y + stall.rect.h / 2) * sx)
    const frames = shots.map((s) => {
      const png = decodePng(Buffer.from(s.data, 'base64'))
      let sum = 0
      let n = 0
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          sum += png.getPixel(cx + dx, cy + dy)[1]
          n++
        }
      }
      return { t: Math.round(s.ts - stall.start), alpha: Number((sum / n / 255).toFixed(3)) }
    })
    const stallDur = stall.end - stall.start
    // 停顿开头的一两帧还是停之前提交的画面，从 40 ms 起算。
    const during = frames.filter((f) => f.t >= 40 && f.t <= stallDur)
    const after = frames.filter((f) => f.t >= stallDur + 400)
    artifact('A-metadata-during-stall.json', { stallAtLoaderT: stall.t, stallDur, centre: { cx, cy }, frames })
    const mid = shots.find((s) => s.ts - stall.start >= stallDur / 2)
    if (ART && mid) fs.writeFileSync(path.join(ART, 'A-stall-mid.png'), Buffer.from(mid.data, 'base64'))

    // 量的地方对：停顿过后元数据完全出来，那块是纯绿。
    expect(after.length, `停顿之后 400 ms 起的截屏帧：${JSON.stringify(frames)}`).toBeGreaterThan(0)
    expect(after[after.length - 1]!.alpha, `停顿过后元数据块中心的绿：${JSON.stringify(after)}`).toBeGreaterThan(0.9)
    // 停顿期间：至少 3 帧、alpha 单调不减（OutQuint 淡入单调），且升了至少 0.2。
    // 官方曲线在这 110 ms 里升约 0.4（t ≈ 560 → 670：0.47 → 0.88）；主线程推的淡入在这里一动不动。
    expect(during.length, `停顿期间的截屏帧：${JSON.stringify(frames)}`).toBeGreaterThanOrEqual(3)
    const seen = during.map((f) => f.alpha)
    expect(
      seen.every((a, i) => i === 0 || a >= seen[i - 1]! - 0.03),
      `元数据 alpha 单调不减：${JSON.stringify(during)}`,
    ).toBe(true)
    const rise = Math.max(...seen) - Math.min(...seen)
    expect(rise, `停顿期间屏幕上元数据 alpha 的升幅（官方约 0.4）：${JSON.stringify(during)}`).toBeGreaterThanOrEqual(0.2)
    // 停顿结束时屏幕上的值不落后官方曲线太多：取停顿最后一帧，对照「停顿开始时刻 + 帧时刻 − 一帧余量 50 ms」的官方值。
    const last = during[during.length - 1]!
    const expectedFloor = officialMetadataAlpha(stall.t + last.t - 50) - 0.1
    expect(last.alpha, `停顿末帧 t+${last.t}：屏幕 ${last.alpha}，官方下限 ${expectedFloor.toFixed(3)}`).toBeGreaterThanOrEqual(expectedFloor)
    expect(errors).toEqual([])
  })

  test('B 定格时钟下元数据透明度仍是官方曲线：500 ms 起 500 ms OutQuint（读计算样式）', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await installLoaderClock(page, 0)
    await importFixture(page)
    await page.keyboard.press('Control+Enter')
    await expect(page.getByTestId('player-loader')).toBeVisible()
    // 手算值：1 − (1 − x)^5，x = (t − 500) / 500。
    const expected: [number, number][] = [
      [0, 0],
      [400, 0],
      [500, 0],
      [520, 0.18463],
      [600, 0.67232],
      [750, 0.96875],
      [900, 0.99968],
      [1000, 1],
      [1500, 1],
    ]
    const got: unknown[] = []
    for (const [t, alpha] of expected) {
      await setLoaderElapsed(page, t)
      const a = await page.evaluate(() => Number(getComputedStyle(document.querySelector<HTMLElement>('[data-testid="loader-metadata"]')!).opacity))
      got.push({ t, a })
      // 关键帧按 10 ms 采样、相邻线性插值：OutQuint 起步最陡处误差 < 0.006。
      expect(Math.abs(a - alpha), `@${t} 元数据透明度 ${a}，官方 ${alpha}`).toBeLessThan(0.006)
    }
    artifact('B-curve.json', got)
    expect(errors).toEqual([])
  })
})
