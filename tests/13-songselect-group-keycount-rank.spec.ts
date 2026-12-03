// #13：选歌页分组下拉的「按键数」与「按获得评级」。官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：
//   `Screens/Select/FilterControl.cs:459-469`   下拉里只有变体数 > 1 的 ruleset（mania）才有 Variant 一项；
//   `FilterControl.cs:480-505`                  当前模式没有这一项时显示「None」，设置里存的值不改写，切回去自动恢复；
//   `BeatmapCarouselFilterGrouping.cs:154-167`  `RankAchieved` 时每个难度单独成行（集合不成组）；
//   `:226-230`、`:469-475`、`:485-490`          两种分组的取值；`BeatmapCarousel.cs:1208` 评级组的 order。
//
// 夹具全部现场合成、纯 ASCII：mania 三个集合（Alpha：4K + 7K 各一个难度；Bravo：4K；Charlie：10K）与一个 osu! 集合。
// 期望值在用例里手算，不 import 产品的 `src/screens/songSelect*.ts`。

import { expect, type Page, type Locator } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { clickToolbarHomeAndReachSongSelect, reloadToSongSelect, revealToolbar } from './helpers/navigation'
import { dropdownOptions, expectDropdownValue, selectOption } from './helpers/dropdown'
import { readStoredSetting } from './helpers/firstRunStorage41'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { RANK, groupSelect, headerReadings, headers, openLibraryIn, seedRanks, switchRuleset } from './helpers/groupKeyRank13'
import { openLibrary } from './helpers/songSelect43m'

async function waitGroupModePersisted(page: Page, expected: string): Promise<void> {
  await expect.poll(() => readStoredSetting(page, SETTINGS_SCHEMA.songSelectGroupMode.key), { message: '分组方式已写回设置库' }).toBe(expected)
}

test.describe('#13 选歌分组：按键数、按获得评级', () => {
  test.setTimeout(180_000)

  test('mania 的下拉里有「按键数」与「按获得评级」，选「按键数」后按 4K / 7K / 10K 成组，数字小的在前，集合成组、同集合出现在两个组里', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryIn(page, 'mania', 4)
    const values = (await dropdownOptions(groupSelect(page))).map((o) => o.value)
    expect(values).toContain('rankAchieved')
    expect(values.at(-1), '按键数是下拉最后一项（官方 Variant 在枚举末尾）').toBe('keyCount')

    await selectOption(groupSelect(page), 'keyCount')
    await expect(headers(page)).toHaveCount(3)
    // 4K 组：Alpha、Bravo 两个集合；7K：Alpha；10K：Charlie。数量胶囊是集合数（集合成组时数集合）。
    expect(await headerReadings(page)).toEqual([
      { key: 'keys:4', title: '4K', count: '2' },
      { key: 'keys:7', title: '7K', count: '1' },
      { key: 'keys:10', title: '10K', count: '1' },
    ])

    // 展开 7K 组：里面是 Alpha 集合面板（同一个集合在 4K 组里也有一份）。
    await headers(page).nth(1).click()
    await expect(page.getByTestId('beatmap-sets').locator('.ss-set')).toHaveCount(1)
    await expect(page.getByTestId('beatmap-sets').locator('.ss-set')).toContainText('13gr Alpha')
    expect(errors).toEqual([])
  })

  test('切到 osu! 后「按键数」从下拉里消失、列表不分组，设置里仍记着它；切回 mania 自动恢复', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryIn(page, 'mania', 4)
    await selectOption(groupSelect(page), 'keyCount')
    await expect(headers(page)).toHaveCount(3)

    await switchRuleset(page, 'osu')
    await expect(page.getByTestId('search-match-count')).toHaveText('1 个匹配')
    await expect(headers(page)).toHaveCount(0)
    await expectDropdownValue(groupSelect(page), 'none')
    expect((await dropdownOptions(groupSelect(page))).map((o) => o.value)).not.toContain('keyCount')
    expect(await readStoredSetting(page, SETTINGS_SCHEMA.songSelectGroupMode.key)).toBe('keyCount')

    await switchRuleset(page, 'mania')
    await expect(headers(page)).toHaveCount(3)
    await expectDropdownValue(groupSelect(page), 'keyCount')
    expect(errors).toEqual([])
  })

  test('按获得评级：按本地最佳成绩（总分最高那局）的评级成组，XH 在最前、没打过的垫底，每个难度单独成行', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryIn(page, 'mania', 4)
    // Alpha-4K：总分最高的一局是 A（更高评级 S 的那局总分低，不算）；Alpha-7K：HD 打出的 S，显示成银色 S；Bravo-4K：失败（F）；Charlie-10K 没有成绩。
    await seedRanks(page, {
      'Alpha-4K': [
        { rank: RANK.A, totalScore: 900_000 },
        { rank: RANK.S, totalScore: 800_000 },
      ],
      'Alpha-7K': [{ rank: RANK.S, totalScore: 700_000, mods: ['HD'] }],
      'Bravo-4K': [{ rank: RANK.F, totalScore: 100_000 }],
    })
    await reloadToSongSelect(page)
    await expect(page.getByTestId('search-match-count')).toHaveText('4 个匹配', { timeout: 60_000 })
    await selectOption(groupSelect(page), 'rankAchieved')
    await expect(headers(page)).toHaveCount(4)
    // SH → A → F → Unplayed（order = -rank：SH -5、A -3、F +1、Unplayed 最大）；每组一个难度（难度单独成行，数量胶囊数难度）。
    expect(await headerReadings(page)).toEqual([
      { key: 'rank:SH', title: '银色 S', count: '1' },
      { key: 'rank:A', title: 'A', count: '1' },
      { key: 'rank:F', title: 'F', count: '1' },
      { key: 'rank:unplayed', title: '未游玩', count: '1' },
    ])

    // 评级组的标题是评级色（官方 `PanelGroupRankDisplay`），「未游玩」是普通组标题。
    const colours = await headers(page).evaluateAll((els) => els.map((h) => (h as HTMLElement).style.getPropertyValue('--ss-group-colour')))
    expect(colours).toEqual(['var(--rank-sh)', 'var(--rank-a)', 'var(--rank-f)', ''])

    // 展开 A 组：里面是单独成行的难度行（不是集合面板），带本地评级小牌。
    await headers(page).nth(1).click()
    const rows = page.getByTestId('beatmap-sets').locator('.ss-row')
    await expect(rows).toHaveCount(1)
    await expect(page.getByTestId('beatmap-sets').locator('.ss-set')).toHaveCount(0)
    await expect(rows.first()).toContainText('Alpha-4K')
    await expect(rows.first().getByTestId('row-local-rank')).toHaveAttribute('data-rank', 'A')
    expect(errors).toEqual([])
  })

  test('新成绩存下之后回到选歌页：按获得评级重新分组', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryIn(page, 'mania', 4)
    await selectOption(groupSelect(page), 'rankAchieved')
    await expect(headers(page)).toHaveCount(1)
    expect(await headerReadings(page)).toEqual([{ key: 'rank:unplayed', title: '未游玩', count: '4' }])

    // 存一局新成绩（与游玩结束时落盘的记录同形），离开选歌页再回来：回来时重读成绩，分组跟着更新。
    await seedRanks(page, { 'Alpha-4K': [{ rank: RANK.A, totalScore: 900_000 }] })
    await revealToolbar(page)
    await page.getByTestId('toolbar-home').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await clickToolbarHomeAndReachSongSelect(page)
    await expect(headers(page)).toHaveCount(2, { timeout: 30_000 })
    expect(await headerReadings(page)).toEqual([
      { key: 'rank:A', title: 'A', count: '1' },
      { key: 'rank:unplayed', title: '未游玩', count: '3' },
    ])
    expect(errors).toEqual([])
  })

  test('首次进入选歌页时成绩还没读完：不会先把全部难度落进「未游玩」再重排', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryIn(page, 'mania', 4)
    await selectOption(groupSelect(page), 'rankAchieved')
    await seedRanks(page, { 'Alpha-4K': [{ rank: RANK.A, totalScore: 900_000 }] })
    await waitGroupModePersisted(page, 'rankAchieved')
    // 把本机成绩的读取拖慢 2 秒（谱面行早就读完了），让「成绩还没读完」这个状态稳定地停留足够久。
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.getAll
      IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['getAll']>) {
        const db = this.transaction.db
        if (this.name !== 'records' || db.name !== 'osu-web-scores') return original.apply(this, args)
        const fake: { result: unknown; error: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null; oncomplete: (() => void) | null } = {
          result: undefined,
          error: null,
          onsuccess: null,
          onerror: null,
          oncomplete: null,
        }
        setTimeout(() => {
          const real = original.apply(db.transaction('records', 'readonly').objectStore('records'), args)
          real.onsuccess = () => {
            fake.result = real.result
            fake.onsuccess?.()
            fake.oncomplete?.()
          }
          real.onerror = () => {
            fake.error = real.error
            fake.onerror?.()
          }
        }, 2000)
        return fake as unknown as IDBRequest<unknown[]>
      }
    })
    // 刷新后每一次 DOM 变动都记下当时的组标题；4 个难度全在「未游玩」里的状态不许出现（有一局 A，最终是 A 组 1 个 + 未游玩 3 个）。
    await page.addInitScript(() => {
      const seen: string[] = []
      ;(window as unknown as { __gr13seen: string[] }).__gr13seen = seen
      new MutationObserver(() => {
        const keys = [...document.querySelectorAll('[data-testid="group-header"]')].map((h) => `${h.getAttribute('data-group-key')}:${h.querySelector('[data-testid="group-header-count"]')?.textContent?.trim()}`)
        if (keys.length > 0) seen.push(keys.join(','))
      }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true })
    })
    await reloadToSongSelect(page)
    await expect(headers(page)).toHaveCount(2, { timeout: 60_000 })
    expect(await headerReadings(page)).toEqual([
      { key: 'rank:A', title: 'A', count: '1' },
      { key: 'rank:unplayed', title: '未游玩', count: '3' },
    ])
    const seen = await page.evaluate(() => (window as unknown as { __gr13seen: string[] }).__gr13seen)
    expect(seen.length, '观察器要真的记到了组标题').toBeGreaterThan(0)
    expect(seen, '读完成绩之前不应出现「全部难度都未游玩」的中间状态').not.toContain('rank:unplayed:4')
    expect(errors).toEqual([])
  })

  test('osu! 下也有「按获得评级」，没有「按键数」', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibraryIn(page, 'osu', 1)
    const values = (await dropdownOptions(groupSelect(page))).map((o) => o.value)
    expect(values).toContain('rankAchieved')
    expect(values).not.toContain('keyCount')
    await selectOption(groupSelect(page), 'rankAchieved')
    // 没有任何成绩：全部在「未游玩」里（分组条件经 250 ms 防抖才生效，先等标题出现）。
    await expect(headers(page)).toHaveCount(1)
    expect(await headerReadings(page)).toEqual([{ key: 'rank:unplayed', title: '未游玩', count: '1' }])
    expect(errors).toEqual([])
  })
})

// -------------------- merged from tests/9-songselect-group-header-layers.spec.ts --------------------
test.describe('9-songselect-group-header-layers', () => {
  // #9：组标题的层与折角位置，照官方 `Panel` / `PanelGroup` / `PanelGroupStarDifficulty`（`../ppy-osu-ref/osu` @ pinned-b11b274d）。
  //
  //   选中层       `Panel.cs:277-290` `updateSelectedState`：只在 `Expanded || Selected` 时淡入；组标题永远不是 Selected（`BeatmapCarousel.cs:397-405` 组不可被选中），所以收起的组标题没有这一层。
  //   键盘选中层   `Panel.cs:152-158,225-237`：`KeyboardSelected` 时是 Highlight1 0.1→0.4 的横向渐变（淡入后停在 0.5）；点组标题会把键盘光标放在它上面（`Carousel.cs:145-152` `Activate` → `setKeyboardSelection`），
  //                收起时 `BeatmapCarousel.cs:359-366` 只收起不动光标，所以「点一下收起」之后的收起组标题带这层渐亮，是官方行为。
  //   折角位置     `Panel.cs:113-125` 图标区（`iconContainer`）从 TopLevelContent 的左缘起；标题在图标区右侧 10 单位（`PanelGroup.cs:94` `X = 10`、`PanelGroupStarDifficulty.cs:96` `Margin.Left = 10`），
  //                图标区宽收起 5、展开 20（`PanelGroup.cs:121`、`PanelGroupStarDifficulty.cs:180`）。
  //
  // 期望值独立写出：单位 u 读 `--ss-u` 的计算值，不 import 产品的 `src/screens/songSelect*.ts`。

  interface HeaderReading {
    title: string
    expanded: boolean
    cursor: boolean
    /** 选中层（`.pl-selection`）、悬停层、键盘选中层（`::after`）此刻的不透明度。 */
    selection: number
    hover: number
    keyboardLayer: number
    /** 折角区与标题的左缘，相对面板左缘，单位 u；折角区的宽，单位 u。 */
    chevronLeft: number
    chevronWidth: number
    titleLeft: number
    /** 左端色带：宽（`--ss-strip-w`，单位 u）；画出来的第一层背景渐变里色带的颜色与结束处（单位 u）；此刻 `--ov-highlight1` 的计算色。 */
    stripWidth: number
    stripPaint: string
    stripStopU: number
    /** 渐变角（度）：斜切后应是 90 + atan(0.2)。 */
    stripAngleDeg: number
    highlight1: string
  }

  /** 当前挂载的组标题的读数。单位 u 现读 `--ss-u`，不假设窗口大小。 */
  async function readHeaders(page: Page): Promise<HeaderReading[]> {
    return page.getByTestId('beatmap-sets').evaluate((list) =>
      [...list.querySelectorAll<HTMLElement>('.ss-group-header')].map((h) => {
        // 一单位的像素数：直接读 `--ss-u`（`px` 长度）；用探针元素量会被布局的 1/64 px 取整带偏 1.5%。
        const u = Number.parseFloat(getComputedStyle(h).getPropertyValue('--ss-u'))
        const box = h.getBoundingClientRect()
        const chevron = h.querySelector<HTMLElement>('.ss-group-chevron')!.getBoundingClientRect()
        const title = h.querySelector<HTMLElement>('.ss-group-title')!.getBoundingClientRect()
        const opacity = (el: Element, pseudo?: string) => Number(getComputedStyle(el, pseudo).opacity)
        // 画出来的第一层背景是「色带 → 透明」的渐变：`linear-gradient(<角度>, <色> <结束处>px, rgba(0, 0, 0, 0) <结束处>px)`。
        // 斜切之后角度是 101.31deg（垂直于 / 形左缘），结束处 = (面板顶边内缩 54u × 0.2 + 色带宽) × cos 11.31deg；这里还原成色带宽再与期望比。没有斜切时是 `to right`，结束处就是色带宽。
        const firstLayer = /^linear-gradient\((to right|([\d.]+)deg), (.+?) ([\d.]+)px, rgba\(0, 0, 0, 0\) [\d.]+px\)/.exec(getComputedStyle(h).backgroundImage)
        const slanted = firstLayer?.[2] !== undefined
        const cosShear = slanted ? Math.cos(((Number(firstLayer![2]) - 90) * Math.PI) / 180) : 1
        const shearInsetU = slanted ? 54 * 0.2 : 0
        const swatch = document.createElement('span')
        swatch.style.color = 'var(--ov-highlight1)'
        h.append(swatch)
        const highlight1 = getComputedStyle(swatch).color
        swatch.remove()
        return {
          stripWidth: Number.parseFloat(getComputedStyle(h).getPropertyValue('--ss-strip-w')) / u,
          stripPaint: firstLayer?.[3] ?? '（没有色带层）',
          stripAngleDeg: slanted ? Number(firstLayer![2]) : 90,
          stripStopU: firstLayer ? Number(firstLayer[4]) / cosShear / u - shearInsetU : -1,
          highlight1,
          title: h.querySelector('[data-testid="group-header-title"]')!.textContent!.trim(),
          expanded: h.getAttribute('aria-expanded') === 'true',
          cursor: h.getAttribute('data-keyboard-selected') === 'true',
          selection: opacity(h.querySelector('.pl-selection')!),
          hover: opacity(h.querySelector('.pl-hover')!),
          keyboardLayer: opacity(h, '::after'),
          chevronLeft: (chevron.left - box.left) / u,
          chevronWidth: chevron.width / u,
          titleLeft: (title.left - box.left) / u,
        }
      }),
    )
  }

  /** 指针停到轮播之外，并把进行中的有限动画跳到终点（折角宽度 500 ms、层淡入淡出 100–1000 ms），之后读数是静止态。 */
  async function parkPointerAndSettle(page: Page): Promise<void> {
    await page.mouse.move(3, 700)
    const finish = () =>
      page.getByTestId('song-select').evaluate((root) => {
        for (const a of root.getAnimations({ subtree: true })) {
          const timing = a.effect?.getComputedTiming()
          if (a.playState === 'running' && timing && timing.endTime !== Infinity) a.finish()
        }
      })
    await finish()
    await page.waitForTimeout(150)
    await finish()
  }

  async function groupBy(page: Page, value: 'difficulty' | 'artist'): Promise<void> {
    await expect(page.getByTestId('group-select')).toBeEnabled({ timeout: 60_000 })
    await selectOption(page.getByTestId('group-select'), value)
    await expect(page.getByTestId('group-header').first()).toBeVisible()
  }

  function headerByTitle(page: Page, title: string): Locator {
    return page.getByTestId('group-header').filter({ has: page.getByTestId('group-header-title').getByText(title, { exact: true }) })
  }

  const near = (actual: number, expected: number) => Math.abs(actual - expected) < 0.25

  test.describe('#9 组标题的层与折角位置', () => {
    test('收起、不是键盘光标所在项的组标题没有选中层、悬停层、键盘选中层（按难度分组与按艺术家分组）', async ({ page }) => {
      const errors = collectPageErrors(page)
      await openLibrary(page)
      for (const mode of ['difficulty', 'artist'] as const) {
        await groupBy(page, mode)
        await parkPointerAndSettle(page)
        const readings = await readHeaders(page)
        const idle = readings.filter((r) => !r.expanded && !r.cursor)
        expect(idle.length, `${mode}：至少要有一个收起且不是光标的组标题可读`).toBeGreaterThan(0)
        for (const r of idle) {
          expect(r.selection, `${mode} 的「${r.title}」选中层`).toBe(0)
          expect(r.hover, `${mode} 的「${r.title}」悬停层`).toBe(0)
          expect(r.keyboardLayer, `${mode} 的「${r.title}」键盘选中层`).toBe(0)
        }
        // 展开的组标题（官方 `Expanded`）点亮选中层。
        for (const r of readings.filter((x) => x.expanded)) expect(r.selection, `${mode} 的展开组「${r.title}」选中层`).toBe(1)
      }
      expect(errors).toEqual([])
    })

    test('点一下收起的组标题，光标停在它上面：键盘选中层亮到 0.5，选中层仍是 0（官方 Activate 把键盘选中放到被点的面板）', async ({ page }) => {
      await openLibrary(page)
      await groupBy(page, 'difficulty')
      await parkPointerAndSettle(page)
      const target = (await readHeaders(page)).find((r) => !r.expanded && !r.cursor)!
      const header = headerByTitle(page, target.title)
      await header.click() // 展开
      await expect(header).toHaveAttribute('aria-expanded', 'true')
      await header.click() // 再点收起：光标仍在它上面
      await expect(header).toHaveAttribute('aria-expanded', 'false')
      await parkPointerAndSettle(page)
      await expect.poll(async () => (await readHeaders(page)).find((r) => r.title === target.title)?.keyboardLayer).toBeCloseTo(0.5, 2)
      const after = (await readHeaders(page)).find((r) => r.title === target.title)!
      expect(after.cursor).toBe(true)
      expect(after.selection).toBe(0)
      expect(after.expanded).toBe(false)
    })

    test('折角区贴着组标题左缘，标题在它右侧 10 单位（收起 5 + 10、展开 20 + 10），普通组标题与星级组标题一致', async ({ page }) => {
      await openLibrary(page)
      for (const mode of ['artist', 'difficulty'] as const) {
        await groupBy(page, mode)
        await parkPointerAndSettle(page)
        // 折角宽度是 500 ms 的 OutQuint 过渡；跳到终点之后仍可能有一帧在途，所以轮询到违规列表为空。
        await expect
          .poll(
            async () => {
              const readings = await readHeaders(page)
              if (!(readings.some((r) => r.expanded) && readings.some((r) => !r.expanded))) return [`${mode}：要同时有展开与收起的组标题`]
              const violations: string[] = []
              for (const r of readings) {
                const iconWidth = r.expanded ? 20 : 5
                if (!near(r.chevronLeft, 0)) violations.push(`${mode} 的「${r.title}」折角区左缘 ${r.chevronLeft.toFixed(2)}u，期望 0`)
                if (!near(r.chevronWidth, iconWidth)) violations.push(`${mode} 的「${r.title}」折角区宽 ${r.chevronWidth.toFixed(2)}u，期望 ${iconWidth}`)
                if (!near(r.titleLeft, iconWidth + 10)) violations.push(`${mode} 的「${r.title}」标题左缘 ${r.titleLeft.toFixed(2)}u，期望 ${iconWidth + 10}`)
              }
              return violations
            },
            { timeout: 5000 },
          )
          .toEqual([])
      }
    })

    test('普通组标题左端有 Highlight1 色带：宽 = 图标区宽（收起 5、展开 20），画出来的色带结束处与宽度一致（PanelGroup.cs:61-65,133）', async ({ page }) => {
      await openLibrary(page)
      await groupBy(page, 'artist')
      await parkPointerAndSettle(page)
      await expect
        .poll(
          async () => {
            const readings = await readHeaders(page)
            if (!(readings.some((r) => r.expanded) && readings.some((r) => !r.expanded))) return ['要同时有展开与收起的普通组标题']
            const violations: string[] = []
            for (const r of readings) {
              const width = r.expanded ? 20 : 5
              if (!near(r.stripWidth, width)) violations.push(`「${r.title}」色带宽 ${r.stripWidth.toFixed(2)}u，期望 ${width}`)
              if (Math.abs(r.stripAngleDeg - (90 + (Math.atan(0.2) * 180) / Math.PI)) > 0.05) violations.push(`「${r.title}」色带渐变角 ${r.stripAngleDeg}deg，期望 90 + atan(0.2) ≈ 101.31deg`)
              if (!near(r.stripStopU, width)) violations.push(`「${r.title}」色带画到 ${r.stripStopU.toFixed(2)}u，期望 ${width}`)
              if (r.stripPaint !== r.highlight1) violations.push(`「${r.title}」色带颜色 ${r.stripPaint}，期望 Highlight1 ${r.highlight1}`)
            }
            return violations
          },
          { timeout: 5000 },
        )
        .toEqual([])
    })
  })
})
