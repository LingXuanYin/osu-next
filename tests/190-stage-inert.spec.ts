// 190：设置抽屉 / 偏移向导 / 首次运行向导打开关闭时，`.screen-stage` 不再切 `inert`（整树样式重算）。
// 票面：`.scratch/rebuild/issues/190-screen-stage-inert-toggle.md`；做法的来历见 139 / 186（`close-2026-11-14/c-trans.md`、`c-inert.md`）。
//
// 官方没有对应物（官方的浮层 `BlockNonPositionalInput` 只挡输入，没有 DOM 的可访问性树）。网页层的约束：背景屏幕在浮层开着时
//   ① 读屏看不到（`aria-hidden`）；② 键盘焦点进不去（Tab 与脚本聚焦）；③ 指针碰不到（命中落在透明挡板上，不会点到屏幕里的东西）。
// 原来这三条都由 `inert` 一个属性给，代价是切换那一帧对舞台子树整树重算样式（主菜单 / 选歌页 / 游玩过渡屏，元素数 80–550，读数见报告）。
// 现在：`aria-hidden` + 焦点守卫（打开时移出焦点、Tab 走进去就送回浮层）+ 全屏透明挡板（z-index 在压暗层与抽屉之间）。
//
// 本 spec 的判据：
//   1. 舞台根节点从没被设 `inert`（先红的判据）；
//   2. 打开期间 `aria-hidden="true"`、没有焦点在舞台里、Tab / Shift+Tab 连按都进不了舞台、命中点不在舞台里；关掉后全部撤回；
//   3. 行为：设置开着时点主菜单 logo，设置关掉、主菜单不展开（点击没有穿到屏幕里）。
// 样式重算的元素数与时长读数用 Chrome trace 记成注解（不作断言：随机器快慢浮动，元素数才与机器无关）。
//
//   node tools/local/e2e.mjs c-stage 42810 --gpu tests/190-stage-inert.spec.ts
// 206 追加：打开帧的样式重算判据（`settingsRound`）。
import { test, expect, type Browser, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial, gotoSongSelect, revealToolbar } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { FIRST_VISIT_STORAGE } from './helpers/firstRunStorage41'
import { DEFAULT_FIXTURE, advanceToAssembled, installFocusStub, installLoaderClock, loaderOsz, openLibraryWith, startFromSelect } from './helpers/loader16b'

test.setTimeout(120_000)
test.use({ viewport: { width: 1280, height: 720 } })

const STAGE = '.screen-stage'

type Ev = { name: string; ph: string; ts: number; dur?: number; cat?: string; pid: number; tid: number; args?: Record<string, unknown> }
const TRACE_CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink.user_timing']

async function traced(browser: Browser, page: Page, name: string, body: () => Promise<void>): Promise<Ev[]> {
  const dir = test.info().outputPath('trace')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${name}.json`)
  await browser.startTracing(page, { path: file, categories: TRACE_CATEGORIES })
  await body()
  await browser.stopTracing()
  const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { traceEvents?: Ev[] } | Ev[]
  fs.rmSync(file, { force: true })
  return Array.isArray(j) ? j : (j.traceEvents ?? [])
}

/** 页内观察者：舞台根节点属性被改写的记录（`inert` 是否出现过）。 */
async function watchStage(page: Page): Promise<void> {
  await page.evaluate((sel) => {
    const stage = document.querySelector<HTMLElement>(sel)!
    const w = window as unknown as { __s190: { names: string[]; inertSeen: boolean } }
    w.__s190 = { names: [], inertSeen: stage.inert }
    new MutationObserver((records) => {
      for (const r of records) w.__s190.names.push(r.attributeName ?? '')
      if (stage.inert || stage.hasAttribute('inert')) w.__s190.inertSeen = true
    }).observe(stage, { attributes: true })
    // 抽屉自己（约 1100 个元素）的 inert 同理：切一次整树样式重算。抽屉没挂过时（首次运行向导的用例）不观察。
    const drawer = document.querySelector<HTMLElement>('.settings-overlay')
    if (drawer) {
      new MutationObserver((records) => {
        for (const r of records) w.__s190.names.push('drawer:' + (r.attributeName ?? ''))
        if (drawer.inert || drawer.hasAttribute('inert')) w.__s190.inertSeen = true
      }).observe(drawer, { attributes: true })
      if (drawer.inert) w.__s190.inertSeen = true
    }
  }, STAGE)
}

/** 点击发生的那一刻打 mark（捕获阶段，早于应用的处理），trace 里取其后 150 ms 内的样式重算。 */
async function armClickMark(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __s190Armed?: boolean }
    if (w.__s190Armed) return
    w.__s190Armed = true
    document.addEventListener('click', () => performance.mark('s190-click'), true)
  })
}

interface Recalc {
  maxMs: number
  maxElements: number
  count: number
}
function recalcAfterClick(events: Ev[]): Recalc {
  const mark = events.filter((e) => e.name === 's190-click').sort((a, b) => a.ts - b.ts)[0]
  expect(mark, 'trace 里有点击时刻').toBeTruthy()
  const win = events.filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X' && e.pid === mark!.pid && e.ts >= mark!.ts && e.ts <= mark!.ts + 150_000)
  return {
    maxMs: Math.round(Math.max(0, ...win.map((e) => (e.dur ?? 0) / 1000)) * 100) / 100,
    maxElements: Math.max(0, ...win.map((e) => Number((e.args as { elementCount?: number } | undefined)?.elementCount ?? 0))),
    count: win.length,
  }
}

/** 抽屉第一次挂载很贵（同步建整份设置 DOM）：先开关一次，量的是已挂载之后的开与关。 */
async function warmDrawer(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await page.waitForTimeout(800) // 抽屉收起动画走完
}

interface StageProbe {
  ariaHidden: string | null
  inert: boolean
  focusInStage: boolean
  hits: { x: number; y: number; inStage: boolean; testid: string | null }[]
}
/** 舞台此刻的三项隔离读数：读屏、焦点、命中（抽屉之外的几个点）。 */
async function probeStage(page: Page): Promise<StageProbe> {
  return page.evaluate((sel) => {
    const stage = document.querySelector<HTMLElement>(sel)!
    const points: [number, number][] = [
      [innerWidth * 0.5, innerHeight * 0.5],
      [innerWidth * 0.75, innerHeight * 0.4],
      [innerWidth * 0.9, innerHeight * 0.7],
      [innerWidth * 0.6, innerHeight * 0.9],
    ]
    return {
      ariaHidden: stage.getAttribute('aria-hidden'),
      inert: stage.inert,
      focusInStage: stage.contains(document.activeElement),
      hits: points.map(([x, y]) => {
        const hit = document.elementFromPoint(x, y)
        return { x: Math.round(x), y: Math.round(y), inStage: hit !== null && stage.contains(hit), testid: hit?.getAttribute('data-testid') ?? null }
      }),
    }
  }, STAGE)
}

// 软断言：失败不中断，开关两段的 trace 读数照样落进注解（先红时也要有「改前」读数）。
async function tabNeverEntersStage(page: Page, presses = 8): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < presses; i++) {
      await page.keyboard.press(key)
      const inside = await page.evaluate((sel) => document.querySelector(sel)!.contains(document.activeElement), STAGE)
      expect.soft(inside, `${key} 第 ${i + 1} 次之后焦点在舞台里`).toBe(false)
    }
  }
}

async function expectIsolated(page: Page, label: string): Promise<void> {
  const p = await probeStage(page)
  expect.soft(p.inert, `${label}：舞台根节点不设 inert`).toBe(false)
  expect.soft(p.ariaHidden, `${label}：读屏看不到舞台`).toBe('true')
  expect.soft(p.focusInStage, `${label}：焦点不在舞台里`).toBe(false)
  expect.soft(p.hits.filter((h) => h.inStage), `${label}：指针命中点落在舞台里（要落在挡板上）：${JSON.stringify(p.hits)}`).toEqual([])
  await tabNeverEntersStage(page)
}

async function expectReleased(page: Page, label: string): Promise<void> {
  await expect.soft.poll(async () => (await probeStage(page)).ariaHidden, { message: `${label}：关掉之后舞台的 aria-hidden 撤回` }).toBeNull()
  await expect.soft(page.getByTestId('stage-blocker'), `${label}：关掉之后挡板摘掉`).toHaveCount(0)
}

async function expectNeverInert(page: Page, label: string): Promise<void> {
  const { names, inertSeen } = await page.evaluate(() => (window as unknown as { __s190: { names: string[]; inertSeen: boolean } }).__s190)
  test.info().annotations.push({ type: `190-stage-attrs-${label}`, description: JSON.stringify({ names: [...new Set(names)], inertSeen }) })
  expect.soft(inertSeen, `${label}：开关期间舞台根节点从没有 inert（inert 变化让整棵舞台子树重算样式）`).toBe(false)
  expect.soft(names.filter((n) => n === 'inert' || n === 'drawer:inert'), `${label}：舞台根节点与抽屉的 inert 属性没有被改写过`).toEqual([])
}

async function stageElementCount(page: Page): Promise<number> {
  return page.evaluate((sel) => document.querySelector(sel)!.querySelectorAll('*').length + 1, STAGE)
}

/** 抽屉滑出的那 600 ms（还看得见）：读屏看不到、焦点不在里面、Tab 进不去、指针命中落在抽屉挡板上。 */
async function expectDrawerLeavingIsolated(page: Page, label: string): Promise<void> {
  const p = await page.evaluate(() => {
    const d = document.querySelector<HTMLElement>('.settings-overlay')!
    const r = d.getBoundingClientRect()
    // 取抽屉此刻右缘内侧一点（OutQuint 滑出，慢机器上探测时抽屉可能已经大半滑出，中心点早就在屏幕外）；右缘不到 8 px 视为已滑出，不判。
    const hit = r.right > 8 ? document.elementFromPoint(Math.min(r.right - 4, r.x + r.width / 2), r.y + r.height / 2) : null
    return { inert: d.inert, ariaHidden: d.getAttribute('aria-hidden'), focusInside: d.contains(document.activeElement), hit: hit?.getAttribute('data-testid') ?? null, hitDesc: hit ? hit.tagName + '.' + String(hit.className).slice(0, 40) : null, visible: getComputedStyle(d).visibility, onScreen: r.right > 8 }
  })
  expect.soft(p.inert, `${label} 滑出：抽屉不设 inert`).toBe(false)
  expect.soft(p.ariaHidden, `${label} 滑出：读屏看不到抽屉`).toBe('true')
  expect.soft(p.focusInside, `${label} 滑出：焦点不在抽屉里`).toBe(false)
  if (p.visible === 'visible' && p.onScreen) expect.soft(p.hit, `${label} 滑出：抽屉上一点的命中是挡板（实际命中 ${p.hitDesc}）`).toBe('drawer-shield')
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab')
    const inside = await page.evaluate(() => document.querySelector('.settings-overlay')!.contains(document.activeElement))
    expect.soft(inside, `${label} 滑出：Tab 第 ${i + 1} 次之后焦点在抽屉里`).toBe(false)
  }
}

/** 开合一次设置抽屉：读隔离状态与（trace 里的）样式重算。 */
async function settingsRound(page: Page, browser: Browser, label: string): Promise<void> {
  const errors = collectPageErrors(page)
  await warmDrawer(page)
  await watchStage(page)
  await armClickMark(page)
  const elements = await stageElementCount(page)

  const openEv = await traced(browser, page, `${label}-open`, async () => {
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.waitForTimeout(700)
  })
  await expectIsolated(page, `${label} 打开`)

  const closeEv = await traced(browser, page, `${label}-close`, async () => {
    await page.getByTestId('toolbar-settings').click()
    await expectDrawerLeavingIsolated(page, label)
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await page.waitForTimeout(700)
  })
  await expectReleased(page, `${label} 关闭`)
  await expectNeverInert(page, label)
  const openRecalc = recalcAfterClick(openEv)
  test.info().annotations.push({ type: `190-recalc-${label}`, description: JSON.stringify({ stageElements: elements, open: openRecalc, close: recalcAfterClick(closeEv) }) })
  // 206：打开那一帧不再翻转抽屉根上的继承属性（原先 `data-shown` 把 `visibility` 从 hidden 翻成 visible，约 1100 个元素整树重算，11–15 ms）。
  // 点击后 150 ms 内最大单次样式重算 < 3 ms（190 之后关闭一侧已是 0.6–1.1 ms）。软断言：失败时读数照样落注解。
  expect.soft(openRecalc.maxMs, `${label}：打开那一帧最大样式重算 ${openRecalc.maxMs} ms（元素数 ${openRecalc.maxElements}）应 < 3 ms`).toBeLessThan(3)
  expect(errors).toEqual([])
}

test('主菜单为舞台：打开 / 关闭设置抽屉，舞台不设 inert，读屏、焦点、指针仍被隔离', async ({ page, browser }) => {
  await gotoMainMenuInitial(page)
  await revealToolbar(page)
  await settingsRound(page, browser, 'menu')
})

test('选歌页为舞台（十个谱面集）：打开 / 关闭设置抽屉，舞台不设 inert，读屏、焦点、指针仍被隔离', async ({ page, browser }) => {
  await gotoSongSelect(page)
  const files = Array.from({ length: 10 }, (_, i) => {
    const id = 919000 + i
    const osu = buildMenuTestOsu({ setId: id, title: `190 Stage ${i + 1}`, version: `S190-${i + 1}`, previewTimeMs: 0, lastObjectTimeMs: 20_000 })
    return { name: `190-${id}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(25)) }
  })
  await page.getByTestId('osz-file-input').setInputFiles(files)
  await expect(page.getByTestId('search-input')).toBeEnabled({ timeout: 20_000 })
  await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 20_000 }).toBeGreaterThan(3)
  await settingsRound(page, browser, 'select')
})

test('游玩为舞台（过渡屏已装配、尚未放行）：打开 / 关闭设置抽屉，舞台不设 inert，读屏、焦点、指针仍被隔离', async ({ page, browser }) => {
  await installLoaderClock(page)
  await installFocusStub(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  await startFromSelect(page)
  await advanceToAssembled(page)
  await settingsRound(page, browser, 'play')
})

test('设置开着时点主菜单 logo：设置关掉，主菜单不展开（点击没有穿到屏幕里）', async ({ page }) => {
  await gotoMainMenuInitial(page)
  await revealToolbar(page)
  await warmDrawer(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.waitForTimeout(700)
  const box = await page.getByTestId('menu-logo').boundingBox()
  expect(box, 'logo 在画面上').toBeTruthy()
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await page.waitForTimeout(600)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
})

test.describe('首次运行向导', () => {
  test.use({ storageState: FIRST_VISIT_STORAGE, locale: 'en-US' })

  test('向导弹出 / 走完关闭：舞台不设 inert，读屏、焦点、指针仍被隔离', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.goto('/')
    // 向导弹出发生在 Intro 之后：先装观察者，等舞台存在即可（Intro 期间舞台已在）。
    await expect(page.locator(STAGE)).toBeAttached()
    await watchStage(page)
    await expect(page.getByTestId('first-run-setup')).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(700)
    await expectIsolated(page, '首次运行 打开')
    await page.getByTestId('first-run-close').click()
    await expect(page.getByTestId('first-run-setup')).toHaveCount(0, { timeout: 5000 })
    await expectReleased(page, '首次运行 关闭')
    await expectNeverInert(page, 'firstrun')
    expect(errors).toEqual([])
  })
})

test('偏移向导（设置 → 音频 → 偏移调整进入）：舞台不设 inert，读屏、焦点、指针仍被隔离；取消后设置抽屉回来', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect(page.getByTestId('settings-subsection-audio-offset')).toBeAttached()
  await watchStage(page)
  await page.getByTestId('settings-audio-offset-wizard').click()
  await expect(page.getByTestId('offset-wizard')).toBeVisible()
  await page.waitForTimeout(700)
  await expectIsolated(page, '偏移向导 打开')
  await page.getByTestId('offset-wizard-cancel').click()
  await expect(page.getByTestId('offset-wizard')).toHaveCount(0)
  // 取消后设置抽屉重开（`closeOffsetWizard` → `openSettings`）：舞台仍被隔离。
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expectIsolated(page, '偏移向导 取消后的设置抽屉')
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await expectReleased(page, '偏移向导 全部关闭')
  await expectNeverInert(page, 'offsetwizard')
  expect(errors).toEqual([])
})
