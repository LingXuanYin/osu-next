import { test, expect, type Page, type ConsoleMessage } from '@playwright/test'

// 冒烟：空壳能被构建、被服务、被打开，且**没有任何东西被静默忽略**。
//
// 「凡是打开页面的 spec 都必须收集 console error / pageerror 并断言为空」是 spec 的硬要求
// （.scratch/rebuild/spec.md · Testing Decisions）。归档做得不彻底——22 个会打开页面的 spec 里
// 只有 16 个装了收集器，那个缺口不再重演。
//
// 这里的收集器是**就地写的**，02 号票会把它抽成共享 helper 并接回本文件
// （见 .scratch/rebuild/issues/02-test-time-base.md 的验收条件）。在那之前它只需要正确。

function collectPageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  page.on('pageerror', (err: Error) => {
    errors.push(`pageerror: ${err.message}`)
  })
  return errors
}

test('the shell builds, serves, and opens clean', async ({ page }) => {
  const errors = collectPageErrors(page)

  await page.goto('/')

  const shell = page.getByTestId('shell')
  await expect(shell).toBeVisible()
  await expect(shell.getByRole('heading', { level: 1 })).toHaveText('osu!web')

  expect(errors, 'nothing may be silently ignored').toEqual([])
})
