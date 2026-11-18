// 218：退出 mania 游玩后，谱面皮肤层在退出那一刻同步清掉，不等延后的渲染器销毁。
//
// 背景：213 把渲染器 / 场景 / Pixi 应用归还挪进空闲时段（`deferredDisposal.ts`），又因为 mania 渲染器销毁时（`releaseBarLine`）会同步读在用的皮肤纹理，
// 把「清谱面层」也入队排在最后——代价是退出后约 0.5–1 s 内 `currentSkin` 还带着谱面层，这段时间换皮肤还会让排着的销毁抛 `not preloaded`。
// 218：销毁路径不读皮肤（单测 `ManiaPlayfieldRenderer.dispose.test.mts` 守），清谱面层回到退出时同步做。
//
// 读法：空闲回调永远不触发（队列里的销毁一项都不会自己跑），谱面 `[Colours]` 声明了连击色，`window.__owSkinProbe().comboColour0` 读
// 游玩画面真正取皮肤的那个对象（`currentSkin`）：游玩中是谱面层的连击色（与没有谱面层时不同），退出之后必须回到没有谱面层时的值。
// 改前（清层排在被冻住的队列里）退出后仍是谱面层的连击色。之后再开一局（取 Pixi 应用前 `flush` 把排着的销毁做完）全程没有 pageerror。
import { test, expect, type Page } from '@playwright/test'
import { unzipSync, zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { buildManiaFixtureOsz } from './helpers/skin39c-mania'

test.setTimeout(120_000)

type Rgb = { r: number; g: number; b: number } | null

function maniaOszWithCombo(): Buffer {
  const files = unzipSync(new Uint8Array(buildManiaFixtureOsz()))
  const name = Object.keys(files).find((n) => n.endsWith('.osu'))!
  const text = new TextDecoder().decode(files[name]).replace('[TimingPoints]', '[Colours]\nCombo1 : 10,200,30\nCombo2 : 200,30,10\n\n[TimingPoints]')
  files[name] = new TextEncoder().encode(text)
  return Buffer.from(zipSync(files))
}

async function comboColour0(page: Page): Promise<Rgb> {
  const result = await page.evaluate(() => (window as unknown as { __owSkinProbe?: () => { comboColour0: Rgb } }).__owSkinProbe?.() ?? null)
  expect(result, '前置：__owSkinProbe 钩子存在').not.toBeNull()
  return result!.comboColour0
}

test('218 退出 mania 游玩：谱面皮肤层同步清掉（退出后同一帧 currentSkin 不含谱面层），延后的渲染器销毁不抛', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.addInitScript(() => {
    // 空闲回调永远不触发：卸载排进队列的销毁只有下一局取 Pixi 应用前的 flush 能做完。
    window.requestIdleCallback = (): number => 0
    window.cancelIdleCallback = (): void => {}
  })
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-218-mania.osz', mimeType: 'application/octet-stream', buffer: maniaOszWithCombo() })
  const start = page.getByTestId('start-difficulty').first()
  await expect(start).toBeVisible({ timeout: 20_000 })
  const baseline = await comboColour0(page)

  await start.click()
  await waitForGameplayPlaying(page)
  const during = await comboColour0(page)
  expect(during, '前置：游玩中 currentSkin 带着谱面层（连击色是谱面声明的）').not.toEqual(baseline)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).not.toHaveClass(/is-exiting/, { timeout: 10_000 })
  await expect(page.locator('[data-testid="gameplay"]')).toHaveCount(0)
  expect(await comboColour0(page), '退出之后 currentSkin 已不含谱面层（销毁还排在队列里）').toEqual(baseline)

  // 再开一局：取 Pixi 应用前先把上一局排着的销毁做完（此时谱面层早已清掉，mania 渲染器销毁不读皮肤）。
  await expect(start).toBeVisible()
  await start.click()
  await waitForGameplayPlaying(page)
  expect(await comboColour0(page), '第二局：谱面层由新一局自己设，没有被上一局排着的销毁清掉').toEqual(during)
  expect(errors, '全程没有 console error / pageerror（含 `not preloaded`）').toEqual([])
})
