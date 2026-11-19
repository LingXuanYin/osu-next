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

/**
 * 等交接停稳：共享 logo 的圆心、直径连续 `frames` 帧不变（读 `__owLogoFrame`，容差 0.001 px）、透明度连续不变（容差 1e-6），
 * 并且这段「不变」在交接时钟（`__owHandoffClock`，缺省 `performance.now()`）上持续了至少 `minStableMs`。读尺寸、读像素的用例在导航之后先调它，别在交接中途量。
 *
 * 269：只数帧不够。官方补间有原地停留的段：主菜单收起（TopLevel → Initial）时 logo 先等 150 ms 才开始缩放（`ButtonSystem.cs:462-475`，本仓 `MainMenu.svelte`
 * 的 `LOGO_COLLAPSE_DELAY_MS`），这 150 ms 里 logo 一帧都不变，而 8 帧在 60 Hz 只有 133 ms，Esc 之后紧接着等「停稳」会在 logo 还停在收起前的尺寸时放行
 * （`05b-menu-kiai-visualiser.spec.ts:780` 在远端偶发读到 2.41 px，期望 6.37 px；2.41 px 正是选歌页 logo 的条宽）。
 * `minStableMs` 缺省 250 ms：盖过最长的原地停留（150 ms）并留出一帧以上的余量；本机 32 Hz 下 8 帧本来就是 250 ms，只有 60 Hz 以上的机器多等一点。
 * 用例自己冻结了交接时钟时，时钟不走就不算停稳；要在冻结的时钟上判停稳的传 `minStableMs = 0`。
 */
export async function waitForLogoSettled(page: Page, frames = 8, minStableMs = 250): Promise<LogoFrameReading> {
  return page.evaluate(
    ([n, minMs]) =>
      new Promise<LogoFrameReading>((resolve, reject) => {
        const w = window as unknown as { __owLogoFrame?: () => LogoFrameReading | null; __owHandoffClock?: { now(): number } }
        const read = w.__owLogoFrame
        const handoffNow = (): number => w.__owHandoffClock?.now() ?? performance.now()
        const started = performance.now()
        let last: LogoFrameReading | null = null
        let stable = 0
        /** 这一段「不变」开始时的交接时钟读数（这一段第一帧的读数）。 */
        let stableSince = 0
        const tick = (): void => {
          const f = read?.() ?? null
          const now = handoffNow()
          if (f !== null && last !== null && ['cx', 'cy', 'diameter'].every((k) => Math.abs(f[k as keyof LogoFrameReading] - last![k as keyof LogoFrameReading]) < 0.001) && Math.abs(f.alpha - last.alpha) < 1e-6) stable += 1
          else {
            stable = 0
            stableSince = now
          }
          last = f
          if (f !== null && stable >= n && now - stableSince >= minMs) resolve(f)
          else if (performance.now() - started > 10000) reject(new Error('共享 logo 10 s 内没有停稳'))
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    [frames, minStableMs] as const,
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
