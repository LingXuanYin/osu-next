// 49v：主菜单星幕喷泉——再次发射时，在飞的粒子不再永久留在 DOM 里（`StarFountain.shoot()` 只取消还没生成的粒子，已生成的按各自寿命结束后移除）。
//
// 运行：node tools/local/e2e.mjs c-menu 42700 --gpu tests/49v-fountain-particles-recycled.spec.ts
//
// 官方：`KiaiMenuFountains.Shoot` 每次发射对左右两座喷泉各调一次 `StarFountain.Shoot`（`StarFountain.cs`：重开一段 800 ms 的喷发窗口），粒子自己按 300–1000 ms 的寿命结束（`ParticleSpewer`）；
// 本仓每颗粒子是一个 DOM 节点，动画是 `fill: 'forwards'`（结束后看不见但还在），所以回收全靠消失计时器（`menuKiai.ts` 的 `FOUNTAIN_PARTICLE_DURATION_MAX = 1000`）。
//
// 场景：kiai 在 2500 ms 开、2700 关、3000 再开。两次发射间隔 500 ms，短于粒子寿命上限 1000 ms，所以第二次发射时第一次喷出的粒子里有一批还在飞；
// 第一次的喷发窗口（800 ms）也被第二次发射截断。数完整段时间里加进 DOM 的粒子总数，证明确实有第二次发射（单次喷发至多 2 × 192 = 384 颗）；
// 等到最长寿命再加余量之后，粒子节点数必须回到 0。
//
// 拔线（先红后绿由本文件满足）：`StarFountain.svelte` 的 `shoot()` 开头改回清掉全部计时器（含消失计时器）⇒ 红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { buildMenuTestOsu, buildMenuTestOsz, stereoToneWav } from './helpers/menu05b'
import { FOUNTAIN_PARTICLE_DURATION_MAX, FOUNTAIN_SHOOT_DURATION } from '../src/screens/menu/menuKiai.ts'

declare global {
  interface Window {
    __owMenuSeekTrackMs?: (ms: number) => void
    __owParticleAdds49v?: number
  }
}

const PARTICLES = '[data-testid="main-menu"] .star-fountain-particle'

async function importAndGoHome(page: Page, osuText: string): Promise<void> {
  const osz = buildMenuTestOsz({ 'fixture.osu': osuText }, stereoToneWav(20))
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'menu49v.osz', mimeType: 'application/octet-stream', buffer: osz })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
}

test('V1 主菜单两次发射（间隔 500 ms，短于粒子寿命上限）：最长寿命再加余量之后，DOM 里的粒子节点数回到 0', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importAndGoHome(
    page,
    buildMenuTestOsu({
      setId: 820049,
      version: 'FountainRecycle',
      previewTimeMs: 500,
      lastObjectTimeMs: 20000,
      kiaiPoints: [
        [2500, true],
        [2700, false],
        [3000, true],
      ],
    }),
  )

  // 数粒子节点加进 DOM 的次数（MutationObserver，不依赖产品里的任何计数）。
  await page.evaluate((selector) => {
    window.__owParticleAdds49v = 0
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of Array.from(r.addedNodes)) {
          if (!(n instanceof Element)) continue
          window.__owParticleAdds49v! += (n.matches(selector) ? 1 : 0) + n.querySelectorAll(selector).length
        }
      }
    }).observe(document.body, { childList: true, subtree: true })
  }, PARTICLES)

  // 跳到第一个效果点之前不远处（真实播放位置在推进，真实边缘检测在跑；做法同 05b 的喷泉用例）。
  await page.evaluate(() => window.__owMenuSeekTrackMs?.(2200))

  // 等两次发射都过去：第二次发射在音轨 3000 ms（跳转后约 800 ms），喷发窗口 800 ms，最长寿命 1000 ms；再留足余量。
  const settleMs = 800 + FOUNTAIN_SHOOT_DURATION + FOUNTAIN_PARTICLE_DURATION_MAX + 2500
  await expect.poll(() => page.evaluate(() => window.__owParticleAdds49v ?? 0), { timeout: 8000, message: '喷泉在发射' }).toBeGreaterThan(0)
  await page.waitForTimeout(settleMs)

  const adds = await page.evaluate(() => window.__owParticleAdds49v ?? 0)
  expect(adds, `加进 DOM 的粒子总数 ${adds}：多于单次喷发的上限 2 × 192 = 384，才说明第二次发射真的发生了（第一次的喷发窗口被它截断，仍有粒子在飞）`).toBeGreaterThan(384)
  const left = await page.locator(PARTICLES).count()
  expect(left, `最长寿命 + 余量之后 DOM 里还剩 ${left} 个粒子节点（被清掉消失计时器的在飞粒子会永远留在 DOM 里）`).toBe(0)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
