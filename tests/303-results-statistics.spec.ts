// 303：结算页的统计区改回官方 `StatisticsPanel` 的结构（`osu.Game/Screens/Ranking/Statistics/StatisticsPanel.cs`，参照树 `pinned-b11b274d`）。
// 默认隐藏，点已展开的成绩卡切换；卡移到左侧 30u，面板在它右边，内距 420u / 30u / 53u / 15u；动画时长与缓动照官方，用 `getAnimations()` 读；
// 返回键（Esc、侧键、底栏「返回」）先收面板，再按才退出（`ResultsScreen.cs:427-436`，`OsuGame.cs:1379-1386`）。
// 谱面与开局照 46e 的 `buildOsz` / `playSliderRound`（osu 滑条局，全中）。
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildOsz, playSliderRound } from './helpers/results46'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { outElasticQuarter, outQuint } from '../src/design/officialEasing.ts'

/** 从真实入口进结算页（与 46e 同一条路径）。 */
async function reachResults(page: Page, setId: number): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `303-${setId}.osz`, mimeType: 'application/octet-stream', buffer: buildOsz(setId) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await playSliderRound(page, 'hold')
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
}

/** 卡与面板的动画全部走完（它们是这一页上仅有的 Web Animations 之外的动效来源之一，逐个等）。 */
async function settleAnimations(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const els = [
      document.querySelector('[data-testid="results-card"]'),
      document.querySelector('[data-testid="results-statistics"]'),
      document.querySelector('[data-testid="results-background-dim"]'),
    ]
    await Promise.all(els.flatMap((el) => (el instanceof HTMLElement ? el.getAnimations().map((a) => a.finished.catch(() => undefined)) : [])))
  })
}

/** 背景压暗层的当前不透明度（动画走完后就是终值）。 */
async function dimOpacity(page: Page): Promise<number> {
  return page.evaluate(() => parseFloat(getComputedStyle(document.querySelector<HTMLElement>('[data-testid="results-background-dim"]')!).opacity))
}

test('进入结算页统计不可见；点已展开的成绩卡展开面板：卡到左侧 30u，面板内距 420u / 30u / 53u / 15u', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await reachResults(page, 303001)
  const panel = page.getByTestId('results-statistics')
  await expect(panel, '结算页应有统计面板（默认挂着、不可见）').toHaveCount(1)
  await expect(panel, '进入结算页时统计不可见（官方 `StartHidden`）').toBeHidden()

  await page.getByTestId('results-card').click()
  await expect(panel).toBeVisible()
  await settleAnimations(page)

  const g = await page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('[data-testid="results-scroll"]')!
    const card = document.querySelector<HTMLElement>('[data-testid="results-card"]')!
    const panelEl = document.querySelector<HTMLElement>('[data-testid="results-statistics"]')!
    const cs = getComputedStyle(panelEl)
    return {
      scrollLeft: scroll.getBoundingClientRect().left,
      scrollPadLeft: parseFloat(getComputedStyle(scroll).paddingLeft),
      cardLeft: card.getBoundingClientRect().left,
      padding: {
        left: parseFloat(cs.paddingLeft),
        right: parseFloat(cs.paddingRight),
        top: parseFloat(cs.paddingTop),
        bottom: parseFloat(cs.paddingBottom),
      },
    }
  })
  // 1u 的像素数：结算页滚动区的左内距写的是 `calc(var(--u) * 30)`。
  const u = g.scrollPadLeft / 30
  expect(Math.abs(g.cardLeft - (g.scrollLeft + 30 * u)), `卡的左缘应在 30u（${30 * u}px）处，实际 ${g.cardLeft - g.scrollLeft}px`).toBeLessThanOrEqual(1)
  expect(Math.abs(g.padding.left - 420 * u), `面板左内距应为 420u，实际 ${g.padding.left}px`).toBeLessThanOrEqual(1)
  expect(Math.abs(g.padding.right - 30 * u), `面板右内距应为 30u，实际 ${g.padding.right}px`).toBeLessThanOrEqual(1)
  expect(Math.abs(g.padding.top - 53 * u), `面板上内距应为 53u，实际 ${g.padding.top}px`).toBeLessThanOrEqual(1)
  expect(Math.abs(g.padding.bottom - 15 * u), `面板下内距应为 15u，实际 ${g.padding.bottom}px`).toBeLessThanOrEqual(1)

  // 收起：卡回到原位（居中），面板隐藏。
  await page.getByTestId('results-card').click()
  await expect(panel).toBeHidden()
  await settleAnimations(page)
  const back = await page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('[data-testid="results-scroll"]')!
    const card = document.querySelector<HTMLElement>('[data-testid="results-card"]')!
    const rest = (scroll.clientWidth - card.getBoundingClientRect().width) / 2
    return { offset: card.getBoundingClientRect().left - scroll.getBoundingClientRect().left, rest }
  })
  expect(Math.abs(back.offset - back.rest), '收起之后卡应回到居中的原位').toBeLessThanOrEqual(2)
  expect(errors).toEqual([])
})

test('动画：展开 卡 400 ms、面板 350 ms、压暗 400 ms；收起 卡、面板、压暗 250 ms；采样值对得上官方公式，压暗终值 0.2、收起后回到 0', async ({ page }) => {
  test.setTimeout(240_000)
  await reachResults(page, 303002)
  const card = page.getByTestId('results-card')
  const panel = page.getByTestId('results-statistics')

  await card.click()
  const opening = await page.evaluate(() => {
    const card = document.querySelector<HTMLElement>('[data-testid="results-card"]')!
    const panelEl = document.querySelector<HTMLElement>('[data-testid="results-statistics"]')!
    const dimEl = document.querySelector<HTMLElement>('[data-testid="results-background-dim"]')!
    const info = (el: HTMLElement) =>
      el.getAnimations().map((a) => {
        const kf = (a.effect as KeyframeEffect).getKeyframes()
        return { duration: a.effect!.getTiming().duration, from: kf[0], to: kf[kf.length - 1] }
      })
    return { card: info(card), panel: info(panelEl), dim: info(dimEl) }
  })
  const cardOpen = opening.card.find((a) => a.duration === 400)
  const panelOpen = opening.panel.find((a) => a.duration === 350)
  expect(cardOpen, '展开时卡应有一条 400 ms 的动画').toBeDefined()
  expect(panelOpen, '展开时面板应有一条 350 ms 的淡入').toBeDefined()
  expect(
    opening.dim.find((a) => a.duration === 400),
    '展开时背景压暗应有一条 400 ms 的动画（官方 ResultsScreen.cs:465）',
  ).toBeDefined()

  // 采样：暂停在 200 ms（t = 0.5），卡的 translateX 应等于 from + (to - from) × OutElasticQuarter(0.5)，面板的不透明度应等于 OutQuint(0.5)。
  const sampled = await page.evaluate(
    ({ cardFrom, cardTo, cardMs, panelMs }) => {
      const card = document.querySelector<HTMLElement>('[data-testid="results-card"]')!
      const panelEl = document.querySelector<HTMLElement>('[data-testid="results-statistics"]')!
      const pick = (el: HTMLElement, ms: number) => el.getAnimations().find((a) => a.effect!.getTiming().duration === ms)
      const ca = pick(card, cardMs)
      const pa = pick(panelEl, panelMs)
      if (!ca || !pa) return null
      ca.pause()
      pa.pause()
      ca.currentTime = cardMs / 2
      pa.currentTime = panelMs / 2
      const x = new DOMMatrix(getComputedStyle(card).transform).m41
      const o = parseFloat(getComputedStyle(panelEl).opacity)
      // 读完就放开：不然暂停的动画永远走不完，后面的等待会卡死。
      ca.finish()
      pa.finish()
      return { x, o, from: new DOMMatrix(cardFrom).m41, to: new DOMMatrix(cardTo).m41 }
    },
    { cardFrom: cardOpen!.from.transform as string, cardTo: cardOpen!.to.transform as string, cardMs: 400, panelMs: 350 },
  )
  expect(sampled, '应能采样到展开时的两条动画').not.toBeNull()
  const s = sampled!
  const wantX = s.from + (s.to - s.from) * outElasticQuarter(0.5)
  expect(Math.abs(s.x - wantX), `t=200ms 的卡位置 ${s.x}px 应为 ${wantX}px（OutElasticQuarter）`).toBeLessThanOrEqual(1)
  expect(Math.abs(s.o - outQuint(0.5)), `t=175ms 的面板不透明度 ${s.o} 应为 ${outQuint(0.5)}（OutQuint）`).toBeLessThanOrEqual(0.02)
  await settleAnimations(page)
  const dimOpened = await dimOpacity(page)
  expect(Math.abs(dimOpened - 0.2), `展开后背景压暗的终值应为 0.2（Gray 0.5 → 0.4），实际 ${dimOpened}`).toBeLessThanOrEqual(0.005)

  await card.click()
  const closing = await page.evaluate(() => {
    const card = document.querySelector<HTMLElement>('[data-testid="results-card"]')!
    const panelEl = document.querySelector<HTMLElement>('[data-testid="results-statistics"]')!
    const dimEl = document.querySelector<HTMLElement>('[data-testid="results-background-dim"]')!
    return {
      card: card.getAnimations().map((a) => a.effect!.getTiming().duration),
      panel: panelEl.getAnimations().map((a) => a.effect!.getTiming().duration),
      dim: dimEl.getAnimations().map((a) => a.effect!.getTiming().duration),
    }
  })
  expect(closing.card, '收起时卡应有一条 250 ms 的动画').toContain(250)
  expect(closing.panel, '收起时面板应有一条 250 ms 的淡出').toContain(250)
  expect(closing.dim, '收起时背景应有一条 250 ms 的恢复（官方 ResultsScreen.cs:489）').toContain(250)
  await expect(panel).toBeHidden()
  await settleAnimations(page)
  const dimClosed = await dimOpacity(page)
  expect(Math.abs(dimClosed), `收起后背景压暗应回到 0，实际 ${dimClosed}`).toBeLessThanOrEqual(0.005)
})

test('Esc 先收面板，再按才退出结算页', async ({ page }) => {
  test.setTimeout(240_000)
  await reachResults(page, 303003)
  const panel = page.getByTestId('results-statistics')
  await page.getByTestId('results-card').click()
  await expect(panel).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(panel, 'Esc 应先收起统计面板').toBeHidden()
  await expect(page.getByTestId('results'), '收面板的那一下不退出结算页').toBeVisible()

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select'), '第二下 Esc 才退出到选歌页').toBeVisible({ timeout: 20_000 })
})

test('成绩卡可用 Enter / Space 切换（本仓加的无障碍项）', async ({ page }) => {
  test.setTimeout(240_000)
  await reachResults(page, 303004)
  const card = page.getByTestId('results-card')
  const panel = page.getByTestId('results-statistics')
  await expect(card).toHaveAttribute('role', 'button')
  await expect(card).toHaveAttribute('tabindex', '0')
  await expect(card).toHaveAttribute('aria-expanded', 'false')

  await card.focus()
  await page.keyboard.press('Enter')
  await expect(panel).toBeVisible()
  await expect(card).toHaveAttribute('aria-expanded', 'true')

  await page.keyboard.press('Space')
  await expect(panel).toBeHidden()
  await expect(card).toHaveAttribute('aria-expanded', 'false')
})

test('统计项的几何与标题下划线：外框内距 5、圆角 10，项目间距 10，标题左右 10、下划线高 2、距文字 4、标题下 20，内容上内距 45', async ({ page }) => {
  test.setTimeout(240_000)
  await reachResults(page, 303005)
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await settleAnimations(page)

  const m = await page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('[data-testid="results-scroll"]')!
    const u = parseFloat(getComputedStyle(scroll).paddingLeft) / 30
    const items = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="results-statistics"] .stat-item'))
    return {
      u,
      items: items.map((item) => {
        const cs = getComputedStyle(item)
        const header = item.querySelector<HTMLElement>('.stat-item-header')!
        const title = item.querySelector<HTMLElement>('.stat-item-title')!
        const underline = item.querySelector<HTMLElement>('.stat-item-underline')!
        const content = item.querySelector<HTMLElement>('.stat-item-content')!
        const hcs = getComputedStyle(header)
        const ur = underline.getBoundingClientRect()
        const tr = title.getBoundingClientRect()
        const cr = content.getBoundingClientRect()
        const ir = item.getBoundingClientRect()
        return {
          padding: parseFloat(cs.paddingTop),
          paddingSides: [parseFloat(cs.paddingLeft), parseFloat(cs.paddingRight), parseFloat(cs.paddingBottom)],
          radius: parseFloat(cs.borderTopLeftRadius),
          headerMarginH: parseFloat(hcs.marginLeft),
          headerMarginTop: parseFloat(hcs.marginTop),
          headerMarginBottom: parseFloat(hcs.marginBottom),
          underlineHeight: ur.height,
          underlineGap: ur.top - tr.bottom,
          // 下划线两侧离外框：内距 5 + 标题外边距 10。
          underlineInsetLeft: ur.left - ir.left,
          underlineInsetRight: ir.right - ur.right,
          contentGap: cr.top - ur.bottom,
          contentPadTop: parseFloat(getComputedStyle(content).paddingTop),
          itemTop: ir.top,
          itemBottom: ir.bottom,
        }
      }),
    }
  })
  expect(m.items.length, 'osu 一局应有 3 项：判定分布、命中位置热力图、统计（UR 与平均偏差）').toBe(3)
  const u = m.u
  m.items.forEach((it, i) => {
    const tag = `第 ${i + 1} 项`
    expect(Math.abs(it.padding - 5 * u), `${tag} 外框内距应为 5u`).toBeLessThanOrEqual(1)
    expect(it.paddingSides.every((p) => Math.abs(p - 5 * u) <= 1), `${tag} 四边内距都应为 5u`).toBe(true)
    expect(Math.abs(it.radius - 10 * u), `${tag} 外框圆角应为 10u`).toBeLessThanOrEqual(1)
    expect(Math.abs(it.headerMarginH - 10 * u), `${tag} 标题左右外边距应为 10u`).toBeLessThanOrEqual(1)
    expect(Math.abs(it.headerMarginTop - 5 * u), `${tag} 标题上外边距应为 5u`).toBeLessThanOrEqual(1)
    expect(Math.abs(it.headerMarginBottom - 20 * u), `${tag} 标题下外边距应为 20u`).toBeLessThanOrEqual(1)
    expect(Math.abs(it.underlineHeight - 2 * u), `${tag} 下划线高应为 2u`).toBeLessThanOrEqual(1)
    expect(Math.abs(it.underlineGap - 4 * u), `${tag} 下划线距标题文字应为 4u`).toBeLessThanOrEqual(1)
    expect(Math.abs(it.underlineInsetLeft - 15 * u), `${tag} 下划线左侧离外框应为 15u（内距 5 + 标题外边距 10）`).toBeLessThanOrEqual(1)
    expect(Math.abs(it.underlineInsetRight - 15 * u), `${tag} 下划线右侧离外框应为 15u`).toBeLessThanOrEqual(1)
    expect(Math.abs(it.contentGap - 20 * u), `${tag} 内容距下划线应为 20u`).toBeLessThanOrEqual(1)
    expect(Math.abs(it.contentPadTop - 45 * u), `${tag} 内容上内距应为 45u`).toBeLessThanOrEqual(1)
    if (i > 0) {
      // 外框之间：外框外边距 5 + 流间距 10 + 外框外边距 5（官方 `StatisticsPanel.cs:159` 的 Spacing 与 `StatisticItemContainer.cs:28` 的 Padding）。
      const prev = m.items[i - 1]!
      expect(Math.abs(it.itemTop - prev.itemBottom - 20 * u), `${tag} 与上一项的外框间距应为 20u（5 + 10 + 5）`).toBeLessThanOrEqual(1)
    }
  })
})

test('底栏「返回」：面板开着时先收面板，结算页还在；再点才退出（与 Esc 同一条规则）', async ({ page }) => {
  test.setTimeout(240_000)
  await reachResults(page, 303006)
  const panel = page.getByTestId('results-statistics')
  await page.getByTestId('results-card').click()
  await expect(panel).toBeVisible()

  await page.getByTestId('results-back').click()
  await expect(panel, '底栏「返回」应先收起统计面板').toBeHidden()
  await expect(page.getByTestId('results'), '收面板的那一下不退出结算页').toBeVisible()

  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select'), '第二下「返回」才退出到选歌页').toBeVisible({ timeout: 20_000 })
})

test('入场中点卡：结算页的 main 还在入场缩放（`.enter`）时点卡，卡的左缘仍在 30u（±1u）', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  // 结算页的 main 一开始入场（`results-enter`）就在页面脚本里停在开头（缩放 0.98），直到下面点完卡才放行。
  // 不让测试去抢时机：测试等到结算页出现的时间不定，入场可能已经走完，点卡就不在入场中了。
  await page.addInitScript(() => {
    document.addEventListener(
      'animationstart',
      (e) => {
        const el = e.target as HTMLElement
        if (el.getAttribute('data-testid') !== 'results' || !e.animationName.includes('results-enter')) return
        el.getAnimations().forEach((a) => {
          a.pause()
          a.currentTime = 0
        })
      },
      true,
    )
  })
  await reachResults(page, 303007)
  // 点卡时 main 应仍带入场缩放：用 getBoundingClientRect 量卡的静止位置时，这段缩放会被算进去（`Results.svelte` 的 openStatistics 注释）。
  const scaleAtClick = await page.evaluate(() => {
    const main = document.querySelector<HTMLElement>('[data-testid="results"]')!
    const anim = main.getAnimations().find((a) => a.playState === 'paused' && a.currentTime === 0)
    return anim ? new DOMMatrix(getComputedStyle(main).transform).a : null
  })
  expect(scaleAtClick, '点卡前结算页的入场动画应已停在开头').not.toBeNull()
  expect(scaleAtClick!, '点卡时 main 应仍带入场缩放（小于 1）').toBeLessThan(1)

  // 用真实的鼠标点在卡的中央：不用 `locator.click()`，它会等卡稳定，也就等到入场走完了。
  const box = await page.getByTestId('results-card').boundingBox()
  expect(box, '结算页应有成绩卡').not.toBeNull()
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  // 入场走完：把暂停的入场直接放到终点再量。偏差留在卡的最终位置上，量得出来。
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-testid="results"]')!.getAnimations().forEach((a) => a.finish()))
  await settleAnimations(page)

  const g = await page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('[data-testid="results-scroll"]')!
    const card = document.querySelector<HTMLElement>('[data-testid="results-card"]')!
    return {
      offset: card.getBoundingClientRect().left - scroll.getBoundingClientRect().left,
      u: parseFloat(getComputedStyle(scroll).paddingLeft) / 30,
    }
  })
  const offsetU = g.offset / g.u
  expect(Math.abs(offsetU - 30), `入场中点卡后，卡的左缘应在 30u，实际 ${offsetU}u（${g.offset}px）`).toBeLessThanOrEqual(1)
  expect(errors).toEqual([])
})
