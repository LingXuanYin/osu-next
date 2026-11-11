// 05e 端到端共用件：共享 logo 的交接时钟与读数。
//
// 时钟：产品的交接与主菜单退场读 `window.__owHandoffClock?.now()`（`src/screens/sharedLogo/handoffClock.ts`），缺省 `performance.now()`。
// 这里装一个「可冻结、可手动推进、可解冻」的版本：平时跟着真实时间走（Intro、导航照常进行），用例在要读关键帧的那一刻冻结，
// 之后 `advanceHandoff` 按毫秒推进，每次推进后等几帧，让逐帧循环把新的值写出来。装在 `page.goto` 之前（`addInitScript`）。
//
// 读数：`window.__owLogoFrame()` 是共享层最近一帧算出的 logo 帧（圆心、直径、缩放、透明度），产品代码无条件暴露（同本仓 `window.__ow*` 钩子的惯例）。

import type { Page } from '@playwright/test'

export interface LogoFrameReading {
  cx: number
  cy: number
  diameter: number
  scale: number
  alpha: number
}

export async function installHandoffClock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let offset = 0
    let frozen: number | null = null
    const w = window as unknown as {
      __owHandoffClock: { now(): number }
      __owHandoffFreeze: () => void
      __owHandoffAdvance: (ms: number) => void
      __owHandoffThaw: () => void
    }
    w.__owHandoffClock = { now: () => (frozen !== null ? frozen : performance.now() - offset) }
    w.__owHandoffFreeze = () => {
      if (frozen === null) frozen = performance.now() - offset
    }
    w.__owHandoffAdvance = (ms: number) => {
      if (frozen !== null) frozen += ms
    }
    w.__owHandoffThaw = () => {
      if (frozen !== null) {
        offset = performance.now() - frozen
        frozen = null
      }
    }
  })
}

/** 等 `frames` 个 rAF。 */
export async function settleFrames(page: Page, frames = 3): Promise<void> {
  await page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n
        const tick = (): void => {
          left -= 1
          if (left <= 0) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    frames,
  )
}

export async function freezeHandoff(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owHandoffFreeze: () => void }).__owHandoffFreeze())
  await settleFrames(page, 2)
}

export async function advanceHandoff(page: Page, ms: number): Promise<void> {
  await page.evaluate((d) => (window as unknown as { __owHandoffAdvance: (ms: number) => void }).__owHandoffAdvance(d), ms)
  await settleFrames(page, 3)
}

export async function thawHandoff(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owHandoffThaw: () => void }).__owHandoffThaw())
}

export async function readLogoFrame(page: Page): Promise<LogoFrameReading> {
  const frame = await page.evaluate(() => (window as unknown as { __owLogoFrame?: () => LogoFrameReading | null }).__owLogoFrame?.() ?? null)
  if (frame === null) throw new Error('共享 logo 还没有算出任何一帧（window.__owLogoFrame 缺席或返回 null）')
  return frame
}

/** 等交接停稳：共享 logo 的圆心、直径连续 `frames` 帧不变（读 `__owLogoFrame`，容差 0.001 px）、透明度连续不变（容差 1e-6）。读尺寸、读像素的用例在导航之后先调它，别在交接中途量。 */
export async function waitForLogoSettled(page: Page, frames = 8): Promise<LogoFrameReading> {
  return page.evaluate(
    (n) =>
      new Promise<LogoFrameReading>((resolve, reject) => {
        const read = (window as unknown as { __owLogoFrame?: () => LogoFrameReading | null }).__owLogoFrame
        const started = performance.now()
        let last: LogoFrameReading | null = null
        let stable = 0
        const tick = (): void => {
          const f = read?.() ?? null
          if (f !== null && last !== null && ['cx', 'cy', 'diameter'].every((k) => Math.abs(f[k as keyof LogoFrameReading] - last![k as keyof LogoFrameReading]) < 0.001) && Math.abs(f.alpha - last.alpha) < 1e-6) stable += 1
          else stable = 0
          last = f
          if (f !== null && stable >= n) resolve(f)
          else if (performance.now() - started > 10000) reject(new Error('共享 logo 10 s 内没有停稳'))
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    frames,
  )
}

export async function logoOwner(page: Page): Promise<string> {
  return (await page.getByTestId('shared-logo').getAttribute('data-logo-owner')) ?? ''
}

/** 元素中心（视口坐标）。 */
export async function centreOf(page: Page, testId: string): Promise<{ cx: number; cy: number; width: number; height: number }> {
  const box = await page.getByTestId(testId).boundingBox()
  if (!box) throw new Error(`${testId} 没有盒子`)
  return { cx: box.x + box.width / 2, cy: box.y + box.height / 2, width: box.width, height: box.height }
}

/** 官方曲线的闭式（framework `DefaultEasingFunction.cs`）；期望值不调用产品的缓动实现。 */
export const inSine = (p: number): number => 1 - Math.cos((p * Math.PI) / 2)
export const outQuint = (p: number): number => 1 - (1 - p) ** 5
export const lerp = (a: number, b: number, k: number): number => a + (b - a) * k
