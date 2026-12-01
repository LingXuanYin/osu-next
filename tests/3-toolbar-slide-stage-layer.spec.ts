// issue #3：工具栏滑动期间舞台（`.screen-fit`）自带合成层（`will-change: transform`），排版盒照旧逐帧改。
//
// 官方（pinned-b11b274d）：`OsuGame.cs:1722` 每帧 `ScreenOffsetContainer.Padding.Top = toolbarOffset`（`toolbarOffset = Toolbar.Position.Y + DrawHeight`，`:183`），
// 屏幕层 `ScalingContainer(ExcludeOverlays)` 在剩下的 W × (H − T) 里按 1024×768 等比缩放：单位 = min(W/1024, (H − T)/768)。
// 所以滑动中途每一帧，屏幕内容占的区域都是 [0, W] × [T, H]，单位随 T 变；按舞台宽 50% 排的列（`SongSelect.cs:413-416`）跟着逐帧重排。
//
// 这里把工具栏的位移动画停在几个中途时刻（舞台补间读的就是这条动画的 `currentTime`，`App.svelte` 的 `stepToolbarTween`），读选歌页的屏上矩形：
//   - 选歌页根节点铺满官方此刻的区域：左 0、区域顶 T、右 W、下 H（冻住排版盒、只写变换的做法右缘会落在 W × 缩放上，1280×720 起步时差约 70 px，见 212）；
//   - 右列右缘贴 W，屏上单位 = 由 T 算出的官方单位；
//   - 滑动中舞台带 `will-change: transform`，走完撤掉（全显时舞台没有任何行内样式，收起后只留排版盒与变换）。
// 期望值都从上面的公式独立算，不 import 产品代码。几何与帧率无关（动画停住），所以不打 `@gpu`。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { toolbarSlideDone } from './helpers/jukeboxFlow'

test.use({ viewport: { width: 1280, height: 720 } })

const outQuint = (p: number): number => 1 - (1 - p) ** 5

/** 起步后把工具栏的位移动画停在 `ms`，等舞台补间跟上两帧。 */
async function holdToolbarSlideAt(page: Page, ms: number): Promise<void> {
  await page.waitForFunction((at) => {
    const bar = document.querySelector('[data-testid="toolbar"]')
    const anim = bar?.getAnimations().find((a) => a.effect instanceof KeyframeEffect && a.effect.getKeyframes().some((k) => 'translate' in k))
    if (!anim) return false
    anim.pause()
    anim.currentTime = at
    return true
  }, ms)
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
}

async function releaseToolbarSlide(page: Page): Promise<void> {
  await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="toolbar"]')
    for (const a of bar?.getAnimations() ?? []) a.finish()
  })
}

interface Reading {
  root: { left: number; top: number; right: number; bottom: number }
  rightColRight: number
  stageScale: number
  willChange: string
  inline: string
}

async function read(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const r = document.querySelector('[data-testid="song-select"]')!.getBoundingClientRect()
    const col = document.querySelector('.ss-col-right')!.getBoundingClientRect()
    const fit = document.querySelector<HTMLElement>('[data-testid="screen-fit"]')!
    return {
      root: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      rightColRight: col.right,
      stageScale: Number(fit.style.scale || 1),
      willChange: fit.style.getPropertyValue('will-change'),
      inline: fit.getAttribute('style') ?? '',
    }
  })
}

test('选歌页 Ctrl+T 收起再出现：滑动中途选歌页铺满官方此刻的区域（逐帧重排，不错位），舞台只在滑动期间带合成层', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.mouse.move(640, 400)
  await page.waitForTimeout(600)
  const W = 1280
  const H = 720
  const s1 = Math.min(W / 1024, H / 768)
  const full = 40 * s1
  const u = Math.min(W / 1024, (H - full) / 768)

  const check = async (shown: number, label: string): Promise<void> => {
    const T = shown * full
    const unit = Math.min(W / 1024, (H - T) / 768)
    const r = await read(page)
    expect(Math.abs(r.root.left), `${label}：左缘`).toBeLessThanOrEqual(0.5)
    // 本仓的屏按「工具栏全显」排、顶部自己让出 40·s1（`--toolbar-height`），所以根节点的上缘在区域顶之上 40·s1 × 此刻的缩放（unit / u）。
    const top = T - full * (unit / u)
    expect(Math.abs(r.root.top - top), `${label}：上缘 ${r.root.top}，应为 ${top}（区域顶 ${T}）`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(r.root.right - W), `${label}：右缘 ${r.root.right}，应为 ${W}`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(r.root.bottom - H), `${label}：下缘`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(r.rightColRight - W), `${label}：右列右缘 ${r.rightColRight}`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(u * r.stageScale - unit), `${label}：屏上单位`).toBeLessThanOrEqual(1e-4)
    expect(r.willChange, `${label}：滑动中舞台带合成层`).toBe('transform')
  }

  // 收起（全显 → 收起）
  await page.keyboard.press('Control+t')
  for (const ms of [30, 120, 250]) {
    await holdToolbarSlideAt(page, ms)
    await check(1 - outQuint(ms / 500), `收起 ${ms} ms`)
  }
  await releaseToolbarSlide(page)
  await expect.poll(async () => (await read(page)).willChange, { message: '收起走完撤掉合成层' }).toBe('')
  const hidden = await read(page)
  expect(Math.abs(hidden.root.top + full * (s1 / u)), '收起后区域顶到 0').toBeLessThanOrEqual(0.5)
  expect(Math.abs(hidden.root.right - W), '收起后右缘').toBeLessThanOrEqual(0.5)

  // 再出现（收起 → 全显）：暂停「退出」回选歌页走的就是这个方向
  await page.keyboard.press('Control+t')
  for (const ms of [30, 65, 120, 200]) {
    await holdToolbarSlideAt(page, ms)
    await check(outQuint(ms / 500), `出现 ${ms} ms`)
  }
  await releaseToolbarSlide(page)
  await toolbarSlideDone(page)
  await expect.poll(async () => (await read(page)).inline, { message: '全显时舞台没有行内样式' }).toBe('')
  expect(errors).toEqual([])
})
