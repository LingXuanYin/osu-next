// 123：设置抽屉的交互与动效（UI/UX 自查 E-01…E-17 中归本票的一批）。
// 官方依据逐条写在各用例上；验证方法按票面：页内 rAF 逐帧采样（performance.now + getBoundingClientRect / 计算样式），归一化后与官方 OutQuint 比对，
// 采样与截图写进 `OW_ARTIFACT_DIR`（远端 队列 跑完拉回 `<gate-dir>/<标签>-art/`）。
//
//   A  E-01 关设置后立即再开：不从完全收起处重播，键盘（搜索框）可用，弹出 / 收起音各自成对
//   B  E-03 打开到一半按 Esc：从当前位置收回，不跳到全开
//   C  E-04 搜索框有字时 Esc 先清词
//   D  E-05 点抽屉外面关闭（按下与抬起都在外面才关；点工具栏「设置」不会先关再开；下拉菜单不算外面）
//   E  E-14 / F-03 / E-02 常驻：关了再开是同一个节点，滚动位置与搜索词留着，第二次打开没有挂载造成的长任务
//   F  E-08 搜索条常驻顶部，滚到下面打字不跳回顶部
//   G  E-09 侧栏当前分区 / 悬停；非当前分区变暗
//   H  E-13 点侧栏跳分区：指数衰减曲线（官方 DistanceDecayJump = 0.01），分区顶落在 10% 处
//   I  入场曲线：与官方 OutQuint 的最大误差
//   J  E-11 键名
//   K  E-12 页头
//   L  E-15 Tab 能到两个外链
//   M  E-17 皮肤导入控件

import fs from 'node:fs'
import path from 'node:path'
import { zipSync } from 'fflate'
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { selectOption } from './helpers/dropdown'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import { byTag, clearUiSounds, readUiSounds } from './helpers/uiSounds44'
import { buildSolidColorPng } from './helpers/skin39c-manage'
import { eventOnFrameClock, eventPhaseLagMs } from './helpers/framePhase'

const ART = process.env.OW_ARTIFACT_DIR

function artifact(name: string, data: unknown): void {
  if (!ART) return
  fs.mkdirSync(ART, { recursive: true })
  fs.writeFileSync(path.join(ART, name), JSON.stringify(data, null, 1))
}

interface Frame {
  t: number
  x: number
  w: number
  o: number
  st: number
}
interface Mark {
  type: string
  /** 事件处理时的 `performance.now()`（造相位时加 `OW_EVENT_PHASE_LAG_MS`）。只用来算相对时刻；划「动作之后的帧」用 `i`，不拿它与帧的 rAF `ts` 比大小（200，见 helpers/framePhase.ts）。 */
  t: number
  /** 事件到达时 `frames` 已有的条数 = 事件之后第一条采样的下标。 */
  i: number
  x: number | null
  o: number | null
}

/** 事件之后的帧（按下标切，见 `Mark.i`）；给了 `until` 就切到那个事件之前。 */
function framesAfter(frames: readonly Frame[], mark: Mark, until?: Mark): Frame[] {
  return frames.slice(mark.i, until?.i)
}

/** 事件时刻换算到帧时钟：事件落在帧中时（这一帧的 `ts` 早于事件、却已采到事件之后的状态），取这一帧的 `ts`。 */
function markOnFrameClock(frames: readonly Frame[], mark: Mark): number {
  return eventOnFrameClock(mark.t, frames[mark.i]?.t)
}

/** 页内采样器：每个 rAF 记抽屉外壳的 x、宽、透明度与内容列滚动量；键盘与点击的捕获阶段各记一条标记（带当时的位置）。 */
async function startSampler(page: Page): Promise<void> {
  await page.evaluate((phaseLag) => {
    const w = window as unknown as { __s123?: { frames: Frame[]; marks: Mark[]; stop: boolean } }
    const frames: Frame[] = []
    const marks: Mark[] = []
    const state = (w.__s123 = { frames, marks, stop: false })
    const drawer = (): HTMLElement | null => document.querySelector('.settings-overlay')
    const snapshot = (type: string): void => {
      const d = drawer()
      const r = d?.getBoundingClientRect()
      marks.push({ type, t: performance.now() + phaseLag, i: frames.length, x: r ? r.x : null, o: d ? Number(getComputedStyle(d).opacity) : null })
    }
    const loop = (t: number): void => {
      const d = drawer()
      if (d) {
        const r = d.getBoundingClientRect()
        const body = document.querySelector<HTMLElement>('[data-testid="settings-body"]')
        frames.push({ t, x: r.x, w: r.width, o: Number(getComputedStyle(d).opacity), st: body?.scrollTop ?? 0 })
      }
      if (!state.stop) requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
    window.addEventListener('keydown', (e) => snapshot(`key:${e.key}`), true)
    document.addEventListener('click', (e) => snapshot(`click:${(e.target as HTMLElement | null)?.closest('[data-testid]')?.getAttribute('data-testid') ?? ''}`), true)
  }, eventPhaseLagMs())
}

async function stopSampler(page: Page): Promise<{ frames: Frame[]; marks: Mark[] }> {
  return page.evaluate(() => {
    const w = window as unknown as { __s123: { frames: Frame[]; marks: Mark[]; stop: boolean } }
    w.__s123.stop = true
    return { frames: w.__s123.frames, marks: w.__s123.marks }
  })
}

function pacing(frames: readonly { t: number }[]): { count: number; p50: number; p95: number; max: number; over25: number } {
  const dts = frames.slice(1).map((f, i) => f.t - frames[i]!.t).sort((a, b) => a - b)
  const at = (q: number): number => dts[Math.min(dts.length - 1, Math.floor(dts.length * q))] ?? 0
  return { count: dts.length, p50: at(0.5), p95: at(0.95), max: dts[dts.length - 1] ?? 0, over25: dts.filter((d) => d > 25).length }
}

async function openFromToolbar(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

/** 抽屉停稳：外壳 x 与透明度在 300 ms 内不再变。 */
async function settled(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const a = await page.locator('.settings-overlay').boundingBox()
      await page.waitForTimeout(120)
      const b = await page.locator('.settings-overlay').boundingBox()
      return a && b ? Math.abs(a.x - b.x) : 99
    })
    .toBeLessThan(0.01)
}

/** 官方 OutQuint：osu-framework `DefaultEasingFunction.cs`，1 − (1 − t)^5。 */
const outQuint = (t: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 5)

test.describe('123 设置抽屉', () => {
  test('A E-01 关设置后立即再开：不从完全收起处重播；焦点在搜索框；键入进搜索框；弹出 / 收起音各两次', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openFromToolbar(page)
    await settled(page)
    await clearUiSounds(page)
    await startSampler(page)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-search')).toBeFocused()
    await settled(page)
    const { frames, marks } = await stopSampler(page)
    artifact('A-reopen-frames.json', { frames, marks, pacing: pacing(frames) })

    const reopen = marks.find((m) => m.type === 'click:toolbar-settings')!
    expect(reopen.x, '重开那一刻抽屉还在退场的路上，不在全开位置').toBeLessThan(-1)
    const after = framesAfter(frames, reopen)
    expect(after.length).toBeGreaterThan(2)
    for (const f of after) expect(f.x, '重开之后位置只会往右走，不会跳回完全收起处').toBeGreaterThanOrEqual(reopen.x! - 1)
    expect(after[after.length - 1]!.x).toBeCloseTo(0, 0)

    await page.keyboard.type('xyz')
    await expect(page.getByTestId('settings-search')).toHaveValue('xyz')
    await page.keyboard.press('Escape') // 先清词（C）
    await expect(page.getByTestId('settings-search')).toHaveValue('')
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-screen')).toBeHidden()

    const events = (await readUiSounds(page)).events
    expect(byTag(events, 'settings-pop-out').length, '两次收起各响一次').toBe(2)
    expect(byTag(events, 'settings-pop-in').length, '重开那次的弹出音').toBe(1)
    expect(errors).toEqual([])
  })

  test('B E-03 打开到一半按 Esc：从当前位置收回，不跳到全开', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await startSampler(page)
    await page.getByTestId('toolbar-settings').click()
    await page.waitForTimeout(230)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await page.waitForTimeout(200)
    const { frames, marks } = await stopSampler(page)
    artifact('B-interrupt-frames.json', { frames, marks, pacing: pacing(frames) })

    const esc = marks.find((m) => m.type === 'key:Escape')!
    expect(esc.x, '按 Esc 时抽屉在半路上').toBeLessThan(-5)
    for (const f of framesAfter(frames, esc)) {
      expect(f.x, 'Esc 之后位置只会往左走，不会先跳到 0').toBeLessThanOrEqual(esc.x! + 0.5)
      expect(f.o, 'Esc 之后透明度只会往下走').toBeLessThanOrEqual(esc.o! + 0.01)
    }
    expect(errors).toEqual([])
  })

  test('C E-04 搜索框有字时 Esc 先清词，不关抽屉；词空了再按才关', async ({ page }) => {
    await gotoSongSelect(page)
    await openFromToolbar(page)
    await page.keyboard.type('音量')
    await expect(page.getByTestId('settings-search')).toHaveValue('音量')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-search')).toHaveValue('')
    await page.waitForTimeout(700)
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
  })

  test('D E-05 点抽屉外面关闭；按下在里面抬起在外面不关；点工具栏「设置」是关而不是关了又开；下拉菜单里的点击不算外面', async ({ page }) => {
    await gotoSongSelect(page)
    await openFromToolbar(page)
    await settled(page)
    // 按下在抽屉里、抬起在外面：不关
    const box = (await page.getByTestId('settings-screen').boundingBox())!
    await page.mouse.move(box.x + box.width - 40, box.y + 300)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width + 300, box.y + 300)
    await page.mouse.up()
    await page.waitForTimeout(500)
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    // 下拉菜单（挂在 body 下）里选一项：抽屉还在
    await selectOption(page.getByTestId('settings-hud-visibility-mode'), 'never')
    await page.waitForTimeout(400)
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    // 点外面的暗区：关
    await page.mouse.click(box.x + box.width + 300, box.y + 300)
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    // 再开，点工具栏「设置」：关，且不会被再打开
    await openFromToolbar(page)
    await settled(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await page.waitForTimeout(900)
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await expect(page.getByTestId('toolbar-settings')).toHaveAttribute('aria-expanded', 'false')
  })

  test('E E-14 / F-03 / E-02 常驻：关了再开是同一个节点，滚动位置与搜索词留着；第二次打开没有长任务', async ({ page }) => {
    await gotoSongSelect(page)
    await openFromToolbar(page)
    await settled(page)
    await page.evaluate(() => {
      const w = window as unknown as { __node123?: Element | null; __long123?: number[] }
      w.__node123 = document.querySelector('[data-testid="settings-screen"]')
    })
    await page.getByTestId('settings-nav-audio').click()
    await expect.poll(async () => page.getByTestId('settings-body').evaluate((el) => el.scrollTop)).toBeGreaterThan(300)
    await page.waitForTimeout(1200)
    const scrolled = await page.getByTestId('settings-body').evaluate((el) => el.scrollTop)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await page.waitForTimeout(800)

    await page.evaluate(() => {
      const w = window as unknown as { __long123: number[] }
      w.__long123 = []
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.__long123.push(e.duration)
      }).observe({ entryTypes: ['longtask'] })
    })
    await openFromToolbar(page)
    await page.waitForTimeout(700)
    const result = await page.evaluate(() => {
      const w = window as unknown as { __node123?: Element | null; __long123: number[] }
      return { same: document.querySelector('[data-testid="settings-screen"]') === w.__node123, long: w.__long123, scrollTop: document.querySelector('[data-testid="settings-body"]')!.scrollTop }
    })
    artifact('E-persist.json', { scrolled, ...result })
    expect(result.same, '设置页常驻：重开是同一个节点').toBe(true)
    expect(Math.abs(result.scrollTop - scrolled), '滚动位置留着').toBeLessThan(2)
    // 「没挂载」的硬证据是上面的同一节点；长任务只防回归到整页重建：本机重开 0 条，远端 6 槽并行时偶见 50 ms 出头（长任务本身的门槛就是 50 ms）。
    expect(Math.max(0, ...result.long), '第二次打开不付挂载的钱（官方分区只加载一次）').toBeLessThan(100)

    await page.keyboard.type('zzzz')
    await expect(page.getByTestId('settings-search-empty')).toBeVisible()
    await page.keyboard.press('Escape') // 清词
    await page.keyboard.type('zzzz')
    await page.getByTestId('settings-close').click()
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await page.waitForTimeout(700)
    await openFromToolbar(page)
    await expect(page.getByTestId('settings-search')).toHaveValue('zzzz')
  })

  test('F E-08 搜索条常驻顶部：滚到下面它还在，翻到下面再打字不跳回顶部', async ({ page }) => {
    await gotoSongSelect(page)
    await openFromToolbar(page)
    await settled(page)
    await page.getByTestId('settings-nav-audio').click()
    await page.waitForTimeout(1500)
    const scrolled = await page.getByTestId('settings-body').evaluate((el) => el.scrollTop)
    expect(scrolled).toBeGreaterThan(300)
    const bar = (await page.getByTestId('settings-search-bar').boundingBox())!
    const body = (await page.getByTestId('settings-body').boundingBox())!
    expect(bar.y, '搜索条贴在内容列顶部').toBeLessThanOrEqual(body.y + 1)
    expect(bar.y + bar.height).toBeGreaterThan(body.y)
    // 焦点在侧栏按钮上，键入可打印字符：字进搜索框，滚动位置不动
    await page.keyboard.type('a')
    await expect(page.getByTestId('settings-search')).toHaveValue('a')
    const after = await page.getByTestId('settings-body').evaluate((el) => el.scrollTop)
    expect(after, '打字不把整列跳回顶部').toBeGreaterThan(0)
  })

  test('G E-09 侧栏标当前分区、悬停有反馈；非当前分区变暗', async ({ page }) => {
    await gotoSongSelect(page)
    await openFromToolbar(page)
    await settled(page)
    await expect(page.getByTestId('settings-nav-general')).toHaveAttribute('aria-current', 'location')
    await page.getByTestId('settings-nav-audio').click()
    await page.waitForTimeout(1200)
    await expect(page.getByTestId('settings-nav-audio')).toHaveAttribute('aria-current', 'location')
    await expect(page.getByTestId('settings-nav-general')).not.toHaveAttribute('aria-current', 'location')
    const probe = await page.evaluate(() => {
      const num = (el: Element, pseudo: string | null): number => Number(getComputedStyle(el, pseudo).opacity)
      const indicator = (id: string): number => Number(getComputedStyle(document.querySelector(`[data-testid="settings-nav-${id}"] .settings-nav-indicator`)!).opacity)
      const dim = (id: string): number => num(document.querySelector(`[data-testid="settings-section-${id}"]`)!, '::after')
      return { indicatorAudio: indicator('audio'), indicatorGeneral: indicator('general'), dimAudio: dim('audio'), dimGeneral: dim('general') }
    })
    artifact('G-nav-state.json', probe)
    expect(probe.indicatorAudio).toBeGreaterThan(0.9)
    expect(probe.indicatorGeneral).toBeLessThan(0.1)
    expect(probe.dimAudio, '当前分区不暗').toBeLessThan(0.05)
    expect(probe.dimGeneral, '非当前分区盖 0.8').toBeGreaterThan(0.75)
    // 悬停：背景层淡入 0.1
    await page.getByTestId('settings-nav-skin').hover()
    await page.waitForTimeout(800)
    const hoverOpacity = await page.getByTestId('settings-nav-skin').evaluate((el) => Number(getComputedStyle(el, '::before').opacity))
    expect(hoverOpacity).toBeGreaterThan(0.08)
    // 用户自己滚回顶部：当前分区按滚动位置算
    await page.getByTestId('settings-body').hover()
    await page.mouse.wheel(0, -8000)
    await expect(page.getByTestId('settings-nav-general')).toHaveAttribute('aria-current', 'location')
  })

  test('H E-13 点侧栏跳分区：指数衰减（每毫秒 exp(−0.01)），分区顶落在固定页头下方 10% 可视高度处', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await gotoSongSelect(page)
    await openFromToolbar(page)
    await settled(page)
    await startSampler(page)
    await page.getByTestId('settings-nav-input').click()
    await page.waitForTimeout(1500)
    const { frames, marks } = await stopSampler(page)
    const click = marks.find((m) => m.type === 'click:settings-nav-input')!
    const run = framesAfter(frames, click)
    const clickT = markOnFrameClock(frames, click)
    const s0 = run[0]!.st
    const s1 = run[run.length - 1]!.st
    expect(s1 - s0, '跳了一段距离').toBeGreaterThan(200)
    // 与 1 − exp(−0.01 t) 比：在 [-50, 100] ms 里找最合适的起点偏移（点击到第一步的延迟），报告误差
    let best = { offset: 0, err: 99 }
    for (let offset = -50; offset <= 100; offset += 2) {
      let err = 0
      for (const f of run) err = Math.max(err, Math.abs((f.st - s0) / (s1 - s0) - (1 - Math.exp(-0.01 * Math.max(0, f.t - clickT - offset)))))
      if (err < best.err) best = { offset, err }
    }
    const t90 = run.find((f) => (f.st - s0) / (s1 - s0) >= 0.9)!.t - clickT
    artifact('H-scroll-curve.json', { s0, s1, best, t90, pacing: pacing(run), samples: run.map((f) => [Math.round(f.t - clickT), f.st]) })
    expect(best.err, `曲线最大误差（起点偏移 ${best.offset} ms）`).toBeLessThan(0.08)
    expect(t90, '走完 90% 约 230 ms（ln10 / 0.01）').toBeGreaterThan(150)
    expect(t90).toBeLessThan(330)

    const geometry = await page.evaluate(() => {
      const body = document.querySelector<HTMLElement>('[data-testid="settings-body"]')!
      const bar = document.querySelector<HTMLElement>('[data-testid="settings-search-bar"]')!
      const section = document.querySelector<HTMLElement>('[data-testid="settings-section-input"]')!
      const maxScroll = body.scrollHeight - body.clientHeight
      return {
        top: section.getBoundingClientRect().top - body.getBoundingClientRect().top,
        fixed: bar.offsetHeight,
        displayable: body.clientHeight - bar.offsetHeight,
        atEnd: body.scrollTop >= maxScroll - 1,
      }
    })
    if (!geometry.atEnd) expect(geometry.top, '分区顶落在页头下方 10% 处（分区顶距内容列顶 = 页头高 + 10% × 可视高度）').toBeCloseTo(geometry.fixed + geometry.displayable * 0.1, -0.5)
  })

  test('I 入场曲线：x 与官方 OutQuint（600 ms）、透明度与官方 OutQuint（300 ms）的最大误差', async ({ page }) => {
    await gotoSongSelect(page)
    // 先开关一次（第一次挂载整份设置 DOM 要几十到上百毫秒，那段时间抽屉不动；曲线只量挂好之后的开合）。
    await openFromToolbar(page)
    await settled(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await page.waitForTimeout(500)
    await startSampler(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.waitForTimeout(1200)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await page.waitForTimeout(300)
    const { frames, marks } = await stopSampler(page)
    const click = marks.find((m) => m.type === 'click:toolbar-settings')!
    const esc = marks.find((m) => m.type === 'key:Escape')!
    const fit = (run: Frame[], t0: number, from: number, to: number, fromO: number, toO: number): { offset: number; errX: number; errO: number } => {
      let best = { offset: 0, errX: 99, errO: 99 }
      for (let offset = -50; offset <= 150; offset += 2) {
        let errX = 0
        let errO = 0
        for (const f of run) {
          const t = f.t - t0 - offset
          errX = Math.max(errX, Math.abs((f.x - from) / (to - from) - outQuint(t / 600)))
          errO = Math.max(errO, Math.abs((f.o - fromO) / (toO - fromO) - outQuint(t / 300)))
        }
        if (errX + errO < best.errX + best.errO) best = { offset, errX, errO }
      }
      return best
    }
    const w = frames[0]!.w
    const enter = framesAfter(frames, click, esc)
    const exit = framesAfter(frames, esc)
    const clickT = markOnFrameClock(frames, click)
    const escT = markOnFrameClock(frames, esc)
    const enterFit = fit(enter, clickT, enter[0]!.x, 0, 0, 1)
    const exitFit = fit(exit, escT, exit[0]!.x, -w, exit[0]!.o, 0)
    const row = (run: Frame[], t0: number): number[][] => run.map((f) => [Math.round(f.t - t0), Math.round(f.x * 10) / 10, Math.round(f.o * 1000) / 1000])
    artifact('I-curves.json', { w, enterFit, exitFit, enterPacing: pacing(enter), exitPacing: pacing(exit), enter: row(enter, clickT), exit: row(exit, escT) })
    expect(enterFit.errX, `入场 x 曲线误差（起点偏移 ${enterFit.offset} ms）`).toBeLessThan(0.05)
    expect(enterFit.errO, '入场透明度曲线误差').toBeLessThan(0.08)
    expect(exitFit.errX, `出场 x 曲线误差（起点偏移 ${exitFit.offset} ms）`).toBeLessThan(0.05)
    expect(exitFit.errO, '出场透明度曲线误差').toBeLessThan(0.08)
    expect(enter[enter.length - 1]!.x).toBeCloseTo(0, 0)
    expect(exit[exit.length - 1]!.x).toBeCloseTo(-w, 0)
  })

  test('J E-11 键名照官方可读名：M1 / M2、Ctrl-、[ ] ; ~、Wheel Up，没有机器名', async ({ page }) => {
    await gotoSongSelect(page)
    await openFromToolbar(page)
    await openKeybindsSubPanel(page)
    const texts = async (): Promise<string[]> => page.getByTestId('keybinds-slot').allTextContents().then((all) => all.map((s) => s.trim()))
    const ruleset = await texts()
    expect(ruleset).toContain('M1')
    expect(ruleset).toContain('M2')
    await page.getByTestId('keybinds-tab-global').click()
    const global: string[] = []
    for (const label of await page.getByTestId('keybinds-slot').allTextContents()) global.push(label.trim())
    artifact('J-keynames.json', { ruleset, global })
    for (const text of [...ruleset, ...global]) expect(text, `键名「${text}」不是机器名`).not.toMatch(/Mouse(left|right|middle)|Arrow|Bracket|Backquote|Semicolon|Control|Wheelup|Wheeldown/)
  })

  test('K E-12 页头：标题 40、副标题 18；「关闭」是站内样式的按钮，不是浏览器默认灰', async ({ page }) => {
    await gotoSongSelect(page)
    await openFromToolbar(page)
    await settled(page)
    const probe = await page.evaluate(() => {
      const s1 = parseFloat(getComputedStyle(document.querySelector('.settings-overlay')!).width) / 570
      const h1 = document.querySelector('[data-testid="settings-screen"] h1') as HTMLElement
      const sub = document.querySelector('[data-testid="settings-subtitle"]') as HTMLElement
      const close = document.querySelector('[data-testid="settings-close"]') as HTMLElement
      const cs = getComputedStyle(close)
      return { s1, h1: parseFloat(getComputedStyle(h1).fontSize), sub: parseFloat(getComputedStyle(sub).fontSize), subText: sub.textContent?.trim() ?? '', bg: cs.backgroundColor, radius: parseFloat(cs.borderTopLeftRadius) }
    })
    artifact('K-header.json', probe)
    expect(probe.h1).toBeCloseTo(40 * probe.s1, 0)
    expect(probe.sub).toBeCloseTo(18 * probe.s1, 0)
    expect(probe.subText.length).toBeGreaterThan(0)
    expect(probe.bg, '不是 UA 默认的 buttonface').not.toBe('rgb(239, 239, 239)')
    expect(probe.radius).toBeGreaterThan(1)
  })

  test.describe('K E-12 页头（英文）', () => {
    test.use({ locale: 'en-US' })

    test('M 英文副标题一行：换成 su!webo 后页头仍是一行副标题（官方 SettingsHeader.cs:27-36，说明占满页头宽度）', async ({ page }) => {
      await gotoSongSelect(page)
      await openFromToolbar(page)
      await settled(page)
      const probe = await page.evaluate(() => {
        const sub = document.querySelector('[data-testid="settings-subtitle"]') as HTMLElement
        const lineH = parseFloat(getComputedStyle(sub).lineHeight)
        return { subText: sub.textContent?.trim() ?? '', lines: Math.round(sub.getBoundingClientRect().height / lineH) }
      })
      artifact('M-header-en.json', probe)
      expect(probe.subText.startsWith('change the way'), `不是英文界面：「${probe.subText}」`).toBe(true)
      expect(probe.lines, `英文副标题「${probe.subText}」排成了 ${probe.lines} 行`).toBe(1)
    })
  })

  test('L E-15 Tab 循环能到「了解更多」「反馈问题」两个外链', async ({ page }) => {
    await gotoSongSelect(page)
    await openFromToolbar(page)
    await settled(page)
    test.skip((await page.getByTestId('settings-link-learn-more').count()) === 0, '这个构建隐藏项目外链（VITE_HIDE_PROJECT_LINKS）')
    const seen: string[] = []
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab')
      seen.push(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? ''))
    }
    artifact('L-tab-order.json', seen)
    expect(seen).toContain('settings-link-learn-more')
    expect(seen).toContain('settings-link-report-issue')
  })

  test('M E-17 皮肤导入：站内按钮与状态行，原生文件框不出现；导入成功后状态行写出名字', async ({ page }) => {
    await gotoSongSelect(page)
    await openFromToolbar(page)
    await settled(page)
    await page.getByTestId('settings-nav-skin').click()
    await page.waitForTimeout(900)
    await expect(page.getByTestId('settings-skin-import-button')).toBeVisible()
    await expect(page.getByTestId('settings-skin-import-status')).toBeVisible()
    const nativeBox = await page.getByTestId('settings-skin-import').evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { w: r.width, h: r.height, opacity: getComputedStyle(el).opacity }
    })
    expect(nativeBox.w, '原生文件框不占版面').toBeLessThanOrEqual(1)
    const before = (await page.getByTestId('settings-skin-import-status').textContent())!.trim()
    const osk = Buffer.from(
      zipSync({
        'skin.ini': new TextEncoder().encode('[General]\nName: skin123\nAuthor: t\n\n[Colours]\nCombo1: 200,40,40\n'),
        'hitcircle.png': buildSolidColorPng(128, 128, [255, 255, 255, 255]),
      }),
    )
    await page.getByTestId('settings-skin-import').setInputFiles({ name: 'skin123.osk', mimeType: 'application/octet-stream', buffer: osk })
    await expect(page.getByTestId('settings-skin-import-status')).toContainText('skin123')
    const after = (await page.getByTestId('settings-skin-import-status').textContent())!.trim()
    artifact('M-import-status.json', { before, after })
    expect(after).not.toBe(before)
  })
})
