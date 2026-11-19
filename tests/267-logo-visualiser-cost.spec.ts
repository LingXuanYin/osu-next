// 267：主菜单 logo 频谱环每次取样的主线程耗时。
//
// 改前：每 50 ms 一次，在 rAF 回调里对 512 点时域采样自己算 200 个 bin 的 DFT（O(200×512) 次 sin/cos），实测 8–18 ms。
// 官方 `LogoVisualisation.cs:153` 直接读音轨现成的频谱；这里改读 `AnalyserNode` 的原生 FFT。
//
// 判据与实现无关：量「读了点唱机分析器（fftSize=512）的那些 rAF 回调」每次花多久——不管读的是时域还是频域方法。
// 做法：先于页面脚本装一层 `requestAnimationFrame` 包装 + 分析器读方法的探针，回调里若读过 fftSize=512 的分析器就记下这次回调的墙钟耗时
// （主菜单侧翼闪光读的是左右声道分析器，fftSize 是默认的 2048，不会混进来）。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { buildMenuTestOsu, buildMenuTestOsz, broadbandNoiseWav } from './helpers/menu05b'

declare global {
  interface Window {
    __ow267Costs?: number[]
  }
}

test('267：主菜单播放时，频谱环每次取样的 rAF 回调耗时有上限（不在主线程自算 DFT）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await page.addInitScript(() => {
    const costs: number[] = []
    window.__ow267Costs = costs
    let read = false
    const proto = AnalyserNode.prototype as unknown as Record<string, (...a: unknown[]) => unknown>
    for (const name of ['getFloatTimeDomainData', 'getByteTimeDomainData', 'getFloatFrequencyData', 'getByteFrequencyData']) {
      const orig = proto[name]!
      proto[name] = function (this: AnalyserNode, ...args: unknown[]): unknown {
        if (this.fftSize === 512) read = true
        return orig.apply(this, args)
      }
    }
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb: FrameRequestCallback): number =>
      raf((t) => {
        read = false
        const start = performance.now()
        try {
          cb(t)
        } finally {
          if (read) costs.push(performance.now() - start)
          read = false
        }
      })
  })
  await gotoSongSelect(page)

  const osuText = buildMenuTestOsu({ setId: 267001, version: 'Cost', previewTimeMs: 500, lastObjectTimeMs: 6000 })
  const osz = buildMenuTestOsz({ 'fixture.osu': osuText }, broadbandNoiseWav(8))
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'm267.osz', mimeType: 'application/octet-stream', buffer: osz })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  // 稳态：丢掉起播前后的头几次，再收满 30 次（每 50 ms 一次，约 1.5 s）。
  await page.waitForTimeout(800)
  await page.evaluate(() => {
    window.__ow267Costs!.length = 0
  })
  await expect.poll(() => page.evaluate(() => window.__ow267Costs!.length), { timeout: 20000 }).toBeGreaterThanOrEqual(30)
  const costs = await page.evaluate(() => window.__ow267Costs!.slice(0, 30))
  const sorted = [...costs].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]!
  const p90 = sorted[Math.floor(sorted.length * 0.9)]!
  testInfo.annotations.push({ type: 'cost-ms', description: JSON.stringify({ median, p90, max: sorted[sorted.length - 1], n: costs.length }) })
  console.log(`[267] 取样回调耗时 ms：median=${median.toFixed(2)} p90=${p90.toFixed(2)} max=${sorted[sorted.length - 1]!.toFixed(2)} n=${costs.length}`)

  // 改前 8–18 ms；原生 FFT 一次读几十微秒量级。门槛放在两者之间，给负载抖动留余量。
  expect(median, `取样回调耗时中位数 ${median.toFixed(2)} ms`).toBeLessThan(2)
  expect(p90, `取样回调耗时 p90 ${p90.toFixed(2)} ms`).toBeLessThan(5)
  expect(errors).toEqual([])
})
