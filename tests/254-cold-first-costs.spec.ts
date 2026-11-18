// 254：冷启动与各处「第一次」的成本挪到看不见的时刻。
//
// F-N2（复查 F 的 N-2，`.scratch/rebuild/audit-2026-11-19/F.md`）：全站唯一的 `AudioContext` 原来在主菜单第一次判拍读侧翼振幅时才建
// （`MainMenu.svelte` 的 `kiaiTick` → `jukebox.getLeftAnalyser()` → `audioManager.context`）。`new AudioContext()` 是同步的：
// 浏览器要向音频服务取一次输出设备参数，本机（Windows，远程桌面会话）一次约 400 ms，远端 Linux 约 63 ms。
// 结果是主菜单出现后约 150 ms，logo、背景、频谱环一起停住约 0.4 s。
// 官方在启动时初始化音频设备（osu-framework `Audio/AudioManager.cs:182-199`，`pinned-framework-2026.629.0`），主菜单判拍时设备早已就绪。
// 修法：`main.ts` 在挂应用之前、与设置的 IndexedDB 读取并行时就把 context 建好。
//
// 量法：页内把 `AudioContext` 构造包一层，记下构造时页面上有没有应用画面（`#app` 有没有子元素）；另把构造本身拖慢 400 ms（复现本机的成本，
// 远端那 63 ms 量不出差别），再看主菜单出现后 2 s 内有没有被它撑出来的长帧。
import { test, expect, type Page } from '@playwright/test'

/** 注入的构造耗时（ms）：取本机复查读数（396–447 ms 的长帧，CPU 采样 415 / 452 个样本在 `new AudioContext()`）的量级。 */
const INJECTED_CTOR_MS = 400

interface CtorRecord {
  /** 构造开始的页内时刻（performance.now）。 */
  t: number
  /** 构造时 `#app` 里已经有元素（应用画面已挂上、动画在跑）。 */
  appMounted: boolean
}

async function installCtorProbe(page: Page): Promise<void> {
  await page.addInitScript((spinMs: number) => {
    const d = { ctors: [] as { t: number; appMounted: boolean }[], raf: [] as number[], menuAt: -1 }
    ;(window as unknown as { __ow254: typeof d }).__ow254 = d
    const Native = window.AudioContext
    class SlowAudioContext extends Native {
      constructor(...args: ConstructorParameters<typeof AudioContext>) {
        d.ctors.push({ t: performance.now(), appMounted: (document.getElementById('app')?.childElementCount ?? 0) > 0 })
        const end = performance.now() + spinMs
        while (performance.now() < end) {
          // 占住主线程，复现本机建 context 的同步成本
        }
        super(...args)
      }
    }
    window.AudioContext = SlowAudioContext
    const tick = (t: number): void => {
      d.raf.push(t)
      if (d.menuAt < 0 && document.querySelector('[data-testid="main-menu"]')) d.menuAt = t
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, INJECTED_CTOR_MS)
}

test('254 F-N2：AudioContext 在应用画面出现之前就建好，主菜单出现后不再为它停帧', async ({ page }) => {
  await installCtorProbe(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(2000)
  const d = await page.evaluate(() => (window as unknown as { __ow254: { ctors: CtorRecord[]; raf: number[]; menuAt: number } }).__ow254)
  // 主菜单出现后 2 s 内的帧间隔：只记（远端冷浏览器在这一段另有与本条无关的等渲染长帧，见报告 F-N4）。
  const after = d.raf.filter((t) => t >= d.menuAt && t <= d.menuAt + 2000)
  const gaps = after.slice(1).map((t, i) => Math.round((t - after[i]!) * 10) / 10)
  test.info().annotations.push({ type: '254-FN2', description: JSON.stringify({ ctors: d.ctors.map((c) => ({ ...c, t: Math.round(c.t), sinceMenu: Math.round(c.t - d.menuAt) })), menuAt: Math.round(d.menuAt), maxGapAfterMenu: Math.max(0, ...gaps) }) })
  expect(d.ctors.length, '全站只建一个 AudioContext，且到主菜单出现时已经建好').toBe(1)
  expect(d.ctors[0]!.appMounted, `AudioContext 要在应用画面挂上之前建好（实际在主菜单出现后 ${Math.round(d.ctors[0]!.t - d.menuAt)} ms 才建，那一帧被同步构造整块占住）`).toBe(false)
})
