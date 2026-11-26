import { expect, type Page } from '@playwright/test'

/**
 * 43d R7：截图 PNG 的手写解码，供「按真实像素验收」的用例读颜色用。
 *
 * 逐字照 `tests/helpers/catch19e-analysis.ts:132-182` 那份（`node:zlib` 的 `inflateSync` +
 * PNG 五种行滤镜 0/1/2/3/4）。**刻意不 import 那一份**：`catch19e-analysis.ts` 会连带引入 catch
 * 渲染器源码，给一个只看 song select 的 spec 拖进整条 catch 依赖不适合。
 * 本仓惯例本来就是分析器各持一份实现（`tests/*-analysis.ts` 之间不互相依赖）。
 */
export interface Image {
  width: number
  height: number
  channels: number
  pixels: Buffer
}

export async function decodePng(png: Buffer): Promise<Image> {
  const { inflateSync } = await import('node:zlib')
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 6
  const idat: Buffer[] = []
  while (offset < png.length) {
    const len = png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    const data = png.subarray(offset + 8, offset + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      colorType = data[9]!
    } else if (type === 'IDAT') idat.push(Buffer.from(data))
    else if (type === 'IEND') break
    offset += 12 + len
  }
  const channels = colorType === 2 ? 3 : 4
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const pixels = Buffer.alloc(height * stride)
  let prev = Buffer.alloc(stride)
  let ro = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[ro]!
    ro += 1
    const row = Buffer.from(raw.subarray(ro, ro + stride))
    ro += stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels]! : 0
      const b = prev[x]!
      const c = x >= channels ? prev[x - channels]! : 0
      let pred = 0
      if (filter === 1) pred = a
      else if (filter === 2) pred = b
      else if (filter === 3) pred = Math.floor((a + b) / 2)
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      row[x] = (row[x]! + pred) & 0xff
    }
    row.copy(pixels, y * stride)
    prev = row
  }
  return { width, height, channels, pixels }
}

/** 43u：浮层 / 弹层的动效状态（`data-motion`：entering / open / exiting），节点不在时为 null。在页面里一次读完，免得「先数节点再读属性」之间节点被卸载。 */
async function motionOf(page: Page, testid: string): Promise<string | null> {
  return page.evaluate((id) => document.querySelector(`[data-testid="${id}"]`)?.getAttribute('data-motion') ?? null, testid)
}

/** Entry preparation only: use the real footer controls; never auto-open a product panel. */
export async function openSongSelectMods(page: Page): Promise<void> {
  const overlay = page.getByTestId('mods-overlay')
  // 43u：关浮层有 500 ms 的出场动效，期间节点还在（`data-motion="exiting"`，已 inert）；先等它卸载，不能把它当成「已经开着」。
  if ((await motionOf(page, 'mods-overlay')) === 'exiting') await expect(overlay).toHaveCount(0)
  if (await overlay.isVisible()) {
    await expect(overlay).toHaveAttribute('data-motion', 'open')
    return
  }
  await expect(page.getByTestId('footer-mods')).toBeEnabled({ timeout: 20_000 })
  await page.getByTestId('footer-mods').click()
  await expect(page.getByTestId('mod-panel')).toBeVisible()
  // 43u：浮层有进场动效（逐列飞入，最长约 0.5 s），几何类断言要等它落定；`data-motion="open"` 是组件在动效走完之后写的。
  await expect(page.getByTestId('mods-overlay')).toHaveAttribute('data-motion', 'open')
}

export async function closeSongSelectMods(page: Page): Promise<void> {
  const overlay = page.getByTestId('mods-overlay')
  const motion = await motionOf(page, 'mods-overlay')
  if (motion === null) return
  // 43u：已经在出场（`data-motion="exiting"`）就只等它卸载；出场中的节点是 inert，点不了关闭钮。
  if (motion !== 'exiting') await page.getByTestId('footer-mods-close').click()
  await expect(overlay).toHaveCount(0)
}

/**
 * 60：Mods 浮层开着时展开定制区（鼠标移到头部上，官方 `ModCustomisationHeader.OnHover` 的展开方式），22i、22f 共用。
 *
 * 返回前等内容区（`mod-customisation-content`）上的动画全部走完。展开是 400 ms 的长高（官方 `ModCustomisationPanel.cs:162-179`），期间内容区带
 * `overflow: hidden`，里面可收缩的滚动区被压矮，第一个下拉的触发器落在可见区之外：这时去点下拉，Playwright 会先把触发器滚进视野，面板继续长高、
 * 滚动区的 scrollTop 被钳回，触发器下移并派发 scroll，共用下拉按 46i 的规则（触发器的祖先在滚、触发器真动了）把菜单收起。用鼠标的用户点不到被裁掉的触发器，
 * 所以这不是产品问题，是辅助返回得太早。
 *
 * Svelte 5 的 `in:` 过渡先挂一个 `duration: delay` 的占位动画，它结束时才创建主动画（`transitions.js:405`、`:466`），所以读一次 `getAnimations()` 不够：
 * 等完手里这一批、过一帧再读，直到读出来是空的。被取消的动画（`finished` 拒绝）也算结束。
 */
export async function expandCustomisation(page: Page): Promise<void> {
  await page.getByTestId('mod-customisation-header').hover()
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
  const content = page.getByTestId('mod-customisation-content')
  await expect(content).toBeVisible()
  await content.evaluate(async (el) => {
    for (let round = 0; round < 20; round++) {
      const running = el.getAnimations()
      if (running.length === 0) return
      await Promise.all(running.map((animation) => animation.finished.then(() => undefined, () => undefined)))
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    }
    throw new Error('定制区内容区的动画 20 轮之后仍有未结束的')
  })
}

export async function openSongSelectOptions(page: Page): Promise<void> {
  const panel = page.getByTestId('options-panel')
  // 43u：收起有 500 ms 的出场动效，期间节点还在（`data-motion="exiting"`，已 inert）；先等它卸载，不能把它当成「已经开着」。
  if ((await motionOf(page, 'options-panel')) === 'exiting') await expect(panel).toHaveCount(0)
  if (await panel.count() > 0) {
    await expect(panel).toHaveAttribute('data-motion', 'open')
    return
  }
  await page.getByTestId('footer-options').click()
  await expect(page.getByTestId('options-panel')).toBeVisible()
  // 43u：弹层有缩放进场（500 ms），同上等它落定。
  await expect(page.getByTestId('options-panel')).toHaveAttribute('data-motion', 'open')
}
