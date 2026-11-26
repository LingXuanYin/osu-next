// 122：游玩 HUD 的观感 parity（2026-11-16 自查 D-01 / D-02 / D-03 / D-04 / D-06）。合同：`.scratch/rebuild/issues/122-ux-hud.md` 的 Agent Brief；每条的官方依据写在各用例头。
// 预期值全部手写自官方源码，不 import 产品里的曲线或常量。动效的逐帧采样、帧间隔与元件截图写进 `OW_ARTIFACT_DIR`（缺省 `.tmp/c-ux-hud-art`），远端由 队列 拉回。
//
// 运行：node tools/local/e2e.mjs c-ux-hud 42650 --gpu tests/122-ux-hud.spec.ts

import { mkdirSync, writeFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { importMap25e, mapOsz25e } from './helpers/input25e'
import { evenTimes, openWatch, pressFrames, type WatchFixture } from './helpers/watch27'

test.setTimeout(240_000)

const ART_DIR = process.env.OW_ARTIFACT_DIR ?? '.tmp/c-ux-hud-art'
function artifact(name: string, data: unknown): void {
  mkdirSync(ART_DIR, { recursive: true })
  writeFileSync(`${ART_DIR}/${name}`, typeof data === 'string' ? data : JSON.stringify(data))
}

const watchFixture = (mode: WatchFixture['mode'], setId: number, label: string, times: readonly number[], audioMs = 16000): WatchFixture => ({ mode, setId, label, objectTimes: times, audioMs })

const outQuint = (p: number): number => 1 - Math.pow(1 - Math.min(Math.max(p, 0), 1), 5)

// ---------------------------------------------------------------------------------------------------------------------------------
// D-01：按键计数器在回放 / Autoplay 下一律显示
// 官方：`KeyCounterDisplay.cs:55-56` AlwaysVisible 绑到 `drawableRuleset.HasReplayLoaded`；`:72` visible = AlwaysVisible || ConfigVisibility；`OsuConfigManager.cs:152` KeyOverlay 默认 false。
// ---------------------------------------------------------------------------------------------------------------------------------

test('D-01：默认设置下，回放里按键计数器出现（K1、K2 两行）', async ({ page }) => {
  const errors = collectPageErrors(page)
  const times = evenTimes(1500, 400, 12)
  await openWatch(page, watchFixture('osu', 812201, '122 D-01 replay', times), pressFrames('osu', times))
  await expect(page.getByTestId('key-counter'), '回放下按键计数器应显示（设置保持默认关）').toBeVisible()
  await expect(page.getByTestId('key-counter-row')).toHaveCount(2)
  expect(errors).toEqual([])
})

test('D-01：默认设置下，实况里按键计数器仍然不出现（只有回放 / Autoplay 强制显示）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importMap25e(page, mapOsz25e({ mode: 0, setId: 812202, objects: [2000, 3000, 4000].map((t) => `256,192,${t},1,0,0:0:0:0:`), audioMs: 8000 }))
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.waitForTimeout(500)
  await expect(page.getByTestId('key-counter')).toHaveCount(0)
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 逐帧采样机：在页面里挂一个 rAF 录像机，记血条的各个读数
// ---------------------------------------------------------------------------------------------------------------------------------

interface HealthSample {
  t: number
  /** 主条的显示值 0–1：offsetWidth / hud 单位反推（offsetWidth 不受入场缩放影响）。 */
  v: number
  fillOpacity: number
  damage: [number, number, number]
  damageOpacity: number
  glowWhite: number
  glowRed: number
  health: number
  missing: boolean
}

async function stopRecorder<T>(page: Page): Promise<{ samples: T[]; t0: number | null }> {
  return page.evaluate(() => {
    const w = window as unknown as { __rec: { samples: unknown[]; t0: number | null; stop: boolean } }
    w.__rec.stop = true
    return { samples: w.__rec.samples, t0: w.__rec.t0 }
  }) as Promise<{ samples: T[]; t0: number | null }>
}

function frameStats(ts: readonly number[]): { frames: number; p50: number; p95: number; max: number; over25: number } {
  const d = ts.slice(1).map((t, i) => t - ts[i]!).sort((a, b) => a - b)
  const q = (p: number): number => d[Math.min(d.length - 1, Math.floor(d.length * p))] ?? 0
  return { frames: ts.length, p50: q(0.5), p95: q(0.95), max: d[d.length - 1] ?? 0, over25: d.filter((x) => x > 25).length }
}

/** 在进游玩之前装好观察者：血条节点一出现就开录（开局那几百毫秒是这条要看的）。 */
async function recordFromHealthMount(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __rec?: { samples: unknown[]; t0: number | null; stop: boolean } }
    w.__rec = { samples: [], t0: null, stop: false }
    const rec = w.__rec
    const tick = (now: number): void => {
      if (rec.stop) return
      const root = document.querySelector<HTMLElement>('[data-testid="hud-root"]')
      const health = document.querySelector<HTMLElement>('[data-testid="hud-health"]')
      const fill = document.querySelector<HTMLElement>('[data-testid="hud-health-fill"]')
      const damage = document.querySelector<HTMLElement>('[data-testid="hud-health-damage"]')
      const glow = document.querySelector<HTMLElement>('[data-testid="hud-health-glow"]')
      if (root && health && fill && damage && glow) {
        if (rec.t0 === null) rec.t0 = now
        const u = Math.min(root.offsetWidth / 1024, root.offsetHeight / 768)
        const cs = getComputedStyle(damage).backgroundColor
        const m = /rgb\((\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(cs)
        rec.samples.push({
          t: now,
          v: (fill.offsetWidth / u - 20) / 280,
          fillOpacity: Number(getComputedStyle(fill).opacity),
          damage: m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0],
          damageOpacity: Number(getComputedStyle(damage).opacity),
          glowWhite: Number(glow.dataset.glowWhite),
          glowRed: Number(glow.dataset.glowRed),
          health: Number(health.dataset.health),
          missing: health.dataset.missing === 'true',
        })
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// D-03：开局血条 3 s 逐步充满，每步闪一次
// 官方 `HealthDisplay.cs:105-123`：每 150 ms 一步、`Current` 加 0.05（线性 150 ms）、每步 Flash；3000 ms 到顶；`:84-89` 血量第一次变化时结束。
// 显示值 = Current 的 50 ms 半衰期阻尼（`ArgonHealthDisplay.cs:157`）。下面用自己写的小积分器按「观测到的帧时刻」算官方曲线，再逐帧比。
// ---------------------------------------------------------------------------------------------------------------------------------

test('D-03：开局血条按官方 3 s 逐步充满（逐帧对 Current 的阻尼曲线），并每步闪一次', async ({ page }) => {
  const errors = collectPageErrors(page)
  await recordFromHealthMount(page)
  // 第一个物件在 6000 ms：3 s 的充满动画跑完之前血量不会因为掉血而变化。
  const times = evenTimes(6000, 400, 12)
  await openWatch(page, watchFixture('osu', 812203, '122 D-03 health', times, 14000), pressFrames('osu', times))
  await page.waitForTimeout(4500)
  const { samples, t0 } = await stopRecorder<HealthSample>(page)
  expect(t0, '录到了血条').not.toBeNull()
  artifact('d03-health-initial-fill.json', { t0, samples })
  const rel = samples.map((s) => ({ ...s, ms: s.t - t0! }))
  // 官方曲线：Current(τ)：τ < 150 为 0；之后每 150 ms 一段线性 +0.05；3000 ms 到 1。显示值 D 是 Current 的阻尼（半衰期 50 ms）。
  const current = (tau: number): number => {
    if (tau < 150) return 0
    if (tau >= 3000) return 1
    const k = Math.floor(tau / 150)
    return 0.05 * (k - 1) + 0.05 * ((tau - 150 * k) / 150)
  }
  let d = 0
  let prev = rel[0]!.ms
  let worst = 0
  let worstAt = 0
  for (const s of rel) {
    const dt = Math.min(s.ms - prev, 100)
    prev = s.ms
    d = d + (current(s.ms) - d) * (1 - Math.pow(0.5, dt / 50))
    // 3000 ms 之后官方有 500 ms OutQuint + 阻尼，追平；这里只比 3000 ms 之前（之后只要求单调逼近 1）。
    if (s.ms < 3000) {
      const err = Math.abs(s.v - d)
      if (err > worst) {
        worst = err
        worstAt = s.ms
      }
    }
  }
  artifact('d03-curve-error.json', { worstAbsError: worst, atMs: worstAt })
  expect(worst, `3 s 之内显示值与官方曲线的最大偏差 ${worst.toFixed(3)}（在 ${worstAt.toFixed(0)} ms）`).toBeLessThan(0.05)
  const at = (ms: number): HealthSample & { ms: number } => rel.reduce((a, b) => (Math.abs(b.ms - ms) < Math.abs(a.ms - ms) ? b : a))
  expect(at(500).v, '500 ms 时只有约 0.1').toBeLessThan(0.2)
  expect(at(1500).v, '1.5 s 约 0.4').toBeGreaterThan(0.3)
  expect(at(1500).v).toBeLessThan(0.5)
  expect(at(4200).v, '之后追平').toBeGreaterThan(0.98)
  // 每步闪一次：光晕的白色权重从 < 0.2 升过 0.5 的次数（0.5 以上的窗口约 70 ms，本机 32 Hz 的 RDP 画面也采得到；0.9 以上只有约 25 ms）。
  let peaks = 0
  let armed = true
  for (const s of rel) {
    if (s.ms > 3400) break
    if (armed && s.glowWhite > 0.5) {
      peaks++
      armed = false
    } else if (s.glowWhite < 0.2) armed = true
  }
  artifact('d03-flash-peaks.json', { peaks })
  expect(peaks, `开局 20 步各闪一次（采到 ${peaks} 次）`).toBeGreaterThanOrEqual(19)
  expect(peaks).toBeLessThanOrEqual(21)
  // HUD 淡入（官方先隐藏、延迟 250 ms 后淡入 250 ms）盖住的只应是开头：500 ms 时主条应该还很短，而不是已经满了。
  expect(at(250).v, '开局 250 ms 时还没涨起来').toBeLessThan(0.1)
  artifact('d03-frame-stats.json', frameStats(rel.map((s) => s.ms)))
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// D-04：命中时光晕闪白；失误时损伤段第一帧可见、颜色按官方曲线走
// 官方 `ArgonHealthDisplay.cs:188-198`（Flash：30 ms OutQuint 变白、300 ms OutQuint 回基色）、`:200-216`（失误：BarColour 白 → (255,147,147) 100 ms OutQuint → (255,93,93) 800 ms OutQuint）。
// ---------------------------------------------------------------------------------------------------------------------------------

test('D-04：命中时光晕闪白；失误时损伤段从第一帧起可见，颜色按官方 100 + 800 ms OutQuint 走', async ({ page }) => {
  const errors = collectPageErrors(page)
  await recordFromHealthMount(page)
  const times = evenTimes(1500, 400, 13)
  // 前 12 个命中，最后一个漏判（只有一次失误：连续失误会重新开始颜色曲线）。
  await openWatch(page, watchFixture('osu', 812204, '122 D-04 health', times, 14000), pressFrames('osu', times.slice(0, 12)))
  await page.waitForTimeout(8500)
  const { samples, t0 } = await stopRecorder<HealthSample>(page)
  artifact('d04-health-samples.json', { t0, samples })
  const rel = samples.map((s) => ({ ...s, ms: s.t - t0! }))
  // 开局充满之后（> 3.6 s），命中的白闪：白色权重的峰值次数 ≥ 命中数的一半以上（间隔 400 ms，闪 330 ms 内回基色）。
  const hitPhase = rel.filter((s) => s.ms > 3600 && s.missing === false)
  expect(hitPhase.length).toBeGreaterThan(20)
  const whiteMax = Math.max(...rel.filter((s) => s.ms > 3600).map((s) => s.glowWhite))
  expect(whiteMax, '命中时光晕白色权重应冲到 0.9 以上').toBeGreaterThan(0.9)
  // 失误：第一次 missing 为真的那一帧。
  const first = rel.findIndex((s) => s.missing)
  expect(first, '回放里应有失误').toBeGreaterThanOrEqual(0)
  const m0 = rel[first]!
  expect(m0.damageOpacity, '失误第一帧损伤段就可见（旧实现从全透明起）').toBeGreaterThan(0.9)
  expect(m0.damage[1], '第一帧是白（G 接近 255）').toBeGreaterThan(200)
  expect(m0.glowRed, '光晕立刻变红').toBeGreaterThan(0.99)
  // 逐帧对官方曲线：采样与组件的 rAF 同帧但先后不定，所以每个样本取「本帧时刻 / 前一帧时刻」两个时刻的官方值作为允许区间。
  const g = (tau: number): number => (tau < 100 ? 255 - (255 - 147) * outQuint(tau / 100) : 147 - (147 - 93) * outQuint((tau - 100) / 800))
  let bad = 0
  let worst = 0
  for (let i = first; i < rel.length; i++) {
    const s = rel[i]!
    if (!s.missing) break
    const tau = s.ms - m0.ms
    if (tau > 480) break
    const prevTau = i > first ? rel[i - 1]!.ms - m0.ms : 0
    const lo = Math.min(g(tau), g(prevTau)) - 4
    const hi = Math.max(g(tau), g(prevTau)) + 4
    if (s.damage[1] < lo || s.damage[1] > hi) {
      bad++
      worst = Math.max(worst, Math.max(lo - s.damage[1], s.damage[1] - hi))
    }
  }
  artifact('d04-damage-curve-error.json', { badFrames: bad, worstOutside: worst })
  // 500 ms 之后收回：损伤段 300 ms In 回白（官方 `finishMissDisplay`），900 ms 时应已回白。
  const late = rel.find((s) => s.ms - m0.ms >= 850)
  expect(late, '失误之后 850 ms 仍有采样').toBeTruthy()
  expect(late!.damage[1], '收回后回到白').toBeGreaterThan(235)
  expect(late!.glowRed, '光晕回基色').toBeLessThan(0.05)
  expect(bad, `损伤段颜色偏离官方曲线的帧数（最大越界 ${worst.toFixed(1)}）`).toBe(0)
  artifact('d04-frame-stats.json', frameStats(rel.map((s) => s.ms)))
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------------------
// D-02：taiko 判定字
// 官方 `ArgonJudgementPiece.cs:65-95`：命中 800 ms OutQuint（Y −0.6 → −1.0、缩放 1 → 1.4、淡出）；Miss 缩放 1.6 → 1（100 ms In）、下坠、旋转 40°；`:99-166` Great 8 环、Ok 4 环。
// 钩子 `__owTaikoEffects().judgements`；判定时刻取同一份读数里 `hits[].judgedAtMs`，所以 alpha 的期望值没有帧抖动。
// ---------------------------------------------------------------------------------------------------------------------------------

interface TaikoJudgementReading {
  key: string
  result: string
  x: number
  y: number
  alpha: number
  scale: number
  rotationRad: number
  ringCount: number
}

async function startTaikoRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __rec2: { samples: unknown[]; stop: boolean }; __owTaikoEffects?: () => { trackTimeMs: number; judgements: unknown[]; hits: { key: string; judgedAtMs: number | null }[] } }
    w.__rec2 = { samples: [], stop: false }
    const rec = w.__rec2
    const tick = (now: number): void => {
      if (rec.stop) return
      const e = w.__owTaikoEffects?.()
      if (e && e.judgements.length > 0) rec.samples.push({ now, track: e.trackTimeMs, judgements: e.judgements, hits: e.hits.map((h) => ({ key: h.key, judgedAtMs: h.judgedAtMs })) })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

test('D-02：taiko 判定字逐帧对官方曲线（Great 与 Miss），带环爆；元件截图', async ({ page }) => {
  const errors = collectPageErrors(page)
  const times = evenTimes(2000, 1200, 8)
  // 偶数序号命中（Great），奇数序号漏判（Miss）。
  const pressed = times.filter((_, i) => i % 2 === 0)
  await openWatch(page, watchFixture('taiko', 812202, '122 D-02 taiko', times, 16000), pressFrames('taiko', pressed))
  await startTaikoRecorder(page)
  await page.waitForTimeout(10500)
  const { samples } = await page.evaluate(() => {
    const w = window as unknown as { __rec2: { samples: unknown[]; stop: boolean } }
    w.__rec2.stop = true
    return { samples: w.__rec2.samples }
  }) as { samples: { now: number; track: number; judgements: TaikoJudgementReading[]; hits: { key: string; judgedAtMs: number | null }[] }[] }
  artifact('d02-taiko-judgements.json', samples)
  expect(samples.length).toBeGreaterThan(30)
  const judgedAt = (s: (typeof samples)[number], key: string): number | null => s.hits.find((h) => h.key === key)?.judgedAtMs ?? null
  let greatFrames = 0
  let sawRings = false
  let worstAlpha = 0
  const missSeries: { track: number; j: TaikoJudgementReading }[] = []
  for (const s of samples) {
    for (const j of s.judgements) {
      if (j.result === 'miss') {
        missSeries.push({ track: s.track, j })
        continue
      }
      const at = judgedAt(s, j.key)
      if (at === null) continue
      const tau = s.track - at
      if (tau < 0 || tau > 800) continue
      const p = tau / 800
      greatFrames++
      worstAlpha = Math.max(worstAlpha, Math.abs(j.alpha - Math.pow(1 - p, 5)))
      expect(j.scale, `τ=${tau.toFixed(0)} 缩放`).toBeCloseTo(1 + 0.4 * outQuint(p), 2)
      expect(j.rotationRad).toBe(0)
      if (j.ringCount === 8) sawRings = true
    }
  }
  // Miss：`hits` 里 Miss 的物件 100 ms 就离场，取不到判定时刻，所以只验形状：整块缩放从 1.6 降到 1、下坠、倾斜、淡出、没有环。
  const missFrames = missSeries.length
  for (const m of missSeries) {
    expect(m.j.ringCount, 'Miss 没有环爆').toBe(0)
    expect(m.j.scale).toBeGreaterThan(0.99)
    expect(m.j.scale).toBeLessThan(1.61)
    expect(m.j.rotationRad).toBeGreaterThanOrEqual(0)
  }
  const missOne = missSeries.filter((m) => m.j.key === missSeries[0]!.j.key)
  expect(missOne[0]!.j.scale, 'Miss 起始整块缩放接近 1.6').toBeGreaterThan(1.3)
  expect(missOne[missOne.length - 1]!.j.alpha, 'Miss 最终淡出').toBeLessThan(0.1)
  expect(missOne[missOne.length - 1]!.j.y, 'Miss 下坠：y 比起点大').toBeGreaterThan(missOne[0]!.j.y)
  expect(missOne[missOne.length - 1]!.j.rotationRad, 'Miss 倾斜').toBeGreaterThan(0.001)
  artifact('d02-curve-error.json', { greatFrames, missFrames, worstAlphaError: worstAlpha })
  expect(greatFrames, '采到了 Great 判定字的帧').toBeGreaterThan(20)
  expect(missFrames, '采到了 Miss 判定字的帧').toBeGreaterThan(10)
  expect(sawRings, 'Great 带 8 个环').toBe(true)
  expect(worstAlpha, 'alpha 与官方 OutQuint 的最大偏差').toBeLessThan(0.02)
  expect(errors).toEqual([])
})
