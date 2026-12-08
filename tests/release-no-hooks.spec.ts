// issue #4（T2）：发布构建（默认模式的 `vite build`，`__OW_TEST_HOOKS__` 为 false，钩子整段剥掉）里没有任何 `window.__ow*`，
// 主流程照常走完，全程没有 pageerror。Pages 段起 `dist-pages/`（`npm run build:pages` 的产物）在 `/osu-next/` 前缀下，启动到主菜单。
//
// 只在发布构建下真跑：`node tools/local/e2e.mjs <槽位> <端口> --release tests/release-no-hooks.spec.ts`（它设 OW_E2E_RELEASE=1）。
// 其它构建里 `__ow*` 本来就在，这里直接跳过。
//
// 只靠 DOM（testid）驱动界面。不用 `gotoSongSelect`（它装 `__owLoaderClock`）、`installFocusStub`（它写 `__owSetForcedFocus`）、
// `waitForGameplayPlaying`（它读 `__owCurrentTrackTimeMs`）这类辅助函数：它们在发布构建里本来就取不到钩子，不是这里要查的东西。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { firstRunDismissedStorage } from './helpers/firstRunStorage41'
import { DEFAULT_FIXTURE, loaderOsz, type LoaderFixture } from './helpers/loader16b'
import { startPagesServer } from '../tools/local/pages-serve.mjs'

const RELEASE = process.env.OW_E2E_RELEASE === '1'

// 短谱面：和 16b 的默认夹具同一套合成生成器，只把长度压到 8 秒。
const FIXTURE: LoaderFixture = { ...DEFAULT_FIXTURE, setId: 404010, title: 'Release No Hooks', audioSeconds: 8, objectMs: 2000, epilepsy: false }

/** 断言 window 上没有任何 `__ow` 开头的属性：钩子都是 `window.__ow*` 赋值进去的。 */
async function expectNoTestHooks(page: Page, screen: string): Promise<void> {
  const hooks = await page.evaluate(() => Object.getOwnPropertyNames(window).filter((k) => k.startsWith('__ow')))
  expect(hooks, `${screen}：window 上不应有测试钩子`).toEqual([])
}

test.describe('发布构建：没有测试钩子，主流程照常走完', () => {
  test.skip(!RELEASE, '只在发布构建下运行（e2e.mjs --release，OW_E2E_RELEASE=1）')

  test('主菜单 → 导入短谱面 → 选歌 → 自动游玩 → 结算：每屏都没有 __ow*，全程没有 pageerror', { tag: '@core' }, async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 60_000 })
    await expectNoTestHooks(page, '主菜单')

    // 真实入口：点 logo 展开，再点 Play、Solo，落到选歌页（路径同 `tests/helpers/navigation.ts`，但不装钩子）。
    await page.getByTestId('menu-logo').click()
    await page.getByTestId('menu-button-play').click()
    await page.getByTestId('menu-button-solo').click()
    await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 30_000 })
    await expectNoTestHooks(page, '选歌页')

    await page.getByTestId('osz-file-input').setInputFiles(loaderOsz(FIXTURE))
    // 导入后唯一的一首会被自动选中。
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30_000 })

    // 自动游玩入口：选歌页 Ctrl+Enter（22g）。
    await page.keyboard.press('Control+Enter')
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 60_000 })
    await expectNoTestHooks(page, '游玩屏')

    await expect(page.getByTestId('results')).toBeVisible({ timeout: 120_000 })
    await expectNoTestHooks(page, '结算页')
    expect(errors).toEqual([])
  })
})

test.describe('发布构建：Pages 站点（/osu-next/ 前缀）', () => {
  test.skip(!RELEASE, '只在发布构建下运行（e2e.mjs --release，OW_E2E_RELEASE=1）；需要先 npm run build:pages')

  test('dist-pages 在 /osu-next/ 下启动到主菜单：没有 __ow*，没有 pageerror', { tag: '@core' }, async ({ browser }) => {
    // 随机端口；存储按这个源单独生成（localStorage 与 IndexedDB 都按源隔离，不能沿用 e2e 端口的那份）。
    const { url, close } = await startPagesServer({ dir: 'dist-pages', port: 0, prefix: '/osu-next/' })
    const context = await browser.newContext({ locale: 'zh-CN', storageState: firstRunDismissedStorage(new URL(url).origin) })
    const page = await context.newPage()
    const errors = collectPageErrors(page)
    try {
      await page.goto(url)
      await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 60_000 })
      await expectNoTestHooks(page, 'Pages 主菜单')
      expect(errors).toEqual([])
    } finally {
      await context.close()
      await close()
    }
  })
})
