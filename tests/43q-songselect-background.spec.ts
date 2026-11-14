// 43q：选歌页的背景——大背景（跟全局选中、换图交叉淡化、无图兜底）、按住揭示、过渡屏替身回归。
//
// 官方出处（`pinned-b11b274d`）：`Screens/Select/SongSelect.cs:841-854`（压暗恒 0.1、模糊开关开且未揭示时 20）、`:944-1023`（按住揭示）；
// `Screens/Backgrounds/BackgroundScreenBeatmap.cs:104-118`（换图：旧图 250 ms 线性淡出，新图 500 ms OutQuint 淡入）。
// 夹具：`tests/helpers/songSelect43q.ts`（四象限纯色 PNG 的合成谱面集，不含任何社区谱面）。期望值手算，不 import 产品的 `src/screens/background/*`。
// 每条用例头注释写「拔线」：在 `.tmp/43q-*-mut/` 的副本里拔掉哪一根线，这条用例必须变红。
import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { elementAt, official, openLibrary, pointerPoints } from './helpers/songSelect43m'
import { setPanel } from './helpers/songSelect43o'
import {
  SET_A,
  SET_B,
  SET_C,
  bgByteLength,
  bgOsz,
  fallbackExpected,
  imageQuadrants,
  installBlobTracker,
  liveImageBlobs,
  layerQuadrantPixels,
  readBackground,
  screenshotPixels,
  waitForSettledFallback,
  waitForSettledImage,
  within,
  type BgSet,
} from './helpers/songSelect43q'
import { DEFAULT_FIXTURE, installLoaderClock, loaderOsz, loaderRoot, openLibraryWith, startFromSelect } from './helpers/loader16b'

test.setTimeout(150_000)
test.use({ viewport: { width: 1280, height: 720 } })

const BRIGHTNESS = 0.9 // 压暗 0.1（`SongSelect.cs:846`）⇒ 内容乘 Gray(0.9)

async function openThreeSets(page: Page): Promise<string[]> {
  await installBlobTracker(page, [bgByteLength(SET_A), bgByteLength(SET_B)])
  const errors = collectPageErrors(page)
  await openLibrary(page, [bgOsz(SET_A), bgOsz(SET_B), bgOsz(SET_C)], 3)
  return errors
}

async function pick(page: Page, set: BgSet): Promise<void> {
  await setPanel(page, set.title).first().click()
}

const stageFilter = (page: Page) => page.locator('[data-testid="song-select-background"] .bg-stage').evaluate((el) => getComputedStyle(el).filter)

test.describe('43q 选歌页大背景', () => {
  // 拔线：`SongSelect.svelte` 不挂 `<BackgroundImageLayer>`（或 `showBackground` 不给 `backgroundImage` 赋值）→ 钩子不存在 / 一直报兜底，红；
  // 压暗改成 0（`brightness={1}`）→ 像素断言红；图层的 `<img>` 不写 `src` → 资源与像素断言红。
  test('选中有背景图的谱面：显示的是那张图（读图片资源与屏幕像素，不只读状态）', async ({ page }) => {
    const errors = await openThreeSets(page)
    await waitForSettledImage(page, SET_A.bg!.file)

    const state = await readBackground(page)
    expect(state.mode).toBe('image')
    expect(state.key).toMatch(/\|a-bg\.png$/)
    expect(state.layers).toHaveLength(1)
    expect(state.blurPx).toBe(0) // 模糊开关默认关（`OsuConfigManager.cs:68`）
    expect(state.brightness).toBe(String(BRIGHTNESS))

    // 图片资源：解码后的象限颜色就是夹具里那四种（PNG 无损，逐通道相等）。
    const asset = await imageQuadrants(page.locator('[data-testid="song-select-background"] img'))
    expect([asset.width, asset.height]).toEqual([640, 360])
    asset.colours.forEach((c, i) => expect(within(c, SET_A.bg!.colours[i]!, 1), `象限 ${i}：${c} ≠ ${SET_A.bg!.colours[i]}`).toBe(true))

    // 屏幕像素：只留背景层，四个象限中心的颜色 = 象限颜色 × 0.9（容差 3：图被放大 2 倍，取点离象限边界 ≥ 80 px）。
    const pixels = await layerQuadrantPixels(page, '.ss-background')
    pixels.forEach((actual, i) => {
      const expected = SET_A.bg!.colours[i]!.map((v) => v * BRIGHTNESS)
      expect(within(actual, expected, 3), `象限 ${i}：屏幕 ${actual} 期望 ${expected.map(Math.round)}`).toBe(true)
    })
    expect(errors).toEqual([])
  })

  // 拔线：`BackgroundImageLayer` 的 `{#if fallback}` 兜底层去掉（或 `fallback` 不传）→ 像素是页面底色，红；
  // `showBackground` 对没有 `backgroundFile` 的行不置空 → 钩子仍报 A 的图，红。
  test('选中没有背景图的谱面：钩子报兜底，像素是兜底渐变', async ({ page }) => {
    const errors = await openThreeSets(page)
    await waitForSettledImage(page, SET_A.bg!.file)
    await pick(page, SET_C)
    await waitForSettledFallback(page)

    expect(await page.locator('[data-testid="song-select-background"] img').count(), '图层都已移除').toBe(0)
    const pixels = await layerQuadrantPixels(page, '.ss-background')
    const { width, height } = page.viewportSize()!
    const centres = [[width / 4, height / 4], [(3 * width) / 4, height / 4], [width / 4, (3 * height) / 4], [(3 * width) / 4, (3 * height) / 4]]
    pixels.forEach((actual, i) => {
      const expected = fallbackExpected(centres[i]![0]!, centres[i]![1]!, width, height, BRIGHTNESS)
      expect(within(actual, expected, 3), `象限 ${i}：屏幕 ${actual} 期望 ${expected.map(Math.round)}`).toBe(true)
    })
    expect(errors).toEqual([])
  })

  // 拔线：`swapLayers` 改成「瞬切」（`instant` 恒真）→ 没有两层同时在 (0,1) 的帧，红。
  test('换图是交叉淡化：中途两层的不透明度都在 (0, 1) 之间，旧图淡出、新图淡入', async ({ page }) => {
    const errors = await openThreeSets(page)
    await waitForSettledImage(page, SET_A.bg!.file)
    await pick(page, SET_B)
    const mid = await page.waitForFunction(
      () => {
        const s = (window as unknown as { __owSongSelectBackground: () => { layers: { key: string; state: string; alpha: number }[] } }).__owSongSelectBackground()
        return s.layers.length === 2 && s.layers.every((l) => l.alpha > 0 && l.alpha < 1) ? s : false
      },
      undefined,
      { polling: 'raf', timeout: 15_000 },
    )
    const layers = ((await mid.jsonValue()) as { layers: { key: string; state: string; alpha: number }[] }).layers
    expect(layers.map((l) => l.state)).toEqual(['out', 'in'])
    expect(layers[0]!.key).toMatch(/a-bg\.png$/)
    expect(layers[1]!.key).toMatch(/b-bg\.png$/)
    expect(await page.locator('[data-testid="song-select-background"] img').count(), '中途两张图都在 DOM 里').toBe(2)
    await waitForSettledImage(page, SET_B.bg!.file)
    expect(await page.locator('[data-testid="song-select-background"] img').count(), '淡完之后旧图已移除').toBe(1)
    expect(errors).toEqual([])
  })

  // 拔线：旧图移除时不撤销 object URL（`retire` 不调 `release`）→ 存活的图片 blob 数停在 > 1，红；
  // 解码前就撤销（`setImage` 里 `createObjectURL` 之后立刻 `release`）→ 图是破的 / 控制台报 ERR_FILE_NOT_FOUND，红。
  test('连续快速切换 12 次：图层不超过两张、object URL 回到基线、控制台零错误', async ({ page }) => {
    const errors = await openThreeSets(page)
    await waitForSettledImage(page, SET_A.bg!.file)
    const baseline = { live: await liveImageBlobs(page), created: await page.evaluate(() => (window as unknown as { __owImageBlobs: { created: () => number } }).__owImageBlobs.created()) }
    expect(baseline.live).toBe(1)

    await page.evaluate(() => {
      const w = window as unknown as { __q43: { maxLayers: number; maxLive: number }; __owSongSelectBackground: () => { layers: unknown[] }; __owImageBlobs: { live: () => number } }
      w.__q43 = { maxLayers: 0, maxLive: 0 }
      const loop = (): void => {
        w.__q43.maxLayers = Math.max(w.__q43.maxLayers, w.__owSongSelectBackground().layers.length)
        w.__q43.maxLive = Math.max(w.__q43.maxLive, w.__owImageBlobs.live())
        requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    })
    const order = [SET_B, SET_C, SET_A, SET_B, SET_A, SET_C, SET_B, SET_A, SET_C, SET_A, SET_B, SET_A]
    const gaps = [40, 120, 200, 320, 60, 180]
    for (const [i, set] of order.entries()) {
      await pick(page, set)
      await page.waitForTimeout(gaps[i % gaps.length]!)
    }
    await waitForSettledImage(page, SET_A.bg!.file)
    await page.waitForTimeout(300)

    const seen = await page.evaluate(() => (window as unknown as { __q43: { maxLayers: number; maxLive: number } }).__q43)
    const created = await page.evaluate(() => (window as unknown as { __owImageBlobs: { created: () => number } }).__owImageBlobs.created())
    expect(created - baseline.created, '确实换过好几次图').toBeGreaterThanOrEqual(3)
    expect(seen.maxLayers, '同时存在的图层不超过两张').toBeLessThanOrEqual(2)
    expect(seen.maxLive, '加上一张解码中的，存活的图片 blob 不超过三个').toBeLessThanOrEqual(3)
    expect(await liveImageBlobs(page), '静置之后回到基线').toBe(baseline.live)
    expect((await readBackground(page)).liveUrls).toBe(1)
    expect(await page.locator('[data-testid="song-select-background"] img').count()).toBe(1)
    expect(errors).toEqual([])
  })

  // 拔线：同一个背景文件的 key 每次都不同（`showBackground` 的 key 加时间戳）→ 换难度也重新换图，`swaps` 增加，红。
  test('同一集合换难度：背景文件相同，不重复换图', async ({ page }) => {
    const errors = await openThreeSets(page)
    await waitForSettledImage(page, SET_A.bg!.file)
    const before = await readBackground(page)
    // 再点一次同一个集合面板（重选推荐难度）：全局选中身份不变，背景不动。
    await pick(page, SET_A)
    await page.waitForTimeout(500)
    const after = await readBackground(page)
    expect(after.swaps).toBe(before.swaps)
    expect(after.createdUrls).toBe(before.createdUrls)
    expect(errors).toEqual([])
  })
})

test.describe('43q 按住揭示', () => {
  const U = official(1280, 720).u

  async function readyForReveal(page: Page) {
    const errors = await openThreeSets(page)
    await waitForSettledImage(page, SET_A.bg!.file)
    // 模糊的设置项等 32d：在那之前用测试钩子打开开关（官方默认关，`OsuConfigManager.cs:68`）。
    await page.evaluate(() => (window as unknown as { __owSetSongSelectBackgroundBlur: (v: boolean) => void }).__owSetSongSelectBackgroundBlur(true))
    await expect.poll(() => stageFilter(page), { timeout: 5000 }).toContain('blur(20px)')
    const points = await pointerPoints(page, U)
    return { errors, points }
  }

  const main = (page: Page) => page.getByTestId('song-select')
  const bodyStyle = (page: Page) => page.locator('.ss-body').evaluate((el) => ({ opacity: getComputedStyle(el).opacity, transform: getComputedStyle(el).transform }))
  const footerTransform = (page: Page) => page.getByTestId('song-select-footer').evaluate((el) => getComputedStyle(el).transform)

  // 拔线：`createRevealMachine` 的 `fire` 不进 `revealed` / `handleRevealPointerDown` 不注册 → 状态不变，红；
  // `revealActive` 不写回（`applyRevealEffects` 里 blur 分支删掉）→ 模糊不归 0，红；`.ss-body` 不吃变量 → 内容不放大不淡出，红；页脚不加 `is-reveal-hidden` → 页脚不下移，红。
  test('空白处按住 200 ms：模糊归 0、内容放大到 1.2 并淡出、页脚下移；松手全部恢复', async ({ page }) => {
    const { errors, points } = await readyForReveal(page)
    expect(await elementAt(page, points.middle, 'ss-body'), '中列空轨道在 .ss-body 上').toBe(true)
    expect((await readBackground(page)).blurPx).toBe(20)
    expect(await bodyStyle(page)).toEqual({ opacity: '1', transform: 'none' })
    expect(await footerTransform(page)).toBe('none')

    await page.mouse.move(points.middle.x, points.middle.y)
    await page.mouse.down()
    await expect(main(page)).toHaveAttribute('data-bg-reveal', 'pending')
    await expect(main(page)).toHaveAttribute('data-bg-reveal', 'revealed', { timeout: 3000 })

    // 800 ms OutQuint 的模糊过渡、600 ms 的缩放、200 ms 的淡出、500 ms 的页脚，各等走完。
    await expect.poll(async () => (await readBackground(page)).blurPx, { timeout: 3000 }).toBe(0)
    await expect.poll(() => stageFilter(page), { timeout: 3000 }).toContain('blur(0px)')
    await expect.poll(async () => (await bodyStyle(page)).opacity, { timeout: 3000 }).toBe('0')
    await expect.poll(async () => (await bodyStyle(page)).transform, { timeout: 3000 }).toBe('matrix(1.2, 0, 0, 1.2, 0, 0)')
    await expect
      .poll(async () => Number((await footerTransform(page)).split(',').at(-1)!.replace(')', '')), { timeout: 3000 })
      .toBeCloseTo(75 * U, 0)
    const footerTop = await page.getByTestId('song-select-footer').evaluate((el) => el.getBoundingClientRect().top)
    expect(footerTop, '页脚整块移出视口').toBeGreaterThanOrEqual(720 - 1)
    expect((await readBackground(page)).brightness, '压暗不随揭示变').toBe(String(BRIGHTNESS))

    await page.mouse.up()
    await expect(main(page)).toHaveAttribute('data-bg-reveal', 'idle')
    await expect.poll(async () => (await readBackground(page)).blurPx, { timeout: 3000 }).toBe(20)
    await expect.poll(() => stageFilter(page), { timeout: 3000 }).toContain('blur(20px)')
    await expect.poll(async () => await bodyStyle(page), { timeout: 3000 }).toEqual({ opacity: '1', transform: 'none' })
    await expect.poll(() => footerTransform(page), { timeout: 3000 }).toBe('none')
    expect(errors).toEqual([])
  })

  // 拔线：`handleRevealPointerDown` 的 `eligible` 判据删掉一项 → 对应的反例变成「揭示了」，红（面板 / 控件 / 页脚 / 左列各一条）；
  // `e.button !== 0` 删掉 → 右键反例红；`fire` 不看 `dragging` → 拖动反例红；`isTouch` 不看 → 触屏反例红。
  test('反例：右键、面板上、控件区、页脚、左列、拖动、触屏按住都不揭示', async ({ page }) => {
    const { errors, points } = await readyForReveal(page)
    const idleAfter = async (label: string, hold = 450): Promise<void> => {
      await page.waitForTimeout(hold)
      await expect(main(page), label).toHaveAttribute('data-bg-reveal', 'idle')
      expect((await readBackground(page)).blurPx, `${label}：模糊没动`).toBe(20)
      expect((await bodyStyle(page)).opacity, `${label}：内容没淡出`).toBe('1')
    }

    // 右键
    await page.mouse.move(points.middle.x, points.middle.y)
    await page.mouse.down({ button: 'right' })
    await idleAfter('右键')
    await page.mouse.up({ button: 'right' })

    // 面板上的点要在右键之后现取：右键在中列空白处按下会开始绝对滚动（43m，`Carousel.ScrollContainer.cs:193-231`），列表被滚走（本机 scrollTop 208 → 286），
    // `readyForReveal` 里先算好的面板中心就落进了面板之间的空隙（命中 `.ss-list`）。`pointerPoints` 取的是真实挂载的面板元素的矩形，此刻列表已静止（松开即停）。
    // 筛选栏、页脚、左列不随列表滚动，沿用先算好的。
    const panelPoint = (await pointerPoints(page, U)).list

    // 面板上、筛选栏区、页脚、左列
    for (const [label, region, point] of [
      ['面板上', 'panel', panelPoint],
      ['筛选栏区', 'controls', points.controls],
      ['页脚', 'footer', points.footer],
      ['左列', 'left', points.left],
    ] as const) {
      expect(await elementAt(page, point, region), `${label}的落点确实在那一区`).toBe(true)
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
      await idleAfter(label)
      await page.mouse.up()
    }

    // 拖动：按下后 100 ms 内移动超过 10 px，到 200 ms 时取消，之后再按住也不揭示。
    await page.mouse.move(points.middle.x, points.middle.y)
    await page.mouse.down()
    await page.waitForTimeout(40)
    await page.mouse.move(points.middle.x + 30, points.middle.y + 30, { steps: 3 })
    await idleAfter('拖动')
    await page.mouse.up()

    // 触屏：合成一个 pointerType = touch 的按下。
    await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y) ?? document.body
      target.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', button: 0, clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true }))
    }, points.middle)
    await idleAfter('触屏')
    await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', button: 0 })))
    expect(errors).toEqual([])
  })

  // 拔线：模糊开关默认值改成开 → 第一条断言（默认 blurPx 0）红；`selectBackgroundVisual` 不看开关 → 同红。
  test('模糊默认关：选歌页不糊（官方 `SongSelectBackgroundBlur` 默认 false）', async ({ page }) => {
    const errors = await openThreeSets(page)
    await waitForSettledImage(page, SET_A.bg!.file)
    expect((await readBackground(page)).blurPx).toBe(0)
    expect(await stageFilter(page)).toContain('blur(0px)')
    expect(errors).toEqual([])
  })
})

test.describe('43q 面板背景（缩略图）与 D238', () => {
  const panelBg = (page: Page, set: BgSet) => setPanel(page, set.title).first().locator('[data-testid="set-background"]')

  // 拔线：`SongSelect.svelte` 的集合面板不挂 `<PanelBackground>` → 没有 set-background，红；`panelBackgroundRequest` 恒返回 null → 一直是 none，红；
  // `panelStripRect` 取顶部条带（`y: 0`）→ 条带里只有上半的两种颜色，象限断言红；`backgroundKey` 在面板与大背景处各写一份且不同 → 两个键对不上，红。
  test('集合面板上有缩略图：来自选中后大背景的同一个文件（同一个键），像素是大图的中心条带', async ({ page }) => {
    const errors = await openThreeSets(page)
    await waitForSettledImage(page, SET_A.bg!.file)
    for (const set of [SET_A, SET_B]) await expect(panelBg(page, set)).toHaveAttribute('data-bg-state', 'image', { timeout: 15_000 })
    await expect(panelBg(page, SET_C), '没有背景图的集合：面板没有图，只有底色渐变').toHaveAttribute('data-bg-state', 'none')
    await expect(panelBg(page, SET_C).locator('img')).toHaveCount(0)

    // 同一份素材：面板条带的键 = 大背景此刻的键。
    const big = await readBackground(page)
    expect(await panelBg(page, SET_A).getAttribute('data-bg-key')).toBe(big.key)
    await pick(page, SET_B)
    await waitForSettledImage(page, SET_B.bg!.file)
    expect(await panelBg(page, SET_B).getAttribute('data-bg-key')).toBe((await readBackground(page)).key)

    // 条带：夹具 640×360 → 中心条带 640 × ceil(640 × 80 / 512) = 640 × 100，竖向 130..230，横跨水平中线。
    for (const set of [SET_A, SET_B]) {
      const strip = await imageQuadrants(panelBg(page, set).locator('img'))
      expect([strip.width, strip.height], '条带尺寸').toEqual([640, 100])
      // 条带的上半是图的上两个象限、下半是下两个象限（取顶部或底部条带就全是同一排的颜色）；JPEG 编码，容差 12。
      strip.colours.forEach((c, i) => expect(within(c, set.bg!.colours[i]!, 12), `${set.key} 象限 ${i}：${c} ≠ ${set.bg!.colours[i]}`).toBe(true))
    }
    expect(errors).toEqual([])
  })

  // 拔线：保留 `.ss-set.is-expanded` 的强调色叠底 → 改 `--accent-h` 前后左缘像素不同，红；
  // 折角的白色背景层去掉（`.ss-set-fold-bg` 不设 `background`）→ 展开面板的白层不是白，红。
  // 49k：折角的几何（白条宽 18、背景图在白条右边）与动效归 `49k-songselect-fold-corner.spec.ts`；这里只管「展开面板没有强调色叠底」与白层的有无，
  // 取点从面板左缘 + 4 px 改成内容区左缘 + 4 px（面板左缘 18 单位现在是白条，白条不受 `--accent-h` 影响，取在那里等于什么也没测）。
  test('D238：展开的集合面板左缘没有强调色叠底（改 --accent-h 前后像素不变），折角处白色底块淡入', async ({ page }) => {
    const errors = await openThreeSets(page)
    await waitForSettledImage(page, SET_A.bg!.file)
    await expect(panelBg(page, SET_A)).toHaveAttribute('data-bg-state', 'image', { timeout: 15_000 })
    const panelA = setPanel(page, SET_A.title).first()
    await expect(panelA).toHaveAttribute('aria-expanded', 'true')
    await page.waitForTimeout(900) // 条带 400 ms 淡入、白层 200 ms、折角宽 600 ms

    const box = (await panelA.locator('[data-testid="set-content"]').boundingBox())!
    const point = { x: Math.round(box.x + 4), y: Math.round(box.y + box.height / 2) }
    const before = (await screenshotPixels(page)).getPixel(point.x, point.y).slice(0, 3)
    await page.evaluate(() => document.documentElement.style.setProperty('--accent-h', '40'))
    await page.waitForTimeout(300)
    const after = (await screenshotPixels(page)).getPixel(point.x, point.y).slice(0, 3)
    await page.evaluate(() => document.documentElement.style.setProperty('--accent-h', '200'))
    await page.waitForTimeout(300)
    const after2 = (await screenshotPixels(page)).getPixel(point.x, point.y).slice(0, 3)
    expect(within(after, before, 2), `--accent-h 40：${before} → ${after}`).toBe(true)
    expect(within(after2, before, 2), `--accent-h 200：${before} → ${after2}`).toBe(true)

    const foldBg = (set: BgSet) => setPanel(page, set.title).first().locator('[data-testid="set-fold-bg"]').evaluate((el) => ({ opacity: getComputedStyle(el).opacity, background: getComputedStyle(el).backgroundColor }))
    expect(await foldBg(SET_A)).toEqual({ opacity: '1', background: 'rgb(255, 255, 255)' })
    expect((await foldBg(SET_B)).opacity, '没展开的面板：折角白层不可见').toBe('0')
    expect(errors).toEqual([])
  })
})

test.describe('43q 过渡屏的背景替身（回归）', () => {
  // 拔线：`PlayerLoader` 不挂 `<BackgroundImageLayer>` → `loader-backdrop` 里没有图，红；`blurPx` 不是 15 → 计算滤镜红；`instant` 去掉 → 首帧不满不透明度，红。
  test('进一局有背景的谱面：loader-backdrop 照旧——σ15 糊、亮度跟过渡屏的变量、图是夹具那张', async ({ page }) => {
    await installLoaderClock(page)
    const errors = collectPageErrors(page)
    await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
    await startFromSelect(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
    const backdrop = page.getByTestId('loader-backdrop')
    await expect(backdrop).toBeVisible()
    const img = backdrop.locator('img')
    await expect(img).toHaveCount(1)
    const reading = await backdrop.evaluate((el) => {
      const stage = el.querySelector('.bg-stage') as HTMLElement
      const image = el.querySelector('img') as HTMLImageElement
      const root = document.querySelector('[data-testid="player-loader"]') as HTMLElement
      return {
        filter: getComputedStyle(stage).filter,
        transform: getComputedStyle(stage).transform,
        imageOpacity: getComputedStyle(image).opacity,
        natural: [image.naturalWidth, image.naturalHeight],
        brightnessVar: root.style.getPropertyValue('--loader-backdrop-brightness'),
        alphaVar: root.style.getPropertyValue('--loader-backdrop-alpha'),
      }
    })
    expect(reading.natural).toEqual([640, 360])
    expect(reading.imageOpacity, '替身的图不经淡入，首帧就是满不透明度').toBe('1')
    expect(reading.filter).toMatch(/^blur\(15px\) brightness\(/)
    expect(Number(reading.filter.match(/brightness\(([\d.]+)\)/)![1])).toBeCloseTo(Number(reading.brightnessVar), 3)
    expect(reading.transform, '糊边外推的放大 = 1.08').toBe('matrix(1.08, 0, 0, 1.08, 0, 0)')
    expect(reading.alphaVar).toBe('1.0000')
    // 屏幕像素：只留 loader-backdrop，四个象限中心都是夹具纯色 × 亮度变量（纯色图，糊了也是同一个颜色；容差 4）。
    const b = Number(reading.brightnessVar)
    const expected = [60, 110, 190].map((v) => v * b)
    for (const actual of await layerQuadrantPixels(page, '[data-testid="loader-backdrop"]')) {
      expect(within(actual, expected, 4), `屏幕 ${actual} 期望 ${expected.map(Math.round)}`).toBe(true)
    }
    expect(errors).toEqual([])
  })
})
