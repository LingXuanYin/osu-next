// 282：冷启动的浏览器里，片头的时间轴不抢跑，欢迎段（0–1450 ms）真的放出来。
//
// 原因（远端 RTX 4090 D，`close-2026-11-14/c-intro.md` 282 一节，读数在 `c-intro/282/`）：挂载之前，247 的游玩程序同步链接占住主线程 0.9–1.4 s，
// 挂载接在同一个任务的微任务里。这期间已经开始的那一帧，等任务结束才跑 rAF 回调，回调拿到的时间戳是这一帧开始的时刻，比片头挂上早 0.85–1.43 s。
// 片头原先把第一次回调的时间戳当零点，于是第二帧的时间轴读数直接是 900–1500 ms：欢迎文字大半或整段被跳过（真实首访 6 次里 2 次一帧欢迎都没有）。
// 279 当时读成「片头挂上后 1.0–1.35 s 不出帧」，实际墙钟上第一帧到第三帧只隔 75–220 ms；同一段里 GPU 进程的 shader_compile 是 0–2 个，不是程序首编。
// 官方的片头时钟在片头加载完、加进来那一刻才启动（`osu.Game/Screens/Menu/IntroTriangles.cs:62-89` 的 `decouplingClock.Start()`），零点不会早于片头存在。
//
// 判据（每条用例自己起一个新浏览器，GPU 程序缓存是冷的）：
//   1. 时间轴不抢跑：每一帧读到的 `data-elapsed` 不超过「片头挂上到这一帧」的墙钟时长加 50 ms。改前读到 el = 900–1500 ms 时墙钟只过了 75–220 ms。
//   2. 欢迎段至少采到 10 帧（改前读数 0–32，常态 1450 ms 的欢迎段在 30 fps 以上有 40 帧以上）。
//   3. 欢迎段里相邻两帧的墙钟间隔不超过 300 ms（改前读数：片头第一帧到第二帧 75–155 ms，其余在 40 ms 以内；票面怀疑的 1.0–1.35 s 停帧会红在这里）。
// 两条用例：真实首访（空存储，走 260 的预编）与回访（预置预编记录，存量 spec 的默认）。
import fs from 'node:fs'
import path from 'node:path'
import { test, expect, chromium, type LaunchOptions, type TestInfo } from '@playwright/test'
import { FIRST_VISIT_STORAGE, firstRunDismissedStorage } from './helpers/firstRunStorage41'
import { collectPageErrors } from './helpers/pageErrors'

test.use({ trace: 'off' })

const OUT_DIR = process.env.OW_ARTIFACT_DIR ?? '.tmp/c-intro-art'
fs.mkdirSync(OUT_DIR, { recursive: true })

/** 时间轴读数允许比墙钟超前多少（ms）：采样回调与片头回调在同一帧里的先后、挂上打点与 `onMount` 的先后。 */
const AHEAD_TOLERANCE_MS = 50
const MIN_WELCOME_FRAMES = 10
const MAX_WELCOME_GAP_MS = 300

type Use = { baseURL?: string; channel?: string; headless?: boolean; launchOptions?: LaunchOptions; locale?: string }

interface Sample {
  /** 采样回调里的 `performance.now()`。 */
  t: number
  /** 这一帧 rAF 时间戳比 `performance.now()` 早多少（ms）：第一帧的大值就是上面说的那一帧。 */
  stale: number
  el: number
  welcome: boolean
}

async function coldIntro(testInfo: TestInfo, precompiled: boolean, label: string): Promise<void> {
  test.setTimeout(90_000)
  const use = testInfo.project.use as Use
  const lo: LaunchOptions = use.launchOptions ?? {}
  const browser = await chromium.launch({ channel: use.channel, headless: use.headless ?? true, args: lo.args, env: lo.env, ignoreDefaultArgs: lo.ignoreDefaultArgs })
  try {
    const context = await browser.newContext({ baseURL: use.baseURL, viewport: { width: 1280, height: 720 }, locale: use.locale, storageState: precompiled ? firstRunDismissedStorage(new URL(use.baseURL!).origin) : FIRST_VISIT_STORAGE })
    const page = await context.newPage()
    const errors = collectPageErrors(page)
    // 采样器在导航之前装进页面：片头一挂上（MutationObserver 打点）就逐帧采，到它消失为止。
    await page.addInitScript(() => {
      const st = { samples: [] as Sample[], introAt: null as number | null, done: false }
      ;(window as unknown as { __ow282: typeof st }).__ow282 = st
      new MutationObserver(() => {
        if (st.introAt === null && document.querySelector('[data-testid="intro-screen"]')) st.introAt = performance.now()
      }).observe(document, { subtree: true, childList: true })
      const step = (ts: number): void => {
        const stage = document.querySelector('[data-testid="intro-screen"]')
        if (stage) {
          const t = performance.now()
          st.samples.push({ t, stale: t - ts, el: Number(stage.getAttribute('data-elapsed')), welcome: !!document.querySelector('[data-testid="intro-welcome-text"]') })
        } else if (st.samples.length > 0) {
          st.done = true
          return
        }
        requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })
    await page.goto('/')
    await page.waitForFunction(() => (window as unknown as { __ow282?: { done: boolean } }).__ow282?.done === true, null, { timeout: 40_000 })
    const { samples, introAt } = await page.evaluate(() => (window as unknown as { __ow282: { samples: Sample[]; introAt: number } }).__ow282)
    const ahead = samples.map((s) => ({ t: Math.round(s.t - introAt), el: Math.round(s.el), over: Math.round(s.el - (s.t - introAt)) }))
    const worst = ahead.reduce((a, b) => (b.over > a.over ? b : a))
    const welcome = samples.filter((s) => s.welcome)
    let welcomeGap = 0
    for (let i = 1; i < welcome.length; i++) welcomeGap = Math.max(welcomeGap, welcome[i]!.t - welcome[i - 1]!.t)
    const reading = { label, introAt: Math.round(introAt), firstStale: Math.round(samples[0]?.stale ?? NaN), head: ahead.slice(0, 4), worstAhead: worst, welcomeFrames: welcome.length, welcomeGap: Math.round(welcomeGap) }
    testInfo.annotations.push({ type: '282-intro', description: JSON.stringify(reading) })
    fs.writeFileSync(path.join(OUT_DIR, `282-intro-${label}-r${testInfo.repeatEachIndex}.json`), JSON.stringify({ reading, samples }))
    await context.close()
    expect(errors).toEqual([])
    expect(worst.over, `片头时间轴不抢跑：el=${worst.el} ms 时片头挂上才 ${worst.t} ms（前几帧 ${JSON.stringify(reading.head)}，第一帧时间戳陈旧 ${reading.firstStale} ms）`).toBeLessThanOrEqual(AHEAD_TOLERANCE_MS)
    expect(welcome.length, '欢迎段采到的帧数').toBeGreaterThanOrEqual(MIN_WELCOME_FRAMES)
    expect(welcomeGap, '欢迎段相邻两帧的最长墙钟间隔（ms）').toBeLessThanOrEqual(MAX_WELCOME_GAP_MS)
  } finally {
    await browser.close()
  }
}

test('282 真实首访（空存储，走 260 预编）：冷浏览器里片头时间轴不抢跑，欢迎段放满', async ({}, testInfo) => {
  await coldIntro(testInfo, false, 'first')
})

test('282 回访（预置预编记录）：冷浏览器里片头时间轴不抢跑，欢迎段放满', async ({}, testInfo) => {
  await coldIntro(testInfo, true, 'revisit')
})
