// 46d 2b（D249）：画布文字（Pixi）读字体令牌，并在栅格化之前等字体加载完成。
//
// 观测：addInitScript 装两个只记录、不改行为的包装（不动 Pixi，不动 document.fonts 的结果）：
//   ① document.fonts 的 load 方法（在它的实例原型上包一层；本 Chromium 不暴露 FontFaceSet 全局，不能直接引用它）：
//      记下画布路径发出的 document.fonts.load(字体, 样本) 与发出时刻；
//   ② CanvasRenderingContext2D.prototype.fillText：记下 osu 命中圈数字、taiko 判定词被栅格化时的 ctx.font 与时刻。
//      122：taiko 判定字带字距（官方 `Spacing = (10, 0)`），Pixi 没开实验字距时逐字符 fillText，所以也记单个大写字母。
// 游玩走产品的真实起播（`waitForGameplayPlaying`，谱面时钟是音频时钟，按实时推进），不装手动过渡屏时钟。
// 断言：① 加载调用的字体串 = `700 20px ${--font-family-base}`（令牌，不是写死的 sans-serif）；
//       ② 栅格化用的字体串含 Poppins；
//       ③ 加载调用早于第一次栅格化（渲染器的 create() 在渲染循环之前等它）。
// 「await 没写」由 src/design/canvasText.test.mts 直接证明（加载未完成时 loadCanvasTextFonts 不得返回）。
import { test, expect, type Page } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { startRowViaMenu } from './helpers/panelMenu293'

interface Rec {
  font: string
  text: string
  t: number
}
interface Snap {
  loads: Rec[]
  draws: Rec[]
  token: string
  spyError: string | null
}

const SPY = `(() => {
  const loads = [];
  const draws = [];
  window.__canvasFontLoads = loads;
  window.__canvasFontDraws = draws;
  window.__canvasSpyError = null;
  const origFill = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
    const s = String(text);
    if (/^(\\d+|PERFECT|GREAT|GOOD|OK|MEH|MISS|[A-Z])$/.test(s)) {
      draws.push({ font: this.font, text: s, t: performance.now() });
    }
    return origFill.call(this, text, ...rest);
  };
  try {
    const fontsProto = Object.getPrototypeOf(document.fonts);
    const origLoad = fontsProto.load;
    fontsProto.load = function (font, text) {
      loads.push({ font: String(font), text: String(text === undefined ? '' : text), t: performance.now() });
      return origLoad.call(this, font, text);
    };
  } catch (err) {
    window.__canvasSpyError = String(err);
  }
})();`

async function snapshot(page: Page): Promise<Snap> {
  return page.evaluate(() => {
    const w = window as unknown as { __canvasFontLoads: Rec[]; __canvasFontDraws: Rec[]; __canvasSpyError: string | null }
    return {
      loads: w.__canvasFontLoads,
      draws: w.__canvasFontDraws,
      token: getComputedStyle(document.documentElement).getPropertyValue('--font-family-base').trim(),
      spyError: w.__canvasSpyError,
    }
  })
}

/** 导入一份 demo 谱面（库里只有这一份，第一个集合就是它），选第一个难度开局，等真正起播。 */
async function importAndPlay(page: Page, mode: 'osu' | 'taiko'): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload(mode))
  const set = page.getByTestId('beatmap-set').first()
  await set.waitFor({ state: 'visible', timeout: 60_000 })
  await set.click()
  await page.waitForTimeout(900)
  await startRowViaMenu(page, page.locator('[data-testid="beatmap-row"]').first()) // 第一个难度不一定是选中的，走右键菜单的「开始」
  await parkPointerOffLoaderColumn(page)
  await waitForGameplayPlaying(page, 40_000)
  await expect(page.getByTestId('hud-health')).toBeVisible({ timeout: 40_000 })
}

test.describe('画布文字的字体（D249）', () => {
  test('osu：命中圈数字的加载调用用的是令牌字族；数字先加载、后栅格化，栅格字体含 Poppins', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await page.addInitScript(SPY)
    await gotoSongSelect(page)
    await importAndPlay(page, 'osu')

    await expect
      .poll(async () => (await snapshot(page)).draws.filter((d) => /^\d+$/.test(d.text)).length, { timeout: 60_000, intervals: [250] })
      .toBeGreaterThan(0)
    const snap = await snapshot(page)
    expect(snap.spyError, '观测包装装得上').toBeNull()
    expect(snap.token, '画布读的是 --font-family-base 令牌（Poppins 在前）').toMatch(/^["']?Poppins["']?,/)
    // 样本要覆盖会画出来的每个数字：连击内序号不回绕（39e，`LegacyMainCirclePiece.cs:151`），第 10 个圈起出现含 0 的多位数，所以样本是 0123456789（`OsuPlayfieldRenderer.create()`）。
    const load = snap.loads.find((l) => l.text === '0123456789')
    expect(load, 'osu 渲染器在 create() 里以 0123456789 为样本调用了 document.fonts.load').toBeTruthy()
    expect(load!.font, '加载的字体串 = 700 20px 令牌').toBe(`700 20px ${snap.token}`)
    for (const d of snap.draws.filter((x) => /^\d+$/.test(x.text))) {
      expect(d.font, `数字「${d.text}」的栅格字体含 Poppins（${d.font}）`).toContain('Poppins')
      expect(d.t, `数字「${d.text}」的栅格化晚于字体加载调用`).toBeGreaterThan(load!.t)
    }
    expect(errors).toEqual([])
  })

  test('taiko：判定词的加载调用用的是令牌字族；判定词先加载、后栅格化，栅格字体含 Poppins', async ({ page }) => {
    test.setTimeout(180_000)
    const errors = collectPageErrors(page)
    await page.addInitScript(SPY)
    await gotoSongSelect(page)
    await importAndPlay(page, 'taiko')

    // 判定词出现在打中或漏掉之后（漏掉会出 MISS），不需要输入也会有。
    await expect
      .poll(async () => (await snapshot(page)).draws.filter((d) => /[A-Z]/.test(d.text)).length, { timeout: 120_000, intervals: [250] })
      .toBeGreaterThan(0)
    const snap = await snapshot(page)
    expect(snap.spyError, '观测包装装得上').toBeNull()
    expect(snap.token, '画布读的是 --font-family-base 令牌（Poppins 在前）').toMatch(/^["']?Poppins["']?,/)
    const load = snap.loads.find((l) => l.text === '0123456789 PERFECT GREAT GOOD OK MEH MISS')
    expect(load, 'taiko 渲染器在 create() 里以判定词为样本调用了 document.fonts.load').toBeTruthy()
    expect(load!.font, '加载的字体串 = 400 20px 令牌（122：taiko 判定字改 Regular，官方 ArgonJudgementPiece.cs:56）').toBe(`400 20px ${snap.token}`)
    for (const d of snap.draws.filter((x) => /[A-Z]/.test(x.text))) {
      expect(d.font, `判定词「${d.text}」的栅格字体含 Poppins（${d.font}）`).toContain('Poppins')
      expect(d.t, `判定词「${d.text}」的栅格化晚于字体加载调用`).toBeGreaterThan(load!.t)
    }
    expect(errors).toEqual([])
  })
})
